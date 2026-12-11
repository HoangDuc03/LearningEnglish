using System.Text.Json;
using System.Text.Json.Serialization;
using EnglishAi.Domain.Enums;

namespace EnglishAi.Api.Serialization;

public sealed class ProviderModeJsonConverter : JsonConverter<ProviderMode>
{
    public override ProviderMode Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
    {
        if (reader.TokenType != JsonTokenType.String)
        {
            throw new JsonException("ProviderMode must be a JSON string.");
        }

        var raw = reader.GetString()?.Trim();
        if (string.IsNullOrEmpty(raw))
        {
            throw new JsonException("ProviderMode cannot be empty.");
        }

        if (string.Equals(raw, "Custom", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(raw, "CustomEndpoint", StringComparison.OrdinalIgnoreCase))
        {
            return ProviderMode.CustomEndpoint;
        }

        if (Enum.TryParse<ProviderMode>(raw, ignoreCase: true, out var parsed) &&
            Enum.IsDefined(parsed))
        {
            return parsed;
        }

        throw new JsonException($"Unsupported providerMode '{raw}'. Valid values: OpenAiCompatible, CustomEndpoint, Mock.");
    }

    public override void Write(Utf8JsonWriter writer, ProviderMode value, JsonSerializerOptions options)
    {
        writer.WriteStringValue(value.ToString());
    }
}
