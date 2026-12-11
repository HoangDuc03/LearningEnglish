using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Application.Abstractions.Security;
using EnglishAi.Application.DTOs;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using EnglishAi.Domain.Exceptions;

namespace EnglishAi.Application.Services;

public sealed class AuthService
{
    private readonly IUserRepository _users;
    private readonly IPasswordHasherService _passwordHasher;
    private readonly ITokenService _tokenService;

    public AuthService(
        IUserRepository users,
        IPasswordHasherService passwordHasher,
        ITokenService tokenService)
    {
        _users = users;
        _passwordHasher = passwordHasher;
        _tokenService = tokenService;
    }

    public async Task<AuthResponse> RegisterAsync(RegisterRequest request, CancellationToken ct)
    {
        var normalizedEmail = NormalizeEmail(request.Email);
        if (await _users.EmailExistsAsync(normalizedEmail, ct))
        {
            throw new ConflictException($"An account with email '{normalizedEmail}' already exists.");
        }

        var now = DateTimeOffset.UtcNow;
        var user = new User
        {
            Id = Guid.NewGuid(),
            Email = normalizedEmail,
            DisplayName = request.DisplayName.Trim(),
            IsGuest = false,
            TargetCefr = request.TargetCefr,
            CreatedAtUtc = now,
            UpdatedAtUtc = now
        };
        user.PasswordHash = _passwordHasher.HashPassword(user, request.Password);

        await _users.AddAsync(user, ct);
        await _users.SaveChangesAsync(ct);

        return BuildAuthResponse(user);
    }

    public async Task<AuthResponse> LoginAsync(LoginRequest request, CancellationToken ct)
    {
        var normalizedEmail = NormalizeEmail(request.Email);
        var user = await _users.GetByEmailAsync(normalizedEmail, ct);

        if (user is null || user.IsGuest || string.IsNullOrEmpty(user.PasswordHash))
        {
            throw new UnauthorizedException("Invalid email or password.");
        }

        if (!_passwordHasher.VerifyPassword(user, request.Password))
        {
            throw new UnauthorizedException("Invalid email or password.");
        }

        return BuildAuthResponse(user);
    }

    public async Task<AuthResponse> CreateGuestAsync(GuestRequest? request, CancellationToken ct)
    {
        var now = DateTimeOffset.UtcNow;
        var displayName = string.IsNullOrWhiteSpace(request?.DisplayName)
            ? $"Guest-{Guid.NewGuid().ToString("N")[..6]}"
            : request.DisplayName.Trim();

        var user = new User
        {
            Id = Guid.NewGuid(),
            Email = null,
            PasswordHash = null,
            DisplayName = displayName,
            IsGuest = true,
            TargetCefr = request?.TargetCefr ?? CefrLevel.A2,
            CreatedAtUtc = now,
            UpdatedAtUtc = now
        };

        await _users.AddAsync(user, ct);
        await _users.SaveChangesAsync(ct);

        return BuildAuthResponse(user);
    }

    public async Task<AuthResponse> UpgradeGuestAsync(Guid userId, UpgradeGuestRequest request, CancellationToken ct)
    {
        var user = await _users.GetByIdAsync(userId, ct);
        if (user is null)
        {
            throw new UnauthorizedException("Current user session was not found.");
        }

        if (!user.IsGuest)
        {
            throw new ConflictException("This account is already registered.");
        }

        var normalizedEmail = NormalizeEmail(request.Email);
        var existingByEmail = await _users.GetByEmailAsync(normalizedEmail, ct);
        if (existingByEmail is not null && existingByEmail.Id != user.Id)
        {
            throw new ConflictException($"An account with email '{normalizedEmail}' already exists.");
        }

        user.Email = normalizedEmail;
        user.DisplayName = request.DisplayName.Trim();
        user.IsGuest = false;
        user.PasswordHash = _passwordHasher.HashPassword(user, request.Password);
        user.UpdatedAtUtc = DateTimeOffset.UtcNow;

        await _users.SaveChangesAsync(ct);

        return BuildAuthResponse(user);
    }

    public async Task<UserDto> GetMeAsync(Guid userId, CancellationToken ct)
    {
        var user = await _users.GetByIdAsync(userId, ct);
        if (user is null)
        {
            throw new UnauthorizedException("User session is no longer valid.");
        }

        return MapUserDto(user);
    }

    private AuthResponse BuildAuthResponse(User user)
    {
        var token = _tokenService.GenerateToken(user);
        return new AuthResponse(token, MapUserDto(user));
    }

    private static UserDto MapUserDto(User user) =>
        new(user.Id, user.Email, user.DisplayName, user.IsGuest, user.TargetCefr);

    private static string NormalizeEmail(string email) => email.Trim().ToLowerInvariant();
}
