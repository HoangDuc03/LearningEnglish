using EnglishAi.Domain.Entities;

namespace EnglishAi.Application.Abstractions.Persistence;

public interface IVocabularyRepository
{
    Task<IReadOnlyList<VocabularyDeck>> ListDecksByUserAsync(Guid userId, CancellationToken ct);
    Task<VocabularyDeck?> GetDeckWithCardsAsync(Guid deckId, Guid userId, CancellationToken ct);
    Task<VocabularyDeck?> FindByCurriculumTopicAsync(Guid userId, Guid curriculumTopicId, CancellationToken ct);
    Task<VocabularyCard?> GetCardByIdAsync(Guid cardId, Guid userId, CancellationToken ct);
    Task<IReadOnlyList<VocabularyCard>> GetCardsByDeckIdsAsync(Guid userId, IReadOnlyCollection<Guid> deckIds, CancellationToken ct);
    Task<IReadOnlyList<VocabularyCard>> GetCardsByIdsAsync(Guid userId, IReadOnlyCollection<Guid> cardIds, CancellationToken ct);
    Task AddDeckAsync(VocabularyDeck deck, CancellationToken ct);
    void RemoveDeck(VocabularyDeck deck);
    Task AddCardsAsync(IEnumerable<VocabularyCard> cards, CancellationToken ct);
    void RemoveCard(VocabularyCard card);
    Task SaveChangesAsync(CancellationToken ct);
}
