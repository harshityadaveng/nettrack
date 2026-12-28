using System.Runtime.Versioning;
using Microsoft.Diagnostics.Tracing;
using Microsoft.Diagnostics.Tracing.Session;

namespace DataUsageGuard.PoC;

public sealed class EtwNetworkListener : IDisposable
{
    public const string SessionName = "DataUsageGuardPoC";

    private readonly ProcessMatcher _matcher;
    private readonly TrafficAccumulator _accumulator;
    private readonly bool _includeLoopback;
    private readonly bool _rawDebug;
    private readonly Action<string>? _log;

    private TraceEventSession? _session;
    private Thread? _processingThread;
    private int _debugSamplesPrinted;
    private int _disposed;

    public Exception? RuntimeError { get; private set; }
    public string? ActiveSessionName { get; private set; }
    public bool IsRunning => _processingThread?.IsAlive == true;

    public EtwNetworkListener(
        ProcessMatcher matcher,
        TrafficAccumulator accumulator,
        bool includeLoopback,
        bool rawDebug,
        Action<string>? log = null)
    {
        _matcher = matcher;
        _accumulator = accumulator;
        _includeLoopback = includeLoopback;
        _rawDebug = rawDebug;
        _log = log;
    }

    public static bool IsWindowsSupported => OperatingSystem.IsWindows();

    [SupportedOSPlatform("windows")]
    public static bool IsElevated()
    {
        try
        {
            return TraceEventSession.IsElevated() == true;
        }
        catch
        {
            return false;
        }
    }

    [SupportedOSPlatform("windows")]
    public void Start()
    {
        if (_session is not null)
            throw new InvalidOperationException("ETW listener is already started.");

        // Clean up any leftover session with our own PoC name from an abrupt termination.
        StopOrphanedSession();

        _session = new TraceEventSession(SessionName)
        {
            StopOnDispose = true,
        };
        ActiveSessionName = SessionName;

        _session.EnableProvider(
            EventClassifier.KernelNetworkProviderGuid,
            TraceEventLevel.Verbose,
            EventClassifier.KeywordIpV4AndV6);

        _session.Source.Dynamic.All += OnDynamicEvent;

        _processingThread = new Thread(RunProcessingLoop)
        {
            Name = "DataUsageGuard-ETW-Reader",
            IsBackground = true,
        };
        _processingThread.Start();
    }

    [SupportedOSPlatform("windows")]
    private static void StopOrphanedSession()
    {
        try
        {
            foreach (string active in TraceEventSession.GetActiveSessionNames())
            {
                if (string.Equals(active, SessionName, StringComparison.OrdinalIgnoreCase))
                {
                    using var existing = new TraceEventSession(SessionName, TraceEventSessionOptions.Attach);
                    existing.Stop();
                    break;
                }
            }
        }
        catch
        {
            // Non-fatal: creating the session below will report a clear error if still blocked.
        }
    }

    private void RunProcessingLoop()
    {
        try
        {
            _session?.Source.Process();
        }
        catch (Exception ex)
        {
            RuntimeError = ex;
        }
    }

    private void OnDynamicEvent(TraceEvent data)
    {
        try
        {
            if (data.ProviderGuid != EventClassifier.KernelNetworkProviderGuid)
                return;

            _accumulator.RecordEventSeen();

            int eventId = (int)data.ID;
            TrafficKind kind = EventClassifier.Classify(eventId, data.EventName);

            if (_rawDebug && Interlocked.Increment(ref _debugSamplesPrinted) <= 15)
            {
                string fields = FormatDebugFields(data);
                _log?.Invoke($"[DEBUG] id={eventId} name={data.EventName} kind={kind} hdrPid={data.ProcessID} {fields}");
            }

            if (kind == TrafficKind.Ignore)
                return;

            long size = ReadPayloadLong(data, "size", "Size");
            if (size <= 0)
                return;

            // IMPORTANT: Always prefer payload PID over header ProcessID.
            // On Windows receive paths (DPC/interrupt context), header ProcessID can be 0 or wrong.
            int pid = (int)ReadPayloadLong(data, "PID", "pid");
            if (pid <= 0 && data.ProcessID > 0)
            {
                pid = data.ProcessID;
            }

            if (!_matcher.IsMatch(pid, out _))
                return;

            if (!_includeLoopback && IsLoopbackEvent(data))
            {
                _accumulator.RecordSkippedLoopback(size);
                return;
            }

            _accumulator.Add(kind, size);
        }
        catch
        {
            // Never let a single unexpected event schema crash the ETW reader thread.
        }
    }

    private static bool IsLoopbackEvent(TraceEvent data)
    {
        object? daddr = TryGetPayload(data, "daddr");
        object? saddr = TryGetPayload(data, "saddr");
        return EventClassifier.IsLoopbackValue(daddr) || EventClassifier.IsLoopbackValue(saddr);
    }

    private static long ReadPayloadLong(TraceEvent data, string primaryName, string fallbackName)
    {
        object? raw = TryGetPayload(data, primaryName) ?? TryGetPayload(data, fallbackName);
        if (raw is null) return 0;

        try
        {
            return Convert.ToInt64(raw);
        }
        catch
        {
            return 0;
        }
    }

    private static object? TryGetPayload(TraceEvent data, string name)
    {
        try
        {
            return data.PayloadByName(name);
        }
        catch
        {
            return null;
        }
    }

    private static string FormatDebugFields(TraceEvent data)
    {
        try
        {
            string[] names = data.PayloadNames;
            if (names.Length == 0) return "(no payload fields)";
            var parts = new List<string>(names.Length);
            foreach (string name in names)
            {
                object? val = data.PayloadValue(Array.IndexOf(names, name));
                parts.Add($"{name}={val}");
            }
            return string.Join(", ", parts);
        }
        catch (Exception ex)
        {
            return $"(payload error: {ex.Message})";
        }
    }

    public void Stop()
    {
        try
        {
            _session?.Stop();
        }
        catch
        {
            // ignore shutdown race
        }

        try
        {
            _session?.Source.StopProcessing();
        }
        catch
        {
            // ignore shutdown race
        }

        if (_processingThread is not null && _processingThread.IsAlive)
        {
            _processingThread.Join(TimeSpan.FromSeconds(3));
        }
    }

    public void Dispose()
    {
        if (Interlocked.Exchange(ref _disposed, 1) != 0)
            return;

        Stop();
        try
        {
            _session?.Dispose();
        }
        catch
        {
            // ignore dispose errors
        }
        _session = null;
    }
}
