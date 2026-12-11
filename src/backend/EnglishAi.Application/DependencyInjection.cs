using EnglishAi.Application.Abstractions.Exams;
using EnglishAi.Application.Services;
using EnglishAi.Application.Validators;
using FluentValidation;
using Microsoft.Extensions.DependencyInjection;

namespace EnglishAi.Application;

public static class DependencyInjection
{
    public static IServiceCollection AddApplication(this IServiceCollection services)
    {
        services.AddValidatorsFromAssemblyContaining<RegisterRequestValidator>();

        services.AddScoped<AuthService>();
        services.AddScoped<AiConfigService>();
        services.AddScoped<CurriculumService>();
        services.AddScoped<MediaService>();
        services.AddScoped<ListeningPracticeService>();
        services.AddScoped<SpeakingPracticeService>();
        services.AddScoped<ReadingPracticeService>();
        services.AddScoped<WritingPracticeService>();

        services.AddScoped<ExamService>();
        services.AddScoped<IExamTimeoutSweeper>(sp => sp.GetRequiredService<ExamService>());
        services.AddScoped<SyllabusService>();
        services.AddScoped<HistoryService>();
        services.AddScoped<VocabularyService>();

        return services;
    }
}
