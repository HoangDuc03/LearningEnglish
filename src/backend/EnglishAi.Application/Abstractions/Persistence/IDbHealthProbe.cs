namespace EnglishAi.Application.Abstractions.Persistence;

public interface IDbHealthProbe
{
    Task<bool> CanConnectAsync(CancellationToken ct);
}
