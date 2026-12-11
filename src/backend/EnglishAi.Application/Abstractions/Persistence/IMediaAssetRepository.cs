using EnglishAi.Domain.Entities;

namespace EnglishAi.Application.Abstractions.Persistence;

public interface IMediaAssetRepository
{
    Task AddAsync(MediaAsset asset, CancellationToken ct);
    Task<MediaAsset?> GetByIdAsync(Guid id, CancellationToken ct);
    Task SaveChangesAsync(CancellationToken ct);
}
