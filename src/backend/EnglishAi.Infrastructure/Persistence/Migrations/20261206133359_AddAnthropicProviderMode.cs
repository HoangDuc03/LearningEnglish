using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace EnglishAi.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddAnthropicProviderMode : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "chk_ai_provider_configs_mode",
                table: "ai_provider_configs");

            migrationBuilder.AddCheckConstraint(
                name: "chk_ai_provider_configs_mode",
                table: "ai_provider_configs",
                sql: "provider_mode IN ('OpenAiCompatible', 'Anthropic', 'CustomEndpoint', 'Mock')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "chk_ai_provider_configs_mode",
                table: "ai_provider_configs");

            migrationBuilder.AddCheckConstraint(
                name: "chk_ai_provider_configs_mode",
                table: "ai_provider_configs",
                sql: "provider_mode IN ('OpenAiCompatible', 'CustomEndpoint', 'Mock')");
        }
    }
}
