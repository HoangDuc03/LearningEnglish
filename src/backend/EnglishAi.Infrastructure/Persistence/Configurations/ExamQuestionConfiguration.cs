using EnglishAi.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace EnglishAi.Infrastructure.Persistence.Configurations;

public sealed class ExamQuestionConfiguration : IEntityTypeConfiguration<ExamQuestion>
{
    public void Configure(EntityTypeBuilder<ExamQuestion> builder)
    {
        builder.ToTable("exam_questions", t =>
        {
            t.HasCheckConstraint(
                "chk_exam_questions_skill",
                "skill IN ('Listening', 'Speaking', 'Reading', 'Writing')");
            t.HasCheckConstraint(
                "chk_exam_questions_order",
                "order_index >= 0");
        });

        builder.HasKey(x => x.Id).HasName("pk_exam_questions");

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Skill).HasConversion<string>().HasMaxLength(16).IsRequired();
        builder.Property(x => x.OrderIndex).IsRequired();
        builder.Property(x => x.SnapshotJson).HasColumnType("jsonb").IsRequired();

        builder.HasOne(x => x.Exam)
            .WithMany(e => e.Questions)
            .HasForeignKey(x => x.ExamId)
            .OnDelete(DeleteBehavior.Cascade)
            .HasConstraintName("fk_exam_questions_exams");

        builder.HasOne(x => x.QuestionBankItem)
            .WithMany()
            .HasForeignKey(x => x.QuestionBankId)
            .OnDelete(DeleteBehavior.SetNull)
            .HasConstraintName("fk_exam_questions_question_bank");

        builder.HasIndex(x => new { x.ExamId, x.OrderIndex })
            .IsUnique()
            .HasDatabaseName("ix_exam_questions_exam_order");
    }
}
