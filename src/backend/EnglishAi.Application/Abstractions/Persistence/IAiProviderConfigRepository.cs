using EnglishAi.Domain.Entities;

namespace EnglishAi.Application.Abstractions.Persistence;

public interface IAiProviderConfigRepository
{
    Task<IReadOnlyList<AiProviderConfig>> ListByUserAsync(Guid userId, CancellationToken ct);
    Task<AiProviderConfig?> GetByIdAsync(Guid id, Guid userId, CancellationToken ct);
    Task<AiProviderConfig?> GetActiveByUserAsync(Guid userId, CancellationToken ct);
    Task DeactivateAllForUserAsync(Guid userId, CancellationToken ct);
    Task AddAsync(AiProviderConfig config, CancellationToken ct);
    Task SaveChangesAsync(CancellationToken ct);
}
