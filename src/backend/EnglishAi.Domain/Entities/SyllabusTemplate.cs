using EnglishAi.Domain.Enums;

namespace EnglishAi.Domain.Entities;

public sealed class SyllabusTemplate
{
    public Guid Id { get; set; }
    public Guid? OwnerUserId { get; set; }
    public string Title { get; set; } = string.Empty;
    public string? Description { get; set; }
    public SyllabusFormat SourceFormat { get; set; } = SyllabusFormat.Json;
    public CefrLevel CefrMin { get; set; } = CefrLevel.A2;
    public CefrLevel CefrMax { get; set; } = CefrLevel.A2;
    public bool IsSampleTemplate { get; set; }
    public string BlueprintJson { get; set; } = "{}";
    public int SuggestedDurationSec { get; set; }
    public DateTimeOffset CreatedAtUtc { get; set; }

    public User? OwnerUser { get; set; }
    public ICollection<Exam> Exams { get; set; } = new List<Exam>();
}
