namespace EnglishAi.Domain.Entities;

public sealed class ExamAnswer
{
    public Guid Id { get; set; }
    public Guid ExamId { get; set; }
    public Guid ExamQuestionId { get; set; }
    public string? UserAnswerText { get; set; }
    public Guid? AudioAssetId { get; set; }
    public string? Transcript { get; set; }
    public bool? IsCorrect { get; set; }
    public decimal? Score { get; set; }
    public decimal MaxScore { get; set; } = 1m;
    public string? AiFeedbackJson { get; set; }
    public DateTimeOffset AnsweredAtUtc { get; set; }

    public Exam? Exam { get; set; }
    public ExamQuestion? ExamQuestion { get; set; }
    public MediaAsset? AudioAsset { get; set; }
}
