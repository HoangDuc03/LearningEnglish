using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using EnglishAi.Application.DTOs;
using EnglishAi.Domain.Enums;
using EnglishAi.Infrastructure.Persistence;
using EnglishAi.IntegrationTests.Fixtures;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace EnglishAi.IntegrationTests.Integration;

[Collection("BackendIntegration")]
public sealed class ReadingAndWritingTests
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    private readonly IntegrationTestWebAppFactory _factory;

    public ReadingAndWritingTests(IntegrationTestWebAppFactory factory)
    {
        _factory = factory;
    }

    private async Task<(HttpClient Client, Guid UserId)> CreateClientWithAiConfigAsync(
        string providerMode = "OpenAiCompatible",
        string? baseUrl = null)
    {
        var client = _factory.CreateClient();
        var guestRes = await client.PostAsJsonAsync("/api/auth/guest", new { displayName = "RW Tester", targetCefr = "B2" });
        guestRes.EnsureSuccessStatusCode();
        var auth = await guestRes.Content.ReadFromJsonAsync<AuthResponse>(JsonOptions);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", auth!.Token);

        var putRes = await client.PutAsJsonAsync("/api/ai-config", new
        {
            name = "RW Provider",
            providerMode,
            baseUrl = baseUrl ?? _factory.MockAi.BaseUrl,
            apiKey = "sk-rw-1234",
            chatModel = "gpt-4o-mini",
            sttModel = "whisper-1",
            ttsModel = "tts-1",
            timeoutSeconds = 30,
            isActive = true
        });
        putRes.StatusCode.Should().Be(HttpStatusCode.OK);
        return (client, auth.User.Id);
    }

    [Theory]
    [InlineData("Comprehension")]
    [InlineData("Vocabulary")]
    [InlineData("SentenceStructure")]
    public async Task ReadingGenerateAndSubmit_SupportsAllThreeSubModesAndPersists(string subMode)
    {
        var (client, userId) = await CreateClientWithAiConfigAsync();
        using var disposeClient = client;

        var genRes = await client.PostAsJsonAsync("/api/practice/reading/generate", new
        {
            cefrLevel = "B2",
            topicIds = Array.Empty<Guid>(),
            subMode,
            questionCount = 4
        });
        genRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var generated = await genRes.Content.ReadFromJsonAsync<ReadingGenerateResponse>(JsonOptions);

        generated!.SessionId.Should().NotBeEmpty();
        generated.SubMode.ToString().Should().Be(subMode);
        generated.Passage.Should().NotBeNullOrWhiteSpace();
        generated.Questions.Should().HaveCount(4);
        generated.Questions.Should().OnlyContain(q => q.Skill == Skill.Reading);

        var answers = generated.Questions.Select((q, idx) => new
        {
            questionId = q.Id,
            answerText = idx == 0 ? (q.Options.FirstOrDefault() ?? "answer") : "wrong"
        }).ToArray();

        var submitRes = await client.PostAsJsonAsync($"/api/practice/reading/{generated.SessionId}/submit", new
        {
            answers
        });
        submitRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var submitted = await submitRes.Content.ReadFromJsonAsync<ReadingSubmitResponse>(JsonOptions);

        submitted!.MaxScore.Should().Be(4);
        submitted.OverallFeedback.Should().NotBeNullOrWhiteSpace();
        submitted.PerQuestionFeedback.Should().HaveCount(4);
        submitted.PerQuestionFeedback.Should().OnlyContain(f => !string.IsNullOrWhiteSpace(f.Feedback));

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var exam = await db.Exams
            .Include(e => e.Questions)
            .Include(e => e.Answers)
            .AsNoTracking()
            .FirstOrDefaultAsync(e => e.Id == generated.SessionId);
        exam.Should().NotBeNull();
        exam!.UserId.Should().Be(userId);
        exam.Status.Should().Be(ExamStatus.Submitted);
        exam.Questions.Should().HaveCount(4);
        exam.Answers.Should().HaveCount(4);
    }

    [Fact]
    public async Task ReadingGenerate_RejectsInvalidSubModeAndOutOfRangeCount()
    {
        var (client, _) = await CreateClientWithAiConfigAsync();
        using var disposeClient = client;

        var badSubMode = await client.PostAsJsonAsync("/api/practice/reading/generate", new
        {
            cefrLevel = "A2",
            topicIds = Array.Empty<Guid>(),
            subMode = "InvalidMode",
            questionCount = 3
        });
        badSubMode.StatusCode.Should().Be(HttpStatusCode.BadRequest);

        var badCount = await client.PostAsJsonAsync("/api/practice/reading/generate", new
        {
            cefrLevel = "A2",
            topicIds = Array.Empty<Guid>(),
            subMode = "Vocabulary",
            questionCount = 31
        });
        badCount.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Theory]
    [InlineData("A1", null, 15)]
    [InlineData("A2", "Email", 25)]
    [InlineData("A2", "Story", 35)]
    [InlineData("B1", null, 80)]
    [InlineData("B2", null, 140)]
    [InlineData("C1", null, 220)]
    public async Task WritingPrompt_CalibratesWordTargetsByCefrAndTaskType(
        string cefrLevel,
        string? taskType,
        int expectedMinWords)
    {
        var (client, _) = await CreateClientWithAiConfigAsync();
        using var disposeClient = client;

        var res = await client.PostAsJsonAsync("/api/practice/writing/prompt", new
        {
            cefrLevel,
            topicIds = Array.Empty<Guid>(),
            taskType
        });
        res.StatusCode.Should().Be(HttpStatusCode.OK);
        var prompt = await res.Content.ReadFromJsonAsync<WritingPromptResponse>(JsonOptions);

        prompt!.SessionId.Should().NotBeEmpty();
        prompt.PromptText.Should().NotBeNullOrWhiteSpace();
        prompt.MinWords.Should().Be(expectedMinWords);
        prompt.MaxWords.Should().BeGreaterThan(prompt.MinWords);
        prompt.ChecklistHints.Should().NotBeEmpty();
    }

    [Fact]
    public async Task WritingSubmit_RejectsEmptyButGradesUnderMinWordsWithSoftWarningAndPersists()
    {
        var (client, userId) = await CreateClientWithAiConfigAsync();
        using var disposeClient = client;

        var promptRes = await client.PostAsJsonAsync("/api/practice/writing/prompt", new
        {
            cefrLevel = "B1",
            topicIds = Array.Empty<Guid>()
        });
        promptRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var prompt = await promptRes.Content.ReadFromJsonAsync<WritingPromptResponse>(JsonOptions);
        prompt!.MinWords.Should().Be(80);

        // 1. Empty or whitespace essay -> 400 ProblemDetails
        var emptyRes = await client.PostAsJsonAsync($"/api/practice/writing/{prompt.SessionId}/submit", new
        {
            essayText = "   "
        });
        emptyRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);

        // 2. Short essay (< 80 words) -> 200 with soft warning
        var shortRes = await client.PostAsJsonAsync($"/api/practice/writing/{prompt.SessionId}/submit", new
        {
            essayText = "I practiced English every day this week."
        });
        shortRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var graded = await shortRes.Content.ReadFromJsonAsync<WritingSubmitResponse>(JsonOptions);

        graded!.WordCount.Should().Be(7);
        graded.Scores.Keys.Should().Contain(
            ["content", "communicativeAchievement", "organisation", "language", "total"]);
        graded.OverallFeedback.Should().Contain("below the recommended minimum");
        graded.Corrections.Should().NotBeEmpty();
        graded.ImprovementTips.Should().NotBeEmpty();

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var saved = await db.WritingSubmissions
            .AsNoTracking()
            .FirstOrDefaultAsync(w => w.Id == prompt.SessionId);
        saved.Should().NotBeNull();
        saved!.UserId.Should().Be(userId);
        saved.WordCount.Should().Be(7);
        saved.SubmittedAtUtc.Should().NotBeNull();
    }
}
