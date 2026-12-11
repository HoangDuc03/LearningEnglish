using EnglishAi.Domain.Enums;

namespace EnglishAi.Domain.Entities;

public sealed class WritingSubmission
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public Guid? ExamId { get; set; }
    public Guid? TopicId { get; set; }
    public CefrLevel CefrLevel { get; set; }
    public string TaskType { get; set; } = "Email";
    public string PromptText { get; set; } = string.Empty;
    public int MinWords { get; set; } = 25;
    public int MaxWords { get; set; } = 250;
    public string? EssayText { get; set; }
    public int WordCount { get; set; }
    public decimal? Score { get; set; }
    public decimal MaxScore { get; set; } = 20m;
    public string? RubricFeedbackJson { get; set; }
    public DateTimeOffset CreatedAtUtc { get; set; }
    public DateTimeOffset? SubmittedAtUtc { get; set; }

    public User? User { get; set; }
    public Exam? Exam { get; set; }
    public CurriculumTopic? Topic { get; set; }
}
