using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace EnglishAi.Infrastructure.Persistence.Repositories;

public sealed class VocabularyRepository : IVocabularyRepository
{
    private readonly AppDbContext _db;

    public VocabularyRepository(AppDbContext db)
    {
        _db = db;
    }

    public async Task<IReadOnlyList<VocabularyDeck>> ListDecksByUserAsync(Guid userId, CancellationToken ct) =>
        await _db.VocabularyDecks
            .Include(d => d.Cards)
            .Where(d => d.UserId == userId)
            .OrderByDescending(d => d.UpdatedAtUtc)
            .ToListAsync(ct);

    public async Task<VocabularyDeck?> GetDeckWithCardsAsync(Guid deckId, Guid userId, CancellationToken ct) =>
        await _db.VocabularyDecks
            .Include(d => d.Cards.OrderBy(c => c.CreatedAtUtc))
            .FirstOrDefaultAsync(d => d.Id == deckId && d.UserId == userId, ct);

    public async Task<VocabularyDeck?> FindByCurriculumTopicAsync(Guid userId, Guid curriculumTopicId, CancellationToken ct) =>
        await _db.VocabularyDecks
            .Include(d => d.Cards.OrderBy(c => c.CreatedAtUtc))
            .FirstOrDefaultAsync(d => d.UserId == userId && d.CurriculumTopicId == curriculumTopicId, ct);

    public async Task<VocabularyCard?> GetCardByIdAsync(Guid cardId, Guid userId, CancellationToken ct) =>
        await _db.VocabularyCards
            .Include(c => c.Deck)
            .FirstOrDefaultAsync(c => c.Id == cardId && c.Deck != null && c.Deck.UserId == userId, ct);

    public async Task<IReadOnlyList<VocabularyCard>> GetCardsByDeckIdsAsync(
        Guid userId,
        IReadOnlyCollection<Guid> deckIds,
        CancellationToken ct)
    {
        if (deckIds.Count == 0)
        {
            return Array.Empty<VocabularyCard>();
        }

        return await _db.VocabularyCards
            .Include(c => c.Deck)
            .Where(c => deckIds.Contains(c.DeckId) && c.Deck != null && c.Deck.UserId == userId)
            .OrderBy(c => c.IsMastered)
            .ThenBy(c => c.CreatedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<IReadOnlyList<VocabularyCard>> GetCardsByIdsAsync(
        Guid userId,
        IReadOnlyCollection<Guid> cardIds,
        CancellationToken ct)
    {
        if (cardIds.Count == 0)
        {
            return Array.Empty<VocabularyCard>();
        }

        return await _db.VocabularyCards
            .Include(c => c.Deck)
            .Where(c => cardIds.Contains(c.Id) && c.Deck != null && c.Deck.UserId == userId)
            .ToListAsync(ct);
    }

    public Task AddDeckAsync(VocabularyDeck deck, CancellationToken ct) =>
        _db.VocabularyDecks.AddAsync(deck, ct).AsTask();

    public void RemoveDeck(VocabularyDeck deck) =>
        _db.VocabularyDecks.Remove(deck);

    public Task AddCardsAsync(IEnumerable<VocabularyCard> cards, CancellationToken ct) =>
        _db.VocabularyCards.AddRangeAsync(cards, ct);

    public void RemoveCard(VocabularyCard card) =>
        _db.VocabularyCards.Remove(card);

    public Task SaveChangesAsync(CancellationToken ct) =>
        _db.SaveChangesAsync(ct);
}
