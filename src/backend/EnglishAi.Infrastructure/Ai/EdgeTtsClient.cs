using System.Buffers.Binary;
using System.Globalization;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using EnglishAi.Application.Abstractions.Ai;
using EnglishAi.Domain.Exceptions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace EnglishAi.Infrastructure.Ai;

/// <summary>
/// Native C# implementation of the Edge-TTS read-aloud websocket protocol.
/// Produces MP3 audio (24 kHz, 48 kbps, mono) without any external process or API key.
/// </summary>
public sealed partial class EdgeTtsClient : IEdgeTtsClient
{
    private readonly EdgeTtsOptions _options;
    private readonly ILogger<EdgeTtsClient> _logger;

    public EdgeTtsClient(IOptions<EdgeTtsOptions> options, ILogger<EdgeTtsClient> logger)
    {
        _options = options.Value;
        _logger = logger;
    }

    public bool IsEnabled => _options.Enabled;

    public async Task<byte[]> SynthesizeAsync(string text, string voice, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            throw new ValidationDomainException("TTS input text cannot be empty.");
        }

        // Validate the primary voice up front before parsing/synthesizing.
        _ = ToServiceVoiceName(voice);

        var maxChars = Math.Max(200, _options.MaxCharsPerRequest);
        var segments = ParseDialogueSegments(SanitizeText(text), voice.Trim());

        var jobs = new List<(string ServiceVoice, string Chunk)>(segments.Count);
        foreach (var (segmentVoice, segmentText) in segments)
        {
            var serviceVoice = ToServiceVoiceName(segmentVoice);
            foreach (var chunk in SplitText(segmentText, maxChars))
            {
                jobs.Add((serviceVoice, chunk));
            }
        }

        if (jobs.Count == 0)
        {
            throw new UpstreamAiException("Edge-TTS returned no audio data.");
        }

        byte[][] audioChunks;
        if (jobs.Count == 1)
        {
            audioChunks = [await SynthesizeChunkAsync(jobs[0].Chunk, jobs[0].ServiceVoice, ct)];
        }
        else
        {
            const int maxConcurrency = 4;
            using var semaphore = new SemaphoreSlim(maxConcurrency, maxConcurrency);
            var tasks = jobs.Select(async job =>
            {
                await semaphore.WaitAsync(ct);
                try
                {
                    return await SynthesizeChunkAsync(job.Chunk, job.ServiceVoice, ct);
                }
                finally
                {
                    semaphore.Release();
                }
            });
            audioChunks = await Task.WhenAll(tasks);
        }

        using var output = new MemoryStream();
        foreach (var audio in audioChunks)
        {
            output.Write(audio, 0, audio.Length);
        }

        if (output.Length == 0)
        {
            throw new UpstreamAiException("Edge-TTS returned no audio data.");
        }

        return output.ToArray();
    }

    private async Task<byte[]> SynthesizeChunkAsync(string text, string voiceName, CancellationToken ct)
    {
        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeoutCts.CancelAfter(TimeSpan.FromSeconds(Math.Clamp(_options.TimeoutSeconds, 5, 120)));
        var token = timeoutCts.Token;

        using var ws = new ClientWebSocket();
        ConfigureHeaders(ws);

        try
        {
            await ws.ConnectAsync(BuildUri(), token);

            await SendTextAsync(ws, BuildConfigMessage(), token);
            await SendTextAsync(ws, BuildSsmlMessage(text, voiceName), token);

            var audio = await ReceiveAudioAsync(ws, token);
            await TryCloseAsync(ws);
            return audio;
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            throw new UpstreamAiException("Edge-TTS request timed out.");
        }
        catch (WebSocketException ex)
        {
            _logger.LogWarning(ex, "Edge-TTS websocket failure.");
            throw new UpstreamAiException($"Edge-TTS websocket failure: {ex.Message}", ex);
        }
    }

    private static async Task<byte[]> ReceiveAudioAsync(ClientWebSocket ws, CancellationToken ct)
    {
        using var audio = new MemoryStream();
        var buffer = new byte[16 * 1024];

        while (true)
        {
            using var message = new MemoryStream();
            WebSocketReceiveResult result;
            do
            {
                result = await ws.ReceiveAsync(buffer, ct);
                if (result.MessageType == WebSocketMessageType.Close)
                {
                    throw new UpstreamAiException(
                        $"Edge-TTS closed the connection before completing synthesis ({result.CloseStatusDescription}).");
                }

                message.Write(buffer, 0, result.Count);
            }
            while (!result.EndOfMessage);

            var data = message.ToArray();

            if (result.MessageType == WebSocketMessageType.Text)
            {
                var headerText = Encoding.UTF8.GetString(data);
                if (headerText.Contains("Path:turn.end", StringComparison.Ordinal))
                {
                    return audio.ToArray();
                }

                continue;
            }

            var payload = ExtractAudioPayload(data);
            if (payload.Length > 0)
            {
                audio.Write(payload, 0, payload.Length);
            }
        }
    }

    /// <summary>
    /// Binary frames are [2-byte big-endian header length][ASCII headers][payload].
    /// Only frames whose headers declare <c>Path:audio</c> carry MP3 data.
    /// </summary>
    public static byte[] ExtractAudioPayload(byte[] frame)
    {
        if (frame.Length < 2)
        {
            throw new UpstreamAiException("Edge-TTS returned a malformed binary frame.");
        }

        var headerLength = BinaryPrimitives.ReadUInt16BigEndian(frame.AsSpan(0, 2));
        if (headerLength + 2 > frame.Length)
        {
            throw new UpstreamAiException("Edge-TTS returned a binary frame with an invalid header length.");
        }

        var headers = Encoding.ASCII.GetString(frame, 2, headerLength);
        var isAudioFrame = headers
            .Split(["\r\n", "\n"], StringSplitOptions.RemoveEmptyEntries)
            .Any(line => string.Equals(line.Trim(), "Path:audio", StringComparison.Ordinal));
        if (!isAudioFrame)
        {
            return Array.Empty<byte>();
        }

        var start = 2 + headerLength;
        return frame[start..];
    }

    private static async Task TryCloseAsync(ClientWebSocket ws)
    {
        if (ws.State != WebSocketState.Open)
        {
            return;
        }

        try
        {
            using var closeCts = new CancellationTokenSource(TimeSpan.FromSeconds(2));
            await ws.CloseOutputAsync(WebSocketCloseStatus.NormalClosure, "done", closeCts.Token);
        }
        catch
        {
            // Best-effort close; audio has already been received.
        }
    }

    private static Task SendTextAsync(ClientWebSocket ws, string message, CancellationToken ct) =>
        ws.SendAsync(Encoding.UTF8.GetBytes(message), WebSocketMessageType.Text, endOfMessage: true, ct);

    private Uri BuildUri()
    {
        var baseUrl = _options.WebSocketUrl.Trim().TrimEnd('/');
        var separator = baseUrl.Contains('?') ? '&' : '?';
        var gec = GenerateSecMsGec(_options.TrustedClientToken);
        return new Uri(
            $"{baseUrl}{separator}TrustedClientToken={_options.TrustedClientToken}" +
            $"&Sec-MS-GEC={gec}" +
            $"&Sec-MS-GEC-Version=2-{_options.ChromiumFullVersion}" +
            $"&ConnectionId={Guid.NewGuid():N}",
            UriKind.Absolute);
    }

    private void ConfigureHeaders(ClientWebSocket ws)
    {
        var major = _options.ChromiumFullVersion.Split('.')[0];
        ws.Options.SetRequestHeader("Pragma", "no-cache");
        ws.Options.SetRequestHeader("Cache-Control", "no-cache");
        ws.Options.SetRequestHeader("Origin", "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold");
        ws.Options.SetRequestHeader(
            "User-Agent",
            $"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) " +
            $"Chrome/{major}.0.0.0 Safari/537.36 Edg/{major}.0.0.0");
        ws.Options.SetRequestHeader("Accept-Language", "en-US,en;q=0.9");
        ws.Options.SetRequestHeader("Cookie", $"muid={Guid.NewGuid():N};");
    }

    private string BuildConfigMessage()
    {
        var body =
            "{\"context\":{\"synthesis\":{\"audio\":{\"metadataoptions\":" +
            "{\"sentenceBoundaryEnabled\":\"false\",\"wordBoundaryEnabled\":\"false\"}," +
            "\"outputFormat\":\"" + _options.OutputFormat + "\"}}}}";

        return $"X-Timestamp:{Timestamp()}\r\n" +
               "Content-Type:application/json; charset=utf-8\r\n" +
               "Path:speech.config\r\n\r\n" +
               body + "\r\n";
    }

    private static string BuildSsmlMessage(string text, string voiceName)
    {
        var ssml =
            "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>" +
            $"<voice name='{voiceName}'><prosody pitch='+0Hz' rate='+0%' volume='+0%'>" +
            EscapeXml(text) +
            "</prosody></voice></speak>";

        return $"X-RequestId:{Guid.NewGuid():N}\r\n" +
               "Content-Type:application/ssml+xml\r\n" +
               $"X-Timestamp:{Timestamp()}\r\n" +
               "Path:ssml\r\n\r\n" +
               ssml;
    }

    private static string Timestamp() =>
        DateTime.UtcNow.ToString(
            "ddd MMM dd yyyy HH:mm:ss 'GMT+0000 (Coordinated Universal Time)'",
            CultureInfo.InvariantCulture);

    /// <summary>
    /// Sec-MS-GEC v2 token required by Microsoft Edge Read Aloud websocket handshake.
    /// </summary>
    public static string GenerateSecMsGec(string trustedClientToken, DateTimeOffset? now = null) =>
        EdgeTtsDrm.GenerateSecMsGecV2(trustedClientToken, now);

    /// <summary>Converts a short voice name (en-US-AriaNeural) to the service's long form.</summary>
    public static string ToServiceVoiceName(string voice)
    {
        var match = ShortVoiceRegex().Match(voice?.Trim() ?? string.Empty);
        if (!match.Success)
        {
            throw new ValidationDomainException(
                $"'{voice}' is not a valid Edge-TTS voice name. Use a name such as 'en-US-AriaNeural'.",
                new Dictionary<string, string[]>
                {
                    ["ttsVoice"] = ["Use an Edge neural voice name such as 'en-US-AriaNeural'."]
                });
        }

        return $"Microsoft Server Speech Text to Speech Voice ({match.Groups[1].Value}-{match.Groups[2].Value}, {match.Groups[3].Value})";
    }

    public static bool IsEdgeVoiceName(string? voice) =>
        !string.IsNullOrWhiteSpace(voice) && ShortVoiceRegex().IsMatch(voice.Trim());

    /// <summary>
    /// Detects multi-speaker dialogue lines (e.g. "Alex: Hello" / "Maya: Hi"), strips the speaker
    /// prefixes so names are not read aloud, and assigns alternating female/male voices.
    /// Falls back to a single segment with <paramref name="primaryVoice"/> for monologues.
    /// </summary>
    public static IReadOnlyList<(string Voice, string Text)> ParseDialogueSegments(
        string text,
        string primaryVoice)
    {
        var lines = text.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries);
        var parsedLines = new List<(string? Speaker, string Content)>(lines.Length);
        var distinctSpeakers = new List<string>();

        foreach (var rawLine in lines)
        {
            var line = rawLine.Trim();
            if (line.Length == 0)
            {
                continue;
            }

            var match = SpeakerLineRegex().Match(line);
            if (match.Success)
            {
                var speaker = match.Groups[1].Value.Trim();
                var content = match.Groups[2].Value.Trim();
                if (!IgnoredLabelSet.Contains(speaker) && content.Length > 0)
                {
                    parsedLines.Add((speaker, content));
                    if (!distinctSpeakers.Contains(speaker, StringComparer.OrdinalIgnoreCase))
                    {
                        distinctSpeakers.Add(speaker);
                    }

                    continue;
                }
            }

            parsedLines.Add((null, line));
        }

        if (distinctSpeakers.Count < 2)
        {
            return [(primaryVoice, text)];
        }

        var (femaleVoice, maleVoice) = ResolveDialogueVoicePair(primaryVoice);
        var speakerVoices = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        // First assign any speakers with explicit gender labels (e.g. Man/Woman, Male/Female).
        foreach (var speaker in distinctSpeakers)
        {
            if (IsMaleSpeakerLabel(speaker))
            {
                speakerVoices[speaker] = maleVoice;
            }
            else if (IsFemaleSpeakerLabel(speaker))
            {
                speakerVoices[speaker] = femaleVoice;
            }
        }

        // Assign remaining speakers by balancing against already-assigned voices so 2-speaker
        // dialogues always pair 1 female + 1 male even when only one name is recognized.
        var femaleCount = speakerVoices.Values.Count(v => string.Equals(v, femaleVoice, StringComparison.OrdinalIgnoreCase));
        var maleCount = speakerVoices.Values.Count(v => string.Equals(v, maleVoice, StringComparison.OrdinalIgnoreCase));
        var preferFemaleOnTie = !IsMaleVoiceName(primaryVoice);

        foreach (var speaker in distinctSpeakers)
        {
            if (speakerVoices.ContainsKey(speaker))
            {
                continue;
            }

            var useFemale = femaleCount < maleCount
                || (femaleCount == maleCount && preferFemaleOnTie);
            speakerVoices[speaker] = useFemale ? femaleVoice : maleVoice;
            if (useFemale)
            {
                femaleCount++;
            }
            else
            {
                maleCount++;
            }
        }

        var segments = new List<(string Voice, string Text)>(parsedLines.Count);
        var currentVoice = primaryVoice;
        foreach (var (speaker, content) in parsedLines)
        {
            if (speaker is not null && speakerVoices.TryGetValue(speaker, out var assignedVoice))
            {
                currentVoice = assignedVoice;
            }

            if (segments.Count > 0 &&
                string.Equals(segments[^1].Voice, currentVoice, StringComparison.OrdinalIgnoreCase))
            {
                segments[^1] = (currentVoice, $"{segments[^1].Text} {content}");
            }
            else
            {
                segments.Add((currentVoice, content));
            }
        }

        return segments;
    }

    private static (string FemaleVoice, string MaleVoice) ResolveDialogueVoicePair(string primaryVoice)
    {
        if (primaryVoice.StartsWith("en-GB-", StringComparison.OrdinalIgnoreCase))
        {
            return ("en-GB-SoniaNeural", "en-GB-RyanNeural");
        }

        if (primaryVoice.StartsWith("en-AU-", StringComparison.OrdinalIgnoreCase))
        {
            return ("en-AU-NatashaNeural", "en-AU-WilliamNeural");
        }

        if (primaryVoice.StartsWith("en-US-", StringComparison.OrdinalIgnoreCase))
        {
            return IsMaleVoiceName(primaryVoice)
                ? ("en-US-AriaNeural", primaryVoice)
                : (primaryVoice, "en-US-GuyNeural");
        }

        return IsMaleVoiceName(primaryVoice)
            ? ("en-US-AriaNeural", primaryVoice)
            : (primaryVoice, "en-US-GuyNeural");
    }

    private static bool IsMaleVoiceName(string voice) =>
        voice.Contains("GuyNeural", StringComparison.OrdinalIgnoreCase) ||
        voice.Contains("RyanNeural", StringComparison.OrdinalIgnoreCase) ||
        voice.Contains("WilliamNeural", StringComparison.OrdinalIgnoreCase) ||
        voice.Contains("AndrewNeural", StringComparison.OrdinalIgnoreCase) ||
        voice.Contains("BrianNeural", StringComparison.OrdinalIgnoreCase) ||
        voice.Contains("ChristopherNeural", StringComparison.OrdinalIgnoreCase) ||
        voice.Contains("EricNeural", StringComparison.OrdinalIgnoreCase) ||
        voice.Contains("RogerNeural", StringComparison.OrdinalIgnoreCase) ||
        voice.Contains("SteffanNeural", StringComparison.OrdinalIgnoreCase);

    private static bool IsMaleSpeakerLabel(string speaker)
    {
        if (speaker.StartsWith("Mr.", StringComparison.OrdinalIgnoreCase) ||
            speaker.StartsWith("Mr ", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        if (MaleSpeakerSet.Contains(speaker))
        {
            return true;
        }

        var firstToken = ExtractFirstToken(speaker);
        return firstToken.Length > 0 && MaleSpeakerSet.Contains(firstToken);
    }

    private static bool IsFemaleSpeakerLabel(string speaker)
    {
        if (speaker.StartsWith("Ms.", StringComparison.OrdinalIgnoreCase) ||
            speaker.StartsWith("Ms ", StringComparison.OrdinalIgnoreCase) ||
            speaker.StartsWith("Mrs.", StringComparison.OrdinalIgnoreCase) ||
            speaker.StartsWith("Mrs ", StringComparison.OrdinalIgnoreCase) ||
            speaker.StartsWith("Miss ", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        if (FemaleSpeakerSet.Contains(speaker))
        {
            return true;
        }

        var firstToken = ExtractFirstToken(speaker);
        return firstToken.Length > 0 && FemaleSpeakerSet.Contains(firstToken);
    }

    private static string ExtractFirstToken(string speaker)
    {
        var spaceIdx = speaker.IndexOf(' ');
        return spaceIdx > 0 ? speaker[..spaceIdx].Trim('.') : speaker.Trim('.');
    }

    private static readonly HashSet<string> IgnoredLabelSet = new(StringComparer.OrdinalIgnoreCase)
    {
        "http", "https", "note", "time", "date", "title", "topic", "context", "setting", "transcript", "part", "section"
    };

    private static readonly HashSet<string> MaleSpeakerSet = new(StringComparer.OrdinalIgnoreCase)
    {
        "man", "male", "boy", "father", "dad", "brother", "husband", "son", "uncle", "grandfather", "sir",
        "ben", "benjamin", "john", "james", "david", "michael", "mike", "daniel", "dan", "tom", "thomas",
        "mark", "luke", "lucas", "liam", "noah", "oliver", "jack", "henry", "leo", "max", "ryan", "kevin",
        "brian", "chris", "christopher", "paul", "peter", "robert", "bob", "adam", "ethan", "nathan",
        "owen", "jake", "jacob", "nick", "nicholas", "matt", "matthew", "andrew", "andy", "william", "will",
        "josh", "joshua", "eric", "george", "charles", "charlie", "edward", "jason", "justin", "steven",
        "steve", "richard", "joseph", "joe", "carlos", "diego", "marco", "mateo", "ken", "taro", "hiro",
        "minh", "nam", "huy", "duc", "hung", "tuan", "long", "khoa", "dat", "hoang"
    };

    private static readonly HashSet<string> FemaleSpeakerSet = new(StringComparer.OrdinalIgnoreCase)
    {
        "woman", "female", "girl", "mother", "mom", "mum", "sister", "wife", "daughter", "aunt", "grandmother", "ma'am",
        "emma", "emily", "sarah", "sara", "anna", "anne", "maria", "mary", "lisa", "laura", "sophia", "sophie",
        "olivia", "mia", "chloe", "hannah", "grace", "rachel", "claire", "julia", "julie", "lucy", "kate",
        "katie", "katherine", "amy", "maya", "nina", "elena", "sofia", "lily", "zoe", "eva", "alice",
        "jessica", "jennifer", "jenny", "rebecca", "megan", "ashley", "amanda", "natalie", "victoria",
        "helen", "clara", "ella", "isabella", "charlotte", "amelia", "harper", "evelyn", "abigail", "susan",
        "linda", "karen", "nancy", "betty", "sandra", "diana", "chloe", "yuki", "hana", "mei",
        "linh", "lan", "mai", "hoa", "trang", "ngoc", "thao", "huong", "nhi", "vy"
    };

    public static IReadOnlyList<string> SplitText(string text, int maxChars)
    {
        var chunks = new List<string>();
        var current = new StringBuilder();

        foreach (var sentence in SentenceRegex().Matches(text).Select(m => m.Value))
        {
            foreach (var piece in HardSplit(sentence, maxChars))
            {
                if (current.Length > 0 && current.Length + piece.Length > maxChars)
                {
                    chunks.Add(current.ToString().Trim());
                    current.Clear();
                }

                current.Append(piece);
            }
        }

        if (current.Length > 0)
        {
            chunks.Add(current.ToString().Trim());
        }

        return chunks.Where(c => c.Length > 0).ToList();
    }

    private static IEnumerable<string> HardSplit(string value, int maxChars)
    {
        var remaining = value;
        while (remaining.Length > maxChars)
        {
            var cut = remaining.LastIndexOf(' ', maxChars - 1, maxChars);
            if (cut <= 0)
            {
                cut = maxChars;
            }

            yield return remaining[..cut];
            remaining = remaining[cut..];
        }

        yield return remaining;
    }

    private static string SanitizeText(string text)
    {
        var sb = new StringBuilder(text.Length);
        foreach (var ch in text)
        {
            sb.Append(ch < 0x20 && ch is not ('\t' or '\n' or '\r') ? ' ' : ch);
        }

        return sb.ToString();
    }

    private static string EscapeXml(string value) =>
        value
            .Replace("&", "&amp;", StringComparison.Ordinal)
            .Replace("<", "&lt;", StringComparison.Ordinal)
            .Replace(">", "&gt;", StringComparison.Ordinal)
            .Replace("\"", "&quot;", StringComparison.Ordinal)
            .Replace("'", "&apos;", StringComparison.Ordinal);

    [GeneratedRegex(@"^([A-Za-z]{2,3})-([A-Za-z]{2,4})-([A-Za-z0-9]+Neural)$")]
    private static partial Regex ShortVoiceRegex();

    [GeneratedRegex(@"^\s*(?:\*{1,2})?([A-Za-z][A-Za-z0-9 .'-]{0,24})(?:\*{1,2})?\s*:\s*(.+)$")]
    private static partial Regex SpeakerLineRegex();

    [GeneratedRegex(@"[^.!?\n]*[.!?\n]+|[^.!?\n]+$", RegexOptions.Singleline)]
    private static partial Regex SentenceRegex();
}
