using System.Text.Json;
using EnglishAi.Application.Abstractions.Ai;
using EnglishAi.Application.Abstractions.Exams;
using EnglishAi.Application.Abstractions.Media;
using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Application.Abstractions.Security;
using EnglishAi.Application.DTOs;
using EnglishAi.Application.Services;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using EnglishAi.Infrastructure.BackgroundServices;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Xunit;

namespace EnglishAi.IntegrationTests.Unit;

public sealed class ExamSweeperTests
{
    [Theory]
    [InlineData("InvalidOperation")]
    [InlineData("Timeout")]
    [InlineData("OperationCanceled")]
    public async Task SweepExpiredExamsAsync_WhenNonConcurrencyExceptionOccurs_PropagatesWithoutSwallowing(string exceptionKind)
    {
        var exam = CreateExpiredInProgressExam(Guid.NewGuid());
        var fakeExams = new FakeExamRepository([exam], _ => exceptionKind switch
        {
            "InvalidOperation" => new InvalidOperationException("Simulated DB failure"),
            "Timeout" => new TimeoutException("Simulated DB timeout"),
            "OperationCanceled" => new OperationCanceledException("Simulated cancellation"),
            _ => throw new ArgumentOutOfRangeException(nameof(exceptionKind), exceptionKind, null)
        });

        var sut = CreateExamService(fakeExams);

        Func<Task> act = () => sut.SweepExpiredExamsAsync(CancellationToken.None);

        switch (exceptionKind)
        {
            case "InvalidOperation":
                await act.Should().ThrowAsync<InvalidOperationException>().WithMessage("Simulated DB failure");
                break;
            case "Timeout":
                await act.Should().ThrowAsync<TimeoutException>().WithMessage("Simulated DB timeout");
                break;
            case "OperationCanceled":
                await act.Should().ThrowAsync<OperationCanceledException>().WithMessage("Simulated cancellation");
                break;
        }

        fakeExams.SaveCalls.Should().Be(1);
    }

    [Theory]
    [InlineData("DbUpdateConcurrency")]
    [InlineData("DbUpdate")]
    [InlineData("WrappedDbUpdateConcurrency")]
    public async Task SweepExpiredExamsAsync_WhenPersistenceConflictOccursOnFirstExam_SkipsConflictAndFinalizesNextExam(string conflictKind)
    {
        var exam1 = CreateExpiredInProgressExam(Guid.NewGuid(), expiresOffsetSeconds: -40);
        var exam2 = CreateExpiredInProgressExam(Guid.NewGuid(), expiresOffsetSeconds: -30);

        var fakeExams = new FakeExamRepository([exam1, exam2], callNumber =>
        {
            if (callNumber != 1)
            {
                return null;
            }

            return conflictKind switch
            {
                "DbUpdateConcurrency" => new DbUpdateConcurrencyException("concurrent submit"),
                "DbUpdate" => new DbUpdateException("unique constraint", new InvalidOperationException("23505")),
                "WrappedDbUpdateConcurrency" => new InvalidOperationException("wrapper", new DbUpdateConcurrencyException("inner")),
                _ => throw new ArgumentOutOfRangeException(nameof(conflictKind), conflictKind, null)
            };
        });

        var sut = CreateExamService(fakeExams);

        var finalized = await sut.SweepExpiredExamsAsync(CancellationToken.None);

        finalized.Should().Be(1);
        fakeExams.SaveCalls.Should().Be(2);
        exam2.Status.Should().Be(ExamStatus.TimedOut);
        exam2.SubmittedAtUtc.Should().NotBeNull();
    }

    [Fact]
    public async Task ExpiredExamSweepHostedService_WhenSweeperThrowsNonConcurrencyException_LogsErrorAndContinuesToNextTick()
    {
        var secondTickCompleted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var sweeper = new FakeTimeoutSweeper((callCount, _) =>
        {
            if (callCount == 1)
            {
                throw new InvalidOperationException("Simulated DB failure");
            }

            secondTickCompleted.TrySetResult();
            return Task.FromResult(1);
        });

        var services = new ServiceCollection();
        services.AddScoped<IExamTimeoutSweeper>(_ => sweeper);
        await using var provider = services.BuildServiceProvider();

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ExamSweep:IntervalSeconds"] = "1"
            })
            .Build();
        var logger = new CapturingLogger<ExpiredExamSweepHostedService>();
        using var hostedService = new ExpiredExamSweepHostedService(
            provider.GetRequiredService<IServiceScopeFactory>(),
            config,
            logger);

        await hostedService.StartAsync(CancellationToken.None);
        await secondTickCompleted.Task.WaitAsync(TimeSpan.FromSeconds(10));
        await hostedService.StopAsync(CancellationToken.None);

        sweeper.CallCount.Should().BeGreaterThanOrEqualTo(2);
        logger.Entries.Should().Contain(e =>
            e.LogLevel == LogLevel.Error &&
            e.Exception is InvalidOperationException &&
            e.Message.Contains("Error occurred while sweeping expired in-progress exams.", StringComparison.Ordinal));
        logger.Entries.Should().Contain(e =>
            e.LogLevel == LogLevel.Information &&
            e.Message.Contains("Finalized 1 expired in-progress exam(s) as TimedOut.", StringComparison.Ordinal));
    }

    [Fact]
    public async Task ExpiredExamSweepHostedService_WhenStoppingTokenCancelled_ExitsCleanlyWithoutErrorLog()
    {
        var firstTickEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var sweeper = new FakeTimeoutSweeper(async (_, ct) =>
        {
            firstTickEntered.TrySetResult();
            await Task.Delay(Timeout.InfiniteTimeSpan, ct);
            return 0;
        });

        var services = new ServiceCollection();
        services.AddScoped<IExamTimeoutSweeper>(_ => sweeper);
        await using var provider = services.BuildServiceProvider();

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ExamSweep:IntervalSeconds"] = "1"
            })
            .Build();
        var logger = new CapturingLogger<ExpiredExamSweepHostedService>();
        using var hostedService = new ExpiredExamSweepHostedService(
            provider.GetRequiredService<IServiceScopeFactory>(),
            config,
            logger);

        await hostedService.StartAsync(CancellationToken.None);
        await firstTickEntered.Task.WaitAsync(TimeSpan.FromSeconds(10));
        await hostedService.StopAsync(CancellationToken.None);

        sweeper.CallCount.Should().Be(1);
        logger.Entries.Should().NotContain(e => e.LogLevel >= LogLevel.Error);
    }

    private static Exam CreateExpiredInProgressExam(Guid examId, int expiresOffsetSeconds = -30)
    {
        var now = DateTimeOffset.UtcNow;
        var questionId = Guid.NewGuid();
        var snapshotJson = JsonSerializer.Serialize(new
        {
            questionType = "Mcq",
            prompt = "Choose the best answer.",
            passage = "Short passage.",
            options = new[] { "A", "B", "C" },
            correctAnswer = "A",
            explanation = "Option A is correct."
        });

        var exam = new Exam
        {
            Id = examId,
            UserId = Guid.NewGuid(),
            Title = "Expired Unit Exam",
            Mode = ExamMode.FourSkillExam,
            CefrLevel = CefrLevel.A2,
            SkillsJson = "[\"Reading\"]",
            TopicIdsJson = "[]",
            SuggestedDurationSec = 300,
            ConfiguredDurationSec = 300,
            Status = ExamStatus.InProgress,
            StartedAtUtc = now.AddMinutes(-10),
            ExpiresAtUtc = now.AddSeconds(expiresOffsetSeconds),
            CreatedAtUtc = now.AddMinutes(-11)
        };

        exam.Questions.Add(new ExamQuestion
        {
            Id = questionId,
            ExamId = examId,
            Skill = Skill.Reading,
            OrderIndex = 1,
            SnapshotJson = snapshotJson,
            Exam = exam
        });

        return exam;
    }

    private static ExamService CreateExamService(IExamRepository examRepository)
    {
        var aiGateway = new NoOpAiGateway();
        var aiConfigService = new AiConfigService(
            new NoOpAiProviderConfigRepository(),
            new NoOpAiSecretProtector(),
            new NoOpSsrfUrlValidator(),
            aiGateway);

        return new ExamService(
            aiConfigService,
            aiGateway,
            new NoOpCurriculumTopicRepository(),
            new NoOpQuestionBankRepository(),
            new NoOpMediaStorage(),
            new NoOpMediaAssetRepository(),
            examRepository,
            new NoOpSyllabusTemplateRepository());
    }

    private sealed class FakeExamRepository : IExamRepository
    {
        private readonly IReadOnlyList<Exam> _expired;
        private readonly Func<int, Exception?> _onSave;

        public FakeExamRepository(IReadOnlyList<Exam> expired, Func<int, Exception?> onSave)
        {
            _expired = expired;
            _onSave = onSave;
        }

        public int SaveCalls { get; private set; }

        public Task AddAsync(Exam exam, CancellationToken ct) => Task.CompletedTask;

        public Task<Exam?> GetByIdWithDetailsAsync(Guid examId, CancellationToken ct) =>
            Task.FromResult(_expired.FirstOrDefault(e => e.Id == examId));

        public Task AddAnswersAsync(IEnumerable<ExamAnswer> answers, CancellationToken ct) => Task.CompletedTask;

        public Task<IReadOnlyList<Exam>> GetExpiredInProgressAsync(DateTimeOffset graceCutoffUtc, int batchSize, CancellationToken ct) =>
            Task.FromResult(_expired);

        public Task SaveChangesAsync(CancellationToken ct)
        {
            SaveCalls++;
            var ex = _onSave(SaveCalls);
            if (ex is not null)
            {
                throw ex;
            }

            return Task.CompletedTask;
        }
    }

    private sealed class FakeTimeoutSweeper : IExamTimeoutSweeper
    {
        private readonly Func<int, CancellationToken, Task<int>> _handler;
        private int _callCount;

        public FakeTimeoutSweeper(Func<int, CancellationToken, Task<int>> handler)
        {
            _handler = handler;
        }

        public int CallCount => Volatile.Read(ref _callCount);

        public Task<int> SweepExpiredExamsAsync(CancellationToken ct)
        {
            var count = Interlocked.Increment(ref _callCount);
            return _handler(count, ct);
        }
    }

    private sealed record CapturedLogEntry(LogLevel LogLevel, string Message, Exception? Exception);

    private sealed class CapturingLogger<T> : ILogger<T>
    {
        private readonly object _gate = new();
        private readonly List<CapturedLogEntry> _entries = [];

        public IReadOnlyList<CapturedLogEntry> Entries
        {
            get
            {
                lock (_gate)
                {
                    return _entries.ToList();
                }
            }
        }

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(
            LogLevel logLevel,
            EventId eventId,
            TState state,
            Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            lock (_gate)
            {
                _entries.Add(new CapturedLogEntry(logLevel, formatter(state, exception), exception));
            }
        }
    }

    private sealed class NoOpAiGateway : IAiGateway
    {
        public Task<AiConnectivityProbeResult> TestConnectivityAsync(
            AiConnectionSettings settings,
            CancellationToken ct,
            AiTestTarget target = AiTestTarget.All) =>
            Task.FromResult(new AiConnectivityProbeResult(true, true, true, true, 1, "ok"));

        public Task<T> CompleteJsonAsync<T>(AiConnectionSettings settings, string systemPrompt, string userPrompt, CancellationToken ct) =>
            throw new NotSupportedException();

        public Task<string> TranscribeAsync(AiConnectionSettings settings, Stream audioStream, string fileName, string contentType, CancellationToken ct) =>
            Task.FromResult(string.Empty);

        public Task<byte[]> SynthesizeSpeechAsync(AiConnectionSettings settings, string text, string voice = "alloy", CancellationToken ct = default) =>
            Task.FromResult(Array.Empty<byte>());
    }

    private sealed class NoOpAiProviderConfigRepository : IAiProviderConfigRepository
    {
        public Task<IReadOnlyList<AiProviderConfig>> ListByUserAsync(Guid userId, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<AiProviderConfig>>([]);

        public Task<AiProviderConfig?> GetByIdAsync(Guid id, Guid userId, CancellationToken ct) =>
            Task.FromResult<AiProviderConfig?>(null);

        public Task<AiProviderConfig?> GetActiveByUserAsync(Guid userId, CancellationToken ct) =>
            Task.FromResult<AiProviderConfig?>(null);

        public Task DeactivateAllForUserAsync(Guid userId, CancellationToken ct) => Task.CompletedTask;

        public Task AddAsync(AiProviderConfig config, CancellationToken ct) => Task.CompletedTask;

        public Task SaveChangesAsync(CancellationToken ct) => Task.CompletedTask;
    }

    private sealed class NoOpAiSecretProtector : IAiSecretProtector
    {
        public string Protect(string plaintext) => plaintext;
        public string Unprotect(string ciphertext) => ciphertext;
        public string Mask(string? plaintext) => "****";
    }

    private sealed class NoOpSsrfUrlValidator : ISsrfUrlValidator
    {
        public Task ValidateAsync(string url, CancellationToken ct) => Task.CompletedTask;
    }

    private sealed class NoOpCurriculumTopicRepository : ICurriculumTopicRepository
    {
        public Task<IReadOnlyList<CurriculumTopic>> ListAsync(CefrLevel? cefr, short? startupLevel, string? search, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<CurriculumTopic>>([]);

        public Task<CurriculumTopic?> GetByIdAsync(Guid id, CancellationToken ct) =>
            Task.FromResult<CurriculumTopic?>(null);

        public Task<IReadOnlyList<CurriculumTopic>> GetByIdsAsync(IReadOnlyCollection<Guid> ids, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<CurriculumTopic>>([]);
    }

    private sealed class NoOpQuestionBankRepository : IQuestionBankRepository
    {
        public Task<IReadOnlyList<QuestionBankItem>> QueryAsync(
            Skill skill,
            CefrLevel cefrLevel,
            QuestionSubMode? subMode,
            IReadOnlyCollection<Guid>? topicIds,
            int take,
            CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<QuestionBankItem>>([]);
    }

    private sealed class NoOpMediaStorage : IMediaStorage
    {
        public Task<string> SaveAsync(Guid userId, Guid assetId, string extension, ReadOnlyMemory<byte> content, CancellationToken ct) =>
            Task.FromResult(string.Empty);

        public string GetAbsolutePath(string relativeStoragePath) => relativeStoragePath;

        public bool Exists(string relativeStoragePath) => false;
    }

    private sealed class NoOpMediaAssetRepository : IMediaAssetRepository
    {
        public Task AddAsync(MediaAsset asset, CancellationToken ct) => Task.CompletedTask;

        public Task<MediaAsset?> GetByIdAsync(Guid id, CancellationToken ct) =>
            Task.FromResult<MediaAsset?>(null);

        public Task SaveChangesAsync(CancellationToken ct) => Task.CompletedTask;
    }

    private sealed class NoOpSyllabusTemplateRepository : ISyllabusTemplateRepository
    {
        public Task<IReadOnlyList<SyllabusTemplate>> ListSamplesAsync(CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<SyllabusTemplate>>([]);

        public Task<IReadOnlyList<SyllabusTemplate>> ListByOwnerAsync(Guid userId, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<SyllabusTemplate>>([]);

        public Task<SyllabusTemplate?> GetByIdAsync(Guid id, CancellationToken ct) =>
            Task.FromResult<SyllabusTemplate?>(null);

        public Task AddAsync(SyllabusTemplate template, CancellationToken ct) => Task.CompletedTask;

        public Task SaveChangesAsync(CancellationToken ct) => Task.CompletedTask;
    }
}
