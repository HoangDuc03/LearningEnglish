using System.Text.Json;
using EnglishAi.Application.Abstractions.Ai;
using EnglishAi.Application.Abstractions.Media;
using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Application.DTOs;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using EnglishAi.Domain.Exceptions;

namespace EnglishAi.Application.Services;

public sealed class SyllabusService
{
    private readonly ISyllabusTemplateRepository _templates;
    private readonly IExamRepository _exams;
    private readonly AiConfigService _aiConfigService;
    private readonly IAiGateway _aiGateway;
    private readonly IMediaStorage _mediaStorage;
    private readonly IMediaAssetRepository _mediaAssets;

    public SyllabusService(
        ISyllabusTemplateRepository templates,
        IExamRepository exams,
        AiConfigService aiConfigService,
        IAiGateway aiGateway,
        IMediaStorage mediaStorage,
        IMediaAssetRepository mediaAssets)
    {
        _templates = templates;
        _exams = exams;
        _aiConfigService = aiConfigService;
        _aiGateway = aiGateway;
        _mediaStorage = mediaStorage;
        _mediaAssets = mediaAssets;
    }

    public async Task<SyllabusTemplateListResponse> ListTemplatesAsync(Guid userId, CancellationToken ct)
    {
        var samples = await _templates.ListSamplesAsync(ct);
        var userTemplates = await _templates.ListByOwnerAsync(userId, ct);

        return new SyllabusTemplateListResponse(
            SampleTemplates: samples.Select(MapTemplateDto).ToList(),
            UserTemplates: userTemplates.Select(MapTemplateDto).ToList());
    }

    public ParseSyllabusResponse Parse(ParseSyllabusRequest request)
    {
        return SyllabusParser.Parse(request.Format!.Value, request.Content);
    }

    public async Task<ExamDetailResponse> GenerateExamAsync(
        Guid userId,
        GenerateFromSyllabusRequest request,
        CancellationToken ct)
    {
        SyllabusTemplate? template = null;
        SyllabusFormat format;
        string? content;

        if (!string.IsNullOrWhiteSpace(request.TemplateId))
        {
            if (!Guid.TryParse(request.TemplateId.Trim(), out var templateId))
            {
                throw new ValidationDomainException(
                    "templateId must be a valid UUID.",
                    new Dictionary<string, string[]>
                    {
                        ["templateId"] = ["templateId must be a valid UUID."]
                    });
            }

            template = await _templates.GetByIdAsync(templateId, ct);
            if (template is null || (!template.IsSampleTemplate && template.OwnerUserId != userId))
            {
                throw new NotFoundException($"Syllabus template '{templateId}' was not found.");
            }

            var (rawSampleContent, _) = SyllabusParser.ExtractTemplateMetadata(template);
            format = template.SourceFormat;
            content = rawSampleContent;
        }
        else
        {
            if (!request.Format.HasValue || string.IsNullOrWhiteSpace(request.Content))
            {
                throw new ValidationDomainException(
                    "Both format and content are required when templateId is not provided.",
                    new Dictionary<string, string[]>
                    {
                        ["syllabus"] = ["Provide templateId or format + content."]
                    });
            }

            format = request.Format.Value;
            content = request.Content;
        }

        var parseResult = SyllabusParser.Parse(format, content);
        if (!parseResult.Valid || parseResult.Blueprint is null)
        {
            var errDict = new Dictionary<string, string[]>
            {
                ["syllabus"] = parseResult.Errors.Select(e => e.Message).ToArray()
            };
            throw new ValidationDomainException("Syllabus validation failed.", errDict);
        }

        var blueprint = parseResult.Blueprint;
        var workingItems = new List<WorkingSyllabusQuestion>();

        AiConnectionSettings? aiSettings = null;
        var needsAiOutline = blueprint.Units.Any(u => u.Questions.Count == 0);
        if (needsAiOutline)
        {
            aiSettings = await _aiConfigService.ResolveActiveSettingsAsync(userId, ct);
        }

        foreach (var unit in blueprint.Units)
        {
            if (unit.Questions.Count > 0)
            {
                foreach (var q in unit.Questions)
                {
                    var correctText = q.CorrectOptionIndex.HasValue &&
                                      q.CorrectOptionIndex.Value >= 0 &&
                                      q.CorrectOptionIndex.Value < q.Options.Count
                        ? q.Options[q.CorrectOptionIndex.Value]
                        : q.AcceptedAnswers.FirstOrDefault();

                    var accepted = q.AcceptedAnswers.Count > 0
                        ? q.AcceptedAnswers
                        : correctText is not null
                            ? [correctText]
                            : Array.Empty<string>();

                    workingItems.Add(new WorkingSyllabusQuestion
                    {
                        Skill = q.Skill,
                        QuestionType = NormalizeToCanonicalQuestionType(q.Type, q.Skill),
                        Prompt = q.Prompt,
                        Passage = q.Passage,
                        AudioScript = q.AudioScript,
                        AudioGroupId = q.AudioGroupId,
                        Options = q.Options,
                        CorrectOptionIndex = q.CorrectOptionIndex,
                        AcceptedAnswers = accepted,
                        CorrectAnswer = correctText,
                        Explanation = q.Explanation,
                        MinWords = q.MinWords,
                        MaxWords = q.MaxWords,
                        DialogueTurns = q.DialogueTurns,
                        TopicTitle = unit.Topic
                    });
                }
            }
            else
            {
                var targetCount = unit.TargetQuestionCount ?? 2;
                var synthesized = await SynthesizeUnitQuestionsAsync(
                    blueprint.CefrLevel,
                    unit,
                    targetCount,
                    aiSettings!,
                    ct);
                workingItems.AddRange(synthesized);
            }
        }

        if (workingItems.Count == 0)
        {
            throw new ValidationDomainException("Syllabus produced zero questions.");
        }

        // Synthesize TTS audio for Listening items
        var listeningItems = workingItems.Where(w => w.Skill == Skill.Listening).ToList();
        if (listeningItems.Count > 0)
        {
            if (aiSettings is null)
            {
                try
                {
                    aiSettings = await _aiConfigService.ResolveActiveSettingsAsync(userId, ct);
                }
                catch (ValidationDomainException)
                {
                    aiSettings = null;
                }
            }

            if (aiSettings is not null)
            {
                // Deduplicate by AudioGroupId or AudioScript, synthesize unique clips in parallel,
                // then persist MediaAssets sequentially to keep EF Core DbContext thread-safe.
                var uniqueScripts = new List<(string CacheKey, string Script)>();
                var seenKeys = new HashSet<string>(StringComparer.Ordinal);
                var itemKeys = new List<(WorkingSyllabusQuestion Item, string CacheKey, string Script)>(listeningItems.Count);

                foreach (var item in listeningItems)
                {
                    var script = !string.IsNullOrWhiteSpace(item.AudioScript)
                        ? item.AudioScript.Trim()
                        : item.Prompt;

                    var cacheKey = !string.IsNullOrWhiteSpace(item.AudioGroupId)
                        ? $"grp:{item.AudioGroupId}"
                        : $"txt:{script}";

                    itemKeys.Add((item, cacheKey, script));
                    if (seenKeys.Add(cacheKey))
                    {
                        uniqueScripts.Add((cacheKey, script));
                    }
                }

                const int maxTtsConcurrency = 4;
                using var semaphore = new SemaphoreSlim(maxTtsConcurrency, maxTtsConcurrency);
                var synthesized = await Task.WhenAll(uniqueScripts.Select(async entry =>
                {
                    await semaphore.WaitAsync(ct);
                    try
                    {
                        var audioBytes = await _aiGateway.SynthesizeSpeechAsync(aiSettings, entry.Script, "alloy", ct);
                        if (audioBytes.Length == 0)
                        {
                            throw new UpstreamAiException("TTS provider returned an empty audio payload for syllabus listening item.");
                        }

                        return (entry.CacheKey, AudioBytes: audioBytes);
                    }
                    finally
                    {
                        semaphore.Release();
                    }
                }));

                var assetCache = new Dictionary<string, Guid>(StringComparer.Ordinal);
                foreach (var (cacheKey, audioBytes) in synthesized)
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
                        OriginalName = $"syllabus-listening-{assetId:N}{ext}",
                        MimeType = mimeType,
                        SizeBytes = audioBytes.Length,
                        CreatedAtUtc = DateTimeOffset.UtcNow
                    }, ct);

                    assetCache[cacheKey] = assetId;
                }

                if (synthesized.Length > 0)
                {
                    await _mediaAssets.SaveChangesAsync(ct);
                }

                foreach (var (item, cacheKey, script) in itemKeys)
                {
                    item.AudioAssetId = assetCache[cacheKey];
                    item.Transcript = script;
                }
            }
        }

        // Shuffle MCQ options if requested, remapping CorrectOptionIndex & keeping CorrectAnswer invariant
        if (request.ShuffleOptions)
        {
            foreach (var item in workingItems)
            {
                if (item.Options.Count > 1 &&
                    item.CorrectOptionIndex.HasValue &&
                    item.CorrectOptionIndex.Value >= 0 &&
                    item.CorrectOptionIndex.Value < item.Options.Count)
                {
                    var originalCorrect = item.Options[item.CorrectOptionIndex.Value];
                    var (shuffledOpts, newIdx) = FisherYatesShuffler.ShuffleMcqOptions(
                        item.Options,
                        item.CorrectOptionIndex.Value);
                    item.Options = shuffledOpts;
                    item.CorrectOptionIndex = newIdx;
                    item.CorrectAnswer = originalCorrect;
                    if (item.AcceptedAnswers.Count == 0)
                    {
                        item.AcceptedAnswers = [originalCorrect];
                    }
                }
            }
        }

        // Order questions canonically (Listening -> Reading -> Writing -> Speaking) and shuffle within sections if requested
        var finalOrdered = FisherYatesShuffler.ShuffleWithinSectionsPreservingAudioGroups(
            workingItems,
            w => w.Skill,
            w => w.AudioGroupId,
            shuffleQuestions: request.ShuffleQuestions);

        var activeSkills = finalOrdered.Select(w => w.Skill).Distinct().ToList();
        var countsBySkill = finalOrdered
            .GroupBy(w => w.Skill)
            .ToDictionary(g => g.Key.ToString(), g => g.Count());
        var suggested = SuggestedDurationCalculator.Calculate(blueprint.CefrLevel, activeSkills, countsBySkill);
        var configuredMinutes = request.ConfiguredDurationMinutes
            ?? Math.Clamp(blueprint.RecommendedDurationMinutes, 5, 240);

        var now = DateTimeOffset.UtcNow;
        var examId = Guid.NewGuid();
        var title = blueprint.Title.Length > 250 ? blueprint.Title[..250] : blueprint.Title;

        var exam = new Exam
        {
            Id = examId,
            UserId = userId,
            Title = title,
            Mode = ExamMode.SyllabusExam,
            SyllabusTemplateId = template?.Id,
            CefrLevel = blueprint.CefrLevel,
            TopicIdsJson = "[]",
            SkillsJson = JsonSerializer.Serialize(activeSkills.Select(s => s.ToString()), PracticeHelpers.JsonOptions),
            SuggestedDurationSec = suggested.SuggestedMinutes * 60,
            ConfiguredDurationSec = configuredMinutes * 60,
            Status = ExamStatus.Draft,
            CreatedAtUtc = now
        };

        for (var i = 0; i < finalOrdered.Count; i++)
        {
            var item = finalOrdered[i];
            var snap = new ExamQuestionSnapshot
            {
                QuestionType = item.QuestionType,
                Prompt = item.Prompt,
                Passage = item.Passage,
                Transcript = item.Transcript,
                AudioAssetId = item.AudioAssetId,
                MaxPlays = item.Skill == Skill.Listening ? ExamService.ExamListeningMaxPlays : null,
                AudioGroupId = item.AudioGroupId,
                AudioScript = item.AudioScript,
                Options = item.Options,
                AcceptedAnswers = item.AcceptedAnswers,
                CorrectAnswer = item.CorrectAnswer,
                CorrectOptionIndex = item.CorrectOptionIndex,
                Explanation = item.Explanation,
                MinWords = item.MinWords,
                MaxWords = item.MaxWords,
                DialogueTurns = item.DialogueTurns,
                TopicTitle = item.TopicTitle
            };

            exam.Questions.Add(new ExamQuestion
            {
                Id = Guid.NewGuid(),
                ExamId = examId,
                Skill = item.Skill,
                OrderIndex = i,
                SnapshotJson = JsonSerializer.Serialize(snap, PracticeHelpers.JsonOptions)
            });
        }

        await _exams.AddAsync(exam, ct);
        await _exams.SaveChangesAsync(ct);

        return ExamService.MapExamDetailResponse(exam);
    }

    private async Task<List<WorkingSyllabusQuestion>> SynthesizeUnitQuestionsAsync(
        CefrLevel cefr,
        SyllabusUnitDto unit,
        int targetCount,
        AiConnectionSettings settings,
        CancellationToken ct)
    {
        var objectivesText = string.Join("; ", unit.Objectives);
        var systemPrompt = "You are a CEFR-calibrated English syllabus question generator. Return strict JSON only.";
        var userPrompt =
            $"marker=syllabus_outline\n" +
            $"CEFR level: {cefr}\n" +
            $"questionCount={targetCount}\n" +
            $"unitCode={unit.UnitCode}\n" +
            $"topic={unit.Topic}\n" +
            $"objectives={objectivesText}\n" +
            $"Generate exactly {targetCount} exam questions aligned to these objectives. " +
            "Return JSON matching: " +
            "{\"questions\":[{\"skill\":\"Listening|Reading|Writing|Speaking\",\"type\":\"Mcq|OpenCloze|WritingPrompt|SpeakingPrompt\",\"prompt\":\"string\",\"passage\":\"string|null\",\"audioScript\":\"string|null\",\"options\":[\"string\"],\"correctAnswer\":\"string\",\"explanation\":\"string\"}]}.";

        var aiResult = await _aiGateway.CompleteJsonAsync<SyllabusOutlineAiResponse>(settings, systemPrompt, userPrompt, ct);
        var list = new List<WorkingSyllabusQuestion>(targetCount);

        if (aiResult.Questions is not null)
        {
            foreach (var q in aiResult.Questions)
            {
                if (list.Count >= targetCount) break;
                if (string.IsNullOrWhiteSpace(q.Prompt)) continue;

                var skill = Enum.TryParse<Skill>(q.Skill, true, out var parsedSkill) && Enum.IsDefined(parsedSkill)
                    ? parsedSkill
                    : Skill.Reading;

                var qType = NormalizeToCanonicalQuestionType(q.Type, skill);
                var options = q.Options?.Where(o => !string.IsNullOrWhiteSpace(o)).ToArray() ?? Array.Empty<string>();
                var correct = string.IsNullOrWhiteSpace(q.CorrectAnswer)
                    ? options.FirstOrDefault()
                    : q.CorrectAnswer.Trim();

                int? correctIdx = null;
                if (options.Length > 0 && !string.IsNullOrWhiteSpace(correct))
                {
                    var foundIdx = Array.FindIndex(options, o => string.Equals(o, correct, StringComparison.OrdinalIgnoreCase));
                    correctIdx = foundIdx >= 0 ? foundIdx : 0;
                    correct = options[correctIdx.Value];
                }

                list.Add(new WorkingSyllabusQuestion
                {
                    Skill = skill,
                    QuestionType = qType,
                    Prompt = q.Prompt.Trim(),
                    Passage = string.IsNullOrWhiteSpace(q.Passage) ? null : q.Passage.Trim(),
                    AudioScript = string.IsNullOrWhiteSpace(q.AudioScript) ? null : q.AudioScript.Trim(),
                    Options = options,
                    CorrectOptionIndex = correctIdx,
                    AcceptedAnswers = !string.IsNullOrWhiteSpace(correct) ? [correct] : Array.Empty<string>(),
                    CorrectAnswer = correct,
                    Explanation = q.Explanation?.Trim(),
                    TopicTitle = unit.Topic
                });
            }
        }

        while (list.Count < targetCount)
        {
            var idx = list.Count + 1;
            list.Add(new WorkingSyllabusQuestion
            {
                Skill = Skill.Reading,
                QuestionType = "Mcq",
                Prompt = $"[{cefr} {unit.UnitCode}] Q{idx}: Which statement best reflects '{unit.Topic}'?",
                Passage = $"Study focus ({cefr}): {unit.Topic}. Objectives: {objectivesText}.",
                Options = ["Clear and contextually accurate usage", "Unrelated informal slang", "Grammatically incomplete phrase"],
                CorrectOptionIndex = 0,
                AcceptedAnswers = ["Clear and contextually accurate usage"],
                CorrectAnswer = "Clear and contextually accurate usage",
                Explanation = $"Aligned with unit objective for {unit.Topic}.",
                TopicTitle = unit.Topic
            });
        }

        return list;
    }

    private static SyllabusTemplateDto MapTemplateDto(SyllabusTemplate entity)
    {
        var (rawSample, _) = SyllabusParser.ExtractTemplateMetadata(entity);
        return new SyllabusTemplateDto(
            Id: entity.Id,
            Title: entity.Title,
            Description: entity.Description,
            SourceFormat: entity.SourceFormat,
            CefrMin: entity.CefrMin,
            CefrMax: entity.CefrMax,
            IsSampleTemplate: entity.IsSampleTemplate,
            SuggestedDurationMinutes: Math.Max(5, entity.SuggestedDurationSec / 60),
            RawSampleContent: rawSample);
    }

    private static string NormalizeToCanonicalQuestionType(string? rawType, Skill skill)
    {
        if (string.IsNullOrWhiteSpace(rawType))
        {
            return skill switch
            {
                Skill.Writing => "WritingPrompt",
                Skill.Speaking => "SpeakingPrompt",
                _ => "Mcq"
            };
        }

        return rawType.Trim().ToLowerInvariant() switch
        {
            "mcq" or "mc_cloze" => "Mcq",
            "multiple_matching" or "matching" => "Matching",
            "open_cloze" or "word_formation" or "key_word_transformation" => "OpenCloze",
            "gap_fill" => "GapFill",
            "guided_email" or "story" or "essay" or "article" or "report" or "review" or "proposal" or "writingprompt" => "WritingPrompt",
            "monologue" or "dialogue_qa" or "speakingprompt" => "SpeakingPrompt",
            _ => PracticeHelpers.NormalizeQuestionType(rawType, "Mcq")
        };
    }

    private sealed class WorkingSyllabusQuestion
    {
        public Skill Skill { get; set; }
        public string QuestionType { get; set; } = "Mcq";
        public string Prompt { get; set; } = string.Empty;
        public string? Passage { get; set; }
        public string? AudioScript { get; set; }
        public string? AudioGroupId { get; set; }
        public Guid? AudioAssetId { get; set; }
        public string? Transcript { get; set; }
        public IReadOnlyList<string> Options { get; set; } = Array.Empty<string>();
        public int? CorrectOptionIndex { get; set; }
        public IReadOnlyList<string> AcceptedAnswers { get; set; } = Array.Empty<string>();
        public string? CorrectAnswer { get; set; }
        public string? Explanation { get; set; }
        public int? MinWords { get; set; }
        public int? MaxWords { get; set; }
        public int? DialogueTurns { get; set; }
        public string? TopicTitle { get; set; }
    }

    private sealed class SyllabusOutlineAiResponse
    {
        public List<SyllabusOutlineAiQuestion>? Questions { get; set; }
    }

    private sealed class SyllabusOutlineAiQuestion
    {
        public string? Skill { get; set; }
        public string? Type { get; set; }
        public string? Prompt { get; set; }
        public string? Passage { get; set; }
        public string? AudioScript { get; set; }
        public List<string>? Options { get; set; }
        public string? CorrectAnswer { get; set; }
        public string? Explanation { get; set; }
    }
}
