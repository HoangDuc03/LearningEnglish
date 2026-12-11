using EnglishAi.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace EnglishAi.Infrastructure.Persistence.Configurations;

public sealed class QuestionBankItemConfiguration : IEntityTypeConfiguration<QuestionBankItem>
{
    public void Configure(EntityTypeBuilder<QuestionBankItem> builder)
    {
        builder.ToTable("question_bank", t =>
        {
            t.HasCheckConstraint(
                "chk_question_bank_skill",
                "skill IN ('Listening', 'Speaking', 'Reading', 'Writing')");
            t.HasCheckConstraint(
                "chk_question_bank_cefr",
                "cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1')");
            t.HasCheckConstraint(
                "chk_question_bank_sub_mode",
                "sub_mode IS NULL OR sub_mode IN ('Comprehension', 'Vocabulary', 'SentenceStructure', 'Dialogue', 'Monologue', 'GuidedWriting', 'Essay')");
            t.HasCheckConstraint(
                "chk_question_bank_type",
                "question_type IN ('Mcq', 'Matching', 'OpenCloze', 'GapFill', 'WritingPrompt', 'SpeakingPrompt')");
        });

        builder.HasKey(x => x.Id).HasName("pk_question_bank");

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Skill).HasConversion<string>().HasMaxLength(16).IsRequired();
        builder.Property(x => x.CefrLevel).HasConversion<string>().HasMaxLength(4).IsRequired();
        builder.Property(x => x.SubMode).HasConversion<string>().HasMaxLength(32);
        builder.Property(x => x.QuestionType).HasConversion<string>().HasMaxLength(32).IsRequired();
        builder.Property(x => x.PromptText).HasColumnType("text").IsRequired();
        builder.Property(x => x.PassageText).HasColumnType("text");
        builder.Property(x => x.OptionsJson).HasColumnType("jsonb").HasDefaultValueSql("'[]'::jsonb").IsRequired();
        builder.Property(x => x.CorrectAnswer).HasColumnType("text");
        builder.Property(x => x.Explanation).HasColumnType("text");
        builder.Property(x => x.SourceTag).HasMaxLength(64).HasDefaultValue("Seed").IsRequired();
        builder.Property(x => x.CreatedAtUtc).HasColumnType("timestamptz").HasDefaultValueSql("NOW()").IsRequired();

        builder.HasOne(x => x.Topic)
            .WithMany(t => t.QuestionBankItems)
            .HasForeignKey(x => x.TopicId)
            .OnDelete(DeleteBehavior.SetNull)
            .HasConstraintName("fk_question_bank_curriculum_topics");

        builder.HasOne(x => x.AudioAsset)
            .WithMany()
            .HasForeignKey(x => x.AudioAssetId)
            .OnDelete(DeleteBehavior.SetNull)
            .HasConstraintName("fk_question_bank_media_assets");

        builder.HasIndex(x => new { x.CefrLevel, x.Skill, x.TopicId })
            .HasDatabaseName("ix_question_bank_filter");
    }
}
