using EnglishAi.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace EnglishAi.Infrastructure.Persistence.Configurations;

public sealed class SpeakingTurnConfiguration : IEntityTypeConfiguration<SpeakingTurn>
{
    public void Configure(EntityTypeBuilder<SpeakingTurn> builder)
    {
        builder.ToTable("speaking_turns", t =>
        {
            t.HasCheckConstraint(
                "chk_speaking_turns_idx",
                "turn_index >= 1");
        });

        builder.HasKey(x => x.Id).HasName("pk_speaking_turns");

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.TurnIndex).HasColumnType("smallint").IsRequired();
        builder.Property(x => x.AiQuestionText).HasColumnType("text").IsRequired();
        builder.Property(x => x.UserTranscript).HasColumnType("text");
        builder.Property(x => x.TurnNotesJson).HasColumnType("jsonb");
        builder.Property(x => x.CreatedAtUtc).HasColumnType("timestamptz").HasDefaultValueSql("NOW()").IsRequired();

        builder.HasOne(x => x.Dialogue)
            .WithMany(d => d.Turns)
            .HasForeignKey(x => x.DialogueId)
            .OnDelete(DeleteBehavior.Cascade)
            .HasConstraintName("fk_speaking_turns_speaking_dialogues");

        builder.HasOne(x => x.AiAudioAsset)
            .WithMany()
            .HasForeignKey(x => x.AiAudioAssetId)
            .OnDelete(DeleteBehavior.SetNull)
            .HasConstraintName("fk_speaking_turns_ai_media_assets");

        builder.HasOne(x => x.UserAudioAsset)
            .WithMany()
            .HasForeignKey(x => x.UserAudioAssetId)
            .OnDelete(DeleteBehavior.SetNull)
            .HasConstraintName("fk_speaking_turns_user_media_assets");

        builder.HasIndex(x => new { x.DialogueId, x.TurnIndex })
            .IsUnique()
            .HasDatabaseName("ix_speaking_turns_dialogue_idx");
    }
}
