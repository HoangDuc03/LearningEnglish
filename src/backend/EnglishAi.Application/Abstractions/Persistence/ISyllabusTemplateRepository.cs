using EnglishAi.Domain.Entities;

namespace EnglishAi.Application.Abstractions.Persistence;

public interface ISyllabusTemplateRepository
{
    Task<IReadOnlyList<SyllabusTemplate>> ListSamplesAsync(CancellationToken ct);
    Task<IReadOnlyList<SyllabusTemplate>> ListByOwnerAsync(Guid userId, CancellationToken ct);
    Task<SyllabusTemplate?> GetByIdAsync(Guid id, CancellationToken ct);
    Task AddAsync(SyllabusTemplate template, CancellationToken ct);
    Task SaveChangesAsync(CancellationToken ct);
}
