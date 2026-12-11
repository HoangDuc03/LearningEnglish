using System.Net;
using System.Text;
using EnglishAi.Application.Abstractions.Ai;
using EnglishAi.Domain.Enums;
using EnglishAi.Infrastructure.Ai;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace EnglishAi.IntegrationTests.Unit;

public sealed class PronunciationAssessorTests
{
    [Fact]
    public void ParseWhisperVerboseJson_ExtractsClarityWpmPausesAndLowClaritySegments()
    {
        var json = """
            {
              "text": "I really enjoy reading books every weekend.",
              "duration": 4.0,
              "segments": [
                { "text": "I really enjoy", "avg_logprob": -0.15 },
                { "text": "reading books every weekend.", "avg_logprob": -0.65 }
              ],
              "words": [
                { "word": "I", "start": 0.0, "end": 0.2 },
                { "word": "really", "start": 0.25, "end": 0.6 },
                { "word": "enjoy", "start": 0.65, "end": 1.0 },
                { "word": "reading", "start": 2.1, "end": 2.5 },
                { "word": "books", "start": 2.55, "end": 2.9 },
                { "word": "every", "start": 2.95, "end": 3.3 },
                { "word": "weekend.", "start": 3.35, "end": 3.9 }
              ]
            }
            """;

        var (text, metrics) = PronunciationAssessor.ParseWhisperVerboseJson(json);

        Assert.Equal("I really enjoy reading books every weekend.", text);
        Assert.NotNull(metrics);
        Assert.Equal("WhisperAcoustic", metrics!.Source);
        Assert.Equal(105.0, metrics.SpeechRateWpm);
        Assert.Equal(1, metrics.LongPauseCount);
        Assert.Equal(1.1, metrics.MaxPauseSeconds);
        Assert.Equal(-0.4, metrics.AvgLogProb);
        Assert.NotNull(metrics.PronunciationScore);
        Assert.Single(metrics.LowClaritySegments);
        Assert.Contains("reading books every weekend.", metrics.LowClaritySegments);
    }

    [Fact]
    public void ParseAzureResponse_ExtractsScoresAndWordIssues()
    {
        var azureJson = """
            {
              "RecognitionStatus": "Success",
              "NBest": [
                {
                  "AccuracyScore": 84.5,
                  "FluencyScore": 79.0,
                  "CompletenessScore": 100.0,
                  "ProsodyScore": 81.2,
                  "PronScore": 83.4,
                  "Words": [
                    { "Word": "think", "AccuracyScore": 58.0, "ErrorType": "Mispronunciation" },
                    { "Word": "books", "AccuracyScore": 96.0, "ErrorType": "None" }
                  ]
                }
              ]
            }
            """;

        var metrics = PronunciationAssessor.ParseAzureResponse(azureJson);

        Assert.NotNull(metrics);
        Assert.Equal("AzureSpeech", metrics!.Source);
        Assert.Equal(84.5, metrics.AccuracyScore);
        Assert.Equal(79.0, metrics.FluencyScore);
        Assert.Equal(100.0, metrics.CompletenessScore);
        Assert.Equal(81.2, metrics.ProsodyScore);
        Assert.Equal(83.4, metrics.PronunciationScore);
        var issue = Assert.Single(metrics.WordIssues);
        Assert.Equal("think", issue.Word);
        Assert.Equal("Mispronunciation", issue.ErrorType);
    }

    [Fact]
    public async Task TranscribeWithMetricsAsync_FallsBackToWhisperWhenAzureReturns429QuotaExceeded()
    {
        var whisperVerboseJson = """
            {
              "text": "Hello from speaking test.",
              "duration": 2.0,
              "segments": [{ "text": "Hello from speaking test.", "avg_logprob": -0.2 }],
              "words": [
                { "word": "Hello", "start": 0.0, "end": 0.4 },
                { "word": "from", "start": 0.45, "end": 0.8 },
                { "word": "speaking", "start": 0.85, "end": 1.3 },
                { "word": "test.", "start": 1.35, "end": 1.8 }
              ]
            }
            """;

        var handler = new RoutingHandler(req =>
        {
            if (req.RequestUri!.Host.EndsWith("speech.microsoft.com", StringComparison.OrdinalIgnoreCase))
            {
                return Task.FromResult(new HttpResponseMessage((HttpStatusCode)429)
                {
                    Content = new StringContent("Quota exceeded")
                });
            }

            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(whisperVerboseJson, Encoding.UTF8, "application/json")
            });
        });

        var gateway = new OpenAiCompatibleGateway(
            new SingleHandlerFactory(handler),
            new DisabledEdgeTtsClient(),
            NullLogger<OpenAiCompatibleGateway>.Instance);

        var settings = new AiConnectionSettings(
            ProviderMode: ProviderMode.OpenAiCompatible,
            BaseUrl: "https://api.groq.com/openai/v1",
            ApiKey: "gsk-test",
            ChatModel: "deepseek-v4.1-flash",
            SttModel: "whisper-large-v3-turbo",
            TtsModel: "tts-1",
            ChatPath: "/v1/chat/completions",
            SttPath: "/v1/audio/transcriptions",
            TtsPath: "/v1/audio/speech",
            TimeoutSeconds: 30,
            AzureSpeechRegion: "southeastasia",
            AzureSpeechKey: "azure-key-test");

        var wav = OpenAiCompatibleGateway.CreateSilentWavBytes(16000, 1);
        await using var ms = new MemoryStream(wav);
        var result = await gateway.TranscribeWithMetricsAsync(settings, ms, "sample.wav", "audio/wav", CancellationToken.None);

        Assert.Equal("Hello from speaking test.", result.Text);
        Assert.NotNull(result.Pronunciation);
        Assert.Equal("WhisperAcoustic", result.Pronunciation!.Source);
        Assert.Equal(120.0, result.Pronunciation.SpeechRateWpm);
    }

    [Fact]
    public async Task TestConnectivityAsync_AzureSpeechTarget_CallsIssueTokenEndpointWithKey()
    {
        HttpRequestMessage? capturedReq = null;
        var handler = new RoutingHandler(req =>
        {
            capturedReq = req;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("fake-jwt-token")
            });
        });

        var gateway = new OpenAiCompatibleGateway(
            new SingleHandlerFactory(handler),
            new DisabledEdgeTtsClient(),
            NullLogger<OpenAiCompatibleGateway>.Instance);

        var settings = new AiConnectionSettings(
            ProviderMode: ProviderMode.OpenAiCompatible,
            BaseUrl: "mock://local",
            ApiKey: null,
            ChatModel: "deepseek-v4.1-flash",
            SttModel: "whisper-large-v3-turbo",
            TtsModel: "tts-1",
            ChatPath: "/v1/chat/completions",
            SttPath: "/v1/audio/transcriptions",
            TtsPath: "/v1/audio/speech",
            TimeoutSeconds: 30,
            AzureSpeechRegion: "southeastasia",
            AzureSpeechKey: "azure-test-key");

        var result = await gateway.TestConnectivityAsync(settings, CancellationToken.None, AiTestTarget.AzureSpeech);

        Assert.True(result.Success);
        Assert.NotNull(capturedReq);
        Assert.Equal("https://southeastasia.api.cognitive.microsoft.com/sts/v1.0/issueToken", capturedReq!.RequestUri!.ToString());
        Assert.True(capturedReq.Headers.TryGetValues("Ocp-Apim-Subscription-Key", out var keys));
        Assert.Equal("azure-test-key", Assert.Single(keys));
    }

    private sealed class DisabledEdgeTtsClient : IEdgeTtsClient
    {
        public bool IsEnabled => false;
        public Task<byte[]> SynthesizeAsync(string text, string voice, CancellationToken ct) =>
            Task.FromResult(Array.Empty<byte>());
    }

    private sealed class SingleHandlerFactory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    private sealed class RoutingHandler(Func<HttpRequestMessage, Task<HttpResponseMessage>> responder) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            responder(request);
    }
}
