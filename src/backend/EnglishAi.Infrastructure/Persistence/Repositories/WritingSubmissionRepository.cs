using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace EnglishAi.Infrastructure.Persistence.Repositories;

public sealed class WritingSubmissionRepository : IWritingSubmissionRepository
{
    private readonly AppDbContext _db;

    public WritingSubmissionRepository(AppDbContext db)
    {
        _db = db;
    }

    public async Task AddAsync(WritingSubmission submission, CancellationToken ct)
    {
        await _db.WritingSubmissions.AddAsync(submission, ct);
    }

    public Task<WritingSubmission?> GetByIdAsync(Guid id, CancellationToken ct) =>
        _db.WritingSubmissions
            .Include(w => w.Topic)
            .FirstOrDefaultAsync(w => w.Id == id, ct);

    public Task SaveChangesAsync(CancellationToken ct) =>
        _db.SaveChangesAsync(ct);
}
