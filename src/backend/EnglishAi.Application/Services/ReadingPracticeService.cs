using System.Text.Json;
using EnglishAi.Application.Abstractions.Ai;
using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Application.DTOs;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using EnglishAi.Domain.Exceptions;

namespace EnglishAi.Application.Services;

public sealed class ReadingPracticeService
{
    private readonly AiConfigService _aiConfigService;
    private readonly IAiGateway _aiGateway;
    private readonly ICurriculumTopicRepository _topics;
    private readonly IQuestionBankRepository _questionBank;
    private readonly IPracticeSessionRepository _practiceSessions;

    public ReadingPracticeService(
        AiConfigService aiConfigService,
        IAiGateway aiGateway,
        ICurriculumTopicRepository topics,
        IQuestionBankRepository questionBank,
        IPracticeSessionRepository practiceSessions)
    {
        _aiConfigService = aiConfigService;
        _aiGateway = aiGateway;
        _topics = topics;
        _questionBank = questionBank;
        _practiceSessions = practiceSessions;
    }

    public async Task<ReadingGenerateResponse> GenerateAsync(
        Guid userId,
        ReadingGenerateRequest request,
        CancellationToken ct)
    {
        var cefr = request.CefrLevel!.Value;
        var subMode = request.SubMode!.Value;
        var questionCount = request.QuestionCount!.Value;

        var topics = await PracticeHelpers.ResolveAndValidateTopicsAsync(_topics, request.TopicIds, ct);
        var settings = await _aiConfigService.ResolveActiveSettingsAsync(userId, ct);

        var topicSummary = PracticeHelpers.BuildTopicSummary(topics);
        var systemPrompt =
            "You are a CEFR-calibrated English reading, vocabulary, and grammar assessment author. Return strict JSON only.";
        var userPrompt =
            $"marker=reading\n" +
            $"CEFR level: {cefr}\n" +
            $"subMode={subMode}\n" +
            $"questionCount={questionCount}\n" +
            $"topic={topicSummary}\n" +
            $"Generate an English reading passage and exactly {questionCount} questions focused on {subMode}.\n" +
            PracticeHelpers.BuildComprehensionRigorGuidance(cefr, "Reading") +
            "Return JSON matching: " +
            "{\"title\":\"string\",\"passage\":\"string\",\"questions\":[{\"type\":\"Mcq|OpenCloze|Matching\",\"prompt\":\"string\",\"options\":[\"string\"],\"acceptedAnswers\":[\"string\"],\"correctAnswer\":\"string\",\"explanation\":\"string\"}]}.";

        var aiResult = await _aiGateway.CompleteJsonAsync<ReadingAiResponse>(settings, systemPrompt, userPrompt, ct);

        var title = string.IsNullOrWhiteSpace(aiResult.Title)
            ? $"{cefr} {subMode} Reading Practice"
            : aiResult.Title.Trim();
        var passage = string.IsNullOrWhiteSpace(aiResult.Passage)
            ? $"This {cefr} passage explores {topicSummary} with focus on {subMode}."
            : aiResult.Passage.Trim();

        var normalizedQuestions = await NormalizeAndPadQuestionsAsync(
            aiResult.Questions,
            cefr,
            subMode,
            request.TopicIds!,
            questionCount,
            ct);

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
            SkillsJson = JsonSerializer.Serialize(new[] { "Reading" }, PracticeHelpers.JsonOptions),
            SuggestedDurationSec = 0,
            ConfiguredDurationSec = 0,
            Status = ExamStatus.InProgress,
            StartedAtUtc = now,
            OverallFeedbackJson = JsonSerializer.Serialize(
                new ReadingSessionMeta { SubMode = subMode.ToString(), Passage = passage },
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
                Passage = passage,
                SubMode = subMode.ToString(),
                Options = item.Options,
                AcceptedAnswers = item.AcceptedAnswers,
                CorrectAnswer = item.CorrectAnswer,
                Explanation = item.Explanation
            };

            exam.Questions.Add(new ExamQuestion
            {
                Id = qId,
                ExamId = examId,
                Skill = Skill.Reading,
                OrderIndex = i,
                QuestionBankId = item.QuestionBankId,
                SnapshotJson = JsonSerializer.Serialize(snapshot, PracticeHelpers.JsonOptions)
            });

            questionDtos.Add(new QuestionItemDto(
                Id: qId,
                Skill: Skill.Reading,
                QuestionType: item.Type,
                Prompt: item.Prompt,
                Passage: null,
                AudioUrl: null,
                MaxPlays: null,
                Options: item.Options));
        }

        await _practiceSessions.AddExamAsync(exam, ct);
        await _practiceSessions.SaveChangesAsync(ct);

        return new ReadingGenerateResponse(
            SessionId: exam.Id,
            Title: exam.Title,
            SubMode: subMode,
            Passage: passage,
            Questions: questionDtos);
    }

    public async Task<ReadingSubmitResponse> SubmitAsync(
        Guid userId,
        Guid sessionId,
        PracticeSubmitRequest request,
        CancellationToken ct)
    {
        var exam = await _practiceSessions.GetPracticeExamWithDetailsAsync(sessionId, ct);
        if (exam is null)
        {
            throw new NotFoundException($"Reading practice session '{sessionId}' was not found.");
        }

        if (exam.UserId != userId)
        {
            throw new ForbiddenException("You do not have permission to submit this reading practice session.");
        }

        var skills = PracticeHelpers.ParseStringList(exam.SkillsJson);
        if (!skills.Contains("Reading", StringComparer.OrdinalIgnoreCase))
        {
            throw new ValidationDomainException($"Session '{sessionId}' is not a reading practice session.");
        }

        if (exam.Status == ExamStatus.Submitted)
        {
            throw new ValidationDomainException("This reading practice session has already been submitted.");
        }

        var answerLookup = (request.Answers ?? Array.Empty<PracticeAnswerInput>())
            .GroupBy(a => a.QuestionId)
            .ToDictionary(g => g.Key, g => g.Last().AnswerText);

        var validQuestionIds = exam.Questions.Select(q => q.Id).ToHashSet();
        var unknownQuestionIds = answerLookup.Keys.Where(id => !validQuestionIds.Contains(id)).ToArray();
        if (unknownQuestionIds.Length > 0)
        {
            throw new ValidationDomainException(
                "One or more questionId values do not belong to this reading practice session.",
                new Dictionary<string, string[]>
                {
                    ["answers"] = [$"Unknown questionId(s): {string.Join(", ", unknownQuestionIds)}."]
                });
        }

        var orderedQuestions = exam.Questions.OrderBy(q => q.OrderIndex).ToList();
        var gradedItems = new List<(ExamQuestion Entity, PracticeQuestionSnapshot Snapshot, string? UserAnswer, bool IsCorrect)>(orderedQuestions.Count);
        decimal score = 0m;
        decimal maxScore = orderedQuestions.Count;

        foreach (var q in orderedQuestions)
        {
            var snapshot = JsonSerializer.Deserialize<PracticeQuestionSnapshot>(q.SnapshotJson, PracticeHelpers.JsonOptions)
                ?? new PracticeQuestionSnapshot();

            answerLookup.TryGetValue(q.Id, out var userAnswer);
            var isCorrect = PracticeHelpers.IsAnswerMatch(userAnswer, snapshot.CorrectAnswer, snapshot.AcceptedAnswers);
            if (isCorrect)
            {
                score += 1m;
            }

            gradedItems.Add((q, snapshot, userAnswer, isCorrect));
        }

        // Request optional AI holistic review (fall back deterministically if AI fails on submit)
        ReadingReviewAiResponse? aiReview = null;
        try
        {
            var settings = await _aiConfigService.ResolveActiveSettingsAsync(userId, ct);
            var systemPrompt = "You are an English reading assessment reviewer. Return strict JSON only.";
            var summaryLines = string.Join(
                "\n",
                gradedItems.Select((item, idx) =>
                    $"Q{idx + 1} ({item.Entity.Id}): user='{item.UserAnswer ?? ""}', correct='{item.Snapshot.CorrectAnswer}', isCorrect={item.IsCorrect}"));
            var userPrompt =
                $"marker=reading_review\n" +
                $"CEFR level: {exam.CefrLevel}\n" +
                $"score={score}/{maxScore}\n" +
                $"Items:\n{summaryLines}\n" +
                "Return JSON: {\"overallFeedback\":\"string\",\"perQuestionFeedback\":[{\"questionId\":\"uuid\",\"isCorrect\":true,\"feedback\":\"string\"}]}.";

            aiReview = await _aiGateway.CompleteJsonAsync<ReadingReviewAiResponse>(settings, systemPrompt, userPrompt, ct);
        }
        catch (UpstreamAiException)
        {
            aiReview = null;
        }
        catch (ValidationDomainException)
        {
            aiReview = null;
        }

        var aiFeedbackByQuestion = (aiReview?.PerQuestionFeedback ?? new List<ReadingReviewItemAi>())
            .Where(f => f.QuestionId.HasValue && !string.IsNullOrWhiteSpace(f.Feedback))
            .GroupBy(f => f.QuestionId!.Value)
            .ToDictionary(g => g.Key, g => g.First().Feedback!.Trim());

        var now = DateTimeOffset.UtcNow;
        var feedbacks = new List<QuestionFeedbackDto>(gradedItems.Count);
        var newAnswers = new List<ExamAnswer>(gradedItems.Count);

        foreach (var item in gradedItems)
        {
            var explanation = !string.IsNullOrWhiteSpace(item.Snapshot.Explanation)
                ? item.Snapshot.Explanation
                : item.IsCorrect
                    ? "Correct answer."
                    : $"The expected answer is '{item.Snapshot.CorrectAnswer}'.";

            var feedbackText = aiFeedbackByQuestion.TryGetValue(item.Entity.Id, out var aiNote)
                ? aiNote
                : item.IsCorrect
                    ? $"Correct. {explanation}"
                    : $"Incorrect. {explanation}";

            feedbacks.Add(new QuestionFeedbackDto(
                QuestionId: item.Entity.Id,
                UserAnswer: item.UserAnswer,
                CorrectAnswer: item.Snapshot.CorrectAnswer,
                IsCorrect: item.IsCorrect,
                Feedback: feedbackText));

            newAnswers.Add(new ExamAnswer
            {
                Id = Guid.NewGuid(),
                ExamId = exam.Id,
                ExamQuestionId = item.Entity.Id,
                UserAnswerText = item.UserAnswer,
                IsCorrect = item.IsCorrect,
                Score = item.IsCorrect ? 1m : 0m,
                MaxScore = 1m,
                AiFeedbackJson = JsonSerializer.Serialize(new { feedback = feedbackText }, PracticeHelpers.JsonOptions),
                AnsweredAtUtc = now
            });
        }

        var pct = maxScore > 0 ? Math.Round(score / maxScore * 100m, 0) : 0m;
        var overallFeedback = !string.IsNullOrWhiteSpace(aiReview?.OverallFeedback)
            ? $"{aiReview.OverallFeedback.Trim()} (Score: {score:0.##}/{maxScore:0.##}, {pct}%)"
            : $"You scored {score:0.##}/{maxScore:0.##} ({pct}%). Review the per-question explanations below.";

        var existingMeta = !string.IsNullOrWhiteSpace(exam.OverallFeedbackJson)
            ? JsonSerializer.Deserialize<ReadingSessionMeta>(exam.OverallFeedbackJson, PracticeHelpers.JsonOptions)
            : new ReadingSessionMeta();

        exam.Status = ExamStatus.Submitted;
        exam.SubmittedAtUtc = now;
        exam.TotalScore = score;
        exam.MaxScore = maxScore;
        exam.OverallFeedbackJson = JsonSerializer.Serialize(
            new ReadingSessionMeta
            {
                SubMode = existingMeta?.SubMode ?? ReadingSubMode.Comprehension.ToString(),
                Passage = existingMeta?.Passage ?? string.Empty,
                OverallFeedback = overallFeedback
            },
            PracticeHelpers.JsonOptions);

        await _practiceSessions.AddAnswersAsync(newAnswers, ct);
        await _practiceSessions.SaveChangesAsync(ct);

        return new ReadingSubmitResponse(
            Score: score,
            MaxScore: maxScore,
            PerQuestionFeedback: feedbacks,
            OverallFeedback: overallFeedback);
    }

    private async Task<List<NormalizedReadingQuestion>> NormalizeAndPadQuestionsAsync(
        IReadOnlyList<ReadingAiQuestion>? aiQuestions,
        CefrLevel cefr,
        ReadingSubMode subMode,
        IReadOnlyList<Guid> topicIds,
        int targetCount,
        CancellationToken ct)
    {
        var list = new List<NormalizedReadingQuestion>(targetCount);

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
                var accepted = q.AcceptedAnswers?
                    .Where(a => !string.IsNullOrWhiteSpace(a))
                    .Select(a => a.Trim())
                    .ToArray();
                if (accepted is null || accepted.Length == 0)
                {
                    accepted = new[] { correct };
                }

                list.Add(new NormalizedReadingQuestion(
                    QuestionBankId: null,
                    Type: qType,
                    Prompt: q.Prompt.Trim(),
                    Options: options,
                    AcceptedAnswers: accepted,
                    CorrectAnswer: correct,
                    Explanation: q.Explanation?.Trim() ?? string.Empty));
            }
        }

        if (list.Count < targetCount)
        {
            var mappedSubMode = subMode switch
            {
                ReadingSubMode.Vocabulary => QuestionSubMode.Vocabulary,
                ReadingSubMode.SentenceStructure => QuestionSubMode.SentenceStructure,
                _ => QuestionSubMode.Comprehension
            };

            var bankItems = await _questionBank.QueryAsync(
                Skill.Reading,
                cefr,
                mappedSubMode,
                topicIds,
                targetCount - list.Count,
                ct);

            foreach (var bankItem in bankItems)
            {
                if (list.Count >= targetCount)
                {
                    break;
                }

                var options = PracticeHelpers.ParseStringList(bankItem.OptionsJson);
                var correct = bankItem.CorrectAnswer ?? options.FirstOrDefault() ?? "answer";
                list.Add(new NormalizedReadingQuestion(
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
                list.Add(new NormalizedReadingQuestion(
                    QuestionBankId: null,
                    Type: "Mcq",
                    Prompt: $"[{cefr} {subMode}] Select the most accurate option for the passage.",
                    Options: new[] { "Option A", "Option B", "Option C" },
                    AcceptedAnswers: new[] { "Option A" },
                    CorrectAnswer: "Option A",
                    Explanation: "Option A matches the context of the passage."));
            }
        }

        return list;
    }

    private sealed class ReadingAiResponse
    {
        public string? Title { get; set; }
        public string? Passage { get; set; }
        public List<ReadingAiQuestion>? Questions { get; set; }
    }

    private sealed class ReadingAiQuestion
    {
        public string? Type { get; set; }
        public string? Prompt { get; set; }
        public List<string>? Options { get; set; }
        public List<string>? AcceptedAnswers { get; set; }
        public string? CorrectAnswer { get; set; }
        public string? Explanation { get; set; }
    }

    private sealed class ReadingReviewAiResponse
    {
        public string? OverallFeedback { get; set; }
        public List<ReadingReviewItemAi>? PerQuestionFeedback { get; set; }
    }

    private sealed class ReadingReviewItemAi
    {
        public Guid? QuestionId { get; set; }
        public bool IsCorrect { get; set; }
        public string? Feedback { get; set; }
    }

    private sealed class ReadingSessionMeta
    {
        public string SubMode { get; set; } = string.Empty;
        public string Passage { get; set; } = string.Empty;
        public string? OverallFeedback { get; set; }
    }

    private sealed record NormalizedReadingQuestion(
        Guid? QuestionBankId,
        string Type,
        string Prompt,
        IReadOnlyList<string> Options,
        IReadOnlyList<string> AcceptedAnswers,
        string CorrectAnswer,
        string Explanation);
}
