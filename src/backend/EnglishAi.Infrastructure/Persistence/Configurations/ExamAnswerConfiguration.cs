using EnglishAi.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace EnglishAi.Infrastructure.Persistence.Configurations;

public sealed class ExamAnswerConfiguration : IEntityTypeConfiguration<ExamAnswer>
{
    public void Configure(EntityTypeBuilder<ExamAnswer> builder)
    {
        builder.ToTable("exam_answers");

        builder.HasKey(x => x.Id).HasName("pk_exam_answers");

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.UserAnswerText).HasColumnType("text");
        builder.Property(x => x.Transcript).HasColumnType("text");
        builder.Property(x => x.Score).HasColumnType("numeric(6,2)");
        builder.Property(x => x.MaxScore).HasColumnType("numeric(6,2)").HasDefaultValue(1m).IsRequired();
        builder.Property(x => x.AiFeedbackJson).HasColumnType("jsonb");
        builder.Property(x => x.AnsweredAtUtc).HasColumnType("timestamptz").HasDefaultValueSql("NOW()").IsRequired();

        builder.HasOne(x => x.Exam)
            .WithMany(e => e.Answers)
            .HasForeignKey(x => x.ExamId)
            .OnDelete(DeleteBehavior.Cascade)
            .HasConstraintName("fk_exam_answers_exams");

        builder.HasOne(x => x.ExamQuestion)
            .WithOne(q => q.Answer)
            .HasForeignKey<ExamAnswer>(x => x.ExamQuestionId)
            .OnDelete(DeleteBehavior.Cascade)
            .HasConstraintName("fk_exam_answers_exam_questions");

        builder.HasOne(x => x.AudioAsset)
            .WithMany()
            .HasForeignKey(x => x.AudioAssetId)
            .OnDelete(DeleteBehavior.SetNull)
            .HasConstraintName("fk_exam_answers_media_assets");

        builder.HasIndex(x => new { x.ExamId, x.ExamQuestionId })
            .IsUnique()
            .HasDatabaseName("ix_exam_answers_exam_question");
    }
}
