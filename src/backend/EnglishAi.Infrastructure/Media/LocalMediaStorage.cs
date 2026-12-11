using EnglishAi.Application.Abstractions.Media;
using EnglishAi.Domain.Exceptions;
using Microsoft.Extensions.Options;

namespace EnglishAi.Infrastructure.Media;

public sealed class LocalMediaStorage : IMediaStorage
{
    private readonly string _rootPath;
    private readonly string _normalizedRootWithSep;

    public LocalMediaStorage(IOptions<MediaOptions> options)
    {
        var configured = options.Value.RootPath;
        if (string.IsNullOrWhiteSpace(configured))
        {
            configured = OperatingSystem.IsLinux() && Directory.Exists("/app")
                ? "/app/data/audio"
                : Path.Combine(AppContext.BaseDirectory, "data", "audio");
        }

        _rootPath = Path.GetFullPath(configured);
        Directory.CreateDirectory(_rootPath);
        _normalizedRootWithSep = _rootPath.EndsWith(Path.DirectorySeparatorChar)
            ? _rootPath
            : _rootPath + Path.DirectorySeparatorChar;
    }

    public async Task<string> SaveAsync(
        Guid userId,
        Guid assetId,
        string extension,
        ReadOnlyMemory<byte> content,
        CancellationToken ct)
    {
        var cleanExt = SanitizeExtension(extension);
        var relative = $"{userId:N}/{assetId:N}{cleanExt}";
        var fullPath = GetAbsolutePath(relative);

        var dir = Path.GetDirectoryName(fullPath);
        if (!string.IsNullOrWhiteSpace(dir))
        {
            Directory.CreateDirectory(dir);
        }

        await using var fs = new FileStream(
            fullPath,
            FileMode.Create,
            FileAccess.Write,
            FileShare.None,
            bufferSize: 81920,
            useAsync: true);
        await fs.WriteAsync(content, ct);
        await fs.FlushAsync(ct);

        return relative;
    }

    public string GetAbsolutePath(string relativeStoragePath)
    {
        if (string.IsNullOrWhiteSpace(relativeStoragePath))
        {
            throw new ValidationDomainException("Media storage path must not be empty.");
        }

        if (Path.IsPathRooted(relativeStoragePath))
        {
            throw new ValidationDomainException("Media storage path must be relative.");
        }

        var normalizedRelative = relativeStoragePath
            .Replace('/', Path.DirectorySeparatorChar)
            .Replace('\\', Path.DirectorySeparatorChar);

        var combined = Path.GetFullPath(Path.Combine(_rootPath, normalizedRelative));
        var comparison = OperatingSystem.IsWindows()
            ? StringComparison.OrdinalIgnoreCase
            : StringComparison.Ordinal;

        if (!combined.StartsWith(_normalizedRootWithSep, comparison))
        {
            throw new ValidationDomainException("Invalid media storage path.");
        }

        return combined;
    }

    public bool Exists(string relativeStoragePath)
    {
        var fullPath = GetAbsolutePath(relativeStoragePath);
        return File.Exists(fullPath);
    }

    private static string SanitizeExtension(string extension)
    {
        if (string.IsNullOrWhiteSpace(extension))
        {
            return ".bin";
        }

        var trimmed = extension.Trim().ToLowerInvariant();
        if (!trimmed.StartsWith('.'))
        {
            trimmed = "." + trimmed;
        }

        foreach (var ch in trimmed[1..])
        {
            if (!char.IsAsciiLetterOrDigit(ch))
            {
                throw new ValidationDomainException($"Invalid audio file extension '{extension}'.");
            }
        }

        return trimmed;
    }
}
