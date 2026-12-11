using System.Text;
using EnglishAi.Application.DTOs;
using FluentValidation;

namespace EnglishAi.Application.Validators;

public sealed class ParseSyllabusRequestValidator : AbstractValidator<ParseSyllabusRequest>
{
    public const int MaxSyllabusBytes = 2 * 1024 * 1024; // 2 MB

    public ParseSyllabusRequestValidator()
    {
        RuleFor(x => x.Format)
            .NotNull().WithMessage("format is required.")
            .IsInEnum().WithMessage("format must be Json, Markdown, or Csv.");

        RuleFor(x => x.Content)
            .NotEmpty().WithMessage("content must not be empty.")
            .Must(c => c is null || Encoding.UTF8.GetByteCount(c) <= MaxSyllabusBytes)
            .WithMessage("Syllabus content exceeds the 2 MB UTF-8 maximum size.");
    }
}

public sealed class GenerateFromSyllabusRequestValidator : AbstractValidator<GenerateFromSyllabusRequest>
{
    public GenerateFromSyllabusRequestValidator()
    {
        RuleFor(x => x)
            .Must(r => !string.IsNullOrWhiteSpace(r.TemplateId) || !string.IsNullOrWhiteSpace(r.Content))
            .WithMessage("Either templateId or syllabus content must be provided.")
            .WithName("syllabus");

        When(x => !string.IsNullOrWhiteSpace(x.TemplateId), () =>
        {
            RuleFor(x => x.TemplateId!)
                .Must(id => Guid.TryParse(id.Trim(), out _))
                .WithMessage("templateId must be a valid UUID.");
        });

        When(x => string.IsNullOrWhiteSpace(x.TemplateId) && !string.IsNullOrWhiteSpace(x.Content), () =>
        {
            RuleFor(x => x.Format)
                .NotNull().WithMessage("format is required when providing inline content.")
                .IsInEnum().WithMessage("format must be Json, Markdown, or Csv.");
        });

        When(x => x.Content is not null, () =>
        {
            RuleFor(x => x.Content!)
                .Must(c => Encoding.UTF8.GetByteCount(c) <= ParseSyllabusRequestValidator.MaxSyllabusBytes)
                .WithMessage("Syllabus content exceeds the 2 MB UTF-8 maximum size.");
        });

        When(x => x.ConfiguredDurationMinutes.HasValue, () =>
        {
            RuleFor(x => x.ConfiguredDurationMinutes!.Value)
                .InclusiveBetween(5, 240)
                .WithMessage("configuredDurationMinutes must be between 5 and 240.");
        });
    }
}
