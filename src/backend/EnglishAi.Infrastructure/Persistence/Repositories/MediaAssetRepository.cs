using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace EnglishAi.Infrastructure.Persistence.Repositories;

public sealed class MediaAssetRepository : IMediaAssetRepository
{
    private readonly AppDbContext _db;

    public MediaAssetRepository(AppDbContext db)
    {
        _db = db;
    }

    public async Task AddAsync(MediaAsset asset, CancellationToken ct)
    {
        await _db.MediaAssets.AddAsync(asset, ct);
    }

    public Task<MediaAsset?> GetByIdAsync(Guid id, CancellationToken ct) =>
        _db.MediaAssets
            .AsNoTracking()
            .FirstOrDefaultAsync(x => x.Id == id, ct);

    public Task SaveChangesAsync(CancellationToken ct) =>
        _db.SaveChangesAsync(ct);
}
