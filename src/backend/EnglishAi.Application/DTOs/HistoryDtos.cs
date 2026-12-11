using EnglishAi.Domain.Enums;

namespace EnglishAi.Application.DTOs;

public sealed record HistoryItemSummary(
    Guid AttemptId,
    string Kind,
    string Title,
    CefrLevel CefrLevel,
    string Status,
    decimal? Score,
    decimal? MaxScore,
    DateTimeOffset CreatedAtUtc);

public sealed record HistoryListResponse(
    IReadOnlyList<HistoryItemSummary> Items,
    int TotalCount,
    int Page,
    int PageSize);

public sealed record HistoryDetailResponse(
    Guid AttemptId,
    string Kind,
    string Title,
    CefrLevel CefrLevel,
    string Status,
    decimal? Score,
    decimal? MaxScore,
    IReadOnlyDictionary<string, decimal> Breakdown,
    IReadOnlyList<object> Items,
    string? OverallFeedback,
    DateTimeOffset CreatedAtUtc);
