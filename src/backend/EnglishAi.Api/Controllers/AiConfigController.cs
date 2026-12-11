using EnglishAi.Api.Extensions;
using EnglishAi.Application.DTOs;
using EnglishAi.Application.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;

namespace EnglishAi.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/ai-config")]
public sealed class AiConfigController : ControllerBase
{
    private readonly AiConfigService _aiConfigService;

    public AiConfigController(AiConfigService aiConfigService)
    {
        _aiConfigService = aiConfigService;
    }

    [HttpGet]
    [ProducesResponseType(typeof(AiConfigListResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    public async Task<ActionResult<AiConfigListResponse>> List(CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var result = await _aiConfigService.ListAsync(userId, ct);
        return Ok(result);
    }

    [HttpPut]
    [ProducesResponseType(typeof(UpsertAiConfigResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<ActionResult<UpsertAiConfigResponse>> Upsert(
        [FromBody] UpsertAiConfigRequest request,
        CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var result = await _aiConfigService.UpsertAsync(userId, request, ct);
        return Ok(result);
    }

    [HttpPost("test")]
    [ProducesResponseType(typeof(TestAiConfigResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status502BadGateway)]
    public async Task<ActionResult<TestAiConfigResponse>> Test(
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] TestAiConfigRequest? request,
        CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var result = await _aiConfigService.TestAsync(userId, request, ct);
        return Ok(result);
    }
}
