using EnglishAi.Api.Middleware;
using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Application.DTOs;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EnglishAi.Api.Controllers;

[ApiController]
[AllowAnonymous]
[Route("health")]
public sealed class HealthController : ControllerBase
{
    private readonly IDbHealthProbe _dbHealthProbe;

    public HealthController(IDbHealthProbe dbHealthProbe)
    {
        _dbHealthProbe = dbHealthProbe;
    }

    [HttpGet("live")]
    [ProducesResponseType(typeof(LiveHealthResponse), StatusCodes.Status200OK)]
    public ActionResult<LiveHealthResponse> Live() =>
        Ok(new LiveHealthResponse("Healthy"));

    [HttpGet("ready")]
    [ProducesResponseType(typeof(ReadyHealthResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status503ServiceUnavailable)]
    public async Task<IActionResult> Ready(CancellationToken ct)
    {
        var connected = await _dbHealthProbe.CanConnectAsync(ct);
        if (!connected)
        {
            await ProblemDetailsExceptionMiddleware.WriteProblemAsync(
                HttpContext,
                StatusCodes.Status503ServiceUnavailable,
                "https://englishai.local/errors/database-unavailable",
                "Service Unavailable",
                "Database connection check failed.");
            return new EmptyResult();
        }

        return Ok(new ReadyHealthResponse("Ready", "Connected"));
    }
}
