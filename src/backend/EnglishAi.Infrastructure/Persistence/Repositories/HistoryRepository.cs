using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace EnglishAi.Infrastructure.Persistence.Repositories;

public sealed class HistoryRepository : IHistoryRepository
{
    private readonly AppDbContext _db;

    public HistoryRepository(AppDbContext db)
    {
        _db = db;
    }

    public async Task<IReadOnlyList<Exam>> ListExamsByUserAsync(Guid userId, CancellationToken ct) =>
        await _db.Exams
            .AsNoTracking()
            .Include(e => e.Questions)
            .Where(e => e.UserId == userId)
            .OrderByDescending(e => e.CreatedAtUtc)
            .ToListAsync(ct);

    public async Task<IReadOnlyList<SpeakingDialogue>> ListStandaloneDialoguesByUserAsync(Guid userId, CancellationToken ct) =>
        await _db.SpeakingDialogues
            .AsNoTracking()
            .Include(d => d.Topic)
            .Where(d => d.UserId == userId && d.ExamId == null)
            .OrderByDescending(d => d.CreatedAtUtc)
            .ToListAsync(ct);

    public async Task<IReadOnlyList<WritingSubmission>> ListStandaloneWritingsByUserAsync(Guid userId, CancellationToken ct) =>
        await _db.WritingSubmissions
            .AsNoTracking()
            .Include(w => w.Topic)
            .Where(w => w.UserId == userId && w.ExamId == null)
            .OrderByDescending(w => w.CreatedAtUtc)
            .ToListAsync(ct);

    public Task<Exam?> GetExamDetailAsync(Guid attemptId, CancellationToken ct) =>
        _db.Exams
            .AsNoTracking()
            .Include(e => e.Questions.OrderBy(q => q.OrderIndex))
            .Include(e => e.Answers)
            .FirstOrDefaultAsync(e => e.Id == attemptId, ct);

    public Task<SpeakingDialogue?> GetStandaloneDialogueDetailAsync(Guid attemptId, CancellationToken ct) =>
        _db.SpeakingDialogues
            .AsNoTracking()
            .Include(d => d.Topic)
            .Include(d => d.Turns.OrderBy(t => t.TurnIndex))
            .FirstOrDefaultAsync(d => d.Id == attemptId && d.ExamId == null, ct);

    public Task<WritingSubmission?> GetStandaloneWritingDetailAsync(Guid attemptId, CancellationToken ct) =>
        _db.WritingSubmissions
            .AsNoTracking()
            .Include(w => w.Topic)
            .FirstOrDefaultAsync(w => w.Id == attemptId && w.ExamId == null, ct);
}
