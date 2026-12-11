using EnglishAi.Application.DTOs;
using FluentValidation;

namespace EnglishAi.Application.Validators;

public sealed class ImportCurriculumTopicRequestValidator : AbstractValidator<ImportCurriculumTopicRequest>
{
    public ImportCurriculumTopicRequestValidator()
    {
        RuleFor(x => x.CurriculumTopicId).NotEmpty();
        RuleFor(x => x.WordCount).InclusiveBetween(4, 25);
    }
}

public sealed class CreateCustomDeckRequestValidator : AbstractValidator<CreateCustomDeckRequest>
{
    public CreateCustomDeckRequestValidator()
    {
        RuleFor(x => x.Title).NotEmpty().MaximumLength(160);
        RuleFor(x => x.Description).MaximumLength(500);
        RuleFor(x => x.CefrLevel).IsInEnum();
        RuleFor(x => x.WordCount).InclusiveBetween(1, 25);
        RuleFor(x => x.SeedWords).MaximumLength(2000);
    }
}

public sealed class UpsertVocabularyCardRequestValidator : AbstractValidator<UpsertVocabularyCardRequest>
{
    public UpsertVocabularyCardRequestValidator()
    {
        RuleFor(x => x.Word).NotEmpty().MaximumLength(120);
        RuleFor(x => x.PartOfSpeech).MaximumLength(40);
        RuleFor(x => x.Ipa).MaximumLength(120);
        RuleFor(x => x.EnglishMeaning).MaximumLength(500);
        RuleFor(x => x.VietnameseMeaning).MaximumLength(500);
        RuleFor(x => x.ExampleSentence).MaximumLength(600);
    }
}

public sealed class GenerateVocabularyReviewRequestValidator : AbstractValidator<GenerateVocabularyReviewRequest>
{
    public GenerateVocabularyReviewRequestValidator()
    {
        RuleFor(x => x.DeckIds).NotEmpty().WithMessage("Select at least one vocabulary topic to review.");
        RuleFor(x => x.AnswerMode).IsInEnum();
        RuleFor(x => x.ExerciseType).IsInEnum();
        RuleFor(x => x.QuestionCount).InclusiveBetween(1, 30);
    }
}

public sealed class SubmitVocabularyReviewRequestValidator : AbstractValidator<SubmitVocabularyReviewRequest>
{
    public SubmitVocabularyReviewRequestValidator()
    {
        RuleFor(x => x.Answers).NotEmpty();
    }
}
