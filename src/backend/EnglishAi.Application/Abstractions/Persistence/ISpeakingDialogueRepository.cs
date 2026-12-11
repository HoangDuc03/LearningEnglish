using EnglishAi.Domain.Entities;

namespace EnglishAi.Application.Abstractions.Persistence;

public interface ISpeakingDialogueRepository
{
    Task AddAsync(SpeakingDialogue dialogue, CancellationToken ct);
    Task<SpeakingDialogue?> GetWithTurnsAsync(Guid dialogueId, CancellationToken ct);
    Task AddTurnAsync(SpeakingTurn turn, CancellationToken ct);
    Task SaveChangesAsync(CancellationToken ct);
}
