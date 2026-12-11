using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using EnglishAi.Domain.Exceptions;

namespace EnglishAi.Api.Extensions;

public static class ClaimsPrincipalExtensions
{
    public static Guid GetRequiredUserId(this ClaimsPrincipal user)
    {
        var raw = user.FindFirstValue(JwtRegisteredClaimNames.Sub)
            ?? user.FindFirstValue(ClaimTypes.NameIdentifier);

        if (string.IsNullOrWhiteSpace(raw) || !Guid.TryParse(raw, out var userId))
        {
            throw new UnauthorizedException("Invalid or missing user identity claim.");
        }

        return userId;
    }
}
