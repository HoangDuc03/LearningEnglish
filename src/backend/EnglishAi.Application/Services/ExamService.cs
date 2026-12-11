using System.Text.Json;
using EnglishAi.Application.Abstractions.Ai;
using EnglishAi.Application.Abstractions.Exams;
using EnglishAi.Application.Abstractions.Media;
using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Application.DTOs;
using EnglishAi.Application.Media;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using EnglishAi.Domain.Exceptions;

namespace EnglishAi.Application.Services;

public sealed class ExamService : IExamTimeoutSweeper
{
    public const int GraceWindowSeconds = 15;
    public const int ExamListeningMaxPlays = 2;

    private static readonly Skill[] CanonicalSkillOrder =
    [
        Skill.Listening,
        Skill.Reading,
        Skill.Writing,
        Skill.Speaking
    ];

    private readonly AiConfigService _aiConfigService;
    private readonly IAiGateway _aiGateway;
    private readonly ICurriculumTopicRepository _topics;
    private readonly IQuestionBankRepository _questionBank;
    private readonly IMediaStorage _mediaStorage;
    private readonly IMediaAssetRepository _mediaAssets;
    private readonly IExamRepository _exams;
    private readonly ISyllabusTemplateRepository _templates;

    public ExamService(
        AiConfigService aiConfigService,
        IAiGateway aiGateway,
        ICurriculumTopicRepository topics,
        IQuestionBankRepository questionBank,
        IMediaStorage mediaStorage,
        IMediaAssetRepository mediaAssets,
        IExamRepository exams,
        ISyllabusTemplateRepository templates)
    {
        _aiConfigService = aiConfigService;
        _aiGateway = aiGateway;
        _topics = topics;
        _questionBank = questionBank;
        _mediaStorage = mediaStorage;
        _mediaAssets = mediaAssets;
        _exams = exams;
        _templates = templates;
    }

    public SuggestedDurationResponse CalculateSuggestedDuration(SuggestedDurationRequest request)
    {
        return SuggestedDurationCalculator.Calculate(
            request.CefrLevel!.Value,
            request.Skills!,
            request.QuestionCountBySkill);
    }

    public async Task<ExamDetailResponse> CreateExamAsync(
        Guid userId,
        CreateExamRequest request,
        CancellationToken ct)
    {
        var cefr = request.CefrLevel!.Value;
        var mode = request.Mode!.Value;
        var distinctTopicIds = request.TopicIds!.Distinct().ToArray();
        var topics = await PracticeHelpers.ResolveAndValidateTopicsAsync(_topics, distinctTopicIds, ct);

        if (request.SyllabusTemplateId.HasValue)
        {
            var tpl = await _templates.GetByIdAsync(request.SyllabusTemplateId.Value, ct);
            if (tpl is null || (!tpl.IsSampleTemplate && tpl.OwnerUserId != userId))
            {
                throw new NotFoundException($"Syllabus template '{request.SyllabusTemplateId.Value}' was not found.");
            }
        }

        var settings = await _aiConfigService.ResolveActiveSettingsAsync(userId, ct);

        var requestedSkillSet = request.Skills!.Distinct().ToHashSet();
        var orderedSkills = CanonicalSkillOrder.Where(requestedSkillSet.Contains).ToList();

        var countsBySkill = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        foreach (var skill in orderedSkills)
        {
            var requestedCount = SuggestedDurationCalculator.LookupCount(skill, request.QuestionCountBySkill);
            var effectiveCount = requestedCount > 0
                ? Math.Min(requestedCount, 25)
                : GetDefaultQuestionCount(skill);
            countsBySkill[skill.ToString()] = effectiveCount;
        }

        var suggested = SuggestedDurationCalculator.Calculate(cefr, orderedSkills, countsBySkill);
        var now = DateTimeOffset.UtcNow;
        var examId = Guid.NewGuid();
        var title = request.Title!.Trim();
        if (title.Length > 250)
        {
            title = title[..250];
        }

        var exam = new Exam
        {
            Id = examId,
            UserId = userId,
            Title = title,
            Mode = mode,
            SyllabusTemplateId = request.SyllabusTemplateId,
            CefrLevel = cefr,
            TopicIdsJson = JsonSerializer.Serialize(distinctTopicIds, PracticeHelpers.JsonOptions),
            SkillsJson = JsonSerializer.Serialize(orderedSkills.Select(s => s.ToString()), PracticeHelpers.JsonOptions),
            SuggestedDurationSec = suggested.SuggestedMinutes * 60,
            ConfiguredDurationSec = request.ConfiguredDurationMinutes!.Value * 60,
            Status = ExamStatus.Draft,
            CreatedAtUtc = now
        };

        var questionDtos = new List<QuestionItemDto>();
        var orderIndex = 0;

        // Pre-fetch all AI and TTS calls across skills in parallel (no DbContext usage here),
        // then persist media assets and assemble ordered exam questions sequentially.
        Task<(ListeningAiResponse AiResult, string Transcript, byte[] AudioBytes)>? listeningTask = null;
        Task<ReadingAiResponse>? readingTask = null;
        Task<WritingPromptAiResponse[]>? writingTask = null;
        Task<SpeakingStartAiResponse[]>? speakingTask = null;

        foreach (var skill in orderedSkills)
        {
            var count = countsBySkill[skill.ToString()];
            switch (skill)
            {
                case Skill.Listening:
                    listeningTask = FetchListeningAiAsync(cefr, topics, count, settings, ct);
                    break;
                case Skill.Reading:
                    readingTask = FetchReadingAiAsync(cefr, topics, count, settings, ct);
                    break;
                case Skill.Writing:
                    writingTask = FetchWritingAiAsync(cefr, topics, count, settings, ct);
                    break;
                case Skill.Speaking:
                    speakingTask = FetchSpeakingAiAsync(cefr, topics, count, settings, ct);
                    break;
            }
        }

        var parallelTasks = new List<Task>(4);
        if (listeningTask is not null) parallelTasks.Add(listeningTask);
        if (readingTask is not null) parallelTasks.Add(readingTask);
        if (writingTask is not null) parallelTasks.Add(writingTask);
        if (speakingTask is not null) parallelTasks.Add(speakingTask);
        if (parallelTasks.Count > 0)
        {
            await Task.WhenAll(parallelTasks);
        }

        foreach (var skill in orderedSkills)
        {
            var count = countsBySkill[skill.ToString()];
            switch (skill)
            {
                case Skill.Listening:
                {
                    var prefetched = await listeningTask!;
                    var generated = await GenerateListeningSectionAsync(
                        userId,
                        examId,
                        cefr,
                        topics,
                        count,
                        prefetched.AiResult,
                        prefetched.Transcript,
                        prefetched.AudioBytes,
                        orderIndex,
                        ct);
                    foreach (var (entity, dto) in generated)
                    {
                        exam.Questions.Add(entity);
                        questionDtos.Add(dto);
                        orderIndex++;
                    }
                    break;
                }
                case Skill.Reading:
                {
                    var prefetched = await readingTask!;
                    var generated = await GenerateReadingSectionAsync(
                        examId,
                        cefr,
                        topics,
                        count,
                        prefetched,
                        orderIndex,
                        ct);
                    foreach (var (entity, dto) in generated)
                    {
                        exam.Questions.Add(entity);
                        questionDtos.Add(dto);
                        orderIndex++;
                    }
                    break;
                }
                case Skill.Writing:
                {
                    var prefetched = await writingTask!;
                    var generated = GenerateWritingSection(
                        examId,
                        cefr,
                        topics,
                        count,
                        prefetched,
                        orderIndex);
                    foreach (var (entity, dto) in generated)
                    {
                        exam.Questions.Add(entity);
                        questionDtos.Add(dto);
                        orderIndex++;
                    }
                    break;
                }
                case Skill.Speaking:
                {
                    var prefetched = await speakingTask!;
                    var generated = GenerateSpeakingSection(
                        examId,
                        topics,
                        count,
                        prefetched,
                        orderIndex);
                    foreach (var (entity, dto) in generated)
                    {
                        exam.Questions.Add(entity);
                        questionDtos.Add(dto);
                        orderIndex++;
                    }
                    break;
                }
            }
        }

        await _exams.AddAsync(exam, ct);
        await _exams.SaveChangesAsync(ct);

        return new ExamDetailResponse(
            ExamId: exam.Id,
            Title: exam.Title,
            Mode: exam.Mode,
            CefrLevel: exam.CefrLevel,
            Status: exam.Status,
            SuggestedDurationMinutes: suggested.SuggestedMinutes,
            ConfiguredDurationMinutes: request.ConfiguredDurationMinutes!.Value,
            Questions: questionDtos,
            StartedAtUtc: exam.StartedAtUtc,
            ExpiresAtUtc: exam.ExpiresAtUtc,
            DraftAnswers: Array.Empty<ExamSavedAnswerDto>());
    }

    public async Task<ExamDetailResponse> GetExamAsync(Guid userId, Guid examId, CancellationToken ct)
    {
        var exam = await _exams.GetByIdWithDetailsAsync(examId, ct);
        if (exam is null || exam.UserId != userId)
        {
            throw new NotFoundException($"Exam '{examId}' was not found.");
        }

        return MapExamDetailResponse(exam);
    }

    public async Task<ExamStartResponse> StartExamAsync(Guid userId, Guid examId, CancellationToken ct)
    {
        var exam = await _exams.GetByIdWithDetailsAsync(examId, ct);
        if (exam is null || exam.UserId != userId)
        {
            throw new NotFoundException($"Exam '{examId}' was not found.");
        }

        if (exam.Status != ExamStatus.Draft)
        {
            throw new ConflictException($"Exam '{examId}' cannot be started because its status is '{exam.Status}'.");
        }

        var now = DateTimeOffset.UtcNow;
        var expiresAt = now.AddSeconds(exam.ConfiguredDurationSec);

        exam.Status = ExamStatus.InProgress;
        exam.StartedAtUtc = now;
        exam.ExpiresAtUtc = expiresAt;

        await _exams.SaveChangesAsync(ct);

        return new ExamStartResponse(exam.Id, now, expiresAt, exam.Status);
    }

    public async Task<ExamDraftResponse> SaveDraftAsync(
        Guid userId,
        Guid examId,
        ExamDraftRequest request,
        CancellationToken ct)
    {
        var exam = await _exams.GetByIdWithDetailsAsync(examId, ct);
        if (exam is null || exam.UserId != userId)
        {
            throw new NotFoundException($"Exam '{examId}' was not found.");
        }

        if (exam.Status != ExamStatus.InProgress)
        {
            throw new ConflictException($"Cannot save draft when exam status is '{exam.Status}'.");
        }

        var now = DateTimeOffset.UtcNow;
        if (exam.ExpiresAtUtc.HasValue && now > exam.ExpiresAtUtc.Value.AddSeconds(GraceWindowSeconds))
        {
            var existingLookup = BuildExistingAnswerLookup(exam);
            await FinalizeAndGradeExamAsync(exam, existingLookup, ExamStatus.TimedOut, allowAi: false, now, ct);
            try
            {
                await _exams.SaveChangesAsync(ct);
            }
            catch (Exception ex) when (IsPersistenceConflictException(ex))
            {
                // Concurrent finalization already completed
            }
            throw new ConflictException("Exam time and 15s grace period have expired. The exam has been finalized as TimedOut.");
        }

        var questionIds = exam.Questions.Select(q => q.Id).ToHashSet();
        var incoming = request.Answers ?? Array.Empty<ExamAnswerInput>();

        foreach (var ans in incoming)
        {
            if (!questionIds.Contains(ans.ExamQuestionId))
            {
                throw new NotFoundException($"Exam question '{ans.ExamQuestionId}' does not belong to exam '{examId}'.");
            }

            if (ans.AudioAssetId.HasValue)
            {
                var asset = await _mediaAssets.GetByIdAsync(ans.AudioAssetId.Value, ct);
                if (asset is null || asset.OwnerUserId != userId)
                {
                    throw new NotFoundException($"Audio asset '{ans.AudioAssetId.Value}' was not found.");
                }
            }
        }

        var existingByQ = exam.Answers.ToDictionary(a => a.ExamQuestionId);
        var toAdd = new List<ExamAnswer>();

        foreach (var input in incoming.GroupBy(a => a.ExamQuestionId).Select(g => g.Last()))
        {
            if (existingByQ.TryGetValue(input.ExamQuestionId, out var existing))
            {
                existing.UserAnswerText = input.AnswerText;
                if (input.AudioAssetId.HasValue)
                {
                    existing.AudioAssetId = input.AudioAssetId;
                }
                existing.AnsweredAtUtc = now;
            }
            else
            {
                var added = new ExamAnswer
                {
                    Id = Guid.NewGuid(),
                    ExamId = exam.Id,
                    ExamQuestionId = input.ExamQuestionId,
                    UserAnswerText = input.AnswerText,
                    AudioAssetId = input.AudioAssetId,
                    AnsweredAtUtc = now
                };
                existingByQ[input.ExamQuestionId] = added;
                toAdd.Add(added);
            }
        }

        if (toAdd.Count > 0)
        {
            await _exams.AddAnswersAsync(toAdd, ct);
        }

        try
        {
            await _exams.SaveChangesAsync(ct);
        }
        catch (Exception ex) when (IsPersistenceConflictException(ex))
        {
            var latest = await _exams.GetByIdWithDetailsAsync(examId, ct);
            if (latest is not null && latest.Status != ExamStatus.InProgress)
            {
                throw new ConflictException($"Cannot save draft when exam status is '{latest.Status}'.");
            }

            throw new ConflictException($"Draft save for exam '{examId}' conflicted with a concurrent update.");
        }
        return new ExamDraftResponse(now);
    }

    public async Task<ExamSpeakingUploadResponse> UploadSpeakingAnswerAsync(
        Guid userId,
        Guid examId,
        string? rawExamQuestionId,
        Stream? audioStream,
        long audioLength,
        string? fileName,
        string? contentType,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(rawExamQuestionId) || !Guid.TryParse(rawExamQuestionId.Trim(), out var examQuestionId))
        {
            throw new ValidationDomainException(
                "A valid examQuestionId UUID is required.",
                new Dictionary<string, string[]>
                {
                    ["examQuestionId"] = ["examQuestionId must be a valid UUID."]
                });
        }

        var exam = await _exams.GetByIdWithDetailsAsync(examId, ct);
        if (exam is null || exam.UserId != userId)
        {
            throw new NotFoundException($"Exam '{examId}' was not found.");
        }

        if (exam.Status != ExamStatus.InProgress)
        {
            throw new ConflictException($"Cannot upload speaking audio when exam status is '{exam.Status}'.");
        }

        var now = DateTimeOffset.UtcNow;
        if (exam.ExpiresAtUtc.HasValue && now > exam.ExpiresAtUtc.Value.AddSeconds(GraceWindowSeconds))
        {
            var existingLookup = BuildExistingAnswerLookup(exam);
            await FinalizeAndGradeExamAsync(exam, existingLookup, ExamStatus.TimedOut, allowAi: false, now, ct);
            try
            {
                await _exams.SaveChangesAsync(ct);
            }
            catch (Exception ex) when (IsPersistenceConflictException(ex))
            {
                // Concurrent finalization already completed
            }
            throw new ConflictException("Exam time and 15s grace period have expired. The exam has been finalized as TimedOut.");
        }

        var question = exam.Questions.FirstOrDefault(q => q.Id == examQuestionId);
        if (question is null)
        {
            throw new NotFoundException($"Exam question '{examQuestionId}' was not found in exam '{examId}'.");
        }

        if (question.Skill != Skill.Speaking)
        {
            throw new ValidationDomainException(
                $"Exam question '{examQuestionId}' is a {question.Skill} question, not Speaking.",
                new Dictionary<string, string[]>
                {
                    ["examQuestionId"] = ["Target question must be a Speaking question."]
                });
        }

        var validatedAudio = await AudioFileValidator.ValidateAsync(
            audioStream,
            audioLength,
            fileName,
            contentType,
            ct);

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
            CreatedAtUtc = now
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
        var pronunciationJson = transcription.Pronunciation is not null
            ? JsonSerializer.Serialize(transcription.Pronunciation, PracticeHelpers.JsonOptions)
            : null;

        var existing = exam.Answers.FirstOrDefault(a => a.ExamQuestionId == examQuestionId);
        if (existing is not null)
        {
            existing.AudioAssetId = assetId;
            existing.Transcript = transcript;
            existing.AiFeedbackJson = pronunciationJson;
            existing.AnsweredAtUtc = now;
        }
        else
        {
            await _exams.AddAnswersAsync(
                [
                    new ExamAnswer
                    {
                        Id = Guid.NewGuid(),
                        ExamId = exam.Id,
                        ExamQuestionId = examQuestionId,
                        AudioAssetId = assetId,
                        Transcript = transcript,
                        AiFeedbackJson = pronunciationJson,
                        AnsweredAtUtc = now
                    }
                ],
                ct);
        }

        try
        {
            await _exams.SaveChangesAsync(ct);
        }
        catch (Exception ex) when (IsPersistenceConflictException(ex))
        {
            var latest = await _exams.GetByIdWithDetailsAsync(examId, ct);
            if (latest is not null && latest.Status != ExamStatus.InProgress)
            {
                throw new ConflictException($"Cannot upload speaking audio when exam status is '{latest.Status}'.");
            }

            throw new ConflictException($"Speaking upload for exam '{examId}' conflicted with a concurrent update.");
        }
        return new ExamSpeakingUploadResponse(assetId, transcript);
    }

    public async Task<ExamSubmitResponse> SubmitExamAsync(
        Guid userId,
        Guid examId,
        ExamSubmitRequest request,
        CancellationToken ct)
    {
        var exam = await _exams.GetByIdWithDetailsAsync(examId, ct);
        if (exam is null || exam.UserId != userId)
        {
            throw new NotFoundException($"Exam '{examId}' was not found.");
        }

        if (exam.Status == ExamStatus.Draft)
        {
            throw new ConflictException($"Exam '{examId}' has not been started yet.");
        }

        if (exam.Status is ExamStatus.Submitted or ExamStatus.TimedOut)
        {
            throw new ConflictException($"Exam '{examId}' has already been finalized with status '{exam.Status}'.");
        }

        var now = DateTimeOffset.UtcNow;
        if (exam.ExpiresAtUtc.HasValue && now > exam.ExpiresAtUtc.Value.AddSeconds(GraceWindowSeconds))
        {
            var existingLookup = BuildExistingAnswerLookup(exam);
            await FinalizeAndGradeExamAsync(exam, existingLookup, ExamStatus.TimedOut, allowAi: false, now, ct);
            try
            {
                await _exams.SaveChangesAsync(ct);
            }
            catch (Exception ex) when (IsPersistenceConflictException(ex))
            {
                // Concurrent finalization already completed
            }
            throw new ConflictException("Exam submission window (including 15s grace period) has expired. The exam has been finalized as TimedOut.");
        }

        var questionIds = exam.Questions.Select(q => q.Id).ToHashSet();
        var incoming = request.Answers ?? Array.Empty<ExamAnswerInput>();
        foreach (var item in incoming)
        {
            if (!questionIds.Contains(item.ExamQuestionId))
            {
                throw new NotFoundException($"Exam question '{item.ExamQuestionId}' does not belong to exam '{examId}'.");
            }

            if (item.AudioAssetId.HasValue)
            {
                var asset = await _mediaAssets.GetByIdAsync(item.AudioAssetId.Value, ct);
                if (asset is null || asset.OwnerUserId != userId)
                {
                    throw new NotFoundException($"Audio asset '{item.AudioAssetId.Value}' was not found.");
                }
            }
        }

        var merged = BuildExistingAnswerLookup(exam);
        foreach (var item in incoming.GroupBy(a => a.ExamQuestionId).Select(g => g.Last()))
        {
            merged.TryGetValue(item.ExamQuestionId, out var prev);
            var nextText = item.AnswerText ?? prev.AnswerText;
            var nextAudioId = item.AudioAssetId ?? prev.AudioAssetId;
            merged[item.ExamQuestionId] = (nextText, nextAudioId, prev.Transcript);
        }

        var finalStatus = request.SubmissionReason == SubmissionReason.Timeout ||
                          (exam.ExpiresAtUtc.HasValue && now > exam.ExpiresAtUtc.Value)
            ? ExamStatus.TimedOut
            : ExamStatus.Submitted;

        var result = await FinalizeAndGradeExamAsync(exam, merged, finalStatus, allowAi: true, now, ct);
        try
        {
            await _exams.SaveChangesAsync(ct);
            return result;
        }
        catch (Exception ex) when (IsPersistenceConflictException(ex))
        {
            var latest = await _exams.GetByIdWithDetailsAsync(examId, ct);
            if (latest is not null && latest.Status is ExamStatus.Submitted or ExamStatus.TimedOut)
            {
                throw new ConflictException($"Exam '{examId}' has already been finalized with status '{latest.Status}'.");
            }

            throw new ConflictException($"Exam '{examId}' submission conflicted with a concurrent update.");
        }
    }

    public async Task<int> SweepExpiredExamsAsync(CancellationToken ct)
    {
        var graceCutoffUtc = DateTimeOffset.UtcNow.AddSeconds(-GraceWindowSeconds);
        var expiredExams = await _exams.GetExpiredInProgressAsync(graceCutoffUtc, batchSize: 50, ct);
        if (expiredExams.Count == 0)
        {
            return 0;
        }

        var finalizedCount = 0;
        var now = DateTimeOffset.UtcNow;

        foreach (var exam in expiredExams)
        {
            ct.ThrowIfCancellationRequested();

            if (exam.Status != ExamStatus.InProgress)
            {
                continue;
            }

            try
            {
                var existing = BuildExistingAnswerLookup(exam);
                await FinalizeAndGradeExamAsync(exam, existing, ExamStatus.TimedOut, allowAi: false, now, ct);
                await _exams.SaveChangesAsync(ct);
                finalizedCount++;
            }
            catch (Exception ex) when (IsPersistenceConflictException(ex))
            {
                // Ignore concurrency contention when a concurrent Submit request finalized first
            }
        }

        return finalizedCount;
    }

    private static bool IsPersistenceConflictException(Exception ex)
    {
        for (var cur = ex; cur is not null; cur = cur.InnerException)
        {
            var typeName = cur.GetType().Name;
            if (typeName is "DbUpdateException" or "DbUpdateConcurrencyException")
            {
                return true;
            }
        }

        return false;
    }

    internal static ExamDetailResponse MapExamDetailResponse(Exam exam)
    {
        var questions = exam.Questions
            .OrderBy(q => q.OrderIndex)
            .Select(q =>
            {
                var snap = DeserializeSnapshot(q.SnapshotJson);
                var audioUrl = snap.AudioAssetId.HasValue ? $"/api/media/audio/{snap.AudioAssetId.Value}" : null;
                int? maxPlays = q.Skill == Skill.Listening
                    ? (snap.MaxPlays ?? ExamListeningMaxPlays)
                    : snap.MaxPlays;

                return new QuestionItemDto(
                    Id: q.Id,
                    Skill: q.Skill,
                    QuestionType: snap.QuestionType,
                    Prompt: snap.Prompt,
                    Passage: snap.Passage,
                    AudioUrl: audioUrl,
                    MaxPlays: maxPlays,
                    Options: snap.Options ?? Array.Empty<string>());
            })
            .ToList();

        var drafts = exam.Answers
            .Select(a => new ExamSavedAnswerDto(a.ExamQuestionId, a.UserAnswerText, a.AudioAssetId, a.Transcript))
            .ToList();

        return new ExamDetailResponse(
            ExamId: exam.Id,
            Title: exam.Title,
            Mode: exam.Mode,
            CefrLevel: exam.CefrLevel,
            Status: exam.Status,
            SuggestedDurationMinutes: Math.Max(5, (int)Math.Ceiling(exam.SuggestedDurationSec / 60.0)),
            ConfiguredDurationMinutes: Math.Max(5, (int)Math.Ceiling(exam.ConfiguredDurationSec / 60.0)),
            Questions: questions,
            StartedAtUtc: exam.StartedAtUtc,
            ExpiresAtUtc: exam.ExpiresAtUtc,
            DraftAnswers: drafts);
    }

    private async Task<(ListeningAiResponse AiResult, string Transcript, byte[] AudioBytes)> FetchListeningAiAsync(
        CefrLevel cefr,
        IReadOnlyList<CurriculumTopic> topics,
        int count,
        AiConnectionSettings settings,
        CancellationToken ct)
    {
        var topicSummary = PracticeHelpers.BuildTopicSummary(topics);
        var systemPrompt =
            "You are a CEFR-calibrated English listening assessment author. Return strict JSON only.";
        var userPrompt =
            $"marker=listening\n" +
            $"CEFR level: {cefr}\n" +
            $"questionCount={count}\n" +
            $"topic={topicSummary}\n" +
            $"Generate an English listening transcript and exactly {count} listening questions (Mcq or GapFill).\n" +
            PracticeHelpers.BuildComprehensionRigorGuidance(cefr, "Listening") +
            "Return JSON matching: " +
            "{\"title\":\"string\",\"transcript\":\"string\",\"questions\":[{\"type\":\"Mcq|GapFill\",\"prompt\":\"string\",\"options\":[\"string\"],\"correctAnswer\":\"string\",\"explanation\":\"string\"}]}.";

        var aiResult = await _aiGateway.CompleteJsonAsync<ListeningAiResponse>(settings, systemPrompt, userPrompt, ct);
        var transcript = string.IsNullOrWhiteSpace(aiResult.Transcript)
            ? $"Speaker A: Welcome to the {cefr} listening section covering {topicSummary}."
            : aiResult.Transcript.Trim();

        var audioBytes = await _aiGateway.SynthesizeSpeechAsync(settings, transcript, "alloy", ct);
        if (audioBytes.Length == 0)
        {
            throw new UpstreamAiException("TTS provider returned an empty audio payload for exam listening section.");
        }

        return (aiResult, transcript, audioBytes);
    }

    private async Task<List<(ExamQuestion Entity, QuestionItemDto Dto)>> GenerateListeningSectionAsync(
        Guid userId,
        Guid examId,
        CefrLevel cefr,
        IReadOnlyList<CurriculumTopic> topics,
        int count,
        ListeningAiResponse aiResult,
        string transcript,
        byte[] audioBytes,
        int startOrderIndex,
        CancellationToken ct)
    {
        var (ext, mimeType) = PracticeHelpers.DetectSynthesizedAudioFormat(audioBytes);
        var assetId = Guid.NewGuid();
        var storagePath = await _mediaStorage.SaveAsync(userId, assetId, ext, audioBytes, ct);
        await _mediaAssets.AddAsync(new MediaAsset
        {
            Id = assetId,
            OwnerUserId = userId,
            Kind = MediaAssetKind.TtsListening,
            StoragePath = storagePath,
            OriginalName = $"exam-listening-{assetId:N}{ext}",
            MimeType = mimeType,
            SizeBytes = audioBytes.Length,
            CreatedAtUtc = DateTimeOffset.UtcNow
        }, ct);
        await _mediaAssets.SaveChangesAsync(ct);

        var audioUrl = $"/api/media/audio/{assetId}";
        var items = new List<ExamQuestionSnapshot>(count);
        var bankIds = new List<Guid?>(count);

        if (aiResult.Questions is not null)
        {
            foreach (var q in aiResult.Questions)
            {
                if (items.Count >= count) break;
                if (string.IsNullOrWhiteSpace(q.Prompt)) continue;
                var options = q.Options?.Where(o => !string.IsNullOrWhiteSpace(o)).ToArray() ?? Array.Empty<string>();
                var correct = string.IsNullOrWhiteSpace(q.CorrectAnswer)
                    ? (options.FirstOrDefault() ?? "answer")
                    : q.CorrectAnswer.Trim();

                items.Add(new ExamQuestionSnapshot
                {
                    QuestionType = PracticeHelpers.NormalizeQuestionType(q.Type, "Mcq"),
                    Prompt = q.Prompt.Trim(),
                    Transcript = transcript,
                    AudioAssetId = assetId,
                    MaxPlays = ExamListeningMaxPlays,
                    AudioGroupId = $"listening-{examId:N}",
                    Options = options,
                    AcceptedAnswers = [correct],
                    CorrectAnswer = correct,
                    Explanation = q.Explanation?.Trim() ?? string.Empty
                });
                bankIds.Add(null);
            }
        }

        if (items.Count < count)
        {
            var topicIds = topics.Select(t => t.Id).ToArray();
            var bankItems = await _questionBank.QueryAsync(Skill.Listening, cefr, null, topicIds, count - items.Count, ct);
            foreach (var bankItem in bankItems)
            {
                if (items.Count >= count) break;
                var options = PracticeHelpers.ParseStringList(bankItem.OptionsJson);
                var correct = bankItem.CorrectAnswer ?? options.FirstOrDefault() ?? "answer";
                items.Add(new ExamQuestionSnapshot
                {
                    QuestionType = bankItem.QuestionType.ToString(),
                    Prompt = bankItem.PromptText,
                    Transcript = transcript,
                    AudioAssetId = assetId,
                    MaxPlays = ExamListeningMaxPlays,
                    AudioGroupId = $"listening-{examId:N}",
                    Options = options,
                    AcceptedAnswers = [correct],
                    CorrectAnswer = correct,
                    Explanation = bankItem.Explanation ?? string.Empty
                });
                bankIds.Add(bankItem.Id);
            }
        }

        var padIndex = 0;
        while (items.Count < count)
        {
            if (items.Count > 0)
            {
                var baseSnap = items[padIndex % items.Count];
                items.Add(new ExamQuestionSnapshot
                {
                    QuestionType = baseSnap.QuestionType,
                    Prompt = $"Q{items.Count + 1}: {baseSnap.Prompt}",
                    Transcript = transcript,
                    AudioAssetId = assetId,
                    MaxPlays = ExamListeningMaxPlays,
                    AudioGroupId = baseSnap.AudioGroupId,
                    Options = baseSnap.Options,
                    AcceptedAnswers = baseSnap.AcceptedAnswers,
                    CorrectAnswer = baseSnap.CorrectAnswer,
                    Explanation = baseSnap.Explanation
                });
                bankIds.Add(null);
                padIndex++;
            }
            else
            {
                items.Add(new ExamQuestionSnapshot
                {
                    QuestionType = "Mcq",
                    Prompt = $"[{cefr}] What is the main subject of the recording?",
                    Transcript = transcript,
                    AudioAssetId = assetId,
                    MaxPlays = ExamListeningMaxPlays,
                    AudioGroupId = $"listening-{examId:N}",
                    Options = ["Everyday communication", "Space exploration", "Deep-sea diving"],
                    AcceptedAnswers = ["Everyday communication"],
                    CorrectAnswer = "Everyday communication",
                    Explanation = "The recording focuses on everyday English communication."
                });
                bankIds.Add(null);
            }
        }

        var result = new List<(ExamQuestion, QuestionItemDto)>(count);
        for (var i = 0; i < count; i++)
        {
            var snap = items[i];
            if (topics.Count > 0)
            {
                var topic = topics[i % topics.Count];
                snap.TopicId = topic.Id;
                snap.TopicTitle = topic.Title;
            }

            var qId = Guid.NewGuid();
            var entity = new ExamQuestion
            {
                Id = qId,
                ExamId = examId,
                Skill = Skill.Listening,
                OrderIndex = startOrderIndex + i,
                QuestionBankId = bankIds[i],
                SnapshotJson = JsonSerializer.Serialize(snap, PracticeHelpers.JsonOptions)
            };
            var dto = new QuestionItemDto(
                Id: qId,
                Skill: Skill.Listening,
                QuestionType: snap.QuestionType,
                Prompt: snap.Prompt,
                Passage: null,
                AudioUrl: audioUrl,
                MaxPlays: ExamListeningMaxPlays,
                Options: snap.Options);
            result.Add((entity, dto));
        }

        return result;
    }

    private Task<ReadingAiResponse> FetchReadingAiAsync(
        CefrLevel cefr,
        IReadOnlyList<CurriculumTopic> topics,
        int count,
        AiConnectionSettings settings,
        CancellationToken ct)
    {
        var topicSummary = PracticeHelpers.BuildTopicSummary(topics);
        var systemPrompt =
            "You are a CEFR-calibrated English reading assessment author. Return strict JSON only.";
        var userPrompt =
            $"marker=reading\n" +
            $"CEFR level: {cefr}\n" +
            $"subMode=Comprehension\n" +
            $"questionCount={count}\n" +
            $"topic={topicSummary}\n" +
            $"Generate an English reading passage and exactly {count} reading questions.\n" +
            PracticeHelpers.BuildComprehensionRigorGuidance(cefr, "Reading") +
            "Return JSON matching: " +
            "{\"title\":\"string\",\"passage\":\"string\",\"questions\":[{\"type\":\"Mcq|OpenCloze|Matching\",\"prompt\":\"string\",\"options\":[\"string\"],\"acceptedAnswers\":[\"string\"],\"correctAnswer\":\"string\",\"explanation\":\"string\"}]}.";

        return _aiGateway.CompleteJsonAsync<ReadingAiResponse>(settings, systemPrompt, userPrompt, ct);
    }

    private async Task<List<(ExamQuestion Entity, QuestionItemDto Dto)>> GenerateReadingSectionAsync(
        Guid examId,
        CefrLevel cefr,
        IReadOnlyList<CurriculumTopic> topics,
        int count,
        ReadingAiResponse aiResult,
        int startOrderIndex,
        CancellationToken ct)
    {
        var topicSummary = PracticeHelpers.BuildTopicSummary(topics);
        var passage = string.IsNullOrWhiteSpace(aiResult.Passage)
            ? $"This {cefr} reading passage focuses on {topicSummary}."
            : aiResult.Passage.Trim();

        var items = new List<ExamQuestionSnapshot>(count);
        var bankIds = new List<Guid?>(count);

        if (aiResult.Questions is not null)
        {
            foreach (var q in aiResult.Questions)
            {
                if (items.Count >= count) break;
                if (string.IsNullOrWhiteSpace(q.Prompt)) continue;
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
                    accepted = [correct];
                }

                items.Add(new ExamQuestionSnapshot
                {
                    QuestionType = PracticeHelpers.NormalizeQuestionType(q.Type, "Mcq"),
                    Prompt = q.Prompt.Trim(),
                    Passage = passage,
                    SubMode = "Comprehension",
                    Options = options,
                    AcceptedAnswers = accepted,
                    CorrectAnswer = correct,
                    Explanation = q.Explanation?.Trim() ?? string.Empty
                });
                bankIds.Add(null);
            }
        }

        if (items.Count < count)
        {
            var topicIds = topics.Select(t => t.Id).ToArray();
            var bankItems = await _questionBank.QueryAsync(Skill.Reading, cefr, QuestionSubMode.Comprehension, topicIds, count - items.Count, ct);
            foreach (var bankItem in bankItems)
            {
                if (items.Count >= count) break;
                var options = PracticeHelpers.ParseStringList(bankItem.OptionsJson);
                var correct = bankItem.CorrectAnswer ?? options.FirstOrDefault() ?? "answer";
                items.Add(new ExamQuestionSnapshot
                {
                    QuestionType = bankItem.QuestionType.ToString(),
                    Prompt = bankItem.PromptText,
                    Passage = passage,
                    SubMode = "Comprehension",
                    Options = options,
                    AcceptedAnswers = [correct],
                    CorrectAnswer = correct,
                    Explanation = bankItem.Explanation ?? string.Empty
                });
                bankIds.Add(bankItem.Id);
            }
        }

        var padIndex = 0;
        while (items.Count < count)
        {
            if (items.Count > 0)
            {
                var baseSnap = items[padIndex % items.Count];
                items.Add(new ExamQuestionSnapshot
                {
                    QuestionType = baseSnap.QuestionType,
                    Prompt = $"Q{items.Count + 1}: {baseSnap.Prompt}",
                    Passage = passage,
                    SubMode = baseSnap.SubMode,
                    Options = baseSnap.Options,
                    AcceptedAnswers = baseSnap.AcceptedAnswers,
                    CorrectAnswer = baseSnap.CorrectAnswer,
                    Explanation = baseSnap.Explanation
                });
                bankIds.Add(null);
                padIndex++;
            }
            else
            {
                items.Add(new ExamQuestionSnapshot
                {
                    QuestionType = "Mcq",
                    Prompt = $"[{cefr}] Select the most accurate statement about the passage.",
                    Passage = passage,
                    SubMode = "Comprehension",
                    Options = ["Option A", "Option B", "Option C"],
                    AcceptedAnswers = ["Option A"],
                    CorrectAnswer = "Option A",
                    Explanation = "Option A matches the reading passage."
                });
                bankIds.Add(null);
            }
        }

        var result = new List<(ExamQuestion, QuestionItemDto)>(count);
        for (var i = 0; i < count; i++)
        {
            var snap = items[i];
            if (topics.Count > 0)
            {
                var topic = topics[i % topics.Count];
                snap.TopicId = topic.Id;
                snap.TopicTitle = topic.Title;
            }

            var qId = Guid.NewGuid();
            var entity = new ExamQuestion
            {
                Id = qId,
                ExamId = examId,
                Skill = Skill.Reading,
                OrderIndex = startOrderIndex + i,
                QuestionBankId = bankIds[i],
                SnapshotJson = JsonSerializer.Serialize(snap, PracticeHelpers.JsonOptions)
            };
            var dto = new QuestionItemDto(
                Id: qId,
                Skill: Skill.Reading,
                QuestionType: snap.QuestionType,
                Prompt: snap.Prompt,
                Passage: snap.Passage,
                AudioUrl: null,
                MaxPlays: null,
                Options: snap.Options);
            result.Add((entity, dto));
        }

        return result;
    }

    private Task<WritingPromptAiResponse[]> FetchWritingAiAsync(
        CefrLevel cefr,
        IReadOnlyList<CurriculumTopic> topics,
        int count,
        AiConnectionSettings settings,
        CancellationToken ct)
    {
        var tasks = Enumerable.Range(0, count).Select(i =>
        {
            var topic = topics.Count > 0 ? topics[i % topics.Count] : null;
            var topicTitle = topic?.Title ?? "everyday English communication";

            var systemPrompt = "You are a Cambridge-certified English writing task designer. Return strict JSON only.";
            var userPrompt =
                $"marker=writing_prompt\n" +
                $"CEFR level: {cefr}\n" +
                $"topic={topicTitle}\n" +
                "Generate a CEFR-calibrated writing prompt. Return JSON: " +
                "{\"taskType\":\"GuidedEmail|Story|Email|Article|Essay|Report\",\"promptText\":\"string\",\"minWords\":25,\"maxWords\":150,\"checklistHints\":[\"string\"]}.";

            return _aiGateway.CompleteJsonAsync<WritingPromptAiResponse>(settings, systemPrompt, userPrompt, ct);
        });

        return Task.WhenAll(tasks);
    }

    private static List<(ExamQuestion Entity, QuestionItemDto Dto)> GenerateWritingSection(
        Guid examId,
        CefrLevel cefr,
        IReadOnlyList<CurriculumTopic> topics,
        int count,
        WritingPromptAiResponse[] aiPrompts,
        int startOrderIndex)
    {
        var result = new List<(ExamQuestion, QuestionItemDto)>(count);
        for (var i = 0; i < count; i++)
        {
            var topic = topics.Count > 0 ? topics[i % topics.Count] : null;
            var topicTitle = topic?.Title ?? "everyday English communication";
            var aiPrompt = aiPrompts[i];
            var (defaultTaskType, defaultMinWords, defaultMaxWords) = WritingPracticeService.GetCefrTargets(cefr, null);
            var taskType = string.IsNullOrWhiteSpace(aiPrompt.TaskType) ? defaultTaskType : aiPrompt.TaskType.Trim();
            var minWords = aiPrompt.MinWords is > 0 ? aiPrompt.MinWords.Value : defaultMinWords;
            var maxWords = aiPrompt.MaxWords is > 0 && aiPrompt.MaxWords.Value >= minWords
                ? aiPrompt.MaxWords.Value
                : Math.Max(defaultMaxWords, minWords + 20);
            var promptText = string.IsNullOrWhiteSpace(aiPrompt.PromptText)
                ? $"Write a {cefr} {taskType} about {topicTitle}."
                : aiPrompt.PromptText.Trim();

            var snap = new ExamQuestionSnapshot
            {
                QuestionType = "WritingPrompt",
                Prompt = promptText,
                SubMode = taskType,
                MinWords = minWords,
                MaxWords = maxWords,
                ChecklistHints = aiPrompt.ChecklistHints?.Where(h => !string.IsNullOrWhiteSpace(h)).ToArray(),
                TopicId = topic?.Id,
                TopicTitle = topicTitle
            };

            var qId = Guid.NewGuid();
            var entity = new ExamQuestion
            {
                Id = qId,
                ExamId = examId,
                Skill = Skill.Writing,
                OrderIndex = startOrderIndex + i,
                SnapshotJson = JsonSerializer.Serialize(snap, PracticeHelpers.JsonOptions)
            };
            var dto = new QuestionItemDto(
                Id: qId,
                Skill: Skill.Writing,
                QuestionType: snap.QuestionType,
                Prompt: snap.Prompt,
                Passage: null,
                AudioUrl: null,
                MaxPlays: null,
                Options: Array.Empty<string>());
            result.Add((entity, dto));
        }

        return result;
    }

    private Task<SpeakingStartAiResponse[]> FetchSpeakingAiAsync(
        CefrLevel cefr,
        IReadOnlyList<CurriculumTopic> topics,
        int count,
        AiConnectionSettings settings,
        CancellationToken ct)
    {
        var tasks = Enumerable.Range(0, count).Select(i =>
        {
            var topic = topics.Count > 0 ? topics[i % topics.Count] : null;
            var topicTitle = topic?.Title ?? "everyday communication";

            var systemPrompt = "You are a supportive Cambridge-style English speaking examiner. Return strict JSON only.";
            var userPrompt =
                $"marker=speaking_dialogue_start\n" +
                $"CEFR level: {cefr}\n" +
                $"topic={topicTitle}\n" +
                "Generate a CEFR-calibrated speaking prompt. Return JSON: {\"examinerQuestion\":\"string\"}.";

            return _aiGateway.CompleteJsonAsync<SpeakingStartAiResponse>(settings, systemPrompt, userPrompt, ct);
        });

        return Task.WhenAll(tasks);
    }

    private static List<(ExamQuestion Entity, QuestionItemDto Dto)> GenerateSpeakingSection(
        Guid examId,
        IReadOnlyList<CurriculumTopic> topics,
        int count,
        SpeakingStartAiResponse[] aiStarts,
        int startOrderIndex)
    {
        var result = new List<(ExamQuestion, QuestionItemDto)>(count);
        for (var i = 0; i < count; i++)
        {
            var topic = topics.Count > 0 ? topics[i % topics.Count] : null;
            var topicTitle = topic?.Title ?? "everyday communication";
            var aiStart = aiStarts[i];
            var promptText = string.IsNullOrWhiteSpace(aiStart.ExaminerQuestion)
                ? $"Talk about {topicTitle} and share a personal example."
                : aiStart.ExaminerQuestion.Trim();

            var snap = new ExamQuestionSnapshot
            {
                QuestionType = "SpeakingPrompt",
                Prompt = promptText,
                TopicId = topic?.Id,
                TopicTitle = topicTitle
            };

            var qId = Guid.NewGuid();
            var entity = new ExamQuestion
            {
                Id = qId,
                ExamId = examId,
                Skill = Skill.Speaking,
                OrderIndex = startOrderIndex + i,
                SnapshotJson = JsonSerializer.Serialize(snap, PracticeHelpers.JsonOptions)
            };
            var dto = new QuestionItemDto(
                Id: qId,
                Skill: Skill.Speaking,
                QuestionType: snap.QuestionType,
                Prompt: snap.Prompt,
                Passage: null,
                AudioUrl: null,
                MaxPlays: null,
                Options: Array.Empty<string>());
            result.Add((entity, dto));
        }

        return result;
    }

    private async Task<ExamSubmitResponse> FinalizeAndGradeExamAsync(
        Exam exam,
        Dictionary<Guid, (string? AnswerText, Guid? AudioAssetId, string? Transcript)> answerLookup,
        ExamStatus finalStatus,
        bool allowAi,
        DateTimeOffset now,
        CancellationToken ct)
    {
        AiConnectionSettings? settings = null;
        if (allowAi)
        {
            try
            {
                settings = await _aiConfigService.ResolveActiveSettingsAsync(exam.UserId, ct);
            }
            catch (ValidationDomainException)
            {
                settings = null;
            }
        }

        var existingByQ = exam.Answers.ToDictionary(a => a.ExamQuestionId);
        var toAdd = new List<ExamAnswer>();
        var feedbacks = new List<QuestionFeedbackDto>(exam.Questions.Count);

        var skillTotals = new Dictionary<Skill, (decimal Earned, decimal Max)>();

        foreach (var q in exam.Questions.OrderBy(x => x.OrderIndex))
        {
            var snap = DeserializeSnapshot(q.SnapshotJson);
            answerLookup.TryGetValue(q.Id, out var supplied);

            var userText = supplied.AnswerText;
            var audioAssetId = supplied.AudioAssetId;
            var transcript = supplied.Transcript;

            bool isCorrect;
            decimal qScore;
            decimal qMax;
            string feedbackText;
            string? aiFeedbackJson;

            if (q.Skill is Skill.Listening or Skill.Reading)
            {
                qMax = 1m;
                var hasAnswer = !string.IsNullOrWhiteSpace(userText);
                isCorrect = hasAnswer && PracticeHelpers.IsAnswerMatch(userText, snap.CorrectAnswer, snap.AcceptedAnswers);
                qScore = isCorrect ? 1m : 0m;

                var explanation = !string.IsNullOrWhiteSpace(snap.Explanation)
                    ? snap.Explanation
                    : $"The expected answer is '{snap.CorrectAnswer}'.";

                feedbackText = !hasAnswer
                    ? $"No answer provided. {explanation}"
                    : isCorrect
                        ? $"Correct. {explanation}"
                        : $"Incorrect. {explanation}";

                aiFeedbackJson = JsonSerializer.Serialize(new { feedback = feedbackText }, PracticeHelpers.JsonOptions);
            }
            else if (q.Skill == Skill.Writing)
            {
                qMax = 20m;
                if (string.IsNullOrWhiteSpace(userText))
                {
                    qScore = 0m;
                    isCorrect = false;
                    feedbackText = "No written response submitted (0/20).";
                    aiFeedbackJson = JsonSerializer.Serialize(new { feedback = feedbackText, score = 0 }, PracticeHelpers.JsonOptions);
                }
                else
                {
                    var trimmed = userText.Trim();
                    var wordCount = WritingPracticeService.CountWords(trimmed);
                    var (wScore, wFeedback, wJson) = await EvaluateWritingAnswerAsync(
                        exam.CefrLevel,
                        snap,
                        trimmed,
                        wordCount,
                        settings,
                        ct);
                    qScore = wScore;
                    isCorrect = qScore >= 10m;
                    feedbackText = wFeedback;
                    aiFeedbackJson = wJson;
                }
            }
            else // Speaking
            {
                qMax = 5m;
                var effectiveSpeech = !string.IsNullOrWhiteSpace(transcript)
                    ? transcript.Trim()
                    : !string.IsNullOrWhiteSpace(userText)
                        ? userText.Trim()
                        : null;

                if (effectiveSpeech is null && !audioAssetId.HasValue)
                {
                    qScore = 0m;
                    isCorrect = false;
                    feedbackText = "No speaking response submitted (0/5).";
                    aiFeedbackJson = JsonSerializer.Serialize(new { feedback = feedbackText, score = 0 }, PracticeHelpers.JsonOptions);
                }
                else
                {
                    var textForEval = effectiveSpeech ?? "Spoken audio response submitted.";
                    PronunciationAssessmentMetrics? cachedPronunciation = null;
                    if (existingByQ.TryGetValue(q.Id, out var preAns) &&
                        !string.IsNullOrWhiteSpace(preAns.AiFeedbackJson))
                    {
                        try
                        {
                            var parsed = JsonSerializer.Deserialize<PronunciationAssessmentMetrics>(
                                preAns.AiFeedbackJson,
                                PracticeHelpers.JsonOptions);
                            if (parsed is not null && !string.IsNullOrWhiteSpace(parsed.Source))
                            {
                                cachedPronunciation = parsed;
                            }
                        }
                        catch (JsonException)
                        {
                            // Ignore non-pronunciation JSON
                        }
                    }

                    var (sScore, sFeedback, sJson) = await EvaluateSpeakingAnswerAsync(
                        exam.CefrLevel,
                        snap,
                        textForEval,
                        cachedPronunciation,
                        settings,
                        ct);
                    qScore = sScore;
                    isCorrect = qScore >= 2.5m;
                    feedbackText = sFeedback;
                    aiFeedbackJson = sJson;
                }
            }

            if (skillTotals.TryGetValue(q.Skill, out var cur))
            {
                skillTotals[q.Skill] = (cur.Earned + qScore, cur.Max + qMax);
            }
            else
            {
                skillTotals[q.Skill] = (qScore, qMax);
            }

            feedbacks.Add(new QuestionFeedbackDto(
                QuestionId: q.Id,
                UserAnswer: !string.IsNullOrWhiteSpace(userText) ? userText : transcript,
                CorrectAnswer: snap.CorrectAnswer,
                IsCorrect: isCorrect,
                Feedback: feedbackText));

            if (existingByQ.TryGetValue(q.Id, out var existingAns))
            {
                existingAns.UserAnswerText = userText;
                existingAns.AudioAssetId = audioAssetId;
                existingAns.Transcript = transcript;
                existingAns.IsCorrect = isCorrect;
                existingAns.Score = qScore;
                existingAns.MaxScore = qMax;
                existingAns.AiFeedbackJson = aiFeedbackJson;
                existingAns.AnsweredAtUtc = now;
            }
            else
            {
                var added = new ExamAnswer
                {
                    Id = Guid.NewGuid(),
                    ExamId = exam.Id,
                    ExamQuestionId = q.Id,
                    UserAnswerText = userText,
                    AudioAssetId = audioAssetId,
                    Transcript = transcript,
                    IsCorrect = isCorrect,
                    Score = qScore,
                    MaxScore = qMax,
                    AiFeedbackJson = aiFeedbackJson,
                    AnsweredAtUtc = now
                };
                existingByQ[q.Id] = added;
                toAdd.Add(added);
            }
        }

        if (toAdd.Count > 0)
        {
            await _exams.AddAnswersAsync(toAdd, ct);
        }

        var skillBreakdown = new Dictionary<string, decimal>(StringComparer.Ordinal);
        foreach (var skill in CanonicalSkillOrder)
        {
            if (skillTotals.TryGetValue(skill, out var totals))
            {
                var pct = totals.Max > 0 ? Math.Round(totals.Earned / totals.Max * 100m, 2) : 0m;
                skillBreakdown[skill.ToString()] = pct;
            }
        }

        var totalScore = skillBreakdown.Count > 0
            ? Math.Round(skillBreakdown.Values.Average(), 2)
            : 0m;
        const decimal maxScore = 100m;

        var statusLabel = finalStatus == ExamStatus.TimedOut
            ? "Exam timed out and was finalized from saved responses."
            : "Exam submitted and graded successfully.";
        var breakdownText = string.Join(", ", skillBreakdown.Select(kvp => $"{kvp.Key}: {kvp.Value:0.##}%"));
        var overallFeedback = $"{statusLabel} Composite score: {totalScore:0.##}/{maxScore:0.##} ({breakdownText}).";

        exam.Status = finalStatus;
        exam.SubmittedAtUtc = now;
        exam.TotalScore = totalScore;
        exam.MaxScore = maxScore;
        exam.OverallFeedbackJson = JsonSerializer.Serialize(
            new
            {
                overallFeedback,
                skillBreakdown
            },
            PracticeHelpers.JsonOptions);

        return new ExamSubmitResponse(
            ExamId: exam.Id,
            Status: exam.Status,
            TotalScore: totalScore,
            MaxScore: maxScore,
            SkillBreakdown: skillBreakdown,
            PerQuestionFeedback: feedbacks,
            OverallFeedback: overallFeedback);
    }

    private async Task<(decimal Score, string Feedback, string Json)> EvaluateWritingAnswerAsync(
        CefrLevel cefr,
        ExamQuestionSnapshot snap,
        string essayText,
        int wordCount,
        AiConnectionSettings? settings,
        CancellationToken ct)
    {
        if (settings is not null)
        {
            try
            {
                var systemPrompt = "You are a Cambridge-certified English writing examiner. Return strict JSON only.";
                var userPrompt =
                    $"marker=writing_eval\n" +
                    $"CEFR level: {cefr}\n" +
                    $"taskType={snap.SubMode ?? "Email"}\n" +
                    $"minWords={snap.MinWords ?? 25}\n" +
                    $"maxWords={snap.MaxWords ?? 150}\n" +
                    $"wordCount={wordCount}\n" +
                    $"Prompt: {snap.Prompt}\n" +
                    $"Essay:\n{essayText}\n" +
                    "Return JSON with scores (content, communicativeAchievement, organisation, language, total out of 20), overallFeedback, corrections, improvementTips.";

                var eval = await _aiGateway.CompleteJsonAsync<WritingEvalAiResponse>(settings, systemPrompt, userPrompt, ct);
                var c = Clamp05(eval.Scores, "content", 4);
                var ca = Clamp05(eval.Scores, "communicativeAchievement", 4);
                var o = Clamp05(eval.Scores, "organisation", 4);
                var l = Clamp05(eval.Scores, "language", 4);
                var total = Math.Clamp((decimal)(c + ca + o + l), 0m, 20m);
                var fb = string.IsNullOrWhiteSpace(eval.OverallFeedback)
                    ? $"Evaluated writing response ({total:0.#}/20)."
                    : eval.OverallFeedback.Trim();
                var json = JsonSerializer.Serialize(new { scores = eval.Scores, feedback = fb }, PracticeHelpers.JsonOptions);
                return (total, fb, json);
            }
            catch (Exception ex) when (ex is UpstreamAiException or ValidationDomainException)
            {
                // Deterministic fallback if AI unavailable during exam submit
            }
        }

        var minTarget = Math.Max(10, snap.MinWords ?? 25);
        var ratio = Math.Clamp((double)wordCount / minTarget, 0.25, 1.0);
        var fallbackScore = Math.Round((decimal)(ratio * 16.0), 1);
        var fallbackFb = $"Writing evaluated offline ({fallbackScore:0.#}/20, {wordCount} words).";
        var fallbackJson = JsonSerializer.Serialize(new { feedback = fallbackFb, score = fallbackScore }, PracticeHelpers.JsonOptions);
        return (fallbackScore, fallbackFb, fallbackJson);
    }

    private async Task<(decimal Score, string Feedback, string Json)> EvaluateSpeakingAnswerAsync(
        CefrLevel cefr,
        ExamQuestionSnapshot snap,
        string transcript,
        PronunciationAssessmentMetrics? pronunciation,
        AiConnectionSettings? settings,
        CancellationToken ct)
    {
        if (settings is not null)
        {
            try
            {
                var pronunciationSection = PronunciationPromptFormatter.FormatSection(pronunciation);
                var systemPrompt = "You are a Cambridge-certified English speaking examiner. Return strict JSON only.";
                var userPrompt =
                    $"marker=speaking_monologue\n" +
                    $"CEFR level: {cefr}\n" +
                    $"topic={snap.TopicTitle ?? "general speaking"}\n" +
                    $"Prompt: {snap.Prompt}\n" +
                    $"Learner transcript: {transcript}\n" +
                    pronunciationSection +
                    "Return JSON with scores (0-5 scale, overallBand) and feedback.";

                var eval = await _aiGateway.CompleteJsonAsync<SpeakingEvalAiResponse>(settings, systemPrompt, userPrompt, ct);
                var band = eval.Scores is not null && eval.Scores.TryGetValue("overallBand", out var ob)
                    ? Math.Clamp((decimal)ob, 0m, 5m)
                    : 4.0m;
                var fb = string.IsNullOrWhiteSpace(eval.Feedback)
                    ? $"Speaking response evaluated ({band:0.#}/5)."
                    : eval.Feedback.Trim();
                var json = JsonSerializer.Serialize(new { scores = eval.Scores, feedback = fb }, PracticeHelpers.JsonOptions);
                return (band, fb, json);
            }
            catch (Exception ex) when (ex is UpstreamAiException or ValidationDomainException)
            {
                // Deterministic fallback
            }
        }

        var fallbackBand = transcript.Length >= 15 ? 3.5m : 2.5m;
        var fallbackFb = $"Speaking response recorded and evaluated ({fallbackBand:0.#}/5).";
        var fallbackJson = JsonSerializer.Serialize(new { feedback = fallbackFb, score = fallbackBand }, PracticeHelpers.JsonOptions);
        return (fallbackBand, fallbackFb, fallbackJson);
    }

    private static double Clamp05(Dictionary<string, double>? raw, string key, double fallback) =>
        raw is not null && raw.TryGetValue(key, out var val) ? Math.Clamp(val, 0.0, 5.0) : fallback;

    private static Dictionary<Guid, (string? AnswerText, Guid? AudioAssetId, string? Transcript)> BuildExistingAnswerLookup(Exam exam)
    {
        return exam.Answers.ToDictionary(
            a => a.ExamQuestionId,
            a => (a.UserAnswerText, a.AudioAssetId, a.Transcript));
    }

    private static int GetDefaultQuestionCount(Skill skill) => skill switch
    {
        Skill.Listening => 3,
        Skill.Reading => 4,
        Skill.Writing => 1,
        Skill.Speaking => 1,
        _ => 2
    };

    internal static ExamQuestionSnapshot DeserializeSnapshot(string snapshotJson)
    {
        if (string.IsNullOrWhiteSpace(snapshotJson))
        {
            return new ExamQuestionSnapshot();
        }

        try
        {
            return JsonSerializer.Deserialize<ExamQuestionSnapshot>(snapshotJson, PracticeHelpers.JsonOptions)
                ?? new ExamQuestionSnapshot();
        }
        catch
        {
            return new ExamQuestionSnapshot();
        }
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

    private sealed class WritingPromptAiResponse
    {
        public string? TaskType { get; set; }
        public string? PromptText { get; set; }
        public int? MinWords { get; set; }
        public int? MaxWords { get; set; }
        public List<string>? ChecklistHints { get; set; }
    }

    private sealed class SpeakingStartAiResponse
    {
        public string? ExaminerQuestion { get; set; }
    }

    private sealed class WritingEvalAiResponse
    {
        public Dictionary<string, double>? Scores { get; set; }
        public string? OverallFeedback { get; set; }
    }

    private sealed class SpeakingEvalAiResponse
    {
        public Dictionary<string, double>? Scores { get; set; }
        public string? Feedback { get; set; }
    }
}
