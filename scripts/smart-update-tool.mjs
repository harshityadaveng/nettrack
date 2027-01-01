#!/usr/bin/env node
/**
 * Offline Ed25519 signing & verification CLI for NetTrack Smart Updates.
 *
 * Usage:
 *   node scripts/smart-update-tool.mjs keygen --out <dir-outside-repo>
 *   node scripts/smart-update-tool.mjs pack --dir <assets-dir> --key <private.pem> \
 *     --id ui-2026-12-28 --version 1.0.1 --min-app 1.0.13 --compat "1.0.*" \
 *     --base-url https://your-host.example/nettrack/1.0.1 \
 *     --notes "Refined widget glow and card contrast" --out <dist-hot-dir>
 *   node scripts/smart-update-tool.mjs verify --manifest <manifest.json> --pub <public.pem> --dir <assets-dir>
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const {
  manifestSigningPayload,
  sha256Hex,
  computePackageHash,
  verifyEd25519Signature,
  validateSafeRelativePath,
  validateCssSafety,
  validateSvgSafety,
  validateHotConfig,
  validateManifest,
} = require("../electron/updateCrypto.js");

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    }
  }
  return args;
}

function collectFiles(rootDir, currentDir = rootDir, acc = []) {
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(rootDir, full, acc);
    } else if (entry.isFile()) {
      const rel = path.relative(rootDir, full).replace(/\\/g, "/");
      acc.push({ rel, full });
    }
  }
  return acc;
}

function cmdKeygen(args) {
  const outDir = path.resolve(args.out || "./nettrack-keys-KEEP-OFFLINE");
  fs.mkdirSync(outDir, { recursive: true });
  const privPath = path.join(outDir, "private.pem");
  const pubPath = path.join(outDir, "public.pem");

  if (fs.existsSync(privPath) || fs.existsSync(pubPath)) {
    throw new Error(`Key files already exist in ${outDir}. Refusing to overwrite.`);
  }

  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

  fs.writeFileSync(privPath, privateKey, { mode: 0o600 });
  fs.writeFileSync(pubPath, publicKey, { mode: 0o644 });

  console.log(`Generated Ed25519 keypair in: ${outDir}`);
  console.log(`  Private key (NEVER commit or share): ${privPath}`);
  console.log(`  Public key (embed in electron/updateConfig.js): ${pubPath}`);
}

function cmdPack(args) {
  const required = ["dir", "key", "id", "version", "min-app", "base-url", "out"];
  for (const name of required) {
    if (!args[name]) throw new Error(`Missing required flag: --${name}`);
  }

  const srcDir = path.resolve(args.dir);
  const outDir = path.resolve(args.out);
  const privPem = fs.readFileSync(path.resolve(args.key), "utf8");
  const privKey = crypto.createPrivateKey(privPem);
  if (privKey.asymmetricKeyType !== "ed25519") {
    throw new Error("Private key must be Ed25519.");
  }

  const baseUrl = String(args["base-url"]).replace(/\/+$/, "");
  const allFiles = collectFiles(srcDir).sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  if (allFiles.length === 0) throw new Error(`No files found in ${srcDir}`);

  fs.mkdirSync(outDir, { recursive: true });
  const manifestFiles = [];

  for (const item of allFiles) {
    const pCheck = validateSafeRelativePath(item.rel);
    if (!pCheck.ok) throw new Error(pCheck.reason);

    const buf = fs.readFileSync(item.full);
    if (pCheck.ext === ".css") {
      const check = validateCssSafety(buf.toString("utf8"));
      if (!check.ok) throw new Error(`${pCheck.path}: ${check.reason}`);
    } else if (pCheck.ext === ".svg") {
      const check = validateSvgSafety(buf.toString("utf8"));
      if (!check.ok) throw new Error(`${pCheck.path}: ${check.reason}`);
    } else if (pCheck.ext === ".json" && pCheck.path === "config.json") {
      const check = validateHotConfig(JSON.parse(buf.toString("utf8")));
      if (!check.ok) throw new Error(`${pCheck.path}: ${check.reason}`);
    }

    const dest = path.join(outDir, pCheck.path);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);

    manifestFiles.push({
      path: pCheck.path,
      sha256: sha256Hex(buf),
      size: buf.length,
      url: `${baseUrl}/${pCheck.path}`,
    });
  }

  const packageHash = computePackageHash(manifestFiles);
  const compat = args.compat ? String(args.compat).split(",").map((s) => s.trim()).filter(Boolean) : [String(args["min-app"])];

  const manifest = {
    updateId: String(args.id),
    updateType: "minor",
    version: String(args.version),
    minAppVersion: String(args["min-app"]),
    compatibleAppVersions: compat.length === 1 ? compat[0] : compat,
    packageUrl: `${baseUrl}/manifest.json`,
    packageHash,
    releaseNotes: String(args.notes || ""),
    requiresRestart: !["false", "0", "no"].includes(String(args["requires-restart"] ?? "").trim().toLowerCase()) && Boolean(args["requires-restart"]),
    publishedAt: new Date().toISOString(),
    files: manifestFiles,
  };

  const payload = manifestSigningPayload(manifest);
  manifest.signature = crypto.sign(null, payload, privKey).toString("base64");

  const valid = validateManifest(manifest);
  if (!valid.ok) throw new Error(`Generated manifest failed validation: ${valid.reason}`);

  const manifestOut = path.join(outDir, "manifest.json");
  fs.writeFileSync(manifestOut, JSON.stringify(manifest, null, 2), "utf8");
  console.log(`Signed minor hot-update manifest written to: ${manifestOut}`);
  console.log(`  updateId    : ${manifest.updateId}`);
  console.log(`  version     : ${manifest.version}`);
  console.log(`  packageHash : ${manifest.packageHash}`);
  console.log(`  files       : ${manifest.files.length}`);
}

function cmdVerify(args) {
  if (!args.manifest || !args.pub) {
    throw new Error("Usage: verify --manifest <manifest.json> --pub <public.pem> [--dir <assets-dir>]");
  }
  const manifest = JSON.parse(fs.readFileSync(path.resolve(args.manifest), "utf8"));
  const pubPem = fs.readFileSync(path.resolve(args.pub), "utf8");

  const schemaCheck = validateManifest(manifest);
  if (!schemaCheck.ok) throw new Error(`Schema invalid: ${schemaCheck.reason}`);

  const sigCheck = verifyEd25519Signature(manifest, pubPem);
  if (!sigCheck.ok) throw new Error(`Signature invalid: ${sigCheck.reason}`);

  if (args.dir && manifest.updateType === "minor") {
    const dir = path.resolve(args.dir);
    for (const f of manifest.files) {
      const full = path.join(dir, f.path);
      if (!fs.existsSync(full)) throw new Error(`Missing file: ${full}`);
      const buf = fs.readFileSync(full);
      const actual = sha256Hex(buf);
      if (actual !== f.sha256.toLowerCase()) throw new Error(`Hash mismatch for ${f.path}`);
    }
  }
  console.log(`VALID: ${manifest.updateId} (${manifest.updateType} v${manifest.version})`);
}

try {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  if (cmd === "keygen") cmdKeygen(args);
  else if (cmd === "pack") cmdPack(args);
  else if (cmd === "verify") cmdVerify(args);
  else {
    console.log("Commands: keygen | pack | verify");
    process.exit(cmd ? 2 : 0);
  }
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
