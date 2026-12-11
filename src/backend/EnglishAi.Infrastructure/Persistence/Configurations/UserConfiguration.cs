using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace EnglishAi.Infrastructure.Persistence.Configurations;

public sealed class UserConfiguration : IEntityTypeConfiguration<User>
{
    public void Configure(EntityTypeBuilder<User> builder)
    {
        builder.ToTable("users", t =>
        {
            t.HasCheckConstraint(
                "chk_users_target_cefr",
                "target_cefr IN ('A1', 'A2', 'B1', 'B2', 'C1')");
            t.HasCheckConstraint(
                "chk_users_registered_creds",
                "is_guest = TRUE OR (email IS NOT NULL AND password_hash IS NOT NULL)");
        });

        builder.HasKey(u => u.Id).HasName("pk_users");

        builder.Property(u => u.Id)
            .HasDefaultValueSql("gen_random_uuid()");

        builder.Property(u => u.Email)
            .HasMaxLength(255);

        builder.Property(u => u.PasswordHash)
            .HasMaxLength(512);

        builder.Property(u => u.DisplayName)
            .HasMaxLength(100)
            .IsRequired();

        builder.Property(u => u.IsGuest)
            .HasDefaultValue(false)
            .IsRequired();

        builder.Property(u => u.TargetCefr)
            .HasConversion<string>()
            .HasMaxLength(4)
            .HasDefaultValue(CefrLevel.A2)
            .HasSentinel((CefrLevel)0)
            .IsRequired();

        builder.Property(u => u.CreatedAtUtc)
            .HasColumnType("timestamptz")
            .HasDefaultValueSql("NOW()")
            .IsRequired();

        builder.Property(u => u.UpdatedAtUtc)
            .HasColumnType("timestamptz")
            .HasDefaultValueSql("NOW()")
            .IsRequired();

        builder.HasIndex(u => u.Email)
            .IsUnique()
            .HasFilter("email IS NOT NULL")
            .HasDatabaseName("ix_users_email");
    }
}
