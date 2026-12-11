using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using EnglishAi.Application.DTOs;
using EnglishAi.Domain.Enums;
using EnglishAi.IntegrationTests.Fixtures;
using FluentAssertions;
using Xunit;

namespace EnglishAi.IntegrationTests.Integration;

[Collection("BackendIntegration")]
public sealed class AuthAndGuestTests
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() }
    };

    private readonly IntegrationTestWebAppFactory _factory;

    public AuthAndGuestTests(IntegrationTestWebAppFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task RegisterLoginDuplicateAndUnauthenticated_BehaveAccordingToContract()
    {
        using var client = _factory.CreateClient();
        var email = $"learner-{Guid.NewGuid():N}@example.com";

        var regRes = await client.PostAsJsonAsync("/api/auth/register",
            new RegisterRequest(email, "Password123!", "Test Learner", CefrLevel.B1), JsonOptions);
        regRes.StatusCode.Should().Be(HttpStatusCode.Created);

        var regBody = await regRes.Content.ReadFromJsonAsync<AuthResponse>(JsonOptions);
        regBody!.Token.Should().NotBeNullOrWhiteSpace();
        regBody.User.Email.Should().Be(email);
        regBody.User.IsGuest.Should().BeFalse();
        regBody.User.TargetCefr.Should().Be(CefrLevel.B1);

        // Duplicate email -> 409 Conflict ProblemDetails
        var dupRes = await client.PostAsJsonAsync("/api/auth/register",
            new RegisterRequest(email, "Password123!", "Duplicate", CefrLevel.A2), JsonOptions);
        dupRes.StatusCode.Should().Be(HttpStatusCode.Conflict);
        dupRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");

        // Bad password -> 401
        var badLogin = await client.PostAsJsonAsync("/api/auth/login",
            new LoginRequest(email, "WrongPassword!"));
        badLogin.StatusCode.Should().Be(HttpStatusCode.Unauthorized);

        // Valid login -> 200
        var loginRes = await client.PostAsJsonAsync("/api/auth/login",
            new LoginRequest(email, "Password123!"));
        loginRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var loginBody = await loginRes.Content.ReadFromJsonAsync<AuthResponse>(JsonOptions);
        loginBody!.User.Id.Should().Be(regBody.User.Id);

        // Unauthenticated /me -> 401 ProblemDetails
        var unauthMe = await client.GetAsync("/api/auth/me");
        unauthMe.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        unauthMe.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
    }

    [Fact]
    public async Task GuestSessionAndUpgradeGuest_PreservesUserIdAndSavedAiConfigs()
    {
        using var client = _factory.CreateClient();

        // Create guest with empty body
        var guestRes = await client.PostAsync("/api/auth/guest", content: null);
        guestRes.StatusCode.Should().Be(HttpStatusCode.Created);
        var guestAuth = await guestRes.Content.ReadFromJsonAsync<AuthResponse>(JsonOptions);
        guestAuth!.User.IsGuest.Should().BeTrue();
        var originalUserId = guestAuth.User.Id;

        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", guestAuth.Token);

        // Save an AI config while guest
        var upsertRes = await client.PutAsJsonAsync("/api/ai-config", new
        {
            name = "Guest AI",
            providerMode = "OpenAiCompatible",
            baseUrl = _factory.MockAi.BaseUrl,
            apiKey = "sk-guest-key-4321",
            chatModel = "gpt-4o-mini",
            sttModel = "whisper-1",
            ttsModel = "tts-1",
            timeoutSeconds = 30,
            isActive = true
        });
        upsertRes.StatusCode.Should().Be(HttpStatusCode.OK);

        // Upgrade guest to registered user
        var upgradedEmail = $"upgraded-{Guid.NewGuid():N}@example.com";
        var upgradeRes = await client.PostAsJsonAsync("/api/auth/upgrade-guest",
            new UpgradeGuestRequest(upgradedEmail, "StrongPass123!", "Upgraded Learner"));
        upgradeRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var upgradedAuth = await upgradeRes.Content.ReadFromJsonAsync<AuthResponse>(JsonOptions);

        upgradedAuth!.User.Id.Should().Be(originalUserId);
        upgradedAuth.User.IsGuest.Should().BeFalse();
        upgradedAuth.User.Email.Should().Be(upgradedEmail);
        upgradedAuth.User.DisplayName.Should().Be("Upgraded Learner");

        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", upgradedAuth.Token);

        var meRes = await client.GetAsync("/api/auth/me");
        meRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var me = await meRes.Content.ReadFromJsonAsync<UserDto>(JsonOptions);
        me!.Id.Should().Be(originalUserId);
        me.IsGuest.Should().BeFalse();

        // Guest's AI config must still be present
        var listRes = await client.GetAsync("/api/ai-config");
        listRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var list = await listRes.Content.ReadFromJsonAsync<AiConfigListResponse>(JsonOptions);
        list!.Configs.Should().ContainSingle(c => c.Name == "Guest AI" && c.MaskedApiKey == "sk-***4321");
    }
}
