using EnglishAi.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace EnglishAi.Infrastructure.Persistence.Configurations;

public sealed class MediaAssetConfiguration : IEntityTypeConfiguration<MediaAsset>
{
    public void Configure(EntityTypeBuilder<MediaAsset> builder)
    {
        builder.ToTable("media_assets", t =>
        {
            t.HasCheckConstraint(
                "chk_media_assets_kind",
                "kind IN ('TtsListening', 'SpeakingUpload', 'SpeakingTurn', 'DialogueExaminerTts')");
            t.HasCheckConstraint(
                "chk_media_assets_size",
                "size_bytes > 0 AND size_bytes <= 26214400");
            t.HasCheckConstraint(
                "chk_media_assets_duration",
                "duration_sec IS NULL OR duration_sec >= 0");
        });

        builder.HasKey(x => x.Id).HasName("pk_media_assets");

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Kind).HasConversion<string>().HasMaxLength(32).IsRequired();
        builder.Property(x => x.StoragePath).HasMaxLength(500).IsRequired();
        builder.Property(x => x.OriginalName).HasMaxLength(255);
        builder.Property(x => x.MimeType).HasMaxLength(100).IsRequired();
        builder.Property(x => x.SizeBytes).IsRequired();
        builder.Property(x => x.CreatedAtUtc).HasColumnType("timestamptz").HasDefaultValueSql("NOW()").IsRequired();

        builder.HasOne(x => x.OwnerUser)
            .WithMany(u => u.MediaAssets)
            .HasForeignKey(x => x.OwnerUserId)
            .OnDelete(DeleteBehavior.Cascade)
            .HasConstraintName("fk_media_assets_users");

        builder.HasIndex(x => new { x.OwnerUserId, x.CreatedAtUtc })
            .HasDatabaseName("ix_media_assets_owner");
    }
}
