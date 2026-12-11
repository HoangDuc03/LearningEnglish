using System.Text.Json;
using EnglishAi.Application.Abstractions.Ai;
using EnglishAi.Application.Abstractions.Media;
using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Application.DTOs;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using EnglishAi.Domain.Exceptions;

namespace EnglishAi.Application.Services;

public sealed class ListeningPracticeService
{
    private readonly AiConfigService _aiConfigService;
    private readonly IAiGateway _aiGateway;
    private readonly ICurriculumTopicRepository _topics;
    private readonly IQuestionBankRepository _questionBank;
    private readonly IMediaStorage _mediaStorage;
    private readonly IMediaAssetRepository _mediaAssets;
    private readonly IPracticeSessionRepository _practiceSessions;

    public ListeningPracticeService(
        AiConfigService aiConfigService,
        IAiGateway aiGateway,
        ICurriculumTopicRepository topics,
        IQuestionBankRepository questionBank,
        IMediaStorage mediaStorage,
        IMediaAssetRepository mediaAssets,
        IPracticeSessionRepository practiceSessions)
    {
        _aiConfigService = aiConfigService;
        _aiGateway = aiGateway;
        _topics = topics;
        _questionBank = questionBank;
        _mediaStorage = mediaStorage;
        _mediaAssets = mediaAssets;
        _practiceSessions = practiceSessions;
    }

    public async Task<ListeningGenerateResponse> GenerateAsync(
        Guid userId,
        ListeningGenerateRequest request,
        CancellationToken ct)
    {
        var cefr = request.CefrLevel!.Value;
        var questionCount = request.QuestionCount!.Value;
        var generateAudio = request.GenerateAudio!.Value;

        var topics = await PracticeHelpers.ResolveAndValidateTopicsAsync(_topics, request.TopicIds, ct);
        var settings = await _aiConfigService.ResolveActiveSettingsAsync(userId, ct);

        var topicSummary = PracticeHelpers.BuildTopicSummary(topics);
        var systemPrompt =
            "You are a CEFR-calibrated English listening assessment author. Return strict JSON only.";
        var userPrompt =
            $"marker=listening\n" +
            $"CEFR level: {cefr}\n" +
            $"questionCount={questionCount}\n" +
            $"topic={topicSummary}\n" +
            "Generate a natural English listening transcript calibrated to the requested CEFR level and topic, " +
            $"plus exactly {questionCount} Cambridge-style listening questions (Mcq, GapFill, or Matching).\n" +
            PracticeHelpers.BuildComprehensionRigorGuidance(cefr, "Listening") +
            "Return JSON matching: " +
            "{\"title\":\"string\",\"transcript\":\"string\",\"questions\":[{\"type\":\"Mcq|GapFill\",\"prompt\":\"string\",\"options\":[\"string\"],\"correctAnswer\":\"string\",\"explanation\":\"string\"}]}.";

        var aiResult = await _aiGateway.CompleteJsonAsync<ListeningAiResponse>(settings, systemPrompt, userPrompt, ct);
        var title = string.IsNullOrWhiteSpace(aiResult.Title)
            ? $"{cefr} Listening Practice: {topicSummary}"
            : aiResult.Title.Trim();
        var transcript = string.IsNullOrWhiteSpace(aiResult.Transcript)
            ? $"Speaker A: Welcome to today's {cefr} listening activity about {topicSummary}."
            : aiResult.Transcript.Trim();

        var normalizedQuestions = await NormalizeAndPadQuestionsAsync(
            aiResult.Questions,
            cefr,
            request.TopicIds!,
            questionCount,
            ct);

        Guid? audioAssetId = null;
        string? audioUrl = null;
        if (generateAudio)
        {
            var audioBytes = await _aiGateway.SynthesizeSpeechAsync(settings, transcript, "alloy", ct);
            if (audioBytes.Length == 0)
            {
                throw new UpstreamAiException("TTS provider returned an empty audio payload.");
            }

            var (ext, mimeType) = PracticeHelpers.DetectSynthesizedAudioFormat(audioBytes);
            var assetId = Guid.NewGuid();
            var storagePath = await _mediaStorage.SaveAsync(userId, assetId, ext, audioBytes, ct);
            var mediaAsset = new MediaAsset
            {
                Id = assetId,
                OwnerUserId = userId,
                Kind = MediaAssetKind.TtsListening,
                StoragePath = storagePath,
                OriginalName = $"listening-{assetId:N}{ext}",
                MimeType = mimeType,
                SizeBytes = audioBytes.Length,
                CreatedAtUtc = DateTimeOffset.UtcNow
            };
            await _mediaAssets.AddAsync(mediaAsset, ct);
            await _mediaAssets.SaveChangesAsync(ct);

            audioAssetId = assetId;
            audioUrl = $"/api/media/audio/{assetId}";
        }

        var now = DateTimeOffset.UtcNow;
        var examId = Guid.NewGuid();
        var exam = new Exam
        {
            Id = examId,
            UserId = userId,
            Title = title.Length > 250 ? title[..250] : title,
            Mode = ExamMode.Practice,
            CefrLevel = cefr,
            TopicIdsJson = JsonSerializer.Serialize(request.TopicIds ?? Array.Empty<Guid>(), PracticeHelpers.JsonOptions),
            SkillsJson = JsonSerializer.Serialize(new[] { "Listening" }, PracticeHelpers.JsonOptions),
            SuggestedDurationSec = 0,
            ConfiguredDurationSec = 0,
            Status = ExamStatus.InProgress,
            StartedAtUtc = now,
            OverallFeedbackJson = JsonSerializer.Serialize(
                new ListeningSessionMeta { Transcript = transcript, AudioAssetId = audioAssetId },
                PracticeHelpers.JsonOptions),
            CreatedAtUtc = now
        };

        var questionDtos = new List<QuestionItemDto>(normalizedQuestions.Count);
        for (var i = 0; i < normalizedQuestions.Count; i++)
        {
            var item = normalizedQuestions[i];
            var qId = Guid.NewGuid();
            var snapshot = new PracticeQuestionSnapshot
            {
                QuestionType = item.Type,
                Prompt = item.Prompt,
                Transcript = transcript,
                AudioAssetId = audioAssetId,
                Options = item.Options,
                AcceptedAnswers = item.AcceptedAnswers,
                CorrectAnswer = item.CorrectAnswer,
                Explanation = item.Explanation
            };

            exam.Questions.Add(new ExamQuestion
            {
                Id = qId,
                ExamId = examId,
                Skill = Skill.Listening,
                OrderIndex = i,
                QuestionBankId = item.QuestionBankId,
                SnapshotJson = JsonSerializer.Serialize(snapshot, PracticeHelpers.JsonOptions)
            });

            questionDtos.Add(new QuestionItemDto(
                Id: qId,
                Skill: Skill.Listening,
                QuestionType: item.Type,
                Prompt: item.Prompt,
                Passage: null,
                AudioUrl: audioUrl,
                MaxPlays: null,
                Options: item.Options));
        }

        await _practiceSessions.AddExamAsync(exam, ct);
        await _practiceSessions.SaveChangesAsync(ct);

        return new ListeningGenerateResponse(
            SessionId: exam.Id,
            Title: exam.Title,
            AudioAssetId: audioAssetId,
            AudioUrl: audioUrl,
            MaxPlays: null,
            Questions: questionDtos);
    }

    public async Task<ListeningSubmitResponse> SubmitAsync(
        Guid userId,
        Guid sessionId,
        PracticeSubmitRequest request,
        CancellationToken ct)
    {
        var exam = await _practiceSessions.GetPracticeExamWithDetailsAsync(sessionId, ct);
        if (exam is null)
        {
            throw new NotFoundException($"Listening practice session '{sessionId}' was not found.");
        }

        if (exam.UserId != userId)
        {
            throw new ForbiddenException("You do not have permission to submit this listening practice session.");
        }

        var skills = PracticeHelpers.ParseStringList(exam.SkillsJson);
        if (!skills.Contains("Listening", StringComparer.OrdinalIgnoreCase))
        {
            throw new ValidationDomainException($"Session '{sessionId}' is not a listening practice session.");
        }

        if (exam.Status == ExamStatus.Submitted)
        {
            throw new ValidationDomainException("This listening practice session has already been submitted.");
        }

        var answerLookup = (request.Answers ?? Array.Empty<PracticeAnswerInput>())
            .GroupBy(a => a.QuestionId)
            .ToDictionary(g => g.Key, g => g.Last().AnswerText);

        var validQuestionIds = exam.Questions.Select(q => q.Id).ToHashSet();
        var unknownQuestionIds = answerLookup.Keys.Where(id => !validQuestionIds.Contains(id)).ToArray();
        if (unknownQuestionIds.Length > 0)
        {
            throw new ValidationDomainException(
                "One or more questionId values do not belong to this listening practice session.",
                new Dictionary<string, string[]>
                {
                    ["answers"] = [$"Unknown questionId(s): {string.Join(", ", unknownQuestionIds)}."]
                });
        }

        var sessionMeta = !string.IsNullOrWhiteSpace(exam.OverallFeedbackJson)
            ? JsonSerializer.Deserialize<ListeningSessionMeta>(exam.OverallFeedbackJson, PracticeHelpers.JsonOptions)
            : null;
        var transcript = sessionMeta?.Transcript ?? string.Empty;

        var now = DateTimeOffset.UtcNow;
        var feedbacks = new List<QuestionFeedbackDto>(exam.Questions.Count);
        var newAnswers = new List<ExamAnswer>(exam.Questions.Count);
        decimal score = 0m;
        decimal maxScore = exam.Questions.Count;

        foreach (var q in exam.Questions.OrderBy(x => x.OrderIndex))
        {
            var snapshot = JsonSerializer.Deserialize<PracticeQuestionSnapshot>(q.SnapshotJson, PracticeHelpers.JsonOptions)
                ?? new PracticeQuestionSnapshot();

            if (string.IsNullOrEmpty(transcript) && !string.IsNullOrWhiteSpace(snapshot.Transcript))
            {
                transcript = snapshot.Transcript;
            }

            answerLookup.TryGetValue(q.Id, out var userAnswer);
            var isCorrect = PracticeHelpers.IsAnswerMatch(userAnswer, snapshot.CorrectAnswer, snapshot.AcceptedAnswers);
            var itemScore = isCorrect ? 1m : 0m;
            score += itemScore;

            var explanation = !string.IsNullOrWhiteSpace(snapshot.Explanation)
                ? snapshot.Explanation
                : isCorrect
                    ? "Correct answer."
                    : $"The expected answer is '{snapshot.CorrectAnswer}'.";

            var feedbackText = isCorrect
                ? $"Correct. {explanation}"
                : $"Incorrect. {explanation}";

            feedbacks.Add(new QuestionFeedbackDto(
                QuestionId: q.Id,
                UserAnswer: userAnswer,
                CorrectAnswer: snapshot.CorrectAnswer,
                IsCorrect: isCorrect,
                Feedback: feedbackText));

            newAnswers.Add(new ExamAnswer
            {
                Id = Guid.NewGuid(),
                ExamId = exam.Id,
                ExamQuestionId = q.Id,
                UserAnswerText = userAnswer,
                IsCorrect = isCorrect,
                Score = itemScore,
                MaxScore = 1m,
                AiFeedbackJson = JsonSerializer.Serialize(new { feedback = feedbackText }, PracticeHelpers.JsonOptions),
                AnsweredAtUtc = now
            });
        }

        var pct = maxScore > 0 ? Math.Round(score / maxScore * 100m, 0) : 0m;
        var overallFeedback = $"You scored {score:0.##}/{maxScore:0.##} ({pct}%). Review the transcript and per-question explanations below.";

        exam.Status = ExamStatus.Submitted;
        exam.SubmittedAtUtc = now;
        exam.TotalScore = score;
        exam.MaxScore = maxScore;
        exam.OverallFeedbackJson = JsonSerializer.Serialize(
            new ListeningSessionMeta
            {
                Transcript = transcript,
                AudioAssetId = sessionMeta?.AudioAssetId,
                OverallFeedback = overallFeedback
            },
            PracticeHelpers.JsonOptions);

        await _practiceSessions.AddAnswersAsync(newAnswers, ct);
        await _practiceSessions.SaveChangesAsync(ct);

        return new ListeningSubmitResponse(
            Score: score,
            MaxScore: maxScore,
            Transcript: transcript,
            PerQuestionFeedback: feedbacks,
            OverallFeedback: overallFeedback);
    }

    private async Task<List<NormalizedQuestion>> NormalizeAndPadQuestionsAsync(
        IReadOnlyList<ListeningAiQuestion>? aiQuestions,
        CefrLevel cefr,
        IReadOnlyList<Guid> topicIds,
        int targetCount,
        CancellationToken ct)
    {
        var list = new List<NormalizedQuestion>(targetCount);

        if (aiQuestions is not null)
        {
            foreach (var q in aiQuestions)
            {
                if (list.Count >= targetCount)
                {
                    break;
                }

                if (string.IsNullOrWhiteSpace(q.Prompt))
                {
                    continue;
                }

                var qType = PracticeHelpers.NormalizeQuestionType(q.Type, "Mcq");
                var options = q.Options?.Where(o => !string.IsNullOrWhiteSpace(o)).ToArray() ?? Array.Empty<string>();
                var correct = string.IsNullOrWhiteSpace(q.CorrectAnswer)
                    ? (options.FirstOrDefault() ?? "answer")
                    : q.CorrectAnswer.Trim();

                list.Add(new NormalizedQuestion(
                    QuestionBankId: null,
                    Type: qType,
                    Prompt: q.Prompt.Trim(),
                    Options: options,
                    AcceptedAnswers: new[] { correct },
                    CorrectAnswer: correct,
                    Explanation: q.Explanation?.Trim() ?? string.Empty));
            }
        }

        if (list.Count < targetCount)
        {
            var bankItems = await _questionBank.QueryAsync(
                Skill.Listening,
                cefr,
                subMode: null,
                topicIds: topicIds,
                take: targetCount - list.Count,
                ct: ct);

            foreach (var bankItem in bankItems)
            {
                if (list.Count >= targetCount)
                {
                    break;
                }

                var options = PracticeHelpers.ParseStringList(bankItem.OptionsJson);
                var correct = bankItem.CorrectAnswer ?? options.FirstOrDefault() ?? "answer";
                list.Add(new NormalizedQuestion(
                    QuestionBankId: bankItem.Id,
                    Type: bankItem.QuestionType.ToString(),
                    Prompt: bankItem.PromptText,
                    Options: options,
                    AcceptedAnswers: new[] { correct },
                    CorrectAnswer: correct,
                    Explanation: bankItem.Explanation ?? string.Empty));
            }
        }

        var seedIndex = 0;
        while (list.Count < targetCount)
        {
            if (list.Count > 0)
            {
                var template = list[seedIndex % list.Count];
                list.Add(template with { Prompt = $"Q{list.Count + 1}: {template.Prompt}" });
                seedIndex++;
            }
            else
            {
                list.Add(new NormalizedQuestion(
                    QuestionBankId: null,
                    Type: "Mcq",
                    Prompt: $"[{cefr}] What is the main topic discussed by the speakers?",
                    Options: new[] { "Daily plans and communication", "Space exploration", "Deep-sea diving" },
                    AcceptedAnswers: new[] { "Daily plans and communication" },
                    CorrectAnswer: "Daily plans and communication",
                    Explanation: "The speakers discuss everyday plans and communication."));
            }
        }

        return list;
    }

    private sealed class ListeningAiResponse
    {
        public string? Title { get; set; }
        public string? Transcript { get; set; }
        public List<ListeningAiQuestion>? Questions { get; set; }
    }

    private sealed class ListeningAiQuestion
    {
        public string? Type { get; set; }
        public string? Prompt { get; set; }
        public List<string>? Options { get; set; }
        public string? CorrectAnswer { get; set; }
        public string? Explanation { get; set; }
    }

    private sealed class ListeningSessionMeta
    {
        public string Transcript { get; set; } = string.Empty;
        public Guid? AudioAssetId { get; set; }
        public string? OverallFeedback { get; set; }
    }

    private sealed record NormalizedQuestion(
        Guid? QuestionBankId,
        string Type,
        string Prompt,
        IReadOnlyList<string> Options,
        IReadOnlyList<string> AcceptedAnswers,
        string CorrectAnswer,
        string Explanation);
}
