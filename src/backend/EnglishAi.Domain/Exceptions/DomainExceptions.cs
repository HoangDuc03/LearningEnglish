namespace EnglishAi.Domain.Exceptions;

public class DomainException : Exception
{
    public int StatusCode { get; }
    public string ErrorCode { get; }
    public IDictionary<string, string[]>? Errors { get; }

    public DomainException(
        string message,
        int statusCode = 400,
        string errorCode = "domain-error",
        IDictionary<string, string[]>? errors = null,
        Exception? innerException = null)
        : base(message, innerException)
    {
        StatusCode = statusCode;
        ErrorCode = errorCode;
        Errors = errors;
    }
}

public sealed class ValidationDomainException : DomainException
{
    public ValidationDomainException(string message, IDictionary<string, string[]>? errors = null)
        : base(message, 400, "validation-failed", errors) { }
}

public sealed class UnauthorizedException : DomainException
{
    public UnauthorizedException(string message = "Authentication is required or credentials are invalid.")
        : base(message, 401, "unauthorized") { }
}

public sealed class ForbiddenException : DomainException
{
    public ForbiddenException(string message = "You do not have permission to access this resource.")
        : base(message, 403, "forbidden") { }
}

public sealed class NotFoundException : DomainException
{
    public NotFoundException(string message)
        : base(message, 404, "not-found") { }
}

public sealed class ConflictException : DomainException
{
    public ConflictException(string message)
        : base(message, 409, "conflict") { }
}

public sealed class PayloadTooLargeException : DomainException
{
    public PayloadTooLargeException(string message)
        : base(message, 413, "payload-too-large") { }
}

public sealed class UnprocessableEntityException : DomainException
{
    public UnprocessableEntityException(string message, IDictionary<string, string[]>? errors = null)
        : base(message, 422, "unprocessable-entity", errors) { }
}

public sealed class UpstreamAiException : DomainException
{
    public UpstreamAiException(string message, Exception? innerException = null)
        : base(message, 502, "upstream-ai-error", null, innerException) { }
}
