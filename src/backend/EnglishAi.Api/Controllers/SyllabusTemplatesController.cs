using EnglishAi.Api.Extensions;
using EnglishAi.Application.DTOs;
using EnglishAi.Application.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EnglishAi.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/syllabus-templates")]
public sealed class SyllabusTemplatesController : ControllerBase
{
    private readonly SyllabusService _syllabusService;

    public SyllabusTemplatesController(SyllabusService syllabusService)
    {
        _syllabusService = syllabusService;
    }

    [HttpGet]
    [ProducesResponseType(typeof(SyllabusTemplateListResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    public async Task<ActionResult<SyllabusTemplateListResponse>> List(CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var result = await _syllabusService.ListTemplatesAsync(userId, ct);
        return Ok(result);
    }

    [HttpPost("parse")]
    [ProducesResponseType(typeof(ParseSyllabusResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    public ActionResult<ParseSyllabusResponse> Parse([FromBody] ParseSyllabusRequest request)
    {
        var result = _syllabusService.Parse(request);
        return Ok(result);
    }

    [HttpPost("generate-exam")]
    [ProducesResponseType(typeof(ExamDetailResponse), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status502BadGateway)]
    public async Task<ActionResult<ExamDetailResponse>> GenerateExam(
        [FromBody] GenerateFromSyllabusRequest request,
        CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var result = await _syllabusService.GenerateExamAsync(userId, request, ct);
        return Created($"/api/exams/{result.ExamId}", result);
    }
}
