using EnglishAi.Domain.Enums;

namespace EnglishAi.Application.DTOs;

public sealed class SuggestedDurationRequest
{
    public CefrLevel? CefrLevel { get; set; }
    public IReadOnlyList<Skill>? Skills { get; set; }
    public Dictionary<string, int>? QuestionCountBySkill { get; set; }
}

public sealed record SuggestedDurationResponse(
    int SuggestedMinutes,
    IReadOnlyDictionary<string, int> Breakdown);

public sealed class CreateExamRequest
{
    public string? Title { get; set; }
    public ExamMode? Mode { get; set; }
    public CefrLevel? CefrLevel { get; set; }
    public IReadOnlyList<Guid>? TopicIds { get; set; }
    public IReadOnlyList<Skill>? Skills { get; set; }
    public int? ConfiguredDurationMinutes { get; set; }
    public Guid? SyllabusTemplateId { get; set; }
    public Dictionary<string, int>? QuestionCountBySkill { get; set; }
}

public sealed record ExamSavedAnswerDto(
    Guid ExamQuestionId,
    string? AnswerText,
    Guid? AudioAssetId,
    string? Transcript);

public sealed record ExamDetailResponse(
    Guid ExamId,
    string Title,
    ExamMode Mode,
    CefrLevel CefrLevel,
    ExamStatus Status,
    int SuggestedDurationMinutes,
    int ConfiguredDurationMinutes,
    IReadOnlyList<QuestionItemDto> Questions,
    DateTimeOffset? StartedAtUtc = null,
    DateTimeOffset? ExpiresAtUtc = null,
    IReadOnlyList<ExamSavedAnswerDto>? DraftAnswers = null);

public sealed record ExamStartResponse(
    Guid ExamId,
    DateTimeOffset StartedAtUtc,
    DateTimeOffset ExpiresAtUtc,
    ExamStatus Status);

public sealed class ExamAnswerInput
{
    public Guid ExamQuestionId { get; set; }
    public string? AnswerText { get; set; }
    public Guid? AudioAssetId { get; set; }
}

public sealed class ExamDraftRequest
{
    public IReadOnlyList<ExamAnswerInput>? Answers { get; set; }
}

public sealed record ExamDraftResponse(
    DateTimeOffset SavedAtUtc);

public sealed record ExamSpeakingUploadResponse(
    Guid AudioAssetId,
    string Transcript);

public sealed class ExamSubmitRequest
{
    public SubmissionReason? SubmissionReason { get; set; }
    public IReadOnlyList<ExamAnswerInput>? Answers { get; set; }
}

public sealed record ExamSubmitResponse(
    Guid ExamId,
    ExamStatus Status,
    decimal TotalScore,
    decimal MaxScore,
    IReadOnlyDictionary<string, decimal> SkillBreakdown,
    IReadOnlyList<QuestionFeedbackDto> PerQuestionFeedback,
    string OverallFeedback);
