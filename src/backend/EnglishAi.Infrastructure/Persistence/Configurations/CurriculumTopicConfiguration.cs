using EnglishAi.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace EnglishAi.Infrastructure.Persistence.Configurations;

public sealed class CurriculumTopicConfiguration : IEntityTypeConfiguration<CurriculumTopic>
{
    public void Configure(EntityTypeBuilder<CurriculumTopic> builder)
    {
        builder.ToTable("curriculum_topics", t =>
        {
            t.HasCheckConstraint(
                "chk_curriculum_topics_cefr",
                "cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1')");
            t.HasCheckConstraint(
                "chk_curriculum_topics_startup",
                "startup_level BETWEEN 1 AND 8");
            t.HasCheckConstraint(
                "chk_curriculum_topics_unit",
                "unit_number BETWEEN 0 AND 12");
        });

        builder.HasKey(x => x.Id).HasName("pk_curriculum_topics");

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.CefrLevel).HasConversion<string>().HasMaxLength(4).IsRequired();
        builder.Property(x => x.StartupLevel).HasColumnType("smallint").IsRequired();
        builder.Property(x => x.UnitNumber).HasColumnType("smallint").IsRequired();
        builder.Property(x => x.Slug).HasMaxLength(120).IsRequired();
        builder.Property(x => x.Title).HasMaxLength(200).IsRequired();
        builder.Property(x => x.Description).HasColumnType("text").IsRequired();
        builder.Property(x => x.GrammarFocusJson)
            .HasColumnName("grammar_focus")
            .HasColumnType("jsonb")
            .HasDefaultValueSql("'[]'::jsonb")
            .IsRequired();
        builder.Property(x => x.VocabularyFocusJson)
            .HasColumnName("vocabulary_focus")
            .HasColumnType("jsonb")
            .HasDefaultValueSql("'[]'::jsonb")
            .IsRequired();
        builder.Property(x => x.GseRange).HasMaxLength(20).IsRequired();
        builder.Property(x => x.IsSystemSeed).HasDefaultValue(true).IsRequired();
        builder.Property(x => x.CreatedAtUtc).HasColumnType("timestamptz").HasDefaultValueSql("NOW()").IsRequired();

        builder.HasIndex(x => x.Slug).IsUnique().HasDatabaseName("ix_curriculum_topics_slug");
        builder.HasIndex(x => new { x.CefrLevel, x.StartupLevel, x.UnitNumber })
            .HasDatabaseName("ix_curriculum_topics_cefr_startup");
    }
}
