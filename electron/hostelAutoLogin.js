const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const https = require("https");
const path = require("path");
const { execFile } = require("child_process");

const DEFAULT_HOSTEL_SSID = "BOYS HOSTEL 2";
const DEFAULT_LOGIN_URL = "http://10.11.100.1/login";
const DEFAULT_CONNECTIVITY_URL = "http://www.msftconnecttest.com/connecttest.txt";
const EXPECTED_CONNECTIVITY_TEXT = "Microsoft Connect Test";
const CHECK_INTERVAL_MS = 60 * 1000;
const RECOVERY_INTERVAL_MS = 10 * 1000;
const CONNECT_RETRY_THROTTLE_MS = 20 * 1000;
const REQUEST_TIMEOUT_MS = 8 * 1000;
const MAX_CONSECUTIVE_FAILURES = 3;
const MAX_RESPONSE_BYTES = 256 * 1024;
const CONFIG_FILENAME = "hostel-login.json";

const CAPTCHA_PATTERNS = [
  /g-recaptcha/i,
  /h-captcha/i,
  /cf-turnstile/i,
  /class\s*=\s*["'][^"']*captcha/i,
  /name\s*=\s*["'][^"']*captcha/i,
  /src\s*=\s*["'][^"']*captcha/i,
];

const TLS_ERROR_CODES = new Set([
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
]);

function isTlsCertError(err) {
  if (!err) return false;
  if (TLS_ERROR_CODES.has(err.code)) return true;
  return /certificate|self[- ]signed|unable to verify/i.test(String(err.message || ""));
}

/**
 * Decode a JavaScript single- or double-quoted string literal (octal \NNN, hex \xNN, standard escapes)
 * into raw byte values. Crucial for MikroTik RouterOS CHAP-MD5 challenge bytes.
 */
function decodeJsLiteralToBytes(literal) {
  const bytes = [];
  for (let i = 0; i < literal.length; i++) {
    const ch = literal[i];
    if (ch === "\\" && i + 1 < literal.length) {
      const next = literal[i + 1];
      if (next >= "0" && next <= "7") {
        let oct = next;
        let j = i + 2;
        while (j < literal.length && oct.length < 3 && literal[j] >= "0" && literal[j] <= "7") {
          oct += literal[j];
          j++;
        }
        bytes.push(parseInt(oct, 8) & 0xff);
        i = j - 1;
        continue;
      }
      if (next === "x" && i + 3 < literal.length && /^[0-9a-fA-F]{2}$/.test(literal.slice(i + 2, i + 4))) {
        bytes.push(parseInt(literal.slice(i + 2, i + 4), 16));
        i += 3;
        continue;
      }
      const escapes = { n: 10, r: 13, t: 9, "\\": 92, "'": 39, '"': 34, b: 8, f: 12 };
      if (next in escapes) {
        bytes.push(escapes[next]);
        i += 1;
        continue;
      }
    }
    bytes.push(literal.charCodeAt(i) & 0xff);
  }
  return Buffer.from(bytes);
}

/**
 * Parse MikroTik RouterOS CHAP-MD5 parameters from `/login` HTML if present.
 * Matches: hexMD5('<chap-id>' + document.login.password.value + '<chap-challenge>')
 */
function extractMikrotikChapChallenge(html) {
  if (typeof html !== "string" || !html) return null;
  const re =
    /hexMD5\(\s*(['"])((?:\\.|(?!\1).)*)\1\s*\+\s*document\.[A-Za-z0-9_$.]+\.value\s*\+\s*(['"])((?:\\.|(?!\3).)*)\3\s*\)/i;
  const match = re.exec(html);
  if (!match) return null;
  return {
    chapId: decodeJsLiteralToBytes(match[2]),
    chapChallenge: decodeJsLiteralToBytes(match[4]),
  };
}

function computeChapMd5(password, chapId, chapChallenge) {
  const hash = crypto.createHash("md5");
  hash.update(chapId);
  hash.update(Buffer.from(String(password), "utf8"));
  hash.update(chapChallenge);
  return hash.digest("hex");
}

function detectCaptcha(html) {
  if (typeof html !== "string" || !html) return false;
  return CAPTCHA_PATTERNS.some((re) => re.test(html));
}

function extractHiddenFormFields(html) {
  const fields = {};
  if (typeof html !== "string" || !html) return fields;
  const sendinMatch = /<form[^>]*name\s*=\s*["']?sendin["']?[^>]*>([\s\S]*?)<\/form>/i.exec(html);
  const block = sendinMatch ? sendinMatch[1] : html;
  const inputRe = /<input\b[^>]*>/gi;
  let m;
  while ((m = inputRe.exec(block)) !== null) {
    const tag = m[0];
    const typeMatch = /type\s*=\s*["']?([^"'\s>]+)/i.exec(tag);
    if (!typeMatch || typeMatch[1].toLowerCase() !== "hidden") continue;
    const nameMatch = /name\s*=\s*["']?([^"'\s>]+)/i.exec(tag);
    if (!nameMatch) continue;
    const name = nameMatch[1];
    if (name === "username" || name === "password") continue;
    const valMatch = /value\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    fields[name] = valMatch ? (valMatch[1] ?? valMatch[2] ?? valMatch[3] ?? "") : "";
  }
  return fields;
}

function extractMikrotikError(html) {
  if (typeof html !== "string" || !html) return "";
  // Common MikroTik RouterOS inline error markers
  const m =
    /invalid username or password|simultaneous session limit|no valid profile|user .* not found|radius server is not responding|chap (?:error|authentication failed|failed)|login failed|wrong password/i.exec(
      html
    );
  if (m) {
    if (/invalid username or password|wrong password/i.test(m[0])) {
      return "Invalid username or password. Please check your credentials.";
    }
    if (/simultaneous session/i.test(m[0])) {
      return "Maximum simultaneous sessions reached for this account.";
    }
    if (/radius server/i.test(m[0])) {
      return "Portal authentication server (RADIUS) is not responding.";
    }
    return "Portal rejected login. Please check your username and password.";
  }
  return "";
}

function parseWindowsSsid(stdout) {
  if (typeof stdout !== "string" || !stdout) return "";
  for (const line of stdout.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    // Strictly match "ssid", never "bssid"
    if (key === "ssid") {
      return line.slice(idx + 1).trim();
    }
  }
  return "";
}

function parseAllowedSsids(raw) {
  if (typeof raw !== "string") return [];
  const seen = new Set();
  const out = [];
  for (const part of raw.split(",")) {
    const cleaned = part.trim().slice(0, 64);
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

function validateLoginUrl(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname) return null;
    return u.toString();
  } catch {
    return null;
  }
}

function parseAvailableSsids(stdout) {
  if (typeof stdout !== "string" || !stdout) return [];
  const seen = new Set();
  const out = [];
  for (const line of stdout.split(/\r?\n/)) {
    // Matches lines like "SSID 1 : BOYS HOSTEL 2" while strictly ignoring "BSSID 1 : ..."
    const m = /^\s*SSID\s+\d+\s*:\s*(.+?)\s*$/i.exec(line);
    if (!m) continue;
    const name = m[1].trim();
    if (name && !seen.has(name)) {
      seen.add(name);
      out.push(name);
    }
  }
  return out;
}

const UNREACHABLE_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EPIPE",
]);

function isUnreachableError(err) {
  if (!err) return false;
  if (UNREACHABLE_ERROR_CODES.has(err.code)) return true;
  return /timed out|econnrefused|enetunreach|ehostunreach|enotfound|socket hang up/i.test(String(err.message || ""));
}

function defaultReadCurrentSsid() {
  return new Promise((resolve) => {
    if (process.platform !== "win32") {
      return resolve("");
    }
    execFile(
      "netsh",
      ["wlan", "show", "interfaces"],
      { timeout: 3000, windowsHide: true },
      (err, stdout) => {
        if (err) return resolve("");
        resolve(parseWindowsSsid(stdout));
      }
    );
  });
}

function defaultScanAvailableSsids() {
  return new Promise((resolve) => {
    if (process.platform !== "win32") {
      return resolve([]);
    }
    execFile(
      "netsh",
      ["wlan", "show", "networks"],
      { timeout: 4000, windowsHide: true },
      (err, stdout) => {
        if (err) return resolve([]);
        resolve(parseAvailableSsids(stdout));
      }
    );
  });
}

function defaultConnectToSsid(targetSsid) {
  return new Promise((resolve) => {
    const clean = String(targetSsid || "").trim();
    if (process.platform !== "win32" || !clean) {
      return resolve(false);
    }
    // Uses the student's existing saved Windows Wi-Fi profile; safe execFile (no shell interpolation).
    execFile(
      "netsh",
      ["wlan", "connect", `name=${clean}`],
      { timeout: 5000, windowsHide: true },
      (err) => {
        resolve(!err);
      }
    );
  });
}

/**
 * Single HTTP(S) request helper.
 * SECURITY: Never disables TLS certificate verification (default rejectUnauthorized: true).
 */
function defaultHttpRequest({
  url,
  method = "GET",
  headers = {},
  body = null,
  timeoutMs = REQUEST_TIMEOUT_MS,
  followRedirects = 3,
}) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return reject(new Error("Invalid URL."));
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return reject(new Error("Only HTTP/HTTPS URLs are supported."));
    }
    const client = parsed.protocol === "https:" ? https : http;
    const reqHeaders = { ...headers };
    let payloadBuf = null;
    if (body !== null && body !== undefined) {
      payloadBuf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), "utf8");
      reqHeaders["Content-Length"] = String(payloadBuf.length);
    }

    const req = client.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || undefined,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        timeout: timeoutMs,
        headers: reqHeaders,
      },
      (res) => {
        const statusCode = res.statusCode || 0;
        const location = res.headers.location || "";
        const setCookies = Array.isArray(res.headers["set-cookie"])
          ? res.headers["set-cookie"].map((c) => c.split(";")[0]).filter(Boolean)
          : [];

        const jar = new Map();
        for (const c of [...String(headers.Cookie || "").split("; "), ...setCookies]) {
          if (c) jar.set(c.split("=")[0], c);
        }
        const allCookies = [...jar.values()];

        if (followRedirects > 0 && [301, 302, 303, 307, 308].includes(statusCode) && location) {
          res.resume();
          let nextUrl;
          try {
            nextUrl = new URL(location, url).toString();
          } catch {
            return resolve({ statusCode, headers: res.headers, body: "", location, cookies: setCookies });
          }
          const nextHeaders = { ...headers };
          const keep = statusCode === 307 || statusCode === 308;
          const sameHost = new URL(nextUrl).hostname === parsed.hostname;
          // Never forward the login body or session cookies to a different host.
          if (!sameHost && keep && body != null) {
            return resolve({ statusCode, headers: res.headers, body: "", location, cookies: allCookies });
          }
          if (!keep) delete nextHeaders["Content-Type"];
          if (sameHost && allCookies.length) nextHeaders.Cookie = allCookies.join("; ");
          else delete nextHeaders.Cookie;
          return defaultHttpRequest({
            url: nextUrl,
            method: statusCode === 307 || statusCode === 308 ? method : "GET",
            headers: nextHeaders,
            body: statusCode === 307 || statusCode === 308 ? body : null,
            timeoutMs,
            followRedirects: followRedirects - 1,
          })
            .then((finalRes) => resolve({ ...finalRes, redirectLocation: location }))
            .catch(reject);
        }

        const chunks = [];
        let total = 0;
        res.on("data", (chunk) => {
          total += chunk.length;
          if (total <= MAX_RESPONSE_BYTES) {
            chunks.push(chunk);
          }
        });
        res.on("error", reject);
        res.on("aborted", () => reject(Object.assign(new Error("Connection reset."), { code: "ECONNRESET" })));
        res.on("end", () => {
          resolve({
            statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
            location,
            cookies: allCookies,
            truncated: total > MAX_RESPONSE_BYTES,
          });
        });
      }
    );

    req.on("timeout", () => req.destroy(new Error("Request timed out.")));
    req.on("error", reject);
    if (payloadBuf) req.write(payloadBuf);
    req.end();
  });
}

function atomicWriteJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function createHostelAutoLogin({
  dataDir,
  safeStorage,
  ssid = DEFAULT_HOSTEL_SSID,
  loginUrl = DEFAULT_LOGIN_URL,
  connectivityUrl = DEFAULT_CONNECTIVITY_URL,
  checkIntervalMs = CHECK_INTERVAL_MS,
  recoveryIntervalMs = RECOVERY_INTERVAL_MS,
  connectRetryThrottleMs = CONNECT_RETRY_THROTTLE_MS,
  readCurrentSsid = defaultReadCurrentSsid,
  scanAvailableSsids = defaultScanAvailableSsids,
  connectToSsid = defaultConnectToSsid,
  httpRequest = defaultHttpRequest,
  onStateChange = null,
  onNotify = null,
  log = null,
  random = Math.random,
}) {
  const configPath = path.join(dataDir, CONFIG_FILENAME);

  let persisted = loadPersisted();
  let timer = null;
  let running = false;
  let suspended = false;
  let inFlight = false;
  let lastConnectAttemptAt = 0;
  let nextDelayMs = checkIntervalMs;

  // Runtime-only status (never stores password)
  let status = persisted.enabled ? "Connected" : "Disabled"; // Disabled | Connected | Waiting for Wi-Fi | Logging in | Failed
  let lastLoginAt = persisted.lastLoginAt || null;
  let lastCheckAt = null;
  let lastError = null;
  let failureCount = 0;
  let pausedByFailures = false;
  let captchaDetected = false;
  let currentSsid = "";
  let recoveryState = "DISCONNECTED";
  let attempt = 0;
  let lastLogKey = "";

  function backoffMs() {
    const base = Math.min(5000, recoveryIntervalMs);
    const delay = Math.min(60000, base * 2 ** Math.min(attempt++, 6));
    return Math.round(delay * (0.85 + random() * 0.15));
  }

  // Diagnostics: fixed fields only, never credentials, cookies or response bodies.
  function phase(state, info = {}) {
    recoveryState = state;
    const key = JSON.stringify([state, currentSsid, info]);
    if (key === lastLogKey) return;
    lastLogKey = key;
    const entry = { time: new Date().toISOString(), state, ssid: currentSsid, ...info };
    try {
      if (log) return log(entry);
      const file = path.join(dataDir, "hostel-recovery.log");
      if (fs.existsSync(file) && fs.statSync(file).size > 512 * 1024) fs.renameSync(file, `${file}.1`);
      fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
    } catch {
      // logging must never break recovery
    }
  }

  // Network/portal trouble: retry forever with backoff, never count toward the password lockout.
  function temporaryError(msg, category) {
    setStatus("Failed", msg);
    phase("TEMPORARY_ERROR", { category });
    return { ok: false, temporary: true, error: msg };
  }

  function isEncryptionAvailable() {
    try {
      return Boolean(safeStorage && safeStorage.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  function loadPersisted() {
    const raw = readJsonSafe(configPath);
    if (!raw || typeof raw !== "object") {
      return {
        enabled: false,
        ssid,
        loginUrl,
        username: "",
        encryptedPassword: null,
        lastLoginAt: null,
      };
    }
    return {
      enabled: Boolean(raw.enabled),
      ssid: typeof raw.ssid === "string" && raw.ssid.trim() ? raw.ssid.trim() : ssid,
      loginUrl: typeof raw.loginUrl === "string" && raw.loginUrl.trim() ? raw.loginUrl.trim() : loginUrl,
      username: typeof raw.username === "string" ? raw.username.trim() : "",
      encryptedPassword: typeof raw.encryptedPassword === "string" && raw.encryptedPassword ? raw.encryptedPassword : null,
      lastLoginAt: typeof raw.lastLoginAt === "string" ? raw.lastLoginAt : null,
    };
  }

  function savePersisted() {
    atomicWriteJson(configPath, {
      enabled: Boolean(persisted.enabled),
      ssid: persisted.ssid,
      loginUrl: persisted.loginUrl,
      username: persisted.username,
      encryptedPassword: persisted.encryptedPassword,
      lastLoginAt: persisted.lastLoginAt,
    });
  }

  function decryptPassword() {
    if (!persisted.encryptedPassword) return null;
    if (!isEncryptionAvailable()) {
      throw new Error("Secure OS credential storage is unavailable on this system.");
    }
    const buf = Buffer.from(persisted.encryptedPassword, "base64");
    return safeStorage.decryptString(buf);
  }

  function getState() {
    // SECURITY: Never include decrypted or encrypted password in renderer-facing state!
    return {
      enabled: Boolean(persisted.enabled),
      ssid: persisted.ssid,
      loginUrl: persisted.loginUrl,
      username: persisted.username,
      hasSavedPassword: Boolean(persisted.encryptedPassword),
      encryptionAvailable: isEncryptionAvailable(),
      status,
      lastLoginAt,
      lastCheckAt,
      lastError,
      failureCount,
      maxFailures: MAX_CONSECUTIVE_FAILURES,
      pausedByFailures,
      captchaDetected,
      currentSsid,
      recoveryState,
    };
  }

  function emitState() {
    onStateChange?.(getState());
  }

  function setStatus(nextStatus, errMsg = null) {
    status = nextStatus;
    lastError = errMsg;
    emitState();
  }

  async function checkInternetConnected() {
    try {
      const res = await httpRequest({
        url: connectivityUrl,
        method: "GET",
        headers: {
          "Cache-Control": "no-cache",
          Pragma: "no-cache",
          "User-Agent": "NetTrack-HostelLogin/1.0",
        },
        timeoutMs: 6000,
        followRedirects: 0,
      });
      if (res.statusCode === 200 && res.body.trim() === EXPECTED_CONNECTIVITY_TEXT) {
        return { connected: true, certError: null };
      }
      return { connected: false, certError: null };
    } catch (err) {
      if (isTlsCertError(err)) {
        return { connected: false, certError: err.message || "TLS certificate verification failed." };
      }
      return { connected: false, certError: null };
    }
  }

  function recordFailure(msg) {
    failureCount += 1;
    if (failureCount >= MAX_CONSECUTIVE_FAILURES) {
      pausedByFailures = true;
      setStatus("Failed", `${msg} Auto-login paused after ${MAX_CONSECUTIVE_FAILURES} failed attempts.`);
      onNotify?.({
        title: "Hostel Wi-Fi Login Failed",
        body: `Could not log into ${persisted.ssid} after ${MAX_CONSECUTIVE_FAILURES} attempts. Please check your password in NetTrack Settings.`,
      });
    } else {
      setStatus("Failed", msg);
    }
  }

  async function performPortalLogin({ isManualTest = false } = {}) {
    if (!persisted.username || !persisted.encryptedPassword) {
      setStatus("Failed", "Enter your username and password in Settings first.");
      return { ok: false, error: lastError };
    }

    let password;
    try {
      password = decryptPassword();
    } catch (err) {
      setStatus("Failed", err.message || "Could not decrypt saved password.");
      return { ok: false, error: lastError };
    }

    setStatus("Logging in", null);
    phase("AUTHENTICATING");
    captchaDetected = false;

    try {
      // Step 1: Fetch /login to check CAPTCHA, hidden fields (dst, popup), cookies, and MikroTik CHAP challenge
      const pageRes = await httpRequest({
        url: persisted.loginUrl,
        method: "GET",
        headers: {
          "Cache-Control": "no-cache",
          Pragma: "no-cache",
          "User-Agent": "NetTrack-HostelLogin/1.0",
        },
        followRedirects: 2,
      });

      if (detectCaptcha(pageRes.body)) {
        captchaDetected = true;
        pausedByFailures = true;
        const msg = "Portal requires a CAPTCHA. NetTrack stopped instead of attempting to bypass it.";
        setStatus("Failed", msg);
        onNotify?.({
          title: "Hostel Wi-Fi Requires CAPTCHA",
          body: `Please log into ${persisted.ssid} manually in your browser.`,
        });
        return { ok: false, captcha: true, error: msg };
      }

      // Already authenticated (redirected directly to MikroTik status page)
      if (/mikrotik hotspot\s*>\s*status/i.test(pageRes.body)) {
        const verified = await checkInternetConnected();
        if (verified.connected) {
          failureCount = 0;
          pausedByFailures = false;
          setStatus("Connected", null);
          return { ok: true, alreadyConnected: true };
        }
      }

      const hiddenFields = extractHiddenFormFields(pageRes.body);
      const chap = extractMikrotikChapChallenge(pageRes.body);

      const formParams = new URLSearchParams();
      // Always preserve MikroTik sendin defaults (`dst=""`, `popup="true"`) plus any extra hidden inputs
      formParams.set("username", persisted.username);
      formParams.set("password", chap ? computeChapMd5(password, chap.chapId, chap.chapChallenge) : password);
      if (!("dst" in hiddenFields)) formParams.set("dst", "");
      if (!("popup" in hiddenFields)) formParams.set("popup", "true");
      for (const [k, v] of Object.entries(hiddenFields)) {
        formParams.set(k, v);
      }

      // Clear local reference promptly after building form body
      password = null;

      const postHeaders = {
        "Content-Type": "application/x-www-form-urlencoded",
        Origin: new URL(persisted.loginUrl).origin,
        Referer: persisted.loginUrl,
        "User-Agent": "NetTrack-HostelLogin/1.0",
      };
      if (pageRes.cookies && pageRes.cookies.length > 0) {
        postHeaders.Cookie = pageRes.cookies.join("; ");
      }

      // Step 2: Submit POST to http://10.11.100.1/login
      const postRes = await httpRequest({
        url: persisted.loginUrl,
        method: "POST",
        headers: postHeaders,
        body: formParams.toString(),
        followRedirects: 3,
      });

      if (detectCaptcha(postRes.body)) {
        captchaDetected = true;
        pausedByFailures = true;
        const msg = "Portal returned a CAPTCHA challenge. Please log in manually in your browser.";
        setStatus("Failed", msg);
        onNotify?.({
          title: "Hostel Wi-Fi Requires CAPTCHA",
          body: `Please log into ${persisted.ssid} manually in your browser.`,
        });
        return { ok: false, captcha: true, error: msg };
      }

      const portalErr = extractMikrotikError(postRes.body);
      if (portalErr) {
        if (/RADIUS|simultaneous/i.test(portalErr)) return temporaryError(portalErr, "portal_busy");
        phase("AUTHENTICATION_ERROR", { category: "rejected" });
        recordFailure(portalErr);
        return { ok: false, error: lastError };
      }

      // Step 3: Verify internet access is restored
      phase("VERIFYING_LOGIN");
      const postCheck = await checkInternetConnected();
      if (postCheck.connected) {
        failureCount = 0;
        pausedByFailures = false;
        lastLoginAt = new Date().toISOString();
        persisted.lastLoginAt = lastLoginAt;
        savePersisted();
        setStatus("Connected", null);
        return { ok: true, usedChap: Boolean(chap), lastLoginAt };
      }

      return temporaryError("Portal accepted the request but internet is not back yet. Retrying.", "no_internet_after_login");
    } catch (err) {
      if (isTlsCertError(err)) {
        const msg = `Certificate verification failed (${err.code || "TLS error"}). NetTrack keeps certificate checks enabled for security.`;
        temporaryError(msg, "tls");
        return { ok: false, certificateError: true, error: msg };
      }
      if (!isManualTest && isUnreachableError(err)) {
        setStatus("Waiting for Wi-Fi", null);
        phase("TEMPORARY_ERROR", { category: err.code || "timeout" });
        return { ok: false, unreachable: true, error: "Portal unreachable yet; waiting for router." };
      }
      return temporaryError(`Could not reach portal: ${err.message || "Network error"}`, err.code || "network");
    } finally {
      password = null;
    }
  }

  async function runCheckCycle() {
    if (inFlight) {
      scheduleNext(recoveryIntervalMs); // keep the loop alive if a manual test is running
      return getState();
    }
    if (!persisted.enabled || suspended || pausedByFailures) {
      return getState();
    }
    inFlight = true;
    try {
      lastCheckAt = new Date().toISOString();
      const conn = await checkInternetConnected();
      if (conn.connected) {
        failureCount = 0;
        attempt = 0;
        nextDelayMs = checkIntervalMs;
        phase("CONNECTED", { internet: true });
        if (status !== "Connected" || lastError !== null) {
          setStatus("Connected", null);
        } else {
          emitState();
        }
        return getState();
      }

      currentSsid = String((await readCurrentSsid()) || "").trim();
      const allowedSsids = parseAllowedSsids(persisted.ssid);

      if (!currentSsid) {
        // Disconnected from Wi-Fi (e.g., power cut / router off): switch to fast 10s scan
        // and reconnect via saved Windows profile as soon as a configured hostel SSID appears.
        nextDelayMs = backoffMs();
        setStatus("Waiting for Wi-Fi", null);
        phase("DISCONNECTED", { internet: false });
        if (allowedSsids.length > 0 && Date.now() - lastConnectAttemptAt >= connectRetryThrottleMs) {
          const available = await scanAvailableSsids();
          const matchedSsid = allowedSsids.find((s) => available.includes(s));
          if (matchedSsid) {
            lastConnectAttemptAt = Date.now();
            const accepted = await connectToSsid(matchedSsid);
            phase("CONNECTING_WIFI", { target: matchedSsid, accepted: Boolean(accepted) });
          }
        }
        return getState();
      }

      if (!allowedSsids.includes(currentSsid)) {
        // Connected to another Wi-Fi (e.g., Airtel / home router / hotspot) — stay calm at 60s and never touch credentials!
        nextDelayMs = checkIntervalMs;
        emitState();
        return getState();
      }

      if (!persisted.username || !persisted.encryptedPassword) {
        nextDelayMs = checkIntervalMs;
        setStatus("Failed", "Save your username and password to enable auto-login.");
        return getState();
      }

      phase("PORTAL_DETECTED", { internet: false });
      const loginRes = await performPortalLogin({ isManualTest: false });
      if (loginRes?.ok) {
        attempt = 0;
        nextDelayMs = checkIntervalMs;
        phase("CONNECTED", { auth: "success" });
      } else {
        nextDelayMs = backoffMs();
      }
      return getState();
    } finally {
      inFlight = false;
      scheduleNext(nextDelayMs);
    }
  }

  async function testLoginNow() {
    if (inFlight) {
      return { ok: false, error: "A login check is already running.", state: getState() };
    }
    inFlight = true;
    try {
      lastCheckAt = new Date().toISOString();
      // Manual test resets failure lockout so the user can retry after fixing their password
      failureCount = 0;
      pausedByFailures = false;
      captchaDetected = false;

      currentSsid = String((await readCurrentSsid()) || "").trim();
      const allowedSsids = parseAllowedSsids(persisted.ssid);
      if (currentSsid && !allowedSsids.includes(currentSsid)) {
        const msg = `Connected to "${currentSsid}", which is not in your hostel SSID list (${persisted.ssid}). Connect to your hostel Wi-Fi or update the SSID first.`;
        setStatus("Failed", msg);
        return { ok: false, error: msg, state: getState() };
      }

      const result = await performPortalLogin({ isManualTest: true });
      if (result?.ok) {
        nextDelayMs = checkIntervalMs;
      }
      return { ...result, state: getState() };
    } finally {
      inFlight = false;
      scheduleNext(nextDelayMs);
    }
  }

  async function detectCurrentSsid() {
    const detected = String((await readCurrentSsid()) || "").trim();
    currentSsid = detected;
    emitState();
    return { ok: Boolean(detected), ssid: detected, state: getState() };
  }

  function saveConfig(patch) {
    if (!patch || typeof patch !== "object") {
      return { ok: false, error: "Invalid settings payload.", state: getState() };
    }

    const nextEnabled = typeof patch.enabled === "boolean" ? patch.enabled : persisted.enabled;
    const nextUsername = typeof patch.username === "string" ? patch.username.trim().slice(0, 128) : persisted.username;
    const hasNewPassword = typeof patch.password === "string" && patch.password.length > 0;

    let nextSsid = persisted.ssid;
    if (typeof patch.ssid === "string") {
      const parsedSsids = parseAllowedSsids(patch.ssid);
      if (parsedSsids.length === 0) {
        return {
          ok: false,
          error: "Enter at least one hostel Wi-Fi SSID (for example: BOYS HOSTEL 2).",
          state: getState(),
        };
      }
      nextSsid = parsedSsids.join(", ");
    }

    let nextLoginUrl = persisted.loginUrl;
    if (typeof patch.loginUrl === "string") {
      const validated = validateLoginUrl(patch.loginUrl);
      if (!validated) {
        return {
          ok: false,
          error: "Portal Login URL must be a valid http:// or https:// URL.",
          state: getState(),
        };
      }
      nextLoginUrl = validated;
    }

    if (hasNewPassword) {
      if (!isEncryptionAvailable()) {
        return {
          ok: false,
          error: "Windows credential encryption (safeStorage) is unavailable. Password was NOT saved in plain text.",
          state: getState(),
        };
      }
      const encBuf = safeStorage.encryptString(patch.password);
      persisted.encryptedPassword = encBuf.toString("base64");
    }

    const configChanged =
      nextUsername !== persisted.username ||
      hasNewPassword ||
      nextSsid !== persisted.ssid ||
      nextLoginUrl !== persisted.loginUrl;

    persisted.enabled = nextEnabled;
    persisted.username = nextUsername;
    persisted.ssid = nextSsid;
    persisted.loginUrl = nextLoginUrl;
    savePersisted();

    if (configChanged || nextEnabled) {
      attempt = 0;
      lastConnectAttemptAt = 0;
      failureCount = 0;
      pausedByFailures = false;
      captchaDetected = false;
    }

    if (!persisted.enabled) {
      status = "Disabled";
      lastError = null;
      stop();
    } else {
      status = "Connected";
      lastError = null;
      start();
    }

    emitState();
    return { ok: true, state: getState() };
  }

  function deletePassword() {
    persisted.encryptedPassword = null;
    persisted.enabled = false;
    failureCount = 0;
    pausedByFailures = false;
    captchaDetected = false;
    status = "Disabled";
    lastError = null;
    savePersisted();
    stop();
    emitState();
    return { ok: true, state: getState() };
  }

  function scheduleNext(delayMs) {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!running || !persisted.enabled || suspended || pausedByFailures) {
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      runCheckCycle().catch(() => {});
    }, Math.max(500, Number(delayMs) || checkIntervalMs));
    if (typeof timer.unref === "function") timer.unref();
  }

  function start() {
    stop();
    if (!persisted.enabled || suspended) return;
    running = true;
    // Quick initial check on startup / enable / resume (2s) instead of waiting a full 60s
    scheduleNext(Math.min(2000, recoveryIntervalMs, checkIntervalMs));
  }

  function stop() {
    running = false;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function pause() {
    suspended = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function resume() {
    suspended = false;
    attempt = 0;
    lastConnectAttemptAt = 0;
    if (persisted.enabled) {
      start();
    }
  }

  return {
    getState,
    saveConfig,
    deletePassword,
    runCheckCycle,
    testLoginNow,
    detectCurrentSsid,
    start,
    stop,
    pause,
    resume,
  };
}

module.exports = {
  DEFAULT_HOSTEL_SSID,
  DEFAULT_LOGIN_URL,
  DEFAULT_CONNECTIVITY_URL,
  EXPECTED_CONNECTIVITY_TEXT,
  CHECK_INTERVAL_MS,
  RECOVERY_INTERVAL_MS,
  MAX_CONSECUTIVE_FAILURES,
  decodeJsLiteralToBytes,
  extractMikrotikChapChallenge,
  computeChapMd5,
  extractHiddenFormFields,
  detectCaptcha,
  parseWindowsSsid,
  parseAvailableSsids,
  parseAllowedSsids,
  validateLoginUrl,
  isTlsCertError,
  isUnreachableError,
  createHostelAutoLogin,
};
