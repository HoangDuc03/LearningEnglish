using EnglishAi.Domain.Exceptions;

namespace EnglishAi.Application.Media;

public sealed record ValidatedAudioFile(
    byte[] Bytes,
    string Extension,
    string MimeType,
    string OriginalName);

public static class AudioFileValidator
{
    public const int MaxAudioBytes = 26_214_400; // 25 MB

    private static readonly HashSet<string> AllowedExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".wav",
        ".mp3",
        ".webm",
        ".m4a",
        ".ogg"
    };

    private static readonly Dictionary<string, string> ExtensionToExpectedFormat = new(StringComparer.OrdinalIgnoreCase)
    {
        [".wav"] = "wav",
        [".mp3"] = "mp3",
        [".webm"] = "webm",
        [".m4a"] = "m4a",
        [".ogg"] = "ogg"
    };

    private static readonly HashSet<string> AllowedMimeTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "audio/wav",
        "audio/x-wav",
        "audio/wave",
        "audio/mpeg",
        "audio/mp3",
        "audio/webm",
        "video/webm",
        "audio/mp4",
        "audio/x-m4a",
        "audio/m4a",
        "audio/ogg",
        "application/ogg",
        "application/octet-stream"
    };

    public static async Task<ValidatedAudioFile> ValidateAsync(
        Stream? stream,
        long declaredLength,
        string? fileName,
        string? contentType,
        CancellationToken ct)
    {
        if (stream is null || declaredLength == 0)
        {
            throw new ValidationDomainException(
                "Audio file is required and must not be empty.",
                new Dictionary<string, string[]>
                {
                    ["audio"] = ["Audio file is required and must not be empty."]
                });
        }

        if (declaredLength > MaxAudioBytes)
        {
            throw new PayloadTooLargeException(
                $"Audio file size ({declaredLength} bytes) exceeds the maximum allowed size of {MaxAudioBytes} bytes (25 MB).");
        }

        var bytes = await ReadWithLimitAsync(stream, MaxAudioBytes, ct);
        if (bytes.Length == 0)
        {
            throw new ValidationDomainException(
                "Audio file is required and must not be empty.",
                new Dictionary<string, string[]>
                {
                    ["audio"] = ["Audio file must not be empty."]
                });
        }

        if (bytes.Length > MaxAudioBytes)
        {
            throw new PayloadTooLargeException(
                $"Audio file size exceeds the maximum allowed size of {MaxAudioBytes} bytes (25 MB).");
        }

        var normalizedMime = NormalizeContentType(contentType);
        if (!string.IsNullOrWhiteSpace(normalizedMime) && !AllowedMimeTypes.Contains(normalizedMime))
        {
            throw new ValidationDomainException(
                $"Unsupported audio content type '{normalizedMime}'. Allowed types: .wav, .mp3, .webm, .m4a, .ogg.",
                new Dictionary<string, string[]>
                {
                    ["audio"] = [$"Unsupported audio content type '{normalizedMime}'."]
                });
        }

        var safeFileName = Path.GetFileName(fileName ?? string.Empty).Trim();
        var extension = Path.GetExtension(safeFileName).ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(extension) || !AllowedExtensions.Contains(extension))
        {
            throw new ValidationDomainException(
                "Unsupported or missing audio file extension. Allowed extensions: .wav, .mp3, .webm, .m4a, .ogg.",
                new Dictionary<string, string[]>
                {
                    ["audio"] = ["Allowed audio extensions are .wav, .mp3, .webm, .m4a, .ogg."]
                });
        }

        var detected = DetectMagicFormat(bytes);
        if (detected is null)
        {
            throw new ValidationDomainException(
                "Uploaded file failed audio magic-byte validation. Ensure the file is genuine WAV, MP3, WebM, M4A, or Ogg audio.",
                new Dictionary<string, string[]>
                {
                    ["audio"] = ["Invalid audio file signature (magic bytes do not match a supported audio format)."]
                });
        }

        if (!ExtensionToExpectedFormat.TryGetValue(extension, out var expectedFormat) ||
            !string.Equals(expectedFormat, detected.Value.Format, StringComparison.Ordinal))
        {
            throw new ValidationDomainException(
                $"Audio file extension '{extension}' does not match its detected binary format '{detected.Value.Format}'.",
                new Dictionary<string, string[]>
                {
                    ["audio"] = [$"File extension '{extension}' does not match the binary audio header."]
                });
        }

        return new ValidatedAudioFile(
            Bytes: bytes,
            Extension: extension,
            MimeType: detected.Value.MimeType,
            OriginalName: string.IsNullOrWhiteSpace(safeFileName) ? $"audio{extension}" : safeFileName);
    }

    public static (string Format, string MimeType)? DetectMagicFormat(ReadOnlySpan<byte> bytes)
    {
        // WAV: "RIFF" at offset 0 and "WAVE" at offset 8
        if (bytes.Length >= 12 &&
            bytes[0] == 0x52 && bytes[1] == 0x49 && bytes[2] == 0x46 && bytes[3] == 0x46 &&
            bytes[8] == 0x57 && bytes[9] == 0x41 && bytes[10] == 0x56 && bytes[11] == 0x45)
        {
            return ("wav", "audio/wav");
        }

        // MP3: "ID3" at offset 0 OR MPEG audio frame sync 0xFF followed by (b1 & 0xE0) == 0xE0
        if ((bytes.Length >= 3 && bytes[0] == 0x49 && bytes[1] == 0x44 && bytes[2] == 0x33) ||
            (bytes.Length >= 2 && bytes[0] == 0xFF && (bytes[1] & 0xE0) == 0xE0))
        {
            return ("mp3", "audio/mpeg");
        }

        // WebM / Matroska: EBML header 1A 45 DF A3
        if (bytes.Length >= 4 &&
            bytes[0] == 0x1A && bytes[1] == 0x45 && bytes[2] == 0xDF && bytes[3] == 0xA3)
        {
            return ("webm", "audio/webm");
        }

        // Ogg: "OggS" at offset 0
        if (bytes.Length >= 4 &&
            bytes[0] == 0x4F && bytes[1] == 0x67 && bytes[2] == 0x67 && bytes[3] == 0x53)
        {
            return ("ogg", "audio/ogg");
        }

        // M4A / MP4: "ftyp" at offset 4
        if (bytes.Length >= 8 &&
            bytes[4] == 0x66 && bytes[5] == 0x74 && bytes[6] == 0x79 && bytes[7] == 0x70)
        {
            return ("m4a", "audio/mp4");
        }

        return null;
    }

    private static string NormalizeContentType(string? contentType)
    {
        if (string.IsNullOrWhiteSpace(contentType))
        {
            return string.Empty;
        }

        var semicolonIdx = contentType.IndexOf(';');
        return (semicolonIdx >= 0 ? contentType[..semicolonIdx] : contentType).Trim().ToLowerInvariant();
    }

    private static async Task<byte[]> ReadWithLimitAsync(Stream stream, int maxBytes, CancellationToken ct)
    {
        using var ms = new MemoryStream();
        var buffer = new byte[81920];
        var total = 0;

        while (true)
        {
            var read = await stream.ReadAsync(buffer.AsMemory(0, buffer.Length), ct);
            if (read == 0)
            {
                break;
            }

            total += read;
            if (total > maxBytes)
            {
                throw new PayloadTooLargeException(
                    $"Audio file size exceeds the maximum allowed size of {maxBytes} bytes (25 MB).");
            }

            ms.Write(buffer, 0, read);
        }

        return ms.ToArray();
    }
}
