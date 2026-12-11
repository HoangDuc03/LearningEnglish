using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using EnglishAi.Application.DTOs;
using EnglishAi.Domain.Enums;
using EnglishAi.IntegrationTests.Fixtures;
using FluentAssertions;
using Xunit;

namespace EnglishAi.IntegrationTests.Integration;

[Collection("BackendIntegration")]
public sealed class CurriculumTests
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    private readonly IntegrationTestWebAppFactory _factory;

    public CurriculumTests(IntegrationTestWebAppFactory factory)
    {
        _factory = factory;
    }

    private async Task<HttpClient> CreateAuthorizedClientAsync()
    {
        var client = _factory.CreateClient();
        var guestRes = await client.PostAsync("/api/auth/guest", content: null);
        guestRes.EnsureSuccessStatusCode();
        var auth = await guestRes.Content.ReadFromJsonAsync<AuthResponse>(JsonOptions);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", auth!.Token);
        return client;
    }

    [Fact]
    public async Task GetTopics_FiltersByCefrStartupLevelAndSearch()
    {
        using var client = await CreateAuthorizedClientAsync();

        // All 80 units
        var allRes = await client.GetAsync("/api/curriculum/topics");
        allRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var all = await allRes.Content.ReadFromJsonAsync<TopicListResponse>(JsonOptions);
        all!.Topics.Should().HaveCount(80);

        // Filter by CEFR A2 -> Level 2 + Level 3 = 20 units
        var a2Res = await client.GetAsync("/api/curriculum/topics?cefr=A2");
        a2Res.StatusCode.Should().Be(HttpStatusCode.OK);
        var a2 = await a2Res.Content.ReadFromJsonAsync<TopicListResponse>(JsonOptions);
        a2!.Topics.Should().HaveCount(20);
        a2.Topics.Should().OnlyContain(t => t.CefrLevel == CefrLevel.A2);

        // Filter by startupLevel=8 -> Level 8 = 10 C1 units
        var l8Res = await client.GetAsync("/api/curriculum/topics?startupLevel=8");
        l8Res.StatusCode.Should().Be(HttpStatusCode.OK);
        var l8 = await l8Res.Content.ReadFromJsonAsync<TopicListResponse>(JsonOptions);
        l8!.Topics.Should().HaveCount(10);
        l8.Topics.Should().OnlyContain(t => t.StartupLevel == 8 && t.CefrLevel == CefrLevel.C1);

        // Filter by search (title)
        var searchRes = await client.GetAsync("/api/curriculum/topics?search=umbrella");
        searchRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var searched = await searchRes.Content.ReadFromJsonAsync<TopicListResponse>(JsonOptions);
        searched!.Topics.Should().ContainSingle(t => t.Slug == "startup-1-u05");

        // Filter by search (grammar_focus JSONB, case-insensitive)
        var grammarSearchRes = await client.GetAsync("/api/curriculum/topics?search=Statements");
        grammarSearchRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var grammarSearched = await grammarSearchRes.Content.ReadFromJsonAsync<TopicListResponse>(JsonOptions);
        grammarSearched!.Topics.Should().Contain(t => t.Slug == "startup-1-u01");

        var grammarLowerRes = await client.GetAsync("/api/curriculum/topics?cefr=A1&search=statements");
        grammarLowerRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var grammarLower = await grammarLowerRes.Content.ReadFromJsonAsync<TopicListResponse>(JsonOptions);
        grammarLower!.Topics.Should().ContainSingle(t => t.Slug == "startup-1-u01");

        // Filter by search (vocabulary_focus JSONB, case-insensitive)
        var vocabSearchRes = await client.GetAsync("/api/curriculum/topics?search=Occupations");
        vocabSearchRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var vocabSearched = await vocabSearchRes.Content.ReadFromJsonAsync<TopicListResponse>(JsonOptions);
        vocabSearched!.Topics.Should().Contain(t => t.Slug == "startup-1-u01");

        var vocabLowerRes = await client.GetAsync("/api/curriculum/topics?cefr=A1&search=occupations");
        vocabLowerRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var vocabLower = await vocabLowerRes.Content.ReadFromJsonAsync<TopicListResponse>(JsonOptions);
        vocabLower!.Topics.Should().ContainSingle(t => t.Slug == "startup-1-u01");

        // Combined filter
        var combinedRes = await client.GetAsync("/api/curriculum/topics?cefr=B1&startupLevel=4&search=weather");
        combinedRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var combined = await combinedRes.Content.ReadFromJsonAsync<TopicListResponse>(JsonOptions);
        combined!.Topics.Should().ContainSingle(t => t.Slug == "startup-4-u02");

        // Out-of-range startupLevel -> 400 ProblemDetails
        var invalidRes = await client.GetAsync("/api/curriculum/topics?startupLevel=9");
        invalidRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        invalidRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
    }
}
