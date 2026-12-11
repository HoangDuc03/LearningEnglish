using System.Buffers.Binary;
using System.Net;
using System.Text;
using EnglishAi.Application.Abstractions.Ai;
using EnglishAi.Domain.Enums;
using EnglishAi.Domain.Exceptions;
using EnglishAi.Infrastructure.Ai;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace EnglishAi.IntegrationTests.Unit;

public sealed class EdgeTtsClientTests
{
    [Fact]
    public void GenerateSecMsGec_Returns64CharUppercaseHexDeterministicForWindow()
    {
        var t1 = new DateTimeOffset(2026, 12, 6, 9, 1, 0, TimeSpan.Zero);
        var t2 = new DateTimeOffset(2026, 12, 6, 9, 4, 59, TimeSpan.Zero);
        var t3 = new DateTimeOffset(2026, 12, 6, 9, 5, 0, TimeSpan.Zero);

        var gec1 = EdgeTtsClient.GenerateSecMsGec("6A5AA1D4EAFF4E9FB37E23D68491D6F4", t1);
        var gec2 = EdgeTtsClient.GenerateSecMsGec("6A5AA1D4EAFF4E9FB37E23D68491D6F4", t2);
        var gec3 = EdgeTtsClient.GenerateSecMsGec("6A5AA1D4EAFF4E9FB37E23D68491D6F4", t3);

        Assert.Equal(81, gec1.Length);
        Assert.Matches("^[0-9A-F]{16}-[0-9A-F]{64}$", gec1);
        Assert.Equal(gec1, gec2);
        Assert.NotEqual(gec1, gec3);
    }

    [Fact]
    public void ToServiceVoiceName_ConvertsValidVoiceAndRejectsInvalid()
    {
        var full = EdgeTtsClient.ToServiceVoiceName("en-US-AriaNeural");
        Assert.Equal("Microsoft Server Speech Text to Speech Voice (en-US, AriaNeural)", full);

        Assert.True(EdgeTtsClient.IsEdgeVoiceName("en-GB-SoniaNeural"));
        Assert.False(EdgeTtsClient.IsEdgeVoiceName("alloy"));
        Assert.Throws<ValidationDomainException>(() => EdgeTtsClient.ToServiceVoiceName("alloy"));
    }

    [Fact]
    public void SplitText_SplitsOnSentenceBoundariesWithinLimit()
    {
        var text = "First sentence is here. Second sentence follows cleanly! Third sentence ends the paragraph.";
        var chunks = EdgeTtsClient.SplitText(text, maxChars: 45);

        Assert.Equal(3, chunks.Count);
        Assert.All(chunks, c => Assert.True(c.Length <= 45));
    }

    [Fact]
    public void ExtractAudioPayload_ReadsAudioFrameAndSkipsMetadataFrame()
    {
        var audioHeaders = Encoding.ASCII.GetBytes("X-RequestId:abc\r\nPath:audio\r\n");
        var mp3Payload = new byte[] { 0x49, 0x44, 0x33, 0x04, 0x00 };
        var audioFrame = new byte[2 + audioHeaders.Length + mp3Payload.Length];
        BinaryPrimitives.WriteUInt16BigEndian(audioFrame.AsSpan(0, 2), (ushort)audioHeaders.Length);
        Buffer.BlockCopy(audioHeaders, 0, audioFrame, 2, audioHeaders.Length);
        Buffer.BlockCopy(mp3Payload, 0, audioFrame, 2 + audioHeaders.Length, mp3Payload.Length);

        var extracted = EdgeTtsClient.ExtractAudioPayload(audioFrame);
        Assert.Equal(mp3Payload, extracted);

        var metaHeaders = Encoding.ASCII.GetBytes("Path:audio.metadata\r\n");
        var metaFrame = new byte[2 + metaHeaders.Length + 2];
        BinaryPrimitives.WriteUInt16BigEndian(metaFrame.AsSpan(0, 2), (ushort)metaHeaders.Length);
        Buffer.BlockCopy(metaHeaders, 0, metaFrame, 2, metaHeaders.Length);
        Assert.Empty(EdgeTtsClient.ExtractAudioPayload(metaFrame));
    }

    [Fact]
    public async Task Gateway_DefaultsToEdgeTts_AndFallsBackToProviderOnFailure()
    {
        var mp3Bytes = new byte[] { 0x49, 0x44, 0x33, 0x03, 0x00, 0x01 };
        var providerBytes = OpenAiCompatibleGateway.CreateSineWaveWavBytes(durationSeconds: 1);

        var edgeClient = new StubEdgeTtsClient(enabled: true, resultBytes: mp3Bytes);
        var httpFactory = new StubHttpClientFactory(providerBytes);
        var gateway = new OpenAiCompatibleGateway(
            httpFactory,
            edgeClient,
            NullLogger<OpenAiCompatibleGateway>.Instance);

        var settings = new AiConnectionSettings(
            ProviderMode: ProviderMode.OpenAiCompatible,
            BaseUrl: "https://api.example.test/v1",
            ApiKey: "sk-test",
            ChatModel: "gpt-4o-mini",
            SttModel: "whisper-1",
            TtsModel: "tts-1",
            ChatPath: "/v1/chat/completions",
            SttPath: "/v1/audio/transcriptions",
            TtsPath: "/v1/audio/speech",
            TimeoutSeconds: 30);

        Assert.Equal(TtsEngine.EdgeTts, settings.TtsEngine);

        // 1. Default EdgeTts uses Edge-TTS and normalizes "alloy" to configured Edge voice
        var edgeResult = await gateway.SynthesizeSpeechAsync(settings, "Hello world", "alloy", CancellationToken.None);
        Assert.Equal(mp3Bytes, edgeResult);
        Assert.Equal("en-US-AriaNeural", edgeClient.LastVoice);

        // 2. Provider mode bypasses Edge-TTS
        var providerSettings = settings with { TtsEngine = TtsEngine.Provider };
        var providerResult = await gateway.SynthesizeSpeechAsync(providerSettings, "Hello world", "alloy", CancellationToken.None);
        Assert.Equal(providerBytes, providerResult);

        // 3. EdgeTts failure falls back to configured Provider endpoint
        edgeClient.ShouldThrow = true;
        var fallbackResult = await gateway.SynthesizeSpeechAsync(settings, "Hello world", "alloy", CancellationToken.None);
        Assert.Equal(providerBytes, fallbackResult);
    }

    [Fact]
    public void ResolveEndpointUri_UsesPerCapabilityBaseUrlOverridesWhenPresent()
    {
        var settings = new AiConnectionSettings(
            ProviderMode: ProviderMode.OpenAiCompatible,
            BaseUrl: "https://default.example.test/v1",
            ApiKey: null,
            ChatModel: "gpt-4o-mini",
            SttModel: "whisper-1",
            TtsModel: "tts-1",
            ChatPath: "/v1/chat/completions",
            SttPath: "/v1/audio/transcriptions",
            TtsPath: "/v1/audio/speech",
            TimeoutSeconds: 30,
            ChatBaseUrl: "https://chat.example.test/v1",
            SttBaseUrl: "https://stt.example.test",
            TtsBaseUrl: null);

        Assert.Equal(
            "https://chat.example.test/v1/chat/completions",
            OpenAiCompatibleGateway.ResolveEndpointUri(settings, settings.ChatBaseUrl, settings.ChatPath, "/v1/chat/completions").ToString());

        Assert.Equal(
            "https://stt.example.test/v1/audio/transcriptions",
            OpenAiCompatibleGateway.ResolveEndpointUri(settings, settings.SttBaseUrl, settings.SttPath, "/v1/audio/transcriptions").ToString());

        Assert.Equal(
            "https://default.example.test/v1/audio/speech",
            OpenAiCompatibleGateway.ResolveEndpointUri(settings, settings.TtsBaseUrl, settings.TtsPath, "/v1/audio/speech").ToString());
    }

    [Fact]
    public void ParseDialogueSegments_StripsSpeakerNamesAndAssignsMatchingMaleAndFemaleVoices()
    {
        var transcript = """
            Ben: Hey, Emma! Long time no see.
            Emma: Hi, Ben! I started a new job last week.
            Ben: Wow, that's great!
            """;

        var segments = EdgeTtsClient.ParseDialogueSegments(transcript, "en-US-AriaNeural");

        Assert.Equal(3, segments.Count);
        Assert.Equal("en-US-GuyNeural", segments[0].Voice);
        Assert.Equal("Hey, Emma! Long time no see.", segments[0].Text);
        Assert.Equal("en-US-AriaNeural", segments[1].Voice);
        Assert.Equal("Hi, Ben! I started a new job last week.", segments[1].Text);
        Assert.Equal("en-US-GuyNeural", segments[2].Voice);
        Assert.Equal("Wow, that's great!", segments[2].Text);

        // When only one speaker name is recognized (Maya = female), the other (Alex) gets male.
        var partial = "Alex: Hi Maya!\nMaya: Hello Alex!";
        var partialSegments = EdgeTtsClient.ParseDialogueSegments(partial, "en-US-AriaNeural");
        Assert.Equal("en-US-GuyNeural", partialSegments[0].Voice);
        Assert.Equal("en-US-AriaNeural", partialSegments[1].Voice);
    }

    [Fact]
    public void ParseDialogueSegments_RespectsGenderedLabelsAndLeavesMonologueSingleVoice()
    {
        var dialogue = "Man: Good morning.\nWoman: Hello there!";
        var dialogueSegments = EdgeTtsClient.ParseDialogueSegments(dialogue, "en-GB-SoniaNeural");

        Assert.Equal(2, dialogueSegments.Count);
        Assert.Equal("en-GB-RyanNeural", dialogueSegments[0].Voice);
        Assert.Equal("Good morning.", dialogueSegments[0].Text);
        Assert.Equal("en-GB-SoniaNeural", dialogueSegments[1].Voice);
        Assert.Equal("Hello there!", dialogueSegments[1].Text);

        var monologue = "Today we will talk about sustainable travel in Europe.";
        var monologueSegments = EdgeTtsClient.ParseDialogueSegments(monologue, "en-US-AriaNeural");

        Assert.Single(monologueSegments);
        Assert.Equal("en-US-AriaNeural", monologueSegments[0].Voice);
        Assert.Equal(monologue, monologueSegments[0].Text);
    }

    private sealed class StubEdgeTtsClient(bool enabled, byte[] resultBytes) : IEdgeTtsClient
    {
        public bool IsEnabled { get; } = enabled;
        public bool ShouldThrow { get; set; }
        public string? LastVoice { get; private set; }

        public Task<byte[]> SynthesizeAsync(string text, string voice, CancellationToken ct)
        {
            LastVoice = voice;
            if (ShouldThrow)
            {
                throw new UpstreamAiException("Simulated Edge-TTS outage");
            }

            return Task.FromResult(resultBytes);
        }
    }

    private sealed class StubHttpClientFactory(byte[] responseBytes) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) =>
            new(new StubHandler(responseBytes));
    }

    private sealed class StubHandler(byte[] responseBytes) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new ByteArrayContent(responseBytes)
            });
    }
}
