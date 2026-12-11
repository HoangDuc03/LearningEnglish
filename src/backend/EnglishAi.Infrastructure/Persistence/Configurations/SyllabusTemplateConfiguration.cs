using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace EnglishAi.Infrastructure.Persistence.Configurations;

public sealed class SyllabusTemplateConfiguration : IEntityTypeConfiguration<SyllabusTemplate>
{
    public void Configure(EntityTypeBuilder<SyllabusTemplate> builder)
    {
        builder.ToTable("syllabus_templates", t =>
        {
            t.HasCheckConstraint(
                "chk_syllabus_templates_format",
                "source_format IN ('Json', 'Markdown', 'Csv')");
            t.HasCheckConstraint(
                "chk_syllabus_templates_cefr_min",
                "cefr_min IN ('A1', 'A2', 'B1', 'B2', 'C1')");
            t.HasCheckConstraint(
                "chk_syllabus_templates_cefr_max",
                "cefr_max IN ('A1', 'A2', 'B1', 'B2', 'C1')");
            t.HasCheckConstraint(
                "chk_syllabus_templates_duration",
                "suggested_duration_sec BETWEEN 300 AND 14400");
        });

        builder.HasKey(x => x.Id).HasName("pk_syllabus_templates");

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Title).HasMaxLength(200).IsRequired();
        builder.Property(x => x.Description).HasColumnType("text");
        builder.Property(x => x.SourceFormat)
            .HasConversion<string>()
            .HasMaxLength(16)
            .HasDefaultValue(SyllabusFormat.Json)
            .IsRequired();
        builder.Property(x => x.CefrMin).HasConversion<string>().HasMaxLength(4).IsRequired();
        builder.Property(x => x.CefrMax).HasConversion<string>().HasMaxLength(4).IsRequired();
        builder.Property(x => x.IsSampleTemplate).HasDefaultValue(false).IsRequired();
        builder.Property(x => x.BlueprintJson).HasColumnType("jsonb").IsRequired();
        builder.Property(x => x.SuggestedDurationSec).IsRequired();
        builder.Property(x => x.CreatedAtUtc).HasColumnType("timestamptz").HasDefaultValueSql("NOW()").IsRequired();

        builder.HasOne(x => x.OwnerUser)
            .WithMany(u => u.SyllabusTemplates)
            .HasForeignKey(x => x.OwnerUserId)
            .OnDelete(DeleteBehavior.Cascade)
            .HasConstraintName("fk_syllabus_templates_users");

        builder.HasIndex(x => new { x.IsSampleTemplate, x.OwnerUserId })
            .HasDatabaseName("ix_syllabus_templates_sample_owner");
    }
}
