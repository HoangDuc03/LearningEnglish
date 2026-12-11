using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using Xunit;

namespace EnglishAi.IntegrationTests.Fixtures;

public sealed class MockAiProcessFixture : IAsyncLifetime
{
    private Process? _process;

    public int Port { get; private set; }
    public string BaseUrl => $"http://127.0.0.1:{Port}/v1";
    public string HealthUrl => $"http://127.0.0.1:{Port}/health";

    public async Task InitializeAsync()
    {
        Port = GetAvailableTcpPort();
        var serverJsPath = FindRepoRelativePath(Path.Combine("docker", "mock-ai", "server.js"));
        var nodeExe = ResolveNodeExecutable();

        var psi = new ProcessStartInfo
        {
            FileName = nodeExe,
            Arguments = $"\"{serverJsPath}\"",
            WorkingDirectory = Path.GetDirectoryName(serverJsPath)!,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true
        };
        psi.Environment["PORT"] = Port.ToString();
        psi.Environment["HOST"] = "127.0.0.1";

        _process = Process.Start(psi)
            ?? throw new InvalidOperationException("Failed to start mock-ai node process.");

        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(2) };
        var deadline = DateTimeOffset.UtcNow.AddSeconds(15);
        while (DateTimeOffset.UtcNow < deadline)
        {
            if (_process.HasExited)
            {
                var stderr = await _process.StandardError.ReadToEndAsync();
                throw new InvalidOperationException(
                    $"mock-ai exited prematurely with code {_process.ExitCode}: {stderr}");
            }

            try
            {
                var res = await http.GetAsync(HealthUrl);
                if (res.IsSuccessStatusCode)
                {
                    return;
                }
            }
            catch
            {
                // Retry until ready
            }

            await Task.Delay(100);
        }

        throw new TimeoutException($"mock-ai did not become healthy at {HealthUrl} within 15 seconds.");
    }

    public Task DisposeAsync()
    {
        if (_process is not null)
        {
            try
            {
                if (!_process.HasExited)
                {
                    _process.Kill(entireProcessTree: true);
                    _process.WaitForExit(3000);
                }
            }
            catch
            {
                // Best effort cleanup
            }
            finally
            {
                _process.Dispose();
                _process = null;
            }
        }

        return Task.CompletedTask;
    }

    public static int GetAvailableTcpPort()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        return port;
    }

    private static string ResolveNodeExecutable()
    {
        if (OperatingSystem.IsWindows())
        {
            var localAppNode = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs", "nodejs", "node.exe");
            if (File.Exists(localAppNode))
            {
                return localAppNode;
            }
        }

        return "node";
    }

    private static string FindRepoRelativePath(string relativePath)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            var candidate = Path.Combine(dir.FullName, relativePath);
            if (File.Exists(candidate))
            {
                return candidate;
            }
            dir = dir.Parent;
        }

        throw new FileNotFoundException($"Could not locate '{relativePath}' walking up from '{AppContext.BaseDirectory}'.");
    }
}
