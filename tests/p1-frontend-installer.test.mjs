import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");

const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

// NT-022: res.live propagated in Settings & Network & App
const appSrc = read("frontend/src/App.jsx");
const settingsSrc = read("frontend/src/pages/Settings.jsx");
const networkSrc = read("frontend/src/pages/Network.jsx");
assert.equal((appSrc.match(/onLiveUpdated=\{setLive\}/g) || []).length, 2, "App.jsx must pass onLiveUpdated to Network and Settings");
assert.ok((settingsSrc.match(/onLiveUpdated\?\.\(res\.live\)/g) || []).length >= 3, "Settings.jsx must propagate res.live in save, restore, and reset");
assert.match(networkSrc, /onLiveUpdated\?\.\(res\.live\)/, "Network.jsx must propagate res.live on adapter toggle");

// NT-023: App.jsx retries getSettings() after pollLive recovers
assert.match(appSrc, /if \(!settingsLoadedRef\.current\) \{[\s\S]*api\.getSettings\(\)/, "App.jsx must retry getSettings when null after pollLive succeeds");

// NT-024: api.js timeout/AbortController + Pydantic array error formatting, usePolling non-overlapping
const apiSrc = read("frontend/src/services/api.js");
assert.match(apiSrc, /new AbortController\(\)/);
assert.match(apiSrc, /clearTimeout\(timer\)/);
const fmtMatch = apiSrc.match(/function formatErrorDetail[\s\S]*?\n\}/);
assert.ok(fmtMatch, "expected formatErrorDetail in api.js");
const sb = {};
vm.runInNewContext(fmtMatch[0], sb);
assert.equal(sb.formatErrorDetail([{ msg: "Field required" }, { msg: "Too large" }], "fallback"), "Field required; Too large");
assert.equal(sb.formatErrorDetail("Boom", "fallback"), "Boom");
assert.equal(sb.formatErrorDetail(null, "fallback"), "fallback");

const pollingSrc = read("frontend/src/hooks/usePolling.js");
assert.equal(pollingSrc.includes("setInterval("), false, "usePolling must not use overlapping setInterval");
assert.match(pollingSrc, /finally \{[\s\S]*setTimeout\(run, intervalMs\)/);

// NT-025: DataUsage uses local date, not UTC toISOString().slice(0, 10)
const dataUsageSrc = read("frontend/src/pages/DataUsage.jsx");
assert.equal(dataUsageSrc.includes("toISOString().slice(0, 10)"), false, "DataUsage must not use UTC date");
const localDateMatch = dataUsageSrc.match(/function getLocalDateKey[\s\S]*?\n\}/);
assert.ok(localDateMatch, "expected getLocalDateKey helper in DataUsage.jsx");
const sb2 = { Date };
vm.runInNewContext(localDateMatch[0], sb2);
assert.equal(sb2.getLocalDateKey(new Date(2027, 0, 1, 0, 30)), "2027-01-01");

// NT-026: installer.iss relaunches unelevated with --hidden on silent update
const issSrc = read("windows/installer.iss");
const silentLine = issSrc.split(/\r?\n/).find((l) => l.includes("Check: WizardSilent"));
assert.ok(silentLine, "expected WizardSilent [Run] entry");
assert.match(silentLine, /runasoriginaluser/);
assert.match(silentLine, /Parameters:\s*"--hidden"/);

console.log("ALL P1 FRONTEND & INSTALLER REGRESSION TESTS PASSED!");
