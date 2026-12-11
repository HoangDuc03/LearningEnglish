using EnglishAi.Application.Abstractions.Ai;
using EnglishAi.Application.Abstractions.Media;
using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Application.Abstractions.Security;
using EnglishAi.Infrastructure.Ai;
using EnglishAi.Infrastructure.Auth;
using EnglishAi.Infrastructure.BackgroundServices;
using EnglishAi.Infrastructure.Media;
using EnglishAi.Infrastructure.Persistence;
using EnglishAi.Infrastructure.Persistence.Repositories;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace EnglishAi.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructure(
        this IServiceCollection services,
        IConfiguration configuration)
    {
        services.AddDbContext<AppDbContext>((sp, options) =>
        {
            var cfg = sp.GetRequiredService<IConfiguration>();
            var connectionString = cfg.GetConnectionString("DefaultConnection")
                ?? cfg["DATABASE_URL"]
                ?? "Host=localhost;Port=5432;Database=englishai;Username=postgres;Password=postgres";

            options.UseNpgsql(connectionString, npgsql =>
            {
                npgsql.MigrationsAssembly(typeof(AppDbContext).Assembly.FullName);
            });
            options.UseSnakeCaseNamingConvention();
        });

        services.AddOptions<AiOptions>()
            .Configure<IConfiguration>((opts, cfg) =>
            {
                cfg.GetSection(AiOptions.SectionName).Bind(opts);
                var envAllowPrivate = cfg["AI_ALLOW_PRIVATE_URLS"];
                if (!string.IsNullOrWhiteSpace(envAllowPrivate) &&
                    bool.TryParse(envAllowPrivate, out var parsedAllow))
                {
                    opts.AllowPrivateUrls = parsedAllow;
                }

                var envAllowedHosts = cfg["AI_ALLOWED_INTERNAL_HOSTS"];
                if (!string.IsNullOrWhiteSpace(envAllowedHosts))
                {
                    opts.AllowedInternalHosts = envAllowedHosts;
                }
            });

        services.AddOptions<JwtOptions>()
            .Configure<IConfiguration>((opts, cfg) =>
            {
                cfg.GetSection(JwtOptions.SectionName).Bind(opts);
                var envKey = cfg["JWT_SIGNING_KEY"];
                if (!string.IsNullOrWhiteSpace(envKey))
                {
                    opts.SigningKey = envKey;
                }
            });

        services.AddOptions<EdgeTtsOptions>()
            .Configure<IConfiguration>((opts, cfg) =>
            {
                cfg.GetSection(EdgeTtsOptions.SectionName).Bind(opts);
                var envEnabled = cfg["EDGE_TTS_ENABLED"];
                if (!string.IsNullOrWhiteSpace(envEnabled) &&
                    bool.TryParse(envEnabled, out var parsedEnabled))
                {
                    opts.Enabled = parsedEnabled;
                }
            });

        services.AddOptions<MediaOptions>()
            .Configure<IConfiguration>((opts, cfg) =>
            {
                cfg.GetSection(MediaOptions.SectionName).Bind(opts);
                if (string.IsNullOrWhiteSpace(opts.RootPath))
                {
                    var fallbackPath = !string.IsNullOrWhiteSpace(cfg["MediaStorage:RootPath"])
                        ? cfg["MediaStorage:RootPath"]
                        : cfg["MEDIA_STORAGE_PATH"];

                    opts.RootPath = !string.IsNullOrWhiteSpace(fallbackPath)
                        ? fallbackPath
                        : (OperatingSystem.IsLinux() && Directory.Exists("/app")
                            ? "/app/data/audio"
                            : Path.Combine(AppContext.BaseDirectory, "data", "audio"));
                }
            });

        services.AddHttpClient(OpenAiCompatibleGateway.HttpClientName)
            .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler
            {
                AllowAutoRedirect = false
            });

        services.AddScoped<IUserRepository, UserRepository>();
        services.AddScoped<IAiProviderConfigRepository, AiProviderConfigRepository>();
        services.AddScoped<ICurriculumTopicRepository, CurriculumTopicRepository>();
        services.AddScoped<IMediaAssetRepository, MediaAssetRepository>();
        services.AddScoped<IPracticeSessionRepository, PracticeSessionRepository>();
        services.AddScoped<ISpeakingDialogueRepository, SpeakingDialogueRepository>();
        services.AddScoped<IWritingSubmissionRepository, WritingSubmissionRepository>();
        services.AddScoped<IQuestionBankRepository, QuestionBankRepository>();
        services.AddScoped<IExamRepository, ExamRepository>();
        services.AddScoped<ISyllabusTemplateRepository, SyllabusTemplateRepository>();
        services.AddScoped<IHistoryRepository, HistoryRepository>();
        services.AddScoped<IVocabularyRepository, VocabularyRepository>();
        services.AddScoped<IDbHealthProbe, DbHealthProbe>();

        services.AddHostedService<ExpiredExamSweepHostedService>();

        services.AddSingleton<IMediaStorage, LocalMediaStorage>();
        services.AddSingleton<IEdgeTtsClient, EdgeTtsClient>();
        services.AddScoped<IAiGateway, OpenAiCompatibleGateway>();
        services.AddSingleton<IAiSecretProtector, DataProtectionSecretProtector>();
        services.AddSingleton<ISsrfUrlValidator, SsrfUrlValidator>();
        services.AddSingleton<ITokenService, JwtTokenService>();
        services.AddSingleton<IPasswordHasherService, IdentityPasswordHasherService>();

        return services;
    }
}
