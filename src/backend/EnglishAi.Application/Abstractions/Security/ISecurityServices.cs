using EnglishAi.Domain.Entities;

namespace EnglishAi.Application.Abstractions.Security;

public interface ITokenService
{
    string GenerateToken(User user);
}

public interface IPasswordHasherService
{
    string HashPassword(User user, string password);
    bool VerifyPassword(User user, string password);
}

public interface IAiSecretProtector
{
    string Protect(string plaintext);
    string Unprotect(string ciphertext);
    string Mask(string? plaintext);
}

public interface ISsrfUrlValidator
{
    Task ValidateAsync(string url, CancellationToken ct);
}
