namespace DataUsageGuard.PoC;

public sealed class CliOptions
{
    public string? AppName { get; init; }
    public int? ProcessId { get; init; }
    public int Seconds { get; init; } = 30;
    public bool IncludeLoopback { get; init; }
    public bool RawDebug { get; init; }
    public bool ShowHelp { get; init; }

    public string TargetLabel =>
        ProcessId.HasValue
            ? $"PID {ProcessId.Value}"
            : $"{AppName}";

    public static bool TryParse(string[] args, out CliOptions? options, out string? error)
    {
        options = null;
        error = null;

        string? appName = null;
        int? pid = null;
        int seconds = 30;
        bool includeLoopback = false;
        bool rawDebug = false;
        bool showHelp = false;

        for (int i = 0; i < args.Length; i++)
        {
            string arg = args[i];
            switch (arg)
            {
                case "-h":
                case "--help":
                    showHelp = true;
                    break;

                case "--app":
                    if (i + 1 >= args.Length)
                    {
                        error = "Missing value for --app (example: --app curl.exe).";
                        return false;
                    }
                    appName = args[++i].Trim();
                    if (string.IsNullOrWhiteSpace(appName))
                    {
                        error = "Value for --app cannot be empty.";
                        return false;
                    }
                    break;

                case "--pid":
                    if (i + 1 >= args.Length || !int.TryParse(args[++i], out int parsedPid) || parsedPid <= 0)
                    {
                        error = "Value for --pid must be a positive integer (example: --pid 1234).";
                        return false;
                    }
                    pid = parsedPid;
                    break;

                case "--seconds":
                    if (i + 1 >= args.Length || !int.TryParse(args[++i], out int parsedSeconds) || parsedSeconds < 0)
                    {
                        error = "Value for --seconds must be 0 or greater (0 = run until Ctrl+C).";
                        return false;
                    }
                    seconds = parsedSeconds;
                    break;

                case "--include-loopback":
                    includeLoopback = true;
                    break;

                case "--raw-debug":
                    rawDebug = true;
                    break;

                default:
                    error = $"Unknown argument: {arg}. Run with --help for usage.";
                    return false;
            }
        }

        if (showHelp)
        {
            options = new CliOptions { ShowHelp = true };
            return true;
        }

        if (string.IsNullOrWhiteSpace(appName) && !pid.HasValue)
        {
            error = "Specify either --app <name> (e.g. --app curl.exe) or --pid <number>.";
            return false;
        }

        if (!string.IsNullOrWhiteSpace(appName) && pid.HasValue)
        {
            error = "Use either --app or --pid, not both at the same time.";
            return false;
        }

        options = new CliOptions
        {
            AppName = appName,
            ProcessId = pid,
            Seconds = seconds,
            IncludeLoopback = includeLoopback,
            RawDebug = rawDebug,
        };
        return true;
    }

    public static string UsageText =>
        """
        Data Usage Guard — Phase 1 Per-App ETW Proof of Concept

        Usage:
          DataUsageGuard.PoC.exe --app <process-name> [options]
          DataUsageGuard.PoC.exe --pid <process-id>   [options]

        Options:
          --app <name>          App/process name to measure (e.g. curl.exe, chrome, msedge.exe)
          --pid <number>        Specific process ID to measure
          --seconds <n>         How long to run in seconds (default: 30, 0 = until Ctrl+C)
          --include-loopback    Include local 127.0.0.1 / ::1 traffic (excluded by default)
          --raw-debug           Print first 15 raw ETW event names/fields for diagnostics
          --help, -h            Show this help message

        Example (run in Administrator PowerShell):
          .\DataUsageGuard.PoC.exe --app curl.exe --seconds 30

        Note: Reading Windows ETW network events requires Administrator rights
        (or membership in the "Performance Log Users" group).
        """;
}
