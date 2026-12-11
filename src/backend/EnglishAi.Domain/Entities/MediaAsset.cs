using EnglishAi.Domain.Enums;

namespace EnglishAi.Domain.Entities;

public sealed class MediaAsset
{
    public Guid Id { get; set; }
    public Guid OwnerUserId { get; set; }
    public MediaAssetKind Kind { get; set; }
    public string StoragePath { get; set; } = string.Empty;
    public string? OriginalName { get; set; }
    public string MimeType { get; set; } = string.Empty;
    public long SizeBytes { get; set; }
    public int? DurationSec { get; set; }
    public DateTimeOffset CreatedAtUtc { get; set; }

    public User? OwnerUser { get; set; }
}
