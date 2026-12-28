#!/usr/bin/env node

import fs from "node:fs";

import path from "node:path";
import { fileURLToPath } from "node:url";

import { hostKey, isBlockedHost } from "./cn-blocked-hosts.mjs";



const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");



const sites = [];

const emb = fs.readFileSync(path.join(root, "src/lib/homeBrowseSitePoolData.ts"), "utf8");

for (const m of emb.matchAll(/id:\s*"([^"]+)".*?href:\s*"(https:[^"]+)"/gs)) {

  sites.push({ id: m[1], href: m[2], source: "embedded" });

}

for (let i = 1; i <= 10; i++) {

  const p = path.join(root, `public/browse-sites/batch-${i}.json`);

  if (!fs.existsSync(p)) continue;

  const j = JSON.parse(fs.readFileSync(p, "utf8"));

  for (const s of j.sites) sites.push({ id: s.id, href: s.href, source: `batch-${i}` });

}



const blocked = sites.filter((s) => isBlockedHost(s.href));

const ok = sites.filter((s) => !isBlockedHost(s.href));

console.log("total", sites.length, "blocked", blocked.length, "ok", ok.length);

for (const s of blocked) {

  console.log(`${s.source}\t${s.id}\t${hostKey(s.href)}`);

}

if (blocked.length > 0) process.exitCode = 1;

