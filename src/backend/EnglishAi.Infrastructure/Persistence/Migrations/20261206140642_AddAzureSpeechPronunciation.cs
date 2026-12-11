using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace EnglishAi.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddAzureSpeechPronunciation : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "pronunciation_json",
                table: "speaking_turns",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "azure_speech_key_encrypted",
                table: "ai_provider_configs",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "azure_speech_region",
                table: "ai_provider_configs",
                type: "character varying(64)",
                maxLength: 64,
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "pronunciation_json",
                table: "speaking_turns");

            migrationBuilder.DropColumn(
                name: "azure_speech_key_encrypted",
                table: "ai_provider_configs");

            migrationBuilder.DropColumn(
                name: "azure_speech_region",
                table: "ai_provider_configs");
        }
    }
}
