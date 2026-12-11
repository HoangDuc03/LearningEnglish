using EnglishAi.Api.Extensions;
using EnglishAi.Application.DTOs;
using EnglishAi.Application.Services;
using EnglishAi.Domain.Exceptions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EnglishAi.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/history")]
public sealed class HistoryController : ControllerBase
{
    private readonly HistoryService _historyService;

    public HistoryController(HistoryService historyService)
    {
        _historyService = historyService;
    }

    [HttpGet]
    [ProducesResponseType(typeof(HistoryListResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    public async Task<ActionResult<HistoryListResponse>> List(
        [FromQuery] string? mode,
        [FromQuery] string? skill,
        [FromQuery] string? cefr,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 20,
        CancellationToken ct = default)
    {
        var userId = User.GetRequiredUserId();
        var result = await _historyService.ListAsync(userId, mode, skill, cefr, page, pageSize, ct);
        return Ok(result);
    }

    [HttpGet("{attemptId}")]
    [ProducesResponseType(typeof(HistoryDetailResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<ActionResult<HistoryDetailResponse>> GetDetail(string attemptId, CancellationToken ct)
    {
        if (!Guid.TryParse(attemptId, out var parsedId))
        {
            throw new ValidationDomainException(
                "Invalid attemptId UUID format.",
                new Dictionary<string, string[]>
                {
                    ["attemptId"] = ["attemptId must be a valid UUID."]
                });
        }

        var userId = User.GetRequiredUserId();
        var result = await _historyService.GetDetailAsync(userId, parsedId, ct);
        return Ok(result);
    }
}
