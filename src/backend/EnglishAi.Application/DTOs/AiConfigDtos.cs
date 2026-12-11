using EnglishAi.Domain.Enums;

namespace EnglishAi.Application.DTOs;

public sealed record AiConfigDto(
    Guid Id,
    string Name,
    ProviderMode ProviderMode,
    string BaseUrl,
    string MaskedApiKey,
    string ChatModel,
    string SttModel,
    string TtsModel,
    string ChatPath,
    string SttPath,
    string TtsPath,
    int TimeoutSeconds,
    bool IsActive,
    TtsEngine TtsEngine,
    string TtsVoice,
    string? ChatBaseUrl = null,
    string? SttBaseUrl = null,
    string? TtsBaseUrl = null,
    string? MaskedChatApiKey = null,
    string? MaskedSttApiKey = null,
    string? MaskedTtsApiKey = null,
    string? AzureSpeechRegion = null,
    string? MaskedAzureSpeechKey = null);

public sealed record AiConfigListResponse(
    IReadOnlyList<AiConfigDto> Configs);

public sealed class UpsertAiConfigRequest
{
    public Guid? Id { get; set; }
    public string Name { get; set; } = "Default AI Provider";
    public ProviderMode ProviderMode { get; set; } = ProviderMode.OpenAiCompatible;
    public string BaseUrl { get; set; } = string.Empty;
    public string? ApiKey { get; set; }
    public string ChatModel { get; set; } = "gpt-4o-mini";
    public string SttModel { get; set; } = "whisper-1";
    public string TtsModel { get; set; } = "tts-1";
    public string? ChatPath { get; set; } = "/v1/chat/completions";
    public string? SttPath { get; set; } = "/v1/audio/transcriptions";
    public string? TtsPath { get; set; } = "/v1/audio/speech";
    public int TimeoutSeconds { get; set; } = 60;
    public bool IsActive { get; set; } = true;
    public TtsEngine TtsEngine { get; set; } = TtsEngine.EdgeTts;
    public string? TtsVoice { get; set; } = "en-US-AriaNeural";
    public string? ChatBaseUrl { get; set; }
    public string? SttBaseUrl { get; set; }
    public string? TtsBaseUrl { get; set; }
    public string? ChatApiKey { get; set; }
    public string? SttApiKey { get; set; }
    public string? TtsApiKey { get; set; }
    public string? AzureSpeechRegion { get; set; }
    public string? AzureSpeechKey { get; set; }
}

public sealed record UpsertAiConfigResponse(
    AiConfigDto Config);

public sealed class TestAiConfigRequest
{
    public string? BaseUrl { get; set; }
    public string? ApiKey { get; set; }
    public ProviderMode? ProviderMode { get; set; }
    public string? ChatModel { get; set; }
    public string? SttModel { get; set; }
    public string? TtsModel { get; set; }
    public TtsEngine? TtsEngine { get; set; }
    public string? TtsVoice { get; set; }
    public string? ChatBaseUrl { get; set; }
    public string? SttBaseUrl { get; set; }
    public string? TtsBaseUrl { get; set; }
    public string? ChatApiKey { get; set; }
    public string? SttApiKey { get; set; }
    public string? TtsApiKey { get; set; }
    public string? AzureSpeechRegion { get; set; }
    public string? AzureSpeechKey { get; set; }
    public AiTestTarget Target { get; set; } = AiTestTarget.All;
}

public sealed record AiConnectivityProbeResult(
    bool Success,
    bool ChatOk,
    bool SttOk,
    bool TtsOk,
    int LatencyMs,
    string Message);

public sealed record TestAiConfigResponse(
    bool Success,
    bool ChatOk,
    bool SttOk,
    bool TtsOk,
    int LatencyMs,
    string Message);
