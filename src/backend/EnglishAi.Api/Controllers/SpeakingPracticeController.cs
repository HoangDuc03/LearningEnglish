using EnglishAi.Api.Extensions;
using EnglishAi.Application.DTOs;
using EnglishAi.Application.Media;
using EnglishAi.Application.Services;
using EnglishAi.Domain.Enums;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EnglishAi.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/practice/speaking")]
public sealed class SpeakingPracticeController : ControllerBase
{
    private readonly SpeakingPracticeService _speakingService;

    public SpeakingPracticeController(SpeakingPracticeService speakingService)
    {
        _speakingService = speakingService;
    }

    [HttpPost("evaluate")]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(AudioFileValidator.MaxAudioBytes + 65_536)]
    [RequestFormLimits(MultipartBodyLengthLimit = AudioFileValidator.MaxAudioBytes + 65_536)]
    [ProducesResponseType(typeof(SpeakingEvaluateResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status413PayloadTooLarge)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status502BadGateway)]
    public async Task<ActionResult<SpeakingEvaluateResponse>> Evaluate(
        [FromForm] SpeakingEvaluateFormRequest form,
        CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        await using var stream = form.Audio?.OpenReadStream();
        var result = await _speakingService.EvaluateMonologueAsync(
            userId,
            stream,
            form.Audio?.Length ?? 0,
            form.Audio?.FileName,
            form.Audio?.ContentType,
            form.CefrLevel,
            form.TopicId,
            form.PromptText,
            ct);
        return Ok(result);
    }

    [HttpPost("dialogue/start")]
    [ProducesResponseType(typeof(DialogueStartResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status502BadGateway)]
    public async Task<ActionResult<DialogueStartResponse>> StartDialogue(
        [FromBody] DialogueStartRequest request,
        CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var result = await _speakingService.StartDialogueAsync(userId, request, ct);
        return Ok(result);
    }

    [HttpPost("dialogue/{dialogueId:guid}/turn")]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(AudioFileValidator.MaxAudioBytes + 65_536)]
    [RequestFormLimits(MultipartBodyLengthLimit = AudioFileValidator.MaxAudioBytes + 65_536)]
    [ProducesResponseType(typeof(DialogueTurnResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status413PayloadTooLarge)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status502BadGateway)]
    public async Task<ActionResult<DialogueTurnResponse>> SubmitDialogueTurn(
        Guid dialogueId,
        [FromForm] DialogueTurnFormRequest form,
        CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        await using var stream = form.Audio?.OpenReadStream();
        var result = await _speakingService.SubmitDialogueTurnAsync(
            userId,
            dialogueId,
            stream,
            form.Audio?.Length ?? 0,
            form.Audio?.FileName,
            form.Audio?.ContentType,
            ct);
        return Ok(result);
    }

    [HttpPost("dialogue/{dialogueId:guid}/finish")]
    [ProducesResponseType(typeof(DialogueFinishResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status502BadGateway)]
    public async Task<ActionResult<DialogueFinishResponse>> FinishDialogue(
        Guid dialogueId,
        CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var result = await _speakingService.FinishDialogueEarlyAsync(userId, dialogueId, ct);
        return Ok(result);
    }

    public sealed class SpeakingEvaluateFormRequest
    {
        public IFormFile? Audio { get; set; }
        public CefrLevel? CefrLevel { get; set; }
        public Guid? TopicId { get; set; }
        public string? PromptText { get; set; }
    }

    public sealed class DialogueTurnFormRequest
    {
        public IFormFile? Audio { get; set; }
    }
}
