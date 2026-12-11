using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace EnglishAi.Infrastructure.Persistence.Repositories;

public sealed class PracticeSessionRepository : IPracticeSessionRepository
{
    private readonly AppDbContext _db;

    public PracticeSessionRepository(AppDbContext db)
    {
        _db = db;
    }

    public async Task AddExamAsync(Exam exam, CancellationToken ct)
    {
        await _db.Exams.AddAsync(exam, ct);
    }

    public Task<Exam?> GetPracticeExamWithDetailsAsync(Guid examId, CancellationToken ct) =>
        _db.Exams
            .Include(e => e.Questions.OrderBy(q => q.OrderIndex))
            .Include(e => e.Answers)
            .FirstOrDefaultAsync(e => e.Id == examId && e.Mode == ExamMode.Practice, ct);

    public async Task AddAnswersAsync(IEnumerable<ExamAnswer> answers, CancellationToken ct)
    {
        await _db.ExamAnswers.AddRangeAsync(answers, ct);
    }

    public Task SaveChangesAsync(CancellationToken ct) =>
        _db.SaveChangesAsync(ct);
}
