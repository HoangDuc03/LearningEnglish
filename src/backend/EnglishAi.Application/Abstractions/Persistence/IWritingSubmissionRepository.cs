using EnglishAi.Domain.Entities;

namespace EnglishAi.Application.Abstractions.Persistence;

public interface IWritingSubmissionRepository
{
    Task AddAsync(WritingSubmission submission, CancellationToken ct);
    Task<WritingSubmission?> GetByIdAsync(Guid id, CancellationToken ct);
    Task SaveChangesAsync(CancellationToken ct);
}
