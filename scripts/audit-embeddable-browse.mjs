#!/usr/bin/env node
/** 校验站点池 batch 与内嵌 batch-0 仅含可 iframe/webview 内嵌的 https 站点 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const DENY = [
  "bilibili.com",
  "b23.tv",
  "zhihu.com",
  "github.com",
  "gitlab.com",
  "gitee.com",
  "juejin.cn",
  "douban.com",
  "youtube.com",
  "youtu.be",
  "google.com",
  "baidu.com",
  "duckduckgo.com",
  "sogou.com",
  "stackoverflow.com",
  "reddit.com",
  "twitter.com",
  "x.com",
  "facebook.com",
  "instagram.com",
  "weibo.com",
  "taobao.com",
  "tmall.com",
  "jd.com",
  "amazon.com",
  "notion.so",
  "figma.com",
  "developer.mozilla.org",
  "npmjs.com",
  "crates.io",
  "pypi.org"
];

const ALLOW = [
  "wikipedia.org",
  "wikimedia.org",
  "wiktionary.org",
  "devdocs.io",
  "excalidraw.com",
  "diagrams.net",
  "draw.io",
  "regex101.com",
  "photopea.com",
  "tinypng.com",
  "ilovepdf.com",
  "smallpdf.com",
  "vscode.dev",
  "w3schools.com",
  "w3school.com.cn",
  "developer.chrome.com",
  "runoob.com",
  "caniuse.com",
  "zdic.net",
  "solidot.org",
  "arxiv.org",
  "rust-lang.org",
  "go.dev",
  "python.org",
  "nlc.cn",
  "news.cn",
  "icourse163.org",
  "xuetangx.com",
  "chinesemooc.org",
  "luogu.com.cn",
  "shanbay.com",
  "gushiwen.cn",
  "mafengwo.cn",
  "tuchong.com",
  "huaban.com",
  "zcool.com.cn",
  "anquanke.com",
  "freebuf.com",
  "secrss.com",
  "butian.net",
  "openstreetmap.org",
  "earth.nullschool.net",
  "w3.org",
  "ietf.org",
  "whatwg.org",
  "home.unicode.org",
  "iana.org",
  "letsencrypt.org",
  "ssllabs.com",
  "apache.org",
  "eclipse.org",
  "fsf.org",
  "kernel.org",
  "debian.org",
  "archlinux.org",
  "ubuntu.com",
  "fedoraproject.org",
  "docker.com",
  "kubernetes.io",
  "terraform.io",
  "ansible.com",
  "nginx.org",
  "postgresql.org",
  "sqlite.org",
  "redis.io",
  "elastic.co",
  "grafana.com",
  "prometheus.io",
  "home-assistant.io",
  "raspberrypi.com",
  "arduino.cc",
  "adafruit.com",
  "opengameart.org",
  "imslp.org",
  "nasa.gov",
  "esa.int",
  "noaa.gov",
  "usgs.gov",
  "cdc.gov",
  "who.int",
  "un.org",
  "worldbank.org",
  "oecd.org",
  "data.gov",
  "europa.eu",
  "ourworldindata.org",
  "gapminder.org",
  "census.gov",
  "loc.gov",
  "europeana.eu",
  "si.edu",
  "metmuseum.org",
  "nga.gov",
  "nature.com",
  "science.org",
  "plos.org",
  "doi.org",
  "ocw.mit.edu"
];

function norm(h) {
  return h.toLowerCase().replace(/^www\./, "");
}

function ends(host, suffix) {
  const h = norm(host);
  const s = norm(suffix);
  return h === s || h.endsWith("." + s);
}

function isEmbeddable(href) {
  try {
    const u = new URL(href);
    if (u.protocol !== "https:") return false;
    const h = u.hostname;
    if (DENY.some((s) => ends(h, s))) return false;
    if (ends(h, "bing.com")) return u.pathname.includes("/translator");
    return ALLOW.some((s) => ends(h, s));
  } catch {
    return false;
  }
}

const sites = [];
const emb = fs.readFileSync(path.join(root, "src/lib/homeBrowseSitePoolData.ts"), "utf8");
for (const m of emb.matchAll(/id:\s*"([^"]+)".*?href:\s*"(https:[^"]+)"/gs)) {
  sites.push({ id: m[1], href: m[2], source: "embedded" });
}
for (let i = 1; i <= 20; i++) {
  const p = path.join(root, `public/browse-sites/batch-${i}.json`);
  if (!fs.existsSync(p)) continue;
  const j = JSON.parse(fs.readFileSync(p, "utf8"));
  for (const s of j.sites) sites.push({ id: s.id, href: s.href, source: `batch-${i}` });
}

const bad = sites.filter((s) => !isEmbeddable(s.href));
console.log("total", sites.length, "embeddable", sites.length - bad.length, "rejected", bad.length);
for (const s of bad) {
  console.log(`${s.source}\t${s.id}\t${new URL(s.href).hostname}`);
}
if (bad.length > 0) process.exitCode = 1;
