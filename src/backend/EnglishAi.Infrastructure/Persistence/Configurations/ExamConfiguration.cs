using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace EnglishAi.Infrastructure.Persistence.Configurations;

public sealed class ExamConfiguration : IEntityTypeConfiguration<Exam>
{
    public void Configure(EntityTypeBuilder<Exam> builder)
    {
        builder.ToTable("exams", t =>
        {
            t.HasCheckConstraint(
                "chk_exams_mode",
                "mode IN ('Practice', 'FourSkillExam', 'SyllabusExam')");
            t.HasCheckConstraint(
                "chk_exams_cefr",
                "cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1')");
            t.HasCheckConstraint(
                "chk_exams_suggested_dur",
                "suggested_duration_sec >= 0");
            t.HasCheckConstraint(
                "chk_exams_configured_dur",
                "configured_duration_sec >= 0");
            t.HasCheckConstraint(
                "chk_exams_status",
                "status IN ('Draft', 'InProgress', 'Submitted', 'TimedOut')");
        });

        builder.HasKey(x => x.Id).HasName("pk_exams");

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Title).HasMaxLength(250).IsRequired();
        builder.Property(x => x.Mode).HasConversion<string>().HasMaxLength(24).IsRequired();
        builder.Property(x => x.CefrLevel).HasConversion<string>().HasMaxLength(4).IsRequired();
        builder.Property(x => x.TopicIdsJson).HasColumnType("jsonb").HasDefaultValueSql("'[]'::jsonb").IsRequired();
        builder.Property(x => x.SkillsJson).HasColumnType("jsonb").HasDefaultValueSql("'[]'::jsonb").IsRequired();
        builder.Property(x => x.SuggestedDurationSec).IsRequired();
        builder.Property(x => x.ConfiguredDurationSec).IsRequired();
        builder.Property(x => x.Status)
            .HasConversion<string>()
            .HasMaxLength(16)
            .HasDefaultValue(ExamStatus.Draft)
            .IsRequired();
        builder.Property(x => x.StartedAtUtc).HasColumnType("timestamptz");
        builder.Property(x => x.ExpiresAtUtc).HasColumnType("timestamptz");
        builder.Property(x => x.SubmittedAtUtc).HasColumnType("timestamptz");
        builder.Property(x => x.TotalScore).HasColumnType("numeric(6,2)");
        builder.Property(x => x.MaxScore).HasColumnType("numeric(6,2)");
        builder.Property(x => x.OverallFeedbackJson).HasColumnType("jsonb");
        builder.Property(x => x.CreatedAtUtc).HasColumnType("timestamptz").HasDefaultValueSql("NOW()").IsRequired();

        builder.HasOne(x => x.User)
            .WithMany(u => u.Exams)
            .HasForeignKey(x => x.UserId)
            .OnDelete(DeleteBehavior.Cascade)
            .HasConstraintName("fk_exams_users");

        builder.HasOne(x => x.SyllabusTemplate)
            .WithMany(s => s.Exams)
            .HasForeignKey(x => x.SyllabusTemplateId)
            .OnDelete(DeleteBehavior.SetNull)
            .HasConstraintName("fk_exams_syllabus_templates");

        builder.HasIndex(x => new { x.UserId, x.CreatedAtUtc })
            .HasDatabaseName("ix_exams_user_created");

        builder.HasIndex(x => new { x.Status, x.ExpiresAtUtc })
            .HasFilter("status = 'InProgress'")
            .HasDatabaseName("ix_exams_active_expiry");
    }
}
