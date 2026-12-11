using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace EnglishAi.Infrastructure.Persistence.Repositories;

public sealed class SyllabusTemplateRepository : ISyllabusTemplateRepository
{
    private readonly AppDbContext _db;

    public SyllabusTemplateRepository(AppDbContext db)
    {
        _db = db;
    }

    public async Task<IReadOnlyList<SyllabusTemplate>> ListSamplesAsync(CancellationToken ct) =>
        await _db.SyllabusTemplates
            .AsNoTracking()
            .Where(t => t.IsSampleTemplate)
            .OrderBy(t => t.Title)
            .ToListAsync(ct);

    public async Task<IReadOnlyList<SyllabusTemplate>> ListByOwnerAsync(Guid userId, CancellationToken ct) =>
        await _db.SyllabusTemplates
            .AsNoTracking()
            .Where(t => !t.IsSampleTemplate && t.OwnerUserId == userId)
            .OrderByDescending(t => t.CreatedAtUtc)
            .ToListAsync(ct);

    public Task<SyllabusTemplate?> GetByIdAsync(Guid id, CancellationToken ct) =>
        _db.SyllabusTemplates
            .AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == id, ct);

    public async Task AddAsync(SyllabusTemplate template, CancellationToken ct)
    {
        await _db.SyllabusTemplates.AddAsync(template, ct);
    }

    public Task SaveChangesAsync(CancellationToken ct) =>
        _db.SaveChangesAsync(ct);
}
