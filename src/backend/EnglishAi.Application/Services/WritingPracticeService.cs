using System.Text.Json;
using EnglishAi.Application.Abstractions.Ai;
using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Application.DTOs;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using EnglishAi.Domain.Exceptions;

namespace EnglishAi.Application.Services;

public sealed class WritingPracticeService
{
    private readonly AiConfigService _aiConfigService;
    private readonly IAiGateway _aiGateway;
    private readonly ICurriculumTopicRepository _topics;
    private readonly IWritingSubmissionRepository _submissions;

    public WritingPracticeService(
        AiConfigService aiConfigService,
        IAiGateway aiGateway,
        ICurriculumTopicRepository topics,
        IWritingSubmissionRepository submissions)
    {
        _aiConfigService = aiConfigService;
        _aiGateway = aiGateway;
        _topics = topics;
        _submissions = submissions;
    }

    public async Task<WritingPromptResponse> GeneratePromptAsync(
        Guid userId,
        WritingPromptRequest request,
        CancellationToken ct)
    {
        var cefr = request.CefrLevel!.Value;
        var topics = await PracticeHelpers.ResolveAndValidateTopicsAsync(_topics, request.TopicIds, ct);
        var settings = await _aiConfigService.ResolveActiveSettingsAsync(userId, ct);

        var topicSummary = PracticeHelpers.BuildTopicSummary(topics);
        var requestedTaskType = string.IsNullOrWhiteSpace(request.TaskType) ? null : request.TaskType.Trim();

        var systemPrompt = "You are a Cambridge-certified English writing task designer. Return strict JSON only.";
        var taskTypeLine = requestedTaskType is not null ? $"taskType={requestedTaskType}\n" : string.Empty;
        var userPrompt =
            $"marker=writing_prompt\n" +
            $"CEFR level: {cefr}\n" +
            taskTypeLine +
            $"topic={topicSummary}\n" +
            "Generate a CEFR-calibrated writing prompt with checklist hints. " +
            "Return JSON: {\"taskType\":\"GuidedEmail|Story|Email|Article|Essay|Report\",\"promptText\":\"string\",\"minWords\":25,\"maxWords\":60,\"checklistHints\":[\"string\"]}.";

        var aiPrompt = await _aiGateway.CompleteJsonAsync<WritingPromptAiResponse>(settings, systemPrompt, userPrompt, ct);

        var (defaultTaskType, defaultMinWords, defaultMaxWords) = GetCefrTargets(cefr, requestedTaskType);
        var taskType = !string.IsNullOrWhiteSpace(requestedTaskType)
            ? requestedTaskType
            : !string.IsNullOrWhiteSpace(aiPrompt.TaskType)
                ? aiPrompt.TaskType.Trim()
                : defaultTaskType;
        if (taskType.Length > 32)
        {
            taskType = taskType[..32];
        }

        var minWords = aiPrompt.MinWords is > 0 ? aiPrompt.MinWords.Value : defaultMinWords;
        var maxWords = aiPrompt.MaxWords is > 0 && aiPrompt.MaxWords.Value >= minWords
            ? aiPrompt.MaxWords.Value
            : Math.Max(defaultMaxWords, minWords + 20);

        var promptText = string.IsNullOrWhiteSpace(aiPrompt.PromptText)
            ? $"Write a {cefr} {taskType} about {topicSummary}."
            : aiPrompt.PromptText.Trim();

        var checklistHints = aiPrompt.ChecklistHints?
            .Where(h => !string.IsNullOrWhiteSpace(h))
            .Select(h => h.Trim())
            .ToArray()
            ?? new[]
            {
                "Address every part of the prompt clearly.",
                $"Target between {minWords} and {maxWords} words."
            };
        if (checklistHints.Length == 0)
        {
            checklistHints = new[]
            {
                "Address every part of the prompt clearly.",
                $"Target between {minWords} and {maxWords} words."
            };
        }

        var submission = new WritingSubmission
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            TopicId = topics.FirstOrDefault()?.Id,
            CefrLevel = cefr,
            TaskType = taskType,
            PromptText = promptText,
            MinWords = minWords,
            MaxWords = maxWords,
            MaxScore = 20m,
            CreatedAtUtc = DateTimeOffset.UtcNow
        };

        await _submissions.AddAsync(submission, ct);
        await _submissions.SaveChangesAsync(ct);

        return new WritingPromptResponse(
            SessionId: submission.Id,
            PromptText: submission.PromptText,
            TaskType: submission.TaskType,
            MinWords: submission.MinWords,
            MaxWords: submission.MaxWords,
            ChecklistHints: checklistHints);
    }

    public async Task<WritingSubmitResponse> SubmitAsync(
        Guid userId,
        Guid sessionId,
        WritingSubmitRequest request,
        CancellationToken ct)
    {
        var submission = await _submissions.GetByIdAsync(sessionId, ct);
        if (submission is null)
        {
            throw new NotFoundException($"Writing session '{sessionId}' was not found.");
        }

        if (submission.UserId != userId)
        {
            throw new ForbiddenException("You do not have permission to submit this writing session.");
        }

        if (submission.SubmittedAtUtc.HasValue)
        {
            throw new ValidationDomainException("This writing session has already been submitted.");
        }

        var essayText = request.EssayText!.Trim();
        var wordCount = CountWords(essayText);
        if (wordCount > 5000)
        {
            throw new ValidationDomainException(
                "Essay text exceeds the maximum allowed length of 5000 words.",
                new Dictionary<string, string[]>
                {
                    ["essayText"] = [$"Essay has {wordCount} words; maximum allowed is 5000 words."]
                });
        }

        var settings = await _aiConfigService.ResolveActiveSettingsAsync(userId, ct);
        var systemPrompt = "You are a Cambridge-certified English writing examiner. Return strict JSON only.";
        var userPrompt =
            $"marker=writing_eval\n" +
            $"CEFR level: {submission.CefrLevel}\n" +
            $"taskType={submission.TaskType}\n" +
            $"minWords={submission.MinWords}\n" +
            $"maxWords={submission.MaxWords}\n" +
            $"wordCount={wordCount}\n" +
            $"Prompt: {submission.PromptText}\n" +
            $"Essay:\n{essayText}\n" +
            "Evaluate the essay across 4 subscales (0 to 5 each, total out of 20). Return JSON: " +
            "{\"scores\":{\"content\":4,\"communicativeAchievement\":4,\"organisation\":4,\"language\":4,\"total\":16},\"overallFeedback\":\"string\",\"corrections\":[{\"original\":\"string\",\"suggestion\":\"string\",\"reason\":\"string\"}],\"improvementTips\":[\"string\"]}.";

        var aiEval = await _aiGateway.CompleteJsonAsync<WritingEvalAiResponse>(settings, systemPrompt, userPrompt, ct);

        var scores = NormalizeScores(aiEval.Scores);
        var overallFeedback = string.IsNullOrWhiteSpace(aiEval.OverallFeedback)
            ? $"Your {submission.CefrLevel} writing submission has been evaluated."
            : aiEval.OverallFeedback.Trim();

        var corrections = (aiEval.Corrections ?? new List<WritingCorrectionAi>())
            .Where(c => !string.IsNullOrWhiteSpace(c.Original) && !string.IsNullOrWhiteSpace(c.Suggestion))
            .Select(c => new WritingCorrectionDto(
                Original: c.Original!.Trim(),
                Suggestion: c.Suggestion!.Trim(),
                Reason: c.Reason?.Trim() ?? "Improved grammar or naturalness."))
            .ToList();

        var tips = (aiEval.ImprovementTips ?? new List<string>())
            .Where(t => !string.IsNullOrWhiteSpace(t))
            .Select(t => t.Trim())
            .ToList();

        if (wordCount < submission.MinWords)
        {
            var warning =
                $"Length note: Your response has {wordCount} words, which is below the recommended minimum of {submission.MinWords} words.";
            overallFeedback = $"{warning} {overallFeedback}";
            tips.Insert(0, $"Expand your response to at least {submission.MinWords} words to develop all points fully.");
        }
        else if (tips.Count == 0)
        {
            tips.Add("Review punctuation and connector variety to polish your response further.");
        }

        var totalScore = (decimal)scores["total"];
        submission.EssayText = essayText;
        submission.WordCount = wordCount;
        submission.Score = totalScore;
        submission.MaxScore = 20m;
        submission.SubmittedAtUtc = DateTimeOffset.UtcNow;
        submission.RubricFeedbackJson = JsonSerializer.Serialize(
            new { scores, overallFeedback, corrections, improvementTips = tips },
            PracticeHelpers.JsonOptions);

        await _submissions.SaveChangesAsync(ct);

        return new WritingSubmitResponse(
            WordCount: wordCount,
            Scores: scores,
            OverallFeedback: overallFeedback,
            Corrections: corrections,
            ImprovementTips: tips);
    }

    public static int CountWords(string text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return 0;
        }

        return text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Length;
    }

    public static (string TaskType, int MinWords, int MaxWords) GetCefrTargets(CefrLevel cefr, string? requestedTaskType)
    {
        var isStory = string.Equals(requestedTaskType, "Story", StringComparison.OrdinalIgnoreCase);
        return cefr switch
        {
            CefrLevel.A1 => ("GuidedEmail", 15, 40),
            CefrLevel.A2 => (isStory ? "Story" : "Email", isStory ? 35 : 25, isStory ? 80 : 60),
            CefrLevel.B1 => ("Article", 80, 140),
            CefrLevel.B2 => ("Essay", 140, 240),
            CefrLevel.C1 => ("Essay", 220, 320),
            _ => ("Email", 25, 60)
        };
    }

    private static IReadOnlyDictionary<string, double> NormalizeScores(Dictionary<string, double>? raw)
    {
        double Get(string key, double fallback) =>
            raw is not null && raw.TryGetValue(key, out var val)
                ? Math.Clamp(val, 0.0, 5.0)
                : fallback;

        var content = Get("content", 4.0);
        var comm = Get("communicativeAchievement", 4.0);
        var org = Get("organisation", 4.0);
        var lang = Get("language", 4.0);
        var total = Math.Clamp(content + comm + org + lang, 0.0, 20.0);

        return new Dictionary<string, double>
        {
            ["content"] = content,
            ["communicativeAchievement"] = comm,
            ["organisation"] = org,
            ["language"] = lang,
            ["total"] = total
        };
    }

    private sealed class WritingPromptAiResponse
    {
        public string? TaskType { get; set; }
        public string? PromptText { get; set; }
        public int? MinWords { get; set; }
        public int? MaxWords { get; set; }
        public List<string>? ChecklistHints { get; set; }
    }

    private sealed class WritingEvalAiResponse
    {
        public Dictionary<string, double>? Scores { get; set; }
        public string? OverallFeedback { get; set; }
        public List<WritingCorrectionAi>? Corrections { get; set; }
        public List<string>? ImprovementTips { get; set; }
    }

    private sealed class WritingCorrectionAi
    {
        public string? Original { get; set; }
        public string? Suggestion { get; set; }
        public string? Reason { get; set; }
    }
}
