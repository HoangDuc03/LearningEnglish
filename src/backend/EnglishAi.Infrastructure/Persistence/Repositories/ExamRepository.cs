using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace EnglishAi.Infrastructure.Persistence.Repositories;

public sealed class ExamRepository : IExamRepository
{
    private readonly AppDbContext _db;

    public ExamRepository(AppDbContext db)
    {
        _db = db;
    }

    public async Task AddAsync(Exam exam, CancellationToken ct)
    {
        await _db.Exams.AddAsync(exam, ct);
    }

    public Task<Exam?> GetByIdWithDetailsAsync(Guid examId, CancellationToken ct) =>
        _db.Exams
            .Include(e => e.Questions.OrderBy(q => q.OrderIndex))
            .Include(e => e.Answers)
            .FirstOrDefaultAsync(e => e.Id == examId, ct);

    public async Task AddAnswersAsync(IEnumerable<ExamAnswer> answers, CancellationToken ct)
    {
        await _db.ExamAnswers.AddRangeAsync(answers, ct);
    }

    public async Task<IReadOnlyList<Exam>> GetExpiredInProgressAsync(
        DateTimeOffset graceCutoffUtc,
        int batchSize,
        CancellationToken ct) =>
        await _db.Exams
            .Include(e => e.Questions.OrderBy(q => q.OrderIndex))
            .Include(e => e.Answers)
            .Where(e => e.Status == ExamStatus.InProgress &&
                        e.ExpiresAtUtc != null &&
                        e.ExpiresAtUtc <= graceCutoffUtc)
            .OrderBy(e => e.ExpiresAtUtc)
            .Take(batchSize)
            .ToListAsync(ct);

    public async Task SaveChangesAsync(CancellationToken ct)
    {
        var finalizingExamIds = _db.ChangeTracker.Entries<Exam>()
            .Where(e => e.State == EntityState.Modified &&
                        e.OriginalValues.GetValue<ExamStatus>(nameof(Exam.Status)) == ExamStatus.InProgress &&
                        e.Entity.Status is ExamStatus.Submitted or ExamStatus.TimedOut)
            .Select(e => e.Entity.Id)
            .Distinct()
            .ToList();

        var finalizingSet = finalizingExamIds.ToHashSet();
        var newlyAddedExamIds = _db.ChangeTracker.Entries<Exam>()
            .Where(e => e.State == EntityState.Added)
            .Select(e => e.Entity.Id)
            .ToHashSet();

        var answerExamIds = _db.ChangeTracker.Entries<ExamAnswer>()
            .Where(e => e.State is EntityState.Added or EntityState.Modified)
            .Select(e => e.Entity.ExamId)
            .Where(examId => !finalizingSet.Contains(examId) && !newlyAddedExamIds.Contains(examId))
            .Distinct()
            .ToList();

        if ((finalizingExamIds.Count > 0 || answerExamIds.Count > 0) && _db.Database.IsRelational())
        {
            await using var tx = await _db.Database.BeginTransactionAsync(ct);
            try
            {
                foreach (var examId in finalizingExamIds)
                {
                    var persisted = await _db.Exams
                        .FromSqlInterpolated($"SELECT * FROM exams WHERE id = {examId} FOR UPDATE")
                        .AsNoTracking()
                        .FirstOrDefaultAsync(ct);

                    if (persisted is null || persisted.Status != ExamStatus.InProgress)
                    {
                        DetachDirtyEntries();
                        DetachExamIfUnchanged(examId);
                        await tx.RollbackAsync(CancellationToken.None);
                        throw new DbUpdateConcurrencyException(
                            $"Exam '{examId}' was concurrently modified (persisted status: '{persisted?.Status.ToString() ?? "missing"}').");
                    }
                }

                foreach (var examId in answerExamIds)
                {
                    var persisted = await _db.Exams
                        .FromSqlInterpolated($"SELECT * FROM exams WHERE id = {examId} FOR SHARE")
                        .AsNoTracking()
                        .FirstOrDefaultAsync(ct);

                    if (persisted is null || persisted.Status != ExamStatus.InProgress)
                    {
                        DetachDirtyEntries();
                        DetachExamIfUnchanged(examId);
                        await tx.RollbackAsync(CancellationToken.None);
                        throw new DbUpdateConcurrencyException(
                            $"Exam '{examId}' was concurrently modified (persisted status: '{persisted?.Status.ToString() ?? "missing"}').");
                    }
                }

                await _db.SaveChangesAsync(ct);
                await tx.CommitAsync(ct);
                return;
            }
            catch
            {
                DetachDirtyEntries();
                throw;
            }
        }

        try
        {
            await _db.SaveChangesAsync(ct);
        }
        catch
        {
            DetachDirtyEntries();
            throw;
        }
    }

    private void DetachDirtyEntries()
    {
        var dirtyEntries = _db.ChangeTracker.Entries()
            .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
            .ToList();

        foreach (var entry in dirtyEntries)
        {
            entry.State = EntityState.Detached;
        }
    }

    private void DetachExamIfUnchanged(Guid examId)
    {
        var trackedExam = _db.ChangeTracker.Entries<Exam>()
            .FirstOrDefault(e => e.Entity.Id == examId && e.State == EntityState.Unchanged);
        if (trackedExam is not null)
        {
            trackedExam.State = EntityState.Detached;
        }
    }
}
