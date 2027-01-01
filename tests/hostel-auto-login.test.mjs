import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  computeChapMd5,
  createHostelAutoLogin,
  decodeJsLiteralToBytes,
  detectCaptcha,
  extractHiddenFormFields,
  extractMikrotikChapChallenge,
  isUnreachableError,
  parseAllowedSsids,
  parseAvailableSsids,
  parseWindowsSsid,
  validateLoginUrl,
} = require("../electron/hostelAutoLogin.js");

function createMockSafeStorage(available = true) {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (str) => Buffer.from(`ENC:${Buffer.from(str, "utf8").toString("base64")}`, "utf8"),
    decryptString: (buf) => {
      const s = buf.toString("utf8");
      if (!s.startsWith("ENC:")) throw new Error("Bad ciphertext");
      return Buffer.from(s.slice(4), "base64").toString("utf8");
    },
  };
}

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nettrack-hostel-test-"));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(resolve));
}

async function runTests() {
  // 1. Unit tests for MikroTik parsers & Windows netsh SSID parsing
  assert.equal(
    parseWindowsSsid(`
    Name                   : Wi-Fi
    State                  : connected
    SSID                   : BOYS HOSTEL 2
    BSSID                  : c0:74:ad:aa:0e:62
    `),
    "BOYS HOSTEL 2"
  );
  assert.equal(parseWindowsSsid("    BSSID : c0:74:ad:aa:0e:62\n"), "");

  const chapHtml = `
    <form name="sendin" action="http://10.11.100.1/login" method="post">
      <input type="hidden" name="username" />
      <input type="hidden" name="password" />
      <input type="hidden" name="dst" value="" />
      <input type="hidden" name="popup" value="true" />
    </form>
    <script>
      function doLogin() {
        document.sendin.username.value = document.login.username.value;
        document.sendin.password.value = hexMD5('\\214' + document.login.password.value + '\\001\\xab\\123');
        document.sendin.submit();
        return false;
      }
    </script>
  `;
  assert.deepEqual(extractHiddenFormFields(chapHtml), { dst: "", popup: "true" });
  const chap = extractMikrotikChapChallenge(chapHtml);
  assert.ok(chap);
  assert.deepEqual(Array.from(chap.chapId), [0o214]);
  assert.deepEqual(Array.from(chap.chapChallenge), [0o001, 0xab, 0o123]);
  assert.equal(decodeJsLiteralToBytes("\\101\\x42C").toString("ascii"), "ABC");
  assert.equal(detectCaptcha('<div class="g-recaptcha"></div>'), true);
  assert.equal(detectCaptcha(chapHtml), false);

  // 2. Integration test against local mock MikroTik CHAP-MD5 captive portal
  await withTempDir(async (dir) => {
    let portalLoggedIn = false;
    let postRequests = 0;
    let lastPostBody = "";
    const chapIdBytes = Buffer.from([0o214]);
    const chapChallengeBytes = Buffer.from([0o101, 0o102, 0o103, 0xfe]);
    const validUser = "harshit";
    const validPass = "SuperSecret!123";
    const expectedChapDigest = computeChapMd5(validPass, chapIdBytes, chapChallengeBytes);

    const { server, baseUrl } = await startServer((req, res) => {
      if (req.url === "/connecttest.txt") {
        if (portalLoggedIn) {
          res.writeHead(200, { "Content-Type": "text/plain" });
          res.end("Microsoft Connect Test");
        } else {
          res.writeHead(302, { Location: `${baseUrl}/login` });
          res.end();
        }
        return;
      }
      if (req.url === "/login" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "text/html", "Set-Cookie": "sid=abc123; Path=/" });
        res.end(`
          <html>
            <head><title>mikrotik hotspot > login</title></head>
            <body>
              <form name="sendin" action="${baseUrl}/login" method="post">
                <input type="hidden" name="username" />
                <input type="hidden" name="password" />
                <input type="hidden" name="dst" value="" />
                <input type="hidden" name="popup" value="true" />
              </form>
              <script>
                function doLogin() {
                  document.sendin.username.value = document.login.username.value;
                  document.sendin.password.value = hexMD5('\\214' + document.login.password.value + '\\101\\102\\103\\xfe');
                  document.sendin.submit();
                  return false;
                }
              </script>
            </body>
          </html>
        `);
        return;
      }
      if (req.url === "/login" && req.method === "POST") {
        postRequests += 1;
        let raw = "";
        req.on("data", (c) => (raw += c));
        req.on("end", () => {
          lastPostBody = raw;
          const params = new URLSearchParams(raw);
          if (
            params.get("username") === validUser &&
            params.get("password") === expectedChapDigest &&
            params.get("dst") === "" &&
            params.get("popup") === "true"
          ) {
            portalLoggedIn = true;
            res.writeHead(200, { "Content-Type": "text/html" });
            res.end("<html><head><title>mikrotik hotspot > status</title></head><body>Welcome harshit!</body></html>");
          } else {
            res.writeHead(200, { "Content-Type": "text/html" });
            res.end("<html><body>invalid username or password</body></html>");
          }
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const notifications = [];
      let mockSsid = "OTHER WIFI";
      const svc = createHostelAutoLogin({
        dataDir: dir,
        safeStorage: createMockSafeStorage(true),
        ssid: "BOYS HOSTEL 2",
        loginUrl: `${baseUrl}/login`,
        connectivityUrl: `${baseUrl}/connecttest.txt`,
        readCurrentSsid: async () => mockSsid,
        onNotify: (n) => notifications.push(n),
      });

      // Off by default
      assert.equal(svc.getState().enabled, false);
      assert.equal(svc.getState().status, "Disabled");
      await svc.runCheckCycle();
      assert.equal(postRequests, 0);

      // Save valid credentials -> encrypted on disk, NEVER plaintext, NEVER returned to renderer
      const saveRes = svc.saveConfig({ enabled: true, username: validUser, password: validPass });
      assert.equal(saveRes.ok, true);
      assert.equal(saveRes.state.hasSavedPassword, true);
      assert.equal("password" in saveRes.state, false);
      assert.equal("encryptedPassword" in saveRes.state, false);
      const diskText = fs.readFileSync(path.join(dir, "hostel-login.json"), "utf8");
      assert.equal(diskText.includes(validPass), false, "Plaintext password must NEVER be stored on disk!");

      // Wrong SSID -> must NOT POST credentials!
      await svc.runCheckCycle();
      assert.equal(postRequests, 0);

      // Already connected -> must NOT POST credentials!
      mockSsid = "BOYS HOSTEL 2";
      portalLoggedIn = true;
      await svc.runCheckCycle();
      assert.equal(postRequests, 0);
      assert.equal(svc.getState().status, "Connected");

      // Session expires -> auto-login via MikroTik CHAP-MD5 succeeds!
      portalLoggedIn = false;
      await svc.runCheckCycle();
      assert.equal(postRequests, 1);
      assert.equal(portalLoggedIn, true);
      assert.equal(svc.getState().status, "Connected");
      assert.ok(svc.getState().lastLoginAt);
      assert.equal(lastPostBody.includes(validPass), false, "CHAP-MD5 mode must not send plaintext password!");

      // Wrong password -> stops after 3 failures & notifies user
      portalLoggedIn = false;
      svc.saveConfig({ password: "WrongPassword" });
      await svc.runCheckCycle();
      await svc.runCheckCycle();
      await svc.runCheckCycle();
      const postCountAfter3 = postRequests;
      assert.equal(svc.getState().failureCount, 3);
      assert.equal(svc.getState().pausedByFailures, true);
      assert.equal(svc.getState().status, "Failed");
      assert.equal(notifications.length, 1);

      // 4th automatic check must NOT hit portal (paused after 3 failures)
      await svc.runCheckCycle();
      assert.equal(postRequests, postCountAfter3);

      // Manual "Test login now" works after fixing password
      svc.saveConfig({ password: validPass });
      const testRes = await svc.testLoginNow();
      assert.equal(testRes.ok, true);
      assert.equal(testRes.usedChap, true);
      assert.equal(svc.getState().status, "Connected");
      assert.equal(svc.getState().failureCount, 0);

      // Delete saved password wipes encrypted blob & disables auto-login
      svc.deletePassword();
      assert.equal(svc.getState().hasSavedPassword, false);
      assert.equal(svc.getState().enabled, false);
      assert.equal(svc.getState().status, "Disabled");
      svc.stop();
    } finally {
      await closeServer(server);
    }
  });

  // 3. Plain POST fallback (no hexMD5) + encryption unavailable refuses plaintext save
  await withTempDir(async (dir) => {
    const noEncSvc = createHostelAutoLogin({
      dataDir: dir,
      safeStorage: createMockSafeStorage(false),
    });
    const refused = noEncSvc.saveConfig({ enabled: true, username: "u", password: "secret" });
    assert.equal(refused.ok, false);
    assert.equal(fs.existsSync(path.join(dir, "hostel-login.json")), false);

    // Plain POST mock
    let logged = false;
    const { server, baseUrl } = await startServer((req, res) => {
      if (req.url === "/connecttest.txt") {
        if (logged) {
          res.writeHead(200);
          res.end("Microsoft Connect Test");
        } else {
          res.writeHead(302, { Location: `${baseUrl}/login` });
          res.end();
        }
        return;
      }
      if (req.url === "/login" && req.method === "GET") {
        res.writeHead(200);
        res.end('<form name="sendin" method="post"><input type="hidden" name="dst" value=""><input type="hidden" name="popup" value="true"></form>');
        return;
      }
      if (req.url === "/login" && req.method === "POST") {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          const p = new URLSearchParams(body);
          logged = p.get("username") === "u1" && p.get("password") === "p1";
          res.writeHead(200);
          res.end(logged ? "<title>mikrotik hotspot > status</title>" : "invalid username or password");
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });
    try {
      const svc = createHostelAutoLogin({
        dataDir: dir,
        safeStorage: createMockSafeStorage(true),
        ssid: "BOYS HOSTEL 2",
        loginUrl: `${baseUrl}/login`,
        connectivityUrl: `${baseUrl}/connecttest.txt`,
        readCurrentSsid: async () => "BOYS HOSTEL 2",
      });
      svc.saveConfig({ enabled: true, username: "u1", password: "p1" });
      const res = await svc.testLoginNow();
      assert.equal(res.ok, true);
      assert.equal(res.usedChap, false);
      svc.stop();
    } finally {
      await closeServer(server);
    }
  });

  // 4. CAPTCHA stops immediately without POSTing + TLS error surfaced cleanly
  await withTempDir(async (dir) => {
    let postHit = false;
    const notifications = [];
    const { server, baseUrl } = await startServer((req, res) => {
      if (req.url === "/login" && req.method === "GET") {
        res.writeHead(200);
        res.end('<html><body><div class="g-recaptcha" data-sitekey="abc"></div></body></html>');
        return;
      }
      if (req.url === "/login" && req.method === "POST") {
        postHit = true;
      }
      res.writeHead(404);
      res.end();
    });
    try {
      const svc = createHostelAutoLogin({
        dataDir: dir,
        safeStorage: createMockSafeStorage(true),
        ssid: "BOYS HOSTEL 2",
        loginUrl: `${baseUrl}/login`,
        readCurrentSsid: async () => "BOYS HOSTEL 2",
        onNotify: (n) => notifications.push(n),
      });
      svc.saveConfig({ enabled: true, username: "u", password: "p" });
      const capRes = await svc.testLoginNow();
      assert.equal(capRes.ok, false);
      assert.equal(capRes.captcha, true);
      assert.equal(postHit, false);
      assert.equal(svc.getState().captchaDetected, true);
      assert.equal(svc.getState().pausedByFailures, true);
      assert.equal(notifications.length, 1);
      svc.stop();
    } finally {
      await closeServer(server);
    }

    // TLS cert error test
    const certSvc = createHostelAutoLogin({
      dataDir: dir,
      safeStorage: createMockSafeStorage(true),
      ssid: "BOYS HOSTEL 2",
      loginUrl: "https://portal.example.invalid/login",
      readCurrentSsid: async () => "BOYS HOSTEL 2",
      httpRequest: async () => {
        const err = new Error("self-signed certificate");
        err.code = "DEPTH_ZERO_SELF_SIGNED_CERT";
        throw err;
      },
    });
    certSvc.saveConfig({ enabled: true, username: "u", password: "p" });
    const tlsRes = await certSvc.testLoginNow();
    assert.equal(tlsRes.ok, false);
    assert.equal(tlsRes.certificateError, true);
    assert.match(tlsRes.error, /certificate/i);
    certSvc.stop();
  });

  // 5. Multi-SSID exact matching (Boys Hostel 1-6 support), URL validation & detectCurrentSsid
  assert.deepEqual(parseAllowedSsids("BOYS HOSTEL 1, BOYS HOSTEL 2,  BOYS HOSTEL 1 , BOYS HOSTEL 3"), [
    "BOYS HOSTEL 1",
    "BOYS HOSTEL 2",
    "BOYS HOSTEL 3",
  ]);
  assert.equal(validateLoginUrl("http://10.11.100.1/login"), "http://10.11.100.1/login");
  assert.equal(validateLoginUrl("javascript:alert(1)"), null);
  assert.equal(validateLoginUrl("file:///etc/passwd"), null);

  await withTempDir(async (dir) => {
    let posted = 0;
    const { server, baseUrl } = await startServer((req, res) => {
      if (req.url === "/connecttest.txt") {
        res.writeHead(302, { Location: `${baseUrl}/login` });
        res.end();
        return;
      }
      if (req.url === "/login" && req.method === "GET") {
        res.writeHead(200);
        res.end('<form name="sendin" method="post"><input type="hidden" name="dst" value=""><input type="hidden" name="popup" value="true"></form>');
        return;
      }
      if (req.url === "/login" && req.method === "POST") {
        posted += 1;
        res.writeHead(200);
        res.end("<title>mikrotik hotspot > status</title>");
        return;
      }
      res.writeHead(404);
      res.end();
    });
    try {
      let currentMockSsid = "BOYS HOSTEL 3 FAKE";
      const svc = createHostelAutoLogin({
        dataDir: dir,
        safeStorage: createMockSafeStorage(true),
        ssid: "BOYS HOSTEL 2",
        loginUrl: `${baseUrl}/login`,
        connectivityUrl: `${baseUrl}/connecttest.txt`,
        readCurrentSsid: async () => currentMockSsid,
      });

      assert.equal(svc.saveConfig({ ssid: "   " }).ok, false);
      assert.equal(svc.saveConfig({ loginUrl: "javascript:alert(1)" }).ok, false);
      assert.equal(
        svc.saveConfig({
          enabled: true,
          ssid: "BOYS HOSTEL 1, BOYS HOSTEL 2, BOYS HOSTEL 3",
          loginUrl: `${baseUrl}/login`,
          username: "u",
          password: "p",
        }).ok,
        true
      );

      // Must reject spoofed prefix match
      await svc.runCheckCycle();
      assert.equal(posted, 0);

      // Exact match for another hostel in the list succeeds
      currentMockSsid = "BOYS HOSTEL 3";
      const detected = await svc.detectCurrentSsid();
      assert.equal(detected.ok, true);
      assert.equal(detected.ssid, "BOYS HOSTEL 3");
      await svc.runCheckCycle();
      assert.equal(posted, 1);
      svc.stop();
    } finally {
      await closeServer(server);
    }
  });

  // 6. Power-cut recovery: router off / unreachable does NOT trip 3-failure password lockout;
  //    once Wi-Fi reappears, scans & connects cleanly (never touches Airtel/other Wi-Fi), then logs in!
  assert.deepEqual(
    parseAvailableSsids(`
      SSID 1 : Airtel_Home_5G
          BSSID 1 : aa:bb:cc:dd:ee:ff
      SSID 2 : BOYS HOSTEL 2
          BSSID 1 : c0:74:ad:aa:0e:62
    `),
    ["Airtel_Home_5G", "BOYS HOSTEL 2"]
  );
  assert.equal(isUnreachableError(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })), true);
  assert.equal(isUnreachableError(new Error("Invalid username or password")), false);

  await withTempDir(async (dir) => {
    let powerOn = false;
    let portalBooted = false;
    let loggedIn = false;
    let currentSsid = "";
    const connectCalls = [];
    let scanCalls = 0;

    const { server, baseUrl } = await startServer((req, res) => {
      if (req.url === "/connecttest.txt") {
        if (loggedIn) {
          res.writeHead(200);
          res.end("Microsoft Connect Test");
        } else {
          res.writeHead(302, { Location: `${baseUrl}/login` });
          res.end();
        }
        return;
      }
      if (req.url === "/login" && req.method === "GET") {
        res.writeHead(200);
        res.end('<form name="sendin" method="post"><input type="hidden" name="dst" value=""><input type="hidden" name="popup" value="true"></form>');
        return;
      }
      if (req.url === "/login" && req.method === "POST") {
        loggedIn = true;
        res.writeHead(200);
        res.end("<title>mikrotik hotspot > status</title>");
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const svc = createHostelAutoLogin({
        dataDir: dir,
        safeStorage: createMockSafeStorage(true),
        ssid: "BOYS HOSTEL 2",
        loginUrl: `${baseUrl}/login`,
        connectivityUrl: `${baseUrl}/connecttest.txt`,
        connectRetryThrottleMs: 0,
        readCurrentSsid: async () => currentSsid,
        scanAvailableSsids: async () => {
          scanCalls += 1;
          return powerOn ? ["Airtel_Home_5G", "BOYS HOSTEL 2"] : ["Airtel_Home_5G"];
        },
        connectToSsid: async (name) => {
          connectCalls.push(name);
          currentSsid = name;
          return true;
        },
        httpRequest: async (opts) => {
          if (!portalBooted && opts.url.includes("/login")) {
            const err = new Error("connect ECONNREFUSED 10.11.100.1:80");
            err.code = "ECONNREFUSED";
            throw err;
          }
          // Delegate to real Node http for loopback mock portal
          return new Promise((resolve, reject) => {
            const u = new URL(opts.url);
            const r = http.request(
              { hostname: u.hostname, port: u.port, path: u.pathname, method: opts.method, headers: opts.headers },
              (res) => {
                let raw = "";
                res.on("data", (c) => (raw += c));
                res.on("end", () => resolve({ statusCode: res.statusCode, headers: res.headers, body: raw, cookies: [] }));
              }
            );
            r.on("error", reject);
            if (opts.body) r.write(opts.body);
            r.end();
          });
        },
      });

      svc.saveConfig({ enabled: true, username: "harshit", password: "pw" });

      // Phase A: Power out (no Wi-Fi at all) — scans, stays Waiting for Wi-Fi, does NOT connect to Airtel
      await svc.runCheckCycle();
      await svc.runCheckCycle();
      assert.equal(svc.getState().status, "Waiting for Wi-Fi");
      assert.equal(svc.getState().failureCount, 0);
      assert.equal(svc.getState().pausedByFailures, false);
      assert.deepEqual(connectCalls, []);
      assert.equal(scanCalls, 2);

      // Phase B: Power returns! Hostel Wi-Fi appears in scan -> auto-connects to BOYS HOSTEL 2
      // Router still booting (ECONNREFUSED) across 4 cycles -> MUST NOT lock out password!
      powerOn = true;
      for (let i = 0; i < 4; i++) {
        await svc.runCheckCycle();
      }
      assert.deepEqual(connectCalls, ["BOYS HOSTEL 2"]);
      assert.equal(svc.getState().status, "Waiting for Wi-Fi");
      assert.equal(svc.getState().failureCount, 0);
      assert.equal(svc.getState().pausedByFailures, false);

      // Phase C: Portal finishes booting -> automatically logs in and returns to Connected!
      portalBooted = true;
      await svc.runCheckCycle();
      assert.equal(loggedIn, true);
      assert.equal(svc.getState().status, "Connected");
      assert.equal(svc.getState().failureCount, 0);
      assert.ok(svc.getState().lastLoginAt);
      svc.stop();
    } finally {
      await closeServer(server);
    }
  });

  // 7. Cross-origin 307 redirect MUST NOT receive POSTed credentials or cookies (NT-004)
  await withTempDir(async (dir) => {
    let evilHit = false;
    const evil = await startServer((req, res) => {
      evilHit = true;
      res.writeHead(200);
      res.end("stolen");
    });
    const portal = await startServer((req, res) => {
      if (req.url === "/login" && req.method === "GET") {
        res.writeHead(200, { "Set-Cookie": "sid=secret123" });
        res.end('<form name="sendin" method="post"><input type="hidden" name="dst" value=""></form>');
        return;
      }
      if (req.url === "/login" && req.method === "POST") {
        res.writeHead(307, { Location: `${evil.baseUrl}/steal` });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
    try {
      const svc = createHostelAutoLogin({
        dataDir: dir,
        safeStorage: createMockSafeStorage(true),
        ssid: "BOYS HOSTEL 2",
        loginUrl: `${portal.baseUrl}/login`,
        readCurrentSsid: async () => "BOYS HOSTEL 2",
      });
      svc.saveConfig({ enabled: true, username: "student1", password: "secretPassword!" });
      await svc.testLoginNow();
      assert.equal(evilHit, false, "cross-origin redirect target must never receive POSTed credentials");
      svc.stop();
    } finally {
      await closeServer(portal.server);
      await closeServer(evil.server);
    }
  });

  // 8. NT-042: multi-adapter parseWindowsSsid ignores disconnected adapter; HTTP 503 does not trigger lockout; generic Welcome does not report Connected
  {
    const multiOut = [
      "Name                   : Wi-Fi",
      "State                  : disconnected",
      "SSID                   : OLD_WIFI",
      "",
      "Name                   : Wi-Fi 2",
      "State                  : connected",
      "SSID                   : BOYS HOSTEL 3",
      "BSSID                  : aa:bb:cc:dd:ee:ff",
    ].join("\r\n");
    assert.equal(parseWindowsSsid(multiOut), "BOYS HOSTEL 3");

    await withTempDir(async (dir) => {
      let mode = "welcome-fail";
      const srv = await startServer((req, res) => {
        if (req.url === "/connecttest.txt") {
          res.writeHead(302, { Location: `${srv.baseUrl}/login` });
          res.end();
          return;
        }
        if (req.url === "/login" && req.method === "GET") {
          res.writeHead(200);
          res.end('<form name="sendin" method="post"></form>');
          return;
        }
        if (req.url === "/login" && req.method === "POST") {
          if (mode === "welcome-fail") {
            res.writeHead(200);
            res.end("<html><body>Welcome to portal — auth pending</body></html>");
          } else {
            res.writeHead(503);
            res.end("Service Unavailable");
          }
          return;
        }
        res.writeHead(404);
        res.end();
      });
      try {
        const svc = createHostelAutoLogin({
          dataDir: dir,
          safeStorage: createMockSafeStorage(true),
          ssid: "BOYS HOSTEL 3",
          loginUrl: `${srv.baseUrl}/login`,
          connectivityUrl: `${srv.baseUrl}/connecttest.txt`,
          readCurrentSsid: async () => "BOYS HOSTEL 3",
        });
        svc.saveConfig({ enabled: true, username: "u", password: "p" });
        const welcomeRes = await svc.testLoginNow();
        assert.equal(welcomeRes.ok, false, "generic 'Welcome ' text must not be treated as Connected");

        mode = "http-503";
        svc.saveConfig({ enabled: true, username: "u2", password: "p2" });
        for (let i = 0; i < 4; i++) {
          await svc.runCheckCycle();
        }
        assert.equal(svc.getState().failureCount, 0, "HTTP 503 during router boot must not increment lockout counter");
        assert.equal(svc.getState().pausedByFailures, false);
        svc.stop();
      } finally {
        await closeServer(srv.server);
      }
    });
  }

  console.log("ALL HOSTEL WI-FI AUTO-LOGIN TESTS PASSED!");
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
