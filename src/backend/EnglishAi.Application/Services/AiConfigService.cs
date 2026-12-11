using EnglishAi.Application.Abstractions.Ai;
using EnglishAi.Application.Abstractions.Persistence;
using EnglishAi.Application.Abstractions.Security;
using EnglishAi.Application.DTOs;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using EnglishAi.Domain.Exceptions;

namespace EnglishAi.Application.Services;

public sealed class AiConfigService
{
    private const string DefaultChatPath = "/v1/chat/completions";
    private const string DefaultSttPath = "/v1/audio/transcriptions";
    private const string DefaultTtsPath = "/v1/audio/speech";
    private const string DefaultTtsVoice = "en-US-AriaNeural";

    private readonly IAiProviderConfigRepository _configs;
    private readonly IAiSecretProtector _secretProtector;
    private readonly ISsrfUrlValidator _ssrfValidator;
    private readonly IAiGateway _aiGateway;

    public AiConfigService(
        IAiProviderConfigRepository configs,
        IAiSecretProtector secretProtector,
        ISsrfUrlValidator ssrfValidator,
        IAiGateway aiGateway)
    {
        _configs = configs;
        _secretProtector = secretProtector;
        _ssrfValidator = ssrfValidator;
        _aiGateway = aiGateway;
    }

    public async Task<AiConfigListResponse> ListAsync(Guid userId, CancellationToken ct)
    {
        var items = await _configs.ListByUserAsync(userId, ct);
        var dtos = items.Select(MapDto).ToList();
        return new AiConfigListResponse(dtos);
    }

    public async Task<UpsertAiConfigResponse> UpsertAsync(
        Guid userId,
        UpsertAiConfigRequest request,
        CancellationToken ct)
    {
        var effectiveBaseUrl = string.IsNullOrWhiteSpace(request.BaseUrl)
            ? (request.ProviderMode == ProviderMode.Mock
                ? "mock://local"
                : (NormalizeOptionalBaseUrl(request.ChatBaseUrl) ?? string.Empty))
            : request.BaseUrl.Trim();

        if (request.ProviderMode != ProviderMode.Mock ||
            effectiveBaseUrl.StartsWith("http", StringComparison.OrdinalIgnoreCase))
        {
            await _ssrfValidator.ValidateAsync(effectiveBaseUrl, ct);
        }

        var chatBaseUrl = NormalizeOptionalBaseUrl(request.ChatBaseUrl);
        var sttBaseUrl = NormalizeOptionalBaseUrl(request.SttBaseUrl);
        var ttsBaseUrl = NormalizeOptionalBaseUrl(request.TtsBaseUrl);
        await ValidateOptionalUrlsAsync(
            request.ProviderMode,
            ct,
            ("chatBaseUrl", chatBaseUrl),
            ("sttBaseUrl", sttBaseUrl),
            ("ttsBaseUrl", ttsBaseUrl));

        AiProviderConfig? entity = null;
        if (request.Id.HasValue)
        {
            entity = await _configs.GetByIdAsync(request.Id.Value, userId, ct);
            if (entity is null)
            {
                throw new NotFoundException($"AI configuration '{request.Id.Value}' was not found.");
            }
        }
        else if (request.IsActive)
        {
            // Keep upsert idempotent when updating the default active config without specifying id
            entity = await _configs.GetActiveByUserAsync(userId, ct);
            if (entity is not null && !string.Equals(entity.Name, request.Name.Trim(), StringComparison.OrdinalIgnoreCase))
            {
                entity = null;
            }
        }

        if (request.IsActive)
        {
            await _configs.DeactivateAllForUserAsync(userId, ct);
        }

        var now = DateTimeOffset.UtcNow;
        var chatPath = NormalizePath(request.ChatPath, DefaultChatPath);
        var sttPath = NormalizePath(request.SttPath, DefaultSttPath);
        var ttsPath = NormalizePath(request.TtsPath, DefaultTtsPath);
        var ttsVoice = string.IsNullOrWhiteSpace(request.TtsVoice) ? DefaultTtsVoice : request.TtsVoice.Trim();

        if (entity is null)
        {
            entity = new AiProviderConfig
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                Name = request.Name.Trim(),
                ProviderMode = request.ProviderMode,
                BaseUrl = effectiveBaseUrl,
                ChatBaseUrl = chatBaseUrl,
                SttBaseUrl = sttBaseUrl,
                TtsBaseUrl = ttsBaseUrl,
                ApiKeyEncrypted = ProtectOptionalSecret(request.ApiKey),
                ChatApiKeyEncrypted = ProtectOptionalSecret(request.ChatApiKey),
                SttApiKeyEncrypted = ProtectOptionalSecret(request.SttApiKey),
                TtsApiKeyEncrypted = ProtectOptionalSecret(request.TtsApiKey),
                AzureSpeechRegion = NormalizeOptionalBaseUrl(request.AzureSpeechRegion),
                AzureSpeechKeyEncrypted = ProtectOptionalSecret(request.AzureSpeechKey),
                ChatModel = request.ChatModel.Trim(),
                SttModel = request.SttModel.Trim(),
                TtsModel = request.TtsModel.Trim(),
                ChatPath = chatPath,
                SttPath = sttPath,
                TtsPath = ttsPath,
                TtsEngine = request.TtsEngine,
                TtsVoice = ttsVoice,
                TimeoutSeconds = request.TimeoutSeconds,
                IsActive = request.IsActive,
                CreatedAtUtc = now,
                UpdatedAtUtc = now
            };

            await _configs.AddAsync(entity, ct);
        }
        else
        {
            entity.Name = request.Name.Trim();
            entity.ProviderMode = request.ProviderMode;
            entity.BaseUrl = effectiveBaseUrl;
            entity.ChatBaseUrl = chatBaseUrl;
            entity.SttBaseUrl = sttBaseUrl;
            entity.TtsBaseUrl = ttsBaseUrl;
            if (!string.IsNullOrWhiteSpace(request.ApiKey))
            {
                entity.ApiKeyEncrypted = _secretProtector.Protect(request.ApiKey.Trim());
            }
            if (!string.IsNullOrWhiteSpace(request.ChatApiKey))
            {
                entity.ChatApiKeyEncrypted = _secretProtector.Protect(request.ChatApiKey.Trim());
            }
            if (!string.IsNullOrWhiteSpace(request.SttApiKey))
            {
                entity.SttApiKeyEncrypted = _secretProtector.Protect(request.SttApiKey.Trim());
            }
            if (!string.IsNullOrWhiteSpace(request.TtsApiKey))
            {
                entity.TtsApiKeyEncrypted = _secretProtector.Protect(request.TtsApiKey.Trim());
            }
            entity.AzureSpeechRegion = NormalizeOptionalBaseUrl(request.AzureSpeechRegion);
            if (!string.IsNullOrWhiteSpace(request.AzureSpeechKey))
            {
                entity.AzureSpeechKeyEncrypted = _secretProtector.Protect(request.AzureSpeechKey.Trim());
            }
            entity.ChatModel = request.ChatModel.Trim();
            entity.SttModel = request.SttModel.Trim();
            entity.TtsModel = request.TtsModel.Trim();
            entity.ChatPath = chatPath;
            entity.SttPath = sttPath;
            entity.TtsPath = ttsPath;
            entity.TtsEngine = request.TtsEngine;
            entity.TtsVoice = ttsVoice;
            entity.TimeoutSeconds = request.TimeoutSeconds;
            entity.IsActive = request.IsActive;
            entity.UpdatedAtUtc = now;
        }

        await _configs.SaveChangesAsync(ct);

        return new UpsertAiConfigResponse(MapDto(entity));
    }

    public async Task<TestAiConfigResponse> TestAsync(
        Guid userId,
        TestAiConfigRequest? request,
        CancellationToken ct)
    {
        var active = await _configs.GetActiveByUserAsync(userId, ct);

        var target = request?.Target ?? AiTestTarget.All;
        var mode = request?.ProviderMode ?? active?.ProviderMode ?? ProviderMode.OpenAiCompatible;
        var ttsEngine = request?.TtsEngine ?? active?.TtsEngine ?? TtsEngine.EdgeTts;

        var testChatBaseUrl = request?.ChatBaseUrl is not null
            ? NormalizeOptionalBaseUrl(request.ChatBaseUrl)
            : active?.ChatBaseUrl;
        var testSttBaseUrl = request?.SttBaseUrl is not null
            ? NormalizeOptionalBaseUrl(request.SttBaseUrl)
            : active?.SttBaseUrl;
        var testTtsBaseUrl = request?.TtsBaseUrl is not null
            ? NormalizeOptionalBaseUrl(request.TtsBaseUrl)
            : active?.TtsBaseUrl;

        var baseUrl = !string.IsNullOrWhiteSpace(request?.BaseUrl)
            ? request.BaseUrl.Trim()
            : !string.IsNullOrWhiteSpace(testChatBaseUrl)
                ? testChatBaseUrl
                : !string.IsNullOrWhiteSpace(active?.BaseUrl)
                    ? active.BaseUrl
                    : active?.ChatBaseUrl;

        if (string.IsNullOrWhiteSpace(baseUrl))
        {
            if (target == AiTestTarget.Stt && !string.IsNullOrWhiteSpace(testSttBaseUrl))
            {
                baseUrl = testSttBaseUrl;
            }
            else if (target == AiTestTarget.Tts && !string.IsNullOrWhiteSpace(testTtsBaseUrl))
            {
                baseUrl = testTtsBaseUrl;
            }
            else if (mode == ProviderMode.Mock ||
                     (target == AiTestTarget.Tts && ttsEngine == TtsEngine.EdgeTts) ||
                     target == AiTestTarget.AzureSpeech)
            {
                baseUrl = "mock://local";
            }
            else
            {
                throw new ValidationDomainException(
                    "An AI provider baseUrl is required to test connectivity.",
                    new Dictionary<string, string[]>
                    {
                        ["baseUrl"] = ["Provide a baseUrl or save an active AI provider configuration first."]
                    });
            }
        }

        if ((mode != ProviderMode.Mock && !baseUrl.StartsWith("mock://", StringComparison.OrdinalIgnoreCase)) ||
            baseUrl.StartsWith("http", StringComparison.OrdinalIgnoreCase))
        {
            await _ssrfValidator.ValidateAsync(baseUrl, ct);
        }

        var urlsToValidate = target switch
        {
            AiTestTarget.Chat => [("chatBaseUrl", testChatBaseUrl)],
            AiTestTarget.Stt => [("sttBaseUrl", testSttBaseUrl)],
            AiTestTarget.Tts => [("ttsBaseUrl", testTtsBaseUrl)],
            AiTestTarget.AzureSpeech => Array.Empty<(string FieldName, string? Url)>(),
            _ => new (string FieldName, string? Url)[]
            {
                ("chatBaseUrl", testChatBaseUrl),
                ("sttBaseUrl", testSttBaseUrl),
                ("ttsBaseUrl", testTtsBaseUrl),
            }
        };
        await ValidateOptionalUrlsAsync(mode, ct, urlsToValidate);

        var apiKey = ResolveSecret(request?.ApiKey, active?.ApiKeyEncrypted);
        var chatApiKey = ResolveSecret(request?.ChatApiKey, active?.ChatApiKeyEncrypted);
        var sttApiKey = ResolveSecret(request?.SttApiKey, active?.SttApiKeyEncrypted);
        var ttsApiKey = ResolveSecret(request?.TtsApiKey, active?.TtsApiKeyEncrypted);
        var azureSpeechRegion = request?.AzureSpeechRegion is not null
            ? NormalizeOptionalBaseUrl(request.AzureSpeechRegion)
            : active?.AzureSpeechRegion;
        var azureSpeechKey = ResolveSecret(request?.AzureSpeechKey, active?.AzureSpeechKeyEncrypted);

        if (target == AiTestTarget.AzureSpeech &&
            (string.IsNullOrWhiteSpace(azureSpeechRegion) || string.IsNullOrWhiteSpace(azureSpeechKey)))
        {
            throw new ValidationDomainException(
                "Both Azure Speech Region and Azure Speech Key are required to test Azure Speech connectivity.",
                new Dictionary<string, string[]>
                {
                    ["azureSpeech"] = ["Provide both Azure Speech Region and Azure Speech Key first."]
                });
        }

        var settings = new AiConnectionSettings(
            ProviderMode: mode,
            BaseUrl: baseUrl,
            ApiKey: apiKey,
            ChatModel: !string.IsNullOrWhiteSpace(request?.ChatModel) ? request.ChatModel.Trim() : active?.ChatModel ?? "gpt-4o-mini",
            SttModel: !string.IsNullOrWhiteSpace(request?.SttModel) ? request.SttModel.Trim() : active?.SttModel ?? "whisper-1",
            TtsModel: !string.IsNullOrWhiteSpace(request?.TtsModel) ? request.TtsModel.Trim() : active?.TtsModel ?? "tts-1",
            ChatPath: active?.ChatPath ?? DefaultChatPath,
            SttPath: active?.SttPath ?? DefaultSttPath,
            TtsPath: active?.TtsPath ?? DefaultTtsPath,
            TimeoutSeconds: active?.TimeoutSeconds ?? 30,
            TtsEngine: request?.TtsEngine ?? active?.TtsEngine ?? TtsEngine.EdgeTts,
            TtsVoice: !string.IsNullOrWhiteSpace(request?.TtsVoice)
                ? request.TtsVoice.Trim()
                : active?.TtsVoice ?? DefaultTtsVoice,
            ChatBaseUrl: testChatBaseUrl,
            SttBaseUrl: testSttBaseUrl,
            TtsBaseUrl: testTtsBaseUrl,
            ChatApiKey: chatApiKey,
            SttApiKey: sttApiKey,
            TtsApiKey: ttsApiKey,
            AzureSpeechRegion: azureSpeechRegion,
            AzureSpeechKey: azureSpeechKey);

        var result = await _aiGateway.TestConnectivityAsync(settings, ct, target);
        return new TestAiConfigResponse(
            result.Success,
            result.ChatOk,
            result.SttOk,
            result.TtsOk,
            result.LatencyMs,
            result.Message);
    }

    public async Task<AiConnectionSettings> ResolveActiveSettingsAsync(Guid userId, CancellationToken ct)
    {
        var active = await _configs.GetActiveByUserAsync(userId, ct);
        if (active is null)
        {
            throw new ValidationDomainException(
                "No active AI provider configuration found. Save an AI configuration via PUT /api/ai-config first.",
                new Dictionary<string, string[]>
                {
                    ["aiConfig"] = ["No active AI provider configuration found."]
                });
        }

        var apiKey = UnprotectOptionalSecret(active.ApiKeyEncrypted);
        var chatApiKey = UnprotectOptionalSecret(active.ChatApiKeyEncrypted);
        var sttApiKey = UnprotectOptionalSecret(active.SttApiKeyEncrypted);
        var ttsApiKey = UnprotectOptionalSecret(active.TtsApiKeyEncrypted);
        var azureSpeechKey = UnprotectOptionalSecret(active.AzureSpeechKeyEncrypted);

        return new AiConnectionSettings(
            ProviderMode: active.ProviderMode,
            BaseUrl: active.BaseUrl,
            ApiKey: apiKey,
            ChatModel: active.ChatModel,
            SttModel: active.SttModel,
            TtsModel: active.TtsModel,
            ChatPath: active.ChatPath,
            SttPath: active.SttPath,
            TtsPath: active.TtsPath,
            TimeoutSeconds: active.TimeoutSeconds,
            TtsEngine: active.TtsEngine,
            TtsVoice: active.TtsVoice,
            ChatBaseUrl: active.ChatBaseUrl,
            SttBaseUrl: active.SttBaseUrl,
            TtsBaseUrl: active.TtsBaseUrl,
            ChatApiKey: chatApiKey,
            SttApiKey: sttApiKey,
            TtsApiKey: ttsApiKey,
            AzureSpeechRegion: active.AzureSpeechRegion,
            AzureSpeechKey: azureSpeechKey);
    }

    private AiConfigDto MapDto(AiProviderConfig config)
    {
        return new AiConfigDto(
            config.Id,
            config.Name,
            config.ProviderMode,
            config.BaseUrl,
            MaskEncryptedSecret(config.ApiKeyEncrypted),
            config.ChatModel,
            config.SttModel,
            config.TtsModel,
            config.ChatPath,
            config.SttPath,
            config.TtsPath,
            config.TimeoutSeconds,
            config.IsActive,
            config.TtsEngine,
            config.TtsVoice,
            config.ChatBaseUrl,
            config.SttBaseUrl,
            config.TtsBaseUrl,
            MaskEncryptedSecret(config.ChatApiKeyEncrypted),
            MaskEncryptedSecret(config.SttApiKeyEncrypted),
            MaskEncryptedSecret(config.TtsApiKeyEncrypted),
            config.AzureSpeechRegion,
            MaskEncryptedSecret(config.AzureSpeechKeyEncrypted));
    }

    private string? ProtectOptionalSecret(string? raw) =>
        string.IsNullOrWhiteSpace(raw) ? null : _secretProtector.Protect(raw.Trim());

    private string? UnprotectOptionalSecret(string? encrypted) =>
        string.IsNullOrEmpty(encrypted) ? null : _secretProtector.Unprotect(encrypted);

    private string? ResolveSecret(string? overrideRaw, string? savedEncrypted) =>
        !string.IsNullOrWhiteSpace(overrideRaw)
            ? overrideRaw.Trim()
            : UnprotectOptionalSecret(savedEncrypted);

    private string MaskEncryptedSecret(string? encrypted)
    {
        if (string.IsNullOrEmpty(encrypted))
        {
            return string.Empty;
        }

        try
        {
            return _secretProtector.Mask(_secretProtector.Unprotect(encrypted));
        }
        catch
        {
            return "********";
        }
    }

    private static string? NormalizeOptionalBaseUrl(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private async Task ValidateOptionalUrlsAsync(
        ProviderMode mode,
        CancellationToken ct,
        params (string FieldName, string? Url)[] urls)
    {
        foreach (var (fieldName, url) in urls)
        {
            if (string.IsNullOrWhiteSpace(url))
            {
                continue;
            }

            if (mode != ProviderMode.Mock || url.StartsWith("http", StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    await _ssrfValidator.ValidateAsync(url, ct);
                }
                catch (ValidationDomainException ex)
                {
                    var messages = ex.Errors?.Values.SelectMany(v => v).ToArray() ?? [];
                    if (messages.Length == 0)
                    {
                        messages = [ex.Message];
                    }

                    throw new ValidationDomainException(
                        $"{fieldName}: {messages[0]}",
                        new Dictionary<string, string[]>
                        {
                            [fieldName] = messages
                        });
                }
            }
        }
    }

    private static string NormalizePath(string? value, string fallback)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return fallback;
        }
        var trimmed = value.Trim();
        return trimmed.StartsWith('/') ? trimmed : "/" + trimmed;
    }
}
