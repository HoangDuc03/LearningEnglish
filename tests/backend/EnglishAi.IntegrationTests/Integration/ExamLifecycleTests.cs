using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using EnglishAi.Application.Abstractions.Ai;
using EnglishAi.Application.Abstractions.Exams;
using EnglishAi.Application.Abstractions.Media;
using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Application.DTOs;
using EnglishAi.Application.Services;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using EnglishAi.Infrastructure.Persistence;
using EnglishAi.IntegrationTests.Fixtures;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace EnglishAi.IntegrationTests.Integration;

[Collection("BackendIntegration")]
public sealed class ExamLifecycleTests
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    private readonly IntegrationTestWebAppFactory _factory;

    public ExamLifecycleTests(IntegrationTestWebAppFactory factory)
    {
        _factory = factory;
    }

    private async Task<(HttpClient Client, Guid UserId)> CreateClientAsync(bool configureAi = true)
    {
        var client = _factory.CreateClient();
        var guestRes = await client.PostAsJsonAsync("/api/auth/guest", new { displayName = "Exam Tester", targetCefr = "A2" });
        guestRes.EnsureSuccessStatusCode();
        var auth = await guestRes.Content.ReadFromJsonAsync<AuthResponse>(JsonOptions);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", auth!.Token);

        if (configureAi)
        {
            var putRes = await client.PutAsJsonAsync("/api/ai-config", new
            {
                name = "Mock AI",
                providerMode = "OpenAiCompatible",
                baseUrl = _factory.MockAi.BaseUrl,
                apiKey = "sk-test-exam",
                chatModel = "gpt-4o-mini",
                sttModel = "whisper-1",
                ttsModel = "tts-1",
                timeoutSeconds = 30,
                isActive = true
            });
            putRes.StatusCode.Should().Be(HttpStatusCode.OK);
        }

        return (client, auth.User.Id);
    }

    private async Task<List<TopicDto>> FetchTopicsAsync(HttpClient client, string? cefr = null)
    {
        var url = cefr is null ? "/api/curriculum/topics" : $"/api/curriculum/topics?cefr={cefr}";
        var res = await client.GetAsync(url);
        res.EnsureSuccessStatusCode();
        var payload = await res.Content.ReadFromJsonAsync<TopicListResponse>(JsonOptions);
        return payload!.Topics.ToList();
    }

    [Fact]
    public async Task SuggestedDurationAndValidation_EnforceFormulaAndBoundariesBeforeAiConfig()
    {
        var (client, _) = await CreateClientAsync(configureAi: false);
        using var disposeClient = client;

        // Empty skills -> 400 ProblemDetails
        var emptySkillsRes = await client.PostAsJsonAsync("/api/exams/suggested-duration", new
        {
            cefrLevel = "A2",
            skills = Array.Empty<string>(),
            questionCountBySkill = new Dictionary<string, int>()
        });
        emptySkillsRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        emptySkillsRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");

        // A2 10R + 5L + 1W + 1S -> 43
        var validSugRes = await client.PostAsJsonAsync("/api/exams/suggested-duration", new
        {
            cefrLevel = "A2",
            skills = new[] { "Reading", "Listening", "Writing", "Speaking" },
            questionCountBySkill = new Dictionary<string, int>
            {
                ["Reading"] = 10,
                ["Listening"] = 5,
                ["Writing"] = 1,
                ["Speaking"] = 1
            }
        });
        validSugRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var sug = await validSugRes.Content.ReadFromJsonAsync<SuggestedDurationResponse>(JsonOptions);
        sug!.SuggestedMinutes.Should().Be(43);

        // CreateExam validation without AI config: empty topicIds -> 400
        var emptyTopicsRes = await client.PostAsJsonAsync("/api/exams", new
        {
            title = "Invalid Exam",
            mode = "FourSkillExam",
            cefrLevel = "A2",
            topicIds = Array.Empty<Guid>(),
            skills = new[] { "Reading" },
            configuredDurationMinutes = 30
        });
        emptyTopicsRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        emptyTopicsRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");

        // Duration out of bounds (4 and 241) -> 400
        var topics = await FetchTopicsAsync(client, "A2");
        foreach (var badDur in new[] { 4, 0, -1, 241 })
        {
            var badDurRes = await client.PostAsJsonAsync("/api/exams", new
            {
                title = "Bad Duration Exam",
                mode = "FourSkillExam",
                cefrLevel = "A2",
                topicIds = new[] { topics[0].Id },
                skills = new[] { "Reading" },
                configuredDurationMinutes = badDur
            });
            badDurRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);
            badDurRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
        }

        // Unknown topicId -> 400 ProblemDetails
        var unknownTopicRes = await client.PostAsJsonAsync("/api/exams", new
        {
            title = "Unknown Topic Exam",
            mode = "FourSkillExam",
            cefrLevel = "A2",
            topicIds = new[] { Guid.NewGuid() },
            skills = new[] { "Reading" },
            configuredDurationMinutes = 30
        });
        unknownTopicRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        unknownTopicRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
    }

    [Fact]
    public async Task FourSkillExam_FullLifecycleHydrationDraftSpeakingUploadAndTimeoutSubmit()
    {
        var (client, userId) = await CreateClientAsync(configureAi: true);
        using var disposeClient = client;

        var topicsA1 = await FetchTopicsAsync(client, "A1");
        var topicsB1 = await FetchTopicsAsync(client, "B1");
        var topicsC1 = await FetchTopicsAsync(client, "C1");

        // Duplicate topicIds + cross-CEFR selection -> 201
        var createRes = await client.PostAsJsonAsync("/api/exams", new
        {
            title = "Multi-Topic 4-Skill Midterm",
            mode = "FourSkillExam",
            cefrLevel = "B1",
            topicIds = new[] { topicsA1[0].Id, topicsB1[0].Id, topicsC1[0].Id, topicsA1[0].Id },
            skills = new[] { "Speaking", "Writing", "Reading", "Listening" },
            configuredDurationMinutes = 5
        });
        createRes.StatusCode.Should().Be(HttpStatusCode.Created);
        var created = await createRes.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions);

        created!.Status.Should().Be(ExamStatus.Draft);
        created.ConfiguredDurationMinutes.Should().Be(5);
        created.SuggestedDurationMinutes.Should().BeInRange(5, 240);
        created.Questions.Should().NotBeEmpty();

        // Verify canonical section order: Listening -> Reading -> Writing -> Speaking
        var seenSkills = created.Questions.Select(q => q.Skill).ToList();
        var sectionIndexes = seenSkills.Select(s => s switch
        {
            Skill.Listening => 0,
            Skill.Reading => 1,
            Skill.Writing => 2,
            Skill.Speaking => 3,
            _ => 9
        }).ToList();
        sectionIndexes.Should().BeInAscendingOrder();
        seenSkills.Should().Contain([Skill.Listening, Skill.Reading, Skill.Writing, Skill.Speaking]);

        // Listening items must have playable audioUrl and maxPlays = 2; Reading must have passage
        var listeningQs = created.Questions.Where(q => q.Skill == Skill.Listening).ToList();
        listeningQs.Should().OnlyContain(q => !string.IsNullOrWhiteSpace(q.AudioUrl) && q.MaxPlays == 2);
        var audioRes = await client.GetAsync(listeningQs[0].AudioUrl);
        audioRes.StatusCode.Should().Be(HttpStatusCode.OK);
        audioRes.Content.Headers.ContentType?.MediaType.Should().Be("audio/wav");

        var readingQs = created.Questions.Where(q => q.Skill == Skill.Reading).ToList();
        readingQs.Should().OnlyContain(q => !string.IsNullOrWhiteSpace(q.Passage));

        // Draft on unstarted exam -> 409 Conflict
        var draftBeforeStart = await client.PatchAsJsonAsync($"/api/exams/{created.ExamId}/draft", new
        {
            answers = new[] { new { examQuestionId = readingQs[0].Id, answerText = "test" } }
        });
        draftBeforeStart.StatusCode.Should().Be(HttpStatusCode.Conflict);

        // Cross-user access -> 404 ProblemDetails (never 403)
        var (otherClient, _) = await CreateClientAsync(configureAi: true);
        using var disposeOther = otherClient;
        var otherGet = await otherClient.GetAsync($"/api/exams/{created.ExamId}");
        otherGet.StatusCode.Should().Be(HttpStatusCode.NotFound);
        otherGet.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
        var otherStart = await otherClient.PostAsync($"/api/exams/{created.ExamId}/start", null);
        otherStart.StatusCode.Should().Be(HttpStatusCode.NotFound);

        // Malformed UUID -> 400 application/problem+json (never empty 404)
        var malformedGet = await client.GetAsync("/api/exams/not-a-valid-uuid");
        malformedGet.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        malformedGet.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");

        // Start exam -> 200 with exact configuredDurationMinutes * 60
        var startRes = await client.PostAsync($"/api/exams/{created.ExamId}/start", null);
        startRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var started = await startRes.Content.ReadFromJsonAsync<ExamStartResponse>(JsonOptions);
        started!.Status.Should().Be(ExamStatus.InProgress);
        (started.ExpiresAtUtc - started.StartedAtUtc).TotalSeconds.Should().BeApproximately(300, 1);

        // Double start -> 409
        var doubleStart = await client.PostAsync($"/api/exams/{created.ExamId}/start", null);
        doubleStart.StatusCode.Should().Be(HttpStatusCode.Conflict);

        // Save draft (DB-only)
        var writingQ = created.Questions.First(q => q.Skill == Skill.Writing);
        var draftRes = await client.PatchAsJsonAsync($"/api/exams/{created.ExamId}/draft", new
        {
            answers = new[]
            {
                new { examQuestionId = readingQs[0].Id, answerText = readingQs[0].Options.FirstOrDefault() ?? "8:00 AM" },
                new { examQuestionId = writingQ.Id, answerText = "Hello friend, I am writing to tell you about my recent workplace project and daily schedule." }
            }
        });
        draftRes.StatusCode.Should().Be(HttpStatusCode.OK);

        // Unknown examQuestionId in draft -> 404
        var badDraftRes = await client.PatchAsJsonAsync($"/api/exams/{created.ExamId}/draft", new
        {
            answers = new[] { new { examQuestionId = Guid.NewGuid(), answerText = "x" } }
        });
        badDraftRes.StatusCode.Should().Be(HttpStatusCode.NotFound);

        // Speaking upload: invalid audio -> 400; non-Speaking question -> 400; valid WAV -> 200
        var speakingQ = created.Questions.First(q => q.Skill == Skill.Speaking);
        using (var spoofedForm = new MultipartFormDataContent())
        {
            spoofedForm.Add(new StringContent(speakingQ.Id.ToString()), "examQuestionId");
            spoofedForm.Add(new ByteArrayContent(Encoding.UTF8.GetBytes("not-audio")), "audio", "fake.mp3");
            var spoofRes = await client.PostAsync($"/api/exams/{created.ExamId}/speaking-upload", spoofedForm);
            spoofRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        }

        using (var wrongSkillForm = new MultipartFormDataContent())
        {
            wrongSkillForm.Add(new StringContent(readingQs[0].Id.ToString()), "examQuestionId");
            wrongSkillForm.Add(new ByteArrayContent(TestMediaFixtures.CreateValidWavBytes()), "audio", "speech.wav");
            var wrongSkillRes = await client.PostAsync($"/api/exams/{created.ExamId}/speaking-upload", wrongSkillForm);
            wrongSkillRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        }

        ExamSpeakingUploadResponse? uploadedSpeaking;
        using (var validForm = new MultipartFormDataContent())
        {
            validForm.Add(new StringContent(speakingQ.Id.ToString()), "examQuestionId");
            var fileContent = new ByteArrayContent(TestMediaFixtures.CreateValidWavBytes());
            fileContent.Headers.ContentType = new MediaTypeHeaderValue("audio/wav");
            validForm.Add(fileContent, "audio", "speaking.wav");
            var uploadRes = await client.PostAsync($"/api/exams/{created.ExamId}/speaking-upload", validForm);
            uploadRes.StatusCode.Should().Be(HttpStatusCode.OK);
            uploadedSpeaking = await uploadRes.Content.ReadFromJsonAsync<ExamSpeakingUploadResponse>(JsonOptions);
            uploadedSpeaking!.AudioAssetId.Should().NotBeEmpty();
            uploadedSpeaking.Transcript.Should().NotBeNullOrWhiteSpace();
        }

        // Hydrate via GET /api/exams/{examId} (verifies reload / re-login restoration!)
        var hydrateRes = await client.GetAsync($"/api/exams/{created.ExamId}");
        hydrateRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var hydrated = await hydrateRes.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions);
        hydrated!.Status.Should().Be(ExamStatus.InProgress);
        hydrated.StartedAtUtc.Should().NotBeNull();
        hydrated.ExpiresAtUtc.Should().NotBeNull();
        hydrated.DraftAnswers.Should().HaveCount(3);
        hydrated.DraftAnswers!.Should().Contain(a => a.ExamQuestionId == speakingQ.Id && a.AudioAssetId == uploadedSpeaking.AudioAssetId);

        // Timeout submission while server UtcNow < expiresAtUtc (Playwright virtual-clock behavior)
        var submitRes = await client.PostAsJsonAsync($"/api/exams/{created.ExamId}/submit", new
        {
            submissionReason = "Timeout",
            answers = new[]
            {
                new { examQuestionId = listeningQs[0].Id, answerText = listeningQs[0].Options.FirstOrDefault() ?? "Near the central library" }
            }
        });
        submitRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var submitted = await submitRes.Content.ReadFromJsonAsync<ExamSubmitResponse>(JsonOptions);
        submitted!.Status.Should().Be(ExamStatus.TimedOut);
        submitted.MaxScore.Should().Be(100);
        submitted.TotalScore.Should().BeGreaterThan(0).And.BeLessThanOrEqualTo(100);
        submitted.SkillBreakdown.Keys.Should().Contain(["Listening", "Reading", "Writing", "Speaking"]);
        submitted.PerQuestionFeedback.Should().HaveCount(created.Questions.Count);
        submitted.OverallFeedback.Should().NotBeNullOrWhiteSpace();

        // Double submit -> 409 Conflict
        var doubleSubmit = await client.PostAsJsonAsync($"/api/exams/{created.ExamId}/submit", new
        {
            submissionReason = "Manual",
            answers = Array.Empty<object>()
        });
        doubleSubmit.StatusCode.Should().Be(HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task ExamTimeoutGraceAndSweeper_FinalizePastGraceExamsAndEnforce409()
    {
        var (client, _) = await CreateClientAsync(configureAi: true);
        using var disposeClient = client;

        var topics = await FetchTopicsAsync(client, "A2");

        // Create exam 1 -> start -> expire past 15s grace in DB -> submit returns 409 and finalizes as TimedOut
        var res1 = await client.PostAsJsonAsync("/api/exams", new
        {
            title = "Past Grace Exam",
            mode = "FourSkillExam",
            cefrLevel = "A2",
            topicIds = new[] { topics[0].Id },
            skills = new[] { "Reading" },
            configuredDurationMinutes = 5
        });
        res1.StatusCode.Should().Be(HttpStatusCode.Created);
        var exam1 = await res1.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions);
        (await client.PostAsync($"/api/exams/{exam1!.ExamId}/start", null)).EnsureSuccessStatusCode();

        // Create exam 2 -> start -> expire past 15s grace in DB -> IExamTimeoutSweeper sweeps it
        var res2 = await client.PostAsJsonAsync("/api/exams", new
        {
            title = "Background Sweep Exam",
            mode = "FourSkillExam",
            cefrLevel = "A2",
            topicIds = new[] { topics[0].Id },
            skills = new[] { "Reading", "Writing" },
            configuredDurationMinutes = 5
        });
        res2.StatusCode.Should().Be(HttpStatusCode.Created);
        var exam2 = await res2.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions);
        (await client.PostAsync($"/api/exams/{exam2!.ExamId}/start", null)).EnsureSuccessStatusCode();

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var pastExpiry = DateTimeOffset.UtcNow.AddSeconds(-30);
            var e1 = await db.Exams.FirstAsync(e => e.Id == exam1.ExamId);
            e1.ExpiresAtUtc = pastExpiry;
            var e2 = await db.Exams.FirstAsync(e => e.Id == exam2.ExamId);
            e2.ExpiresAtUtc = pastExpiry;
            await db.SaveChangesAsync();
        }

        // Exam 1: submit past 15s grace -> 409 Conflict and finalized as TimedOut
        var lateSubmit = await client.PostAsJsonAsync($"/api/exams/{exam1.ExamId}/submit", new
        {
            submissionReason = "Manual",
            answers = Array.Empty<object>()
        });
        lateSubmit.StatusCode.Should().Be(HttpStatusCode.Conflict);
        lateSubmit.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var e1 = await db.Exams.AsNoTracking().FirstAsync(e => e.Id == exam1.ExamId);
            e1.Status.Should().Be(ExamStatus.TimedOut);
            e1.TotalScore.Should().Be(0);

            // Exam 2: sweep via IExamTimeoutSweeper
            var sweeper = scope.ServiceProvider.GetRequiredService<IExamTimeoutSweeper>();
            var sweptCount = await sweeper.SweepExpiredExamsAsync(CancellationToken.None);
            sweptCount.Should().BeGreaterThanOrEqualTo(1);

            var e2 = await db.Exams.AsNoTracking().FirstAsync(e => e.Id == exam2.ExamId);
            e2.Status.Should().Be(ExamStatus.TimedOut);
            e2.TotalScore.Should().Be(0);

            // Second sweep is idempotent
            var secondSweep = await sweeper.SweepExpiredExamsAsync(CancellationToken.None);
            secondSweep.Should().Be(0);
        }
    }

    [Fact]
    public async Task SpeakingUpload_WhenUpstreamAiFails_Returns502ProblemDetails()
    {
        var (client, _) = await CreateClientAsync(configureAi: true);
        using var disposeClient = client;
        var topics = await FetchTopicsAsync(client, "A2");

        var createRes = await client.PostAsJsonAsync("/api/exams", new
        {
            title = "Speaking Upstream Fail Test",
            mode = "FourSkillExam",
            cefrLevel = "A2",
            topicIds = new[] { topics[0].Id },
            skills = new[] { "Speaking" },
            configuredDurationMinutes = 5
        });
        createRes.StatusCode.Should().Be(HttpStatusCode.Created);
        var exam = await createRes.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions);
        (await client.PostAsync($"/api/exams/{exam!.ExamId}/start", null)).EnsureSuccessStatusCode();

        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var failingPort = ((IPEndPoint)listener.LocalEndpoint).Port;
        var serverTask = Task.Run(async () =>
        {
            using var tcp = await listener.AcceptTcpClientAsync();
            await using var stream = tcp.GetStream();
            var buf = new byte[8192];
            _ = await stream.ReadAsync(buf);
            const string responseText =
                "HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}";
            await stream.WriteAsync(Encoding.ASCII.GetBytes(responseText));
            await stream.FlushAsync();
        });

        await client.PutAsJsonAsync("/api/ai-config", new
        {
            name = "Failing STT",
            providerMode = "OpenAiCompatible",
            baseUrl = $"http://127.0.0.1:{failingPort}/v1",
            chatModel = "gpt-4o-mini",
            sttModel = "whisper-1",
            ttsModel = "tts-1",
            timeoutSeconds = 10,
            isActive = true
        });

        using var form = new MultipartFormDataContent();
        form.Add(new StringContent(exam.Questions[0].Id.ToString()), "examQuestionId");
        var audio = new ByteArrayContent(TestMediaFixtures.CreateValidWavBytes());
        audio.Headers.ContentType = new MediaTypeHeaderValue("audio/wav");
        form.Add(audio, "audio", "speech.wav");

        var res = await client.PostAsync($"/api/exams/{exam.ExamId}/speaking-upload", form);
        await serverTask;
        res.StatusCode.Should().Be(HttpStatusCode.BadGateway);
        res.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
    }

    [Fact]
    public async Task DurationBoundaries240_DraftWithoutAiAndWithin15sGraceSubmit_Succeed()
    {
        var (client, _) = await CreateClientAsync(configureAi: true);
        using var disposeClient = client;
        var topics = await FetchTopicsAsync(client, "A2");

        // configuredDurationMinutes = 240 boundary -> 201
        var maxDurRes = await client.PostAsJsonAsync("/api/exams", new
        {
            title = "Max Duration Boundary 240",
            mode = "FourSkillExam",
            cefrLevel = "A2",
            topicIds = new[] { topics[0].Id },
            skills = new[] { "Reading" },
            configuredDurationMinutes = 240
        });
        maxDurRes.StatusCode.Should().Be(HttpStatusCode.Created);
        var exam = await maxDurRes.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions);
        (await client.PostAsync($"/api/exams/{exam!.ExamId}/start", null)).EnsureSuccessStatusCode();

        // Point AI config at dead port to prove PATCH /draft is DB-only (makes zero AI calls)
        await client.PutAsJsonAsync("/api/ai-config", new
        {
            name = "Dead AI",
            providerMode = "OpenAiCompatible",
            baseUrl = "http://127.0.0.1:9/v1",
            chatModel = "gpt-4o-mini",
            sttModel = "whisper-1",
            ttsModel = "tts-1",
            timeoutSeconds = 5,
            isActive = true
        });

        var q = exam.Questions[0];
        var draftRes = await client.PatchAsJsonAsync($"/api/exams/{exam.ExamId}/draft", new
        {
            answers = new[] { new { examQuestionId = q.Id, answerText = q.Options.FirstOrDefault() ?? "8:00 AM" } }
        });
        draftRes.StatusCode.Should().Be(HttpStatusCode.OK);

        // Set ExpiresAtUtc 5 seconds in the past (within 15s grace window)
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var entity = await db.Exams.FirstAsync(e => e.Id == exam.ExamId);
            entity.ExpiresAtUtc = DateTimeOffset.UtcNow.AddSeconds(-5);
            await db.SaveChangesAsync();
        }

        // Submit within 15s grace -> 200 TimedOut, preserving drafted answer
        var submitRes = await client.PostAsJsonAsync($"/api/exams/{exam.ExamId}/submit", new
        {
            submissionReason = "Manual",
            answers = Array.Empty<object>()
        });
        submitRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var submitted = await submitRes.Content.ReadFromJsonAsync<ExamSubmitResponse>(JsonOptions);
        submitted!.Status.Should().Be(ExamStatus.TimedOut);
        submitted.PerQuestionFeedback.Should().HaveCount(exam.Questions.Count);
    }

    [Fact]
    public async Task SubmitExam_WithNonexistentOrForeignAudioAssetId_Returns404ProblemDetails()
    {
        var (clientA, _) = await CreateClientAsync(configureAi: true);
        var (clientB, _) = await CreateClientAsync(configureAi: true);
        using var disposeA = clientA;
        using var disposeB = clientB;

        var topics = await FetchTopicsAsync(clientA, "A2");

        // User B creates a speaking exam and uploads an audio asset owned by User B
        var createBRes = await clientB.PostAsJsonAsync("/api/exams", new
        {
            title = "User B Speaking Exam",
            mode = "FourSkillExam",
            cefrLevel = "A2",
            topicIds = new[] { topics[0].Id },
            skills = new[] { "Speaking" },
            configuredDurationMinutes = 5
        });
        createBRes.StatusCode.Should().Be(HttpStatusCode.Created);
        var examB = await createBRes.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions);
        (await clientB.PostAsync($"/api/exams/{examB!.ExamId}/start", null)).EnsureSuccessStatusCode();

        Guid foreignAudioAssetId;
        using (var form = new MultipartFormDataContent())
        {
            form.Add(new StringContent(examB.Questions[0].Id.ToString()), "examQuestionId");
            var audio = new ByteArrayContent(TestMediaFixtures.CreateValidWavBytes());
            audio.Headers.ContentType = new MediaTypeHeaderValue("audio/wav");
            form.Add(audio, "audio", "user-b.wav");
            var upRes = await clientB.PostAsync($"/api/exams/{examB.ExamId}/speaking-upload", form);
            upRes.StatusCode.Should().Be(HttpStatusCode.OK);
            foreignAudioAssetId = (await upRes.Content.ReadFromJsonAsync<ExamSpeakingUploadResponse>(JsonOptions))!.AudioAssetId;
        }

        // User A creates & starts an exam
        var createARes = await clientA.PostAsJsonAsync("/api/exams", new
        {
            title = "User A Speaking Exam",
            mode = "FourSkillExam",
            cefrLevel = "A2",
            topicIds = new[] { topics[0].Id },
            skills = new[] { "Speaking" },
            configuredDurationMinutes = 5
        });
        createARes.StatusCode.Should().Be(HttpStatusCode.Created);
        var examA = await createARes.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions);
        (await clientA.PostAsync($"/api/exams/{examA!.ExamId}/start", null)).EnsureSuccessStatusCode();

        // 1. Nonexistent audioAssetId -> 404 ProblemDetails (never 500 FK violation)
        var nonexistentRes = await clientA.PostAsJsonAsync($"/api/exams/{examA.ExamId}/submit", new
        {
            submissionReason = "Manual",
            answers = new[]
            {
                new { examQuestionId = examA.Questions[0].Id, audioAssetId = Guid.NewGuid() }
            }
        });
        nonexistentRes.StatusCode.Should().Be(HttpStatusCode.NotFound);
        nonexistentRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");

        // 2. Foreign user's audioAssetId -> 404 ProblemDetails (IDOR blocked)
        var foreignRes = await clientA.PostAsJsonAsync($"/api/exams/{examA.ExamId}/submit", new
        {
            submissionReason = "Manual",
            answers = new[]
            {
                new { examQuestionId = examA.Questions[0].Id, audioAssetId = foreignAudioAssetId }
            }
        });
        foreignRes.StatusCode.Should().Be(HttpStatusCode.NotFound);
        foreignRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
    }

    [Fact]
    public async Task CreateExam_WithForeignPrivateSyllabusTemplateId_Returns404ProblemDetails()
    {
        var (clientA, _) = await CreateClientAsync(configureAi: true);
        var (_, userBId) = await CreateClientAsync(configureAi: false);
        using var disposeA = clientA;

        var privateTemplateId = Guid.NewGuid();
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            db.SyllabusTemplates.Add(new Domain.Entities.SyllabusTemplate
            {
                Id = privateTemplateId,
                OwnerUserId = userBId,
                Title = "User B Private Template",
                Description = "Private",
                SourceFormat = SyllabusFormat.Json,
                CefrMin = CefrLevel.A2,
                CefrMax = CefrLevel.A2,
                IsSampleTemplate = false,
                SuggestedDurationSec = 1800,
                BlueprintJson = "{}",
                CreatedAtUtc = DateTimeOffset.UtcNow
            });
            await db.SaveChangesAsync();
        }

        var topics = await FetchTopicsAsync(clientA, "A2");
        var res = await clientA.PostAsJsonAsync("/api/exams", new
        {
            title = "Cross-User Template Ref",
            mode = "SyllabusExam",
            cefrLevel = "A2",
            topicIds = new[] { topics[0].Id },
            skills = new[] { "Reading" },
            configuredDurationMinutes = 15,
            syllabusTemplateId = privateTemplateId
        });

        res.StatusCode.Should().Be(HttpStatusCode.NotFound);
        res.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
    }

    [Fact]
    public async Task SpeakingUpload_Exact25MiBSucceedsAnd25MiBPlus1ByteReturns413ProblemDetails()
    {
        var (client, _) = await CreateClientAsync(configureAi: true);
        using var disposeClient = client;
        var topics = await FetchTopicsAsync(client, "A2");

        var createRes = await client.PostAsJsonAsync("/api/exams", new
        {
            title = "25 MiB Boundary Test",
            mode = "FourSkillExam",
            cefrLevel = "A2",
            topicIds = new[] { topics[0].Id },
            skills = new[] { "Speaking" },
            configuredDurationMinutes = 5
        });
        createRes.StatusCode.Should().Be(HttpStatusCode.Created);
        var exam = await createRes.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions);
        (await client.PostAsync($"/api/exams/{exam!.ExamId}/start", null)).EnsureSuccessStatusCode();

        static byte[] CreateSizedWav(int totalBytes)
        {
            var header = TestMediaFixtures.CreateValidWavBytes(durationSamples: 0);
            var bytes = new byte[totalBytes];
            Buffer.BlockCopy(header, 0, bytes, 0, header.Length);
            var dataSize = totalBytes - 44;
            System.Buffers.Binary.BinaryPrimitives.WriteInt32LittleEndian(bytes.AsSpan(4, 4), 36 + dataSize);
            System.Buffers.Binary.BinaryPrimitives.WriteInt32LittleEndian(bytes.AsSpan(40, 4), dataSize);
            return bytes;
        }

        // 1. Exact 25 MiB (26,214,400 bytes) -> 200 OK
        using (var exactForm = new MultipartFormDataContent())
        {
            exactForm.Add(new StringContent(exam.Questions[0].Id.ToString()), "examQuestionId");
            var audio = new ByteArrayContent(CreateSizedWav(26_214_400));
            audio.Headers.ContentType = new MediaTypeHeaderValue("audio/wav");
            exactForm.Add(audio, "audio", "exact-25mib.wav");
            var exactRes = await client.PostAsync($"/api/exams/{exam.ExamId}/speaking-upload", exactForm);
            exactRes.StatusCode.Should().Be(HttpStatusCode.OK);
        }

        // 2. 25 MiB + 1 byte (26,214,401 bytes) -> 413 ProblemDetails
        using (var overForm = new MultipartFormDataContent())
        {
            overForm.Add(new StringContent(exam.Questions[0].Id.ToString()), "examQuestionId");
            var audio = new ByteArrayContent(CreateSizedWav(26_214_401));
            audio.Headers.ContentType = new MediaTypeHeaderValue("audio/wav");
            overForm.Add(audio, "audio", "over-25mib.wav");
            var overRes = await client.PostAsync($"/api/exams/{exam.ExamId}/speaking-upload", overForm);
            overRes.StatusCode.Should().Be(HttpStatusCode.RequestEntityTooLarge);
            overRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
        }
    }

    [Fact]
    public async Task SubmitExam_WhenConcurrentSweepFinalizedFirst_Returns409ConflictRatherThan500()
    {
        var (client, _) = await CreateClientAsync(configureAi: true);
        using var disposeClient = client;
        var topics = await FetchTopicsAsync(client, "A2");

        var createRes = await client.PostAsJsonAsync("/api/exams", new
        {
            title = "Concurrent Sweep Race Exam",
            mode = "FourSkillExam",
            cefrLevel = "A2",
            topicIds = new[] { topics[0].Id },
            skills = new[] { "Reading", "Writing" },
            configuredDurationMinutes = 5
        });
        createRes.StatusCode.Should().Be(HttpStatusCode.Created);
        var exam = await createRes.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions);
        (await client.PostAsync($"/api/exams/{exam!.ExamId}/start", null)).EnsureSuccessStatusCode();

        // Point AI config at a controlled local TCP server that pauses during writing evaluation
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var aiPort = ((IPEndPoint)listener.LocalEndpoint).Port;
        var aiEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseAi = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        var serverTask = Task.Run(async () =>
        {
            using var tcp = await listener.AcceptTcpClientAsync();
            await using var stream = tcp.GetStream();
            var buf = new byte[16384];
            _ = await stream.ReadAsync(buf);
            aiEntered.TrySetResult();
            await releaseAi.Task;

            const string aiJson = "{\"choices\":[{\"message\":{\"content\":\"{\\\"scores\\\":{\\\"content\\\":4,\\\"communicativeAchievement\\\":4,\\\"organisation\\\":4,\\\"language\\\":4},\\\"overallFeedback\\\":\\\"Good work.\\\"}\"}}]}";
            var responseText =
                $"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {Encoding.UTF8.GetByteCount(aiJson)}\r\nConnection: close\r\n\r\n{aiJson}";
            await stream.WriteAsync(Encoding.UTF8.GetBytes(responseText));
            await stream.FlushAsync();
        });

        await client.PutAsJsonAsync("/api/ai-config", new
        {
            name = "Paused Writing AI",
            providerMode = "OpenAiCompatible",
            baseUrl = $"http://127.0.0.1:{aiPort}/v1",
            chatModel = "gpt-4o-mini",
            sttModel = "whisper-1",
            ttsModel = "tts-1",
            timeoutSeconds = 30,
            isActive = true
        });

        var writingQ = exam.Questions.First(q => q.Skill == Skill.Writing);
        var submitTask = client.PostAsJsonAsync($"/api/exams/{exam.ExamId}/submit", new
        {
            submissionReason = "Manual",
            answers = new[]
            {
                new { examQuestionId = writingQ.Id, answerText = "I am writing a short essay about daily work routines and teamwork." }
            }
        });

        // Wait until SubmitExamAsync has passed grace check and entered async AI evaluation
        await aiEntered.Task.WaitAsync(TimeSpan.FromSeconds(10));

        // Force expiry past 15s grace and sweep in another DI scope (commits TimedOut + ExamAnswer rows)
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var entity = await db.Exams.FirstAsync(e => e.Id == exam.ExamId);
            entity.ExpiresAtUtc = DateTimeOffset.UtcNow.AddSeconds(-30);
            await db.SaveChangesAsync();

            var sweeper = scope.ServiceProvider.GetRequiredService<IExamTimeoutSweeper>();
            var sweptCount = await sweeper.SweepExpiredExamsAsync(CancellationToken.None);
            sweptCount.Should().BeGreaterThanOrEqualTo(1);
        }

        // Release AI response so SubmitExamAsync attempts SaveChangesAsync -> must return 409 Conflict (not 500)
        releaseAi.TrySetResult();
        await serverTask;

        var submitRes = await submitTask;
        submitRes.StatusCode.Should().Be(HttpStatusCode.Conflict);
        submitRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
    }

    [Fact]
    public async Task SweepExpiredExamsAsync_WhenFirstExamInBatchConcurrentlyFinalized_SkipsConflictAndFinalizesSecondExamOnPostgreSql()
    {
        var (client, _) = await CreateClientAsync(configureAi: true);
        using var disposeClient = client;
        var topics = await FetchTopicsAsync(client, "A2");

        var res1 = await client.PostAsJsonAsync("/api/exams", new
        {
            title = "PG Batch Sweep Exam 1",
            mode = "FourSkillExam",
            cefrLevel = "A2",
            topicIds = new[] { topics[0].Id },
            skills = new[] { "Reading" },
            configuredDurationMinutes = 5
        });
        res1.StatusCode.Should().Be(HttpStatusCode.Created);
        var exam1 = (await res1.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions))!;
        (await client.PostAsync($"/api/exams/{exam1.ExamId}/start", null)).EnsureSuccessStatusCode();

        var res2 = await client.PostAsJsonAsync("/api/exams", new
        {
            title = "PG Batch Sweep Exam 2",
            mode = "FourSkillExam",
            cefrLevel = "A2",
            topicIds = new[] { topics[0].Id },
            skills = new[] { "Reading" },
            configuredDurationMinutes = 5
        });
        res2.StatusCode.Should().Be(HttpStatusCode.Created);
        var exam2 = (await res2.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions))!;
        (await client.PostAsync($"/api/exams/{exam2.ExamId}/start", null)).EnsureSuccessStatusCode();

        using (var setupScope = _factory.Services.CreateScope())
        {
            var db = setupScope.ServiceProvider.GetRequiredService<AppDbContext>();
            var e1 = await db.Exams.FirstAsync(e => e.Id == exam1.ExamId);
            e1.ExpiresAtUtc = DateTimeOffset.UtcNow.AddDays(-2);
            var e2 = await db.Exams.FirstAsync(e => e.Id == exam2.ExamId);
            e2.ExpiresAtUtc = DateTimeOffset.UtcNow.AddDays(-1);
            await db.SaveChangesAsync();
        }

        int sweptCount;
        using (var sweeperScope = _factory.Services.CreateScope())
        {
            var sp = sweeperScope.ServiceProvider;
            var delegatingRepo = new DelegatingSweepConflictExamRepository(
                sp.GetRequiredService<IExamRepository>(),
                exam1.ExamId,
                exam2.ExamId,
                _factory.Services);

            var sweeper = new ExamService(
                sp.GetRequiredService<AiConfigService>(),
                sp.GetRequiredService<IAiGateway>(),
                sp.GetRequiredService<ICurriculumTopicRepository>(),
                sp.GetRequiredService<IQuestionBankRepository>(),
                sp.GetRequiredService<IMediaStorage>(),
                sp.GetRequiredService<IMediaAssetRepository>(),
                delegatingRepo,
                sp.GetRequiredService<ISyllabusTemplateRepository>());

            sweptCount = await sweeper.SweepExpiredExamsAsync(CancellationToken.None);
        }

        sweptCount.Should().Be(1);

        using (var verifyScope = _factory.Services.CreateScope())
        {
            var db = verifyScope.ServiceProvider.GetRequiredService<AppDbContext>();
            var e1 = await db.Exams.AsNoTracking().FirstAsync(e => e.Id == exam1.ExamId);
            var e2 = await db.Exams.AsNoTracking().FirstAsync(e => e.Id == exam2.ExamId);
            e1.Status.Should().Be(ExamStatus.Submitted);
            e2.Status.Should().Be(ExamStatus.TimedOut);
        }
    }

    [Fact]
    public async Task UploadSpeakingAnswer_WhenPreExistingAnswerAndConcurrentSubmitFinalizesFirst_Returns409AndPreservesSubmittedTranscript()
    {
        var (client, _) = await CreateClientAsync(configureAi: true);
        using var disposeClient = client;
        var topics = await FetchTopicsAsync(client, "A2");

        var createRes = await client.PostAsJsonAsync("/api/exams", new
        {
            title = "Speaking Upload vs Submit Race",
            mode = "FourSkillExam",
            cefrLevel = "A2",
            topicIds = new[] { topics[0].Id },
            skills = new[] { "Speaking" },
            configuredDurationMinutes = 5
        });
        createRes.StatusCode.Should().Be(HttpStatusCode.Created);
        var exam = (await createRes.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions))!;
        (await client.PostAsync($"/api/exams/{exam.ExamId}/start", null)).EnsureSuccessStatusCode();

        var speakingQ = exam.Questions.First(q => q.Skill == Skill.Speaking);

        // Initial speaking upload creates pre-existing ExamAnswer row
        ExamSpeakingUploadResponse firstUpload;
        using (var form1 = new MultipartFormDataContent())
        {
            form1.Add(new StringContent(speakingQ.Id.ToString()), "examQuestionId");
            var audio1 = new ByteArrayContent(TestMediaFixtures.CreateValidWavBytes());
            audio1.Headers.ContentType = new MediaTypeHeaderValue("audio/wav");
            form1.Add(audio1, "audio", "first-speaking.wav");
            var up1Res = await client.PostAsync($"/api/exams/{exam.ExamId}/speaking-upload", form1);
            up1Res.StatusCode.Should().Be(HttpStatusCode.OK);
            firstUpload = (await up1Res.Content.ReadFromJsonAsync<ExamSpeakingUploadResponse>(JsonOptions))!;
        }
        firstUpload.Transcript.Should().NotBeNullOrWhiteSpace();

        // Point AI config at a local TCP server that pauses STT while allowing Chat eval for Submit
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var aiPort = ((IPEndPoint)listener.LocalEndpoint).Port;
        var sttEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseStt = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var serverCts = new CancellationTokenSource();

        var serverTask = Task.Run(async () =>
        {
            var connectionTasks = new List<Task>();
            while (!serverCts.IsCancellationRequested)
            {
                TcpClient tcp;
                try
                {
                    tcp = await listener.AcceptTcpClientAsync(serverCts.Token);
                }
                catch (OperationCanceledException)
                {
                    break;
                }

                connectionTasks.Add(Task.Run(async () =>
                {
                    using var ownedTcp = tcp;
                    await using var stream = ownedTcp.GetStream();
                    var requestLine = await ReadHttpRequestAsync(stream, serverCts.Token);

                    if (requestLine.Contains("/audio/transcriptions", StringComparison.OrdinalIgnoreCase))
                    {
                        sttEntered.TrySetResult();
                        await releaseStt.Task.WaitAsync(serverCts.Token);
                        const string sttJson = "{\"text\":\"OVERWRITE TRANSCRIPT SHOULD NOT PERSIST\"}";
                        var resp =
                            $"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {Encoding.UTF8.GetByteCount(sttJson)}\r\nConnection: close\r\n\r\n{sttJson}";
                        await stream.WriteAsync(Encoding.UTF8.GetBytes(resp), serverCts.Token);
                    }
                    else
                    {
                        const string chatJson = "{\"choices\":[{\"message\":{\"content\":\"{\\\"scores\\\":{\\\"pronunciation\\\":4,\\\"fluency\\\":4,\\\"grammar\\\":4,\\\"vocabulary\\\":4},\\\"feedback\\\":\\\"Clear speaking response.\\\"}\"}}]}";
                        var resp =
                            $"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {Encoding.UTF8.GetByteCount(chatJson)}\r\nConnection: close\r\n\r\n{chatJson}";
                        await stream.WriteAsync(Encoding.UTF8.GetBytes(resp), serverCts.Token);
                    }

                    await stream.FlushAsync(serverCts.Token);
                }));
            }

            await Task.WhenAll(connectionTasks);
        });

        await client.PutAsJsonAsync("/api/ai-config", new
        {
            name = "Paused STT AI",
            providerMode = "OpenAiCompatible",
            baseUrl = $"http://127.0.0.1:{aiPort}/v1",
            chatModel = "gpt-4o-mini",
            sttModel = "whisper-1",
            ttsModel = "tts-1",
            timeoutSeconds = 30,
            isActive = true
        });

        using var form2 = new MultipartFormDataContent();
        form2.Add(new StringContent(speakingQ.Id.ToString()), "examQuestionId");
        var audio2 = new ByteArrayContent(TestMediaFixtures.CreateValidWavBytes());
        audio2.Headers.ContentType = new MediaTypeHeaderValue("audio/wav");
        form2.Add(audio2, "audio", "second-speaking.wav");
        var upload2Task = client.PostAsync($"/api/exams/{exam.ExamId}/speaking-upload", form2);

        await sttEntered.Task.WaitAsync(TimeSpan.FromSeconds(10));

        // Concurrent Submit finalizes the exam first
        var submitRes = await client.PostAsJsonAsync($"/api/exams/{exam.ExamId}/submit", new
        {
            submissionReason = "Manual",
            answers = Array.Empty<object>()
        });
        submitRes.StatusCode.Should().Be(HttpStatusCode.OK);

        releaseStt.TrySetResult();
        var upload2Res = await upload2Task;
        serverCts.Cancel();
        listener.Stop();
        await serverTask;

        upload2Res.StatusCode.Should().Be(HttpStatusCode.Conflict);
        upload2Res.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
        var upload2Problem = await upload2Res.Content.ReadAsStringAsync();
        upload2Problem.Should().Contain("Submitted");

        var history = await client.GetFromJsonAsync<HistoryDetailResponse>($"/api/history/{exam.ExamId}", JsonOptions);
        history!.Status.Should().Be("Submitted");
        var item = history.Items.Select(x => (JsonElement)x).Single(el => el.GetProperty("questionId").GetGuid() == speakingQ.Id);
        item.GetProperty("audioAssetId").GetGuid().Should().Be(firstUpload.AudioAssetId);
        item.GetProperty("transcript").GetString().Should().Be(firstUpload.Transcript);
    }

    [Fact]
    public async Task SaveDraft_WhenPreExistingAnswerAndExamLockedThenFinalizedConcurrently_Returns409AndPreservesSubmittedAnswer()
    {
        var (client, _) = await CreateClientAsync(configureAi: true);
        using var disposeClient = client;
        var topics = await FetchTopicsAsync(client, "A2");

        var createRes = await client.PostAsJsonAsync("/api/exams", new
        {
            title = "Draft vs Concurrent Finalization Race",
            mode = "FourSkillExam",
            cefrLevel = "A2",
            topicIds = new[] { topics[0].Id },
            skills = new[] { "Reading" },
            configuredDurationMinutes = 5
        });
        createRes.StatusCode.Should().Be(HttpStatusCode.Created);
        var exam = (await createRes.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions))!;
        (await client.PostAsync($"/api/exams/{exam.ExamId}/start", null)).EnsureSuccessStatusCode();

        var readingQ = exam.Questions.First(q => q.Skill == Skill.Reading);

        // Create pre-existing ExamAnswer row
        var draft1Res = await client.PatchAsJsonAsync($"/api/exams/{exam.ExamId}/draft", new
        {
            answers = new[]
            {
                new { examQuestionId = readingQ.Id, answerText = "Answer A" }
            }
        });
        draft1Res.StatusCode.Should().Be(HttpStatusCode.OK);

        using var lockScope = _factory.Services.CreateScope();
        var lockDb = lockScope.ServiceProvider.GetRequiredService<AppDbContext>();
        await using var lockTx = await lockDb.Database.BeginTransactionAsync();

        var lockedExam = await lockDb.Exams
            .FromSqlInterpolated($"SELECT * FROM exams WHERE id = {exam.ExamId} FOR UPDATE")
            .FirstAsync();

        var draft2Task = client.PatchAsJsonAsync($"/api/exams/{exam.ExamId}/draft", new
        {
            answers = new[]
            {
                new { examQuestionId = readingQ.Id, answerText = "Answer B" }
            }
        });

        var deadline = DateTimeOffset.UtcNow.AddSeconds(10);
        var blockedOnForShare = false;
        while (DateTimeOffset.UtcNow < deadline)
        {
            using var probeScope = _factory.Services.CreateScope();
            var probeDb = probeScope.ServiceProvider.GetRequiredService<AppDbContext>();
            var waitingCount = await probeDb.Database
                .SqlQueryRaw<int>("SELECT COUNT(*)::int AS \"Value\" FROM pg_locks WHERE NOT granted")
                .FirstAsync();
            if (waitingCount > 0)
            {
                blockedOnForShare = true;
                break;
            }

            await Task.Delay(20);
        }

        blockedOnForShare.Should().BeTrue("PATCH /draft must acquire FOR SHARE and wait behind FOR UPDATE");

        lockedExam.Status = ExamStatus.Submitted;
        lockedExam.SubmittedAtUtc = DateTimeOffset.UtcNow;
        await lockDb.SaveChangesAsync();
        await lockTx.CommitAsync();

        var draft2Res = await draft2Task;
        draft2Res.StatusCode.Should().Be(HttpStatusCode.Conflict);
        draft2Res.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
        var draft2Problem = await draft2Res.Content.ReadAsStringAsync();
        draft2Problem.Should().Contain("Submitted");

        var history = await client.GetFromJsonAsync<HistoryDetailResponse>($"/api/history/{exam.ExamId}", JsonOptions);
        history!.Status.Should().Be("Submitted");
        var item = history.Items.Select(x => (JsonElement)x).Single(el => el.GetProperty("questionId").GetGuid() == readingQ.Id);
        item.GetProperty("userAnswer").GetString().Should().Be("Answer A");
    }

    private static async Task<string> ReadHttpRequestAsync(NetworkStream stream, CancellationToken ct)
    {
        var buffer = new byte[8192];
        using var ms = new MemoryStream();
        int headerEnd = -1;

        while (headerEnd < 0)
        {
            var read = await stream.ReadAsync(buffer, ct);
            if (read == 0)
            {
                break;
            }

            ms.Write(buffer, 0, read);
            headerEnd = FindHeaderEnd(ms.GetBuffer(), (int)ms.Length);
        }

        if (headerEnd < 0)
        {
            return Encoding.ASCII.GetString(ms.ToArray());
        }

        var headerText = Encoding.ASCII.GetString(ms.GetBuffer(), 0, headerEnd);
        var bodyStart = headerEnd + 4;
        var contentLength = 0;

        foreach (var line in headerText.Split("\r\n", StringSplitOptions.RemoveEmptyEntries))
        {
            if (line.StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase) &&
                int.TryParse(line["Content-Length:".Length..].Trim(), out var parsed))
            {
                contentLength = parsed;
                break;
            }
        }

        var targetTotal = bodyStart + contentLength;
        while ((int)ms.Length < targetTotal)
        {
            var read = await stream.ReadAsync(buffer, ct);
            if (read == 0)
            {
                break;
            }

            ms.Write(buffer, 0, read);
        }

        var firstLineEnd = headerText.IndexOf("\r\n", StringComparison.Ordinal);
        return firstLineEnd > 0 ? headerText[..firstLineEnd] : headerText;
    }

    private static int FindHeaderEnd(byte[] bytes, int length)
    {
        for (var i = 0; i <= length - 4; i++)
        {
            if (bytes[i] == (byte)'\r' &&
                bytes[i + 1] == (byte)'\n' &&
                bytes[i + 2] == (byte)'\r' &&
                bytes[i + 3] == (byte)'\n')
            {
                return i;
            }
        }

        return -1;
    }

    private sealed class DelegatingSweepConflictExamRepository : IExamRepository
    {
        private readonly IExamRepository _inner;
        private readonly Guid _firstExamId;
        private readonly Guid _secondExamId;
        private readonly IServiceProvider _rootServices;
        private bool _concurrentlyFinalized;

        public DelegatingSweepConflictExamRepository(
            IExamRepository inner,
            Guid firstExamId,
            Guid secondExamId,
            IServiceProvider rootServices)
        {
            _inner = inner;
            _firstExamId = firstExamId;
            _secondExamId = secondExamId;
            _rootServices = rootServices;
        }

        public Task AddAsync(Exam exam, CancellationToken ct) => _inner.AddAsync(exam, ct);

        public Task<Exam?> GetByIdWithDetailsAsync(Guid examId, CancellationToken ct) =>
            _inner.GetByIdWithDetailsAsync(examId, ct);

        public Task AddAnswersAsync(IEnumerable<ExamAnswer> answers, CancellationToken ct) =>
            _inner.AddAnswersAsync(answers, ct);

        public async Task<IReadOnlyList<Exam>> GetExpiredInProgressAsync(
            DateTimeOffset graceCutoffUtc,
            int batchSize,
            CancellationToken ct)
        {
            var batch = await _inner.GetExpiredInProgressAsync(graceCutoffUtc, batchSize, ct);
            var targetPair = batch
                .Where(e => e.Id == _firstExamId || e.Id == _secondExamId)
                .OrderBy(e => e.Id == _firstExamId ? 0 : 1)
                .ToList();

            if (!_concurrentlyFinalized)
            {
                _concurrentlyFinalized = true;
                using var concurrentScope = _rootServices.CreateScope();
                var concurrentDb = concurrentScope.ServiceProvider.GetRequiredService<AppDbContext>();
                var first = await concurrentDb.Exams.FirstAsync(e => e.Id == _firstExamId, ct);
                first.Status = ExamStatus.Submitted;
                first.SubmittedAtUtc = DateTimeOffset.UtcNow;
                await concurrentDb.SaveChangesAsync(ct);
            }

            return targetPair;
        }

        public Task SaveChangesAsync(CancellationToken ct) => _inner.SaveChangesAsync(ct);
    }
}
