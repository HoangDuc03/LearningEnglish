using EnglishAi.Domain.Entities;

namespace EnglishAi.Application.Abstractions.Persistence;

public interface IHistoryRepository
{
    Task<IReadOnlyList<Exam>> ListExamsByUserAsync(Guid userId, CancellationToken ct);
    Task<IReadOnlyList<SpeakingDialogue>> ListStandaloneDialoguesByUserAsync(Guid userId, CancellationToken ct);
    Task<IReadOnlyList<WritingSubmission>> ListStandaloneWritingsByUserAsync(Guid userId, CancellationToken ct);
    Task<Exam?> GetExamDetailAsync(Guid attemptId, CancellationToken ct);
    Task<SpeakingDialogue?> GetStandaloneDialogueDetailAsync(Guid attemptId, CancellationToken ct);
    Task<WritingSubmission?> GetStandaloneWritingDetailAsync(Guid attemptId, CancellationToken ct);
}
