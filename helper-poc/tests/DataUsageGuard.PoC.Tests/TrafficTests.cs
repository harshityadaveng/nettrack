using System.Net;
using DataUsageGuard.PoC;
using Xunit;

namespace DataUsageGuard.PoC.Tests;

public class TrafficTests
{
    [Fact]
    public void CliOptions_ParsesAppAndDefaults()
    {
        bool ok = CliOptions.TryParse(["--app", "curl.exe"], out CliOptions? opts, out string? error);
        Assert.True(ok, error);
        Assert.NotNull(opts);
        Assert.Equal("curl.exe", opts!.AppName);
        Assert.Null(opts.ProcessId);
        Assert.Equal(30, opts.Seconds);
        Assert.False(opts.IncludeLoopback);
        Assert.False(opts.RawDebug);
    }

    [Fact]
    public void CliOptions_ParsesPidAndFlags()
    {
        bool ok = CliOptions.TryParse(
            ["--pid", "4321", "--seconds", "0", "--include-loopback", "--raw-debug"],
            out CliOptions? opts,
            out string? error);
        Assert.True(ok, error);
        Assert.NotNull(opts);
        Assert.Equal(4321, opts!.ProcessId);
        Assert.Equal(0, opts.Seconds);
        Assert.True(opts.IncludeLoopback);
        Assert.True(opts.RawDebug);
    }

    [Fact]
    public void CliOptions_RejectsMissingOrConflictingTarget()
    {
        Assert.False(CliOptions.TryParse([], out _, out _));
        Assert.False(CliOptions.TryParse(["--app", "chrome", "--pid", "100"], out _, out _));
        Assert.False(CliOptions.TryParse(["--pid", "-5"], out _, out _));
        Assert.False(CliOptions.TryParse(["--app", "chrome", "--seconds", "-1"], out _, out _));
        Assert.False(CliOptions.TryParse(["--bogus"], out _, out _));
    }

    [Theory]
    [InlineData(10, null, TrafficKind.TcpSend)]
    [InlineData(26, null, TrafficKind.TcpSend)]
    [InlineData(11, null, TrafficKind.TcpRecv)]
    [InlineData(27, null, TrafficKind.TcpRecv)]
    [InlineData(42, null, TrafficKind.UdpSend)]
    [InlineData(58, null, TrafficKind.UdpSend)]
    [InlineData(43, null, TrafficKind.UdpRecv)]
    [InlineData(59, null, TrafficKind.UdpRecv)]
    [InlineData(999, "KERNEL_NETWORK_TASK_TCPIP/TcpIpRecv", TrafficKind.TcpRecv)]
    [InlineData(999, "KERNEL_NETWORK_TASK_TCPIP/TcpIpSendRetransmit", TrafficKind.Ignore)]
    [InlineData(999, "KERNEL_NETWORK_TASK_TCPIP/TcpIpConnect", TrafficKind.Ignore)]
    [InlineData(999, "KERNEL_NETWORK_TASK_TCPIP/TcpIpDisconnect", TrafficKind.Ignore)]
    [InlineData(999, "KERNEL_NETWORK_TASK_UDPIP/UdpIpSendFail", TrafficKind.Ignore)]
    [InlineData(12, "TcpIpConnect", TrafficKind.Ignore)]
    public void EventClassifier_ClassifiesExpectedEvents(int id, string? name, TrafficKind expected)
    {
        Assert.Equal(expected, EventClassifier.Classify(id, name));
    }

    [Fact]
    public void LoopbackFilter_DetectsV4V6AndMapped()
    {
        Assert.True(EventClassifier.IsLoopbackValue(IPAddress.Loopback));
        Assert.True(EventClassifier.IsLoopbackValue(IPAddress.IPv6Loopback));
        Assert.True(EventClassifier.IsLoopbackValue("127.0.0.1"));
        Assert.True(EventClassifier.IsLoopbackValue("127.5.6.7"));
        Assert.True(EventClassifier.IsLoopbackValue("::1"));
        Assert.True(EventClassifier.IsLoopbackValue("::ffff:127.0.0.1"));
        Assert.True(EventClassifier.IsLoopbackValue(new byte[] { 127, 0, 0, 1 }));

        Assert.False(EventClassifier.IsLoopbackValue("1.1.1.1"));
        Assert.False(EventClassifier.IsLoopbackValue(IPAddress.Parse("8.8.8.8")));
        Assert.False(EventClassifier.IsLoopbackValue("2606:4700:4700::1111"));
        Assert.False(EventClassifier.IsLoopbackValue(null));
    }

    [Fact]
    public void ProcessMatcher_MatchesByNameIgnoringCaseAndExtension()
    {
        var map = new Dictionary<int, string>
        {
            [101] = "curl",
            [202] = "chrome",
        };
        var matcher = new ProcessMatcher("CURL.EXE", null, pid => map.GetValueOrDefault(pid));

        Assert.True(matcher.IsMatch(101, out string? name));
        Assert.Equal("curl", name);
        Assert.False(matcher.IsMatch(202, out _));
        Assert.False(matcher.IsMatch(999, out _));
        Assert.False(matcher.IsMatch(0, out _));
    }

    [Fact]
    public void ProcessMatcher_MatchesExactPidOnly()
    {
        var matcher = new ProcessMatcher(null, 555, pid => pid == 555 ? "msedge" : "chrome");
        Assert.True(matcher.IsMatch(555, out string? name));
        Assert.Equal("msedge", name);
        Assert.False(matcher.IsMatch(556, out _));
    }

    [Fact]
    public void TrafficAccumulator_TracksTotalsAndIntervalRates()
    {
        var acc = new TrafficAccumulator();
        acc.RecordEventSeen();
        acc.RecordEventSeen();
        acc.RecordEventSeen();
        acc.Add(TrafficKind.TcpRecv, 1000);
        acc.Add(TrafficKind.UdpRecv, 500);
        acc.Add(TrafficKind.TcpSend, 250);
        acc.Add(TrafficKind.UdpSend, 50);
        acc.RecordSkippedLoopback(9999);
        acc.Add(TrafficKind.Ignore, 1234);

        TrafficSnapshot s1 = acc.TakeIntervalSnapshot(1.0);
        Assert.Equal(1500, s1.IntervalDownloadBytes);
        Assert.Equal(300, s1.IntervalUploadBytes);
        Assert.Equal(1500, s1.DownloadBytesPerSec);
        Assert.Equal(300, s1.UploadBytesPerSec);
        Assert.Equal(1000, s1.TcpDownloadBytes);
        Assert.Equal(500, s1.UdpDownloadBytes);
        Assert.Equal(250, s1.TcpUploadBytes);
        Assert.Equal(50, s1.UdpUploadBytes);
        Assert.Equal(4, s1.MatchedEvents);
        Assert.Equal(9999, s1.SkippedLoopbackBytes);

        // Next interval with 2000 more downloaded in 2 seconds
        acc.Add(TrafficKind.TcpRecv, 2000);
        TrafficSnapshot s2 = acc.TakeIntervalSnapshot(2.0);
        Assert.Equal(2000, s2.IntervalDownloadBytes);
        Assert.Equal(1000, s2.DownloadBytesPerSec);
        Assert.Equal(3500, s2.TotalDownloadBytes);
        Assert.Equal(0, s2.IntervalUploadBytes);
    }

    [Fact]
    public void TrafficAccumulator_IsThreadSafeUnderConcurrentUpdates()
    {
        var acc = new TrafficAccumulator();
        Parallel.For(0, 10_000, i =>
        {
            acc.Add(i % 2 == 0 ? TrafficKind.TcpRecv : TrafficKind.TcpSend, 100);
        });

        TrafficSnapshot total = acc.GetTotals();
        Assert.Equal(500_000, total.TotalDownloadBytes);
        Assert.Equal(500_000, total.TotalUploadBytes);
        Assert.Equal(10_000, total.MatchedEvents);
    }

    [Fact]
    public void FormatHelper_FormatsDecimalAndBinary()
    {
        Assert.Equal("0 B", FormatHelper.FormatBytes(0));
        Assert.Equal("512 B", FormatHelper.FormatBytes(512));
        Assert.Equal("1.50 KB", FormatHelper.FormatBytes(1500, binary: false));
        Assert.Equal("1.46 KiB", FormatHelper.FormatBytes(1500, binary: true));
        Assert.Equal("10.00 MB/s", FormatHelper.FormatRate(10_000_000, binary: false));
    }
}
