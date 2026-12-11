using System.Text;
using EnglishAi.Application.Media;
using EnglishAi.Domain.Exceptions;
using EnglishAi.IntegrationTests.Fixtures;
using FluentAssertions;
using Xunit;

namespace EnglishAi.IntegrationTests.Unit;

public sealed class AudioFileValidatorTests
{
    [Theory]
    [MemberData(nameof(ValidAudioSamples))]
    public async Task ValidateAsync_AcceptsValidMagicBytesAndExtensions(
        string fileName,
        string contentType,
        byte[] bytes,
        string expectedMime)
    {
        await using var stream = new MemoryStream(bytes);
        var result = await AudioFileValidator.ValidateAsync(stream, bytes.Length, fileName, contentType, CancellationToken.None);

        result.MimeType.Should().Be(expectedMime);
        result.Bytes.Should().BeEquivalentTo(bytes);
    }

    public static IEnumerable<object[]> ValidAudioSamples()
    {
        yield return ["sample.wav", "audio/wav", TestMediaFixtures.CreateValidWavBytes(64), "audio/wav"];
        yield return ["sample.mp3", "audio/mpeg", TestMediaFixtures.CreateValidMp3Id3Bytes(), "audio/mpeg"];
        yield return ["frame.mp3", "audio/mp3", TestMediaFixtures.CreateValidMp3SyncBytes(), "audio/mpeg"];
        yield return ["mic.webm", "audio/webm;codecs=opus", TestMediaFixtures.CreateValidWebmBytes(), "audio/webm"];
        yield return ["voice.ogg", "audio/ogg", TestMediaFixtures.CreateValidOggBytes(), "audio/ogg"];
        yield return ["clip.m4a", "audio/mp4", TestMediaFixtures.CreateValidM4aBytes(), "audio/mp4"];
    }

    [Fact]
    public async Task ValidateAsync_RejectsEmptyFile_WithValidationDomainException()
    {
        await using var stream = new MemoryStream(Array.Empty<byte>());
        var act = () => AudioFileValidator.ValidateAsync(stream, 0, "empty.wav", "audio/wav", CancellationToken.None);

        await act.Should().ThrowAsync<ValidationDomainException>();
    }

    [Fact]
    public async Task ValidateAsync_RejectsOversizeFile_WithPayloadTooLargeException()
    {
        var oversizedBytes = new byte[128];
        await using var stream = new MemoryStream(oversizedBytes);
        var act = () => AudioFileValidator.ValidateAsync(
            stream,
            AudioFileValidator.MaxAudioBytes + 1,
            "huge.wav",
            "audio/wav",
            CancellationToken.None);

        await act.Should().ThrowAsync<PayloadTooLargeException>();
    }

    [Theory]
    [InlineData("spoofed.mp3", "audio/mpeg")]
    [InlineData("spoofed.wav", "audio/wav")]
    [InlineData("spoofed.webm", "audio/webm")]
    public async Task ValidateAsync_RejectsSpoofedTextRenamedToAudio_WithValidationDomainException(
        string fileName,
        string contentType)
    {
        var textBytes = Encoding.UTF8.GetBytes("This is plain text pretending to be an audio file.");
        await using var stream = new MemoryStream(textBytes);
        var act = () => AudioFileValidator.ValidateAsync(stream, textBytes.Length, fileName, contentType, CancellationToken.None);

        await act.Should().ThrowAsync<ValidationDomainException>();
    }

    [Fact]
    public async Task ValidateAsync_RejectsExtensionMismatchAgainstMagicBytes()
    {
        var wavBytes = TestMediaFixtures.CreateValidWavBytes(32);
        await using var stream = new MemoryStream(wavBytes);
        var act = () => AudioFileValidator.ValidateAsync(stream, wavBytes.Length, "actually-wav.mp3", "audio/mpeg", CancellationToken.None);

        await act.Should().ThrowAsync<ValidationDomainException>();
    }
}
