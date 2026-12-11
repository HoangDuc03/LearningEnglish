using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace EnglishAi.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddEdgeTtsDefaults : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "tts_engine",
                table: "ai_provider_configs",
                type: "character varying(32)",
                maxLength: 32,
                nullable: false,
                defaultValue: "EdgeTts");

            migrationBuilder.AddColumn<string>(
                name: "tts_voice",
                table: "ai_provider_configs",
                type: "character varying(64)",
                maxLength: 64,
                nullable: false,
                defaultValue: "en-US-AriaNeural");

            migrationBuilder.AddCheckConstraint(
                name: "chk_ai_provider_configs_tts_engine",
                table: "ai_provider_configs",
                sql: "tts_engine IN ('EdgeTts', 'Provider')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "chk_ai_provider_configs_tts_engine",
                table: "ai_provider_configs");

            migrationBuilder.DropColumn(
                name: "tts_engine",
                table: "ai_provider_configs");

            migrationBuilder.DropColumn(
                name: "tts_voice",
                table: "ai_provider_configs");
        }
    }
}
