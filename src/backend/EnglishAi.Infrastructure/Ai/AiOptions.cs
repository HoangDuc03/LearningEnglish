namespace EnglishAi.Infrastructure.Ai;

public sealed class AiOptions
{
    public const string SectionName = "Ai";

    public bool AllowPrivateUrls { get; set; }
    public string AllowedInternalHosts { get; set; } = "mock-ai";

    public HashSet<string> GetAllowedHostsSet()
    {
        if (string.IsNullOrWhiteSpace(AllowedInternalHosts))
        {
            return new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        }

        return AllowedInternalHosts
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
    }
}
