#!/usr/bin/env node
/** 校验新 batch 与现有池无 hostname 冲突，并输出统计 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hostKey, isBlockedHost } from "./cn-blocked-hosts.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const hosts = new Set();
const ids = new Set();

function loadExisting(filesUnderTest) {
  const emb = fs.readFileSync(path.join(root, "src/lib/homeBrowseSitePoolData.ts"), "utf8");
  for (const m of emb.matchAll(/href:\s*"(https:[^"]+)"/g)) {
    hosts.add(hostKey(m[1]));
  }
  for (const p of existingBatches) {
    if (filesUnderTest.has(p)) continue;
    const j = JSON.parse(fs.readFileSync(p, "utf8"));
    for (const s of j.sites) {
      hosts.add(hostKey(s.href));
      ids.add(s.id);
    }
  }
}

function validateBatch(filePath) {
  const j = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const dup = [];
  const added = [];
  for (const s of j.sites) {
    if (!s.href.startsWith("https://")) {
      dup.push({ id: s.id, reason: "not https" });
      continue;
    }
    if (isBlockedHost(s.href)) {
      dup.push({ id: s.id, host: hostKey(s.href), reason: "blocked in CN" });
      continue;
    }
    const h = hostKey(s.href);
    if (hosts.has(h)) dup.push({ id: s.id, host: h, reason: "host exists" });
    else if (ids.has(s.id)) dup.push({ id: s.id, reason: "id exists" });
    else {
      hosts.add(h);
      ids.add(s.id);
      added.push(h);
    }
  }
  return { file: path.basename(filePath), added: added.length, dup };
}

const existingBatches = fs
        .readdirSync(path.join(root, "public/browse-sites"))
        .filter((f) => f.startsWith("batch-") && f.endsWith(".json"))
        .map((f) => path.join(root, "public/browse-sites", f))
        .sort();
const args = process.argv.slice(2);
const files = args.length ? args.map((file) => path.resolve(file)) : existingBatches;
loadExisting(new Set(files));
console.log("Existing hosts:", hosts.size);

let totalNew = 0;
for (const f of files) {
  const r = validateBatch(f);
  if (r.dup.length) {
    console.error("Duplicates in", r.file, r.dup.slice(0, 10));
    process.exitCode = 1;
  } else {
    console.log(r.file, "+", r.added, "hosts");
    totalNew += r.added;
  }
}
console.log("Total pool hosts:", hosts.size);
