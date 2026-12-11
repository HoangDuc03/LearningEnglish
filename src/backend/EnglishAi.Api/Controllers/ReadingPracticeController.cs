using EnglishAi.Api.Extensions;
using EnglishAi.Application.DTOs;
using EnglishAi.Application.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EnglishAi.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/practice/reading")]
public sealed class ReadingPracticeController : ControllerBase
{
    private readonly ReadingPracticeService _readingService;

    public ReadingPracticeController(ReadingPracticeService readingService)
    {
        _readingService = readingService;
    }

    [HttpPost("generate")]
    [ProducesResponseType(typeof(ReadingGenerateResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status502BadGateway)]
    public async Task<ActionResult<ReadingGenerateResponse>> Generate(
        [FromBody] ReadingGenerateRequest request,
        CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var result = await _readingService.GenerateAsync(userId, request, ct);
        return Ok(result);
    }

    [HttpPost("{sessionId:guid}/submit")]
    [ProducesResponseType(typeof(ReadingSubmitResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<ActionResult<ReadingSubmitResponse>> Submit(
        Guid sessionId,
        [FromBody] PracticeSubmitRequest request,
        CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var result = await _readingService.SubmitAsync(userId, sessionId, request, ct);
        return Ok(result);
    }
}
