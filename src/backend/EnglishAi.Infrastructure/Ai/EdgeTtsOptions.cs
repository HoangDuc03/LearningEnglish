namespace EnglishAi.Infrastructure.Ai;

/// <summary>
/// Settings for the built-in Edge-TTS client (Microsoft Edge online read-aloud service).
/// Bound from the <c>EdgeTts</c> configuration section; <c>EDGE_TTS_ENABLED</c> overrides <see cref="Enabled"/>.
/// </summary>
public sealed class EdgeTtsOptions
{
    public const string SectionName = "EdgeTts";

    /// <summary>When false, Edge-TTS is skipped and the configured AI provider TTS endpoint is used.</summary>
    public bool Enabled { get; set; } = true;

    public string WebSocketUrl { get; set; } =
        "wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1";

    public string TrustedClientToken { get; set; } = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";

    public string ChromiumFullVersion { get; set; } = "143.0.3650.75";

    public string OutputFormat { get; set; } = "audio-24khz-48kbitrate-mono-mp3";

    public int TimeoutSeconds { get; set; } = 30;

    /// <summary>Maximum characters sent per websocket request; longer text is split on sentence boundaries.</summary>
    public int MaxCharsPerRequest { get; set; } = 3000;
}
