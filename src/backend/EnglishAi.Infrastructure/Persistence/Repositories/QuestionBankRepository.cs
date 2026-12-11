using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace EnglishAi.Infrastructure.Persistence.Repositories;

public sealed class QuestionBankRepository : IQuestionBankRepository
{
    private readonly AppDbContext _db;

    public QuestionBankRepository(AppDbContext db)
    {
        _db = db;
    }

    public async Task<IReadOnlyList<QuestionBankItem>> QueryAsync(
        Skill skill,
        CefrLevel cefrLevel,
        QuestionSubMode? subMode,
        IReadOnlyCollection<Guid>? topicIds,
        int take,
        CancellationToken ct)
    {
        if (take <= 0)
        {
            return Array.Empty<QuestionBankItem>();
        }

        var query = _db.QuestionBank
            .AsNoTracking()
            .Where(q => q.Skill == skill && q.CefrLevel == cefrLevel);

        if (subMode.HasValue)
        {
            query = query.Where(q => q.SubMode == subMode.Value);
        }

        if (topicIds is { Count: > 0 })
        {
            var topicItems = await query
                .Where(q => q.TopicId.HasValue && topicIds.Contains(q.TopicId.Value))
                .OrderBy(q => q.CreatedAtUtc)
                .Take(take)
                .ToListAsync(ct);

            if (topicItems.Count >= take)
            {
                return topicItems;
            }

            var existingIds = topicItems.Select(x => x.Id).ToHashSet();
            var remaining = await query
                .Where(q => !existingIds.Contains(q.Id))
                .OrderBy(q => q.CreatedAtUtc)
                .Take(take - topicItems.Count)
                .ToListAsync(ct);

            topicItems.AddRange(remaining);
            return topicItems;
        }

        return await query
            .OrderBy(q => q.CreatedAtUtc)
            .Take(take)
            .ToListAsync(ct);
    }
}
