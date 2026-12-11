using EnglishAi.Application.DTOs;
using EnglishAi.Domain.Enums;
using FluentValidation;

namespace EnglishAi.Application.Validators;

public sealed class UpsertAiConfigRequestValidator : AbstractValidator<UpsertAiConfigRequest>
{
    public UpsertAiConfigRequestValidator()
    {
        RuleFor(x => x.Name)
            .NotEmpty()
            .MaximumLength(100);

        RuleFor(x => x.ProviderMode)
            .IsInEnum();

        RuleFor(x => x.BaseUrl)
            .MaximumLength(500);

        RuleFor(x => x.BaseUrl)
            .NotEmpty()
            .WithMessage("Either BaseUrl or ChatBaseUrl is required when ProviderMode is not Mock.")
            .When(x => x.ProviderMode != ProviderMode.Mock && string.IsNullOrWhiteSpace(x.ChatBaseUrl));

        RuleFor(x => x.BaseUrl)
            .MaximumLength(500);

        RuleFor(x => x.ChatBaseUrl)
            .MaximumLength(500);

        RuleFor(x => x.SttBaseUrl)
            .MaximumLength(500);

        RuleFor(x => x.TtsBaseUrl)
            .MaximumLength(500);

        RuleFor(x => x.ChatModel)
            .NotEmpty()
            .MaximumLength(120);

        RuleFor(x => x.SttModel)
            .NotEmpty()
            .MaximumLength(120);

        RuleFor(x => x.TtsModel)
            .NotEmpty()
            .MaximumLength(120);

        RuleFor(x => x.ChatPath)
            .MaximumLength(200);

        RuleFor(x => x.SttPath)
            .MaximumLength(200);

        RuleFor(x => x.TtsPath)
            .MaximumLength(200);

        RuleFor(x => x.TtsEngine)
            .IsInEnum();

        RuleFor(x => x.TtsVoice)
            .MaximumLength(64)
            .Matches(@"^[A-Za-z]{2,3}-[A-Za-z]{2,4}-[A-Za-z0-9]+Neural$")
            .When(x => !string.IsNullOrWhiteSpace(x.TtsVoice))
            .WithMessage("TtsVoice must be an Edge/Azure neural voice name such as 'en-US-AriaNeural'.");

        RuleFor(x => x.TimeoutSeconds)
            .InclusiveBetween(5, 300);
    }
}

public sealed class TestAiConfigRequestValidator : AbstractValidator<TestAiConfigRequest>
{
    public TestAiConfigRequestValidator()
    {
        RuleFor(x => x.BaseUrl)
            .MaximumLength(500);

        RuleFor(x => x.ChatBaseUrl)
            .MaximumLength(500);

        RuleFor(x => x.SttBaseUrl)
            .MaximumLength(500);

        RuleFor(x => x.TtsBaseUrl)
            .MaximumLength(500);

        RuleFor(x => x.ProviderMode)
            .IsInEnum()
            .When(x => x.ProviderMode.HasValue);

        RuleFor(x => x.ChatModel)
            .MaximumLength(120);

        RuleFor(x => x.SttModel)
            .MaximumLength(120);

        RuleFor(x => x.TtsModel)
            .MaximumLength(120);

        RuleFor(x => x.TtsEngine)
            .IsInEnum()
            .When(x => x.TtsEngine.HasValue);

        RuleFor(x => x.TtsVoice)
            .MaximumLength(64)
            .Matches(@"^[A-Za-z]{2,3}-[A-Za-z]{2,4}-[A-Za-z0-9]+Neural$")
            .When(x => !string.IsNullOrWhiteSpace(x.TtsVoice))
            .WithMessage("TtsVoice must be an Edge/Azure neural voice name such as 'en-US-AriaNeural'.");
    }
}
