namespace EnglishAi.Application.Abstractions.Exams;

public interface IExamTimeoutSweeper
{
    Task<int> SweepExpiredExamsAsync(CancellationToken ct);
}
