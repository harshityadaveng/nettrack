namespace DataUsageGuard.PoC;

public readonly record struct TrafficSnapshot(
    long IntervalDownloadBytes,
    long IntervalUploadBytes,
    double DownloadBytesPerSec,
    double UploadBytesPerSec,
    long TotalDownloadBytes,
    long TotalUploadBytes,
    long TcpDownloadBytes,
    long TcpUploadBytes,
    long UdpDownloadBytes,
    long UdpUploadBytes,
    long MatchedEvents,
    long SkippedLoopbackBytes,
    long TotalEventsSeen
);

public sealed class TrafficAccumulator
{
    private long _totalRx;
    private long _totalTx;
    private long _tcpRx;
    private long _tcpTx;
    private long _udpRx;
    private long _udpTx;
    private long _matchedEvents;
    private long _skippedLoopbackBytes;
    private long _totalEventsSeen;

    private long _lastSnapshotRx;
    private long _lastSnapshotTx;

    public void RecordEventSeen()
    {
        Interlocked.Increment(ref _totalEventsSeen);
    }

    public void RecordSkippedLoopback(long bytes)
    {
        if (bytes > 0)
        {
            Interlocked.Add(ref _skippedLoopbackBytes, bytes);
        }
    }

    public void Add(TrafficKind kind, long bytes)
    {
        if (bytes <= 0) return;

        switch (kind)
        {
            case TrafficKind.TcpRecv:
                Interlocked.Add(ref _tcpRx, bytes);
                Interlocked.Add(ref _totalRx, bytes);
                Interlocked.Increment(ref _matchedEvents);
                break;
            case TrafficKind.TcpSend:
                Interlocked.Add(ref _tcpTx, bytes);
                Interlocked.Add(ref _totalTx, bytes);
                Interlocked.Increment(ref _matchedEvents);
                break;
            case TrafficKind.UdpRecv:
                Interlocked.Add(ref _udpRx, bytes);
                Interlocked.Add(ref _totalRx, bytes);
                Interlocked.Increment(ref _matchedEvents);
                break;
            case TrafficKind.UdpSend:
                Interlocked.Add(ref _udpTx, bytes);
                Interlocked.Add(ref _totalTx, bytes);
                Interlocked.Increment(ref _matchedEvents);
                break;
        }
    }

    public TrafficSnapshot TakeIntervalSnapshot(double elapsedSeconds)
    {
        double safeElapsed = elapsedSeconds > 0.001 ? elapsedSeconds : 1.0;

        long totalRx = Interlocked.Read(ref _totalRx);
        long totalTx = Interlocked.Read(ref _totalTx);
        long prevRx = Interlocked.Exchange(ref _lastSnapshotRx, totalRx);
        long prevTx = Interlocked.Exchange(ref _lastSnapshotTx, totalTx);

        long deltaRx = Math.Max(0, totalRx - prevRx);
        long deltaTx = Math.Max(0, totalTx - prevTx);

        return new TrafficSnapshot(
            IntervalDownloadBytes: deltaRx,
            IntervalUploadBytes: deltaTx,
            DownloadBytesPerSec: deltaRx / safeElapsed,
            UploadBytesPerSec: deltaTx / safeElapsed,
            TotalDownloadBytes: totalRx,
            TotalUploadBytes: totalTx,
            TcpDownloadBytes: Interlocked.Read(ref _tcpRx),
            TcpUploadBytes: Interlocked.Read(ref _tcpTx),
            UdpDownloadBytes: Interlocked.Read(ref _udpRx),
            UdpUploadBytes: Interlocked.Read(ref _udpTx),
            MatchedEvents: Interlocked.Read(ref _matchedEvents),
            SkippedLoopbackBytes: Interlocked.Read(ref _skippedLoopbackBytes),
            TotalEventsSeen: Interlocked.Read(ref _totalEventsSeen)
        );
    }

    public TrafficSnapshot GetTotals()
    {
        return new TrafficSnapshot(
            IntervalDownloadBytes: 0,
            IntervalUploadBytes: 0,
            DownloadBytesPerSec: 0,
            UploadBytesPerSec: 0,
            TotalDownloadBytes: Interlocked.Read(ref _totalRx),
            TotalUploadBytes: Interlocked.Read(ref _totalTx),
            TcpDownloadBytes: Interlocked.Read(ref _tcpRx),
            TcpUploadBytes: Interlocked.Read(ref _tcpTx),
            UdpDownloadBytes: Interlocked.Read(ref _udpRx),
            UdpUploadBytes: Interlocked.Read(ref _udpTx),
            MatchedEvents: Interlocked.Read(ref _matchedEvents),
            SkippedLoopbackBytes: Interlocked.Read(ref _skippedLoopbackBytes),
            TotalEventsSeen: Interlocked.Read(ref _totalEventsSeen)
        );
    }
}
