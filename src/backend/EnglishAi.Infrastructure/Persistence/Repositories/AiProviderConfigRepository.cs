using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace EnglishAi.Infrastructure.Persistence.Repositories;

public sealed class AiProviderConfigRepository : IAiProviderConfigRepository
{
    private readonly AppDbContext _db;

    public AiProviderConfigRepository(AppDbContext db)
    {
        _db = db;
    }

    public async Task<IReadOnlyList<AiProviderConfig>> ListByUserAsync(Guid userId, CancellationToken ct) =>
        await _db.AiProviderConfigs
            .AsNoTracking()
            .Where(c => c.UserId == userId)
            .OrderByDescending(c => c.IsActive)
            .ThenByDescending(c => c.UpdatedAtUtc)
            .ToListAsync(ct);

    public Task<AiProviderConfig?> GetByIdAsync(Guid id, Guid userId, CancellationToken ct) =>
        _db.AiProviderConfigs.FirstOrDefaultAsync(c => c.Id == id && c.UserId == userId, ct);

    public Task<AiProviderConfig?> GetActiveByUserAsync(Guid userId, CancellationToken ct) =>
        _db.AiProviderConfigs
            .Where(c => c.UserId == userId && c.IsActive)
            .OrderByDescending(c => c.UpdatedAtUtc)
            .FirstOrDefaultAsync(ct);

    public async Task DeactivateAllForUserAsync(Guid userId, CancellationToken ct)
    {
        var active = await _db.AiProviderConfigs
            .Where(c => c.UserId == userId && c.IsActive)
            .ToListAsync(ct);

        foreach (var item in active)
        {
            item.IsActive = false;
            item.UpdatedAtUtc = DateTimeOffset.UtcNow;
        }
    }

    public async Task AddAsync(AiProviderConfig config, CancellationToken ct)
    {
        await _db.AiProviderConfigs.AddAsync(config, ct);
    }

    public Task SaveChangesAsync(CancellationToken ct) =>
        _db.SaveChangesAsync(ct);
}
