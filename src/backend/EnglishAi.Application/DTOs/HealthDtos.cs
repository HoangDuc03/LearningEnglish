namespace EnglishAi.Application.DTOs;

public sealed record LiveHealthResponse(string Status);

public sealed record ReadyHealthResponse(string Status, string Database);
