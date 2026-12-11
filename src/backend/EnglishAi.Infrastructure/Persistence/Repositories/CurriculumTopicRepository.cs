using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace EnglishAi.Infrastructure.Persistence.Repositories;

public sealed class CurriculumTopicRepository : ICurriculumTopicRepository
{
    private readonly AppDbContext _db;

    public CurriculumTopicRepository(AppDbContext db)
    {
        _db = db;
    }

    public async Task<IReadOnlyList<CurriculumTopic>> ListAsync(
        CefrLevel? cefr,
        short? startupLevel,
        string? search,
        CancellationToken ct)
    {
        IQueryable<CurriculumTopic> query;

        if (!string.IsNullOrWhiteSpace(search))
        {
            var escaped = search.Trim()
                .Replace(@"\", @"\\", StringComparison.Ordinal)
                .Replace("%", @"\%", StringComparison.Ordinal)
                .Replace("_", @"\_", StringComparison.Ordinal);
            var pattern = $"%{escaped}%";

            query = _db.CurriculumTopics
                .FromSqlInterpolated($"""
                    SELECT *
                    FROM curriculum_topics
                    WHERE title ILIKE {pattern} ESCAPE '\'
                       OR description ILIKE {pattern} ESCAPE '\'
                       OR slug ILIKE {pattern} ESCAPE '\'
                       OR grammar_focus::text ILIKE {pattern} ESCAPE '\'
                       OR vocabulary_focus::text ILIKE {pattern} ESCAPE '\'
                    """)
                .AsNoTracking();
        }
        else
        {
            query = _db.CurriculumTopics.AsNoTracking();
        }

        if (cefr.HasValue)
        {
            query = query.Where(t => t.CefrLevel == cefr.Value);
        }

        if (startupLevel.HasValue)
        {
            query = query.Where(t => t.StartupLevel == startupLevel.Value);
        }

        return await query
            .OrderBy(t => t.StartupLevel)
            .ThenBy(t => t.UnitNumber)
            .ToListAsync(ct);
    }

    public Task<CurriculumTopic?> GetByIdAsync(Guid id, CancellationToken ct) =>
        _db.CurriculumTopics
            .AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == id, ct);

    public async Task<IReadOnlyList<CurriculumTopic>> GetByIdsAsync(
        IReadOnlyCollection<Guid> ids,
        CancellationToken ct)
    {
        if (ids.Count == 0)
        {
            return Array.Empty<CurriculumTopic>();
        }

        return await _db.CurriculumTopics
            .AsNoTracking()
            .Where(t => ids.Contains(t.Id))
            .OrderBy(t => t.StartupLevel)
            .ThenBy(t => t.UnitNumber)
            .ToListAsync(ct);
    }
}
