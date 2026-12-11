using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace EnglishAi.Infrastructure.Persistence.Configurations;

public sealed class SpeakingDialogueConfiguration : IEntityTypeConfiguration<SpeakingDialogue>
{
    public void Configure(EntityTypeBuilder<SpeakingDialogue> builder)
    {
        builder.ToTable("speaking_dialogues", t =>
        {
            t.HasCheckConstraint(
                "chk_speaking_dialogues_cefr",
                "cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1')");
            t.HasCheckConstraint(
                "chk_speaking_dialogues_max_turns",
                "max_turns BETWEEN 3 AND 6");
            t.HasCheckConstraint(
                "chk_speaking_dialogues_status",
                "status IN ('InProgress', 'Completed')");
        });

        builder.HasKey(x => x.Id).HasName("pk_speaking_dialogues");

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.CefrLevel).HasConversion<string>().HasMaxLength(4).IsRequired();
        builder.Property(x => x.MaxTurns).HasColumnType("smallint").IsRequired();
        builder.Property(x => x.CurrentTurn).HasColumnType("smallint").HasDefaultValue((short)1).IsRequired();
        builder.Property(x => x.Status)
            .HasConversion<string>()
            .HasMaxLength(16)
            .HasDefaultValue(DialogueStatus.InProgress)
            .IsRequired();
        builder.Property(x => x.FinalFeedbackJson).HasColumnType("jsonb");
        builder.Property(x => x.CreatedAtUtc).HasColumnType("timestamptz").HasDefaultValueSql("NOW()").IsRequired();
        builder.Property(x => x.CompletedAtUtc).HasColumnType("timestamptz");

        builder.HasOne(x => x.User)
            .WithMany(u => u.SpeakingDialogues)
            .HasForeignKey(x => x.UserId)
            .OnDelete(DeleteBehavior.Cascade)
            .HasConstraintName("fk_speaking_dialogues_users");

        builder.HasOne(x => x.Exam)
            .WithMany(e => e.SpeakingDialogues)
            .HasForeignKey(x => x.ExamId)
            .OnDelete(DeleteBehavior.Cascade)
            .HasConstraintName("fk_speaking_dialogues_exams");

        builder.HasOne(x => x.Topic)
            .WithMany(t => t.SpeakingDialogues)
            .HasForeignKey(x => x.TopicId)
            .OnDelete(DeleteBehavior.SetNull)
            .HasConstraintName("fk_speaking_dialogues_curriculum_topics");

        builder.HasIndex(x => new { x.UserId, x.CreatedAtUtc })
            .HasDatabaseName("ix_speaking_dialogues_user");
    }
}
