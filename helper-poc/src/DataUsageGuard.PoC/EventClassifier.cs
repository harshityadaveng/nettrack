using System.Net;

namespace DataUsageGuard.PoC;

public enum TrafficKind
{
    Ignore = 0,
    TcpSend = 1,
    TcpRecv = 2,
    UdpSend = 3,
    UdpRecv = 4,
}

public static class EventClassifier
{
    // Microsoft-Windows-Kernel-Network provider GUID
    public static readonly Guid KernelNetworkProviderGuid = new("7dd42a49-5329-4832-8dfd-43d979153a88");

    // Provider keywords: IPv4 (0x10) | IPv6 (0x20)
    public const ulong KeywordIpV4AndV6 = 0x30UL;

    // Documented event IDs for Microsoft-Windows-Kernel-Network
    public const int TcpSendV4 = 10;
    public const int TcpRecvV4 = 11;
    public const int TcpSendV6 = 26;
    public const int TcpRecvV6 = 27;
    public const int UdpSendV4 = 42;
    public const int UdpRecvV4 = 43;
    public const int UdpSendV6 = 58;
    public const int UdpRecvV6 = 59;

    public static TrafficKind Classify(int eventId, string? eventName)
    {
        switch (eventId)
        {
            case TcpSendV4:
            case TcpSendV6:
                return TrafficKind.TcpSend;
            case TcpRecvV4:
            case TcpRecvV6:
                return TrafficKind.TcpRecv;
            case UdpSendV4:
            case UdpSendV6:
                return TrafficKind.UdpSend;
            case UdpRecvV4:
            case UdpRecvV6:
                return TrafficKind.UdpRecv;
        }

        if (string.IsNullOrEmpty(eventName))
            return TrafficKind.Ignore;

        // Fallback name matching (guard against Fail/Retransmit/Disconnect events)
        if (eventName.Contains("Fail", StringComparison.OrdinalIgnoreCase) ||
            eventName.Contains("Retransmit", StringComparison.OrdinalIgnoreCase) ||
            eventName.Contains("Disconnect", StringComparison.OrdinalIgnoreCase) ||
            eventName.Contains("Connect", StringComparison.OrdinalIgnoreCase))
        {
            return TrafficKind.Ignore;
        }

        if (eventName.Contains("TcpIpSend", StringComparison.OrdinalIgnoreCase))
            return TrafficKind.TcpSend;
        if (eventName.Contains("TcpIpRecv", StringComparison.OrdinalIgnoreCase))
            return TrafficKind.TcpRecv;
        if (eventName.Contains("UdpIpSend", StringComparison.OrdinalIgnoreCase))
            return TrafficKind.UdpSend;
        if (eventName.Contains("UdpIpRecv", StringComparison.OrdinalIgnoreCase))
            return TrafficKind.UdpRecv;

        return TrafficKind.Ignore;
    }

    public static bool IsLoopbackValue(object? rawAddress)
    {
        if (rawAddress is null) return false;

        if (rawAddress is IPAddress ip)
            return IsLoopbackIp(ip);

        if (rawAddress is byte[] bytes && (bytes.Length == 4 || bytes.Length == 16))
            return IsLoopbackIp(new IPAddress(bytes));

        if (rawAddress is string s && IPAddress.TryParse(s.Trim(), out IPAddress? parsed))
            return IsLoopbackIp(parsed);

        if (rawAddress is uint v4Uint)
            return IsLoopbackIp(new IPAddress(v4Uint));

        if (rawAddress is int v4Int)
            return IsLoopbackIp(new IPAddress(unchecked((uint)v4Int)));

        return false;
    }

    private static bool IsLoopbackIp(IPAddress ip)
    {
        if (IPAddress.IsLoopback(ip))
            return true;

        if (ip.IsIPv4MappedToIPv6)
            return IPAddress.IsLoopback(ip.MapToIPv4());

        return false;
    }
}
