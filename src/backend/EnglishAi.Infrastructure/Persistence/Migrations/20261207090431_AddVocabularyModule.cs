using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace EnglishAi.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddVocabularyModule : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "vocabulary_decks",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    curriculum_topic_id = table.Column<Guid>(type: "uuid", nullable: true),
                    title = table.Column<string>(type: "character varying(160)", maxLength: 160, nullable: false),
                    description = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false, defaultValue: ""),
                    cefr_level = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: false, defaultValue: "B1"),
                    startup_level = table.Column<short>(type: "smallint", nullable: true),
                    unit_number = table.Column<short>(type: "smallint", nullable: true),
                    is_custom = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    created_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "NOW()"),
                    updated_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "NOW()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_vocabulary_decks", x => x.id);
                    table.ForeignKey(
                        name: "fk_vocabulary_decks_curriculum_topics_curriculum_topic_id",
                        column: x => x.curriculum_topic_id,
                        principalTable: "curriculum_topics",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "fk_vocabulary_decks_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "vocabulary_cards",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    deck_id = table.Column<Guid>(type: "uuid", nullable: false),
                    word = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    part_of_speech = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false, defaultValue: ""),
                    ipa = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false, defaultValue: ""),
                    english_meaning = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false, defaultValue: ""),
                    vietnamese_meaning = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false, defaultValue: ""),
                    example_sentence = table.Column<string>(type: "character varying(600)", maxLength: 600, nullable: false, defaultValue: ""),
                    is_mastered = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    review_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    correct_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    last_reviewed_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    created_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "NOW()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_vocabulary_cards", x => x.id);
                    table.ForeignKey(
                        name: "fk_vocabulary_cards_vocabulary_decks_deck_id",
                        column: x => x.deck_id,
                        principalTable: "vocabulary_decks",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_vocabulary_cards_deck_id",
                table: "vocabulary_cards",
                column: "deck_id");

            migrationBuilder.CreateIndex(
                name: "ix_vocabulary_decks_curriculum_topic_id",
                table: "vocabulary_decks",
                column: "curriculum_topic_id");

            migrationBuilder.CreateIndex(
                name: "ix_vocabulary_decks_user_id",
                table: "vocabulary_decks",
                column: "user_id");

            migrationBuilder.CreateIndex(
                name: "ux_vocabulary_decks_user_topic",
                table: "vocabulary_decks",
                columns: new[] { "user_id", "curriculum_topic_id" },
                unique: true,
                filter: "curriculum_topic_id IS NOT NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "vocabulary_cards");

            migrationBuilder.DropTable(
                name: "vocabulary_decks");
        }
    }
}
