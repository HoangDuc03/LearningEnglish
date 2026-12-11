using EnglishAi.Domain.Enums;

namespace EnglishAi.Application.DTOs;

public sealed record UserDto(
    Guid Id,
    string? Email,
    string DisplayName,
    bool IsGuest,
    CefrLevel TargetCefr);

public sealed record AuthResponse(
    string Token,
    UserDto User);

public sealed record RegisterRequest(
    string Email,
    string Password,
    string DisplayName,
    CefrLevel TargetCefr);

public sealed record LoginRequest(
    string Email,
    string Password);

public sealed record GuestRequest(
    string? DisplayName = null,
    CefrLevel? TargetCefr = null);

public sealed record UpgradeGuestRequest(
    string Email,
    string Password,
    string DisplayName);
