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
public sealed class AiConfigAndGatewayTests
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    private readonly IntegrationTestWebAppFactory _factory;

    public AiConfigAndGatewayTests(IntegrationTestWebAppFactory factory)
    {
        _factory = factory;
    }

    private async Task<(HttpClient Client, Guid UserId)> CreateAuthenticatedClientAsync()
    {
        var client = _factory.CreateClient();
        var guestRes = await client.PostAsJsonAsync("/api/auth/guest", new { displayName = "AI Tester", targetCefr = "A2" });
        guestRes.EnsureSuccessStatusCode();
        var auth = await guestRes.Content.ReadFromJsonAsync<AuthResponse>(JsonOptions);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", auth!.Token);
        return (client, auth.User.Id);
    }

    [Fact]
    public async Task UpsertAndGet_EncryptsKeyInDatabaseAndMasksInResponse()
    {
        var (client, userId) = await CreateAuthenticatedClientAsync();
        using var disposeClient = client;

        const string secretKey = "sk-live-secret-key-9876";
        var putRes = await client.PutAsJsonAsync("/api/ai-config", new
        {
            name = "Primary Mock AI",
            providerMode = "Custom", // Verify Custom -> CustomEndpoint alias
            baseUrl = _factory.MockAi.BaseUrl,
            apiKey = secretKey,
            chatModel = "gpt-4o-mini",
            sttModel = "whisper-1",
            ttsModel = "tts-1",
            timeoutSeconds = 30,
            isActive = true
        });
        putRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var upserted = await putRes.Content.ReadFromJsonAsync<UpsertAiConfigResponse>(JsonOptions);
        upserted!.Config.ProviderMode.Should().Be(ProviderMode.CustomEndpoint);
        upserted.Config.MaskedApiKey.Should().Be("sk-***9876");

        var getRes = await client.GetAsync("/api/ai-config");
        getRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var rawJson = await getRes.Content.ReadAsStringAsync();
        rawJson.Should().NotContain(secretKey);

        var list = JsonSerializer.Deserialize<AiConfigListResponse>(rawJson, JsonOptions);
        list!.Configs.Should().ContainSingle(c => c.MaskedApiKey == "sk-***9876");

        // Verify database stores ciphertext, not plaintext
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var savedRow = await db.AiProviderConfigs.AsNoTracking().FirstAsync(c => c.UserId == userId);
        savedRow.ApiKeyEncrypted.Should().NotBeNullOrWhiteSpace();
        savedRow.ApiKeyEncrypted.Should().NotContain(secretKey);
        savedRow.ApiKeyEncrypted.Should().NotContain("9876");
    }

    [Theory]
    [InlineData("http://169.254.169.254/latest/meta-data")]
    [InlineData("http://10.0.0.5:8080/v1")]
    [InlineData("http://192.168.1.100/v1")]
    [InlineData("file:///etc/passwd")]
    public async Task PutAndTest_RejectBlockedSsrfUrlsWith422(string blockedUrl)
    {
        var (client, _) = await CreateAuthenticatedClientAsync();
        using var disposeClient = client;

        var putRes = await client.PutAsJsonAsync("/api/ai-config", new
        {
            name = "SSRF Attempt",
            providerMode = "OpenAiCompatible",
            baseUrl = blockedUrl,
            chatModel = "gpt-4o-mini",
            sttModel = "whisper-1",
            ttsModel = "tts-1",
            timeoutSeconds = 30,
            isActive = true
        });
        putRes.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);
        putRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");

        var testRes = await client.PostAsJsonAsync("/api/ai-config/test", new
        {
            baseUrl = blockedUrl,
            providerMode = "OpenAiCompatible"
        });
        testRes.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);
    }

    [Fact]
    public async Task TestAiConfig_AgainstLiveMockAi_ReturnsChatSttTtsSuccess()
    {
        var (client, _) = await CreateAuthenticatedClientAsync();
        using var disposeClient = client;

        await client.PutAsJsonAsync("/api/ai-config", new
        {
            name = "Live Mock AI",
            providerMode = "OpenAiCompatible",
            baseUrl = _factory.MockAi.BaseUrl,
            apiKey = "sk-mock-1234",
            chatModel = "gpt-4o-mini",
            sttModel = "whisper-1",
            ttsModel = "tts-1",
            timeoutSeconds = 30,
            isActive = true
        });

        var testRes = await client.PostAsync("/api/ai-config/test", content: null);
        testRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var result = await testRes.Content.ReadFromJsonAsync<TestAiConfigResponse>(JsonOptions);

        result!.Success.Should().BeTrue();
        result.ChatOk.Should().BeTrue();
        result.SttOk.Should().BeTrue();
        result.TtsOk.Should().BeTrue();
        result.LatencyMs.Should().BeGreaterThan(0);
    }

    [Fact]
    public async Task TestAiConfig_WhenUpstreamReturns503OrIsUnreachable_Returns502()
    {
        var (client, _) = await CreateAuthenticatedClientAsync();
        using var disposeClient = client;

        // 1. Unreachable port on 127.0.0.1 -> 502
        var unusedPort = MockAiProcessFixture.GetAvailableTcpPort();
        var unreachableRes = await client.PostAsJsonAsync("/api/ai-config/test", new
        {
            baseUrl = $"http://127.0.0.1:{unusedPort}/v1",
            providerMode = "OpenAiCompatible"
        });
        unreachableRes.StatusCode.Should().Be(HttpStatusCode.BadGateway);
        unreachableRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");

        // 2. Upstream returning HTTP 503 -> 502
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

        var upstreamFailRes = await client.PostAsJsonAsync("/api/ai-config/test", new
        {
            baseUrl = $"http://127.0.0.1:{failingPort}/v1",
            providerMode = "OpenAiCompatible"
        });
        await serverTask;

        upstreamFailRes.StatusCode.Should().Be(HttpStatusCode.BadGateway);
        upstreamFailRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
    }
}
