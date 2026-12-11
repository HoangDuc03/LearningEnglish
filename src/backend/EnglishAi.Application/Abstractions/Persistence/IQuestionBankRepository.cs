using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;

namespace EnglishAi.Application.Abstractions.Persistence;

public interface IQuestionBankRepository
{
    Task<IReadOnlyList<QuestionBankItem>> QueryAsync(
        Skill skill,
        CefrLevel cefrLevel,
        QuestionSubMode? subMode,
        IReadOnlyCollection<Guid>? topicIds,
        int take,
        CancellationToken ct);
}
