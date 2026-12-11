namespace EnglishAi.Domain.Entities;

public sealed class SpeakingTurn
{
    public Guid Id { get; set; }
    public Guid DialogueId { get; set; }
    public short TurnIndex { get; set; }
    public string AiQuestionText { get; set; } = string.Empty;
    public Guid? AiAudioAssetId { get; set; }
    public Guid? UserAudioAssetId { get; set; }
    public string? UserTranscript { get; set; }
    public string? TurnNotesJson { get; set; }
    public string? PronunciationJson { get; set; }
    public DateTimeOffset CreatedAtUtc { get; set; }

    public SpeakingDialogue? Dialogue { get; set; }
    public MediaAsset? AiAudioAsset { get; set; }
    public MediaAsset? UserAudioAsset { get; set; }
}
