using EnglishAi.Infrastructure.Ai;
using FluentAssertions;
using Microsoft.AspNetCore.DataProtection;
using Xunit;

namespace EnglishAi.IntegrationTests.Unit;

public sealed class DataProtectionSecretProtectorTests
{
    private static DataProtectionSecretProtector CreateProtector()
    {
        var provider = DataProtectionProvider.Create("EnglishAi.UnitTests");
        return new DataProtectionSecretProtector(provider);
    }

    [Fact]
    public void ProtectAndUnprotect_RoundTripsPlaintextAndDoesNotExposeSecret()
    {
        var protector = CreateProtector();
        const string secret = "sk-proj-supersecret-9876";

        var encrypted = protector.Protect(secret);

        encrypted.Should().NotBeNullOrWhiteSpace();
        encrypted.Should().NotContain(secret);
        encrypted.Should().NotContain("9876");

        var decrypted = protector.Unprotect(encrypted);
        decrypted.Should().Be(secret);
    }

    [Theory]
    [InlineData(null, "")]
    [InlineData("", "")]
    [InlineData("   ", "")]
    [InlineData("abcd", "****")]
    [InlineData("sk-abcdef1234", "sk-***1234")]
    [InlineData("custom-token-9876", "***9876")]
    public void Mask_FormatsKeysSafely(string? input, string expected)
    {
        var protector = CreateProtector();
        protector.Mask(input).Should().Be(expected);
    }
}
