using EnglishAi.Domain.Enums;

namespace EnglishAi.Domain.Entities;

public sealed class User
{
    public Guid Id { get; set; }
    public string? Email { get; set; }
    public string? PasswordHash { get; set; }
    public string DisplayName { get; set; } = string.Empty;
    public bool IsGuest { get; set; }
    public CefrLevel TargetCefr { get; set; } = CefrLevel.A2;
    public DateTimeOffset CreatedAtUtc { get; set; }
    public DateTimeOffset UpdatedAtUtc { get; set; }

    public ICollection<AiProviderConfig> AiProviderConfigs { get; set; } = new List<AiProviderConfig>();
    public ICollection<SyllabusTemplate> SyllabusTemplates { get; set; } = new List<SyllabusTemplate>();
    public ICollection<MediaAsset> MediaAssets { get; set; } = new List<MediaAsset>();
    public ICollection<Exam> Exams { get; set; } = new List<Exam>();
    public ICollection<SpeakingDialogue> SpeakingDialogues { get; set; } = new List<SpeakingDialogue>();
    public ICollection<WritingSubmission> WritingSubmissions { get; set; } = new List<WritingSubmission>();
}
