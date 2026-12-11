using EnglishAi.Domain.Enums;

namespace EnglishAi.Domain.Entities;

public sealed class SpeakingDialogue
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public Guid? ExamId { get; set; }
    public Guid? TopicId { get; set; }
    public CefrLevel CefrLevel { get; set; }
    public short MaxTurns { get; set; } = 4;
    public short CurrentTurn { get; set; } = 1;
    public DialogueStatus Status { get; set; } = DialogueStatus.InProgress;
    public string? FinalFeedbackJson { get; set; }
    public DateTimeOffset CreatedAtUtc { get; set; }
    public DateTimeOffset? CompletedAtUtc { get; set; }

    public User? User { get; set; }
    public Exam? Exam { get; set; }
    public CurriculumTopic? Topic { get; set; }
    public ICollection<SpeakingTurn> Turns { get; set; } = new List<SpeakingTurn>();
}
