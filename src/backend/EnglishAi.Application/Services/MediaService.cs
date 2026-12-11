using EnglishAi.Application.Abstractions.Media;
using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Domain.Exceptions;

namespace EnglishAi.Application.Services;

public sealed class MediaService
{
    private readonly IMediaAssetRepository _mediaAssets;
    private readonly IMediaStorage _mediaStorage;

    public MediaService(IMediaAssetRepository mediaAssets, IMediaStorage mediaStorage)
    {
        _mediaAssets = mediaAssets;
        _mediaStorage = mediaStorage;
    }

    public async Task<(string FilePath, string MimeType)> GetAudioAssetFileAsync(
        Guid userId,
        Guid assetId,
        CancellationToken ct)
    {
        var asset = await _mediaAssets.GetByIdAsync(assetId, ct);
        if (asset is null)
        {
            throw new NotFoundException($"Media asset '{assetId}' was not found.");
        }

        if (asset.OwnerUserId != userId)
        {
            throw new ForbiddenException("You do not have permission to access this media asset.");
        }

        var fullPath = _mediaStorage.GetAbsolutePath(asset.StoragePath);
        if (!File.Exists(fullPath))
        {
            throw new NotFoundException($"Audio file for media asset '{assetId}' was not found.");
        }

        return (fullPath, asset.MimeType);
    }
}
