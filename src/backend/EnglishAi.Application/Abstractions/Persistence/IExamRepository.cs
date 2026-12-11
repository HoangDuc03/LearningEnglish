using EnglishAi.Domain.Entities;

namespace EnglishAi.Application.Abstractions.Persistence;

public interface IExamRepository
{
    Task AddAsync(Exam exam, CancellationToken ct);
    Task<Exam?> GetByIdWithDetailsAsync(Guid examId, CancellationToken ct);
    Task AddAnswersAsync(IEnumerable<ExamAnswer> answers, CancellationToken ct);
    Task<IReadOnlyList<Exam>> GetExpiredInProgressAsync(DateTimeOffset graceCutoffUtc, int batchSize, CancellationToken ct);
    Task SaveChangesAsync(CancellationToken ct);
}
