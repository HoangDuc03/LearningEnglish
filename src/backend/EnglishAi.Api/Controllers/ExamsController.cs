using EnglishAi.Api.Extensions;
using EnglishAi.Application.DTOs;
using EnglishAi.Application.Media;
using EnglishAi.Application.Services;
using EnglishAi.Domain.Exceptions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EnglishAi.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/exams")]
public sealed class ExamsController : ControllerBase
{
    private readonly ExamService _examService;

    public ExamsController(ExamService examService)
    {
        _examService = examService;
    }

    [HttpPost("suggested-duration")]
    [ProducesResponseType(typeof(SuggestedDurationResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    public ActionResult<SuggestedDurationResponse> SuggestedDuration([FromBody] SuggestedDurationRequest request)
    {
        var result = _examService.CalculateSuggestedDuration(request);
        return Ok(result);
    }

    [HttpPost]
    [ProducesResponseType(typeof(ExamDetailResponse), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status502BadGateway)]
    public async Task<ActionResult<ExamDetailResponse>> Create(
        [FromBody] CreateExamRequest request,
        CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var result = await _examService.CreateExamAsync(userId, request, ct);
        return CreatedAtAction(nameof(GetById), new { examId = result.ExamId.ToString() }, result);
    }

    [HttpGet("{examId}")]
    [ProducesResponseType(typeof(ExamDetailResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<ActionResult<ExamDetailResponse>> GetById(string examId, CancellationToken ct)
    {
        var parsedId = ParseGuidOrThrow(examId, "examId");
        var userId = User.GetRequiredUserId();
        var result = await _examService.GetExamAsync(userId, parsedId, ct);
        return Ok(result);
    }

    [HttpPost("{examId}/start")]
    [ProducesResponseType(typeof(ExamStartResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<ActionResult<ExamStartResponse>> Start(string examId, CancellationToken ct)
    {
        var parsedId = ParseGuidOrThrow(examId, "examId");
        var userId = User.GetRequiredUserId();
        var result = await _examService.StartExamAsync(userId, parsedId, ct);
        return Ok(result);
    }

    [HttpPatch("{examId}/draft")]
    [ProducesResponseType(typeof(ExamDraftResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<ActionResult<ExamDraftResponse>> SaveDraft(
        string examId,
        [FromBody] ExamDraftRequest request,
        CancellationToken ct)
    {
        var parsedId = ParseGuidOrThrow(examId, "examId");
        var userId = User.GetRequiredUserId();
        var result = await _examService.SaveDraftAsync(userId, parsedId, request, ct);
        return Ok(result);
    }

    [HttpPost("{examId}/speaking-upload")]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(AudioFileValidator.MaxAudioBytes + 65_536)]
    [RequestFormLimits(MultipartBodyLengthLimit = AudioFileValidator.MaxAudioBytes + 65_536)]
    [ProducesResponseType(typeof(ExamSpeakingUploadResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status413PayloadTooLarge)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status502BadGateway)]
    public async Task<ActionResult<ExamSpeakingUploadResponse>> UploadSpeaking(
        string examId,
        [FromForm] ExamSpeakingUploadFormRequest form,
        CancellationToken ct)
    {
        var parsedId = ParseGuidOrThrow(examId, "examId");
        var userId = User.GetRequiredUserId();
        await using var stream = form.Audio?.OpenReadStream();
        var result = await _examService.UploadSpeakingAnswerAsync(
            userId,
            parsedId,
            form.ExamQuestionId,
            stream,
            form.Audio?.Length ?? 0,
            form.Audio?.FileName,
            form.Audio?.ContentType,
            ct);
        return Ok(result);
    }

    [HttpPost("{examId}/submit")]
    [ProducesResponseType(typeof(ExamSubmitResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<ActionResult<ExamSubmitResponse>> Submit(
        string examId,
        [FromBody] ExamSubmitRequest request,
        CancellationToken ct)
    {
        var parsedId = ParseGuidOrThrow(examId, "examId");
        var userId = User.GetRequiredUserId();
        var result = await _examService.SubmitExamAsync(userId, parsedId, request, ct);
        return Ok(result);
    }

    private static Guid ParseGuidOrThrow(string raw, string fieldName)
    {
        if (!Guid.TryParse(raw, out var id))
        {
            throw new ValidationDomainException(
                $"Invalid {fieldName} UUID format.",
                new Dictionary<string, string[]>
                {
                    [fieldName] = [$"{fieldName} must be a valid UUID."]
                });
        }

        return id;
    }

    public sealed class ExamSpeakingUploadFormRequest
    {
        public string? ExamQuestionId { get; set; }
        public IFormFile? Audio { get; set; }
    }
}
