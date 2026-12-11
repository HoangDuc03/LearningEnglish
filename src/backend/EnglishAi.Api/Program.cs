using System.Text;
using System.Text.Json.Serialization;
using EnglishAi.Api.Filters;
using EnglishAi.Api.Middleware;
using EnglishAi.Api.Serialization;
using EnglishAi.Application;
using EnglishAi.Infrastructure;
using EnglishAi.Infrastructure.Auth;
using EnglishAi.Infrastructure.Persistence.Seeding;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.DataProtection.KeyManagement;
using Microsoft.AspNetCore.DataProtection.Repositories;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi.Models;

var builder = WebApplication.CreateBuilder(args);

builder.WebHost.ConfigureKestrel(options =>
{
    options.Limits.MaxRequestBodySize = 40 * 1024 * 1024;
});

// DataProtection persisted key ring for encrypted AI API keys (resolved lazily so test overrides apply)
builder.Services.AddDataProtection()
    .SetApplicationName("EnglishAi");

builder.Services.AddOptions<KeyManagementOptions>()
    .Configure<IConfiguration, ILoggerFactory>((options, cfg, loggerFactory) =>
    {
        var configuredKeyDir = cfg["DataProtection:KeyRingPath"]
            ?? cfg["DATA_PROTECTION_KEYS_DIR"];
        var keyRingDir = !string.IsNullOrWhiteSpace(configuredKeyDir)
            ? configuredKeyDir
            : OperatingSystem.IsLinux() && Directory.Exists("/app")
                ? "/app/dataprotection-keys"
                : Path.Combine(AppContext.BaseDirectory, "dataprotection-keys");
        Directory.CreateDirectory(keyRingDir);
        options.XmlRepository = new FileSystemXmlRepository(new DirectoryInfo(keyRingDir), loggerFactory);
    });

builder.Services.AddApplication();
builder.Services.AddInfrastructure(builder.Configuration);

builder.Services.Configure<ApiBehaviorOptions>(opts =>
{
    opts.SuppressModelStateInvalidFilter = true;
});

builder.Services.AddControllers(opts =>
    {
        opts.Filters.Add<FluentValidationFilter>();
    })
    .AddJsonOptions(opts =>
    {
        opts.JsonSerializerOptions.Converters.Add(new ProviderModeJsonConverter());
        opts.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter());
    });

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer();

builder.Services.AddOptions<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme)
    .Configure<IOptions<JwtOptions>>((options, jwtOptionsAccessor) =>
    {
        var jwt = jwtOptionsAccessor.Value;
        options.MapInboundClaims = false;
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidIssuer = jwt.Issuer,
            ValidateAudience = true,
            ValidAudience = jwt.Audience,
            ValidateIssuerSigningKey = true,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwt.SigningKey)),
            ValidateLifetime = true,
            ClockSkew = TimeSpan.FromMinutes(1)
        };
        options.Events = new JwtBearerEvents
        {
            OnChallenge = async context =>
            {
                context.HandleResponse();
                await ProblemDetailsExceptionMiddleware.WriteProblemAsync(
                    context.HttpContext,
                    StatusCodes.Status401Unauthorized,
                    "https://englishai.local/errors/unauthorized",
                    "Unauthorized",
                    "Authentication is required. Provide a valid Bearer JWT token.");
            },
            OnForbidden = async context =>
            {
                await ProblemDetailsExceptionMiddleware.WriteProblemAsync(
                    context.HttpContext,
                    StatusCodes.Status403Forbidden,
                    "https://englishai.local/errors/forbidden",
                    "Forbidden",
                    "You do not have permission to perform this action.");
            }
        };
    });

builder.Services.AddAuthorization();

var allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>()
    ?? ["http://localhost:3000", "http://127.0.0.1:3000", "http://localhost:5173", "http://127.0.0.1:5173"];

builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.KnownNetworks.Clear();
    options.KnownProxies.Clear();
});

builder.Services.AddCors(options =>
{
    options.AddPolicy("FrontendCors", policy =>
    {
        policy.WithOrigins(allowedOrigins)
            .AllowAnyHeader()
            .AllowAnyMethod()
            .AllowCredentials();
    });
});

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(options =>
{
    options.SwaggerDoc("v1", new OpenApiInfo
    {
        Title = "EnglishAi Platform API",
        Version = "v1",
        Description = "AI-powered English learning platform (CEFR A1-C1)"
    });

    var securityScheme = new OpenApiSecurityScheme
    {
        Name = "Authorization",
        Description = "Enter JWT Bearer token",
        In = ParameterLocation.Header,
        Type = SecuritySchemeType.Http,
        Scheme = "bearer",
        BearerFormat = "JWT",
        Reference = new OpenApiReference
        {
            Type = ReferenceType.SecurityScheme,
            Id = "Bearer"
        }
    };

    options.AddSecurityDefinition("Bearer", securityScheme);
    options.AddSecurityRequirement(new OpenApiSecurityRequirement
    {
        { securityScheme, Array.Empty<string>() }
    });
});

var app = builder.Build();

if (app.Environment.IsProduction())
{
    var jwtOptions = app.Services.GetRequiredService<IOptions<JwtOptions>>().Value;
    if (string.IsNullOrWhiteSpace(jwtOptions.SigningKey) ||
        string.Equals(jwtOptions.SigningKey, "REPLACE_WITH_AT_LEAST_32_CHARS_RANDOM_SECRET_KEY", StringComparison.Ordinal) ||
        string.Equals(jwtOptions.SigningKey, "EnglishAi-Dev-SuperSecret-SigningKey-ChangeInProd-2026!", StringComparison.Ordinal))
    {
        app.Logger.LogWarning(
            "Jwt:SigningKey is using a default or placeholder value in Production. Set a strong random Jwt__SigningKey (at least 32 characters) via environment variables or .env.");
    }
}

await DbInitializer.InitializeAsync(app.Services);

app.UseForwardedHeaders();

app.Use(async (context, next) =>
{
    const long maxBodyBytes = 30L * 1024 * 1024;
    if (context.Request.ContentLength > maxBodyBytes)
    {
        await context.Request.Body.CopyToAsync(Stream.Null, context.RequestAborted);
        await ProblemDetailsExceptionMiddleware.WriteProblemAsync(
            context,
            StatusCodes.Status413PayloadTooLarge,
            "https://englishai.local/errors/payload-too-large",
            "Payload Too Large",
            "Request body exceeds the maximum allowed size of 30 MB.");
        return;
    }

    await next();
});

app.UseMiddleware<ProblemDetailsExceptionMiddleware>();

app.UseSwagger();
app.UseSwaggerUI(c =>
{
    c.SwaggerEndpoint("/swagger/v1/swagger.json", "EnglishAi Platform API v1");
});

app.UseCors("FrontendCors");
app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();

app.Run();

public partial class Program { }
