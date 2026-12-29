## Summary
<!-- Briefly explain what this PR changes and why. -->

## Type of Change
- [ ] Bug fix
- [ ] Feature (behind a feature flag if incomplete)
- [ ] Refactor / performance / security
- [ ] Docs / CI / tooling

## Checklist
- [ ] Frontend builds cleanly (`npm --prefix frontend run build`)
- [ ] Smart-update tests pass (`node tests/smart-update.test.mjs`)
- [ ] Electron & Python syntax checks pass
- [ ] No private signing keys, secrets, or local database files committed
- [ ] If cutting a release: version matches across `electron/package.json`, `backend/version.py`, and `windows/installer.iss`
- [ ] Tested on Windows 10/11 (note anything verified only on Linux/CI)
