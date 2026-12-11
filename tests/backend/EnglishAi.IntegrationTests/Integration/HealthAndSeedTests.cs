using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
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
public sealed class HealthAndSeedTests
{
    private readonly IntegrationTestWebAppFactory _factory;
    private readonly HttpClient _client;

    public HealthAndSeedTests(IntegrationTestWebAppFactory factory)
    {
        _factory = factory;
        _client = factory.CreateClient();
    }

    [Fact]
    public async Task HealthLiveAndReady_ReturnExpectedResponses()
    {
        var liveRes = await _client.GetAsync("/health/live");
        liveRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var live = await liveRes.Content.ReadFromJsonAsync<LiveHealthResponse>();
        live!.Status.Should().Be("Healthy");

        var readyRes = await _client.GetAsync("/health/ready");
        readyRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var ready = await readyRes.Content.ReadFromJsonAsync<ReadyHealthResponse>();
        ready!.Status.Should().Be("Ready");
        ready.Database.Should().Be("Connected");
    }

    [Fact]
    public async Task DatabaseSchema_ContainsAll12TablesAndSeededData()
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

        var expectedTables = new[]
        {
            "users",
            "ai_provider_configs",
            "curriculum_topics",
            "media_assets",
            "syllabus_templates",
            "question_bank",
            "exams",
            "exam_questions",
            "exam_answers",
            "speaking_dialogues",
            "speaking_turns",
            "writing_submissions"
        };

        var conn = db.Database.GetDbConnection();
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT table_name
            FROM information_schema.tables
            WHERE table_schema = 'public' AND table_type = 'BASE TABLE';
            """;
        var actualTables = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        await using (var reader = await cmd.ExecuteReaderAsync())
        {
            while (await reader.ReadAsync())
            {
                actualTables.Add(reader.GetString(0));
            }
        }

        actualTables.Should().Contain(expectedTables);

        var topicCount = await db.CurriculumTopics.CountAsync();
        topicCount.Should().Be(80);

        var sampleTemplates = await db.SyllabusTemplates
            .Where(t => t.IsSampleTemplate)
            .ToListAsync();
        sampleTemplates.Should().HaveCount(6);
        foreach (var tpl in sampleTemplates)
        {
            using var doc = JsonDocument.Parse(tpl.BlueprintJson);
            doc.RootElement.TryGetProperty("rawSampleContent", out var rawProp).Should().BeTrue();
            rawProp.GetString().Should().NotBeNullOrWhiteSpace();
        }

        var qbItems = await db.QuestionBank.ToListAsync();
        qbItems.Should().HaveCountGreaterOrEqualTo(30);
        qbItems.Select(q => q.CefrLevel).Distinct().Should().Contain(new[]
        {
            CefrLevel.A1, CefrLevel.A2, CefrLevel.B1, CefrLevel.B2, CefrLevel.C1
        });
        qbItems.Select(q => q.Skill).Distinct().Should().Contain(new[]
        {
            Skill.Listening, Skill.Speaking, Skill.Reading, Skill.Writing
        });
        qbItems.Where(q => q.Skill == Skill.Reading).Select(q => q.SubMode).Distinct().Should().Contain(new QuestionSubMode?[]
        {
            QuestionSubMode.Comprehension, QuestionSubMode.Vocabulary, QuestionSubMode.SentenceStructure
        });
    }
}
