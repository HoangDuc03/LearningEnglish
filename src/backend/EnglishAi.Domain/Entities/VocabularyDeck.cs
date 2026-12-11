using EnglishAi.Domain.Enums;

namespace EnglishAi.Domain.Entities;

public sealed class VocabularyDeck
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public Guid? CurriculumTopicId { get; set; }
    public string Title { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    public CefrLevel CefrLevel { get; set; } = CefrLevel.B1;
    public short? StartupLevel { get; set; }
    public short? UnitNumber { get; set; }
    public bool IsCustom { get; set; }
    public DateTimeOffset CreatedAtUtc { get; set; }
    public DateTimeOffset UpdatedAtUtc { get; set; }

    public User? User { get; set; }
    public CurriculumTopic? CurriculumTopic { get; set; }
    public ICollection<VocabularyCard> Cards { get; set; } = new List<VocabularyCard>();
}
