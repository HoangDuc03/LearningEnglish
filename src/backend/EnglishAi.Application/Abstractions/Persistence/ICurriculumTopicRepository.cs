using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;

namespace EnglishAi.Application.Abstractions.Persistence;

public interface ICurriculumTopicRepository
{
    Task<IReadOnlyList<CurriculumTopic>> ListAsync(
        CefrLevel? cefr,
        short? startupLevel,
        string? search,
        CancellationToken ct);

    Task<CurriculumTopic?> GetByIdAsync(Guid id, CancellationToken ct);

    Task<IReadOnlyList<CurriculumTopic>> GetByIdsAsync(
        IReadOnlyCollection<Guid> ids,
        CancellationToken ct);
}
