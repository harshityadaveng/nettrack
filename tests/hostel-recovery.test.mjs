import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const { createHostelAutoLogin } = createRequire(import.meta.url)("../electron/hostelAutoLogin.js");

function make() {
  const net = { mode: "down", online: false, logs: [] };
  const svc = createHostelAutoLogin({
    dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "nt-")),
    safeStorage: { isEncryptionAvailable: () => true, encryptString: (v) => Buffer.from(v), decryptString: String },
    readCurrentSsid: async () => "BOYS HOSTEL 2",
    log: (e) => net.logs.push(e),
    httpRequest: async ({ url, method }) => {
      if (url.includes("msftconnecttest")) return { statusCode: 200, body: net.online ? "Microsoft Connect Test" : "" };
      if (net.mode === "down") throw Object.assign(new Error("refused"), { code: "ECONNREFUSED" });
      if (method === "POST" && net.mode === "bad") return { statusCode: 200, body: "invalid username or password" };
      if (method === "POST" && net.mode === "ok") net.online = true;
      return { statusCode: 200, body: "<form></form>", cookies: [] };
    },
  });
  svc.saveConfig({ enabled: true, username: "u", password: "s3cret-pw" });
  svc.stop();
  return { svc, net };
}

test("outages never lock out; recovers when portal returns", async () => {
  const { svc, net } = make();
  for (const mode of ["down", "down", "down", "down", "slow", "slow", "slow", "slow"]) {
    net.mode = mode;
    await svc.runCheckCycle();
  }
  assert.equal(svc.getState().pausedByFailures, false);
  net.mode = "ok";
  await svc.runCheckCycle();
  assert.equal(svc.getState().recoveryState, "CONNECTED");
  assert.ok(!JSON.stringify(net.logs).includes("s3cret-pw"));
});

test("wrong password still pauses after 3 tries", async () => {
  const { svc, net } = make();
  net.mode = "bad";
  for (let i = 0; i < 4; i++) await svc.runCheckCycle();
  assert.equal(svc.getState().failureCount, 3);
  assert.equal(svc.getState().pausedByFailures, true);
});
