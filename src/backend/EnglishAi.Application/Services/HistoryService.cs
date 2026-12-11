using System.Text.Json;
using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Application.DTOs;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using EnglishAi.Domain.Exceptions;

namespace EnglishAi.Application.Services;

public sealed class HistoryService
{
    private readonly IHistoryRepository _history;

    public HistoryService(IHistoryRepository history)
    {
        _history = history;
    }

    public async Task<HistoryListResponse> ListAsync(
        Guid userId,
        string? mode,
        string? skill,
        string? cefr,
        int page,
        int pageSize,
        CancellationToken ct)
    {
        var errors = new Dictionary<string, string[]>();

        ExamMode? parsedMode = null;
        if (!string.IsNullOrWhiteSpace(mode))
        {
            if (Enum.TryParse<ExamMode>(mode.Trim(), ignoreCase: true, out var m) && Enum.IsDefined(m))
            {
                parsedMode = m;
            }
            else
            {
                errors["mode"] = [$"Invalid mode '{mode}'. Expected Practice, FourSkillExam, or SyllabusExam."];
            }
        }

        Skill? parsedSkill = null;
        if (!string.IsNullOrWhiteSpace(skill))
        {
            if (Enum.TryParse<Skill>(skill.Trim(), ignoreCase: true, out var s) && Enum.IsDefined(s))
            {
                parsedSkill = s;
            }
            else
            {
                errors["skill"] = [$"Invalid skill '{skill}'. Expected Listening, Speaking, Reading, or Writing."];
            }
        }

        CefrLevel? parsedCefr = null;
        if (!string.IsNullOrWhiteSpace(cefr))
        {
            if (Enum.TryParse<CefrLevel>(cefr.Trim(), ignoreCase: true, out var c) && Enum.IsDefined(c))
            {
                parsedCefr = c;
            }
            else
            {
                errors["cefr"] = [$"Invalid cefr '{cefr}'. Expected A1, A2, B1, B2, or C1."];
            }
        }

        if (page < 1)
        {
            errors["page"] = ["page must be greater than or equal to 1."];
        }

        if (pageSize is < 1 or > 100)
        {
            errors["pageSize"] = ["pageSize must be between 1 and 100."];
        }

        if (errors.Count > 0)
        {
            throw new ValidationDomainException("Invalid history query parameters.", errors);
        }

        var unified = new List<HistoryItemSummary>();

        // 1. Exams (Practice, FourSkillExam, SyllabusExam)
        var exams = await _history.ListExamsByUserAsync(userId, ct);
        foreach (var exam in exams)
        {
            if (parsedMode.HasValue && exam.Mode != parsedMode.Value)
            {
                continue;
            }

            if (parsedCefr.HasValue && exam.CefrLevel != parsedCefr.Value)
            {
                continue;
            }

            var skillNames = PracticeHelpers.ParseStringList(exam.SkillsJson);
            if (parsedSkill.HasValue)
            {
                var target = parsedSkill.Value.ToString();
                var matchesSkill = skillNames.Any(s => string.Equals(s, target, StringComparison.OrdinalIgnoreCase)) ||
                                   exam.Questions.Any(q => q.Skill == parsedSkill.Value);
                if (!matchesSkill)
                {
                    continue;
                }
            }

            unified.Add(new HistoryItemSummary(
                AttemptId: exam.Id,
                Kind: ResolveExamKind(exam, skillNames),
                Title: exam.Title,
                CefrLevel: exam.CefrLevel,
                Status: exam.Status.ToString(),
                Score: exam.TotalScore,
                MaxScore: exam.MaxScore,
                CreatedAtUtc: exam.CreatedAtUtc));
        }

        // 2. Standalone Speaking Dialogues (ExamId == null)
        if (!parsedMode.HasValue || parsedMode.Value == ExamMode.Practice)
        {
            if (!parsedSkill.HasValue || parsedSkill.Value == Skill.Speaking)
            {
                var dialogues = await _history.ListStandaloneDialoguesByUserAsync(userId, ct);
                foreach (var d in dialogues)
                {
                    if (parsedCefr.HasValue && d.CefrLevel != parsedCefr.Value)
                    {
                        continue;
                    }

                    var (score, maxScore, _, _) = ExtractDialogueEvaluation(d.FinalFeedbackJson);
                    var title = d.Topic is not null
                        ? $"Speaking Dialogue: {d.Topic.Title}"
                        : "Speaking Dialogue Practice";

                    unified.Add(new HistoryItemSummary(
                        AttemptId: d.Id,
                        Kind: "SpeakingDialogue",
                        Title: title,
                        CefrLevel: d.CefrLevel,
                        Status: d.Status.ToString(),
                        Score: score,
                        MaxScore: maxScore,
                        CreatedAtUtc: d.CreatedAtUtc));
                }
            }

            // 3. Standalone Writing Submissions (ExamId == null)
            if (!parsedSkill.HasValue || parsedSkill.Value == Skill.Writing)
            {
                var writings = await _history.ListStandaloneWritingsByUserAsync(userId, ct);
                foreach (var w in writings)
                {
                    if (parsedCefr.HasValue && w.CefrLevel != parsedCefr.Value)
                    {
                        continue;
                    }

                    var title = w.Topic is not null
                        ? $"Writing ({w.TaskType}): {w.Topic.Title}"
                        : $"Writing Practice ({w.TaskType})";

                    unified.Add(new HistoryItemSummary(
                        AttemptId: w.Id,
                        Kind: "WritingPractice",
                        Title: title,
                        CefrLevel: w.CefrLevel,
                        Status: w.SubmittedAtUtc.HasValue ? "Submitted" : "Draft",
                        Score: w.Score,
                        MaxScore: w.MaxScore,
                        CreatedAtUtc: w.CreatedAtUtc));
                }
            }
        }

        var ordered = unified
            .OrderByDescending(i => i.CreatedAtUtc)
            .ToList();

        var totalCount = ordered.Count;
        var pagedItems = ordered
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToList();

        return new HistoryListResponse(pagedItems, totalCount, page, pageSize);
    }

    public async Task<HistoryDetailResponse> GetDetailAsync(Guid userId, Guid attemptId, CancellationToken ct)
    {
        var exam = await _history.GetExamDetailAsync(attemptId, ct);
        if (exam is not null)
        {
            if (exam.UserId != userId)
            {
                throw new NotFoundException($"Attempt '{attemptId}' was not found.");
            }

            return BuildExamDetail(exam);
        }

        var dialogue = await _history.GetStandaloneDialogueDetailAsync(attemptId, ct);
        if (dialogue is not null)
        {
            if (dialogue.UserId != userId)
            {
                throw new NotFoundException($"Attempt '{attemptId}' was not found.");
            }

            return BuildDialogueDetail(dialogue);
        }

        var writing = await _history.GetStandaloneWritingDetailAsync(attemptId, ct);
        if (writing is not null)
        {
            if (writing.UserId != userId)
            {
                throw new NotFoundException($"Attempt '{attemptId}' was not found.");
            }

            return BuildWritingDetail(writing);
        }

        throw new NotFoundException($"Attempt '{attemptId}' was not found.");
    }

    private static HistoryDetailResponse BuildExamDetail(Exam exam)
    {
        var skillNames = PracticeHelpers.ParseStringList(exam.SkillsJson);
        var kind = ResolveExamKind(exam, skillNames);
        var isFinalized = exam.Status is ExamStatus.Submitted or ExamStatus.TimedOut;

        var answerByQ = exam.Answers.ToDictionary(a => a.ExamQuestionId);
        var items = new List<object>(exam.Questions.Count);

        foreach (var q in exam.Questions.OrderBy(x => x.OrderIndex))
        {
            var snap = ExamService.DeserializeSnapshot(q.SnapshotJson);
            answerByQ.TryGetValue(q.Id, out var ans);
            var audioUrl = snap.AudioAssetId.HasValue ? $"/api/media/audio/{snap.AudioAssetId.Value}" : null;
            var feedback = isFinalized ? ExtractAnswerFeedback(ans?.AiFeedbackJson) : null;

            items.Add(new
            {
                questionId = q.Id,
                skill = q.Skill.ToString(),
                questionType = snap.QuestionType,
                prompt = snap.Prompt,
                passage = snap.Passage,
                audioUrl,
                maxPlays = q.Skill == Skill.Listening ? (snap.MaxPlays ?? ExamService.ExamListeningMaxPlays) : snap.MaxPlays,
                options = snap.Options ?? Array.Empty<string>(),
                userAnswer = ans?.UserAnswerText,
                audioAssetId = ans?.AudioAssetId,
                transcript = isFinalized ? (ans?.Transcript ?? snap.Transcript) : ans?.Transcript,
                correctAnswer = isFinalized ? snap.CorrectAnswer : null,
                isCorrect = isFinalized ? ans?.IsCorrect : null,
                score = isFinalized ? ans?.Score : null,
                maxScore = isFinalized ? ans?.MaxScore : null,
                feedback = isFinalized ? (feedback ?? snap.Explanation) : null
            });
        }

        var (breakdown, overallFeedback) = ExtractExamMeta(exam, skillNames);

        return new HistoryDetailResponse(
            AttemptId: exam.Id,
            Kind: kind,
            Title: exam.Title,
            CefrLevel: exam.CefrLevel,
            Status: exam.Status.ToString(),
            Score: exam.TotalScore,
            MaxScore: exam.MaxScore,
            Breakdown: breakdown,
            Items: items,
            OverallFeedback: overallFeedback,
            CreatedAtUtc: exam.CreatedAtUtc);
    }

    private static HistoryDetailResponse BuildDialogueDetail(SpeakingDialogue dialogue)
    {
        var (score, maxScore, breakdown, overallFeedback) = ExtractDialogueEvaluation(dialogue.FinalFeedbackJson);
        var items = dialogue.Turns
            .OrderBy(t => t.TurnIndex)
            .Select(t => (object)new
            {
                turnIndex = t.TurnIndex,
                aiQuestionText = t.AiQuestionText,
                aiAudioUrl = t.AiAudioAssetId.HasValue ? $"/api/media/audio/{t.AiAudioAssetId.Value}" : null,
                userTranscript = t.UserTranscript,
                userAudioAssetId = t.UserAudioAssetId
            })
            .ToList();

        var title = dialogue.Topic is not null
            ? $"Speaking Dialogue: {dialogue.Topic.Title}"
            : "Speaking Dialogue Practice";

        return new HistoryDetailResponse(
            AttemptId: dialogue.Id,
            Kind: "SpeakingDialogue",
            Title: title,
            CefrLevel: dialogue.CefrLevel,
            Status: dialogue.Status.ToString(),
            Score: score,
            MaxScore: maxScore,
            Breakdown: breakdown,
            Items: items,
            OverallFeedback: overallFeedback ?? $"Speaking dialogue ({dialogue.Status}).",
            CreatedAtUtc: dialogue.CreatedAtUtc);
    }

    private static HistoryDetailResponse BuildWritingDetail(WritingSubmission writing)
    {
        var breakdown = new Dictionary<string, decimal>(StringComparer.Ordinal);
        string? overallFeedback = null;
        var corrections = new List<object>();
        var improvementTips = new List<string>();

        if (!string.IsNullOrWhiteSpace(writing.RubricFeedbackJson))
        {
            try
            {
                using var doc = JsonDocument.Parse(writing.RubricFeedbackJson);
                var root = doc.RootElement;
                if (root.TryGetProperty("scores", out var scoresEl) && scoresEl.ValueKind == JsonValueKind.Object)
                {
                    foreach (var prop in scoresEl.EnumerateObject())
                    {
                        if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetDecimal(out var dec))
                        {
                            breakdown[prop.Name] = dec;
                        }
                    }
                }

                if (root.TryGetProperty("overallFeedback", out var fbEl) && fbEl.ValueKind == JsonValueKind.String)
                {
                    overallFeedback = fbEl.GetString();
                }

                if (root.TryGetProperty("corrections", out var corrEl) && corrEl.ValueKind == JsonValueKind.Array)
                {
                    foreach (var c in corrEl.EnumerateArray())
                    {
                        corrections.Add(JsonSerializer.Deserialize<object>(c.GetRawText(), PracticeHelpers.JsonOptions) ?? new { });
                    }
                }

                if (root.TryGetProperty("improvementTips", out var tipsEl) && tipsEl.ValueKind == JsonValueKind.Array)
                {
                    foreach (var t in tipsEl.EnumerateArray())
                    {
                        if (t.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(t.GetString()))
                        {
                            improvementTips.Add(t.GetString()!);
                        }
                    }
                }
            }
            catch
            {
                // Ignore malformed JSON
            }
        }

        var title = writing.Topic is not null
            ? $"Writing ({writing.TaskType}): {writing.Topic.Title}"
            : $"Writing Practice ({writing.TaskType})";

        var items = new List<object>
        {
            new
            {
                taskType = writing.TaskType,
                promptText = writing.PromptText,
                essayText = writing.EssayText,
                wordCount = writing.WordCount,
                minWords = writing.MinWords,
                maxWords = writing.MaxWords,
                corrections,
                improvementTips
            }
        };

        return new HistoryDetailResponse(
            AttemptId: writing.Id,
            Kind: "WritingPractice",
            Title: title,
            CefrLevel: writing.CefrLevel,
            Status: writing.SubmittedAtUtc.HasValue ? "Submitted" : "Draft",
            Score: writing.Score,
            MaxScore: writing.MaxScore,
            Breakdown: breakdown,
            Items: items,
            OverallFeedback: overallFeedback ?? (writing.SubmittedAtUtc.HasValue ? "Writing submission evaluated." : "Writing draft in progress."),
            CreatedAtUtc: writing.CreatedAtUtc);
    }

    private static string ResolveExamKind(Exam exam, IReadOnlyList<string> skillNames)
    {
        if (exam.Mode != ExamMode.Practice)
        {
            return exam.Mode.ToString();
        }

        var skill = skillNames.FirstOrDefault() ?? exam.Questions.FirstOrDefault()?.Skill.ToString();
        return skill switch
        {
            "Listening" => "ListeningPractice",
            "Reading" => "ReadingPractice",
            "Speaking" => "SpeakingPractice",
            "Writing" => "WritingPractice",
            _ => "Practice"
        };
    }

    private static (IReadOnlyDictionary<string, decimal> Breakdown, string OverallFeedback) ExtractExamMeta(
        Exam exam,
        IReadOnlyList<string> skillNames)
    {
        var breakdown = new Dictionary<string, decimal>(StringComparer.Ordinal);
        string? overallFeedback = null;

        if (!string.IsNullOrWhiteSpace(exam.OverallFeedbackJson))
        {
            try
            {
                using var doc = JsonDocument.Parse(exam.OverallFeedbackJson);
                var root = doc.RootElement;

                if (root.TryGetProperty("overallFeedback", out var ofProp) && ofProp.ValueKind == JsonValueKind.String)
                {
                    overallFeedback = ofProp.GetString();
                }
                else if (root.TryGetProperty("feedback", out var fbProp) && fbProp.ValueKind == JsonValueKind.String)
                {
                    overallFeedback = fbProp.GetString();
                }

                if (root.TryGetProperty("skillBreakdown", out var sbProp) && sbProp.ValueKind == JsonValueKind.Object)
                {
                    foreach (var prop in sbProp.EnumerateObject())
                    {
                        if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetDecimal(out var dec))
                        {
                            breakdown[prop.Name] = dec;
                        }
                    }
                }
                else if (root.TryGetProperty("scores", out var scProp) && scProp.ValueKind == JsonValueKind.Object)
                {
                    foreach (var prop in scProp.EnumerateObject())
                    {
                        if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetDecimal(out var dec))
                        {
                            breakdown[prop.Name] = dec;
                        }
                    }
                }
            }
            catch
            {
                // Ignore malformed JSON
            }
        }

        if (breakdown.Count == 0 && exam.Questions.Count > 0)
        {
            var answerByQ = exam.Answers.ToDictionary(a => a.ExamQuestionId);
            foreach (var grp in exam.Questions.GroupBy(q => q.Skill))
            {
                decimal earned = 0m;
                decimal max = 0m;
                foreach (var q in grp)
                {
                    if (answerByQ.TryGetValue(q.Id, out var a) && a.Score.HasValue)
                    {
                        earned += a.Score.Value;
                        max += a.MaxScore;
                    }
                    else
                    {
                        max += q.Skill switch
                        {
                            Skill.Writing => 20m,
                            Skill.Speaking => 5m,
                            _ => 1m
                        };
                    }
                }

                breakdown[grp.Key.ToString()] = max > 0 ? Math.Round(earned / max * 100m, 2) : 0m;
            }
        }

        if (string.IsNullOrWhiteSpace(overallFeedback))
        {
            overallFeedback = exam.Status switch
            {
                ExamStatus.Submitted => $"Completed {exam.Title} with score {exam.TotalScore ?? 0:0.##}/{exam.MaxScore ?? 0:0.##}.",
                ExamStatus.TimedOut => $"Timed out on {exam.Title} with score {exam.TotalScore ?? 0:0.##}/{exam.MaxScore ?? 0:0.##}.",
                _ => $"Session {exam.Title} is currently {exam.Status}."
            };
        }

        return (breakdown, overallFeedback);
    }

    private static (decimal? Score, decimal? MaxScore, IReadOnlyDictionary<string, decimal> Breakdown, string? OverallFeedback)
        ExtractDialogueEvaluation(string? finalFeedbackJson)
    {
        var breakdown = new Dictionary<string, decimal>(StringComparer.Ordinal);
        if (string.IsNullOrWhiteSpace(finalFeedbackJson))
        {
            return (null, 5m, breakdown, null);
        }

        try
        {
            using var doc = JsonDocument.Parse(finalFeedbackJson);
            var root = doc.RootElement;
            decimal? score = null;

            if (root.TryGetProperty("scores", out var scoresEl) && scoresEl.ValueKind == JsonValueKind.Object)
            {
                foreach (var prop in scoresEl.EnumerateObject())
                {
                    if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetDecimal(out var dec))
                    {
                        breakdown[prop.Name] = dec;
                        if (prop.Name.Equals("globalAchievement", StringComparison.OrdinalIgnoreCase))
                        {
                            score = dec;
                        }
                    }
                }
            }

            string? overallFeedback = null;
            if (root.TryGetProperty("overallFeedback", out var fbEl) && fbEl.ValueKind == JsonValueKind.String)
            {
                overallFeedback = fbEl.GetString();
            }

            return (score, 5m, breakdown, overallFeedback);
        }
        catch
        {
            return (null, 5m, breakdown, null);
        }
    }

    private static string? ExtractAnswerFeedback(string? aiFeedbackJson)
    {
        if (string.IsNullOrWhiteSpace(aiFeedbackJson))
        {
            return null;
        }

        try
        {
            using var doc = JsonDocument.Parse(aiFeedbackJson);
            if (doc.RootElement.TryGetProperty("feedback", out var fb) && fb.ValueKind == JsonValueKind.String)
            {
                return fb.GetString();
            }
        }
        catch
        {
            // Ignore
        }

        return null;
    }
}
