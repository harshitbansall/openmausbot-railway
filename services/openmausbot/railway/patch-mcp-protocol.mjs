import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Upstream's remote MCP client offers 2025-06-18 and then caps the session to
// that version even when the server negotiates 2025-11-25. OpenObserve accepts
// the handshake but rejects every follow-up that still says 2025-06-18. Offer
// 2025-11-25 and keep the version the server actually agreed to.
//
// The client lives in a hashed chunk now (index.js in older builds), so scan
// every bundle file instead of guessing a filename.
const OFFER = /(?<![A-Za-z0-9_])PROTOCOL_VERSION\s*=\s*"2025-06-18"/g;
const CAP = /(this\.protocolVersion)\s*=\s*(result\d*\.protocolVersion)\s*<=\s*PROTOCOL_VERSION\s*\?\s*\2\s*:\s*PROTOCOL_VERSION/g;
const PATCHED = /(?<![A-Za-z0-9_])PROTOCOL_VERSION\s*=\s*"2025-11-25"/;
const CAP_LEFT = /<=\s*PROTOCOL_VERSION/;

const base = (process.argv[2] ?? "/app/dist-server").replace(/\/$/, "");

function* bundleFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* bundleFiles(path);
    else if (entry.isFile() && /\.(?:js|mjs)$/u.test(entry.name)) yield path;
  }
}

const patched = [];
const already = [];
const failed = [];
const candidates = [];

for (const path of bundleFiles(base)) {
  const before = readFileSync(path, "utf8");
  if (!before.includes("2025-06-18") && !before.includes("PROTOCOL_VERSION")) continue;
  if (before.includes("2025-06-18") || before.includes("PROTOCOL_VERSION")) candidates.push(path);

  const after = before.replace(OFFER, 'PROTOCOL_VERSION="2025-11-25"').replace(CAP, "$1=$2");
  if (after === before) {
    if (PATCHED.test(before) && !CAP_LEFT.test(before)) already.push(path);
    continue;
  }
  if (!PATCHED.test(after)) {
    failed.push(`${path}: patch ran but 2025-11-25 is missing`);
    continue;
  }
  if (CAP_LEFT.test(after)) {
    failed.push(`${path}: negotiation cap is still present`);
    continue;
  }
  writeFileSync(path, after);
  patched.push(path);
}

if (failed.length) {
  throw new Error(`MCP protocol patch failed:\n${failed.join("\n")}`);
}

if (patched.length) {
  for (const path of patched) console.log(`Patched MCP protocol negotiation in ${path}`);
} else if (already.length) {
  for (const path of already) console.log(`MCP protocol already offers 2025-11-25 in ${path}`);
} else {
  throw new Error(
    `MCP protocol patch found no client to patch in ${base}. ` +
      `Files containing the version constants: ${candidates.slice(0, 8).join(", ") || "none"}`,
  );
}
