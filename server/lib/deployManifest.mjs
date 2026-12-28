import fs from "node:fs";
import path from "node:path";

// Transitive runtime imports of server.mjs. Never archive whole directories:
// data, extension modules, archived code and local configuration stay here.
const runtime = [
  "adapterSwitch", "adminDeploy", "assistDiscover", "browseCrawler", "browseRoutes",
  "cn-filter", "crawlLookup", "crawlThemeSiteServer", "deepEntry", "discoveryProbe",
  "discoveryTarget", "dnsMessage", "dohResolve", "httpBoundary", "hubMining",
  "llmAgent", "llmClient", "llmConfigStore", "llmCrawlEval", "llmRecommend",
  "llmThemeRecommend", "localSiteModel", "modelApi", "modelBridge", "modelRoutes",
  "officialSiteResolveLlm", "renderQuality", "robots", "scheduler", "store",
  "tunDetect", "webMemory"
];
const members = ["server/package.json", "server/server.mjs", ...runtime.map(name => "server/lib/" + name + ".mjs")];

export function serverFiles(root) {
  const base = path.resolve(root);
  function check(name, directory) {
    const file = path.join(base, name);
    const stat = fs.lstatSync(file, {throwIfNoEntry:false});
    if (!stat || stat.isSymbolicLink() ||
        (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) ||
        path.relative(file, fs.realpathSync.native(file)) !== "") {
      throw Error("An ordinary, unlinked deployment source is required: " + (name || "root"));
    }
  }
  for (const directory of ["", "server", "server/lib"]) check(directory, true);
  for (const file of members) check(file, false);
  return [...members];
}
