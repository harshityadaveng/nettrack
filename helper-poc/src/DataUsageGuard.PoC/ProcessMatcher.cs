using System.Collections.Concurrent;
using System.Diagnostics;

namespace DataUsageGuard.PoC;

public sealed class ProcessMatcher
{
    private readonly int? _targetPid;
    private readonly string? _normalizedTargetName;
    private readonly Func<int, string?> _nameResolver;
    private readonly ConcurrentDictionary<int, CachedEntry> _cache = new();
    private readonly TimeSpan _hitTtl = TimeSpan.FromSeconds(5);
    private readonly TimeSpan _missTtl = TimeSpan.FromSeconds(2);

    private readonly record struct CachedEntry(string? NormalizedName, DateTime ExpiresAtUtc);

    public ProcessMatcher(string? appName, int? processId, Func<int, string?>? nameResolver = null)
    {
        _targetPid = processId;
        _normalizedTargetName = NormalizeName(appName);
        _nameResolver = nameResolver ?? DefaultResolveProcessName;
    }

    public static string? NormalizeName(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        string name = Path.GetFileName(raw.Trim());
        if (name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
        {
            name = name[..^4];
        }
        return name.ToLowerInvariant();
    }

    public bool IsMatch(int pid, out string? resolvedDisplayName)
    {
        resolvedDisplayName = null;
        if (pid <= 0) return false;

        if (_targetPid.HasValue)
        {
            if (pid != _targetPid.Value) return false;
            resolvedDisplayName = ResolveCached(pid) ?? $"PID {pid}";
            return true;
        }

        string? normalized = ResolveCached(pid);
        if (normalized is null) return false;

        bool matched = string.Equals(normalized, _normalizedTargetName, StringComparison.Ordinal);
        if (matched)
        {
            resolvedDisplayName = normalized;
        }
        return matched;
    }

    private string? ResolveCached(int pid)
    {
        DateTime now = DateTime.UtcNow;
        if (_cache.TryGetValue(pid, out CachedEntry entry) && entry.ExpiresAtUtc > now)
        {
            return entry.NormalizedName;
        }

        string? rawName = _nameResolver(pid);
        string? normalized = NormalizeName(rawName);
        TimeSpan ttl = normalized is null ? _missTtl : _hitTtl;
        _cache[pid] = new CachedEntry(normalized, now + ttl);
        return normalized;
    }

    private static string? DefaultResolveProcessName(int pid)
    {
        try
        {
            using Process proc = Process.GetProcessById(pid);
            return proc.ProcessName;
        }
        catch
        {
            return null;
        }
    }
}
