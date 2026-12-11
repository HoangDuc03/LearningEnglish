using EnglishAi.Application.DTOs;
using FluentValidation;

namespace EnglishAi.Application.Validators;

public sealed class ListeningGenerateRequestValidator : AbstractValidator<ListeningGenerateRequest>
{
    public ListeningGenerateRequestValidator()
    {
        RuleFor(x => x.CefrLevel)
            .NotNull()
            .IsInEnum();

        RuleFor(x => x.TopicIds)
            .NotNull();

        RuleFor(x => x.QuestionCount)
            .NotNull()
            .InclusiveBetween(1, 25);

        RuleFor(x => x.GenerateAudio)
            .NotNull();
    }
}

public sealed class PracticeSubmitRequestValidator : AbstractValidator<PracticeSubmitRequest>
{
    public PracticeSubmitRequestValidator()
    {
        RuleFor(x => x.Answers)
            .NotNull();

        RuleForEach(x => x.Answers!)
            .ChildRules(item =>
            {
                item.RuleFor(a => a.QuestionId).NotEmpty();
                item.RuleFor(a => a.AnswerText).NotNull();
            });
    }
}

public sealed class DialogueStartRequestValidator : AbstractValidator<DialogueStartRequest>
{
    public DialogueStartRequestValidator()
    {
        RuleFor(x => x.CefrLevel)
            .NotNull()
            .IsInEnum();

        RuleFor(x => x.MaxTurns)
            .InclusiveBetween(3, 6)
            .When(x => x.MaxTurns.HasValue);
    }
}

public sealed class ReadingGenerateRequestValidator : AbstractValidator<ReadingGenerateRequest>
{
    public ReadingGenerateRequestValidator()
    {
        RuleFor(x => x.CefrLevel)
            .NotNull()
            .IsInEnum();

        RuleFor(x => x.TopicIds)
            .NotNull();

        RuleFor(x => x.SubMode)
            .NotNull()
            .IsInEnum();

        RuleFor(x => x.QuestionCount)
            .NotNull()
            .InclusiveBetween(1, 30);
    }
}

public sealed class WritingPromptRequestValidator : AbstractValidator<WritingPromptRequest>
{
    public WritingPromptRequestValidator()
    {
        RuleFor(x => x.CefrLevel)
            .NotNull()
            .IsInEnum();

        RuleFor(x => x.TopicIds)
            .NotNull();

        RuleFor(x => x.TaskType)
            .MaximumLength(32)
            .When(x => !string.IsNullOrWhiteSpace(x.TaskType));
    }
}

public sealed class WritingSubmitRequestValidator : AbstractValidator<WritingSubmitRequest>
{
    public WritingSubmitRequestValidator()
    {
        RuleFor(x => x.EssayText)
            .NotEmpty()
            .Must(s => !string.IsNullOrWhiteSpace(s))
            .WithMessage("Essay text must contain at least one non-whitespace character.");
    }
}
