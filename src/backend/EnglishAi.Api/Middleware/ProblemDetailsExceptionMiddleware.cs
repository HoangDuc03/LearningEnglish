using System.Diagnostics;
using System.Text.Json;
using EnglishAi.Domain.Exceptions;
using Microsoft.AspNetCore.Mvc;

namespace EnglishAi.Api.Middleware;

public sealed class ProblemDetailsExceptionMiddleware
{
    private readonly RequestDelegate _next;
    private readonly ILogger<ProblemDetailsExceptionMiddleware> _logger;
    private readonly IHostEnvironment _env;

    public ProblemDetailsExceptionMiddleware(
        RequestDelegate next,
        ILogger<ProblemDetailsExceptionMiddleware> logger,
        IHostEnvironment env)
    {
        _next = next;
        _logger = logger;
        _env = env;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        try
        {
            await _next(context);
        }
        catch (DomainException ex)
        {
            await WriteProblemAsync(
                context,
                ex.StatusCode,
                $"https://englishai.local/errors/{ex.ErrorCode}",
                GetTitleForStatus(ex.StatusCode),
                ex.Message,
                ex.Errors);
        }
        catch (BadHttpRequestException ex)
        {
            var statusCode = ex.StatusCode == StatusCodes.Status413PayloadTooLarge
                ? StatusCodes.Status413PayloadTooLarge
                : StatusCodes.Status400BadRequest;
            var errorType = statusCode == StatusCodes.Status413PayloadTooLarge
                ? "https://englishai.local/errors/payload-too-large"
                : "https://englishai.local/errors/bad-request";

            await WriteProblemAsync(
                context,
                statusCode,
                errorType,
                GetTitleForStatus(statusCode),
                ex.Message);
        }
        catch (InvalidDataException ex)
        {
            var isTooLarge = ex.Message.Contains("Multipart body length limit", StringComparison.OrdinalIgnoreCase)
                || ex.Message.Contains("length limit", StringComparison.OrdinalIgnoreCase);
            var statusCode = isTooLarge
                ? StatusCodes.Status413PayloadTooLarge
                : StatusCodes.Status400BadRequest;
            var errorType = isTooLarge
                ? "https://englishai.local/errors/payload-too-large"
                : "https://englishai.local/errors/bad-request";

            await WriteProblemAsync(
                context,
                statusCode,
                errorType,
                GetTitleForStatus(statusCode),
                ex.Message);
        }
        catch (JsonException ex)
        {
            await WriteProblemAsync(
                context,
                StatusCodes.Status400BadRequest,
                "https://englishai.local/errors/invalid-json",
                "Invalid JSON Payload",
                ex.Message);
        }
        catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested)
        {
            // Client disconnected
            context.Response.StatusCode = 499;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Unhandled exception while processing {Method} {Path}",
                context.Request.Method, context.Request.Path);

            var detail = _env.IsDevelopment()
                ? ex.Message
                : "An unexpected internal server error occurred.";

            await WriteProblemAsync(
                context,
                StatusCodes.Status500InternalServerError,
                "https://englishai.local/errors/internal-error",
                "Internal Server Error",
                detail);
        }
    }

    public static async Task WriteProblemAsync(
        HttpContext context,
        int statusCode,
        string type,
        string title,
        string detail,
        IDictionary<string, string[]>? errors = null)
    {
        if (context.Response.HasStarted)
        {
            return;
        }

        context.Response.StatusCode = statusCode;
        context.Response.ContentType = "application/problem+json";

        var problem = new ProblemDetails
        {
            Type = type,
            Title = title,
            Status = statusCode,
            Detail = detail
        };

        var traceId = Activity.Current?.Id ?? context.TraceIdentifier;
        problem.Extensions["traceId"] = traceId;
        if (errors is not null && errors.Count > 0)
        {
            problem.Extensions["errors"] = errors;
        }

        await context.Response.WriteAsJsonAsync(problem, options: null, contentType: "application/problem+json");
    }

    private static string GetTitleForStatus(int statusCode) => statusCode switch
    {
        400 => "One or more validation errors occurred.",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Resource Not Found",
        409 => "Conflict",
        413 => "Payload Too Large",
        422 => "Unprocessable Entity",
        502 => "Upstream AI Gateway Error",
        503 => "Service Unavailable",
        _ => "Request Error"
    };
}
