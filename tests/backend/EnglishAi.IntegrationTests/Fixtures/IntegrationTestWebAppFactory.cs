using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace EnglishAi.IntegrationTests.Fixtures;

public sealed class IntegrationTestWebAppFactory : WebApplicationFactory<Program>, IAsyncLifetime
{
    public const string TestConnectionString =
        "Host=localhost;Port=5432;Database=englishai_test;Username=postgres;Password=postgres";

    private readonly string _keyRingDir = Path.Combine(
        AppContext.BaseDirectory,
        "test-dataprotection-keys",
        Guid.NewGuid().ToString("N"));

    private readonly string _mediaDir = Path.Combine(
        AppContext.BaseDirectory,
        "test-media-storage",
        Guid.NewGuid().ToString("N"));

    public MockAiProcessFixture MockAi { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");
        builder.ConfigureAppConfiguration((_, config) =>
        {
            config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:DefaultConnection"] = TestConnectionString,
                ["Ai:AllowPrivateUrls"] = "false",
                ["Ai:AllowedInternalHosts"] = "127.0.0.1,localhost",
                ["EdgeTts:Enabled"] = "false",
                ["DataProtection:KeyRingPath"] = _keyRingDir,
                ["Media:RootPath"] = _mediaDir,
                ["Jwt:SigningKey"] = "EnglishAi-IntegrationTests-SigningKey-Min32Chars-2026!"
            });
        });
    }

    public async Task InitializeAsync()
    {
        await MockAi.InitializeAsync();
        _ = Services;
    }

    public new async Task DisposeAsync()
    {
        await MockAi.DisposeAsync();
        await base.DisposeAsync();
        TryDeleteDirectory(_keyRingDir);
        TryDeleteDirectory(_mediaDir);
    }

    private static void TryDeleteDirectory(string path)
    {
        if (!Directory.Exists(path))
        {
            return;
        }

        try
        {
            Directory.Delete(path, recursive: true);
        }
        catch
        {
            // Ignore cleanup contention
        }
    }
}

[CollectionDefinition("BackendIntegration")]
public sealed class BackendIntegrationCollection : ICollectionFixture<IntegrationTestWebAppFactory>
{
}
