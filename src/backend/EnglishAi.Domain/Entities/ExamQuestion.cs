using EnglishAi.Domain.Enums;

namespace EnglishAi.Domain.Entities;

public sealed class ExamQuestion
{
    public Guid Id { get; set; }
    public Guid ExamId { get; set; }
    public Skill Skill { get; set; }
    public int OrderIndex { get; set; }
    public Guid? QuestionBankId { get; set; }
    public string SnapshotJson { get; set; } = "{}";

    public Exam? Exam { get; set; }
    public QuestionBankItem? QuestionBankItem { get; set; }
    public ExamAnswer? Answer { get; set; }
}
