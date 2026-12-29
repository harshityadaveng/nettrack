# NetTrack Release & Staging Workflow

This workflow keeps daily development fast while preventing unbatched or untested builds from reaching installed users.

## 1. Daily Development (Batched on `main`)
- Push small fixes and features to `main` (or pull requests targeting `main`).
- **CI Checks** ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) runs automatically on every push and PR (~30 seconds):
  - Builds `frontend/dist` and `frontend/dist-widget`
  - Syntax-checks `electron/*.js` and Python backend files
  - Runs `tests/smart-update.test.mjs`
  - Verifies version consistency across `electron/package.json`, `backend/version.py`, and `windows/installer.iss`
  - Blocks accidental private key commits
- Pushing to `main` **does not** publish a GitHub Release or trigger an in-app update.

## 2. Staging Build (Test Before Releasing)
Group several changes together, then test them on Windows before releasing:

```bash
git checkout staging
git merge --ff-only main
git push origin staging
```

Pushing to `staging` (or running **Build Electron Windows App & Release** manually with `channel: staging`) builds `NetTrack-Setup.exe` and uploads it as a **CI artifact only** (`NetTrack-staging-v<version>`, retained 14 days). It is **not** published as a GitHub Release, so real users' auto-updaters never pick it up.

To test without touching your daily data:
```powershell
$env:NETTRACK_PORT = "8010"
$env:NETTRACK_DATA_DIR = "$env:LOCALAPPDATA\NetTrack-Staging"
```

## 3. Production Release (Tag-Only)
Once staging passes live Windows checks (floating widget transparency, `Alt+Tab`, `Win+D`, Settings, and upgrade-in-place):

1. Bump the version consistently in:
   - `electron/package.json`
   - `backend/version.py`
   - `windows/installer.iss`
   - `electron/updateConfig.js`, `frontend/src/components/UpdateCard.jsx`, `frontend/src/pages/Settings.jsx` (fallbacks)
   - `tests/smart-update.test.mjs` (version assertion)
2. Commit and push to `main`.
3. Tag the release and push the tag:
   ```bash
   git tag v1.0.16
   git push origin v1.0.16
   ```

The `v*` tag triggers [`.github/workflows/build-windows.yml`](../.github/workflows/build-windows.yml) in **production** mode, verifies the tag matches all version files, builds `NetTrack-Setup.exe`, and publishes the GitHub Release with auto-generated notes.

## 4. Feature Flags
All flags live in [`frontend/src/config/featureFlags.js`](../frontend/src/config/featureFlags.js).

Resolution order (lowest → highest priority):
1. `DEFAULT_FEATURE_FLAGS` (safe production defaults)
2. `STAGING_FEATURE_FLAGS` (enabled automatically when `VITE_RELEASE_CHANNEL=staging`)
3. Signed remote hot-update flags (`hotUpdate.featureFlags`)
4. Local developer overrides via `localStorage` key `nettrack_feature_flags_v1`

Example — toggle a flag locally in DevTools without changing code:
```js
localStorage.setItem("nettrack_feature_flags_v1", JSON.stringify({ compactOverviewCards: true }));
location.reload();
```

To reset local overrides:
```js
localStorage.removeItem("nettrack_feature_flags_v1");
location.reload();
```
