import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const hosts = new Set();

function hostKey(href) {
  return new URL(href).hostname.replace(/^www\./i, "").toLowerCase();
}

function load(pathOrGlob) {
  if (pathOrGlob.endsWith(".ts")) {
    const emb = fs.readFileSync(pathOrGlob, "utf8");
    for (const m of emb.matchAll(/href:\s*"(https:[^"]+)"/g)) hosts.add(hostKey(m[1]));
    return;
  }
  const j = JSON.parse(fs.readFileSync(pathOrGlob, "utf8"));
  for (const s of j.sites) hosts.add(hostKey(s.href));
}

load(path.join(root, "src/lib/homeBrowseSitePoolData.ts"));
for (let i = 1; i <= 3; i++) {
  load(path.join(root, `public/browse-sites/batch-${i}.json`));
}
console.log("base hosts:", hosts.size);

for (const n of [4, 5]) {
  const file = path.join(root, `public/browse-sites/batch-${n}.json`);
  const j = JSON.parse(fs.readFileSync(file, "utf8"));
  let added = 0;
  const dup = [];
  for (const s of j.sites) {
    const h = hostKey(s.href);
    if (hosts.has(h)) dup.push({ id: s.id, host: h });
    else {
      hosts.add(h);
      added++;
    }
  }
  console.log(`batch-${n}: +${added}, dup ${dup.length}`);
  if (dup.length) console.log(dup.slice(0, 15));
}
console.log("total:", hosts.size);
