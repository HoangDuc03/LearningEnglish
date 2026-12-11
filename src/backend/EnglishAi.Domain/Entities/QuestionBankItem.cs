using EnglishAi.Domain.Enums;

namespace EnglishAi.Domain.Entities;

public sealed class QuestionBankItem
{
    public Guid Id { get; set; }
    public Guid? TopicId { get; set; }
    public Skill Skill { get; set; }
    public CefrLevel CefrLevel { get; set; }
    public QuestionSubMode? SubMode { get; set; }
    public QuestionType QuestionType { get; set; }
    public string PromptText { get; set; } = string.Empty;
    public string? PassageText { get; set; }
    public string OptionsJson { get; set; } = "[]";
    public string? CorrectAnswer { get; set; }
    public string? Explanation { get; set; }
    public Guid? AudioAssetId { get; set; }
    public string SourceTag { get; set; } = "Seed";
    public DateTimeOffset CreatedAtUtc { get; set; }

    public CurriculumTopic? Topic { get; set; }
    public MediaAsset? AudioAsset { get; set; }
}
