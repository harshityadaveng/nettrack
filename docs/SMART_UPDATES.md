# NetTrack Smart Update System

NetTrack uses a two-level update architecture so small visual improvements reach users automatically without an installer, while major binary or backend changes go through a user-approved desktop release updater.

## Two Independent Versions

| Version | Where It Lives | When to Increment |
| --- | --- | --- |
| **Application version** | `electron/package.json`, `backend/version.py`, `windows/installer.iss` | Major changes (Electron main/preload, Python backend, database schema, native APIs, security fixes, React logic) |
| **Hot-update version** | `%LOCALAPPDATA%\NetTrack\smart-update\state.json` (starts at `1.0.0`) | Minor declarative updates (CSS styling, widget theme tokens, UI text/copy, banner text, sanitized SVG/image assets, feature flags) |

---

## Why Hot Updates Never Execute Remote JavaScript

By design, remote hot updates only allow **declarative, sanitized assets**:

- `theme.css` — Dashboard CSS overrides (`@import`, `javascript:`, `expression()`, and external `url(https://...)` are rejected)
- `widget.css` — Floating speed widget CSS overrides (same strict checks)
- `config.json` — Allowlisted plain-text labels, boolean feature flags, layout flags, and validated color tokens for the floating widget
- `assets/*` — `.png`, `.jpg`, `.jpeg`, `.webp`, and sanitized `.svg` (no `<script>`, `<foreignObject>`, inline `on*=` handlers, or external links)

`.js`, `.mjs`, `.cjs`, `.html`, and executable files are strictly rejected. Any change to compiled React/Electron/Python code must ship as a **Major Update**.

---

## Step 1 — One-Time Setup: Generate Your Offline Ed25519 Signing Keypair

Never commit your private key to GitHub or include it inside NetTrack.

```powershell
node scripts/smart-update-tool.mjs keygen --out C:\SecureKeys\nettrack
```

1. Back up `C:\SecureKeys\nettrack\private.pem` somewhere safe and offline.
2. Open `C:\SecureKeys\nettrack\public.pem` and paste its contents into `HOT_UPDATE_PUBLIC_KEY_PEM` in `electron/updateConfig.js`.
3. Rebuild and distribute the app once with that public key embedded.

> Until `HOT_UPDATE_PUBLIC_KEY_PEM` is replaced with a real Ed25519 public key, NetTrack **fails closed** and rejects all remote hot-update manifests.

---

## Step 2 — Publish a Minor Hot Update (No Installer Needed)

1. Prepare a folder (for example, `my-hot-update/`) containing any subset of:
   - `theme.css`
   - `widget.css`
   - `config.json`
   - `assets/*.svg` or `*.png`

2. Sign and package it using your offline private key:

   ```powershell
   node scripts/smart-update-tool.mjs pack `
     --dir .\my-hot-update `
     --key C:\SecureKeys\nettrack\private.pem `
     --id ui-2026-12-28 `
     --version 1.0.1 `
     --min-app 1.0.13 `
     --compat "1.0.*" `
     --base-url https://your-cdn.example.com/nettrack/hot-updates/1.0.1 `
     --notes "Refined contrast and updated seasonal greeting" `
     --out .\dist-hot-1.0.1
   ```

3. Verify locally before uploading:

   ```powershell
   node scripts/smart-update-tool.mjs verify `
     --manifest .\dist-hot-1.0.1\manifest.json `
     --pub C:\SecureKeys\nettrack\public.pem `
     --dir .\dist-hot-1.0.1
   ```

4. Upload the contents of `dist-hot-1.0.1\` to your HTTPS static host (for example, Cloudflare R2, S3 + CloudFront, or GitHub Pages) at the `--base-url` path, and publish `manifest.json` at the configured `DEFAULT_MANIFEST_URL` (default: `https://raw.githubusercontent.com/harshityadaveng/nettrack/main/hot-updates/manifest.json`).

5. Existing users with **Automatic update checks** and **Automatic minor updates** turned ON will download only changed files, verify SHA-256 hashes and the Ed25519 signature, swap atomically (keeping the previous version for rollback), apply the styles live, and see a subtle notification—without interrupting active network monitoring.

---

## Step 3 — Publish a Major Release

1. Increment the application version in:
   - `backend/version.py`
   - `electron/package.json`
   - `windows/installer.iss`
   - `frontend/src/components/UpdateCard.jsx`
   - `.github/workflows/build-windows.yml`
2. Push to `main` so `.github/workflows/build-windows.yml` builds and publishes `NetTrack-Setup.exe` to GitHub Releases.
3. NetTrack notifies users (when **Major update notifications** is enabled) and never force-installs without user approval.
4. `electron/majorUpdater.js` supports **`electron-updater`** (`autoDownload = false`, `autoInstallOnAppQuit = false`, GitHub provider configured in `electron/package.json`) when packaged with `electron-builder` NSIS + `latest.yml`, and automatically falls back to the existing Inno Setup updater (`backend/services/updater.py` with SHA-256 check and out-of-tree `ShellExecuteW` install) so current `NetTrack-Setup.exe` users upgrade smoothly.

*(To migrate future major releases fully to `electron-updater`, switch `build.win.target` in `electron/package.json` from `dir` to `nsis` and publish the generated `latest.yml` + `.exe` to GitHub Releases.)*

---

## Security & Reliability Guarantees

- **HTTPS only** for manifests and package files (local HTTP is only permitted inside automated tests via `allowLocalTestHttp: true`).
- **Ed25519 signature verification** over canonical JSON before downloading any file.
- **Per-file SHA-256 + canonical `packageHash` verification** inside `staging/` before touching active files.
- **Incremental downloads** reuse unchanged verified files already in `current/`.
- **Atomic swap & automatic rollback** keep `previous/` on disk; failed swaps automatically restore `current/`. Users can also manually click **Rollback minor update** in Settings.
- **Anti-downgrade & compatibility checks** reject older versions or manifests targeting a different app version.
- **Offline safe** — if offline or the server returns an error, NetTrack keeps running with the last valid local assets (or built-in defaults).
- **Local update history** stores up to 50 entries in `%LOCALAPPDATA%\NetTrack\smart-update\state.json` (ID, type, previous version, target version, date, status, failure reason) with zero personal data collected.

## Running Automated Tests

```powershell
node tests/smart-update.test.mjs
```
