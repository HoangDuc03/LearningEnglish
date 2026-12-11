using EnglishAi.Domain.Enums;

namespace EnglishAi.Application.DTOs;

public sealed record TopicDto(
    Guid Id,
    CefrLevel CefrLevel,
    short StartupLevel,
    short UnitNumber,
    string Slug,
    string Title,
    string Description,
    IReadOnlyList<string> GrammarFocus,
    IReadOnlyList<string> VocabularyFocus,
    string GseRange);

public sealed record TopicListResponse(
    IReadOnlyList<TopicDto> Topics);
