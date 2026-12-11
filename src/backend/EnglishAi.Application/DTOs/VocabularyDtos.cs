using EnglishAi.Domain.Enums;

namespace EnglishAi.Application.DTOs;

public sealed record VocabularyCardDto(
    Guid Id,
    Guid DeckId,
    string Word,
    string PartOfSpeech,
    string Ipa,
    string EnglishMeaning,
    string VietnameseMeaning,
    string ExampleSentence,
    bool IsMastered,
    int ReviewCount,
    int CorrectCount,
    DateTimeOffset? LastReviewedAtUtc,
    DateTimeOffset CreatedAtUtc);

public sealed record VocabularyDeckSummaryDto(
    Guid Id,
    Guid? CurriculumTopicId,
    string Title,
    string Description,
    CefrLevel CefrLevel,
    short? StartupLevel,
    short? UnitNumber,
    bool IsCustom,
    int TotalCards,
    int MasteredCards,
    int MasteryPercent,
    DateTimeOffset CreatedAtUtc,
    DateTimeOffset UpdatedAtUtc);

public sealed record VocabularyDeckDetailDto(
    Guid Id,
    Guid? CurriculumTopicId,
    string Title,
    string Description,
    CefrLevel CefrLevel,
    short? StartupLevel,
    short? UnitNumber,
    bool IsCustom,
    int TotalCards,
    int MasteredCards,
    int MasteryPercent,
    IReadOnlyList<VocabularyCardDto> Cards,
    DateTimeOffset CreatedAtUtc,
    DateTimeOffset UpdatedAtUtc);

public sealed record VocabularyDeckListResponse(
    IReadOnlyList<VocabularyDeckSummaryDto> Decks);

public sealed class ImportCurriculumTopicRequest
{
    public Guid CurriculumTopicId { get; set; }
    public int WordCount { get; set; } = 12;
}

public sealed class CreateCustomDeckRequest
{
    public string Title { get; set; } = string.Empty;
    public string? Description { get; set; }
    public CefrLevel CefrLevel { get; set; } = CefrLevel.B1;
    public bool GenerateWithAi { get; set; }
    public string? SeedWords { get; set; }
    public int WordCount { get; set; } = 10;
}

public sealed class GenerateMoreCardsRequest
{
    public int WordCount { get; set; } = 8;
    public string? SeedWords { get; set; }
}

public sealed class UpsertVocabularyCardRequest
{
    public string Word { get; set; } = string.Empty;
    public string? PartOfSpeech { get; set; }
    public string? Ipa { get; set; }
    public string? EnglishMeaning { get; set; }
    public string? VietnameseMeaning { get; set; }
    public string? ExampleSentence { get; set; }
    public bool AutoEnrich { get; set; } = true;
}

public sealed class UpdateCardMasteryRequest
{
    public bool IsMastered { get; set; }
}

public sealed class GenerateVocabularyReviewRequest
{
    public IReadOnlyList<Guid> DeckIds { get; set; } = [];
    public VocabularyAnswerMode AnswerMode { get; set; } = VocabularyAnswerMode.Both;
    public VocabularyExerciseType ExerciseType { get; set; } = VocabularyExerciseType.Both;
    public int QuestionCount { get; set; } = 10;
    public CefrLevel? CefrLevel { get; set; }
}

public sealed record VocabularyReviewQuestionDto(
    Guid QuestionId,
    Guid CardId,
    string DeckTitle,
    string Word,
    VocabularyExerciseType ExerciseType,
    VocabularyAnswerMode AnswerMode,
    string Prompt,
    string? ContextSentence,
    IReadOnlyList<string> Options,
    string CorrectAnswer,
    string Explanation);

public sealed record GenerateVocabularyReviewResponse(
    CefrLevel CefrLevel,
    VocabularyAnswerMode AnswerMode,
    VocabularyExerciseType ExerciseType,
    IReadOnlyList<VocabularyReviewQuestionDto> Questions);

public sealed class SubmitVocabularyReviewAnswerItem
{
    public Guid QuestionId { get; set; }
    public Guid CardId { get; set; }
    public string CorrectAnswer { get; set; } = string.Empty;
    public string UserAnswer { get; set; } = string.Empty;
    public string? Explanation { get; set; }
}

public sealed class SubmitVocabularyReviewRequest
{
    public IReadOnlyList<SubmitVocabularyReviewAnswerItem> Answers { get; set; } = [];
}

public sealed record VocabularyReviewQuestionFeedbackDto(
    Guid QuestionId,
    Guid CardId,
    string UserAnswer,
    string CorrectAnswer,
    bool IsCorrect,
    string Explanation);

public sealed record SubmitVocabularyReviewResponse(
    int CorrectCount,
    int TotalQuestions,
    decimal ScorePercent,
    IReadOnlyList<VocabularyReviewQuestionFeedbackDto> Results);
