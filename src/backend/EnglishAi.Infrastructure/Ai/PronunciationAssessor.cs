using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using EnglishAi.Application.Abstractions.Ai;
using EnglishAi.Domain.Exceptions;
using Microsoft.Extensions.Logging;

namespace EnglishAi.Infrastructure.Ai;

/// <summary>
/// Extracts acoustic pronunciation/fluency metrics from Whisper verbose_json responses (Method 1)
/// and optionally calls Azure AI Speech Pronunciation Assessment REST API (Method 3) with automatic fallback.
/// </summary>
public static class PronunciationAssessor
{
    public static (string Text, PronunciationAssessmentMetrics? Metrics) ParseWhisperVerboseJson(string jsonBody)
    {
        using var doc = JsonDocument.Parse(jsonBody);
        var root = doc.RootElement;

        var text = root.TryGetProperty("text", out var textProp) && textProp.ValueKind == JsonValueKind.String
            ? textProp.GetString() ?? string.Empty
            : string.Empty;

        var duration = root.TryGetProperty("duration", out var durProp) && durProp.ValueKind == JsonValueKind.Number
            ? durProp.GetDouble()
            : (double?)null;

        var logProbs = new List<double>();
        var lowClaritySegments = new List<string>();
        if (root.TryGetProperty("segments", out var segments) && segments.ValueKind == JsonValueKind.Array)
        {
            foreach (var seg in segments.EnumerateArray())
            {
                if (seg.TryGetProperty("avg_logprob", out var lpProp) && lpProp.ValueKind == JsonValueKind.Number)
                {
                    var lp = lpProp.GetDouble();
                    logProbs.Add(lp);
                    if (lp < -0.45 &&
                        seg.TryGetProperty("text", out var segText) &&
                        segText.ValueKind == JsonValueKind.String &&
                        lowClaritySegments.Count < 4)
                    {
                        var trimmed = segText.GetString()?.Trim();
                        if (!string.IsNullOrWhiteSpace(trimmed))
                        {
                            lowClaritySegments.Add(trimmed);
                        }
                    }
                }
            }
        }

        int? longPauseCount = null;
        double? maxPauseSeconds = null;
        var wordCountFromTimestamps = 0;

        if (root.TryGetProperty("words", out var words) && words.ValueKind == JsonValueKind.Array)
        {
            double? prevEnd = null;
            var pauses = 0;
            var maxGap = 0.0;

            foreach (var w in words.EnumerateArray())
            {
                wordCountFromTimestamps++;
                if (w.TryGetProperty("start", out var startProp) && startProp.ValueKind == JsonValueKind.Number &&
                    w.TryGetProperty("end", out var endProp) && endProp.ValueKind == JsonValueKind.Number)
                {
                    var start = startProp.GetDouble();
                    var end = endProp.GetDouble();
                    if (prevEnd.HasValue)
                    {
                        var gap = start - prevEnd.Value;
                        if (gap >= 0.8)
                        {
                            pauses++;
                        }

                        if (gap > maxGap)
                        {
                            maxGap = gap;
                        }
                    }

                    prevEnd = end;
                }
            }

            if (wordCountFromTimestamps > 0)
            {
                longPauseCount = pauses;
                maxPauseSeconds = Math.Round(maxGap, 2);
            }
        }

        if (logProbs.Count == 0 && !duration.HasValue && wordCountFromTimestamps == 0)
        {
            return (text, null);
        }

        var wordCount = wordCountFromTimestamps > 0
            ? wordCountFromTimestamps
            : text.Split([' ', '\t', '\r', '\n'], StringSplitOptions.RemoveEmptyEntries).Length;

        double? wpm = duration is >= 1.0 && wordCount > 0
            ? Math.Round(wordCount / (duration.Value / 60.0), 1)
            : null;

        double? avgLogProb = logProbs.Count > 0 ? Math.Round(logProbs.Average(), 3) : null;
        double? clarityScore = avgLogProb.HasValue
            ? Math.Clamp(Math.Round(100.0 + avgLogProb.Value * 80.0, 1), 15.0, 100.0)
            : null;

        double? fluencyScore = null;
        if (wpm.HasValue || longPauseCount.HasValue)
        {
            var baseFluency = 88.0;
            if (wpm.HasValue)
            {
                if (wpm.Value < 70) baseFluency -= Math.Min(35, (70 - wpm.Value) * 0.7);
                else if (wpm.Value < 95) baseFluency -= (95 - wpm.Value) * 0.4;
                else if (wpm.Value > 190) baseFluency -= Math.Min(20, (wpm.Value - 190) * 0.3);
            }

            if (longPauseCount.HasValue)
            {
                baseFluency -= Math.Min(30, longPauseCount.Value * 6.0);
            }

            fluencyScore = Math.Clamp(Math.Round(baseFluency, 1), 20.0, 100.0);
        }

        double? pronScore = (clarityScore, fluencyScore) switch
        {
            (not null, not null) => Math.Round(clarityScore.Value * 0.7 + fluencyScore.Value * 0.3, 1),
            (not null, null) => clarityScore,
            (null, not null) => fluencyScore,
            _ => null
        };

        var metrics = new PronunciationAssessmentMetrics(
            Source: "WhisperAcoustic",
            AccuracyScore: clarityScore,
            FluencyScore: fluencyScore,
            CompletenessScore: null,
            ProsodyScore: null,
            PronunciationScore: pronScore,
            SpeechRateWpm: wpm,
            LongPauseCount: longPauseCount,
            MaxPauseSeconds: maxPauseSeconds,
            AvgLogProb: avgLogProb,
            WordIssues: [],
            LowClaritySegments: lowClaritySegments);

        return (text, metrics);
    }

    public static async Task ProbeAzureConnectivityAsync(
        HttpClient client,
        string region,
        string subscriptionKey,
        CancellationToken ct)
    {
        var cleanRegion = region.Trim().ToLowerInvariant();
        if (!System.Text.RegularExpressions.Regex.IsMatch(cleanRegion, "^[a-z0-9-]+$"))
        {
            throw new ValidationDomainException(
                $"Invalid Azure Speech region '{region}'. Use a region code such as 'southeastasia' or 'eastus'.",
                new Dictionary<string, string[]>
                {
                    ["azureSpeechRegion"] = ["Invalid Azure Speech region format."]
                });
        }

        var tokenEndpoint = $"https://{cleanRegion}.api.cognitive.microsoft.com/sts/v1.0/issueToken";
        using var req = new HttpRequestMessage(HttpMethod.Post, tokenEndpoint)
        {
            Content = new ByteArrayContent(Array.Empty<byte>())
        };
        req.Headers.TryAddWithoutValidation("Ocp-Apim-Subscription-Key", subscriptionKey.Trim());

        HttpResponseMessage res;
        try
        {
            res = await client.SendAsync(req, ct);
        }
        catch (TaskCanceledException ex) when (!ct.IsCancellationRequested)
        {
            throw new UpstreamAiException("Azure Speech connectivity test timed out.", ex);
        }
        catch (HttpRequestException ex)
        {
            throw new UpstreamAiException(
                $"Unable to reach Azure Speech region '{cleanRegion}': {ex.Message}", ex);
        }

        using (res)
        {
            if (!res.IsSuccessStatusCode)
            {
                var errBody = await res.Content.ReadAsStringAsync(ct);
                var snippet = errBody.Length > 200 ? errBody[..200] : errBody;
                throw new UpstreamAiException(
                    $"Azure Speech authentication failed with HTTP {(int)res.StatusCode}: {snippet}");
            }
        }
    }

    public static async Task<PronunciationAssessmentMetrics?> TryAssessWithAzureAsync(
        HttpClient client,
        string region,
        string subscriptionKey,
        byte[] audioBytes,
        string contentType,
        string referenceText,
        PronunciationAssessmentMetrics? whisperMetrics,
        ILogger logger,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(region) ||
            string.IsNullOrWhiteSpace(subscriptionKey) ||
            audioBytes.Length == 0 ||
            string.IsNullOrWhiteSpace(referenceText))
        {
            return null;
        }

        var cleanRegion = region.Trim().ToLowerInvariant();
        if (!System.Text.RegularExpressions.Regex.IsMatch(cleanRegion, "^[a-z0-9-]+$"))
        {
            logger.LogWarning("Invalid Azure Speech region '{Region}'; falling back to Whisper acoustic metrics.", region);
            return null;
        }

        var endpoint =
            $"https://{cleanRegion}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=en-US&format=detailed";

        var assessmentConfig = JsonSerializer.Serialize(new
        {
            ReferenceText = referenceText.Trim(),
            GradingSystem = "HundredMark",
            Granularity = "Phoneme",
            Dimension = "Comprehensive",
            EnableMiscue = true,
            EnableProsodyAssessment = true
        });
        var assessmentHeader = Convert.ToBase64String(Encoding.UTF8.GetBytes(assessmentConfig));

        var resolvedContentType = ResolveAzureAudioContentType(audioBytes, contentType);
        using var req = new HttpRequestMessage(HttpMethod.Post, endpoint)
        {
            Content = new ByteArrayContent(audioBytes)
        };
        req.Content.Headers.TryAddWithoutValidation("Content-Type", resolvedContentType);
        req.Headers.TryAddWithoutValidation("Ocp-Apim-Subscription-Key", subscriptionKey.Trim());
        req.Headers.TryAddWithoutValidation("Pronunciation-Assessment", assessmentHeader);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));

        try
        {
            using var res = await client.SendAsync(req, ct);
            if (!res.IsSuccessStatusCode)
            {
                var errBody = await res.Content.ReadAsStringAsync(ct);
                logger.LogWarning(
                    "Azure Speech Pronunciation Assessment returned HTTP {Status} ({Body}); falling back to Whisper acoustic metrics.",
                    (int)res.StatusCode,
                    errBody.Length > 200 ? errBody[..200] : errBody);
                return null;
            }

            var json = await res.Content.ReadAsStringAsync(ct);
            return ParseAzureResponse(json, whisperMetrics);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            logger.LogWarning(ex, "Azure Speech Pronunciation Assessment failed; falling back to Whisper acoustic metrics.");
            return null;
        }
    }

    public static PronunciationAssessmentMetrics? ParseAzureResponse(
        string json,
        PronunciationAssessmentMetrics? whisperMetrics = null)
    {
        using var doc = JsonDocument.Parse(json);
        if (!doc.RootElement.TryGetProperty("NBest", out var nBest) ||
            nBest.ValueKind != JsonValueKind.Array ||
            nBest.GetArrayLength() == 0)
        {
            return null;
        }

        var best = nBest[0];
        var accuracy = TryGetDouble(best, "AccuracyScore");
        var fluency = TryGetDouble(best, "FluencyScore");
        var completeness = TryGetDouble(best, "CompletenessScore");
        var prosody = TryGetDouble(best, "ProsodyScore");
        var pronScore = TryGetDouble(best, "PronScore");

        if (!accuracy.HasValue && !fluency.HasValue && !pronScore.HasValue)
        {
            return null;
        }

        var wordIssues = new List<PronunciationWordIssue>();
        if (best.TryGetProperty("Words", out var words) && words.ValueKind == JsonValueKind.Array)
        {
            foreach (var w in words.EnumerateArray())
            {
                var word = w.TryGetProperty("Word", out var wp) && wp.ValueKind == JsonValueKind.String
                    ? wp.GetString() ?? string.Empty
                    : string.Empty;
                var wAcc = TryGetDouble(w, "AccuracyScore") ?? 100.0;
                var errType = w.TryGetProperty("ErrorType", out var ep) && ep.ValueKind == JsonValueKind.String
                    ? ep.GetString() ?? "None"
                    : "None";

                if (!string.IsNullOrWhiteSpace(word) &&
                    (wAcc < 75.0 || !string.Equals(errType, "None", StringComparison.OrdinalIgnoreCase)))
                {
                    wordIssues.Add(new PronunciationWordIssue(word, Math.Round(wAcc, 1), errType));
                }
            }
        }

        return new PronunciationAssessmentMetrics(
            Source: "AzureSpeech",
            AccuracyScore: accuracy.HasValue ? Math.Round(accuracy.Value, 1) : null,
            FluencyScore: fluency.HasValue ? Math.Round(fluency.Value, 1) : null,
            CompletenessScore: completeness.HasValue ? Math.Round(completeness.Value, 1) : null,
            ProsodyScore: prosody.HasValue ? Math.Round(prosody.Value, 1) : null,
            PronunciationScore: pronScore.HasValue ? Math.Round(pronScore.Value, 1) : null,
            SpeechRateWpm: whisperMetrics?.SpeechRateWpm,
            LongPauseCount: whisperMetrics?.LongPauseCount,
            MaxPauseSeconds: whisperMetrics?.MaxPauseSeconds,
            AvgLogProb: whisperMetrics?.AvgLogProb,
            WordIssues: wordIssues.Take(10).ToList(),
            LowClaritySegments: whisperMetrics?.LowClaritySegments ?? []);
    }

    private static string ResolveAzureAudioContentType(byte[] audioBytes, string contentType)
    {
        if (audioBytes.Length >= 4 &&
            audioBytes[0] == (byte)'R' && audioBytes[1] == (byte)'I' &&
            audioBytes[2] == (byte)'F' && audioBytes[3] == (byte)'F')
        {
            return "audio/wav; codecs=audio/pcm; samplerate=16000";
        }

        if (audioBytes.Length >= 4 &&
            audioBytes[0] == (byte)'O' && audioBytes[1] == (byte)'g' &&
            audioBytes[2] == (byte)'g' && audioBytes[3] == (byte)'S')
        {
            return "audio/ogg; codecs=opus";
        }

        if (!string.IsNullOrWhiteSpace(contentType))
        {
            return contentType;
        }

        return "audio/wav; codecs=audio/pcm; samplerate=16000";
    }

    private static double? TryGetDouble(JsonElement element, string propertyName) =>
        element.TryGetProperty(propertyName, out var prop) && prop.ValueKind == JsonValueKind.Number
            ? prop.GetDouble()
            : null;
}
