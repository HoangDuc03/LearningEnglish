using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace EnglishAi.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddPerCapabilityApiKeys : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "chat_api_key_encrypted",
                table: "ai_provider_configs",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "stt_api_key_encrypted",
                table: "ai_provider_configs",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "tts_api_key_encrypted",
                table: "ai_provider_configs",
                type: "text",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "chat_api_key_encrypted",
                table: "ai_provider_configs");

            migrationBuilder.DropColumn(
                name: "stt_api_key_encrypted",
                table: "ai_provider_configs");

            migrationBuilder.DropColumn(
                name: "tts_api_key_encrypted",
                table: "ai_provider_configs");
        }
    }
}
