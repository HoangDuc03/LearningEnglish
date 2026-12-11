using System.Text;
using EnglishAi.Application.Abstractions.Ai;

namespace EnglishAi.Application.Services;

internal static class PronunciationPromptFormatter
{
    public static string FormatSection(PronunciationAssessmentMetrics? metrics)
    {
        if (metrics is null)
        {
            return string.Empty;
        }

        var sb = new StringBuilder();
        sb.AppendLine("[PRONUNCIATION_ASSESSMENT_METRICS]");
        sb.AppendLine($"Source: {metrics.Source}");
        if (metrics.PronunciationScore.HasValue)
            sb.AppendLine($"Overall pronunciation score (0-100): {metrics.PronunciationScore.Value:0.#}");
        if (metrics.AccuracyScore.HasValue)
            sb.AppendLine($"Articulation/accuracy clarity (0-100): {metrics.AccuracyScore.Value:0.#}");
        if (metrics.FluencyScore.HasValue)
            sb.AppendLine($"Fluency score (0-100): {metrics.FluencyScore.Value:0.#}");
        if (metrics.CompletenessScore.HasValue)
            sb.AppendLine($"Completeness score (0-100): {metrics.CompletenessScore.Value:0.#}");
        if (metrics.ProsodyScore.HasValue)
            sb.AppendLine($"Prosody/intonation score (0-100): {metrics.ProsodyScore.Value:0.#}");
        if (metrics.SpeechRateWpm.HasValue)
            sb.AppendLine($"Speech rate: {metrics.SpeechRateWpm.Value:0.#} WPM");
        if (metrics.LongPauseCount.HasValue)
            sb.AppendLine($"Long pauses (>=0.8s): {metrics.LongPauseCount.Value} (max pause: {metrics.MaxPauseSeconds ?? 0:0.##}s)");
        if (metrics.AvgLogProb.HasValue)
            sb.AppendLine($"Whisper avg_logprob: {metrics.AvgLogProb.Value:0.###}");

        if (metrics.WordIssues.Count > 0)
        {
            var words = string.Join(", ", metrics.WordIssues.Select(w => $"{w.Word} ({w.AccuracyScore:0.#}%, {w.ErrorType})"));
            sb.AppendLine($"Words needing pronunciation practice: {words}");
        }

        if (metrics.LowClaritySegments.Count > 0)
        {
            sb.AppendLine($"Lower-clarity segments: {string.Join(" | ", metrics.LowClaritySegments)}");
        }

        sb.AppendLine("Instruction: Use these real acoustic/pronunciation measurements to score 'pronunciation' (0-5) and give concrete pronunciation & fluency feedback. Do NOT say pronunciation cannot be assessed from a transcript.");
        return sb.ToString();
    }

    public static PronunciationAssessmentMetrics? Aggregate(IReadOnlyList<PronunciationAssessmentMetrics> list)
    {
        if (list.Count == 0)
        {
            return null;
        }

        if (list.Count == 1)
        {
            return list[0];
        }

        static double? Avg(IEnumerable<double?> values)
        {
            var valid = values.Where(v => v.HasValue).Select(v => v!.Value).ToList();
            return valid.Count > 0 ? Math.Round(valid.Average(), 1) : null;
        }

        var source = list.Any(m => string.Equals(m.Source, "AzureSpeech", StringComparison.OrdinalIgnoreCase))
            ? "AzureSpeech"
            : list[0].Source;

        var totalPauses = list.Where(m => m.LongPauseCount.HasValue).Sum(m => m.LongPauseCount!.Value);
        var hasPauses = list.Any(m => m.LongPauseCount.HasValue);
        var maxPause = list.Where(m => m.MaxPauseSeconds.HasValue).Select(m => m.MaxPauseSeconds!.Value).DefaultIfEmpty().Max();

        return new PronunciationAssessmentMetrics(
            Source: source,
            AccuracyScore: Avg(list.Select(m => m.AccuracyScore)),
            FluencyScore: Avg(list.Select(m => m.FluencyScore)),
            CompletenessScore: Avg(list.Select(m => m.CompletenessScore)),
            ProsodyScore: Avg(list.Select(m => m.ProsodyScore)),
            PronunciationScore: Avg(list.Select(m => m.PronunciationScore)),
            SpeechRateWpm: Avg(list.Select(m => m.SpeechRateWpm)),
            LongPauseCount: hasPauses ? totalPauses : null,
            MaxPauseSeconds: hasPauses ? Math.Round(maxPause, 2) : null,
            AvgLogProb: Avg(list.Select(m => m.AvgLogProb)),
            WordIssues: list.SelectMany(m => m.WordIssues).Take(12).ToList(),
            LowClaritySegments: list.SelectMany(m => m.LowClaritySegments).Distinct().Take(6).ToList());
    }
}
