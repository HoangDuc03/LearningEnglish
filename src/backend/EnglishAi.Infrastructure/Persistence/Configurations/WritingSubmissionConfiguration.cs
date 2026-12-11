using EnglishAi.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace EnglishAi.Infrastructure.Persistence.Configurations;

public sealed class WritingSubmissionConfiguration : IEntityTypeConfiguration<WritingSubmission>
{
    public void Configure(EntityTypeBuilder<WritingSubmission> builder)
    {
        builder.ToTable("writing_submissions", t =>
        {
            t.HasCheckConstraint(
                "chk_writing_submissions_cefr",
                "cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1')");
        });

        builder.HasKey(x => x.Id).HasName("pk_writing_submissions");

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.CefrLevel).HasConversion<string>().HasMaxLength(4).IsRequired();
        builder.Property(x => x.TaskType).HasMaxLength(32).HasDefaultValue("Email").IsRequired();
        builder.Property(x => x.PromptText).HasColumnType("text").IsRequired();
        builder.Property(x => x.MinWords).HasDefaultValue(25).IsRequired();
        builder.Property(x => x.MaxWords).HasDefaultValue(250).IsRequired();
        builder.Property(x => x.EssayText).HasColumnType("text");
        builder.Property(x => x.WordCount).HasDefaultValue(0).IsRequired();
        builder.Property(x => x.Score).HasColumnType("numeric(6,2)");
        builder.Property(x => x.MaxScore).HasColumnType("numeric(6,2)").HasDefaultValue(20m).IsRequired();
        builder.Property(x => x.RubricFeedbackJson).HasColumnType("jsonb");
        builder.Property(x => x.CreatedAtUtc).HasColumnType("timestamptz").HasDefaultValueSql("NOW()").IsRequired();
        builder.Property(x => x.SubmittedAtUtc).HasColumnType("timestamptz");

        builder.HasOne(x => x.User)
            .WithMany(u => u.WritingSubmissions)
            .HasForeignKey(x => x.UserId)
            .OnDelete(DeleteBehavior.Cascade)
            .HasConstraintName("fk_writing_submissions_users");

        builder.HasOne(x => x.Exam)
            .WithMany(e => e.WritingSubmissions)
            .HasForeignKey(x => x.ExamId)
            .OnDelete(DeleteBehavior.Cascade)
            .HasConstraintName("fk_writing_submissions_exams");

        builder.HasOne(x => x.Topic)
            .WithMany(t => t.WritingSubmissions)
            .HasForeignKey(x => x.TopicId)
            .OnDelete(DeleteBehavior.SetNull)
            .HasConstraintName("fk_writing_submissions_curriculum_topics");

        builder.HasIndex(x => new { x.UserId, x.CreatedAtUtc })
            .HasDatabaseName("ix_writing_submissions_user");
    }
}
