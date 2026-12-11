using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace EnglishAi.Infrastructure.Persistence.Configurations;

public sealed class AiProviderConfigConfiguration : IEntityTypeConfiguration<AiProviderConfig>
{
    public void Configure(EntityTypeBuilder<AiProviderConfig> builder)
    {
        builder.ToTable("ai_provider_configs", t =>
        {
            t.HasCheckConstraint(
                "chk_ai_provider_configs_mode",
                "provider_mode IN ('OpenAiCompatible', 'Anthropic', 'CustomEndpoint', 'Mock')");
            t.HasCheckConstraint(
                "chk_ai_provider_configs_tts_engine",
                "tts_engine IN ('EdgeTts', 'Provider')");
            t.HasCheckConstraint(
                "chk_ai_provider_configs_timeout",
                "timeout_seconds BETWEEN 5 AND 300");
        });

        builder.HasKey(x => x.Id).HasName("pk_ai_provider_configs");

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Name).HasMaxLength(100).HasDefaultValue("Default AI Provider").IsRequired();
        builder.Property(x => x.ProviderMode)
            .HasConversion<string>()
            .HasMaxLength(32)
            .HasDefaultValue(ProviderMode.OpenAiCompatible)
            .IsRequired();
        builder.Property(x => x.BaseUrl).HasMaxLength(500).IsRequired();
        builder.Property(x => x.ChatBaseUrl).HasMaxLength(500);
        builder.Property(x => x.SttBaseUrl).HasMaxLength(500);
        builder.Property(x => x.TtsBaseUrl).HasMaxLength(500);
        builder.Property(x => x.ApiKeyEncrypted).HasColumnType("text");
        builder.Property(x => x.ChatApiKeyEncrypted).HasColumnType("text");
        builder.Property(x => x.SttApiKeyEncrypted).HasColumnType("text");
        builder.Property(x => x.TtsApiKeyEncrypted).HasColumnType("text");
        builder.Property(x => x.AzureSpeechRegion).HasMaxLength(64);
        builder.Property(x => x.AzureSpeechKeyEncrypted).HasColumnType("text");
        builder.Property(x => x.ChatModel).HasMaxLength(120).HasDefaultValue("gpt-4o-mini").IsRequired();
        builder.Property(x => x.SttModel).HasMaxLength(120).HasDefaultValue("whisper-1").IsRequired();
        builder.Property(x => x.TtsModel).HasMaxLength(120).HasDefaultValue("tts-1").IsRequired();
        builder.Property(x => x.ChatPath).HasMaxLength(200).HasDefaultValue("/v1/chat/completions").IsRequired();
        builder.Property(x => x.SttPath).HasMaxLength(200).HasDefaultValue("/v1/audio/transcriptions").IsRequired();
        builder.Property(x => x.TtsPath).HasMaxLength(200).HasDefaultValue("/v1/audio/speech").IsRequired();
        builder.Property(x => x.TtsEngine)
            .HasConversion<string>()
            .HasMaxLength(32)
            .HasDefaultValue(TtsEngine.EdgeTts)
            .IsRequired();
        builder.Property(x => x.TtsVoice).HasMaxLength(64).HasDefaultValue("en-US-AriaNeural").IsRequired();
        builder.Property(x => x.TimeoutSeconds).HasDefaultValue(60).IsRequired();
        builder.Property(x => x.IsActive).HasDefaultValue(true).IsRequired();
        builder.Property(x => x.CreatedAtUtc).HasColumnType("timestamptz").HasDefaultValueSql("NOW()").IsRequired();
        builder.Property(x => x.UpdatedAtUtc).HasColumnType("timestamptz").HasDefaultValueSql("NOW()").IsRequired();

        builder.HasOne(x => x.User)
            .WithMany(u => u.AiProviderConfigs)
            .HasForeignKey(x => x.UserId)
            .OnDelete(DeleteBehavior.Cascade)
            .HasConstraintName("fk_ai_provider_configs_users");

        builder.HasIndex(x => new { x.UserId, x.IsActive })
            .HasDatabaseName("ix_ai_provider_configs_user_active");
    }
}
