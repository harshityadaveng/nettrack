using System.Globalization;

namespace DataUsageGuard.PoC;

public static class FormatHelper
{
    private static readonly string[] DecimalLabels = ["B", "KB", "MB", "GB", "TB"];
    private static readonly string[] BinaryLabels = ["B", "KiB", "MiB", "GiB", "TiB"];

    public static string FormatBytes(long bytes, bool binary = false)
    {
        if (bytes <= 0) return "0 B";

        double unit = binary ? 1024.0 : 1000.0;
        string[] labels = binary ? BinaryLabels : DecimalLabels;

        double value = bytes;
        int idx = 0;
        while (value >= unit && idx < labels.Length - 1)
        {
            value /= unit;
            idx++;
        }

        if (idx == 0)
        {
            return $"{bytes.ToString("N0", CultureInfo.InvariantCulture)} B";
        }

        string fmt = value >= 100 ? "0.0" : "0.00";
        return $"{value.ToString(fmt, CultureInfo.InvariantCulture)} {labels[idx]}";
    }

    public static string FormatRate(double bytesPerSecond, bool binary = false)
    {
        if (bytesPerSecond <= 0) return "0 B/s";
        return $"{FormatBytes((long)Math.Round(bytesPerSecond), binary)}/s";
    }
}
