using System.Net.Sockets;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace EnglishAi.Infrastructure.Persistence.Seeding;

public static class DbInitializer
{
    private const int MaxStartupAttempts = 5;
    private static readonly TimeSpan RetryDelay = TimeSpan.FromSeconds(2);

    public static async Task InitializeAsync(IServiceProvider serviceProvider, CancellationToken ct = default)
    {
        var logger = serviceProvider.GetRequiredService<ILoggerFactory>().CreateLogger("DbInitializer");

        for (var attempt = 1; attempt <= MaxStartupAttempts; attempt++)
        {
            try
            {
                using var scope = serviceProvider.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

                logger.LogInformation("Applying EF Core migrations...");
                await db.Database.MigrateAsync(ct);

                logger.LogInformation("Running idempotent curriculum, sample syllabus, and question bank seeders...");
                await StartUpCurriculumSeeder.SeedAsync(db, ct);
                await SampleSyllabusSeeder.SeedAsync(db, ct);
                await QuestionBankSeeder.SeedAsync(db, ct);

                logger.LogInformation("Database initialization and seeding complete.");
                return;
            }
            catch (Exception ex) when (attempt < MaxStartupAttempts && !ct.IsCancellationRequested && IsTransientStartupException(ex))
            {
                logger.LogWarning(
                    ex,
                    "Transient database startup failure on attempt {Attempt}/{MaxAttempts}. Retrying in {DelaySeconds}s...",
                    attempt,
                    MaxStartupAttempts,
                    RetryDelay.TotalSeconds);
                await Task.Delay(RetryDelay, ct);
            }
        }
    }

    private static bool IsTransientStartupException(Exception ex)
    {
        for (Exception? current = ex; current is not null; current = current.InnerException)
        {
            if (current is NpgsqlException or SocketException or TimeoutException)
            {
                return true;
            }
        }

        return false;
    }
}
