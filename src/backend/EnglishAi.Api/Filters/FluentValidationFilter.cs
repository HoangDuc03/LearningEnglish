using EnglishAi.Api.Middleware;
using FluentValidation;
using Microsoft.AspNetCore.Mvc.Filters;

namespace EnglishAi.Api.Filters;

public sealed class FluentValidationFilter : IAsyncActionFilter
{
    public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
    {
        if (!context.ModelState.IsValid)
        {
            var allErrors = context.ModelState.Values.SelectMany(v => v.Errors).ToList();
            var isPayloadTooLarge = allErrors.Any(e =>
                e.Exception is BadHttpRequestException { StatusCode: StatusCodes.Status413PayloadTooLarge } ||
                (e.Exception is InvalidDataException ide &&
                 ide.Message.Contains("length limit", StringComparison.OrdinalIgnoreCase)) ||
                e.ErrorMessage.Contains("Multipart body length limit", StringComparison.OrdinalIgnoreCase) ||
                e.ErrorMessage.Contains("Request body too large", StringComparison.OrdinalIgnoreCase));

            if (isPayloadTooLarge)
            {
                var detail = allErrors
                    .Select(e => e.ErrorMessage)
                    .FirstOrDefault(m => !string.IsNullOrWhiteSpace(m))
                    ?? "Request payload exceeds the maximum allowed size of 25 MB.";

                await ProblemDetailsExceptionMiddleware.WriteProblemAsync(
                    context.HttpContext,
                    StatusCodes.Status413PayloadTooLarge,
                    "https://englishai.local/errors/payload-too-large",
                    "Payload Too Large",
                    detail);
                return;
            }

            var modelErrors = context.ModelState
                .Where(kvp => kvp.Value?.Errors.Count > 0)
                .GroupBy(kvp => ToCamelCase(kvp.Key), StringComparer.OrdinalIgnoreCase)
                .ToDictionary(
                    g => g.Key,
                    g => g.SelectMany(kvp => kvp.Value!.Errors)
                        .Select(e => string.IsNullOrWhiteSpace(e.ErrorMessage) ? "Invalid value." : e.ErrorMessage)
                        .Distinct()
                        .ToArray());

            await ProblemDetailsExceptionMiddleware.WriteProblemAsync(
                context.HttpContext,
                StatusCodes.Status400BadRequest,
                "https://englishai.local/errors/validation-failed",
                "One or more validation errors occurred.",
                "The request payload failed validation.",
                modelErrors);
            return;
        }

        foreach (var arg in context.ActionArguments.Values)
        {
            if (arg is null)
            {
                continue;
            }

            var validatorType = typeof(IValidator<>).MakeGenericType(arg.GetType());
            if (context.HttpContext.RequestServices.GetService(validatorType) is not IValidator validator)
            {
                continue;
            }

            var validationContext = new ValidationContext<object>(arg);
            var result = await validator.ValidateAsync(validationContext, context.HttpContext.RequestAborted);
            if (!result.IsValid)
            {
                var errors = result.Errors
                    .GroupBy(e => ToCamelCase(e.PropertyName))
                    .ToDictionary(
                        g => g.Key,
                        g => g.Select(e => e.ErrorMessage).Distinct().ToArray());

                await ProblemDetailsExceptionMiddleware.WriteProblemAsync(
                    context.HttpContext,
                    StatusCodes.Status400BadRequest,
                    "https://englishai.local/errors/validation-failed",
                    "One or more validation errors occurred.",
                    string.Join(" ", result.Errors.Select(e => e.ErrorMessage)),
                    errors);
                return;
            }
        }

        await next();
    }

    private static string ToCamelCase(string name)
    {
        if (string.IsNullOrWhiteSpace(name))
        {
            return "request";
        }

        var trimmed = name.TrimStart('$', '.');
        if (string.IsNullOrEmpty(trimmed))
        {
            return "request";
        }

        return char.ToLowerInvariant(trimmed[0]) + trimmed[1..];
    }
}
