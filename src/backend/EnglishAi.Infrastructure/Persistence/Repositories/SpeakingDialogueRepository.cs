using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace EnglishAi.Infrastructure.Persistence.Repositories;

public sealed class SpeakingDialogueRepository : ISpeakingDialogueRepository
{
    private readonly AppDbContext _db;

    public SpeakingDialogueRepository(AppDbContext db)
    {
        _db = db;
    }

    public async Task AddAsync(SpeakingDialogue dialogue, CancellationToken ct)
    {
        await _db.SpeakingDialogues.AddAsync(dialogue, ct);
    }

    public Task<SpeakingDialogue?> GetWithTurnsAsync(Guid dialogueId, CancellationToken ct) =>
        _db.SpeakingDialogues
            .Include(d => d.Topic)
            .Include(d => d.Turns.OrderBy(t => t.TurnIndex))
            .FirstOrDefaultAsync(d => d.Id == dialogueId, ct);

    public async Task AddTurnAsync(SpeakingTurn turn, CancellationToken ct)
    {
        await _db.SpeakingTurns.AddAsync(turn, ct);
    }

    public Task SaveChangesAsync(CancellationToken ct) =>
        _db.SaveChangesAsync(ct);
}
