using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using EnglishAi.Application.DTOs;
using EnglishAi.IntegrationTests.Fixtures;
using FluentAssertions;
using Xunit;

namespace EnglishAi.IntegrationTests.Integration;

[Collection("BackendIntegration")]
public sealed class HistoryTests
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    private readonly IntegrationTestWebAppFactory _factory;

    public HistoryTests(IntegrationTestWebAppFactory factory)
    {
        _factory = factory;
    }

    private async Task<HttpClient> CreateClientWithAiAsync(string name = "History Tester")
    {
        var client = _factory.CreateClient();
        var guestRes = await client.PostAsJsonAsync("/api/auth/guest", new { displayName = name, targetCefr = "B1" });
        guestRes.EnsureSuccessStatusCode();
        var auth = await guestRes.Content.ReadFromJsonAsync<AuthResponse>(JsonOptions);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", auth!.Token);

        var putRes = await client.PutAsJsonAsync("/api/ai-config", new
        {
            name = "Mock AI",
            providerMode = "OpenAiCompatible",
            baseUrl = _factory.MockAi.BaseUrl,
            apiKey = "sk-test-history",
            chatModel = "gpt-4o-mini",
            sttModel = "whisper-1",
            ttsModel = "tts-1",
            timeoutSeconds = 30,
            isActive = true
        });
        putRes.StatusCode.Should().Be(HttpStatusCode.OK);
        return client;
    }

    [Fact]
    public async Task History_AggregatesAllModesSupportsFiltersAndEnforcesStrictUserIsolation()
    {
        using var userAClient = await CreateClientWithAiAsync("User A");
        using var userBClient = await CreateClientWithAiAsync("User B");

        var topicsRes = await userAClient.GetFromJsonAsync<TopicListResponse>("/api/curriculum/topics?cefr=B1", JsonOptions);
        var topicId = topicsRes!.Topics[0].Id;

        // 1. Listening Practice
        var lGen = await userAClient.PostAsJsonAsync("/api/practice/listening/generate", new
        {
            cefrLevel = "B1",
            topicIds = new[] { topicId },
            questionCount = 3,
            generateAudio = false
        });
        lGen.EnsureSuccessStatusCode();
        var listening = await lGen.Content.ReadFromJsonAsync<ListeningGenerateResponse>(JsonOptions);
        (await userAClient.PostAsJsonAsync($"/api/practice/listening/{listening!.SessionId}/submit", new
        {
            answers = new[] { new { questionId = listening.Questions[0].Id, answerText = listening.Questions[0].Options[0] } }
        })).EnsureSuccessStatusCode();

        // 2. Reading Practice
        var rGen = await userAClient.PostAsJsonAsync("/api/practice/reading/generate", new
        {
            cefrLevel = "B1",
            topicIds = new[] { topicId },
            subMode = "Comprehension",
            questionCount = 3
        });
        rGen.EnsureSuccessStatusCode();
        var reading = await rGen.Content.ReadFromJsonAsync<ReadingGenerateResponse>(JsonOptions);
        (await userAClient.PostAsJsonAsync($"/api/practice/reading/{reading!.SessionId}/submit", new
        {
            answers = new[] { new { questionId = reading.Questions[0].Id, answerText = reading.Questions[0].Options[0] } }
        })).EnsureSuccessStatusCode();

        // 3. Speaking Dialogue (standalone)
        var dStartRes = await userAClient.PostAsJsonAsync("/api/practice/speaking/dialogue/start", new
        {
            cefrLevel = "B1",
            topicId,
            maxTurns = 3
        });
        dStartRes.EnsureSuccessStatusCode();
        var dialogue = await dStartRes.Content.ReadFromJsonAsync<DialogueStartResponse>(JsonOptions);
        using (var turnForm = new MultipartFormDataContent())
        {
            var audio = new ByteArrayContent(TestMediaFixtures.CreateValidWavBytes());
            audio.Headers.ContentType = new MediaTypeHeaderValue("audio/wav");
            turnForm.Add(audio, "audio", "turn1.wav");
            (await userAClient.PostAsync($"/api/practice/speaking/dialogue/{dialogue!.DialogueId}/turn", turnForm)).EnsureSuccessStatusCode();
        }
        (await userAClient.PostAsync($"/api/practice/speaking/dialogue/{dialogue!.DialogueId}/finish", null)).EnsureSuccessStatusCode();

        // 4. Writing Practice (standalone)
        var wPromptRes = await userAClient.PostAsJsonAsync("/api/practice/writing/prompt", new
        {
            cefrLevel = "B1",
            topicIds = new[] { topicId }
        });
        wPromptRes.EnsureSuccessStatusCode();
        var writing = await wPromptRes.Content.ReadFromJsonAsync<WritingPromptResponse>(JsonOptions);
        (await userAClient.PostAsJsonAsync($"/api/practice/writing/{writing!.SessionId}/submit", new
        {
            essayText = "This is my B1 writing practice essay explaining workplace communication and collaboration benefits clearly."
        })).EnsureSuccessStatusCode();

        // 5. FourSkillExam for User A — verify Draft/InProgress redacts answer keys & feedback, then finalized reveals them
        var eRes = await userAClient.PostAsJsonAsync("/api/exams", new
        {
            title = "User A 4-Skill Exam",
            mode = "FourSkillExam",
            cefrLevel = "B1",
            topicIds = new[] { topicId },
            skills = new[] { "Listening", "Reading", "Writing", "Speaking" },
            configuredDurationMinutes = 30
        });
        eRes.StatusCode.Should().Be(HttpStatusCode.Created);
        var examA = await eRes.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions);

        // Draft: correctAnswer, feedback, and listening transcript must be redacted
        var draftHist = await userAClient.GetFromJsonAsync<HistoryDetailResponse>($"/api/history/{examA!.ExamId}", JsonOptions);
        draftHist!.Status.Should().Be("Draft");
        foreach (var rawItem in draftHist.Items)
        {
            var el = (JsonElement)rawItem;
            el.GetProperty("correctAnswer").ValueKind.Should().Be(JsonValueKind.Null);
            el.GetProperty("feedback").ValueKind.Should().Be(JsonValueKind.Null);
            el.GetProperty("transcript").ValueKind.Should().Be(JsonValueKind.Null);
        }

        (await userAClient.PostAsync($"/api/exams/{examA.ExamId}/start", null)).EnsureSuccessStatusCode();

        // InProgress: correctAnswer and feedback remain redacted
        var inProgressHist = await userAClient.GetFromJsonAsync<HistoryDetailResponse>($"/api/history/{examA.ExamId}", JsonOptions);
        inProgressHist!.Status.Should().Be("InProgress");
        foreach (var rawItem in inProgressHist.Items)
        {
            var el = (JsonElement)rawItem;
            el.GetProperty("correctAnswer").ValueKind.Should().Be(JsonValueKind.Null);
            el.GetProperty("feedback").ValueKind.Should().Be(JsonValueKind.Null);
        }

        (await userAClient.PostAsJsonAsync($"/api/exams/{examA.ExamId}/submit", new
        {
            submissionReason = "Timeout",
            answers = Array.Empty<object>()
        })).EnsureSuccessStatusCode();

        // 6. User B exam (must NOT leak into User A history)
        var eBRes = await userBClient.PostAsJsonAsync("/api/exams", new
        {
            title = "User B Secret Exam",
            mode = "FourSkillExam",
            cefrLevel = "A2",
            topicIds = new[] { topicId },
            skills = new[] { "Reading" },
            configuredDurationMinutes = 10
        });
        eBRes.StatusCode.Should().Be(HttpStatusCode.Created);
        var examB = await eBRes.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions);

        // Query User A unified history
        var listRes = await userAClient.GetAsync("/api/history?page=1&pageSize=20");
        listRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var history = await listRes.Content.ReadFromJsonAsync<HistoryListResponse>(JsonOptions);
        history!.TotalCount.Should().Be(5);
        history.Items.Select(i => i.AttemptId).Should().Contain([
            listening.SessionId,
            reading.SessionId,
            dialogue.DialogueId,
            writing.SessionId,
            examA.ExamId
        ]);
        history.Items.Select(i => i.AttemptId).Should().NotContain(examB!.ExamId);

        // Filter by mode=FourSkillExam
        var examFilter = await userAClient.GetFromJsonAsync<HistoryListResponse>("/api/history?mode=FourSkillExam", JsonOptions);
        examFilter!.TotalCount.Should().Be(1);
        examFilter.Items[0].AttemptId.Should().Be(examA.ExamId);

        // Filter by skill=Writing
        var writingFilter = await userAClient.GetFromJsonAsync<HistoryListResponse>("/api/history?skill=Writing", JsonOptions);
        writingFilter!.Items.Select(i => i.AttemptId).Should().Contain([writing.SessionId, examA.ExamId]);

        // Drill-down checks
        var examDetail = await userAClient.GetFromJsonAsync<HistoryDetailResponse>($"/api/history/{examA.ExamId}", JsonOptions);
        examDetail!.Status.Should().Be("TimedOut");
        examDetail.Score.Should().Be(0);
        examDetail.OverallFeedback.Should().NotBeNullOrWhiteSpace();
        examDetail.Breakdown.Keys.Should().Contain(["Listening", "Reading", "Writing", "Speaking"]);
        examDetail.Items.Should().HaveCount(examA.Questions.Count);
        foreach (var rawItem in examDetail.Items)
        {
            var el = (JsonElement)rawItem;
            el.GetProperty("feedback").GetString().Should().NotBeNullOrWhiteSpace();
            var skill = el.GetProperty("skill").GetString();
            if (skill is "Listening" or "Reading")
            {
                el.GetProperty("correctAnswer").GetString().Should().NotBeNullOrWhiteSpace();
            }
        }

        var dialogueDetail = await userAClient.GetFromJsonAsync<HistoryDetailResponse>($"/api/history/{dialogue.DialogueId}", JsonOptions);
        dialogueDetail!.Breakdown.Should().NotBeEmpty();
        dialogueDetail.OverallFeedback.Should().NotBeNullOrWhiteSpace();
        dialogueDetail.Items.Should().NotBeEmpty();

        var writingDetail = await userAClient.GetFromJsonAsync<HistoryDetailResponse>($"/api/history/{writing.SessionId}", JsonOptions);
        writingDetail!.Breakdown.Should().NotBeEmpty();
        writingDetail.OverallFeedback.Should().NotBeNullOrWhiteSpace();
        writingDetail.Items.Should().HaveCount(1);

        // Cross-user isolation -> 404 ProblemDetails
        var crossRes = await userAClient.GetAsync($"/api/history/{examB.ExamId}");
        crossRes.StatusCode.Should().Be(HttpStatusCode.NotFound);
        crossRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");

        // Malformed attemptId -> 400 application/problem+json
        var malformedRes = await userAClient.GetAsync("/api/history/not-a-valid-uuid");
        malformedRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        malformedRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");

        // Invalid query params -> 400 application/problem+json
        foreach (var badQuery in new[]
        {
            "/api/history?page=0",
            "/api/history?pageSize=101",
            "/api/history?cefr=Z9",
            "/api/history?skill=InvalidSkill"
        })
        {
            var badRes = await userAClient.GetAsync(badQuery);
            badRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);
            badRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
        }
    }

    [Fact]
    public async Task SwaggerJson_ContainsAllM4Endpoints()
    {
        using var client = _factory.CreateClient();
        var res = await client.GetAsync("/swagger/v1/swagger.json");
        res.StatusCode.Should().Be(HttpStatusCode.OK);
        var json = await res.Content.ReadAsStringAsync();

        json.Should().Contain("/api/exams/suggested-duration");
        json.Should().Contain("/api/exams");
        json.Should().Contain("/api/exams/{examId}");
        json.Should().Contain("/api/exams/{examId}/start");
        json.Should().Contain("/api/exams/{examId}/draft");
        json.Should().Contain("/api/exams/{examId}/speaking-upload");
        json.Should().Contain("/api/exams/{examId}/submit");
        json.Should().Contain("/api/syllabus-templates");
        json.Should().Contain("/api/syllabus-templates/parse");
        json.Should().Contain("/api/syllabus-templates/generate-exam");
        json.Should().Contain("/api/history");
        json.Should().Contain("/api/history/{attemptId}");
    }
}
