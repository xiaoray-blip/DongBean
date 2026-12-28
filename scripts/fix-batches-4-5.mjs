import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function hostKey(href) {
  return new URL(href).hostname.replace(/^www\./i, "").toLowerCase();
}

function loadHosts(maxBatch) {
  const hosts = new Set();
  const emb = fs.readFileSync(path.join(root, "src/lib/homeBrowseSitePoolData.ts"), "utf8");
  for (const m of emb.matchAll(/href:\s*"(https:[^"]+)"/g)) hosts.add(hostKey(m[1]));
  for (let i = 1; i <= maxBatch; i++) {
    const p = path.join(root, `public/browse-sites/batch-${i}.json`);
    if (!fs.existsSync(p)) continue;
    const j = JSON.parse(fs.readFileSync(p, "utf8"));
    for (const s of j.sites) hosts.add(hostKey(s.href));
  }
  return hosts;
}

const replacements = [
  { id: "laravel", title: "Laravel", href: "https://laravel.com/" },
  { id: "django", title: "Django", href: "https://www.djangoproject.com/" },
  { id: "flask", title: "Flask", href: "https://flask.palletsprojects.com/" },
  { id: "rails", title: "Ruby on Rails", href: "https://rubyonrails.org/" },
  { id: "spring", title: "Spring", href: "https://spring.io/" },
  { id: "quarkus", title: "Quarkus", href: "https://quarkus.io/" },
  { id: "micronaut", title: "Micronaut", href: "https://micronaut.io/" },
  { id: "dotnet", title: ".NET", href: "https://dotnet.microsoft.com/" },
  { id: "crystal", title: "Crystal", href: "https://crystal-lang.org/" },
  { id: "nim", title: "Nim", href: "https://nim-lang.org/" },
  { id: "zig", title: "Zig", href: "https://ziglang.org/" },
  { id: "vlang", title: "V", href: "https://vlang.io/" },
  { id: "ocaml", title: "OCaml", href: "https://ocaml.org/" },
  { id: "erlang", title: "Erlang", href: "https://www.erlang.org/" },
  { id: "elixir-lang", title: "Elixir Lang", href: "https://elixir-lang.org/" },
  { id: "phoenix", title: "Phoenix Framework", href: "https://www.phoenixframework.org/" },
  { id: "fastapi", title: "FastAPI", href: "https://fastapi.tiangolo.com/" },
  { id: "symfony", title: "Symfony", href: "https://symfony.com/" },
  { id: "expressjs", title: "Express", href: "https://expressjs.com/" },
  { id: "nestjs", title: "NestJS", href: "https://nestjs.com/" },
  { id: "fastify", title: "Fastify", href: "https://fastify.dev/" },
  { id: "hono", title: "Hono", href: "https://hono.dev/" },
  { id: "remix", title: "Remix", href: "https://remix.run/" },
  { id: "nuxt", title: "Nuxt", href: "https://nuxt.com/" },
  { id: "politico", title: "Politico", href: "https://www.politico.com/" },
  { id: "axios-news", title: "Axios", href: "https://www.axios.com/" },
  { id: "vox", title: "Vox", href: "https://www.vox.com/" },
  { id: "bostonglobe", title: "Boston Globe", href: "https://www.bostonglobe.com/" },
  { id: "chicagotribune", title: "Chicago Tribune", href: "https://www.chicagotribune.com/" },
  { id: "sfchronicle", title: "SF Chronicle", href: "https://www.sfchronicle.com/" },
  { id: "engadget", title: "Engadget", href: "https://www.engadget.com/" },
  { id: "gizmodo", title: "Gizmodo", href: "https://gizmodo.com/" },
  { id: "lifehacker", title: "Lifehacker", href: "https://lifehacker.com/" },
  { id: "mashable", title: "Mashable", href: "https://mashable.com/" },
  { id: "techradar", title: "TechRadar", href: "https://www.techradar.com/" },
  { id: "tomsguide", title: "Tom's Guide", href: "https://www.tomsguide.com/" },
  { id: "howtogeek", title: "How-To Geek", href: "https://www.howtogeek.com/" },
  { id: "makeuseof", title: "MakeUseOf", href: "https://www.makeuseof.com/" }
];

function dedupeBatch(batchNum, baseHosts) {
  const file = path.join(root, `public/browse-sites/batch-${batchNum}.json`);
  const j = JSON.parse(fs.readFileSync(file, "utf8"));
  const out = [];
  const seen = new Set(baseHosts);
  for (const s of j.sites) {
    const h = hostKey(s.href);
    if (seen.has(h)) continue;
    seen.add(h);
    out.push(s);
  }
  return { out, seen };
}

const hosts = loadHosts(3);
let { out: b4, seen } = dedupeBatch(4, hosts);
hosts.clear();
loadHosts(3).forEach((h) => hosts.add(h));
for (const s of b4) hosts.add(hostKey(s.href));

let repIdx = 0;
while (b4.length < 100 && repIdx < replacements.length) {
  const s = replacements[repIdx++];
  if (!s) break;
  const h = hostKey(s.href);
  if (hosts.has(h)) continue;
  hosts.add(h);
  b4.push(s);
}

const hosts5 = loadHosts(3);
for (const s of b4) hosts5.add(hostKey(s.href));
let { out: b5, seen: seen5 } = dedupeBatch(5, hosts5);

repIdx = 0;
while (b5.length < 95 && repIdx < replacements.length) {
  const s = replacements[repIdx++];
  if (!s) break;
  const h = hostKey(s.href);
  if (seen5.has(h)) continue;
  seen5.add(h);
  b5.push(s);
}

fs.writeFileSync(
  path.join(root, "public/browse-sites/batch-4.json"),
  JSON.stringify({ version: 1, sites: b4 }, null, 2) + "\n"
);
fs.writeFileSync(
  path.join(root, "public/browse-sites/batch-5.json"),
  JSON.stringify({ version: 1, sites: b5 }, null, 2) + "\n"
);

console.log("batch-4 sites:", b4.length);
console.log("batch-5 sites:", b5.length);
console.log("total hosts:", seen5.size);
