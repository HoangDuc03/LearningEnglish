using EnglishAi.Application.DTOs;
using EnglishAi.Application.Services;
using EnglishAi.Domain.Enums;
using EnglishAi.Domain.Exceptions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EnglishAi.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/curriculum")]
public sealed class CurriculumController : ControllerBase
{
    private readonly CurriculumService _curriculumService;

    public CurriculumController(CurriculumService curriculumService)
    {
        _curriculumService = curriculumService;
    }

    [HttpGet("topics")]
    [ProducesResponseType(typeof(TopicListResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    public async Task<ActionResult<TopicListResponse>> ListTopics(
        [FromQuery] CefrLevel? cefr,
        [FromQuery] short? startupLevel,
        [FromQuery] string? search,
        CancellationToken ct)
    {
        if (startupLevel is < 1 or > 8)
        {
            throw new ValidationDomainException(
                "startupLevel must be between 1 and 8.",
                new Dictionary<string, string[]>
                {
                    ["startupLevel"] = ["Must be between 1 and 8."]
                });
        }

        var result = await _curriculumService.ListTopicsAsync(cefr, startupLevel, search, ct);
        return Ok(result);
    }
}
