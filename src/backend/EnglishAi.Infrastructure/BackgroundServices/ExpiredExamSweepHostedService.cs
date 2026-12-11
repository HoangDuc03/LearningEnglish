using EnglishAi.Application.Abstractions.Exams;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace EnglishAi.Infrastructure.BackgroundServices;

public sealed class ExpiredExamSweepHostedService : BackgroundService
{
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<ExpiredExamSweepHostedService> _logger;
    private readonly TimeSpan _interval;

    public ExpiredExamSweepHostedService(
        IServiceScopeFactory scopeFactory,
        IConfiguration configuration,
        ILogger<ExpiredExamSweepHostedService> logger)
    {
        _scopeFactory = scopeFactory;
        _logger = logger;

        var seconds = configuration.GetValue<int?>("ExamSweep:IntervalSeconds") ?? 15;
        if (seconds < 1)
        {
            seconds = 1;
        }
        _interval = TimeSpan.FromSeconds(seconds);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(_interval);
        while (!stoppingToken.IsCancellationRequested && await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                using var scope = _scopeFactory.CreateScope();
                var sweeper = scope.ServiceProvider.GetRequiredService<IExamTimeoutSweeper>();
                var finalized = await sweeper.SweepExpiredExamsAsync(stoppingToken);
                if (finalized > 0)
                {
                    _logger.LogInformation("Finalized {Count} expired in-progress exam(s) as TimedOut.", finalized);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Error occurred while sweeping expired in-progress exams.");
            }
        }
    }
}
