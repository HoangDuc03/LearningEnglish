using System.Text.Json;
using System.Text.RegularExpressions;
using EnglishAi.Application.Abstractions.Ai;
using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Application.DTOs;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using EnglishAi.Domain.Exceptions;

namespace EnglishAi.Application.Services;

public sealed partial class VocabularyService
{
    private readonly IVocabularyRepository _vocabulary;
    private readonly ICurriculumTopicRepository _topics;
    private readonly AiConfigService _aiConfig;
    private readonly IAiGateway _aiGateway;

    public VocabularyService(
        IVocabularyRepository vocabulary,
        ICurriculumTopicRepository topics,
        AiConfigService aiConfig,
        IAiGateway aiGateway)
    {
        _vocabulary = vocabulary;
        _topics = topics;
        _aiConfig = aiConfig;
        _aiGateway = aiGateway;
    }

    public async Task<VocabularyDeckListResponse> ListDecksAsync(Guid userId, CancellationToken ct)
    {
        var decks = await _vocabulary.ListDecksByUserAsync(userId, ct);
        return new VocabularyDeckListResponse(decks.Select(MapSummary).ToList());
    }

    public async Task<VocabularyDeckDetailDto> GetDeckAsync(Guid userId, Guid deckId, CancellationToken ct)
    {
        var deck = await _vocabulary.GetDeckWithCardsAsync(deckId, userId, ct)
            ?? throw new NotFoundException($"Vocabulary topic '{deckId}' was not found.");
        return MapDetail(deck);
    }

    public async Task<VocabularyDeckDetailDto> ImportCurriculumTopicAsync(
        Guid userId,
        ImportCurriculumTopicRequest request,
        CancellationToken ct)
    {
        var existing = await _vocabulary.FindByCurriculumTopicAsync(userId, request.CurriculumTopicId, ct);
        if (existing is not null)
        {
            return MapDetail(existing);
        }

        var topic = await _topics.GetByIdAsync(request.CurriculumTopicId, ct)
            ?? throw new NotFoundException($"Curriculum topic '{request.CurriculumTopicId}' was not found.");

        var focusList = ParseJsonStringList(topic.VocabularyFocusJson);
        var wordCount = Math.Clamp(request.WordCount, 4, 25);
        var generatedCards = await GenerateDeckCardsAsync(
            userId,
            topic.Title,
            topic.Description,
            topic.CefrLevel,
            focusList,
            seedWords: null,
            existingWords: [],
            wordCount,
            ct);

        var now = DateTimeOffset.UtcNow;
        var deck = new VocabularyDeck
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            CurriculumTopicId = topic.Id,
            Title = topic.Title,
            Description = topic.Description,
            CefrLevel = topic.CefrLevel,
            StartupLevel = topic.StartupLevel,
            UnitNumber = topic.UnitNumber,
            IsCustom = false,
            CreatedAtUtc = now,
            UpdatedAtUtc = now
        };

        foreach (var item in generatedCards)
        {
            deck.Cards.Add(ToCardEntity(deck.Id, item, now));
        }

        await _vocabulary.AddDeckAsync(deck, ct);
        await _vocabulary.SaveChangesAsync(ct);

        return MapDetail(deck);
    }

    public async Task<VocabularyDeckDetailDto> CreateCustomDeckAsync(
        Guid userId,
        CreateCustomDeckRequest request,
        CancellationToken ct)
    {
        var now = DateTimeOffset.UtcNow;
        var title = request.Title.Trim();
        var description = string.IsNullOrWhiteSpace(request.Description)
            ? $"Custom vocabulary topic ({request.CefrLevel})"
            : request.Description.Trim();

        var deck = new VocabularyDeck
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            CurriculumTopicId = null,
            Title = title,
            Description = description,
            CefrLevel = request.CefrLevel,
            StartupLevel = null,
            UnitNumber = null,
            IsCustom = true,
            CreatedAtUtc = now,
            UpdatedAtUtc = now
        };

        var seedList = ParseSeedWords(request.SeedWords);
        if (request.GenerateWithAi || seedList.Count > 0)
        {
            var count = seedList.Count > 0 ? Math.Clamp(seedList.Count, 1, 25) : Math.Clamp(request.WordCount, 4, 25);
            var generatedCards = await GenerateDeckCardsAsync(
                userId,
                title,
                description,
                request.CefrLevel,
                focusAreas: [],
                seedWords: seedList,
                existingWords: [],
                count,
                ct);

            foreach (var item in generatedCards)
            {
                deck.Cards.Add(ToCardEntity(deck.Id, item, now));
            }
        }

        await _vocabulary.AddDeckAsync(deck, ct);
        await _vocabulary.SaveChangesAsync(ct);

        return MapDetail(deck);
    }

    public async Task DeleteDeckAsync(Guid userId, Guid deckId, CancellationToken ct)
    {
        var deck = await _vocabulary.GetDeckWithCardsAsync(deckId, userId, ct)
            ?? throw new NotFoundException($"Vocabulary topic '{deckId}' was not found.");

        _vocabulary.RemoveDeck(deck);
        await _vocabulary.SaveChangesAsync(ct);
    }

    public async Task<VocabularyDeckDetailDto> GenerateMoreCardsAsync(
        Guid userId,
        Guid deckId,
        GenerateMoreCardsRequest request,
        CancellationToken ct)
    {
        var deck = await _vocabulary.GetDeckWithCardsAsync(deckId, userId, ct)
            ?? throw new NotFoundException($"Vocabulary topic '{deckId}' was not found.");

        var existingWords = deck.Cards
            .Select(c => c.Word.Trim())
            .Where(w => w.Length > 0)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        var seedList = ParseSeedWords(request.SeedWords)
            .Where(w => !existingWords.Contains(w))
            .ToList();

        var count = seedList.Count > 0 ? Math.Clamp(seedList.Count, 1, 25) : Math.Clamp(request.WordCount, 1, 20);
        var generated = await GenerateDeckCardsAsync(
            userId,
            deck.Title,
            deck.Description,
            deck.CefrLevel,
            focusAreas: [],
            seedWords: seedList,
            existingWords: existingWords.ToList(),
            count,
            ct);

        var now = DateTimeOffset.UtcNow;
        var toAdd = new List<VocabularyCard>();
        foreach (var item in generated)
        {
            if (existingWords.Add(item.Word.Trim()))
            {
                var card = ToCardEntity(deck.Id, item, now);
                toAdd.Add(card);
                deck.Cards.Add(card);
            }
        }

        if (toAdd.Count > 0)
        {
            deck.UpdatedAtUtc = now;
            await _vocabulary.AddCardsAsync(toAdd, ct);
            await _vocabulary.SaveChangesAsync(ct);
        }

        return MapDetail(deck);
    }

    public async Task<VocabularyCardDto> AddCardAsync(
        Guid userId,
        Guid deckId,
        UpsertVocabularyCardRequest request,
        CancellationToken ct)
    {
        var deck = await _vocabulary.GetDeckWithCardsAsync(deckId, userId, ct)
            ?? throw new NotFoundException($"Vocabulary topic '{deckId}' was not found.");

        var enriched = await EnrichCardIfNeededAsync(userId, deck.Title, deck.CefrLevel, request, ct);
        var now = DateTimeOffset.UtcNow;
        var card = new VocabularyCard
        {
            Id = Guid.NewGuid(),
            DeckId = deck.Id,
            Word = enriched.Word,
            PartOfSpeech = enriched.PartOfSpeech,
            Ipa = enriched.Ipa,
            EnglishMeaning = enriched.EnglishMeaning,
            VietnameseMeaning = enriched.VietnameseMeaning,
            ExampleSentence = enriched.ExampleSentence,
            IsMastered = false,
            ReviewCount = 0,
            CorrectCount = 0,
            CreatedAtUtc = now
        };

        deck.UpdatedAtUtc = now;
        await _vocabulary.AddCardsAsync([card], ct);
        await _vocabulary.SaveChangesAsync(ct);

        return MapCard(card);
    }

    public async Task<VocabularyCardDto> UpdateCardAsync(
        Guid userId,
        Guid cardId,
        UpsertVocabularyCardRequest request,
        CancellationToken ct)
    {
        var card = await _vocabulary.GetCardByIdAsync(cardId, userId, ct)
            ?? throw new NotFoundException($"Vocabulary card '{cardId}' was not found.");

        var enriched = await EnrichCardIfNeededAsync(
            userId,
            card.Deck?.Title ?? "Vocabulary",
            card.Deck?.CefrLevel ?? CefrLevel.B1,
            request,
            ct);

        card.Word = enriched.Word;
        card.PartOfSpeech = enriched.PartOfSpeech;
        card.Ipa = enriched.Ipa;
        card.EnglishMeaning = enriched.EnglishMeaning;
        card.VietnameseMeaning = enriched.VietnameseMeaning;
        card.ExampleSentence = enriched.ExampleSentence;
        if (card.Deck is not null)
        {
            card.Deck.UpdatedAtUtc = DateTimeOffset.UtcNow;
        }

        await _vocabulary.SaveChangesAsync(ct);
        return MapCard(card);
    }

    public async Task<VocabularyCardDto> UpdateCardMasteryAsync(
        Guid userId,
        Guid cardId,
        UpdateCardMasteryRequest request,
        CancellationToken ct)
    {
        var card = await _vocabulary.GetCardByIdAsync(cardId, userId, ct)
            ?? throw new NotFoundException($"Vocabulary card '{cardId}' was not found.");

        card.IsMastered = request.IsMastered;
        card.LastReviewedAtUtc = DateTimeOffset.UtcNow;
        if (card.Deck is not null)
        {
            card.Deck.UpdatedAtUtc = DateTimeOffset.UtcNow;
        }

        await _vocabulary.SaveChangesAsync(ct);
        return MapCard(card);
    }

    public async Task DeleteCardAsync(Guid userId, Guid cardId, CancellationToken ct)
    {
        var card = await _vocabulary.GetCardByIdAsync(cardId, userId, ct)
            ?? throw new NotFoundException($"Vocabulary card '{cardId}' was not found.");

        if (card.Deck is not null)
        {
            card.Deck.UpdatedAtUtc = DateTimeOffset.UtcNow;
        }

        _vocabulary.RemoveCard(card);
        await _vocabulary.SaveChangesAsync(ct);
    }

    public async Task<(byte[] Bytes, string ContentType)> PronounceCardAsync(
        Guid userId,
        Guid cardId,
        CancellationToken ct)
    {
        var card = await _vocabulary.GetCardByIdAsync(cardId, userId, ct)
            ?? throw new NotFoundException($"Vocabulary card '{cardId}' was not found.");

        var settings = await TryResolveSettingsOrMockAsync(userId, ct);
        var audioBytes = await _aiGateway.SynthesizeSpeechAsync(settings, card.Word, "alloy", ct);
        var (_, mimeType) = PracticeHelpers.DetectSynthesizedAudioFormat(audioBytes);
        return (audioBytes, mimeType);
    }

    public async Task<GenerateVocabularyReviewResponse> GenerateReviewAsync(
        Guid userId,
        GenerateVocabularyReviewRequest request,
        CancellationToken ct)
    {
        var deckIds = request.DeckIds.Distinct().ToList();
        var cards = await _vocabulary.GetCardsByDeckIdsAsync(userId, deckIds, ct);
        if (cards.Count == 0)
        {
            throw new ValidationDomainException(
                "Selected vocabulary topics have no cards yet. Add cards or import a StartUp topic first.",
                new Dictionary<string, string[]>
                {
                    ["deckIds"] = ["Selected topics contain no vocabulary cards."]
                });
        }

        var targetCefr = request.CefrLevel
            ?? cards.Select(c => c.Deck?.CefrLevel ?? CefrLevel.B1).Max();

        // Prioritize unmastered cards, then shuffle within each group.
        var rng = Random.Shared;
        var selectedCards = cards
            .OrderBy(c => c.IsMastered)
            .ThenBy(_ => rng.Next())
            .Take(Math.Min(request.QuestionCount, cards.Count))
            .ToList();

        var plan = selectedCards.Select((card, idx) =>
        {
            var exType = request.ExerciseType switch
            {
                VocabularyExerciseType.EnglishMeaning => VocabularyExerciseType.EnglishMeaning,
                VocabularyExerciseType.ContextFill => VocabularyExerciseType.ContextFill,
                _ => idx % 2 == 0 ? VocabularyExerciseType.EnglishMeaning : VocabularyExerciseType.ContextFill
            };

            var ansMode = request.AnswerMode switch
            {
                VocabularyAnswerMode.Mcq => VocabularyAnswerMode.Mcq,
                VocabularyAnswerMode.Typing => VocabularyAnswerMode.Typing,
                _ => idx % 2 == 0 ? VocabularyAnswerMode.Mcq : VocabularyAnswerMode.Typing
            };

            return (Card: card, ExerciseType: exType, AnswerMode: ansMode);
        }).ToList();

        var aiQuestions = await GenerateReviewQuestionsWithAiAsync(userId, targetCefr, plan, cards, ct);

        return new GenerateVocabularyReviewResponse(
            CefrLevel: targetCefr,
            AnswerMode: request.AnswerMode,
            ExerciseType: request.ExerciseType,
            Questions: aiQuestions);
    }

    public async Task<SubmitVocabularyReviewResponse> SubmitReviewAsync(
        Guid userId,
        SubmitVocabularyReviewRequest request,
        CancellationToken ct)
    {
        var cardIds = request.Answers.Select(a => a.CardId).Distinct().ToList();
        var cardsById = (await _vocabulary.GetCardsByIdsAsync(userId, cardIds, ct))
            .ToDictionary(c => c.Id);

        var now = DateTimeOffset.UtcNow;
        var results = new List<VocabularyReviewQuestionFeedbackDto>(request.Answers.Count);
        var correctCount = 0;

        foreach (var ans in request.Answers)
        {
            var normalizedUser = NormalizeAnswer(ans.UserAnswer);
            var normalizedExpected = NormalizeAnswer(ans.CorrectAnswer);
            var isCorrect = normalizedUser.Length > 0 &&
                            string.Equals(normalizedUser, normalizedExpected, StringComparison.OrdinalIgnoreCase);

            if (isCorrect)
            {
                correctCount++;
            }

            if (cardsById.TryGetValue(ans.CardId, out var card))
            {
                card.ReviewCount += 1;
                if (isCorrect)
                {
                    card.CorrectCount += 1;
                    card.IsMastered = true;
                }
                else
                {
                    card.IsMastered = false;
                }

                card.LastReviewedAtUtc = now;
                if (card.Deck is not null)
                {
                    card.Deck.UpdatedAtUtc = now;
                }
            }

            var explanation = !string.IsNullOrWhiteSpace(ans.Explanation)
                ? ans.Explanation.Trim()
                : isCorrect
                    ? $"Correct! '{ans.CorrectAnswer}' matches the prompt."
                    : $"The expected answer is '{ans.CorrectAnswer}'.";

            results.Add(new VocabularyReviewQuestionFeedbackDto(
                QuestionId: ans.QuestionId,
                CardId: ans.CardId,
                UserAnswer: ans.UserAnswer.Trim(),
                CorrectAnswer: ans.CorrectAnswer.Trim(),
                IsCorrect: isCorrect,
                Explanation: explanation));
        }

        if (cardsById.Count > 0)
        {
            await _vocabulary.SaveChangesAsync(ct);
        }

        var total = results.Count;
        var percent = total > 0 ? Math.Round((decimal)correctCount / total * 100m, 1) : 0m;
        return new SubmitVocabularyReviewResponse(correctCount, total, percent, results);
    }

    private async Task<List<GeneratedCardItem>> GenerateDeckCardsAsync(
        Guid userId,
        string title,
        string description,
        CefrLevel cefr,
        IReadOnlyList<string> focusAreas,
        IReadOnlyList<string>? seedWords,
        IReadOnlyList<string> existingWords,
        int wordCount,
        CancellationToken ct)
    {
        var settings = await TryResolveSettingsAsync(userId, ct);
        if (settings is not null)
        {
            try
            {
                var systemPrompt =
                    "You are a CEFR-calibrated English vocabulary curriculum author. Return strict JSON only.";
                var focusLine = focusAreas.Count > 0 ? $"Vocabulary focus areas: {string.Join(", ", focusAreas)}\n" : string.Empty;
                var seedLine = seedWords is { Count: > 0 }
                    ? $"Generate entries specifically for these English words: {string.Join(", ", seedWords)}\n"
                    : string.Empty;
                var excludeLine = existingWords.Count > 0
                    ? $"Do NOT repeat these existing words: {string.Join(", ", existingWords.Take(40))}\n"
                    : string.Empty;

                var userPrompt =
                    $"marker=vocabulary_deck\n" +
                    $"CEFR level: {cefr}\n" +
                    $"topic={title}\n" +
                    $"Description: {description}\n" +
                    focusLine +
                    seedLine +
                    excludeLine +
                    $"wordCount={wordCount}\n" +
                    $"Generate exactly {wordCount} practical English vocabulary entries appropriate for CEFR {cefr}. " +
                    "For each word provide: word, partOfSpeech (noun/verb/adjective/adverb/phrase), ipa (standard /.../ pronunciation), " +
                    "englishMeaning (clear English definition calibrated to CEFR level), vietnameseMeaning (accurate natural Vietnamese meaning), " +
                    "and exampleSentence (natural English example sentence at this CEFR level). " +
                    "Return JSON matching: " +
                    "{\"words\":[{\"word\":\"string\",\"partOfSpeech\":\"string\",\"ipa\":\"/.../\",\"englishMeaning\":\"string\",\"vietnameseMeaning\":\"string\",\"exampleSentence\":\"string\"}]}.";

                var aiResp = await _aiGateway.CompleteJsonAsync<VocabularyDeckAiResponse>(settings, systemPrompt, userPrompt, ct);
                if (aiResp.Words is { Count: > 0 })
                {
                    var cleaned = aiResp.Words
                        .Where(w => !string.IsNullOrWhiteSpace(w.Word))
                        .GroupBy(w => w.Word!.Trim(), StringComparer.OrdinalIgnoreCase)
                        .Select(g => g.First())
                        .Select(w => new GeneratedCardItem(
                            Word: w.Word!.Trim(),
                            PartOfSpeech: string.IsNullOrWhiteSpace(w.PartOfSpeech) ? "word" : w.PartOfSpeech.Trim(),
                            Ipa: string.IsNullOrWhiteSpace(w.Ipa) ? $"/{w.Word!.Trim().ToLowerInvariant()}/" : w.Ipa.Trim(),
                            EnglishMeaning: string.IsNullOrWhiteSpace(w.EnglishMeaning) ? $"English vocabulary term related to {title}." : w.EnglishMeaning.Trim(),
                            VietnameseMeaning: string.IsNullOrWhiteSpace(w.VietnameseMeaning) ? w.Word!.Trim() : w.VietnameseMeaning.Trim(),
                            ExampleSentence: string.IsNullOrWhiteSpace(w.ExampleSentence) ? $"We practiced using '{w.Word!.Trim()}' in class today." : w.ExampleSentence.Trim()))
                        .Take(wordCount)
                        .ToList();

                    if (cleaned.Count > 0)
                    {
                        return cleaned;
                    }
                }
            }
            catch (Exception ex) when (ex is UpstreamAiException or ValidationDomainException)
            {
                // Fall back to deterministic cards when AI is unavailable
            }
        }

        return BuildFallbackCards(title, cefr, focusAreas, seedWords, existingWords, wordCount);
    }

    private async Task<GeneratedCardItem> EnrichCardIfNeededAsync(
        Guid userId,
        string topicTitle,
        CefrLevel cefr,
        UpsertVocabularyCardRequest request,
        CancellationToken ct)
    {
        var word = request.Word.Trim();
        var pos = request.PartOfSpeech?.Trim() ?? string.Empty;
        var ipa = request.Ipa?.Trim() ?? string.Empty;
        var enMeaning = request.EnglishMeaning?.Trim() ?? string.Empty;
        var viMeaning = request.VietnameseMeaning?.Trim() ?? string.Empty;
        var example = request.ExampleSentence?.Trim() ?? string.Empty;

        var needsEnrichment = request.AutoEnrich &&
                              (string.IsNullOrWhiteSpace(pos) ||
                               string.IsNullOrWhiteSpace(ipa) ||
                               string.IsNullOrWhiteSpace(enMeaning) ||
                               string.IsNullOrWhiteSpace(viMeaning) ||
                               string.IsNullOrWhiteSpace(example));

        if (needsEnrichment)
        {
            var settings = await TryResolveSettingsAsync(userId, ct);
            if (settings is not null)
            {
                try
                {
                    var systemPrompt =
                        "You are an English lexicographer and CEFR teacher. Return strict JSON only.";
                    var viHint = string.IsNullOrWhiteSpace(viMeaning)
                        ? string.Empty
                        : $"User-provided Vietnamese meaning (keep sense aligned): {viMeaning}\n";
                    var userPrompt =
                        $"marker=vocabulary_enrich\n" +
                        $"CEFR level: {cefr}\n" +
                        $"topic={topicTitle}\n" +
                        $"word={word}\n" +
                        viHint +
                        "Provide accurate dictionary details for this English word. Return JSON: " +
                        "{\"word\":\"string\",\"partOfSpeech\":\"string\",\"ipa\":\"/.../\",\"englishMeaning\":\"string\",\"vietnameseMeaning\":\"string\",\"exampleSentence\":\"string\"}.";

                    var aiCard = await _aiGateway.CompleteJsonAsync<VocabularyWordAiItem>(settings, systemPrompt, userPrompt, ct);
                    if (string.IsNullOrWhiteSpace(pos) && !string.IsNullOrWhiteSpace(aiCard.PartOfSpeech))
                        pos = aiCard.PartOfSpeech.Trim();
                    if (string.IsNullOrWhiteSpace(ipa) && !string.IsNullOrWhiteSpace(aiCard.Ipa))
                        ipa = aiCard.Ipa.Trim();
                    if (string.IsNullOrWhiteSpace(enMeaning) && !string.IsNullOrWhiteSpace(aiCard.EnglishMeaning))
                        enMeaning = aiCard.EnglishMeaning.Trim();
                    if (string.IsNullOrWhiteSpace(viMeaning) && !string.IsNullOrWhiteSpace(aiCard.VietnameseMeaning))
                        viMeaning = aiCard.VietnameseMeaning.Trim();
                    if (string.IsNullOrWhiteSpace(example) && !string.IsNullOrWhiteSpace(aiCard.ExampleSentence))
                        example = aiCard.ExampleSentence.Trim();
                }
                catch (Exception ex) when (ex is UpstreamAiException or ValidationDomainException)
                {
                    // Fall back safely below
                }
            }
        }

        if (string.IsNullOrWhiteSpace(pos)) pos = "word";
        if (string.IsNullOrWhiteSpace(ipa)) ipa = $"/{word.ToLowerInvariant()}/";
        if (string.IsNullOrWhiteSpace(enMeaning))
            enMeaning = string.IsNullOrWhiteSpace(viMeaning)
                ? $"English vocabulary word '{word}' ({cefr})."
                : $"English term meaning '{viMeaning}'.";
        if (string.IsNullOrWhiteSpace(viMeaning)) viMeaning = word;
        if (string.IsNullOrWhiteSpace(example)) example = $"I learned the word \"{word}\" today.";

        return new GeneratedCardItem(word, pos, ipa, enMeaning, viMeaning, example);
    }

    private async Task<List<VocabularyReviewQuestionDto>> GenerateReviewQuestionsWithAiAsync(
        Guid userId,
        CefrLevel cefr,
        List<(VocabularyCard Card, VocabularyExerciseType ExerciseType, VocabularyAnswerMode AnswerMode)> plan,
        IReadOnlyList<VocabularyCard> allPoolCards,
        CancellationToken ct)
    {
        var settings = await TryResolveSettingsAsync(userId, ct);
        Dictionary<Guid, VocabularyReviewAiItem>? aiByCardId = null;

        if (settings is not null)
        {
            try
            {
                var itemsPayload = plan.Select(p => new
                {
                    cardId = p.Card.Id,
                    word = p.Card.Word,
                    partOfSpeech = p.Card.PartOfSpeech,
                    englishMeaning = p.Card.EnglishMeaning,
                    exerciseType = p.ExerciseType.ToString(),
                    answerMode = p.AnswerMode.ToString()
                });

                var systemPrompt =
                    "You are a CEFR-calibrated English vocabulary test designer. Return strict JSON only. " +
                    "All prompts, context sentences, and answer options MUST be strictly in English (no Vietnamese).";

                var userPrompt =
                    $"marker=vocabulary_review\n" +
                    $"CEFR level: {cefr}\n" +
                    $"Items JSON: {JsonSerializer.Serialize(itemsPayload)}\n" +
                    "Rules:\n" +
                    "1. For exerciseType='EnglishMeaning': write 'prompt' as a clear English definition matching CEFR level (do NOT include the target word in the prompt). Set 'contextSentence' to null.\n" +
                    "2. For exerciseType='ContextFill': write 'contextSentence' as a natural English sentence at CEFR level with '____' replacing the target word, and 'prompt' as 'Choose or type the word that best completes the sentence.'\n" +
                    "3. For answerMode='Mcq': provide exactly 4 distinct English 'options' including the exact target word and 3 plausible CEFR-level English distractors of the same part of speech.\n" +
                    "4. For answerMode='Typing': set 'options' to [].\n" +
                    "5. Always set 'correctAnswer' to the exact target word, and 'explanation' to a concise English explanation.\n" +
                    "Return JSON matching: " +
                    "{\"questions\":[{\"cardId\":\"guid\",\"prompt\":\"string\",\"contextSentence\":\"string|null\",\"options\":[\"string\"],\"correctAnswer\":\"string\",\"explanation\":\"string\"}]}.";

                var aiResp = await _aiGateway.CompleteJsonAsync<VocabularyReviewAiResponse>(settings, systemPrompt, userPrompt, ct);
                if (aiResp.Questions is { Count: > 0 })
                {
                    aiByCardId = aiResp.Questions
                        .Where(q => q.CardId != Guid.Empty)
                        .GroupBy(q => q.CardId)
                        .ToDictionary(g => g.Key, g => g.First());
                }
            }
            catch (Exception ex) when (ex is UpstreamAiException or ValidationDomainException)
            {
                // Fall back to deterministic review generation below
            }
        }

        var fallbackDistractors = allPoolCards
            .Select(c => c.Word.Trim())
            .Where(w => w.Length > 0)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
        var extraPool = new[] { "schedule", "journey", "routine", "community", "experience", "strategy", "project", "balance" };

        var rng = Random.Shared;
        var result = new List<VocabularyReviewQuestionDto>(plan.Count);

        foreach (var (card, exType, ansMode) in plan)
        {
            VocabularyReviewAiItem? aiItem = null;
            aiByCardId?.TryGetValue(card.Id, out aiItem);

            var correctAnswer = card.Word.Trim();
            string prompt;
            string? contextSentence = null;

            if (exType == VocabularyExerciseType.ContextFill)
            {
                contextSentence = !string.IsNullOrWhiteSpace(aiItem?.ContextSentence) &&
                                  aiItem.ContextSentence.Contains("____", StringComparison.Ordinal)
                    ? aiItem.ContextSentence.Trim()
                    : BuildFallbackContextSentence(card);
                prompt = !string.IsNullOrWhiteSpace(aiItem?.Prompt)
                    ? aiItem.Prompt.Trim()
                    : "Complete the sentence with the correct English word:";
            }
            else
            {
                prompt = !string.IsNullOrWhiteSpace(aiItem?.Prompt)
                    ? aiItem.Prompt.Trim()
                    : !string.IsNullOrWhiteSpace(card.EnglishMeaning)
                        ? card.EnglishMeaning
                        : $"Select or write the English word matching ({card.PartOfSpeech}): {card.VietnameseMeaning}";
            }

            IReadOnlyList<string> options = [];
            if (ansMode == VocabularyAnswerMode.Mcq)
            {
                var optSet = new List<string>();
                if (aiItem?.Options is { Count: > 0 })
                {
                    foreach (var o in aiItem.Options)
                    {
                        var t = o?.Trim() ?? string.Empty;
                        if (t.Length > 0 && !optSet.Contains(t, StringComparer.OrdinalIgnoreCase))
                        {
                            optSet.Add(t);
                        }
                    }
                }

                if (!optSet.Contains(correctAnswer, StringComparer.OrdinalIgnoreCase))
                {
                    optSet.Insert(0, correctAnswer);
                }

                foreach (var candidate in fallbackDistractors.Concat(extraPool))
                {
                    if (optSet.Count >= 4) break;
                    if (!optSet.Contains(candidate, StringComparer.OrdinalIgnoreCase))
                    {
                        optSet.Add(candidate);
                    }
                }

                options = optSet.Take(4).OrderBy(_ => rng.Next()).ToList();
            }

            var explanation = !string.IsNullOrWhiteSpace(aiItem?.Explanation)
                ? aiItem.Explanation.Trim()
                : $"{correctAnswer} ({card.Ipa}): {card.EnglishMeaning}";

            result.Add(new VocabularyReviewQuestionDto(
                QuestionId: Guid.NewGuid(),
                CardId: card.Id,
                DeckTitle: card.Deck?.Title ?? "Vocabulary",
                Word: correctAnswer,
                ExerciseType: exType,
                AnswerMode: ansMode,
                Prompt: prompt,
                ContextSentence: contextSentence,
                Options: options,
                CorrectAnswer: correctAnswer,
                Explanation: explanation));
        }

        return result;
    }

    private static string BuildFallbackContextSentence(VocabularyCard card)
    {
        if (!string.IsNullOrWhiteSpace(card.ExampleSentence) &&
            card.ExampleSentence.Contains(card.Word, StringComparison.OrdinalIgnoreCase))
        {
            return Regex.Replace(
                card.ExampleSentence,
                Regex.Escape(card.Word),
                "____",
                RegexOptions.IgnoreCase);
        }

        return $"In this {card.Deck?.CefrLevel ?? CefrLevel.B1} context, the speaker used the word ____ to express: {card.EnglishMeaning}";
    }

    private async Task<AiConnectionSettings?> TryResolveSettingsAsync(Guid userId, CancellationToken ct)
    {
        try
        {
            return await _aiConfig.ResolveActiveSettingsAsync(userId, ct);
        }
        catch (ValidationDomainException)
        {
            return null;
        }
    }

    private async Task<AiConnectionSettings> TryResolveSettingsOrMockAsync(Guid userId, CancellationToken ct)
    {
        var active = await TryResolveSettingsAsync(userId, ct);
        if (active is not null)
        {
            return active;
        }

        return new AiConnectionSettings(
            ProviderMode: ProviderMode.OpenAiCompatible,
            BaseUrl: "mock://local",
            ApiKey: null,
            ChatModel: "gpt-4o-mini",
            SttModel: "whisper-1",
            TtsModel: "tts-1",
            ChatPath: "/v1/chat/completions",
            SttPath: "/v1/audio/transcriptions",
            TtsPath: "/v1/audio/speech",
            TimeoutSeconds: 30,
            TtsEngine: TtsEngine.EdgeTts,
            TtsVoice: "en-US-AriaNeural");
    }

    private static List<GeneratedCardItem> BuildFallbackCards(
        string title,
        CefrLevel cefr,
        IReadOnlyList<string> focusAreas,
        IReadOnlyList<string>? seedWords,
        IReadOnlyList<string> existingWords,
        int wordCount)
    {
        var exclude = existingWords.ToHashSet(StringComparer.OrdinalIgnoreCase);
        var items = new List<GeneratedCardItem>();

        if (seedWords is { Count: > 0 })
        {
            foreach (var raw in seedWords)
            {
                var w = raw.Trim();
                if (w.Length == 0 || !exclude.Add(w)) continue;
                items.Add(new GeneratedCardItem(
                    Word: w,
                    PartOfSpeech: "word",
                    Ipa: $"/{w.ToLowerInvariant()}/",
                    EnglishMeaning: $"Key {cefr} vocabulary item for '{title}'.",
                    VietnameseMeaning: $"Từ vựng chủ đề {title}: {w}",
                    ExampleSentence: $"We practiced the word \"{w}\" in our {title} lesson."));
            }

            if (items.Count > 0)
            {
                return items.Take(wordCount).ToList();
            }
        }

        var starterPool = new (string Word, string Pos, string Ipa, string En, string Vi, string Ex)[]
        {
            ("schedule", "noun", "/ˈskedʒ.uːl/", "A plan that lists times when events or tasks will happen.", "Lịch trình, thời gian biểu", "I always check my schedule before starting work."),
            ("neighborhood", "noun", "/ˈneɪ.bər.hʊd/", "An area of a town or city where people live.", "Khu dân cư, vùng lân cận", "Our neighborhood is very quiet and friendly."),
            ("reservation", "noun", "/ˌrez.ərˈveɪ.ʃən/", "An arrangement to keep a room, table, or seat for you.", "Sự đặt chỗ trước", "Do you have a reservation for dinner tonight?"),
            ("colleague", "noun", "/ˈkɒl.iːɡ/", "A person whom you work with in the same organization.", "Đồng nghiệp", "My colleague helped me finish the report on time."),
            ("commute", "verb", "/kəˈmjuːt/", "To travel regularly between home and work or school.", "Đi lại hằng ngày (giữa nhà và chỗ làm)", "She commutes to the city center by train."),
            ("recommend", "verb", "/ˌrek.əˈmend/", "To suggest that someone try something because it is good.", "Gợi ý, giới thiệu", "Can you recommend a good bookstore nearby?"),
            ("convenient", "adjective", "/kənˈviː.ni.ənt/", "Easy to use or suitable for your needs and plans.", "Thuận tiện, tiện lợi", "Online shopping is very convenient for busy people."),
            ("experience", "noun", "/ɪkˈspɪə.ri.əns/", "Knowledge or skill gained from doing or seeing things.", "Kinh nghiệm, trải nghiệm", "Traveling abroad was an unforgettable experience."),
            ("organize", "verb", "/ˈɔː.ɡə.naɪz/", "To arrange or plan things in an orderly way.", "Sắp xếp, tổ chức", "Let's organize a small meeting this Friday."),
            ("reliable", "adjective", "/rɪˈlaɪ.ə.bəl/", "Able to be trusted to work well or do what is promised.", "Đáng tin cậy", "Public buses here are clean and reliable."),
            ("opportunity", "noun", "/ˌɒp.əˈtʃuː.nə.ti/", "A situation that makes it possible to do something good.", "Cơ hội", "This course is a great opportunity to practice speaking."),
            ("challenge", "noun", "/ˈtʃæl.ɪndʒ/", "Something new and difficult that requires effort.", "Thử thách", "Learning a new language is an exciting challenge.")
        };

        foreach (var entry in starterPool)
        {
            if (items.Count >= wordCount) break;
            if (!exclude.Add(entry.Word)) continue;
            items.Add(new GeneratedCardItem(entry.Word, entry.Pos, entry.Ipa, entry.En, entry.Vi, entry.Ex));
        }

        return items;
    }

    private static List<string> ParseJsonStringList(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try
        {
            return JsonSerializer.Deserialize<List<string>>(json) ?? [];
        }
        catch (JsonException)
        {
            return [];
        }
    }

    private static List<string> ParseSeedWords(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return [];
        return raw.Split([',', '\n', '\r', ';'], StringSplitOptions.RemoveEmptyEntries)
            .Select(s => s.Trim())
            .Where(s => s.Length > 0)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
    }

    private static string NormalizeAnswer(string? raw) =>
        WhitespaceRegex().Replace((raw ?? string.Empty).Trim(), " ");

    private static VocabularyCard ToCardEntity(Guid deckId, GeneratedCardItem item, DateTimeOffset now) =>
        new()
        {
            Id = Guid.NewGuid(),
            DeckId = deckId,
            Word = item.Word,
            PartOfSpeech = item.PartOfSpeech,
            Ipa = item.Ipa,
            EnglishMeaning = item.EnglishMeaning,
            VietnameseMeaning = item.VietnameseMeaning,
            ExampleSentence = item.ExampleSentence,
            IsMastered = false,
            ReviewCount = 0,
            CorrectCount = 0,
            CreatedAtUtc = now
        };

    private static VocabularyDeckSummaryDto MapSummary(VocabularyDeck d)
    {
        var total = d.Cards.Count;
        var mastered = d.Cards.Count(c => c.IsMastered);
        var pct = total > 0 ? (int)Math.Round((double)mastered / total * 100.0) : 0;
        return new VocabularyDeckSummaryDto(
            d.Id,
            d.CurriculumTopicId,
            d.Title,
            d.Description,
            d.CefrLevel,
            d.StartupLevel,
            d.UnitNumber,
            d.IsCustom,
            total,
            mastered,
            pct,
            d.CreatedAtUtc,
            d.UpdatedAtUtc);
    }

    private static VocabularyDeckDetailDto MapDetail(VocabularyDeck d)
    {
        var orderedCards = d.Cards.OrderBy(c => c.CreatedAtUtc).Select(MapCard).ToList();
        var total = orderedCards.Count;
        var mastered = orderedCards.Count(c => c.IsMastered);
        var pct = total > 0 ? (int)Math.Round((double)mastered / total * 100.0) : 0;
        return new VocabularyDeckDetailDto(
            d.Id,
            d.CurriculumTopicId,
            d.Title,
            d.Description,
            d.CefrLevel,
            d.StartupLevel,
            d.UnitNumber,
            d.IsCustom,
            total,
            mastered,
            pct,
            orderedCards,
            d.CreatedAtUtc,
            d.UpdatedAtUtc);
    }

    private static VocabularyCardDto MapCard(VocabularyCard c) =>
        new(
            c.Id,
            c.DeckId,
            c.Word,
            c.PartOfSpeech,
            c.Ipa,
            c.EnglishMeaning,
            c.VietnameseMeaning,
            c.ExampleSentence,
            c.IsMastered,
            c.ReviewCount,
            c.CorrectCount,
            c.LastReviewedAtUtc,
            c.CreatedAtUtc);

    private sealed record GeneratedCardItem(
        string Word,
        string PartOfSpeech,
        string Ipa,
        string EnglishMeaning,
        string VietnameseMeaning,
        string ExampleSentence);

    private sealed class VocabularyDeckAiResponse
    {
        public List<VocabularyWordAiItem>? Words { get; set; }
    }

    private sealed class VocabularyWordAiItem
    {
        public string? Word { get; set; }
        public string? PartOfSpeech { get; set; }
        public string? Ipa { get; set; }
        public string? EnglishMeaning { get; set; }
        public string? VietnameseMeaning { get; set; }
        public string? ExampleSentence { get; set; }
    }

    private sealed class VocabularyReviewAiResponse
    {
        public List<VocabularyReviewAiItem>? Questions { get; set; }
    }

    private sealed class VocabularyReviewAiItem
    {
        public Guid CardId { get; set; }
        public string? Prompt { get; set; }
        public string? ContextSentence { get; set; }
        public List<string>? Options { get; set; }
        public string? CorrectAnswer { get; set; }
        public string? Explanation { get; set; }
    }

    [GeneratedRegex(@"\s+")]
    private static partial Regex WhitespaceRegex();
}
