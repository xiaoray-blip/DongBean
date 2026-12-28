import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { configureStore, isEmpty, upsertSites } from "../lib/store.mjs";

const root = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");

// Read versioned inputs only. Never consult a developer store, a directory
// listing, a user-supplied batch path or a previous import to seed a profile.
function readSource(name) {
  const file = path.join(root, name);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || path.relative(file, fs.realpathSync.native(file)) !== "")
    throw Error("Invalid public site source");
  return fs.readFileSync(file, "utf8");
}

function readEmbeddedSites() {
  const text = readSource("src/lib/homeBrowseSitePoolData.ts");
  /** @type {Array<{ id?: string, title?: string, href: string, linkLabel?: string }>} */
  const sites = [];
  const blockRe =
    /\{\s*id:\s*"([^"]+)"[^}]*title:\s*"([^"]+)"[^}]*href:\s*"(https:[^"]+)"(?:[^}]*linkLabel:\s*"([^"]+)")?[^}]*\}/g;
  let m;
  while ((m = blockRe.exec(text)) !== null) {
    sites.push({
      id: m[1],
      title: m[2],
      href: m[3],
      themeId: /\btheme:\s*"([^"]+)"/.exec(m[0])?.[1],
      blurb: /\bblurb:\s*"([^"]+)"/.exec(m[0])?.[1],
      linkLabel: m[4] || "浏览"
    });
  }
  return sites;
}

function readBatchSites() {
  /** @type {Array<{ id?: string, title?: string, href: string, blurb?: string, linkLabel?: string }>} */
  const sites = [];
  for (const id of [1, 2, 3, 4, 5]) {
    const data = JSON.parse(readSource("public/browse-sites/batch-" + id + ".json"));
    for (const item of data.sites ?? []) {
      const {id, title, href, theme, themeId, blurb, linkLabel} = item;
      sites.push({id, title, href, themeId:themeId || theme, blurb, linkLabel});
    }
  }
  return sites;
}

function readCatalogSites() {
  const text = readSource("src/lib/catalog.ts");
  /** @type {Array<{ id?: string, title?: string, href: string }>} */
  const sites = [];
  const re = /externalUrl:\s*"(https:[^"]+)"/g;
  const titleRe = /title:\s*"([^"]+)"/;
  let m;
  while ((m = re.exec(text)) !== null) {
    const before = text.slice(Math.max(0, m.index - 400), m.index);
    const titleMatch = before.match(titleRe);
    sites.push({
      id: `catalog-${sites.length + 1}`,
      title: titleMatch?.[1] || "站点",
      href: m[1]
    });
  }
  return sites;
}

export function importPublicSites(dataDir) {
  if (!dataDir || !path.isAbsolute(dataDir)) throw Error("An absolute destination is required");
  const rows = [
    ...readEmbeddedSites().map(site => ({...site, source:"embedded"})),
    ...readBatchSites().map(site => ({...site, source:"batch"})),
    ...readCatalogSites().map(site => ({...site, source:"catalog"}))
  ];
  configureStore({dataDir});
  const result = upsertSites(rows);
  if (isEmpty()) throw Error("No public sites imported");
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = importPublicSites(path.resolve(process.env.BROWSE_DATA_DIR || path.join(root, "server/data")));
  console.log("[browse-import] imported", result.added, result.updated, result.total);
}
