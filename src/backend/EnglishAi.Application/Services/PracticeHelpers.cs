using System.Text.Json;
using System.Text.Json.Serialization;
using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using EnglishAi.Domain.Exceptions;

namespace EnglishAi.Application.Services;

internal static class PracticeHelpers
{
    public static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true,
        Converters = { new JsonStringEnumConverter() }
    };

    public static async Task<IReadOnlyList<CurriculumTopic>> ResolveAndValidateTopicsAsync(
        ICurriculumTopicRepository topicsRepo,
        IReadOnlyList<Guid>? topicIds,
        CancellationToken ct)
    {
        if (topicIds is null || topicIds.Count == 0)
        {
            return Array.Empty<CurriculumTopic>();
        }

        var distinctIds = topicIds.Distinct().ToArray();
        var found = await topicsRepo.GetByIdsAsync(distinctIds, ct);
        if (found.Count != distinctIds.Length)
        {
            var foundSet = found.Select(t => t.Id).ToHashSet();
            var missing = distinctIds.Where(id => !foundSet.Contains(id)).ToArray();
            throw new ValidationDomainException(
                $"One or more curriculum topicIds were not found: {string.Join(", ", missing)}.",
                new Dictionary<string, string[]>
                {
                    ["topicIds"] = [$"Unknown topic ID(s): {string.Join(", ", missing)}."]
                });
        }

        return found;
    }

    public static async Task<CurriculumTopic?> ResolveOptionalTopicAsync(
        ICurriculumTopicRepository topicsRepo,
        Guid? topicId,
        CancellationToken ct)
    {
        if (!topicId.HasValue)
        {
            return null;
        }

        var topic = await topicsRepo.GetByIdAsync(topicId.Value, ct);
        if (topic is null)
        {
            throw new ValidationDomainException(
                $"Curriculum topic '{topicId.Value}' was not found.",
                new Dictionary<string, string[]>
                {
                    ["topicId"] = [$"Unknown topic ID '{topicId.Value}'."]
                });
        }

        return topic;
    }

    public static string BuildTopicSummary(IReadOnlyList<CurriculumTopic> topics)
    {
        if (topics.Count == 0)
        {
            return "everyday English communication";
        }

        return string.Join("; ", topics.Select(t => t.Title));
    }

    public static (string Extension, string MimeType) DetectSynthesizedAudioFormat(byte[] audioBytes)
    {
        if (audioBytes.Length >= 12 &&
            audioBytes[0] == 0x52 && audioBytes[1] == 0x49 && audioBytes[2] == 0x46 && audioBytes[3] == 0x46 &&
            audioBytes[8] == 0x57 && audioBytes[9] == 0x41 && audioBytes[10] == 0x56 && audioBytes[11] == 0x45)
        {
            return (".wav", "audio/wav");
        }

        if ((audioBytes.Length >= 3 && audioBytes[0] == 0x49 && audioBytes[1] == 0x44 && audioBytes[2] == 0x33) ||
            (audioBytes.Length >= 2 && audioBytes[0] == 0xFF && (audioBytes[1] & 0xE0) == 0xE0))
        {
            return (".mp3", "audio/mpeg");
        }

        if (audioBytes.Length >= 4 &&
            audioBytes[0] == 0x4F && audioBytes[1] == 0x67 && audioBytes[2] == 0x67 && audioBytes[3] == 0x53)
        {
            return (".ogg", "audio/ogg");
        }

        return (".wav", "audio/wav");
    }

    public static bool IsAnswerMatch(string? userAnswer, string? correctAnswer, IReadOnlyList<string>? acceptedAnswers)
    {
        if (string.IsNullOrWhiteSpace(userAnswer))
        {
            return false;
        }

        var normalizedUser = userAnswer.Trim();
        if (!string.IsNullOrWhiteSpace(correctAnswer) &&
            string.Equals(normalizedUser, correctAnswer.Trim(), StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        if (acceptedAnswers is not null)
        {
            foreach (var accepted in acceptedAnswers)
            {
                if (!string.IsNullOrWhiteSpace(accepted) &&
                    string.Equals(normalizedUser, accepted.Trim(), StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }
        }

        return false;
    }

    public static string NormalizeQuestionType(string? rawType, string fallback)
    {
        if (string.IsNullOrWhiteSpace(rawType))
        {
            return fallback;
        }

        return rawType.Trim() switch
        {
            var s when s.Equals("Mcq", StringComparison.OrdinalIgnoreCase) => "Mcq",
            var s when s.Equals("Matching", StringComparison.OrdinalIgnoreCase) => "Matching",
            var s when s.Equals("OpenCloze", StringComparison.OrdinalIgnoreCase) => "OpenCloze",
            var s when s.Equals("GapFill", StringComparison.OrdinalIgnoreCase) => "GapFill",
            var s when s.Equals("WritingPrompt", StringComparison.OrdinalIgnoreCase) => "WritingPrompt",
            var s when s.Equals("SpeakingPrompt", StringComparison.OrdinalIgnoreCase) => "SpeakingPrompt",
            _ => fallback
        };
    }

    public static IReadOnlyList<string> ParseStringList(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return Array.Empty<string>();
        }

        try
        {
            return JsonSerializer.Deserialize<string[]>(json, JsonOptions) ?? Array.Empty<string>();
        }
        catch
        {
            return Array.Empty<string>();
        }
    }

    /// <summary>
    /// Returns CEFR-calibrated question design instructions to prevent overly literal/obvious
    /// answers at B1, B2, and C1 in both Practice and Exam Reading/Listening generation.
    /// </summary>
    public static string BuildComprehensionRigorGuidance(CefrLevel cefr, string skill)
    {
        var isListening = string.Equals(skill, "Listening", StringComparison.OrdinalIgnoreCase);
        var sourceWord = isListening ? "transcript" : "passage";

        return cefr switch
        {
            CefrLevel.A1 or CefrLevel.A2 =>
                $"Difficulty guidance ({cefr}): Keep questions clear and accessible, but still use simple synonyms where natural and provide plausible distractors.\n",

            CefrLevel.B1 =>
                $"Difficulty guidance (B1 — Intermediate, Cambridge PET / IELTS B1 rigor):\n" +
                $"- DO NOT copy exact phrases or sentences verbatim from the {sourceWord} into the question or correct answer. Always paraphrase key ideas using synonyms and reworded structures.\n" +
                $"- Include questions testing gist, speaker/writer purpose, attitude, cause-and-effect, and implied meaning rather than obvious surface lookup.\n" +
                $"- Craft plausible distractors that reuse keywords from the {sourceWord} in a contradicted or misleading way (e.g., an option considered and then rejected, or a detail true of a different person/time).\n" +
                (isListening
                    ? "- In dialogues, include natural self-corrections, qualifications, or contrasting viewpoints between speakers so learners cannot just pick the first keyword they hear.\n"
                    : "- Require connecting ideas across at least two sentences for several questions.\n") +
                "- Keep all MCQ options balanced in length and grammatical form so the correct answer is not visually obvious; vary the position of the correct option.\n",

            _ => // B2 and C1
                $"Difficulty guidance ({cefr} — Upper-Intermediate/Advanced, Cambridge FCE/CAE & IELTS 6.5-8.5 rigor):\n" +
                $"- STRICTLY FORBID direct word-for-word keyword matching between the {sourceWord} and the correct answer. Every correct option must rely on high-level paraphrasing, inference, or synthesis across multiple sentences/turns.\n" +
                $"- Test nuanced speaker/writer attitude, tone, underlying purpose, implicit cause-and-effect, concessions, and subtle distinctions.\n" +
                $"- Build highly plausible distractors based on partial truths, reversed causality, overgeneralizations, or counterarguments/rejected alternatives explicitly mentioned in the {sourceWord}.\n" +
                (isListening
                    ? "- Include natural hesitations, indirect agreement/disagreement, and mid-turn revisions so careful listening to full meaning is required.\n"
                    : "- Write rich, cohesive paragraphs with discourse markers (however, nonetheless, whereas, consequently) where surface scanning alone leads to traps.\n") +
                "- Keep all 4 MCQ options parallel in length, specificity, and register, and explain in 'explanation' both the paraphrased evidence and why key distractors are traps.\n"
        };
    }
}

internal sealed class PracticeQuestionSnapshot
{
    public string QuestionType { get; set; } = "Mcq";
    public string Prompt { get; set; } = string.Empty;
    public string? Passage { get; set; }
    public string? Transcript { get; set; }
    public string? SubMode { get; set; }
    public Guid? AudioAssetId { get; set; }
    public IReadOnlyList<string> Options { get; set; } = Array.Empty<string>();
    public IReadOnlyList<string> AcceptedAnswers { get; set; } = Array.Empty<string>();
    public string? CorrectAnswer { get; set; }
    public string? Explanation { get; set; }
}
