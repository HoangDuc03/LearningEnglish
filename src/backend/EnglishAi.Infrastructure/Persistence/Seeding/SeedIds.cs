using System.Security.Cryptography;
using System.Text;

namespace EnglishAi.Infrastructure.Persistence.Seeding;

internal static class SeedIds
{
    public static Guid FromKey(string key)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"EnglishAi.Seed::{key}"));
        Span<byte> bytes = stackalloc byte[16];
        hash.AsSpan(0, 16).CopyTo(bytes);
        // Set RFC 4122 version 4 / variant bits for clean canonical UUID formatting
        bytes[6] = (byte)((bytes[6] & 0x0F) | 0x40);
        bytes[8] = (byte)((bytes[8] & 0x3F) | 0x80);
        return new Guid(bytes);
    }
}
