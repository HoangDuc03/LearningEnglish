using EnglishAi.Application.DTOs;
using FluentValidation;

namespace EnglishAi.Application.Validators;

public sealed class SuggestedDurationRequestValidator : AbstractValidator<SuggestedDurationRequest>
{
    public SuggestedDurationRequestValidator()
    {
        RuleFor(x => x.CefrLevel)
            .NotNull().WithMessage("cefrLevel is required.")
            .IsInEnum().WithMessage("cefrLevel must be A1, A2, B1, B2, or C1.");

        RuleFor(x => x.Skills)
            .NotNull().WithMessage("skills is required.")
            .NotEmpty().WithMessage("At least one skill is required.");

        RuleForEach(x => x.Skills)
            .IsInEnum().WithMessage("Invalid skill value.");

        RuleFor(x => x.QuestionCountBySkill)
            .NotNull().WithMessage("questionCountBySkill is required.");

        When(x => x.QuestionCountBySkill is not null, () =>
        {
            RuleForEach(x => x.QuestionCountBySkill!).ChildRules(entry =>
            {
                entry.RuleFor(kvp => kvp.Value)
                    .InclusiveBetween(0, 200)
                    .WithMessage("Question count per skill must be between 0 and 200.");
            });
        });
    }
}

public sealed class CreateExamRequestValidator : AbstractValidator<CreateExamRequest>
{
    public CreateExamRequestValidator()
    {
        RuleFor(x => x.Title)
            .NotEmpty().WithMessage("title is required.")
            .Length(3, 250).WithMessage("title must be between 3 and 250 characters.");

        RuleFor(x => x.Mode)
            .NotNull().WithMessage("mode is required.")
            .IsInEnum().WithMessage("mode must be a valid ExamMode.");

        RuleFor(x => x.CefrLevel)
            .NotNull().WithMessage("cefrLevel is required.")
            .IsInEnum().WithMessage("cefrLevel must be A1, A2, B1, B2, or C1.");

        RuleFor(x => x.TopicIds)
            .NotNull().WithMessage("topicIds is required.")
            .NotEmpty().WithMessage("At least one topicId is required.");

        RuleFor(x => x.Skills)
            .NotNull().WithMessage("skills is required.")
            .NotEmpty().WithMessage("At least one skill is required.");

        RuleForEach(x => x.Skills)
            .IsInEnum().WithMessage("Invalid skill value.");

        RuleFor(x => x.ConfiguredDurationMinutes)
            .NotNull().WithMessage("configuredDurationMinutes is required.")
            .InclusiveBetween(5, 240).WithMessage("configuredDurationMinutes must be between 5 and 240.");

        When(x => x.QuestionCountBySkill is not null, () =>
        {
            RuleForEach(x => x.QuestionCountBySkill!).ChildRules(entry =>
            {
                entry.RuleFor(kvp => kvp.Value)
                    .InclusiveBetween(0, 50)
                    .WithMessage("questionCountBySkill values must be between 0 and 50.");
            });
        });
    }
}

public sealed class ExamDraftRequestValidator : AbstractValidator<ExamDraftRequest>
{
    public ExamDraftRequestValidator()
    {
        RuleFor(x => x.Answers)
            .NotNull().WithMessage("answers is required.");

        When(x => x.Answers is not null, () =>
        {
            RuleForEach(x => x.Answers!).ChildRules(item =>
            {
                item.RuleFor(a => a.ExamQuestionId)
                    .NotEmpty().WithMessage("examQuestionId must be a valid non-empty UUID.");
            });
        });
    }
}

public sealed class ExamSubmitRequestValidator : AbstractValidator<ExamSubmitRequest>
{
    public ExamSubmitRequestValidator()
    {
        RuleFor(x => x.SubmissionReason)
            .NotNull().WithMessage("submissionReason is required.")
            .IsInEnum().WithMessage("submissionReason must be Manual or Timeout.");

        RuleFor(x => x.Answers)
            .NotNull().WithMessage("answers is required.");

        When(x => x.Answers is not null, () =>
        {
            RuleForEach(x => x.Answers!).ChildRules(item =>
            {
                item.RuleFor(a => a.ExamQuestionId)
                    .NotEmpty().WithMessage("examQuestionId must be a valid non-empty UUID.");
            });
        });
    }
}
