using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace EnglishAi.Infrastructure.Persistence.Configurations;

public sealed class VocabularyDeckConfiguration : IEntityTypeConfiguration<VocabularyDeck>
{
    public void Configure(EntityTypeBuilder<VocabularyDeck> builder)
    {
        builder.ToTable("vocabulary_decks");
        builder.HasKey(x => x.Id).HasName("pk_vocabulary_decks");

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Title).HasMaxLength(160).IsRequired();
        builder.Property(x => x.Description).HasMaxLength(500).HasDefaultValue(string.Empty).IsRequired();
        builder.Property(x => x.CefrLevel)
            .HasConversion<string>()
            .HasMaxLength(8)
            .HasDefaultValue(CefrLevel.B1)
            .IsRequired();
        builder.Property(x => x.IsCustom).HasDefaultValue(false).IsRequired();
        builder.Property(x => x.CreatedAtUtc).HasColumnType("timestamptz").HasDefaultValueSql("NOW()").IsRequired();
        builder.Property(x => x.UpdatedAtUtc).HasColumnType("timestamptz").HasDefaultValueSql("NOW()").IsRequired();

        builder.HasOne(x => x.User)
            .WithMany()
            .HasForeignKey(x => x.UserId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne(x => x.CurriculumTopic)
            .WithMany()
            .HasForeignKey(x => x.CurriculumTopicId)
            .OnDelete(DeleteBehavior.SetNull);

        builder.HasIndex(x => x.UserId).HasDatabaseName("ix_vocabulary_decks_user_id");
        builder.HasIndex(x => new { x.UserId, x.CurriculumTopicId })
            .IsUnique()
            .HasFilter("curriculum_topic_id IS NOT NULL")
            .HasDatabaseName("ux_vocabulary_decks_user_topic");
    }
}
