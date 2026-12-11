using EnglishAi.Application.Abstractions.Persistence;
using Microsoft.EntityFrameworkCore;

namespace EnglishAi.Infrastructure.Persistence.Repositories;

public sealed class DbHealthProbe : IDbHealthProbe
{
    private readonly AppDbContext _db;

    public DbHealthProbe(AppDbContext db)
    {
        _db = db;
    }

    public async Task<bool> CanConnectAsync(CancellationToken ct)
    {
        try
        {
            await _db.Database.ExecuteSqlRawAsync("SELECT 1;", ct);
            return true;
        }
        catch
        {
            return false;
        }
    }
}
