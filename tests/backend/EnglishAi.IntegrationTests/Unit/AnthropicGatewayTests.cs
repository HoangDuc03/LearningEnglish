using System.Net;
using System.Text;
using System.Text.Json;
using EnglishAi.Application.Abstractions.Ai;
using EnglishAi.Domain.Enums;
using EnglishAi.Infrastructure.Ai;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace EnglishAi.IntegrationTests.Unit;

public sealed class AnthropicGatewayTests
{
    [Fact]
    public async Task TestConnectivityAsync_AnthropicMode_SendsMessagesPayloadAndParsesTextBlock()
    {
        HttpRequestMessage? capturedReq = null;
        string? capturedBody = null;

        var handler = new CaptureHandler(async req =>
        {
            capturedReq = req;
            capturedBody = req.Content is not null ? await req.Content.ReadAsStringAsync() : null;
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(
                    """
                    {
                      "id": "msg_123",
                      "type": "message",
                      "role": "assistant",
                      "content": [
                        { "type": "thinking", "thinking": "checking connectivity" },
                        { "type": "text", "text": "```json\n{\"ok\":true}\n```" }
                      ]
                    }
                    """,
                    Encoding.UTF8,
                    "application/json")
            };
        });

        var gateway = new OpenAiCompatibleGateway(
            new SingleHandlerFactory(handler),
            new DisabledEdgeTtsClient(),
            NullLogger<OpenAiCompatibleGateway>.Instance);

        var settings = new AiConnectionSettings(
            ProviderMode: ProviderMode.Anthropic,
            BaseUrl: "https://1gw.gwai.cloud",
            ApiKey: null,
            ChatModel: "deepseek-v4.1-flash",
            SttModel: "whisper-1",
            TtsModel: "tts-1",
            ChatPath: "/v1/chat/completions",
            SttPath: "/v1/audio/transcriptions",
            TtsPath: "/v1/audio/speech",
            TimeoutSeconds: 30,
            TtsEngine: TtsEngine.EdgeTts,
            TtsVoice: "en-US-AriaNeural",
            ChatBaseUrl: "https://1gw.gwai.cloud",
            ChatApiKey: "sk-ant-test-key");

        var result = await gateway.TestConnectivityAsync(settings, CancellationToken.None, AiTestTarget.Chat);

        Assert.True(result.Success);
        Assert.True(result.ChatOk);
        Assert.False(result.SttOk);
        Assert.False(result.TtsOk);
        Assert.NotNull(capturedReq);
        Assert.Equal("https://1gw.gwai.cloud/v1/messages", capturedReq!.RequestUri!.ToString());
        Assert.True(capturedReq.Headers.TryGetValues("x-api-key", out var apiKeyValues));
        Assert.Equal("sk-ant-test-key", Assert.Single(apiKeyValues));
        Assert.True(capturedReq.Headers.TryGetValues("anthropic-version", out var versionValues));
        Assert.Equal("2023-06-01", Assert.Single(versionValues));

        Assert.NotNull(capturedBody);
        using var reqDoc = JsonDocument.Parse(capturedBody!);
        Assert.Equal("deepseek-v4.1-flash", reqDoc.RootElement.GetProperty("model").GetString());
        Assert.True(reqDoc.RootElement.GetProperty("max_tokens").GetInt32() > 0);
        Assert.True(reqDoc.RootElement.TryGetProperty("system", out _));
        Assert.False(reqDoc.RootElement.TryGetProperty("response_format", out _));
    }

    [Fact]
    public void IsAnthropicChat_DetectsCustomEndpointMessagesPath()
    {
        var settings = new AiConnectionSettings(
            ProviderMode: ProviderMode.CustomEndpoint,
            BaseUrl: "https://1gw.gwai.cloud",
            ApiKey: "sk-test",
            ChatModel: "deepseek-v4.1-flash",
            SttModel: "whisper-1",
            TtsModel: "tts-1",
            ChatPath: "/v1/messages",
            SttPath: "/v1/audio/transcriptions",
            TtsPath: "/v1/audio/speech",
            TimeoutSeconds: 30);

        var uri = OpenAiCompatibleGateway.ResolveChatEndpointUri(settings);
        Assert.Equal("https://1gw.gwai.cloud/v1/messages", uri.ToString());
        Assert.True(OpenAiCompatibleGateway.IsAnthropicChat(settings, uri));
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

    private sealed class CaptureHandler(Func<HttpRequestMessage, Task<HttpResponseMessage>> responder) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            responder(request);
    }
}
