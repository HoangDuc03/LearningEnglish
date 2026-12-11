using EnglishAi.Domain.Enums;

namespace EnglishAi.Domain.Entities;

public sealed class CurriculumTopic
{
    public Guid Id { get; set; }
    public CefrLevel CefrLevel { get; set; }
    public short StartupLevel { get; set; }
    public short UnitNumber { get; set; }
    public string Slug { get; set; } = string.Empty;
    public string Title { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    public string GrammarFocusJson { get; set; } = "[]";
    public string VocabularyFocusJson { get; set; } = "[]";
    public string GseRange { get; set; } = string.Empty;
    public bool IsSystemSeed { get; set; } = true;
    public DateTimeOffset CreatedAtUtc { get; set; }

    public ICollection<QuestionBankItem> QuestionBankItems { get; set; } = new List<QuestionBankItem>();
    public ICollection<SpeakingDialogue> SpeakingDialogues { get; set; } = new List<SpeakingDialogue>();
    public ICollection<WritingSubmission> WritingSubmissions { get; set; } = new List<WritingSubmission>();
}
