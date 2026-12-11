namespace EnglishAi.Infrastructure.Auth;

public sealed class JwtOptions
{
    public const string SectionName = "Jwt";

    public string Issuer { get; set; } = "EnglishAi";
    public string Audience { get; set; } = "EnglishAi.Web";
    public string SigningKey { get; set; } = "EnglishAi-Dev-SuperSecret-SigningKey-ChangeInProd-2026!";
    public int ExpirationMinutes { get; set; } = 1440;
}
