using EnglishAi.Api.Extensions;
using EnglishAi.Application.DTOs;
using EnglishAi.Application.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EnglishAi.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/practice/listening")]
public sealed class ListeningPracticeController : ControllerBase
{
    private readonly ListeningPracticeService _listeningService;

    public ListeningPracticeController(ListeningPracticeService listeningService)
    {
        _listeningService = listeningService;
    }

    [HttpPost("generate")]
    [ProducesResponseType(typeof(ListeningGenerateResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status502BadGateway)]
    public async Task<ActionResult<ListeningGenerateResponse>> Generate(
        [FromBody] ListeningGenerateRequest request,
        CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var result = await _listeningService.GenerateAsync(userId, request, ct);
        return Ok(result);
    }

    [HttpPost("{sessionId:guid}/submit")]
    [ProducesResponseType(typeof(ListeningSubmitResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<ActionResult<ListeningSubmitResponse>> Submit(
        Guid sessionId,
        [FromBody] PracticeSubmitRequest request,
        CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var result = await _listeningService.SubmitAsync(userId, sessionId, request, ct);
        return Ok(result);
    }
}
