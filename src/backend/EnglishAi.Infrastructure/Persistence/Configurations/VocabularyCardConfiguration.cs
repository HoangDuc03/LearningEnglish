using EnglishAi.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace EnglishAi.Infrastructure.Persistence.Configurations;

public sealed class VocabularyCardConfiguration : IEntityTypeConfiguration<VocabularyCard>
{
    public void Configure(EntityTypeBuilder<VocabularyCard> builder)
    {
        builder.ToTable("vocabulary_cards");
        builder.HasKey(x => x.Id).HasName("pk_vocabulary_cards");

        builder.Property(x => x.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(x => x.Word).HasMaxLength(120).IsRequired();
        builder.Property(x => x.PartOfSpeech).HasMaxLength(40).HasDefaultValue(string.Empty).IsRequired();
        builder.Property(x => x.Ipa).HasMaxLength(120).HasDefaultValue(string.Empty).IsRequired();
        builder.Property(x => x.EnglishMeaning).HasMaxLength(500).HasDefaultValue(string.Empty).IsRequired();
        builder.Property(x => x.VietnameseMeaning).HasMaxLength(500).HasDefaultValue(string.Empty).IsRequired();
        builder.Property(x => x.ExampleSentence).HasMaxLength(600).HasDefaultValue(string.Empty).IsRequired();
        builder.Property(x => x.IsMastered).HasDefaultValue(false).IsRequired();
        builder.Property(x => x.ReviewCount).HasDefaultValue(0).IsRequired();
        builder.Property(x => x.CorrectCount).HasDefaultValue(0).IsRequired();
        builder.Property(x => x.LastReviewedAtUtc).HasColumnType("timestamptz");
        builder.Property(x => x.CreatedAtUtc).HasColumnType("timestamptz").HasDefaultValueSql("NOW()").IsRequired();

        builder.HasOne(x => x.Deck)
            .WithMany(d => d.Cards)
            .HasForeignKey(x => x.DeckId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasIndex(x => x.DeckId).HasDatabaseName("ix_vocabulary_cards_deck_id");
    }
}
