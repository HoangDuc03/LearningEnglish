using System.Net;
using System.Net.Sockets;
using EnglishAi.Application.Abstractions.Security;
using EnglishAi.Domain.Exceptions;
using Microsoft.Extensions.Options;

namespace EnglishAi.Infrastructure.Ai;

public sealed class SsrfUrlValidator : ISsrfUrlValidator
{
    private readonly AiOptions _options;

    public SsrfUrlValidator(IOptions<AiOptions> options)
    {
        _options = options.Value;
    }

    public async Task ValidateAsync(string url, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(url) ||
            !Uri.TryCreate(url.Trim(), UriKind.Absolute, out var uri) ||
            (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
        {
            throw CreateValidationFailure("AI provider baseUrl must be a valid http or https absolute URL.");
        }

        if (!string.IsNullOrEmpty(uri.UserInfo))
        {
            throw CreateValidationFailure("AI provider baseUrl must not contain embedded user credentials.");
        }

        var host = uri.DnsSafeHost.TrimEnd('.');
        if (string.IsNullOrWhiteSpace(host))
        {
            throw CreateValidationFailure("AI provider baseUrl must specify a valid host.");
        }

        var allowedHosts = _options.GetAllowedHostsSet();
        if (allowedHosts.Contains(host))
        {
            return;
        }

        if (_options.AllowPrivateUrls)
        {
            return;
        }

        if (string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase) ||
            host.EndsWith(".localhost", StringComparison.OrdinalIgnoreCase) ||
            host.EndsWith(".local", StringComparison.OrdinalIgnoreCase) ||
            host.EndsWith(".internal", StringComparison.OrdinalIgnoreCase))
        {
            throw CreateValidationFailure($"Host '{host}' is a private/internal hostname and is blocked by SSRF policy.");
        }

        if (IPAddress.TryParse(host, out var literalIp))
        {
            if (IsBlockedIp(literalIp))
            {
                throw CreateValidationFailure($"IP address '{literalIp}' is in a restricted network range and is blocked by SSRF policy.");
            }
            return;
        }

        IPAddress[] addresses;
        try
        {
            addresses = await Dns.GetHostAddressesAsync(host, ct);
        }
        catch (SocketException ex)
        {
            throw new UnprocessableEntityException(
                $"Unable to resolve AI provider host '{host}': {ex.Message}",
                new Dictionary<string, string[]> { ["baseUrl"] = [$"Unable to resolve host '{host}'."] });
        }

        if (addresses.Length == 0 || addresses.Any(IsBlockedIp))
        {
            throw CreateValidationFailure($"Host '{host}' resolves to a restricted private, loopback, or link-local IP address.");
        }
    }

    public static bool IsBlockedIp(IPAddress address)
    {
        if (address.IsIPv4MappedToIPv6)
        {
            address = address.MapToIPv4();
        }

        if (IPAddress.IsLoopback(address) ||
            address.Equals(IPAddress.Any) ||
            address.Equals(IPAddress.IPv6Any) ||
            address.Equals(IPAddress.Broadcast))
        {
            return true;
        }

        if (address.AddressFamily == AddressFamily.InterNetwork)
        {
            var b = address.GetAddressBytes();
            // 0.0.0.0/8 (This network)
            if (b[0] == 0) return true;
            // 10.0.0.0/8 (RFC 1918)
            if (b[0] == 10) return true;
            // 100.64.0.0/10 (CGNAT RFC 6598)
            if (b[0] == 100 && b[1] >= 64 && b[1] <= 127) return true;
            // 127.0.0.0/8 (Loopback)
            if (b[0] == 127) return true;
            // 169.254.0.0/16 (Link-local / Cloud IMDS)
            if (b[0] == 169 && b[1] == 254) return true;
            // 172.16.0.0/12 (RFC 1918)
            if (b[0] == 172 && b[1] >= 16 && b[1] <= 31) return true;
            // 192.0.0.0/24 (IETF Protocol Assignments)
            if (b[0] == 192 && b[1] == 0 && b[2] == 0) return true;
            // 192.168.0.0/16 (RFC 1918)
            if (b[0] == 192 && b[1] == 168) return true;
            // 224.0.0.0/4 (Multicast) & 240.0.0.0/4 (Reserved)
            if (b[0] >= 224) return true;

            return false;
        }

        if (address.AddressFamily == AddressFamily.InterNetworkV6)
        {
            if (address.IsIPv6LinkLocal || address.IsIPv6Multicast || address.IsIPv6SiteLocal)
            {
                return true;
            }

            var b = address.GetAddressBytes();
            // fc00::/7 (Unique Local Address)
            if ((b[0] & 0xfe) == 0xfc)
            {
                return true;
            }
        }

        return false;
    }

    private static UnprocessableEntityException CreateValidationFailure(string message) =>
        new(message, new Dictionary<string, string[]> { ["baseUrl"] = [message] });
}
