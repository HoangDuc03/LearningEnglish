using System.Buffers.Binary;
using System.Diagnostics;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using EnglishAi.Application.Abstractions.Ai;
using EnglishAi.Application.DTOs;
using EnglishAi.Domain.Enums;
using EnglishAi.Domain.Exceptions;
using Microsoft.Extensions.Logging;

namespace EnglishAi.Infrastructure.Ai;

public sealed class OpenAiCompatibleGateway : IAiGateway
{
    public const string HttpClientName = "AiGatewayClient";

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true,
        Converters = { new JsonStringEnumConverter() }
    };

    private readonly IHttpClientFactory _httpClientFactory;
    private readonly IEdgeTtsClient _edgeTts;
    private readonly ILogger<OpenAiCompatibleGateway> _logger;

    public OpenAiCompatibleGateway(
        IHttpClientFactory httpClientFactory,
        IEdgeTtsClient edgeTts,
        ILogger<OpenAiCompatibleGateway> logger)
    {
        _httpClientFactory = httpClientFactory;
        _edgeTts = edgeTts;
        _logger = logger;
    }

    public async Task<AiConnectivityProbeResult> TestConnectivityAsync(
        AiConnectionSettings settings,
        CancellationToken ct,
        AiTestTarget target = AiTestTarget.All)
    {
        if (target == AiTestTarget.AzureSpeech)
        {
            var azureSw = Stopwatch.StartNew();
            using var azureClient = CreateConfiguredClient(settings);
            await PronunciationAssessor.ProbeAzureConnectivityAsync(
                azureClient,
                settings.AzureSpeechRegion ?? string.Empty,
                settings.AzureSpeechKey ?? string.Empty,
                ct);
            azureSw.Stop();
            return new AiConnectivityProbeResult(
                Success: true,
                ChatOk: false,
                SttOk: false,
                TtsOk: false,
                LatencyMs: Math.Max(1, (int)azureSw.ElapsedMilliseconds),
                Message: $"Azure Speech ({settings.AzureSpeechRegion}) connected successfully.");
        }

        var runChat = target is AiTestTarget.All or AiTestTarget.Chat;
        var runStt = target is AiTestTarget.All or AiTestTarget.Stt;
        var runTts = target is AiTestTarget.All or AiTestTarget.Tts;

        if (settings.ProviderMode == ProviderMode.Mock &&
            settings.BaseUrl.StartsWith("mock://", StringComparison.OrdinalIgnoreCase) &&
            string.IsNullOrWhiteSpace(settings.ChatBaseUrl) &&
            string.IsNullOrWhiteSpace(settings.SttBaseUrl) &&
            string.IsNullOrWhiteSpace(settings.TtsBaseUrl))
        {
            return new AiConnectivityProbeResult(
                Success: true,
                ChatOk: runChat,
                SttOk: runStt,
                TtsOk: runTts,
                LatencyMs: 1,
                Message: "Built-in deterministic Mock AI mode is ready.");
        }

        var sw = Stopwatch.StartNew();

        // 1. Probe Chat Completions
        if (runChat)
        {
            var chatUri = ResolveChatEndpointUri(settings);
            var chatPayload = BuildChatPayload(
                chatUri,
                settings,
                systemPrompt: "Return strict JSON only.",
                conversationMessages: [("user", "Connectivity check. Return {\"ok\":true}.")],
                temperature: 0.0);

            var chatJson = await SendChatRequestAsync(chatUri, settings, chatPayload, ct);
            var cleanedJson = StripMarkdownCodeFence(chatJson.Trim());
            using var doc = JsonDocument.Parse(cleanedJson);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                throw new UpstreamAiException("Chat probe returned non-object JSON payload.");
            }
        }

        // 2. Probe STT with a minimal 1-second silent RIFF PCM WAV clip
        if (runStt)
        {
            var silentWav = CreateSilentWavBytes(sampleRate: 16000, durationSeconds: 1);
            using var ms = new MemoryStream(silentWav);
            var transcript = await TranscribeAsync(settings, ms, "probe.wav", "audio/wav", ct);
            if (string.IsNullOrWhiteSpace(transcript))
            {
                throw new UpstreamAiException("STT probe returned an empty transcription.");
            }
        }

        // 3. Probe TTS
        if (runTts)
        {
            var ttsBytes = await SynthesizeSpeechAsync(settings, "EnglishAi connectivity test.", "alloy", ct);
            if (ttsBytes.Length < 44)
            {
                throw new UpstreamAiException("TTS probe returned insufficient audio bytes.");
            }
        }

        sw.Stop();
        var message = target switch
        {
            AiTestTarget.Chat => "Chat endpoint responded successfully.",
            AiTestTarget.Stt => "STT endpoint responded successfully.",
            AiTestTarget.Tts => settings.TtsEngine == TtsEngine.EdgeTts
                ? "Edge-TTS synthesized audio successfully."
                : "TTS endpoint responded successfully.",
            _ => "Chat, STT, and TTS endpoints responded successfully.",
        };

        return new AiConnectivityProbeResult(
            Success: true,
            ChatOk: runChat,
            SttOk: runStt,
            TtsOk: runTts,
            LatencyMs: Math.Max(1, (int)sw.ElapsedMilliseconds),
            Message: message);
    }

    public async Task<T> CompleteJsonAsync<T>(
        AiConnectionSettings settings,
        string systemPrompt,
        string userPrompt,
        CancellationToken ct)
    {
        if (IsBuiltInMock(settings, settings.ChatBaseUrl))
        {
            return MockAiGateway.CompleteJson<T>(systemPrompt, userPrompt, JsonOptions);
        }

        var chatUri = ResolveChatEndpointUri(settings);

        var firstPayload = BuildChatPayload(
            chatUri,
            settings,
            systemPrompt: systemPrompt,
            conversationMessages: [("user", userPrompt)],
            temperature: 0.2);

        var content = await SendChatRequestAsync(chatUri, settings, firstPayload, ct);
        if (TryDeserializeJson<T>(content, out var parsed))
        {
            return parsed!;
        }

        // Max 1 automatic repair retry on malformed JSON
        _logger.LogWarning("AI gateway received malformed JSON from {Uri}; issuing 1 repair retry.", chatUri);
        var repairPayload = BuildChatPayload(
            chatUri,
            settings,
            systemPrompt: "Return strict valid JSON only, without markdown fences.",
            conversationMessages:
            [
                ("user", userPrompt),
                ("assistant", content),
                ("user", "Your previous response was not valid JSON matching the requested schema. Output only valid JSON.")
            ],
            temperature: 0.0);

        var repairedContent = await SendChatRequestAsync(chatUri, settings, repairPayload, ct);
        if (TryDeserializeJson<T>(repairedContent, out var repairedParsed))
        {
            return repairedParsed!;
        }

        throw new UpstreamAiException("Upstream AI returned invalid JSON even after repair retry.");
    }

    public async Task<string> TranscribeAsync(
        AiConnectionSettings settings,
        Stream audioStream,
        string fileName,
        string contentType,
        CancellationToken ct)
    {
        if (IsBuiltInMock(settings, settings.SttBaseUrl))
        {
            return MockAiGateway.Transcribe(audioStream);
        }

        var audioBytes = await ReadAllBytesAsync(audioStream, ct);
        var (text, _) = await SendSttRequestAsync(settings, audioBytes, fileName, contentType, verbose: false, ct);
        return text;
    }

    public async Task<TranscriptionResult> TranscribeWithMetricsAsync(
        AiConnectionSettings settings,
        Stream audioStream,
        string fileName,
        string contentType,
        CancellationToken ct)
    {
        if (IsBuiltInMock(settings, settings.SttBaseUrl))
        {
            return new TranscriptionResult(MockAiGateway.Transcribe(audioStream), null);
        }

        var audioBytes = await ReadAllBytesAsync(audioStream, ct);

        // Method 1: Request Whisper verbose_json with word & segment timestamps for acoustic metrics;
        // fall back to plain json if a custom STT provider rejects verbose_json.
        string text;
        PronunciationAssessmentMetrics? whisperMetrics;
        try
        {
            (text, whisperMetrics) = await SendSttRequestAsync(settings, audioBytes, fileName, contentType, verbose: true, ct);
        }
        catch (UpstreamAiException ex) when (ex.Message.Contains("HTTP 400", StringComparison.Ordinal) ||
                                             ex.Message.Contains("HTTP 422", StringComparison.Ordinal))
        {
            _logger.LogWarning(ex, "STT provider rejected verbose_json; retrying with standard json format.");
            (text, whisperMetrics) = await SendSttRequestAsync(settings, audioBytes, fileName, contentType, verbose: false, ct);
        }

        // Method 3: If Azure Speech Pronunciation Assessment is configured, attempt phoneme-level scoring
        // and automatically fall back to Method 1 (Whisper acoustic metrics) on quota exhaustion or errors.
        PronunciationAssessmentMetrics? finalMetrics = whisperMetrics;
        if (!string.IsNullOrWhiteSpace(settings.AzureSpeechRegion) &&
            !string.IsNullOrWhiteSpace(settings.AzureSpeechKey) &&
            !string.IsNullOrWhiteSpace(text))
        {
            using var azureClient = CreateConfiguredClient(settings);
            var azureMetrics = await PronunciationAssessor.TryAssessWithAzureAsync(
                azureClient,
                settings.AzureSpeechRegion,
                settings.AzureSpeechKey,
                audioBytes,
                contentType,
                text,
                whisperMetrics,
                _logger,
                ct);
            if (azureMetrics is not null)
            {
                finalMetrics = azureMetrics;
            }
        }

        return new TranscriptionResult(text, finalMetrics);
    }

    private async Task<(string Text, PronunciationAssessmentMetrics? Metrics)> SendSttRequestAsync(
        AiConnectionSettings settings,
        byte[] audioBytes,
        string fileName,
        string contentType,
        bool verbose,
        CancellationToken ct)
    {
        var sttUri = ResolveEndpointUri(settings, settings.SttBaseUrl, settings.SttPath, "/v1/audio/transcriptions");
        using var client = CreateConfiguredClient(settings);

        using var form = new MultipartFormDataContent();
        var fileContent = new ByteArrayContent(audioBytes);
        fileContent.Headers.ContentType = new MediaTypeHeaderValue(
            string.IsNullOrWhiteSpace(contentType) ? "audio/wav" : contentType);
        form.Add(fileContent, "file", string.IsNullOrWhiteSpace(fileName) ? "audio.wav" : fileName);
        form.Add(new StringContent(settings.SttModel), "model");
        form.Add(new StringContent("en"), "language");
        if (verbose)
        {
            form.Add(new StringContent("verbose_json"), "response_format");
            form.Add(new StringContent("segment"), "timestamp_granularities[]");
            form.Add(new StringContent("word"), "timestamp_granularities[]");
        }

        using var req = new HttpRequestMessage(HttpMethod.Post, sttUri) { Content = form };
        AddAuthHeader(req, ResolveApiKey(settings.SttApiKey, settings.ApiKey));

        using var res = await SendSafeAsync(client, req, "STT", ct);
        var body = await res.Content.ReadAsStringAsync(ct);

        try
        {
            var (text, metrics) = PronunciationAssessor.ParseWhisperVerboseJson(body);
            if (!string.IsNullOrEmpty(text) || body.Contains("\"text\"", StringComparison.Ordinal))
            {
                return (text, verbose ? metrics : null);
            }
        }
        catch (JsonException ex)
        {
            throw new UpstreamAiException("Upstream STT endpoint returned invalid JSON.", ex);
        }

        throw new UpstreamAiException("Upstream STT endpoint response is missing 'text' property.");
    }

    private static async Task<byte[]> ReadAllBytesAsync(Stream stream, CancellationToken ct)
    {
        if (stream is MemoryStream ms && ms.TryGetBuffer(out var seg) && ms.Position == 0)
        {
            return seg.ToArray();
        }

        using var copy = new MemoryStream();
        await stream.CopyToAsync(copy, ct);
        return copy.ToArray();
    }

    public async Task<byte[]> SynthesizeSpeechAsync(
        AiConnectionSettings settings,
        string text,
        string voice = "alloy",
        CancellationToken ct = default)
    {
        if (IsBuiltInMock(settings, settings.TtsBaseUrl))
        {
            return MockAiGateway.SynthesizeSpeech(text);
        }

        if (settings.TtsEngine == TtsEngine.EdgeTts && _edgeTts.IsEnabled)
        {
            try
            {
                return await _edgeTts.SynthesizeAsync(text, ResolveEdgeVoice(settings, voice), ct);
            }
            catch (UpstreamAiException ex) when (HasProviderTtsEndpoint(settings))
            {
                _logger.LogWarning(
                    ex,
                    "Edge-TTS failed; falling back to the configured AI provider TTS endpoint.");
            }
        }

        var ttsUri = ResolveEndpointUri(settings, settings.TtsBaseUrl, settings.TtsPath, "/v1/audio/speech");
        using var client = CreateConfiguredClient(settings);

        var payload = new
        {
            model = settings.TtsModel,
            input = text,
            voice,
            response_format = "wav"
        };

        using var req = new HttpRequestMessage(HttpMethod.Post, ttsUri)
        {
            Content = new StringContent(JsonSerializer.Serialize(payload, JsonOptions), Encoding.UTF8, "application/json")
        };
        AddAuthHeader(req, ResolveApiKey(settings.TtsApiKey, settings.ApiKey));

        using var res = await SendSafeAsync(client, req, "TTS", ct);
        return await res.Content.ReadAsByteArrayAsync(ct);
    }

    private async Task<string> SendChatRequestAsync(
        Uri chatUri,
        AiConnectionSettings settings,
        object payload,
        CancellationToken ct)
    {
        using var client = CreateConfiguredClient(settings);
        using var req = new HttpRequestMessage(HttpMethod.Post, chatUri)
        {
            Content = new StringContent(JsonSerializer.Serialize(payload, JsonOptions), Encoding.UTF8, "application/json")
        };

        var apiKey = ResolveApiKey(settings.ChatApiKey, settings.ApiKey);
        if (IsAnthropicChat(settings, chatUri))
        {
            AddAnthropicHeaders(req, apiKey);
        }
        else
        {
            AddAuthHeader(req, apiKey);
        }

        using var res = await SendSafeAsync(client, req, "Chat", ct);
        var raw = await res.Content.ReadAsStringAsync(ct);

        try
        {
            using var doc = JsonDocument.Parse(raw);
            if (TryExtractChatContent(doc.RootElement, out var extracted))
            {
                return extracted;
            }
        }
        catch (JsonException ex)
        {
            throw new UpstreamAiException("Upstream AI chat endpoint returned invalid JSON.", ex);
        }

        throw new UpstreamAiException("Upstream AI chat response did not contain choices[0].message.content or Anthropic content[].text.");
    }

    public static bool TryExtractChatContent(JsonElement root, out string content)
    {
        // OpenAI format: choices[0].message.content
        if (root.TryGetProperty("choices", out var choices) &&
            choices.ValueKind == JsonValueKind.Array &&
            choices.GetArrayLength() > 0)
        {
            var first = choices[0];
            if (first.TryGetProperty("message", out var msg) &&
                msg.TryGetProperty("content", out var msgContent) &&
                msgContent.ValueKind == JsonValueKind.String)
            {
                content = msgContent.GetString() ?? string.Empty;
                return true;
            }
        }

        // Anthropic Messages API format: content[] blocks with { type: "text", text: "..." }
        if (root.TryGetProperty("content", out var contentBlocks) &&
            contentBlocks.ValueKind == JsonValueKind.Array)
        {
            var sb = new StringBuilder();
            foreach (var block in contentBlocks.EnumerateArray())
            {
                if (block.ValueKind != JsonValueKind.Object)
                {
                    continue;
                }

                if (block.TryGetProperty("type", out var typeProp) &&
                    typeProp.ValueKind == JsonValueKind.String &&
                    !string.Equals(typeProp.GetString(), "text", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                if (block.TryGetProperty("text", out var textProp) &&
                    textProp.ValueKind == JsonValueKind.String)
                {
                    sb.Append(textProp.GetString());
                }
            }

            if (sb.Length > 0)
            {
                content = sb.ToString();
                return true;
            }
        }

        content = string.Empty;
        return false;
    }

    private async Task<HttpResponseMessage> SendSafeAsync(
        HttpClient client,
        HttpRequestMessage req,
        string operationName,
        CancellationToken ct)
    {
        HttpResponseMessage res;
        try
        {
            res = await client.SendAsync(req, ct);
        }
        catch (TaskCanceledException ex) when (!ct.IsCancellationRequested)
        {
            throw new UpstreamAiException($"Upstream AI {operationName} request timed out.", ex);
        }
        catch (HttpRequestException ex)
        {
            throw new UpstreamAiException($"Unable to reach upstream AI {operationName} endpoint: {ex.Message}", ex);
        }

        if ((int)res.StatusCode is >= 300 and < 400)
        {
            res.Dispose();
            throw new UpstreamAiException($"Upstream AI {operationName} endpoint attempted an HTTP redirect, which is blocked for security.");
        }

        if (!res.IsSuccessStatusCode)
        {
            var errBody = await res.Content.ReadAsStringAsync(ct);
            var status = (int)res.StatusCode;
            res.Dispose();
            throw new UpstreamAiException(
                $"Upstream AI {operationName} endpoint returned HTTP {status}: {Truncate(errBody, 250)}");
        }

        return res;
    }

    private HttpClient CreateConfiguredClient(AiConnectionSettings settings)
    {
        var client = _httpClientFactory.CreateClient(HttpClientName);
        var timeoutSec = Math.Clamp(settings.TimeoutSeconds, 5, 300);
        client.Timeout = TimeSpan.FromSeconds(timeoutSec);
        return client;
    }

    public static Uri ResolveEndpointUri(AiConnectionSettings settings, string configuredPath, string defaultOpenAiPath) =>
        ResolveEndpointUri(settings, null, configuredPath, defaultOpenAiPath);

    public static Uri ResolveEndpointUri(
        AiConnectionSettings settings,
        string? overrideBaseUrl,
        string configuredPath,
        string defaultOpenAiPath)
    {
        var rawBase = !string.IsNullOrWhiteSpace(overrideBaseUrl) ? overrideBaseUrl : settings.BaseUrl;
        var trimmedBase = rawBase.Trim().TrimEnd('/');
        string relativePath;

        if (settings.ProviderMode == ProviderMode.CustomEndpoint)
        {
            relativePath = string.IsNullOrWhiteSpace(configuredPath) ? defaultOpenAiPath : configuredPath.Trim();
        }
        else
        {
            relativePath = defaultOpenAiPath;
            if (trimmedBase.EndsWith("/v1", StringComparison.OrdinalIgnoreCase) &&
                relativePath.StartsWith("/v1/", StringComparison.OrdinalIgnoreCase))
            {
                relativePath = relativePath[3..];
            }
        }

        if (!relativePath.StartsWith('/'))
        {
            relativePath = "/" + relativePath;
        }

        return new Uri($"{trimmedBase}{relativePath}", UriKind.Absolute);
    }

    public static byte[] CreateSineWaveWavBytes(int sampleRate = 16000, int durationSeconds = 1, int frequencyHz = 440)
    {
        const short numChannels = 1;
        const short bitsPerSample = 16;
        var numSamples = sampleRate * durationSeconds;
        var dataSize = numSamples * numChannels * (bitsPerSample / 8);
        var buffer = new byte[44 + dataSize];
        var span = buffer.AsSpan();

        Encoding.ASCII.GetBytes("RIFF", span[0..4]);
        BinaryPrimitives.WriteInt32LittleEndian(span[4..8], 36 + dataSize);
        Encoding.ASCII.GetBytes("WAVE", span[8..12]);
        Encoding.ASCII.GetBytes("fmt ", span[12..16]);
        BinaryPrimitives.WriteInt32LittleEndian(span[16..20], 16);
        BinaryPrimitives.WriteInt16LittleEndian(span[20..22], 1);
        BinaryPrimitives.WriteInt16LittleEndian(span[22..24], numChannels);
        BinaryPrimitives.WriteInt32LittleEndian(span[24..28], sampleRate);
        BinaryPrimitives.WriteInt32LittleEndian(span[28..32], sampleRate * numChannels * (bitsPerSample / 8));
        BinaryPrimitives.WriteInt16LittleEndian(span[32..34], (short)(numChannels * (bitsPerSample / 8)));
        BinaryPrimitives.WriteInt16LittleEndian(span[34..36], bitsPerSample);
        Encoding.ASCII.GetBytes("data", span[36..40]);
        BinaryPrimitives.WriteInt32LittleEndian(span[40..44], dataSize);

        const double amplitude = 0.25 * 32767;
        for (var i = 0; i < numSamples; i++)
        {
            var sample = (short)Math.Round(amplitude * Math.Sin((2.0 * Math.PI * frequencyHz * i) / sampleRate));
            BinaryPrimitives.WriteInt16LittleEndian(span.Slice(44 + i * 2, 2), sample);
        }

        return buffer;
    }

    private static string ResolveEdgeVoice(AiConnectionSettings settings, string requestedVoice)
    {
        // Callers pass OpenAI voice names such as "alloy"; only honor explicit Edge neural voices.
        if (EdgeTtsClient.IsEdgeVoiceName(requestedVoice))
        {
            return requestedVoice.Trim();
        }

        return EdgeTtsClient.IsEdgeVoiceName(settings.TtsVoice) ? settings.TtsVoice.Trim() : "en-US-AriaNeural";
    }

    private static bool HasProviderTtsEndpoint(AiConnectionSettings settings)
    {
        var effectiveTtsBase = !string.IsNullOrWhiteSpace(settings.TtsBaseUrl) ? settings.TtsBaseUrl : settings.BaseUrl;
        return !string.IsNullOrWhiteSpace(effectiveTtsBase) &&
               !effectiveTtsBase.StartsWith("mock://", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsBuiltInMock(AiConnectionSettings settings, string? overrideBaseUrl = null)
    {
        var effectiveBase = !string.IsNullOrWhiteSpace(overrideBaseUrl) ? overrideBaseUrl : settings.BaseUrl;
        return settings.ProviderMode == ProviderMode.Mock &&
               effectiveBase.StartsWith("mock://", StringComparison.OrdinalIgnoreCase);
    }

    public static byte[] CreateSilentWavBytes(int sampleRate = 16000, int durationSeconds = 1)
    {
        const short numChannels = 1;
        const short bitsPerSample = 16;
        var numSamples = sampleRate * durationSeconds;
        var dataSize = numSamples * numChannels * (bitsPerSample / 8);
        var buffer = new byte[44 + dataSize];
        var span = buffer.AsSpan();

        Encoding.ASCII.GetBytes("RIFF", span[0..4]);
        BinaryPrimitives.WriteInt32LittleEndian(span[4..8], 36 + dataSize);
        Encoding.ASCII.GetBytes("WAVE", span[8..12]);
        Encoding.ASCII.GetBytes("fmt ", span[12..16]);
        BinaryPrimitives.WriteInt32LittleEndian(span[16..20], 16);
        BinaryPrimitives.WriteInt16LittleEndian(span[20..22], 1);
        BinaryPrimitives.WriteInt16LittleEndian(span[22..24], numChannels);
        BinaryPrimitives.WriteInt32LittleEndian(span[24..28], sampleRate);
        BinaryPrimitives.WriteInt32LittleEndian(span[28..32], sampleRate * numChannels * (bitsPerSample / 8));
        BinaryPrimitives.WriteInt16LittleEndian(span[32..34], (short)(numChannels * (bitsPerSample / 8)));
        BinaryPrimitives.WriteInt16LittleEndian(span[34..36], bitsPerSample);
        Encoding.ASCII.GetBytes("data", span[36..40]);
        BinaryPrimitives.WriteInt32LittleEndian(span[40..44], dataSize);

        return buffer;
    }

    private static bool TryDeserializeJson<T>(string content, out T? value)
    {
        value = default;
        if (string.IsNullOrWhiteSpace(content))
        {
            return false;
        }

        var cleaned = StripMarkdownCodeFence(content.Trim());
        try
        {
            value = JsonSerializer.Deserialize<T>(cleaned, JsonOptions);
            return value is not null;
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private static string StripMarkdownCodeFence(string text)
    {
        if (!text.StartsWith("```", StringComparison.Ordinal))
        {
            return text;
        }

        var firstNewLine = text.IndexOf('\n');
        if (firstNewLine < 0)
        {
            return text;
        }

        var body = text[(firstNewLine + 1)..];
        var lastFence = body.LastIndexOf("```", StringComparison.Ordinal);
        return lastFence >= 0 ? body[..lastFence].Trim() : body.Trim();
    }

    public static Uri ResolveChatEndpointUri(AiConnectionSettings settings)
    {
        var defaultPath = settings.ProviderMode == ProviderMode.Anthropic
            ? "/v1/messages"
            : "/v1/chat/completions";
        return ResolveEndpointUri(settings, settings.ChatBaseUrl, settings.ChatPath, defaultPath);
    }

    public static bool IsAnthropicChat(AiConnectionSettings settings, Uri chatUri) =>
        settings.ProviderMode == ProviderMode.Anthropic ||
        (settings.ProviderMode == ProviderMode.CustomEndpoint &&
         chatUri.AbsolutePath.TrimEnd('/').EndsWith("/messages", StringComparison.OrdinalIgnoreCase));

    private static Dictionary<string, object> BuildChatPayload(
        Uri chatUri,
        AiConnectionSettings settings,
        string systemPrompt,
        (string Role, string Content)[] conversationMessages,
        double temperature)
    {
        if (IsAnthropicChat(settings, chatUri))
        {
            var anthropicPayload = new Dictionary<string, object>
            {
                ["model"] = settings.ChatModel,
                ["max_tokens"] = 4096,
                ["temperature"] = temperature,
                ["messages"] = conversationMessages.Select(m => new { role = m.Role, content = m.Content }).ToArray()
            };

            if (!string.IsNullOrWhiteSpace(systemPrompt))
            {
                anthropicPayload["system"] = systemPrompt;
            }

            return anthropicPayload;
        }

        var openAiMessages = new List<object>(conversationMessages.Length + 1);
        if (!string.IsNullOrWhiteSpace(systemPrompt))
        {
            openAiMessages.Add(new { role = "system", content = systemPrompt });
        }

        foreach (var (role, content) in conversationMessages)
        {
            openAiMessages.Add(new { role, content });
        }

        var payload = new Dictionary<string, object>
        {
            ["model"] = settings.ChatModel,
            ["messages"] = openAiMessages,
            ["response_format"] = new { type = "json_object" },
            ["temperature"] = temperature
        };

        if (chatUri.Host.EndsWith("generativelanguage.googleapis.com", StringComparison.OrdinalIgnoreCase))
        {
            if (settings.ChatModel.Contains("flash", StringComparison.OrdinalIgnoreCase))
            {
                payload["reasoning_effort"] = "none";
            }
            else if (settings.ChatModel.Contains("pro", StringComparison.OrdinalIgnoreCase))
            {
                payload["reasoning_effort"] = "low";
            }
        }

        return payload;
    }

    private static void AddAnthropicHeaders(HttpRequestMessage req, string? apiKey)
    {
        req.Headers.TryAddWithoutValidation("anthropic-version", "2023-06-01");
        if (!string.IsNullOrWhiteSpace(apiKey))
        {
            req.Headers.TryAddWithoutValidation("x-api-key", apiKey.Trim());
        }
    }

    private static string? ResolveApiKey(string? overrideKey, string? fallbackKey) =>
        !string.IsNullOrWhiteSpace(overrideKey) ? overrideKey : fallbackKey;

    private static void AddAuthHeader(HttpRequestMessage req, string? apiKey)
    {
        if (!string.IsNullOrWhiteSpace(apiKey))
        {
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey.Trim());
        }
    }

    private static string Truncate(string value, int maxLen) =>
        value.Length <= maxLen ? value : value[..maxLen] + "...";
}
