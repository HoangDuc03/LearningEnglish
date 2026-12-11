using EnglishAi.Application.DTOs;
using EnglishAi.Domain.Enums;

namespace EnglishAi.Application.Abstractions.Ai;

public sealed record AiConnectionSettings(
    ProviderMode ProviderMode,
    string BaseUrl,
    string? ApiKey,
    string ChatModel,
    string SttModel,
    string TtsModel,
    string ChatPath,
    string SttPath,
    string TtsPath,
    int TimeoutSeconds,
    TtsEngine TtsEngine = TtsEngine.EdgeTts,
    string TtsVoice = "en-US-AriaNeural",
    string? ChatBaseUrl = null,
    string? SttBaseUrl = null,
    string? TtsBaseUrl = null,
    string? ChatApiKey = null,
    string? SttApiKey = null,
    string? TtsApiKey = null,
    string? AzureSpeechRegion = null,
    string? AzureSpeechKey = null);

public sealed record PronunciationWordIssue(
    string Word,
    double AccuracyScore,
    string ErrorType);

public sealed record PronunciationAssessmentMetrics(
    string Source,
    double? AccuracyScore,
    double? FluencyScore,
    double? CompletenessScore,
    double? ProsodyScore,
    double? PronunciationScore,
    double? SpeechRateWpm,
    int? LongPauseCount,
    double? MaxPauseSeconds,
    double? AvgLogProb,
    IReadOnlyList<PronunciationWordIssue> WordIssues,
    IReadOnlyList<string> LowClaritySegments);

public sealed record TranscriptionResult(
    string Text,
    PronunciationAssessmentMetrics? Pronunciation = null);

/// <summary>
/// Synthesizes speech through Microsoft Edge's online read-aloud service (Edge-TTS). Returns MP3 bytes.
/// </summary>
public interface IEdgeTtsClient
{
    bool IsEnabled { get; }

    Task<byte[]> SynthesizeAsync(string text, string voice, CancellationToken ct);
}

public interface IAiGateway
{
    Task<AiConnectivityProbeResult> TestConnectivityAsync(
        AiConnectionSettings settings,
        CancellationToken ct,
        AiTestTarget target = AiTestTarget.All);

    Task<T> CompleteJsonAsync<T>(
        AiConnectionSettings settings,
        string systemPrompt,
        string userPrompt,
        CancellationToken ct);

    Task<string> TranscribeAsync(
        AiConnectionSettings settings,
        Stream audioStream,
        string fileName,
        string contentType,
        CancellationToken ct);

    async Task<TranscriptionResult> TranscribeWithMetricsAsync(
        AiConnectionSettings settings,
        Stream audioStream,
        string fileName,
        string contentType,
        CancellationToken ct)
    {
        var text = await TranscribeAsync(settings, audioStream, fileName, contentType, ct);
        return new TranscriptionResult(text, null);
    }

    Task<byte[]> SynthesizeSpeechAsync(
        AiConnectionSettings settings,
        string text,
        string voice = "alloy",
        CancellationToken ct = default);
}
