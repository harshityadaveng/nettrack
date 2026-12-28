# Data Usage Guard — Phase 1 Proof of Concept (Per-App ETW Counter)

This standalone console app proves that Windows ETW (`Microsoft-Windows-Kernel-Network`) accurately measures **real per-app download and upload bytes** using `Microsoft.Diagnostics.Tracing.TraceEvent` (proper TDH decoding — no fragile raw byte offsets and no kernel driver needed).

It is intentionally kept separate from the existing NetTrack `backend/`, `electron/`, `frontend/`, and `windows/` folders.

## What It Measures
- TCP IPv4 & IPv6 Send / Receive (`10`, `11`, `26`, `27`)
- UDP IPv4 & IPv6 Send / Receive (`42`, `43`, `58`, `59`)
- Excludes loopback traffic (`127.x.x.x` / `::1`) by default so local IPC does not inflate internet counts (pass `--include-loopback` to include it; skipped bytes are printed honestly in the summary)
- Always reads the payload `PID` field first (on Windows receive paths, the ETW header PID can be `0` or belong to another process)

## Requirements on Windows 10 / 11
- **Administrator rights** (or membership in the **Performance Log Users** group)
- Either:
  - Run the pre-built self-contained `DataUsageGuard.PoC.exe` (no .NET install needed), **OR**
  - Install the .NET 8 SDK and run with `dotnet run`

## How to Build on Windows (or Cross-Publish)
```powershell
cd helper-poc
dotnet test -c Release
dotnet publish src\DataUsageGuard.PoC\DataUsageGuard.PoC.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -o publish\win-x64
```

## How to Test It Yourself on Windows 10 / 11
1. Open **Terminal / PowerShell as Administrator**.
2. Start the PoC watching `curl.exe` for 30 seconds:
   ```powershell
   .\DataUsageGuard.PoC.exe --app curl.exe --seconds 30
   ```
3. In a **second** normal terminal window, download a known-size file (for example, 10 MB from Cloudflare's test endpoint):
   ```powershell
   curl.exe -L -o NUL "https://speed.cloudflare.com/__down?bytes=10000000"
   ```
   *(If you prefer a local browser test, pass `--app chrome` or `--app msedge` and download a known-size file.)*
4. Watch the live 1-second lines update:
   ```text
   [  4s] Down:   4.21 MB/s | Up:   28.4 KB/s | Total Down:    4.21 MB | Total Up:   28.4 KB | Events: 184
   ```
5. When it finishes (or when you press `Ctrl+C`), check **FINAL SUMMARY**:
   - **Total Download** should closely match the downloaded file size (10.00 MB — usually slightly higher by a small margin for TCP/TLS headers).
   - **ETW session closed cleanly** confirms the `DataUsageGuardPoC` session is stopped and leaves nothing running in the background.

### Troubleshooting Flags
- If numbers look unexpectedly low or `Events: 0`, run with `--raw-debug` to print the first 15 ETW event names and payload fields:
  ```powershell
  .\DataUsageGuard.PoC.exe --app curl.exe --seconds 20 --raw-debug
  ```
- To test a single process instance instead of all processes with that name:
  ```powershell
  .\DataUsageGuard.PoC.exe --pid 12345 --seconds 30
  ```
- To confirm the PoC exits cleanly without Admin rights (helpful sanity check), run it in a normal non-Admin PowerShell — it should print an Administrator-required message and exit immediately with code `3`.

## Limitations (Honest Notes)
- Cannot be executed live on Linux/macOS (only unit tests run outside Windows).
- `Microsoft-Windows-Kernel-Network` captures TCP/UDP payload/segment sizes seen by the Windows network stack; it does not decrypt HTTPS and may differ slightly from ISP link-layer billing (Ethernet/Wi-Fi headers, retransmissions, driver offload).
- Short-lived processes that exit before their PID can be resolved to a name may be missed when matching by `--app` (in Phase 3 we will track process start/exit events alongside network events).
