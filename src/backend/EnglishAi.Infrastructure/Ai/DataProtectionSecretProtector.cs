using EnglishAi.Application.Abstractions.Security;
using Microsoft.AspNetCore.DataProtection;

namespace EnglishAi.Infrastructure.Ai;

public sealed class DataProtectionSecretProtector : IAiSecretProtector
{
    public const string Purpose = "EnglishAi.AiApiKeys.v1";
    private readonly IDataProtector _protector;

    public DataProtectionSecretProtector(IDataProtectionProvider provider)
    {
        _protector = provider.CreateProtector(Purpose);
    }

    public string Protect(string plaintext)
    {
        ArgumentException.ThrowIfNullOrEmpty(plaintext);
        return _protector.Protect(plaintext);
    }

    public string Unprotect(string ciphertext)
    {
        ArgumentException.ThrowIfNullOrEmpty(ciphertext);
        return _protector.Unprotect(ciphertext);
    }

    public string Mask(string? plaintext)
    {
        if (string.IsNullOrWhiteSpace(plaintext))
        {
            return string.Empty;
        }

        var trimmed = plaintext.Trim();
        if (trimmed.Length <= 4)
        {
            return "****";
        }

        var tail = trimmed[^4..];
        if (trimmed.StartsWith("sk-", StringComparison.OrdinalIgnoreCase) && trimmed.Length > 7)
        {
            return $"sk-***{tail}";
        }

        return $"***{tail}";
    }
}
