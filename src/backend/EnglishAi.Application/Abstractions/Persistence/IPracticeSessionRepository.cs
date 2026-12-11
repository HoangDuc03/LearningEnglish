using EnglishAi.Domain.Entities;

namespace EnglishAi.Application.Abstractions.Persistence;

public interface IPracticeSessionRepository
{
    Task AddExamAsync(Exam exam, CancellationToken ct);
    Task<Exam?> GetPracticeExamWithDetailsAsync(Guid examId, CancellationToken ct);
    Task AddAnswersAsync(IEnumerable<ExamAnswer> answers, CancellationToken ct);
    Task SaveChangesAsync(CancellationToken ct);
}
