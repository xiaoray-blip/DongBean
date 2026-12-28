import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const hosts = new Set();

function add(h) {
  try {
    hosts.add(new URL(h).hostname.replace(/^www\./i, "").toLowerCase());
  } catch {
    /* ignore */
  }
}

const emb = fs.readFileSync(path.join(root, "src/lib/homeBrowseSitePoolData.ts"), "utf8");
for (const m of emb.matchAll(/href:\s*"(https:[^"]+)"/g)) add(m[1]);

for (let i = 1; i <= 10; i++) {
  const p = path.join(root, `public/browse-sites/batch-${i}.json`);
  if (!fs.existsSync(p)) continue;
  const j = JSON.parse(fs.readFileSync(p, "utf8"));
  for (const s of j.sites) add(s.href);
}

console.log("total hosts:", hosts.size);
console.log([...hosts].sort().join("\n"));
