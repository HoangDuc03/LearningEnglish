using EnglishAi.Domain.Enums;

namespace EnglishAi.Domain.Entities;

public sealed class Exam
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public string Title { get; set; } = string.Empty;
    public ExamMode Mode { get; set; }
    public Guid? SyllabusTemplateId { get; set; }
    public CefrLevel CefrLevel { get; set; }
    public string TopicIdsJson { get; set; } = "[]";
    public string SkillsJson { get; set; } = "[]";
    public int SuggestedDurationSec { get; set; }
    public int ConfiguredDurationSec { get; set; }
    public ExamStatus Status { get; set; } = ExamStatus.Draft;
    public DateTimeOffset? StartedAtUtc { get; set; }
    public DateTimeOffset? ExpiresAtUtc { get; set; }
    public DateTimeOffset? SubmittedAtUtc { get; set; }
    public decimal? TotalScore { get; set; }
    public decimal? MaxScore { get; set; }
    public string? OverallFeedbackJson { get; set; }
    public DateTimeOffset CreatedAtUtc { get; set; }

    public User? User { get; set; }
    public SyllabusTemplate? SyllabusTemplate { get; set; }
    public ICollection<ExamQuestion> Questions { get; set; } = new List<ExamQuestion>();
    public ICollection<ExamAnswer> Answers { get; set; } = new List<ExamAnswer>();
    public ICollection<SpeakingDialogue> SpeakingDialogues { get; set; } = new List<SpeakingDialogue>();
    public ICollection<WritingSubmission> WritingSubmissions { get; set; } = new List<WritingSubmission>();
}
