using System.Buffers.Binary;
using System.Text;

namespace EnglishAi.IntegrationTests.Fixtures;

internal static class TestMediaFixtures
{
    public static byte[] CreateValidWavBytes(int durationSamples = 8000)
    {
        const short channels = 1;
        const short bitsPerSample = 16;
        const int sampleRate = 16000;
        var dataSize = durationSamples * channels * (bitsPerSample / 8);
        var buffer = new byte[44 + dataSize];
        var span = buffer.AsSpan();

        Encoding.ASCII.GetBytes("RIFF", span[0..4]);
        BinaryPrimitives.WriteInt32LittleEndian(span[4..8], 36 + dataSize);
        Encoding.ASCII.GetBytes("WAVE", span[8..12]);
        Encoding.ASCII.GetBytes("fmt ", span[12..16]);
        BinaryPrimitives.WriteInt32LittleEndian(span[16..20], 16);
        BinaryPrimitives.WriteInt16LittleEndian(span[20..22], 1);
        BinaryPrimitives.WriteInt16LittleEndian(span[22..24], channels);
        BinaryPrimitives.WriteInt32LittleEndian(span[24..28], sampleRate);
        BinaryPrimitives.WriteInt32LittleEndian(span[28..32], sampleRate * channels * (bitsPerSample / 8));
        BinaryPrimitives.WriteInt16LittleEndian(span[32..34], (short)(channels * (bitsPerSample / 8)));
        BinaryPrimitives.WriteInt16LittleEndian(span[34..36], bitsPerSample);
        Encoding.ASCII.GetBytes("data", span[36..40]);
        BinaryPrimitives.WriteInt32LittleEndian(span[40..44], dataSize);

        for (var i = 0; i < durationSamples; i++)
        {
            var sample = (short)(8000 * Math.Sin(2 * Math.PI * 440 * i / sampleRate));
            BinaryPrimitives.WriteInt16LittleEndian(span.Slice(44 + i * 2, 2), sample);
        }

        return buffer;
    }

    public static byte[] CreateValidMp3Id3Bytes() =>
        [0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0xFF, 0xFB, 0x90, 0x64, 0x00, 0x00];

    public static byte[] CreateValidMp3SyncBytes() =>
        [0xFF, 0xFB, 0x90, 0x64, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00];

    public static byte[] CreateValidWebmBytes() =>
        [0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86, 0x81, 0x01, 0x42, 0xF7, 0x81, 0x01];

    public static byte[] CreateValidOggBytes() =>
        [0x4F, 0x67, 0x67, 0x53, 0x00, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00];

    public static byte[] CreateValidM4aBytes() =>
        [0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4D, 0x34, 0x41, 0x20, 0x00, 0x00, 0x00, 0x00];
}
