using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using EnglishAi.Application.DTOs;
using EnglishAi.Application.Media;
using EnglishAi.Domain.Enums;
using EnglishAi.Infrastructure.Persistence;
using EnglishAi.IntegrationTests.Fixtures;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace EnglishAi.IntegrationTests.Integration;

[Collection("BackendIntegration")]
public sealed class SpeakingPracticeTests
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    private readonly IntegrationTestWebAppFactory _factory;

    public SpeakingPracticeTests(IntegrationTestWebAppFactory factory)
    {
        _factory = factory;
    }

    private async Task<(HttpClient Client, Guid UserId)> CreateClientWithAiConfigAsync(
        string providerMode = "OpenAiCompatible",
        string? baseUrl = null)
    {
        var client = _factory.CreateClient();
        var guestRes = await client.PostAsJsonAsync("/api/auth/guest", new { displayName = "Speaking Tester", targetCefr = "B1" });
        guestRes.EnsureSuccessStatusCode();
        var auth = await guestRes.Content.ReadFromJsonAsync<AuthResponse>(JsonOptions);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", auth!.Token);

        var putRes = await client.PutAsJsonAsync("/api/ai-config", new
        {
            name = "Speaking Provider",
            providerMode,
            baseUrl = baseUrl ?? _factory.MockAi.BaseUrl,
            apiKey = "sk-speaking-1234",
            chatModel = "gpt-4o-mini",
            sttModel = "whisper-1",
            ttsModel = "tts-1",
            timeoutSeconds = 30,
            isActive = true
        });
        putRes.StatusCode.Should().Be(HttpStatusCode.OK);
        return (client, auth.User.Id);
    }

    private static MultipartFormDataContent BuildAudioForm(
        byte[] bytes,
        string fileName,
        string contentType,
        string? cefrLevel = null,
        string? promptText = null)
    {
        var form = new MultipartFormDataContent();
        var fileContent = new ByteArrayContent(bytes);
        fileContent.Headers.ContentType = new MediaTypeHeaderValue(contentType);
        form.Add(fileContent, "audio", fileName);

        if (cefrLevel is not null)
        {
            form.Add(new StringContent(cefrLevel), "cefrLevel");
        }

        if (promptText is not null)
        {
            form.Add(new StringContent(promptText), "promptText");
        }

        return form;
    }

    [Theory]
    [MemberData(nameof(ValidAudioUploads))]
    public async Task EvaluateMonologue_AcceptsAllSupportedAudioFormats(
        string fileName,
        string contentType,
        byte[] audioBytes)
    {
        var (client, userId) = await CreateClientWithAiConfigAsync();
        using var disposeClient = client;

        using var form = BuildAudioForm(audioBytes, fileName, contentType, "B1", "Describe your favorite hobby.");
        var res = await client.PostAsync("/api/practice/speaking/evaluate", form);
        res.StatusCode.Should().Be(HttpStatusCode.OK);

        var evaluated = await res.Content.ReadFromJsonAsync<SpeakingEvaluateResponse>(JsonOptions);
        evaluated!.SessionId.Should().NotBeEmpty();
        evaluated.AudioAssetId.Should().NotBeEmpty();
        evaluated.Transcript.Should().NotBeNullOrWhiteSpace();
        evaluated.Feedback.Should().NotBeNullOrWhiteSpace();
        evaluated.ImprovementNotes.Should().NotBeEmpty();
        evaluated.Scores.Keys.Should().Contain(
            ["grammarAndVocabulary", "pronunciation", "discourseCoherence", "taskCompletion", "overallBand"]);

        // Verify stored audio can be streamed back by owner
        var streamRes = await client.GetAsync($"/api/media/audio/{evaluated.AudioAssetId}");
        streamRes.StatusCode.Should().Be(HttpStatusCode.OK);

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var exam = await db.Exams
            .Include(e => e.Answers)
            .AsNoTracking()
            .FirstOrDefaultAsync(e => e.Id == evaluated.SessionId);
        exam.Should().NotBeNull();
        exam!.UserId.Should().Be(userId);
        exam.Status.Should().Be(ExamStatus.Submitted);
        exam.Answers.Should().ContainSingle(a => a.AudioAssetId == evaluated.AudioAssetId);
    }

    public static IEnumerable<object[]> ValidAudioUploads()
    {
        yield return ["speech.wav", "audio/wav", TestMediaFixtures.CreateValidWavBytes(200)];
        yield return ["speech.mp3", "audio/mpeg", TestMediaFixtures.CreateValidMp3Id3Bytes()];
        yield return ["speech.webm", "audio/webm", TestMediaFixtures.CreateValidWebmBytes()];
        yield return ["speech.m4a", "audio/mp4", TestMediaFixtures.CreateValidM4aBytes()];
        yield return ["speech.ogg", "audio/ogg", TestMediaFixtures.CreateValidOggBytes()];
    }

    [Fact]
    public async Task EvaluateMonologue_RejectsSpoofedEmptyAndOversizeAudio()
    {
        var (client, _) = await CreateClientWithAiConfigAsync();
        using var disposeClient = client;

        // 1. Empty 0-byte file -> 400
        using var emptyForm = BuildAudioForm(Array.Empty<byte>(), "empty.wav", "audio/wav", "A2", "Say hello.");
        var emptyRes = await client.PostAsync("/api/practice/speaking/evaluate", emptyForm);
        emptyRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        emptyRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");

        // 2. Spoofed text file renamed .mp3 -> 400
        var spoofBytes = Encoding.UTF8.GetBytes("Hello I am actually plain text, not an MP3!");
        using var spoofMp3Form = BuildAudioForm(spoofBytes, "fake.mp3", "audio/mpeg", "A2", "Say hello.");
        var spoofMp3Res = await client.PostAsync("/api/practice/speaking/evaluate", spoofMp3Form);
        spoofMp3Res.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        spoofMp3Res.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");

        // 3. Spoofed text file renamed .wav -> 400
        using var spoofWavForm = BuildAudioForm(spoofBytes, "fake.wav", "audio/wav", "A2", "Say hello.");
        var spoofWavRes = await client.PostAsync("/api/practice/speaking/evaluate", spoofWavForm);
        spoofWavRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);

        // 4. Oversize > 25 MB -> 413 ProblemDetails
        var oversized = new byte[AudioFileValidator.MaxAudioBytes + 1024];
        TestMediaFixtures.CreateValidWavBytes(16).CopyTo(oversized, 0);
        using var hugeForm = BuildAudioForm(oversized, "huge.wav", "audio/wav", "A2", "Say hello.");
        var hugeRes = await client.PostAsync("/api/practice/speaking/evaluate", hugeForm);
        hugeRes.StatusCode.Should().Be(HttpStatusCode.RequestEntityTooLarge);
        hugeRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");

        // 5. Dialogue turn > 25 MB -> 413 ProblemDetails
        var startRes = await client.PostAsJsonAsync("/api/practice/speaking/dialogue/start", new { cefrLevel = "A2" });
        startRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var started = await startRes.Content.ReadFromJsonAsync<DialogueStartResponse>(JsonOptions);
        using var hugeTurnForm = BuildAudioForm(oversized, "huge-turn.wav", "audio/wav");
        var hugeTurnRes = await client.PostAsync($"/api/practice/speaking/dialogue/{started!.DialogueId}/turn", hugeTurnForm);
        hugeTurnRes.StatusCode.Should().Be(HttpStatusCode.RequestEntityTooLarge);
        hugeTurnRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
    }

    [Theory]
    [InlineData("A1", 4)]
    [InlineData("A2", 4)]
    [InlineData("B1", 5)]
    [InlineData("B2", 5)]
    [InlineData("C1", 6)]
    public async Task DialogueStart_HonorsCefrTurnBudgetDefaults(string cefrLevel, int expectedMaxTurns)
    {
        var (client, _) = await CreateClientWithAiConfigAsync();
        using var disposeClient = client;

        var res = await client.PostAsJsonAsync("/api/practice/speaking/dialogue/start", new
        {
            cefrLevel
        });
        res.StatusCode.Should().Be(HttpStatusCode.OK);
        var started = await res.Content.ReadFromJsonAsync<DialogueStartResponse>(JsonOptions);
        started!.MaxTurns.Should().Be(expectedMaxTurns);
        started.CurrentTurn.Should().Be(1);
        started.ExaminerQuestion.Should().NotBeNullOrWhiteSpace();
        started.ExaminerAudioUrl.Should().StartWith("/api/media/audio/");
    }

    [Fact]
    public async Task DialogueStart_RejectsInvalidMaxTurns()
    {
        var (client, _) = await CreateClientWithAiConfigAsync();
        using var disposeClient = client;

        var tooLow = await client.PostAsJsonAsync("/api/practice/speaking/dialogue/start", new
        {
            cefrLevel = "B1",
            maxTurns = 2
        });
        tooLow.StatusCode.Should().Be(HttpStatusCode.BadRequest);

        var tooHigh = await client.PostAsJsonAsync("/api/practice/speaking/dialogue/start", new
        {
            cefrLevel = "B1",
            maxTurns = 7
        });
        tooHigh.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task DialogueFullLifecycle_MultiTurnCompletionAndOwnershipAndEarlyFinishRules()
    {
        var (client, userId) = await CreateClientWithAiConfigAsync();
        using var disposeClient = client;
        var (otherClient, _) = await CreateClientWithAiConfigAsync();
        using var disposeOther = otherClient;

        // 1. Start dialogue with maxTurns = 3
        var startRes = await client.PostAsJsonAsync("/api/practice/speaking/dialogue/start", new
        {
            cefrLevel = "B2",
            maxTurns = 3
        });
        startRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var started = await startRes.Content.ReadFromJsonAsync<DialogueStartResponse>(JsonOptions);

        // 2. Finish with 0 answered turns -> 400
        var prematureFinish = await client.PostAsync($"/api/practice/speaking/dialogue/{started!.DialogueId}/finish", null);
        prematureFinish.StatusCode.Should().Be(HttpStatusCode.BadRequest);

        // 3. Cross-user turn / finish -> 403
        using var otherTurnForm = BuildAudioForm(TestMediaFixtures.CreateValidWavBytes(64), "turn.wav", "audio/wav");
        var otherTurnRes = await otherClient.PostAsync($"/api/practice/speaking/dialogue/{started.DialogueId}/turn", otherTurnForm);
        otherTurnRes.StatusCode.Should().Be(HttpStatusCode.Forbidden);

        var otherFinishRes = await otherClient.PostAsync($"/api/practice/speaking/dialogue/{started.DialogueId}/finish", null);
        otherFinishRes.StatusCode.Should().Be(HttpStatusCode.Forbidden);

        // 4. Turn 1 -> isComplete = false
        using var turn1Form = BuildAudioForm(TestMediaFixtures.CreateValidWavBytes(64), "turn1.wav", "audio/wav");
        var turn1Res = await client.PostAsync($"/api/practice/speaking/dialogue/{started.DialogueId}/turn", turn1Form);
        turn1Res.StatusCode.Should().Be(HttpStatusCode.OK);
        var turn1 = await turn1Res.Content.ReadFromJsonAsync<DialogueTurnResponse>(JsonOptions);
        turn1!.TurnIndex.Should().Be(1);
        turn1.IsComplete.Should().BeFalse();
        turn1.UserTranscript.Should().NotBeNullOrWhiteSpace();
        turn1.NextQuestion.Should().NotBeNullOrWhiteSpace();
        turn1.NextAudioUrl.Should().StartWith("/api/media/audio/");
        turn1.FinalEvaluation.Should().BeNull();

        // 5. Turn 2 -> isComplete = false
        using var turn2Form = BuildAudioForm(TestMediaFixtures.CreateValidWebmBytes(), "turn2.webm", "audio/webm");
        var turn2Res = await client.PostAsync($"/api/practice/speaking/dialogue/{started.DialogueId}/turn", turn2Form);
        turn2Res.StatusCode.Should().Be(HttpStatusCode.OK);
        var turn2 = await turn2Res.Content.ReadFromJsonAsync<DialogueTurnResponse>(JsonOptions);
        turn2!.TurnIndex.Should().Be(2);
        turn2.IsComplete.Should().BeFalse();

        // 6. Turn 3 (final) -> isComplete = true + finalEvaluation
        using var turn3Form = BuildAudioForm(TestMediaFixtures.CreateValidMp3Id3Bytes(), "turn3.mp3", "audio/mpeg");
        var turn3Res = await client.PostAsync($"/api/practice/speaking/dialogue/{started.DialogueId}/turn", turn3Form);
        turn3Res.StatusCode.Should().Be(HttpStatusCode.OK);
        var turn3 = await turn3Res.Content.ReadFromJsonAsync<DialogueTurnResponse>(JsonOptions);
        turn3!.TurnIndex.Should().Be(3);
        turn3.IsComplete.Should().BeTrue();
        turn3.NextQuestion.Should().BeNull();
        turn3.FinalEvaluation.Should().NotBeNull();
        turn3.FinalEvaluation!.EstimatedCefr.Should().Be(CefrLevel.B2);
        turn3.FinalEvaluation.Scores.Keys.Should().Contain(
            ["interactiveCommunication", "grammarAndVocabulary", "pronunciation", "coherence", "globalAchievement"]);
        turn3.FinalEvaluation.PerTurnTips.Should().HaveCount(3);
        turn3.FinalEvaluation.ImprovementChecklist.Should().NotBeEmpty();

        // 7. Modifying already-completed dialogue -> 400 ProblemDetails
        using var extraForm = BuildAudioForm(TestMediaFixtures.CreateValidWavBytes(64), "turn4.wav", "audio/wav");
        var extraRes = await client.PostAsync($"/api/practice/speaking/dialogue/{started.DialogueId}/turn", extraForm);
        extraRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);

        var postCompleteFinish = await client.PostAsync($"/api/practice/speaking/dialogue/{started.DialogueId}/finish", null);
        postCompleteFinish.StatusCode.Should().Be(HttpStatusCode.BadRequest);

        // 8. Verify DB persistence
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var savedDialogue = await db.SpeakingDialogues
            .Include(d => d.Turns)
            .AsNoTracking()
            .FirstOrDefaultAsync(d => d.Id == started.DialogueId);

        savedDialogue.Should().NotBeNull();
        savedDialogue!.UserId.Should().Be(userId);
        savedDialogue.Status.Should().Be(DialogueStatus.Completed);
        savedDialogue.Turns.Should().HaveCount(3);
        savedDialogue.FinalFeedbackJson.Should().NotBeNullOrWhiteSpace();
    }

    [Fact]
    public async Task DialogueEarlyFinish_AfterOneAnsweredTurn_SucceedsWithBuiltInMock()
    {
        var (client, _) = await CreateClientWithAiConfigAsync(providerMode: "Mock", baseUrl: "mock://local");
        using var disposeClient = client;

        var startRes = await client.PostAsJsonAsync("/api/practice/speaking/dialogue/start", new
        {
            cefrLevel = "A2"
        });
        startRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var started = await startRes.Content.ReadFromJsonAsync<DialogueStartResponse>(JsonOptions);

        using var turn1Form = BuildAudioForm(TestMediaFixtures.CreateValidWavBytes(64), "turn1.wav", "audio/wav");
        var turn1Res = await client.PostAsync($"/api/practice/speaking/dialogue/{started!.DialogueId}/turn", turn1Form);
        turn1Res.StatusCode.Should().Be(HttpStatusCode.OK);

        var finishRes = await client.PostAsync($"/api/practice/speaking/dialogue/{started.DialogueId}/finish", null);
        finishRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var finished = await finishRes.Content.ReadFromJsonAsync<DialogueFinishResponse>(JsonOptions);
        finished!.DialogueId.Should().Be(started.DialogueId);
        finished.FinalEvaluation.PerTurnTips.Should().HaveCount(1);
        finished.FinalEvaluation.OverallFeedback.Should().NotBeNullOrWhiteSpace();
    }
}
