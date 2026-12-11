namespace EnglishAi.Domain.Entities;

public sealed class VocabularyCard
{
    public Guid Id { get; set; }
    public Guid DeckId { get; set; }
    public string Word { get; set; } = string.Empty;
    public string PartOfSpeech { get; set; } = string.Empty;
    public string Ipa { get; set; } = string.Empty;
    public string EnglishMeaning { get; set; } = string.Empty;
    public string VietnameseMeaning { get; set; } = string.Empty;
    public string ExampleSentence { get; set; } = string.Empty;
    public bool IsMastered { get; set; }
    public int ReviewCount { get; set; }
    public int CorrectCount { get; set; }
    public DateTimeOffset? LastReviewedAtUtc { get; set; }
    public DateTimeOffset CreatedAtUtc { get; set; }

    public VocabularyDeck? Deck { get; set; }
}
