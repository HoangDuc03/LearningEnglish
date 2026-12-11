using EnglishAi.Domain.Enums;

namespace EnglishAi.Application.DTOs;

public sealed record QuestionItemDto(
    Guid Id,
    Skill Skill,
    string QuestionType,
    string Prompt,
    string? Passage,
    string? AudioUrl,
    int? MaxPlays,
    IReadOnlyList<string> Options);

public sealed record QuestionFeedbackDto(
    Guid QuestionId,
    string? UserAnswer,
    string? CorrectAnswer,
    bool IsCorrect,
    string Feedback);

public sealed class PracticeAnswerInput
{
    public Guid QuestionId { get; set; }
    public string AnswerText { get; set; } = string.Empty;
}

public sealed class PracticeSubmitRequest
{
    public IReadOnlyList<PracticeAnswerInput>? Answers { get; set; }
}

// Listening
public sealed class ListeningGenerateRequest
{
    public CefrLevel? CefrLevel { get; set; }
    public IReadOnlyList<Guid>? TopicIds { get; set; }
    public int? QuestionCount { get; set; }
    public bool? GenerateAudio { get; set; }
}

public sealed record ListeningGenerateResponse(
    Guid SessionId,
    string Title,
    Guid? AudioAssetId,
    string? AudioUrl,
    int? MaxPlays,
    IReadOnlyList<QuestionItemDto> Questions);

public sealed record ListeningSubmitResponse(
    decimal Score,
    decimal MaxScore,
    string Transcript,
    IReadOnlyList<QuestionFeedbackDto> PerQuestionFeedback,
    string OverallFeedback);

// Speaking
public sealed record SpeakingEvaluateResponse(
    Guid SessionId,
    Guid AudioAssetId,
    string Transcript,
    IReadOnlyDictionary<string, double> Scores,
    string Feedback,
    IReadOnlyList<string> ImprovementNotes);

public sealed class DialogueStartRequest
{
    public CefrLevel? CefrLevel { get; set; }
    public Guid? TopicId { get; set; }
    public int? MaxTurns { get; set; }
}

public sealed record DialogueStartResponse(
    Guid DialogueId,
    int MaxTurns,
    int CurrentTurn,
    string ExaminerQuestion,
    string? ExaminerAudioUrl);

public sealed record DialoguePerTurnTipDto(
    int TurnIndex,
    string Tip);

public sealed record DialogueFinalEvaluation(
    IReadOnlyDictionary<string, double> Scores,
    CefrLevel EstimatedCefr,
    string OverallFeedback,
    IReadOnlyList<DialoguePerTurnTipDto> PerTurnTips,
    IReadOnlyList<string> ImprovementChecklist);

public sealed record DialogueTurnResponse(
    int TurnIndex,
    string UserTranscript,
    bool IsComplete,
    string? NextQuestion,
    string? NextAudioUrl,
    DialogueFinalEvaluation? FinalEvaluation);

public sealed record DialogueFinishResponse(
    Guid DialogueId,
    DialogueFinalEvaluation FinalEvaluation);

// Reading
public sealed class ReadingGenerateRequest
{
    public CefrLevel? CefrLevel { get; set; }
    public IReadOnlyList<Guid>? TopicIds { get; set; }
    public ReadingSubMode? SubMode { get; set; }
    public int? QuestionCount { get; set; }
}

public sealed record ReadingGenerateResponse(
    Guid SessionId,
    string Title,
    ReadingSubMode SubMode,
    string Passage,
    IReadOnlyList<QuestionItemDto> Questions);

public sealed record ReadingSubmitResponse(
    decimal Score,
    decimal MaxScore,
    IReadOnlyList<QuestionFeedbackDto> PerQuestionFeedback,
    string OverallFeedback);

// Writing
public sealed class WritingPromptRequest
{
    public CefrLevel? CefrLevel { get; set; }
    public IReadOnlyList<Guid>? TopicIds { get; set; }
    public string? TaskType { get; set; }
}

public sealed record WritingPromptResponse(
    Guid SessionId,
    string PromptText,
    string TaskType,
    int MinWords,
    int MaxWords,
    IReadOnlyList<string> ChecklistHints);

public sealed class WritingSubmitRequest
{
    public string? EssayText { get; set; }
}

public sealed record WritingCorrectionDto(
    string Original,
    string Suggestion,
    string Reason);

public sealed record WritingSubmitResponse(
    int WordCount,
    IReadOnlyDictionary<string, double> Scores,
    string OverallFeedback,
    IReadOnlyList<WritingCorrectionDto> Corrections,
    IReadOnlyList<string> ImprovementTips);
