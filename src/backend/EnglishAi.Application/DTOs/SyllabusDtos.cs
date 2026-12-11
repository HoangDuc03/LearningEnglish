using EnglishAi.Domain.Enums;

namespace EnglishAi.Application.DTOs;

public sealed record SyllabusTemplateDto(
    Guid Id,
    string Title,
    string? Description,
    SyllabusFormat SourceFormat,
    CefrLevel CefrMin,
    CefrLevel CefrMax,
    bool IsSampleTemplate,
    int SuggestedDurationMinutes,
    string? RawSampleContent);

public sealed record SyllabusTemplateListResponse(
    IReadOnlyList<SyllabusTemplateDto> SampleTemplates,
    IReadOnlyList<SyllabusTemplateDto> UserTemplates);

public sealed class ParseSyllabusRequest
{
    public SyllabusFormat? Format { get; set; }
    public string? Content { get; set; }
}

public sealed record SyllabusParseErrorDto(
    int? Line,
    string Field,
    string Code,
    string Message);

public sealed record SyllabusQuestionDto(
    string? QuestionId,
    Skill Skill,
    string Type,
    string Prompt,
    string? Passage,
    string? AudioScript,
    string? AudioGroupId,
    IReadOnlyList<string> Options,
    int? CorrectOptionIndex,
    IReadOnlyList<string> AcceptedAnswers,
    int? MinWords,
    int? MaxWords,
    int? DialogueTurns,
    string? Explanation);

public sealed record SyllabusUnitDto(
    string UnitCode,
    string Topic,
    IReadOnlyList<string> Objectives,
    int? TargetQuestionCount,
    IReadOnlyList<SyllabusQuestionDto> Questions);

public sealed record SyllabusBlueprintDto(
    string Title,
    CefrLevel CefrLevel,
    int RecommendedDurationMinutes,
    string Mode,
    IReadOnlyList<SyllabusUnitDto> Units);

public sealed record ParseSyllabusResponse(
    bool Valid,
    SyllabusBlueprintDto? Blueprint,
    IReadOnlyList<SyllabusParseErrorDto> Errors);

public sealed class GenerateFromSyllabusRequest
{
    public string? TemplateId { get; set; }
    public SyllabusFormat? Format { get; set; }
    public string? Content { get; set; }
    public bool ShuffleQuestions { get; set; } = true;
    public bool ShuffleOptions { get; set; } = true;
    public int? ConfiguredDurationMinutes { get; set; }
}
