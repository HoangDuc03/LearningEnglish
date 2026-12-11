namespace EnglishAi.Application.Abstractions.Media;

public interface IMediaStorage
{
    Task<string> SaveAsync(
        Guid userId,
        Guid assetId,
        string extension,
        ReadOnlyMemory<byte> content,
        CancellationToken ct);

    string GetAbsolutePath(string relativeStoragePath);

    bool Exists(string relativeStoragePath);
}
