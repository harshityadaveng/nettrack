using System.Diagnostics;

namespace DataUsageGuard.PoC;

internal static class Program
{
    public static int Main(string[] args)
    {
        if (!CliOptions.TryParse(args, out CliOptions? options, out string? error))
        {
            Console.Error.WriteLine($"Error: {error}");
            Console.Error.WriteLine();
            Console.Error.WriteLine(CliOptions.UsageText);
            return 2;
        }

        if (options!.ShowHelp)
        {
            Console.WriteLine(CliOptions.UsageText);
            return 0;
        }

        if (!OperatingSystem.IsWindows())
        {
            Console.Error.WriteLine("This proof of concept reads Windows ETW network events (Microsoft-Windows-Kernel-Network).");
            Console.Error.WriteLine("It must be run on Windows 10 or Windows 11.");
            Console.Error.WriteLine("Run 'dotnet test' to verify the parser, process matcher, and byte accumulator on Linux/macOS.");
            return 1;
        }

        if (!EtwNetworkListener.IsElevated())
        {
            Console.Error.WriteLine("Administrator rights are required to read Windows ETW network events.");
            Console.Error.WriteLine("Close this window, open PowerShell or Terminal as Administrator, and run again:");
            Console.Error.WriteLine($"  .\\DataUsageGuard.PoC.exe {(options.ProcessId.HasValue ? $"--pid {options.ProcessId}" : $"--app {options.AppName}")} --seconds {options.Seconds}");
            return 3;
        }

        Console.WriteLine("============================================================");
        Console.WriteLine("  Data Usage Guard — Phase 1 Per-App ETW Proof of Concept");
        Console.WriteLine("============================================================");
        Console.WriteLine($"Target   : {options.TargetLabel}");
        Console.WriteLine($"Duration : {(options.Seconds == 0 ? "Until Ctrl+C" : $"{options.Seconds} seconds")}");
        Console.WriteLine($"Loopback : {(options.IncludeLoopback ? "Included" : "Excluded (127.x.x.x / ::1 skipped)")}");
        Console.WriteLine($"Session  : {EtwNetworkListener.SessionName} (Microsoft-Windows-Kernel-Network)");
        Console.WriteLine("------------------------------------------------------------");
        Console.WriteLine("Listening... Start your download or activity now. Press Ctrl+C to stop early.");
        Console.WriteLine();

        var matcher = new ProcessMatcher(options.AppName, options.ProcessId);
        var accumulator = new TrafficAccumulator();
        using var stopCts = new CancellationTokenSource();

        Console.CancelKeyPress += (_, e) =>
        {
            e.Cancel = true;
            Console.WriteLine();
            Console.WriteLine("Stopping ETW session cleanly...");
            stopCts.Cancel();
        };

        using var listener = new EtwNetworkListener(
            matcher,
            accumulator,
            options.IncludeLoopback,
            options.RawDebug,
            line => Console.WriteLine(line));

        try
        {
            listener.Start();
        }
        catch (UnauthorizedAccessException)
        {
            Console.Error.WriteLine("Access denied while starting ETW session. Run as Administrator (or join 'Performance Log Users').");
            return 3;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"Failed to start ETW session: {ex.Message}");
            return 4;
        }

        var totalSw = Stopwatch.StartNew();
        var intervalSw = Stopwatch.StartNew();

        try
        {
            while (!stopCts.IsCancellationRequested)
            {
                if (options.Seconds > 0 && totalSw.Elapsed.TotalSeconds >= options.Seconds)
                    break;

                try
                {
                    Task.Delay(1000, stopCts.Token).Wait();
                }
                catch (AggregateException ae) when (ae.InnerExceptions.All(e => e is OperationCanceledException))
                {
                    break;
                }

                if (listener.RuntimeError is not null)
                {
                    Console.Error.WriteLine($"ETW reader stopped with error: {listener.RuntimeError.Message}");
                    break;
                }

                double intervalSeconds = intervalSw.Elapsed.TotalSeconds;
                intervalSw.Restart();

                TrafficSnapshot snap = accumulator.TakeIntervalSnapshot(intervalSeconds);
                int elapsedInt = (int)Math.Round(totalSw.Elapsed.TotalSeconds);

                Console.WriteLine(
                    $"[{elapsedInt,3}s] Down: {FormatHelper.FormatRate(snap.DownloadBytesPerSec),11} | " +
                    $"Up: {FormatHelper.FormatRate(snap.UploadBytesPerSec),11} | " +
                    $"Total Down: {FormatHelper.FormatBytes(snap.TotalDownloadBytes),10} | " +
                    $"Total Up: {FormatHelper.FormatBytes(snap.TotalUploadBytes),10} | " +
                    $"Events: {snap.MatchedEvents}");
            }
        }
        finally
        {
            listener.Stop();
            totalSw.Stop();
        }

        TrafficSnapshot final = accumulator.GetTotals();
        Console.WriteLine();
        Console.WriteLine("============================================================");
        Console.WriteLine("  FINAL SUMMARY");
        Console.WriteLine("============================================================");
        Console.WriteLine($"Target                 : {options.TargetLabel}");
        Console.WriteLine($"Elapsed time           : {totalSw.Elapsed.TotalSeconds:0.0} s");
        Console.WriteLine($"Total Download         : {FormatHelper.FormatBytes(final.TotalDownloadBytes)} ({final.TotalDownloadBytes:N0} bytes)");
        Console.WriteLine($"  - TCP Download       : {FormatHelper.FormatBytes(final.TcpDownloadBytes)}");
        Console.WriteLine($"  - UDP Download       : {FormatHelper.FormatBytes(final.UdpDownloadBytes)}");
        Console.WriteLine($"Total Upload           : {FormatHelper.FormatBytes(final.TotalUploadBytes)} ({final.TotalUploadBytes:N0} bytes)");
        Console.WriteLine($"  - TCP Upload         : {FormatHelper.FormatBytes(final.TcpUploadBytes)}");
        Console.WriteLine($"  - UDP Upload         : {FormatHelper.FormatBytes(final.UdpUploadBytes)}");
        Console.WriteLine($"Combined Total         : {FormatHelper.FormatBytes(final.TotalDownloadBytes + final.TotalUploadBytes)}");
        Console.WriteLine($"Matched ETW events     : {final.MatchedEvents:N0} (of {final.TotalEventsSeen:N0} total Kernel-Network events seen)");
        if (!options.IncludeLoopback && final.SkippedLoopbackBytes > 0)
        {
            Console.WriteLine($"Skipped loopback bytes : {FormatHelper.FormatBytes(final.SkippedLoopbackBytes)}");
        }
        Console.WriteLine("ETW session closed cleanly.");
        Console.WriteLine("============================================================");

        return listener.RuntimeError is null ? 0 : 4;
    }
}
