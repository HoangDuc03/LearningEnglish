using EnglishAi.Domain.Exceptions;
using EnglishAi.Infrastructure.Ai;
using FluentAssertions;
using Microsoft.Extensions.Options;
using Xunit;

namespace EnglishAi.IntegrationTests.Unit;

public sealed class SsrfUrlValidatorTests
{
    private static SsrfUrlValidator CreateValidator(
        bool allowPrivateUrls = false,
        string allowedInternalHosts = "") =>
        new(Options.Create(new AiOptions
        {
            AllowPrivateUrls = allowPrivateUrls,
            AllowedInternalHosts = allowedInternalHosts
        }));

    [Theory]
    [InlineData("http://127.0.0.1:8080/v1")]
    [InlineData("http://localhost:8081/v1")]
    [InlineData("http://[::1]:8081/v1")]
    [InlineData("http://[::ffff:127.0.0.1]:8081/v1")]
    [InlineData("http://10.0.0.1/v1")]
    [InlineData("http://172.16.5.10/v1")]
    [InlineData("http://192.168.1.50/v1")]
    [InlineData("http://169.254.169.254/latest/meta-data")]
    [InlineData("http://[fe80::1]/v1")]
    [InlineData("http://0.0.0.0:8080/v1")]
    [InlineData("http://224.0.0.1/v1")]
    [InlineData("http://[::ffff:10.0.0.1]/v1")]
    [InlineData("file:///etc/passwd")]
    [InlineData("ftp://example.com/model")]
    [InlineData("https://user:pass@93.184.216.34/v1")]
    [InlineData("not-a-url")]
    public async Task ValidateAsync_RejectsBlockedOrInvalidUrls(string url)
    {
        var validator = CreateValidator();

        var act = async () => await validator.ValidateAsync(url, CancellationToken.None);

        await act.Should().ThrowAsync<UnprocessableEntityException>();
    }

    [Fact]
    public async Task ValidateAsync_AllowsPublicHttpsIp()
    {
        var validator = CreateValidator();

        var act = async () => await validator.ValidateAsync("https://93.184.216.34/v1", CancellationToken.None);

        await act.Should().NotThrowAsync();
    }

    [Fact]
    public async Task ValidateAsync_AllowsExplicitlyAllowedInternalHost()
    {
        var validator = CreateValidator(allowPrivateUrls: false, allowedInternalHosts: "mock-ai,localhost");

        var act = async () => await validator.ValidateAsync("http://localhost:8081/v1", CancellationToken.None);

        await act.Should().NotThrowAsync();
    }

    [Fact]
    public async Task ValidateAsync_WhenAllowPrivateUrlsTrue_AllowsPrivateHttpButStillBlocksFileScheme()
    {
        var validator = CreateValidator(allowPrivateUrls: true);

        await validator.ValidateAsync("http://192.168.1.10:11434/v1", CancellationToken.None);

        var fileAct = async () => await validator.ValidateAsync("file:///etc/passwd", CancellationToken.None);
        await fileAct.Should().ThrowAsync<UnprocessableEntityException>();
    }
}
