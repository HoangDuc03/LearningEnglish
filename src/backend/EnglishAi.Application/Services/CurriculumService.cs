using System.Text.Json;
using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Application.DTOs;
using EnglishAi.Domain.Enums;

namespace EnglishAi.Application.Services;

public sealed class CurriculumService
{
    private readonly ICurriculumTopicRepository _topics;

    public CurriculumService(ICurriculumTopicRepository topics)
    {
        _topics = topics;
    }

    public async Task<TopicListResponse> ListTopicsAsync(
        CefrLevel? cefr,
        short? startupLevel,
        string? search,
        CancellationToken ct)
    {
        var items = await _topics.ListAsync(cefr, startupLevel, search, ct);
        var dtos = items.Select(t => new TopicDto(
            t.Id,
            t.CefrLevel,
            t.StartupLevel,
            t.UnitNumber,
            t.Slug,
            t.Title,
            t.Description,
            ParseStringArray(t.GrammarFocusJson),
            ParseStringArray(t.VocabularyFocusJson),
            t.GseRange)).ToList();

        return new TopicListResponse(dtos);
    }

    private static IReadOnlyList<string> ParseStringArray(string json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return Array.Empty<string>();
        }

        try
        {
            return JsonSerializer.Deserialize<string[]>(json) ?? Array.Empty<string>();
        }
        catch
        {
            return Array.Empty<string>();
        }
    }
}
