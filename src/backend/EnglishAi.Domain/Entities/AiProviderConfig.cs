using EnglishAi.Domain.Enums;

namespace EnglishAi.Domain.Entities;

public sealed class AiProviderConfig
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public string Name { get; set; } = "Default AI Provider";
    public ProviderMode ProviderMode { get; set; } = ProviderMode.OpenAiCompatible;
    public string BaseUrl { get; set; } = string.Empty;
    public string? ChatBaseUrl { get; set; }
    public string? SttBaseUrl { get; set; }
    public string? TtsBaseUrl { get; set; }
    public string? ApiKeyEncrypted { get; set; }
    public string? ChatApiKeyEncrypted { get; set; }
    public string? SttApiKeyEncrypted { get; set; }
    public string? TtsApiKeyEncrypted { get; set; }
    public string? AzureSpeechRegion { get; set; }
    public string? AzureSpeechKeyEncrypted { get; set; }
    public string ChatModel { get; set; } = "gpt-4o-mini";
    public string SttModel { get; set; } = "whisper-1";
    public string TtsModel { get; set; } = "tts-1";
    public string ChatPath { get; set; } = "/v1/chat/completions";
    public string SttPath { get; set; } = "/v1/audio/transcriptions";
    public string TtsPath { get; set; } = "/v1/audio/speech";
    public TtsEngine TtsEngine { get; set; } = TtsEngine.EdgeTts;
    public string TtsVoice { get; set; } = "en-US-AriaNeural";
    public int TimeoutSeconds { get; set; } = 60;
    public bool IsActive { get; set; } = true;
    public DateTimeOffset CreatedAtUtc { get; set; }
    public DateTimeOffset UpdatedAtUtc { get; set; }

    public User? User { get; set; }
}
