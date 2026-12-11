using EnglishAi.Application.Abstractions.Ai;
using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Application.Abstractions.Security;
using EnglishAi.Application.DTOs;
using EnglishAi.Application.Services;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using Xunit;

namespace EnglishAi.IntegrationTests.Unit;

public sealed class VocabularyServiceTests
{
    [Fact]
    public async Task ImportCurriculumTopicAsync_GeneratesCardsAndIsIdempotentOnRepeatImport()
    {
        var userId = Guid.NewGuid();
        var topicId = Guid.NewGuid();
        var vocabRepo = new InMemoryVocabularyRepository();
        var topicRepo = new InMemoryCurriculumTopicRepository(new CurriculumTopic
        {
            Id = topicId,
            CefrLevel = CefrLevel.A2,
            StartupLevel = 2,
            UnitNumber = 3,
            Slug = "startup-2-u03",
            Title = "L2.U03: Travel Plans",
            Description = "Travel & reservations",
            VocabularyFocusJson = "[\"Hotels\",\"Transportation\"]"
        });
        var service = CreateService(vocabRepo, topicRepo, new StubAiGateway());

        var first = await service.ImportCurriculumTopicAsync(
            userId,
            new ImportCurriculumTopicRequest { CurriculumTopicId = topicId, WordCount = 6 },
            CancellationToken.None);

        Assert.Equal("L2.U03: Travel Plans", first.Title);
        Assert.Equal(6, first.TotalCards);
        Assert.False(first.IsCustom);

        var second = await service.ImportCurriculumTopicAsync(
            userId,
            new ImportCurriculumTopicRequest { CurriculumTopicId = topicId, WordCount = 6 },
            CancellationToken.None);

        Assert.Equal(first.Id, second.Id);
        Assert.Single(vocabRepo.Decks);
    }

    [Fact]
    public async Task AddCardAsync_WithOnlyWordAndVietnameseMeaning_AutoEnrichesMissingFields()
    {
        var userId = Guid.NewGuid();
        var vocabRepo = new InMemoryVocabularyRepository();
        var service = CreateService(vocabRepo, new InMemoryCurriculumTopicRepository(), new StubAiGateway());

        var deck = await service.CreateCustomDeckAsync(
            userId,
            new CreateCustomDeckRequest
            {
                Title = "My Daily Words",
                CefrLevel = CefrLevel.B1,
                GenerateWithAi = false
            },
            CancellationToken.None);

        var added = await service.AddCardAsync(
            userId,
            deck.Id,
            new UpsertVocabularyCardRequest
            {
                Word = "commute",
                VietnameseMeaning = "đi lại hằng ngày",
                AutoEnrich = true
            },
            CancellationToken.None);

        Assert.Equal("commute", added.Word);
        Assert.Equal("đi lại hằng ngày", added.VietnameseMeaning);
        Assert.Equal("/kəˈmjuːt/", added.Ipa);
        Assert.Equal("verb", added.PartOfSpeech);
        Assert.Contains("travel regularly", added.EnglishMeaning, StringComparison.OrdinalIgnoreCase);
        Assert.NotEmpty(added.ExampleSentence);
    }

    [Fact]
    public async Task GenerateAndSubmitReviewAsync_GradesMcqAndTypingAndUpdatesMastery()
    {
        var userId = Guid.NewGuid();
        var vocabRepo = new InMemoryVocabularyRepository();
        var service = CreateService(vocabRepo, new InMemoryCurriculumTopicRepository(), new StubAiGateway());

        var deck = await service.CreateCustomDeckAsync(
            userId,
            new CreateCustomDeckRequest
            {
                Title = "Work & Life",
                CefrLevel = CefrLevel.B1,
                GenerateWithAi = false
            },
            CancellationToken.None);

        var c1 = await service.AddCardAsync(userId, deck.Id, new UpsertVocabularyCardRequest
        {
            Word = "commute",
            PartOfSpeech = "verb",
            Ipa = "/kəˈmjuːt/",
            EnglishMeaning = "To travel regularly between home and work.",
            VietnameseMeaning = "đi lại hằng ngày",
            ExampleSentence = "I commute by train.",
            AutoEnrich = false
        }, CancellationToken.None);

        var c2 = await service.AddCardAsync(userId, deck.Id, new UpsertVocabularyCardRequest
        {
            Word = "colleague",
            PartOfSpeech = "noun",
            Ipa = "/ˈkɒl.iːɡ/",
            EnglishMeaning = "A person you work with.",
            VietnameseMeaning = "đồng nghiệp",
            ExampleSentence = "My colleague is helpful.",
            AutoEnrich = false
        }, CancellationToken.None);

        var review = await service.GenerateReviewAsync(
            userId,
            new GenerateVocabularyReviewRequest
            {
                DeckIds = [deck.Id],
                AnswerMode = VocabularyAnswerMode.Both,
                ExerciseType = VocabularyExerciseType.Both,
                QuestionCount = 2
            },
            CancellationToken.None);

        Assert.Equal(2, review.Questions.Count);
        Assert.Contains(review.Questions, q => q.AnswerMode == VocabularyAnswerMode.Mcq && q.Options.Count == 4);
        Assert.Contains(review.Questions, q => q.AnswerMode == VocabularyAnswerMode.Typing && q.Options.Count == 0);

        var submit = await service.SubmitReviewAsync(
            userId,
            new SubmitVocabularyReviewRequest
            {
                Answers =
                [
                    new SubmitVocabularyReviewAnswerItem
                    {
                        QuestionId = review.Questions[0].QuestionId,
                        CardId = review.Questions[0].CardId,
                        CorrectAnswer = review.Questions[0].CorrectAnswer,
                        UserAnswer = $"  {review.Questions[0].CorrectAnswer.ToUpperInvariant()}  "
                    },
                    new SubmitVocabularyReviewAnswerItem
                    {
                        QuestionId = review.Questions[1].QuestionId,
                        CardId = review.Questions[1].CardId,
                        CorrectAnswer = review.Questions[1].CorrectAnswer,
                        UserAnswer = "wrongword"
                    }
                ]
            },
            CancellationToken.None);

        Assert.Equal(1, submit.CorrectCount);
        Assert.Equal(2, submit.TotalQuestions);
        Assert.Equal(50m, submit.ScorePercent);

        var updatedDeck = await service.GetDeckAsync(userId, deck.Id, CancellationToken.None);
        Assert.Equal(1, updatedDeck.MasteredCards);
        Assert.Equal(50, updatedDeck.MasteryPercent);
        Assert.NotNull(updatedDeck.Cards.First(c => c.Id == c1.Id || c.Id == c2.Id).LastReviewedAtUtc);
    }

    private static VocabularyService CreateService(
        InMemoryVocabularyRepository vocabRepo,
        InMemoryCurriculumTopicRepository topicRepo,
        IAiGateway gateway)
    {
        var aiConfigRepo = new ActiveMockAiConfigRepo();
        var aiConfigService = new AiConfigService(
            aiConfigRepo,
            new PassThroughProtector(),
            new AllowAllSsrfValidator(),
            gateway);
        return new VocabularyService(vocabRepo, topicRepo, aiConfigService, gateway);
    }

    private sealed class StubAiGateway : IAiGateway
    {
        private static readonly System.Text.Json.JsonSerializerOptions WebJson =
            new(System.Text.Json.JsonSerializerDefaults.Web);

        public Task<AiConnectivityProbeResult> TestConnectivityAsync(
            AiConnectionSettings settings,
            CancellationToken ct,
            AiTestTarget target = AiTestTarget.All) =>
            Task.FromResult(new AiConnectivityProbeResult(true, true, true, true, 1, "ok"));

        public Task<T> CompleteJsonAsync<T>(
            AiConnectionSettings settings,
            string systemPrompt,
            string userPrompt,
            CancellationToken ct)
        {
            if (userPrompt.Contains("marker=vocabulary_enrich", StringComparison.Ordinal))
            {
                var json = """
                    {
                      "word": "commute",
                      "partOfSpeech": "verb",
                      "ipa": "/kəˈmjuːt/",
                      "englishMeaning": "To travel regularly between home and work.",
                      "vietnameseMeaning": "đi lại hằng ngày",
                      "exampleSentence": "She commutes to the office every morning."
                    }
                    """;
                return Task.FromResult(System.Text.Json.JsonSerializer.Deserialize<T>(json, WebJson)!);
            }

            if (userPrompt.Contains("marker=vocabulary_deck", StringComparison.Ordinal))
            {
                var json = """
                    {
                      "words": [
                        {"word":"reservation","partOfSpeech":"noun","ipa":"/ˌrez.ərˈveɪ.ʃən/","englishMeaning":"An arrangement to keep a room or table.","vietnameseMeaning":"đặt chỗ","exampleSentence":"I have a reservation."},
                        {"word":"luggage","partOfSpeech":"noun","ipa":"/ˈlʌɡ.ɪdʒ/","englishMeaning":"Bags and suitcases for travel.","vietnameseMeaning":"hành lý","exampleSentence":"Check your luggage."},
                        {"word":"departure","partOfSpeech":"noun","ipa":"/dɪˈpɑː.tʃər/","englishMeaning":"The act of leaving a place.","vietnameseMeaning":"sự khởi hành","exampleSentence":"The departure is at 8."},
                        {"word":"boarding","partOfSpeech":"noun","ipa":"/ˈbɔː.dɪŋ/","englishMeaning":"Getting onto a plane or ship.","vietnameseMeaning":"lên máy bay","exampleSentence":"Boarding starts soon."},
                        {"word":"itinerary","partOfSpeech":"noun","ipa":"/aɪˈtɪn.ə.rer.i/","englishMeaning":"A detailed plan for a journey.","vietnameseMeaning":"lịch trình","exampleSentence":"Here is our itinerary."},
                        {"word":"destination","partOfSpeech":"noun","ipa":"/ˌdes.tɪˈneɪ.ʃən/","englishMeaning":"The place where someone is going.","vietnameseMeaning":"điểm đến","exampleSentence":"Paris is our destination."}
                      ]
                    }
                    """;
                return Task.FromResult(System.Text.Json.JsonSerializer.Deserialize<T>(json, WebJson)!);
            }

            return Task.FromResult(System.Text.Json.JsonSerializer.Deserialize<T>("{\"questions\":[]}", WebJson)!);
        }

        public Task<string> TranscribeAsync(AiConnectionSettings settings, Stream audioStream, string fileName, string contentType, CancellationToken ct) =>
            Task.FromResult("ok");

        public Task<byte[]> SynthesizeSpeechAsync(AiConnectionSettings settings, string text, string voice = "alloy", CancellationToken ct = default) =>
            Task.FromResult(new byte[64]);
    }

    private sealed class InMemoryVocabularyRepository : IVocabularyRepository
    {
        public List<VocabularyDeck> Decks { get; } = [];

        public Task<IReadOnlyList<VocabularyDeck>> ListDecksByUserAsync(Guid userId, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<VocabularyDeck>>(Decks.Where(d => d.UserId == userId).ToList());

        public Task<VocabularyDeck?> GetDeckWithCardsAsync(Guid deckId, Guid userId, CancellationToken ct) =>
            Task.FromResult(Decks.FirstOrDefault(d => d.Id == deckId && d.UserId == userId));

        public Task<VocabularyDeck?> FindByCurriculumTopicAsync(Guid userId, Guid curriculumTopicId, CancellationToken ct) =>
            Task.FromResult(Decks.FirstOrDefault(d => d.UserId == userId && d.CurriculumTopicId == curriculumTopicId));

        public Task<VocabularyCard?> GetCardByIdAsync(Guid cardId, Guid userId, CancellationToken ct) =>
            Task.FromResult(Decks.Where(d => d.UserId == userId).SelectMany(d => d.Cards).FirstOrDefault(c => c.Id == cardId));

        public Task<IReadOnlyList<VocabularyCard>> GetCardsByDeckIdsAsync(Guid userId, IReadOnlyCollection<Guid> deckIds, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<VocabularyCard>>(
                Decks.Where(d => d.UserId == userId && deckIds.Contains(d.Id)).SelectMany(d => d.Cards).ToList());

        public Task<IReadOnlyList<VocabularyCard>> GetCardsByIdsAsync(Guid userId, IReadOnlyCollection<Guid> cardIds, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<VocabularyCard>>(
                Decks.Where(d => d.UserId == userId).SelectMany(d => d.Cards).Where(c => cardIds.Contains(c.Id)).ToList());

        public Task AddDeckAsync(VocabularyDeck deck, CancellationToken ct)
        {
            foreach (var c in deck.Cards) c.Deck = deck;
            Decks.Add(deck);
            return Task.CompletedTask;
        }

        public void RemoveDeck(VocabularyDeck deck) => Decks.Remove(deck);

        public Task AddCardsAsync(IEnumerable<VocabularyCard> cards, CancellationToken ct)
        {
            foreach (var c in cards)
            {
                var deck = Decks.First(d => d.Id == c.DeckId);
                c.Deck = deck;
                deck.Cards.Add(c);
            }
            return Task.CompletedTask;
        }

        public void RemoveCard(VocabularyCard card) => card.Deck?.Cards.Remove(card);
        public Task SaveChangesAsync(CancellationToken ct) => Task.CompletedTask;
    }

    private sealed class InMemoryCurriculumTopicRepository(params CurriculumTopic[] initial) : ICurriculumTopicRepository
    {
        private readonly List<CurriculumTopic> _topics = [.. initial];
        public Task<IReadOnlyList<CurriculumTopic>> ListAsync(CefrLevel? cefrLevel, short? startupLevel, string? search, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<CurriculumTopic>>(_topics);
        public Task<IReadOnlyList<CurriculumTopic>> GetByIdsAsync(IReadOnlyCollection<Guid> ids, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<CurriculumTopic>>(_topics.Where(t => ids.Contains(t.Id)).ToList());
        public Task<CurriculumTopic?> GetByIdAsync(Guid id, CancellationToken ct) =>
            Task.FromResult(_topics.FirstOrDefault(t => t.Id == id));
    }

    private sealed class ActiveMockAiConfigRepo : IAiProviderConfigRepository
    {
        public Task<IReadOnlyList<AiProviderConfig>> ListByUserAsync(Guid userId, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<AiProviderConfig>>([]);
        public Task<AiProviderConfig?> GetByIdAsync(Guid id, Guid userId, CancellationToken ct) =>
            Task.FromResult<AiProviderConfig?>(null);
        public Task<AiProviderConfig?> GetActiveByUserAsync(Guid userId, CancellationToken ct) =>
            Task.FromResult<AiProviderConfig?>(new AiProviderConfig
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                ProviderMode = ProviderMode.Mock,
                BaseUrl = "mock://local",
                IsActive = true
            });
        public Task DeactivateAllForUserAsync(Guid userId, CancellationToken ct) => Task.CompletedTask;
        public Task AddAsync(AiProviderConfig config, CancellationToken ct) => Task.CompletedTask;
        public Task SaveChangesAsync(CancellationToken ct) => Task.CompletedTask;
    }

    private sealed class PassThroughProtector : IAiSecretProtector
    {
        public string Protect(string plaintext) => plaintext;
        public string Unprotect(string ciphertext) => ciphertext;
        public string Mask(string? plaintext) => "****";
    }

    private sealed class AllowAllSsrfValidator : ISsrfUrlValidator
    {
        public Task ValidateAsync(string url, CancellationToken ct) => Task.CompletedTask;
    }
}
