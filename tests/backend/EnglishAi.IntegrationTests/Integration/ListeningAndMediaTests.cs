using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text;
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
public sealed class ListeningAndMediaTests
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    private readonly IntegrationTestWebAppFactory _factory;

    public ListeningAndMediaTests(IntegrationTestWebAppFactory factory)
    {
        _factory = factory;
    }

    private async Task<(HttpClient Client, Guid UserId)> CreateClientWithAiConfigAsync(
        string providerMode = "OpenAiCompatible",
        string? baseUrl = null)
    {
        var client = _factory.CreateClient();
        var guestRes = await client.PostAsJsonAsync("/api/auth/guest", new { displayName = "Listening Tester", targetCefr = "B1" });
        guestRes.EnsureSuccessStatusCode();
        var auth = await guestRes.Content.ReadFromJsonAsync<AuthResponse>(JsonOptions);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", auth!.Token);

        var putRes = await client.PutAsJsonAsync("/api/ai-config", new
        {
            name = "Test Provider",
            providerMode,
            baseUrl = baseUrl ?? _factory.MockAi.BaseUrl,
            apiKey = "sk-test-1234",
            chatModel = "gpt-4o-mini",
            sttModel = "whisper-1",
            ttsModel = "tts-1",
            timeoutSeconds = 30,
            isActive = true
        });
        putRes.StatusCode.Should().Be(HttpStatusCode.OK);
        return (client, auth.User.Id);
    }

    [Fact]
    public async Task PracticeEndpoints_WithoutAuthOrWithoutAiConfig_ReturnExpectedErrors()
    {
        using var anonClient = _factory.CreateClient();
        var unauthRes = await anonClient.PostAsJsonAsync("/api/practice/listening/generate", new
        {
            cefrLevel = "A2",
            topicIds = Array.Empty<Guid>(),
            questionCount = 3,
            generateAudio = false
        });
        unauthRes.StatusCode.Should().Be(HttpStatusCode.Unauthorized);

        var unauthMedia = await anonClient.GetAsync($"/api/media/audio/{Guid.NewGuid()}");
        unauthMedia.StatusCode.Should().Be(HttpStatusCode.Unauthorized);

        var guestRes = await anonClient.PostAsJsonAsync("/api/auth/guest", new { displayName = "No AI User", targetCefr = "A2" });
        guestRes.EnsureSuccessStatusCode();
        var auth = await guestRes.Content.ReadFromJsonAsync<AuthResponse>(JsonOptions);
        anonClient.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", auth!.Token);

        var noConfigRes = await anonClient.PostAsJsonAsync("/api/practice/listening/generate", new
        {
            cefrLevel = "A2",
            topicIds = Array.Empty<Guid>(),
            questionCount = 3,
            generateAudio = false
        });
        noConfigRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        noConfigRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
    }

    [Fact]
    public async Task ListeningGenerateStreamAndSubmit_FullLifecycleWithTtsAndRangeAndDbPersistence()
    {
        var (client, userId) = await CreateClientWithAiConfigAsync();
        using var disposeClient = client;

        // Fetch a real seeded B1 topic
        var topicsRes = await client.GetAsync("/api/curriculum/topics?cefr=B1");
        topicsRes.EnsureSuccessStatusCode();
        var topics = await topicsRes.Content.ReadFromJsonAsync<TopicListResponse>(JsonOptions);
        var topicId = topics!.Topics.First().Id;

        // 1. Generate listening with TTS and questionCount = 5
        var genRes = await client.PostAsJsonAsync("/api/practice/listening/generate", new
        {
            cefrLevel = "B1",
            topicIds = new[] { topicId },
            questionCount = 5,
            generateAudio = true
        });
        genRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var generated = await genRes.Content.ReadFromJsonAsync<ListeningGenerateResponse>(JsonOptions);

        generated!.SessionId.Should().NotBeEmpty();
        generated.Title.Should().NotBeNullOrWhiteSpace();
        generated.AudioAssetId.Should().NotBeNull();
        generated.AudioUrl.Should().Be($"/api/media/audio/{generated.AudioAssetId}");
        generated.MaxPlays.Should().BeNull();
        generated.Questions.Should().HaveCount(5);
        generated.Questions.Should().OnlyContain(q => q.Skill == Skill.Listening);

        // 2. Full audio stream -> 200 audio/wav + Accept-Ranges: bytes
        var audioRes = await client.GetAsync(generated.AudioUrl);
        audioRes.StatusCode.Should().Be(HttpStatusCode.OK);
        audioRes.Content.Headers.ContentType?.MediaType.Should().Be("audio/wav");
        audioRes.Headers.AcceptRanges.Should().Contain("bytes");
        var fullAudioBytes = await audioRes.Content.ReadAsByteArrayAsync();
        fullAudioBytes.Length.Should().BeGreaterThan(44);
        Encoding.ASCII.GetString(fullAudioBytes, 0, 4).Should().Be("RIFF");
        Encoding.ASCII.GetString(fullAudioBytes, 8, 4).Should().Be("WAVE");

        // 3. Partial Range request -> 206 Partial Content
        var rangeReq = new HttpRequestMessage(HttpMethod.Get, generated.AudioUrl);
        rangeReq.Headers.Range = new RangeHeaderValue(0, 99);
        var rangeRes = await client.SendAsync(rangeReq);
        rangeRes.StatusCode.Should().Be(HttpStatusCode.PartialContent);
        rangeRes.Content.Headers.ContentRange.Should().NotBeNull();
        var partialBytes = await rangeRes.Content.ReadAsByteArrayAsync();
        partialBytes.Should().HaveCount(100);

        // 4. Cross-user access -> 403 Forbidden; missing asset -> 404 NotFound
        var (otherClient, _) = await CreateClientWithAiConfigAsync();
        using var disposeOther = otherClient;
        var forbiddenMediaRes = await otherClient.GetAsync(generated.AudioUrl);
        forbiddenMediaRes.StatusCode.Should().Be(HttpStatusCode.Forbidden);

        var notFoundMediaRes = await client.GetAsync($"/api/media/audio/{Guid.NewGuid()}");
        notFoundMediaRes.StatusCode.Should().Be(HttpStatusCode.NotFound);

        // 5. Submit listening answers (first answer correct, second wrong, rest empty)
        var firstQ = generated.Questions[0];
        var submitRes = await client.PostAsJsonAsync($"/api/practice/listening/{generated.SessionId}/submit", new
        {
            answers = new[]
            {
                new { questionId = firstQ.Id, answerText = firstQ.Options.FirstOrDefault() ?? "Near the central library" },
                new { questionId = generated.Questions[1].Id, answerText = "wrong-answer-xyz" }
            }
        });
        submitRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var submitted = await submitRes.Content.ReadFromJsonAsync<ListeningSubmitResponse>(JsonOptions);

        submitted!.MaxScore.Should().Be(5);
        submitted.Score.Should().BeGreaterThanOrEqualTo(0);
        submitted.Transcript.Should().NotBeNullOrWhiteSpace();
        submitted.OverallFeedback.Should().NotBeNullOrWhiteSpace();
        submitted.PerQuestionFeedback.Should().HaveCount(5);
        submitted.PerQuestionFeedback.Should().OnlyContain(f => !string.IsNullOrWhiteSpace(f.Feedback));

        // 6. Verify DB persistence for History compatibility
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var exam = await db.Exams
            .Include(e => e.Questions)
            .Include(e => e.Answers)
            .AsNoTracking()
            .FirstOrDefaultAsync(e => e.Id == generated.SessionId);

        exam.Should().NotBeNull();
        exam!.UserId.Should().Be(userId);
        exam.Mode.Should().Be(ExamMode.Practice);
        exam.Status.Should().Be(ExamStatus.Submitted);
        exam.Questions.Should().HaveCount(5);
        exam.Answers.Should().HaveCount(5);

        // 7. Re-submitting already submitted session -> 400 ProblemDetails
        var resubmitRes = await client.PostAsJsonAsync($"/api/practice/listening/{generated.SessionId}/submit", new
        {
            answers = Array.Empty<object>()
        });
        resubmitRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task ListeningGenerate_WithBuiltInMockModeAndWithoutAudio_Succeeds()
    {
        var (client, _) = await CreateClientWithAiConfigAsync(providerMode: "Mock", baseUrl: "");
        using var disposeClient = client;

        var genRes = await client.PostAsJsonAsync("/api/practice/listening/generate", new
        {
            cefrLevel = "A2",
            topicIds = Array.Empty<Guid>(),
            questionCount = 3,
            generateAudio = true
        });
        genRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var generated = await genRes.Content.ReadFromJsonAsync<ListeningGenerateResponse>(JsonOptions);
        generated!.AudioAssetId.Should().NotBeNull();
        generated.Questions.Should().HaveCount(3);

        var audioRes = await client.GetAsync(generated.AudioUrl);
        audioRes.StatusCode.Should().Be(HttpStatusCode.OK);

        var noAudioRes = await client.PostAsJsonAsync("/api/practice/listening/generate", new
        {
            cefrLevel = "A1",
            topicIds = Array.Empty<Guid>(),
            questionCount = 2,
            generateAudio = false
        });
        noAudioRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var noAudio = await noAudioRes.Content.ReadFromJsonAsync<ListeningGenerateResponse>(JsonOptions);
        noAudio!.AudioAssetId.Should().BeNull();
        noAudio.AudioUrl.Should().BeNull();
        noAudio.Questions.Should().HaveCount(2);
    }

    [Fact]
    public async Task ListeningGenerate_InvalidInputsAndUpstream503_ReturnExpectedProblemDetails()
    {
        var (client, _) = await CreateClientWithAiConfigAsync();
        using var disposeClient = client;

        var invalidCountRes = await client.PostAsJsonAsync("/api/practice/listening/generate", new
        {
            cefrLevel = "A2",
            topicIds = Array.Empty<Guid>(),
            questionCount = 26,
            generateAudio = false
        });
        invalidCountRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);

        var unknownTopicRes = await client.PostAsJsonAsync("/api/practice/listening/generate", new
        {
            cefrLevel = "A2",
            topicIds = new[] { Guid.NewGuid() },
            questionCount = 2,
            generateAudio = false
        });
        unknownTopicRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);

        // Verify mock-ai honors X-Mock-Fail: true -> 503 directly
        using var directClient = new HttpClient();
        using var mockFailReq = new HttpRequestMessage(HttpMethod.Post, $"{_factory.MockAi.BaseUrl}/chat/completions")
        {
            Content = new StringContent("{\"model\":\"gpt-4o-mini\",\"messages\":[]}", Encoding.UTF8, "application/json")
        };
        mockFailReq.Headers.Add("X-Mock-Fail", "true");
        var directFailRes = await directClient.SendAsync(mockFailReq);
        directFailRes.StatusCode.Should().Be(HttpStatusCode.ServiceUnavailable);

        // Verify upstream 503 via AI gateway maps to 502 ProblemDetails
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var failingPort = ((IPEndPoint)listener.LocalEndpoint).Port;
        var serverTask = Task.Run(async () =>
        {
            using var tcp = await listener.AcceptTcpClientAsync();
            await using var stream = tcp.GetStream();
            var buf = new byte[4096];
            _ = await stream.ReadAsync(buf);
            const string responseText =
                "HTTP/1.1 503 Service Unavailable\r\n" +
                "Content-Type: application/json\r\n" +
                "Content-Length: 31\r\n" +
                "Connection: close\r\n\r\n" +
                "{\"error\":\"upstream_unavailable\"}";
            await stream.WriteAsync(Encoding.ASCII.GetBytes(responseText));
            await stream.FlushAsync();
        });

        await client.PutAsJsonAsync("/api/ai-config", new
        {
            name = "Failing Upstream",
            providerMode = "OpenAiCompatible",
            baseUrl = $"http://127.0.0.1:{failingPort}/v1",
            chatModel = "gpt-4o-mini",
            sttModel = "whisper-1",
            ttsModel = "tts-1",
            timeoutSeconds = 10,
            isActive = true
        });

        var gatewayFailRes = await client.PostAsJsonAsync("/api/practice/listening/generate", new
        {
            cefrLevel = "A2",
            topicIds = Array.Empty<Guid>(),
            questionCount = 2,
            generateAudio = false
        });
        await serverTask;
        gatewayFailRes.StatusCode.Should().Be(HttpStatusCode.BadGateway);
        gatewayFailRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
    }

    [Fact]
    public async Task SwaggerJson_GeneratesSuccessfullyWithM3Endpoints()
    {
        using var client = _factory.CreateClient();
        var res = await client.GetAsync("/swagger/v1/swagger.json");
        res.StatusCode.Should().Be(HttpStatusCode.OK);
        var json = await res.Content.ReadAsStringAsync();
        json.Should().Contain("/api/media/audio/{assetId}");
        json.Should().Contain("/api/practice/listening/generate");
        json.Should().Contain("/api/practice/speaking/evaluate");
        json.Should().Contain("/api/practice/speaking/dialogue/start");
        json.Should().Contain("/api/practice/reading/generate");
        json.Should().Contain("/api/practice/writing/prompt");
    }
}
