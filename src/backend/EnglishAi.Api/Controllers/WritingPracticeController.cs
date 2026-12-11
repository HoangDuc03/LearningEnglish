using EnglishAi.Api.Extensions;
using EnglishAi.Application.DTOs;
using EnglishAi.Application.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EnglishAi.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/practice/writing")]
public sealed class WritingPracticeController : ControllerBase
{
    private readonly WritingPracticeService _writingService;

    public WritingPracticeController(WritingPracticeService writingService)
    {
        _writingService = writingService;
    }

    [HttpPost("prompt")]
    [ProducesResponseType(typeof(WritingPromptResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status502BadGateway)]
    public async Task<ActionResult<WritingPromptResponse>> GeneratePrompt(
        [FromBody] WritingPromptRequest request,
        CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var result = await _writingService.GeneratePromptAsync(userId, request, ct);
        return Ok(result);
    }

    [HttpPost("{sessionId:guid}/submit")]
    [ProducesResponseType(typeof(WritingSubmitResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status502BadGateway)]
    public async Task<ActionResult<WritingSubmitResponse>> Submit(
        Guid sessionId,
        [FromBody] WritingSubmitRequest request,
        CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var result = await _writingService.SubmitAsync(userId, sessionId, request, ct);
        return Ok(result);
    }
}
