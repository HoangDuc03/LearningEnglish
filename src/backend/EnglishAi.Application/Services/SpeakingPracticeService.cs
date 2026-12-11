using System.Text;
using System.Text.Json;
using EnglishAi.Application.Abstractions.Ai;
using EnglishAi.Application.Abstractions.Media;
using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Application.DTOs;
using EnglishAi.Application.Media;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using EnglishAi.Domain.Exceptions;

namespace EnglishAi.Application.Services;

public sealed class SpeakingPracticeService
{
    private readonly AiConfigService _aiConfigService;
    private readonly IAiGateway _aiGateway;
    private readonly ICurriculumTopicRepository _topics;
    private readonly IMediaStorage _mediaStorage;
    private readonly IMediaAssetRepository _mediaAssets;
    private readonly IPracticeSessionRepository _practiceSessions;
    private readonly ISpeakingDialogueRepository _dialogues;

    public SpeakingPracticeService(
        AiConfigService aiConfigService,
        IAiGateway aiGateway,
        ICurriculumTopicRepository topics,
        IMediaStorage mediaStorage,
        IMediaAssetRepository mediaAssets,
        IPracticeSessionRepository practiceSessions,
        ISpeakingDialogueRepository dialogues)
    {
        _aiConfigService = aiConfigService;
        _aiGateway = aiGateway;
        _topics = topics;
        _mediaStorage = mediaStorage;
        _mediaAssets = mediaAssets;
        _practiceSessions = practiceSessions;
        _dialogues = dialogues;
    }

    public async Task<SpeakingEvaluateResponse> EvaluateMonologueAsync(
        Guid userId,
        Stream? audioStream,
        long audioLength,
        string? fileName,
        string? contentType,
        CefrLevel? cefrLevel,
        Guid? topicId,
        string? promptText,
        CancellationToken ct)
    {
        if (!cefrLevel.HasValue || !Enum.IsDefined(cefrLevel.Value))
        {
            throw new ValidationDomainException(
                "A valid cefrLevel is required.",
                new Dictionary<string, string[]>
                {
                    ["cefrLevel"] = ["cefrLevel must be one of A1, A2, B1, B2, C1."]
                });
        }

        if (string.IsNullOrWhiteSpace(promptText))
        {
            throw new ValidationDomainException(
                "promptText is required.",
                new Dictionary<string, string[]>
                {
                    ["promptText"] = ["promptText must not be empty."]
                });
        }

        var validatedAudio = await AudioFileValidator.ValidateAsync(
            audioStream,
            audioLength,
            fileName,
            contentType,
            ct);

        var topic = await PracticeHelpers.ResolveOptionalTopicAsync(_topics, topicId, ct);
        var settings = await _aiConfigService.ResolveActiveSettingsAsync(userId, ct);

        var assetId = Guid.NewGuid();
        var storagePath = await _mediaStorage.SaveAsync(
            userId,
            assetId,
            validatedAudio.Extension,
            validatedAudio.Bytes,
            ct);

        var asset = new MediaAsset
        {
            Id = assetId,
            OwnerUserId = userId,
            Kind = MediaAssetKind.SpeakingUpload,
            StoragePath = storagePath,
            OriginalName = validatedAudio.OriginalName.Length > 255
                ? validatedAudio.OriginalName[..255]
                : validatedAudio.OriginalName,
            MimeType = validatedAudio.MimeType,
            SizeBytes = validatedAudio.Bytes.Length,
            CreatedAtUtc = DateTimeOffset.UtcNow
        };
        await _mediaAssets.AddAsync(asset, ct);
        await _mediaAssets.SaveChangesAsync(ct);

        TranscriptionResult transcription;
        await using (var sttStream = new MemoryStream(validatedAudio.Bytes, writable: false))
        {
            transcription = await _aiGateway.TranscribeWithMetricsAsync(
                settings,
                sttStream,
                validatedAudio.OriginalName,
                validatedAudio.MimeType,
                ct);
        }

        var transcript = transcription.Text;
        var pronunciationSection = PronunciationPromptFormatter.FormatSection(transcription.Pronunciation);

        var cefr = cefrLevel.Value;
        var topicLabel = topic?.Title ?? "general speaking";
        var systemPrompt = "You are a Cambridge-certified English speaking examiner. Return strict JSON only.";
        var userPrompt =
            $"marker=speaking_monologue\n" +
            $"CEFR level: {cefr}\n" +
            $"topic={topicLabel}\n" +
            $"Prompt: {promptText.Trim()}\n" +
            $"Learner transcript: {transcript}\n" +
            pronunciationSection +
            "Evaluate the monologue on a 0 to 5 scale and return JSON: " +
            "{\"scores\":{\"grammarAndVocabulary\":4.0,\"pronunciation\":4.0,\"discourseCoherence\":3.5,\"taskCompletion\":4.5,\"overallBand\":4.0},\"estimatedCefr\":\"B1\",\"feedback\":\"string\",\"improvementNotes\":[\"string\"]}.";

        var eval = await _aiGateway.CompleteJsonAsync<SpeakingMonologueAiResponse>(settings, systemPrompt, userPrompt, ct);

        var scores = NormalizeMonologueScores(eval.Scores);
        var feedback = string.IsNullOrWhiteSpace(eval.Feedback)
            ? $"Your {cefr} speaking response addressed the prompt."
            : eval.Feedback.Trim();
        var notes = eval.ImprovementNotes?
            .Where(n => !string.IsNullOrWhiteSpace(n))
            .Select(n => n.Trim())
            .ToArray()
            ?? ["Continue practicing fluent transitions and topic vocabulary."];
        if (notes.Length == 0)
        {
            notes = ["Continue practicing fluent transitions and topic vocabulary."];
        }

        var now = DateTimeOffset.UtcNow;
        var examId = Guid.NewGuid();
        var questionId = Guid.NewGuid();
        var overallBand = (decimal)scores["overallBand"];

        var exam = new Exam
        {
            Id = examId,
            UserId = userId,
            Title = topic is not null
                ? $"Speaking Monologue: {topic.Title}"
                : "Speaking Monologue Practice",
            Mode = ExamMode.Practice,
            CefrLevel = cefr,
            TopicIdsJson = JsonSerializer.Serialize(
                topicId.HasValue ? new[] { topicId.Value } : Array.Empty<Guid>(),
                PracticeHelpers.JsonOptions),
            SkillsJson = JsonSerializer.Serialize(new[] { "Speaking" }, PracticeHelpers.JsonOptions),
            SuggestedDurationSec = 0,
            ConfiguredDurationSec = 0,
            Status = ExamStatus.Submitted,
            StartedAtUtc = now,
            SubmittedAtUtc = now,
            TotalScore = overallBand,
            MaxScore = 5m,
            OverallFeedbackJson = JsonSerializer.Serialize(
                new { scores, feedback, improvementNotes = notes, estimatedCefr = eval.EstimatedCefr ?? cefr },
                PracticeHelpers.JsonOptions),
            CreatedAtUtc = now
        };

        var snapshot = new PracticeQuestionSnapshot
        {
            QuestionType = "SpeakingPrompt",
            Prompt = promptText.Trim(),
            SubMode = "Monologue"
        };

        exam.Questions.Add(new ExamQuestion
        {
            Id = questionId,
            ExamId = examId,
            Skill = Skill.Speaking,
            OrderIndex = 0,
            SnapshotJson = JsonSerializer.Serialize(snapshot, PracticeHelpers.JsonOptions)
        });

        await _practiceSessions.AddExamAsync(exam, ct);
        await _practiceSessions.AddAnswersAsync(
            new[]
            {
                new ExamAnswer
                {
                    Id = Guid.NewGuid(),
                    ExamId = examId,
                    ExamQuestionId = questionId,
                    AudioAssetId = asset.Id,
                    Transcript = transcript,
                    Score = overallBand,
                    MaxScore = 5m,
                    AiFeedbackJson = JsonSerializer.Serialize(
                        new { scores, feedback, improvementNotes = notes },
                        PracticeHelpers.JsonOptions),
                    AnsweredAtUtc = now
                }
            },
            ct);
        await _practiceSessions.SaveChangesAsync(ct);

        return new SpeakingEvaluateResponse(
            SessionId: exam.Id,
            AudioAssetId: asset.Id,
            Transcript: transcript,
            Scores: scores,
            Feedback: feedback,
            ImprovementNotes: notes);
    }

    public async Task<DialogueStartResponse> StartDialogueAsync(
        Guid userId,
        DialogueStartRequest request,
        CancellationToken ct)
    {
        var cefr = request.CefrLevel!.Value;
        var maxTurns = request.MaxTurns ?? DefaultMaxTurnsForCefr(cefr);
        if (maxTurns is < 3 or > 6)
        {
            throw new ValidationDomainException(
                "maxTurns must be between 3 and 6.",
                new Dictionary<string, string[]>
                {
                    ["maxTurns"] = ["maxTurns must be between 3 and 6."]
                });
        }

        var topic = await PracticeHelpers.ResolveOptionalTopicAsync(_topics, request.TopicId, ct);
        var settings = await _aiConfigService.ResolveActiveSettingsAsync(userId, ct);

        var topicLabel = topic?.Title ?? "everyday communication";
        var systemPrompt = "You are a supportive Cambridge-style English speaking examiner. Return strict JSON only.";
        var userPrompt =
            $"marker=speaking_dialogue_start\n" +
            $"CEFR level: {cefr}\n" +
            $"topic={topicLabel}\n" +
            $"maxTurns={maxTurns}\n" +
            "Generate the opening examiner question for turn 1 calibrated to the requested CEFR level and topic. " +
            "Return JSON: {\"examinerQuestion\":\"string\"}.";

        var aiStart = await _aiGateway.CompleteJsonAsync<DialogueStartAiResponse>(settings, systemPrompt, userPrompt, ct);
        var examinerQuestion = string.IsNullOrWhiteSpace(aiStart.ExaminerQuestion)
            ? $"Let's talk about {topicLabel}. Could you share your thoughts on this topic?"
            : aiStart.ExaminerQuestion.Trim();

        var (examinerAudioAssetId, examinerAudioUrl) = await SynthesizeExaminerAudioAsync(
            userId,
            settings,
            examinerQuestion,
            ct);

        var now = DateTimeOffset.UtcNow;
        var dialogueId = Guid.NewGuid();
        var dialogue = new SpeakingDialogue
        {
            Id = dialogueId,
            UserId = userId,
            TopicId = request.TopicId,
            CefrLevel = cefr,
            MaxTurns = (short)maxTurns,
            CurrentTurn = 1,
            Status = DialogueStatus.InProgress,
            CreatedAtUtc = now
        };

        var turn1 = new SpeakingTurn
        {
            Id = Guid.NewGuid(),
            DialogueId = dialogueId,
            TurnIndex = 1,
            AiQuestionText = examinerQuestion,
            AiAudioAssetId = examinerAudioAssetId,
            CreatedAtUtc = now
        };

        await _dialogues.AddAsync(dialogue, ct);
        await _dialogues.AddTurnAsync(turn1, ct);
        await _dialogues.SaveChangesAsync(ct);

        return new DialogueStartResponse(
            DialogueId: dialogue.Id,
            MaxTurns: maxTurns,
            CurrentTurn: 1,
            ExaminerQuestion: examinerQuestion,
            ExaminerAudioUrl: examinerAudioUrl);
    }

    public async Task<DialogueTurnResponse> SubmitDialogueTurnAsync(
        Guid userId,
        Guid dialogueId,
        Stream? audioStream,
        long audioLength,
        string? fileName,
        string? contentType,
        CancellationToken ct)
    {
        var dialogue = await _dialogues.GetWithTurnsAsync(dialogueId, ct);
        if (dialogue is null)
        {
            throw new NotFoundException($"Speaking dialogue '{dialogueId}' was not found.");
        }

        if (dialogue.UserId != userId)
        {
            throw new ForbiddenException("You do not have permission to access this speaking dialogue.");
        }

        if (dialogue.Status != DialogueStatus.InProgress)
        {
            throw new ValidationDomainException("This speaking dialogue has already been completed.");
        }

        var validatedAudio = await AudioFileValidator.ValidateAsync(
            audioStream,
            audioLength,
            fileName,
            contentType,
            ct);

        var settings = await _aiConfigService.ResolveActiveSettingsAsync(userId, ct);

        var userAssetId = Guid.NewGuid();
        var storagePath = await _mediaStorage.SaveAsync(
            userId,
            userAssetId,
            validatedAudio.Extension,
            validatedAudio.Bytes,
            ct);

        var userAsset = new MediaAsset
        {
            Id = userAssetId,
            OwnerUserId = userId,
            Kind = MediaAssetKind.SpeakingTurn,
            StoragePath = storagePath,
            OriginalName = validatedAudio.OriginalName.Length > 255
                ? validatedAudio.OriginalName[..255]
                : validatedAudio.OriginalName,
            MimeType = validatedAudio.MimeType,
            SizeBytes = validatedAudio.Bytes.Length,
            CreatedAtUtc = DateTimeOffset.UtcNow
        };
        await _mediaAssets.AddAsync(userAsset, ct);
        await _mediaAssets.SaveChangesAsync(ct);

        TranscriptionResult turnTranscription;
        await using (var sttStream = new MemoryStream(validatedAudio.Bytes, writable: false))
        {
            turnTranscription = await _aiGateway.TranscribeWithMetricsAsync(
                settings,
                sttStream,
                validatedAudio.OriginalName,
                validatedAudio.MimeType,
                ct);
        }

        var userTranscript = turnTranscription.Text;
        var answeredTurnIndex = (int)dialogue.CurrentTurn;
        var currentTurnEntity = dialogue.Turns.FirstOrDefault(t => t.TurnIndex == dialogue.CurrentTurn);
        if (currentTurnEntity is null)
        {
            currentTurnEntity = new SpeakingTurn
            {
                Id = Guid.NewGuid(),
                DialogueId = dialogue.Id,
                TurnIndex = dialogue.CurrentTurn,
                AiQuestionText = "Please share your response.",
                CreatedAtUtc = DateTimeOffset.UtcNow
            };
            await _dialogues.AddTurnAsync(currentTurnEntity, ct);
        }

        currentTurnEntity.UserAudioAssetId = userAsset.Id;
        currentTurnEntity.UserTranscript = userTranscript;
        if (turnTranscription.Pronunciation is not null)
        {
            currentTurnEntity.PronunciationJson = JsonSerializer.Serialize(
                turnTranscription.Pronunciation,
                PracticeHelpers.JsonOptions);
        }

        var topicLabel = dialogue.Topic?.Title ?? "everyday communication";

        if (dialogue.CurrentTurn < dialogue.MaxTurns)
        {
            var nextTurnIndex = (short)(dialogue.CurrentTurn + 1);
            var history = BuildConversationHistory(dialogue.Turns);
            var systemPrompt = "You are a Cambridge-style English speaking examiner. Return strict JSON only.";
            var userPrompt =
                $"marker=speaking_dialogue_turn\n" +
                $"CEFR level: {dialogue.CefrLevel}\n" +
                $"topic={topicLabel}\n" +
                $"next_turn={nextTurnIndex}\n" +
                $"Conversation so far:\n{history}\n" +
                "Acknowledge briefly and ask a natural contextual follow-up question. " +
                "Return JSON: {\"briefAcknowledgment\":\"string\",\"nextQuestion\":\"string\"}.";

            var nextTurnAi = await _aiGateway.CompleteJsonAsync<DialogueNextTurnAiResponse>(
                settings,
                systemPrompt,
                userPrompt,
                ct);

            var nextQuestion = string.IsNullOrWhiteSpace(nextTurnAi.NextQuestion)
                ? $"Could you tell me a bit more about that aspect of {topicLabel}?"
                : nextTurnAi.NextQuestion.Trim();

            currentTurnEntity.TurnNotesJson = JsonSerializer.Serialize(
                new { acknowledgment = nextTurnAi.BriefAcknowledgment },
                PracticeHelpers.JsonOptions);

            var (nextAudioAssetId, nextAudioUrl) = await SynthesizeExaminerAudioAsync(
                userId,
                settings,
                nextQuestion,
                ct);

            dialogue.CurrentTurn = nextTurnIndex;
            var nextTurnEntity = new SpeakingTurn
            {
                Id = Guid.NewGuid(),
                DialogueId = dialogue.Id,
                TurnIndex = nextTurnIndex,
                AiQuestionText = nextQuestion,
                AiAudioAssetId = nextAudioAssetId,
                CreatedAtUtc = DateTimeOffset.UtcNow
            };
            await _dialogues.AddTurnAsync(nextTurnEntity, ct);
            await _dialogues.SaveChangesAsync(ct);

            return new DialogueTurnResponse(
                TurnIndex: answeredTurnIndex,
                UserTranscript: userTranscript,
                IsComplete: false,
                NextQuestion: nextQuestion,
                NextAudioUrl: nextAudioUrl,
                FinalEvaluation: null);
        }

        var finalEvaluation = await GenerateFinalEvaluationAsync(dialogue, settings, ct);
        dialogue.Status = DialogueStatus.Completed;
        dialogue.CompletedAtUtc = DateTimeOffset.UtcNow;
        dialogue.FinalFeedbackJson = JsonSerializer.Serialize(finalEvaluation, PracticeHelpers.JsonOptions);
        await _dialogues.SaveChangesAsync(ct);

        return new DialogueTurnResponse(
            TurnIndex: answeredTurnIndex,
            UserTranscript: userTranscript,
            IsComplete: true,
            NextQuestion: null,
            NextAudioUrl: null,
            FinalEvaluation: finalEvaluation);
    }

    public async Task<DialogueFinishResponse> FinishDialogueEarlyAsync(
        Guid userId,
        Guid dialogueId,
        CancellationToken ct)
    {
        var dialogue = await _dialogues.GetWithTurnsAsync(dialogueId, ct);
        if (dialogue is null)
        {
            throw new NotFoundException($"Speaking dialogue '{dialogueId}' was not found.");
        }

        if (dialogue.UserId != userId)
        {
            throw new ForbiddenException("You do not have permission to finish this speaking dialogue.");
        }

        if (dialogue.Status != DialogueStatus.InProgress)
        {
            throw new ValidationDomainException("This speaking dialogue has already been completed.");
        }

        var answeredTurns = dialogue.Turns
            .Where(t => !string.IsNullOrWhiteSpace(t.UserTranscript))
            .OrderBy(t => t.TurnIndex)
            .ToList();

        if (answeredTurns.Count == 0)
        {
            throw new ValidationDomainException(
                "At least 1 answered turn is required before finishing the speaking dialogue.",
                new Dictionary<string, string[]>
                {
                    ["dialogueId"] = ["Submit at least one turn before finishing the dialogue."]
                });
        }

        var settings = await _aiConfigService.ResolveActiveSettingsAsync(userId, ct);
        var finalEvaluation = await GenerateFinalEvaluationAsync(dialogue, settings, ct);

        dialogue.Status = DialogueStatus.Completed;
        dialogue.CompletedAtUtc = DateTimeOffset.UtcNow;
        dialogue.FinalFeedbackJson = JsonSerializer.Serialize(finalEvaluation, PracticeHelpers.JsonOptions);
        await _dialogues.SaveChangesAsync(ct);

        return new DialogueFinishResponse(dialogue.Id, finalEvaluation);
    }

    public static int DefaultMaxTurnsForCefr(CefrLevel cefrLevel) => cefrLevel switch
    {
        CefrLevel.A1 => 4,
        CefrLevel.A2 => 4,
        CefrLevel.B1 => 5,
        CefrLevel.B2 => 5,
        CefrLevel.C1 => 6,
        _ => 4
    };

    private async Task<(Guid AssetId, string AudioUrl)> SynthesizeExaminerAudioAsync(
        Guid userId,
        AiConnectionSettings settings,
        string examinerQuestion,
        CancellationToken ct)
    {
        var audioBytes = await _aiGateway.SynthesizeSpeechAsync(settings, examinerQuestion, "alloy", ct);
        if (audioBytes.Length == 0)
        {
            throw new UpstreamAiException("TTS provider returned an empty audio payload for examiner question.");
        }

        var (ext, mimeType) = PracticeHelpers.DetectSynthesizedAudioFormat(audioBytes);
        var assetId = Guid.NewGuid();
        var storagePath = await _mediaStorage.SaveAsync(userId, assetId, ext, audioBytes, ct);

        var asset = new MediaAsset
        {
            Id = assetId,
            OwnerUserId = userId,
            Kind = MediaAssetKind.DialogueExaminerTts,
            StoragePath = storagePath,
            OriginalName = $"examiner-{assetId:N}{ext}",
            MimeType = mimeType,
            SizeBytes = audioBytes.Length,
            CreatedAtUtc = DateTimeOffset.UtcNow
        };
        await _mediaAssets.AddAsync(asset, ct);
        await _mediaAssets.SaveChangesAsync(ct);

        return (assetId, $"/api/media/audio/{assetId}");
    }

    private async Task<DialogueFinalEvaluation> GenerateFinalEvaluationAsync(
        SpeakingDialogue dialogue,
        AiConnectionSettings settings,
        CancellationToken ct)
    {
        var answeredTurns = dialogue.Turns
            .Where(t => !string.IsNullOrWhiteSpace(t.UserTranscript))
            .OrderBy(t => t.TurnIndex)
            .ToList();

        var turnPronunciations = new List<PronunciationAssessmentMetrics>();
        foreach (var turn in answeredTurns)
        {
            if (string.IsNullOrWhiteSpace(turn.PronunciationJson))
            {
                continue;
            }

            try
            {
                var parsed = JsonSerializer.Deserialize<PronunciationAssessmentMetrics>(
                    turn.PronunciationJson,
                    PracticeHelpers.JsonOptions);
                if (parsed is not null)
                {
                    turnPronunciations.Add(parsed);
                }
            }
            catch (JsonException)
            {
                // Ignore malformed cached pronunciation metrics
            }
        }

        var pronunciationSection = PronunciationPromptFormatter.FormatSection(
            PronunciationPromptFormatter.Aggregate(turnPronunciations));

        var topicLabel = dialogue.Topic?.Title ?? "everyday communication";
        var history = BuildConversationHistory(answeredTurns);
        var systemPrompt = "You are a Cambridge-certified English speaking examiner. Return strict JSON only.";
        var userPrompt =
            $"marker=speaking_dialogue_final\n" +
            $"CEFR level: {dialogue.CefrLevel}\n" +
            $"topic={topicLabel}\n" +
            $"turns_completed={answeredTurns.Count}\n" +
            $"Dialogue transcript:\n{history}\n" +
            pronunciationSection +
            "Provide an end-of-dialogue comprehensive evaluation on a 0-5 scale. Return JSON: " +
            "{\"scores\":{\"interactiveCommunication\":4.0,\"grammarAndVocabulary\":4.0,\"pronunciation\":3.5,\"coherence\":4.0,\"globalAchievement\":4.0},\"estimatedCefr\":\"A2\",\"overallFeedback\":\"string\",\"perTurnTips\":[{\"turnIndex\":1,\"tip\":\"string\"}],\"improvementChecklist\":[\"string\"]}.";

        var aiEval = await _aiGateway.CompleteJsonAsync<DialogueFinalAiResponse>(settings, systemPrompt, userPrompt, ct);

        var scores = NormalizeDialogueScores(aiEval.Scores);
        var estimatedCefr = aiEval.EstimatedCefr ?? dialogue.CefrLevel;
        var overallFeedback = string.IsNullOrWhiteSpace(aiEval.OverallFeedback)
            ? $"You completed {answeredTurns.Count} turn(s) in this {dialogue.CefrLevel} speaking dialogue."
            : aiEval.OverallFeedback.Trim();

        var tipsByTurn = (aiEval.PerTurnTips ?? new List<DialoguePerTurnTipAi>())
            .Where(t => t.TurnIndex >= 1 && !string.IsNullOrWhiteSpace(t.Tip))
            .GroupBy(t => t.TurnIndex)
            .ToDictionary(g => g.Key, g => g.First().Tip!.Trim());

        var perTurnTips = answeredTurns
            .Select(t => new DialoguePerTurnTipDto(
                TurnIndex: t.TurnIndex,
                Tip: tipsByTurn.TryGetValue(t.TurnIndex, out var tip)
                    ? tip
                    : $"In turn {t.TurnIndex}, expand your response with an example or supporting reason."))
            .ToList();

        var checklist = aiEval.ImprovementChecklist?
            .Where(c => !string.IsNullOrWhiteSpace(c))
            .Select(c => c.Trim())
            .ToArray()
            ?? ["Use varied linking phrases to connect ideas across turns."];
        if (checklist.Length == 0)
        {
            checklist = ["Use varied linking phrases to connect ideas across turns."];
        }

        return new DialogueFinalEvaluation(
            Scores: scores,
            EstimatedCefr: estimatedCefr,
            OverallFeedback: overallFeedback,
            PerTurnTips: perTurnTips,
            ImprovementChecklist: checklist);
    }

    private static string BuildConversationHistory(IEnumerable<SpeakingTurn> turns)
    {
        var sb = new StringBuilder();
        foreach (var t in turns.OrderBy(x => x.TurnIndex))
        {
            sb.AppendLine($"Turn {t.TurnIndex} Examiner: {t.AiQuestionText}");
            if (!string.IsNullOrWhiteSpace(t.UserTranscript))
            {
                sb.AppendLine($"Turn {t.TurnIndex} Learner: {t.UserTranscript}");
            }
        }

        return sb.ToString();
    }

    private static IReadOnlyDictionary<string, double> NormalizeMonologueScores(
        Dictionary<string, double>? raw)
    {
        double Get(string key, double fallback) =>
            raw is not null && raw.TryGetValue(key, out var val)
                ? Math.Clamp(val, 0.0, 5.0)
                : fallback;

        var gv = Get("grammarAndVocabulary", 4.0);
        var pr = Get("pronunciation", 4.0);
        var dc = Get("discourseCoherence", 3.5);
        var tc = Get("taskCompletion", 4.0);
        var ob = raw is not null && raw.TryGetValue("overallBand", out var rawOb)
            ? Math.Clamp(rawOb, 0.0, 5.0)
            : Math.Round((gv + pr + dc + tc) / 4.0, 1);

        return new Dictionary<string, double>
        {
            ["grammarAndVocabulary"] = gv,
            ["pronunciation"] = pr,
            ["discourseCoherence"] = dc,
            ["taskCompletion"] = tc,
            ["overallBand"] = ob
        };
    }

    private static IReadOnlyDictionary<string, double> NormalizeDialogueScores(
        Dictionary<string, double>? raw)
    {
        double Get(string key, double fallback) =>
            raw is not null && raw.TryGetValue(key, out var val)
                ? Math.Clamp(val, 0.0, 5.0)
                : fallback;

        var ic = Get("interactiveCommunication", 4.0);
        var gv = Get("grammarAndVocabulary", 4.0);
        var pr = Get("pronunciation", 3.5);
        var co = Get("coherence", 4.0);
        var ga = raw is not null && raw.TryGetValue("globalAchievement", out var rawGa)
            ? Math.Clamp(rawGa, 0.0, 5.0)
            : Math.Round((ic + gv + pr + co) / 4.0, 1);

        return new Dictionary<string, double>
        {
            ["interactiveCommunication"] = ic,
            ["grammarAndVocabulary"] = gv,
            ["pronunciation"] = pr,
            ["coherence"] = co,
            ["globalAchievement"] = ga
        };
    }

    private sealed class SpeakingMonologueAiResponse
    {
        public Dictionary<string, double>? Scores { get; set; }
        public CefrLevel? EstimatedCefr { get; set; }
        public string? Feedback { get; set; }
        public List<string>? ImprovementNotes { get; set; }
    }

    private sealed class DialogueStartAiResponse
    {
        public string? ExaminerQuestion { get; set; }
    }

    private sealed class DialogueNextTurnAiResponse
    {
        public string? BriefAcknowledgment { get; set; }
        public string? NextQuestion { get; set; }
    }

    private sealed class DialogueFinalAiResponse
    {
        public Dictionary<string, double>? Scores { get; set; }
        public CefrLevel? EstimatedCefr { get; set; }
        public string? OverallFeedback { get; set; }
        public List<DialoguePerTurnTipAi>? PerTurnTips { get; set; }
        public List<string>? ImprovementChecklist { get; set; }
    }

    private sealed class DialoguePerTurnTipAi
    {
        public int TurnIndex { get; set; }
        public string? Tip { get; set; }
    }
}
