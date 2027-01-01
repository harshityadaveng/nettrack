import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

// NT-046 (Overview.jsx): binary MiB, raw limit check, footnote unit preservation
const overviewSrc = read("frontend/src/pages/Overview.jsx");
assert.match(overviewSrc, /const dailyPctRaw = dailyLimit > 0 \? \(dailyUsed \/ dailyLimit\) \* 100 : 0;/);
assert.match(overviewSrc, /const dailyReached = dailyLimit > 0 && dailyUsed >= dailyLimit;/);
assert.match(overviewSrc, /const mbBase = unitMode === "binary" \? 1024 \*\* 2 : 1_000_000;/);
assert.match(overviewSrc, /const mbUnit = unitMode === "binary" \? "MiB" : "MB";/);
assert.match(overviewSrc, /Math\.round\(\(Number\(item\.total\) \|\| 0\) \/ mbBase\)/);
assert.match(overviewSrc, /\}, \[hourlySeries, mbBase, mbUnit\]\);/);
assert.match(overviewSrc, /\{row\.mb\} \{row\.mbUnit \|\| "MB"\}/);
assert.match(overviewSrc, /Data used each hour, in \$\{mbUnit\}/);
assert.equal(overviewSrc.includes("in MB\""), false, "Overview chart subtitle must not hardcode MB");
assert.equal(
  overviewSrc.includes(".replace(/ (GB|GiB|MB|MiB)$/, \"\")"),
  false,
  "Overview footnote must not strip usage unit when it may differ from limit unit",
);
assert.match(overviewSrc, /\$\{formatBytes\(dailyUsed, unitMode, 2\)\} of \$\{formatCompactGb\(dailyLimit, unitMode\)\} used\./);
assert.match(overviewSrc, /dailyPctRaw >= Math\.min\(70, warningPct\)/);

// NT-046 (HostelWifiCard.jsx): password cleared in finally block
const hostelSrc = read("frontend/src/components/HostelWifiCard.jsx");
const handleSaveMatch = hostelSrc.match(/const handleSave = async[\s\S]*?\n  \};/);
assert.ok(handleSaveMatch, "expected handleSave in HostelWifiCard.jsx");
assert.match(
  handleSaveMatch[0],
  /finally\s*\{[\s\S]*setPassword\(""\);[\s\S]*setSaving\(false\);[\s\S]*\}/,
  "HostelWifiCard must clear password in finally block",
);

// NT-046 (UpdateCard.jsx): rollback catch + URL scheme guard + noopener noreferrer
const updateSrc = read("frontend/src/components/UpdateCard.jsx");
const rollbackMatch = updateSrc.match(/const handleRollback = async[\s\S]*?\n  \};/);
assert.ok(rollbackMatch, "expected handleRollback in UpdateCard.jsx");
assert.match(rollbackMatch[0], /catch\s*\(err\)\s*\{[\s\S]*setMessage\(/, "handleRollback must catch errors");

const urlGuardMatch = updateSrc.match(/function isSafeHttpUrl\(raw\)[\s\S]*?\n\}/);
assert.ok(urlGuardMatch, "expected isSafeHttpUrl helper in UpdateCard.jsx");
const sbUrl = { URL };
vm.runInNewContext(urlGuardMatch[0], sbUrl);
assert.equal(sbUrl.isSafeHttpUrl("https://github.com/harshityadaveng/nettrack/releases"), true);
assert.equal(sbUrl.isSafeHttpUrl("http://127.0.0.1:8000/notes"), true);
assert.equal(sbUrl.isSafeHttpUrl("javascript:alert(1)"), false);
assert.equal(sbUrl.isSafeHttpUrl("data:text/html,<script>alert(1)</script>"), false);
assert.equal(sbUrl.isSafeHttpUrl("file:///C:/Windows/System32/calc.exe"), false);
assert.equal(sbUrl.isSafeHttpUrl("not a url"), false);
assert.equal(sbUrl.isSafeHttpUrl(""), false);
assert.equal(sbUrl.isSafeHttpUrl(null), false);

assert.match(
  updateSrc,
  /\{isSafeHttpUrl\(releaseUrl\) && \(\s*<a className="btn" href=\{releaseUrl\} target="_blank" rel="noopener noreferrer">/,
  "UpdateCard release link must be guarded by isSafeHttpUrl and include rel=\"noopener noreferrer\"",
);
assert.match(updateSrc, /const availableError = status === "available" \? \(info\?\.error \|\| major\?\.error \|\| null\) : null;/);
assert.match(updateSrc, /disabled=\{busy \|\| Boolean\(availableError\)\}/);

// NT-046 (Settings.jsx): finite clamping instead of || default
const settingsSrc = read("frontend/src/pages/Settings.jsx");
const clampIntMatch = settingsSrc.match(/const clampInt = \(val, min, max, fallback\) => \{[\s\S]*?\n      \};/);
const clampFloatMatch = settingsSrc.match(/const clampFloat = \(val, min, max, fallback\) => \{[\s\S]*?\n      \};/);
assert.ok(clampIntMatch && clampFloatMatch, "expected clampInt and clampFloat in Settings.jsx");
const sbClamp = vm.runInNewContext(
  `${clampIntMatch[0]}\n${clampFloatMatch[0]}\n({ clampInt, clampFloat });`,
  { Number, Math },
);

// Critical regression: 0 must clamp to min rather than falling back to default via ||
assert.equal(sbClamp.clampInt(0, 1, 28, 1), 1);
assert.equal(sbClamp.clampInt(0, 10, 100, 80), 10);
assert.equal(sbClamp.clampInt("0", 500, 10000, 1000), 500);
assert.equal(sbClamp.clampInt(30.6, 1, 28, 1), 28);
assert.equal(sbClamp.clampInt("", 10, 100, 80), 80);
assert.equal(sbClamp.clampInt(null, 10, 100, 80), 80);
assert.equal(sbClamp.clampInt(undefined, 10, 100, 80), 80);
assert.equal(sbClamp.clampInt("abc", 10, 100, 80), 80);
assert.equal(sbClamp.clampInt(Infinity, 10, 100, 80), 80);

assert.equal(sbClamp.clampFloat(0, 0, 24, 8), 0);
assert.equal(sbClamp.clampFloat(-5, 0, 100000, 10), 0);
assert.equal(sbClamp.clampFloat(2.5, 0, 24, 8), 2.5);
assert.equal(sbClamp.clampFloat(NaN, 0, 24, 8), 8);
assert.equal(sbClamp.clampFloat("", 0, 24, 8), 8);

const handleSaveSettingsMatch = settingsSrc.match(/const handleSave = async[\s\S]*?\n  \};/);
assert.ok(handleSaveSettingsMatch, "expected handleSave in Settings.jsx");
assert.equal(handleSaveSettingsMatch[0].includes("Number(form.warning_pct) || 80"), false);
assert.equal(handleSaveSettingsMatch[0].includes("Number(form.poll_interval_ms) || 1000"), false);
assert.equal(handleSaveSettingsMatch[0].includes("Number(form.screen_time_idle_seconds) || 180"), false);
assert.match(handleSaveSettingsMatch[0], /warning_pct:\s*clampInt\(form\.warning_pct,\s*10,\s*100,\s*80\)/);
assert.match(handleSaveSettingsMatch[0], /poll_interval_ms:\s*clampInt\(form\.poll_interval_ms,\s*500,\s*10000,\s*1000\)/);
assert.match(handleSaveSettingsMatch[0], /screen_time_daily_goal_hours:\s*clampFloat\(form\.screen_time_daily_goal_hours,\s*0,\s*24,\s*0\)/);

console.log("ALL P2 FRONTEND REGRESSION TESTS PASSED!");
