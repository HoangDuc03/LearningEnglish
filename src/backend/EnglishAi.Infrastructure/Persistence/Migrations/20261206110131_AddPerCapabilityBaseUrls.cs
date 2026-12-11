using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace EnglishAi.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddPerCapabilityBaseUrls : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "chat_base_url",
                table: "ai_provider_configs",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "stt_base_url",
                table: "ai_provider_configs",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "tts_base_url",
                table: "ai_provider_configs",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "chat_base_url",
                table: "ai_provider_configs");

            migrationBuilder.DropColumn(
                name: "stt_base_url",
                table: "ai_provider_configs");

            migrationBuilder.DropColumn(
                name: "tts_base_url",
                table: "ai_provider_configs");
        }
    }
}
