// SPDX-License-Identifier: GPL-2.0-only
// Offline release check. A failed check must never echo private names or matching text.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { isUtf8 } = require("node:buffer");

const required = [
  "LICENSE", "LICENSES/three-MIT.txt", "LICENSES/legacy-dongni-MIT.txt",
  "src/platform/IslandWorld.tsx", "src/lib/coreV2.ts", "src/lib/humanRuntime39.ts",
  "electron/main.cjs", "electron/preload.cjs", "scripts/compile-engine.cjs",
  "tools/island-scene/World.js", "server/server.mjs", "server/lib/deployManifest.mjs",
  "server/lib/httpBoundary.mjs", "package.json", "package-lock.json"
];
const ignored = new Set(["node_modules", "release", "dist", "coverage", ".git", ".venv", "__pycache__", ".cache"]);
const privatePath = /(?:^|\/)(?:\.env(?!\.example$)[^/]*|\.npmrc|\.venv|node_modules|__pycache__|dist|release|server\/data|profiles?|userdata|personal-model|llm-config\.json|model-routes\.json(?:\..*\.tmp)?|tools\/companion\/(?:model|audio-runtime|whisper-base)|ecosystem\.config\.cjs|\.deploy-apikey\.txt|adapters?|checkpoints?|training[-_]?data|training[-_]?runs?|datasets?|sessions?|\.cache|\.ssh)(?:\/|$)/i;
const binaryPath = /\.(?:pem|key|pfx|p12|exe|dll|msi|bin|onnx(?:_data)?|gguf|safetensors(?:\.index\.json)?|db3?(?:-wal|-shm)?|sqlite3?(?:-wal|-shm)?|log|jsonl|ndjson|csv|har|dmp|enc|pyc|ckpt|zip|tgz|tar(?:\.gz)?|7z|pt|pth|pkl|npy|npz|bak|webarchive|code-workspace)$/i;
const patterns = [
  ["private key", /-----BEGIN (?:OPENSSH |RSA |EC |ENCRYPTED )?PRIVATE KEY-----/],
  ["access key", /\b(?:gh[pousr]_[a-zA-Z0-9]{30,}|github_pat_[A-Za-z\d_]{40,}|sk-(?:proj-)?[\w-]{32,}|AKIA[A-Z0-9]{16})\b/],
  ["credentials in URL", /https?:\/\/[^/\s:@]{3,}:[^/\s@"']{6,}@[\w.-]+\.[a-z]+/i],
  ["machine-specific home", /(?:^|[^\w./-])(?:[A-Z]:[\\/]+(?:Users|Profiles|Home|Documents and Settings)[\\/]+[^\s\\/]+|\/(?:Users|home)\/[^\s/"'<>]+|\/root\/[^\s/"'<>]+)|(?:^|[^\w])[A-Z]:[\\/]+(?:[^\r\n"'<>]{1,200}?[\\/]+)?(?:OneDrive(?: - [^\\/\r\n"']+)?|AppData|Desktop|Documents|Downloads|\.ssh|\.config|\.cache)[\\/]+/iu]
];
function textFindings(text) {
  return patterns.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
}
function privateFile(name) {
  return privatePath.test(name) || binaryPath.test(name);
}

function list(root, dir = "") {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => {
    const name = dir ? dir + "/" + entry.name : entry.name;
    if (!entry.isDirectory()) return [name];
    if (ignored.has(entry.name) || name === "server/data") return [];
    // Do not descend into directories that may contain a real local profile.
    return privateFile(name) ? [name] : list(root, name);
  });
}

function check(root, git = false) {
  const files = git
    ? execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\0").filter(Boolean)
    : list(root);
  const findings = [];
  if (required.some(file => !files.includes(file))) findings.push("missing source");
  for (const [index, file] of files.entries()) {
    const flag = kind => findings.push(kind + " (entry " + (index + 1) + ")");
    if (privateFile(file)) { flag("private data or binary"); continue; }
    const target = path.resolve(root, file);
    if (!target.startsWith(root + path.sep) || !fs.lstatSync(target).isFile() ||
        path.relative(target, fs.realpathSync.native(target))) { flag("invalid file type"); continue; }
    if (fs.statSync(target).size > 25 * 1024 * 1024) { flag("oversized"); continue; }
    if (/\.(?:png|jpe?g|wav|webm|gif|ico)$/i.test(file)) continue;
    const content = fs.readFileSync(target);
    if (!isUtf8(content) || content.includes(0)) { flag("unknown binary"); continue; }
    const text = content.toString();
    for (const kind of textFindings(text)) flag(kind);
    if (file === "package.json" && JSON.parse(text).license !== "GPL-2.0-only") flag("license");
  }
  return { count: files.length, findings };
}

module.exports = { check, textFindings, privateFile };
if (require.main === module) {
  try {
    const { count, findings } = check(fs.realpathSync.native(path.join(__dirname, "..")), process.argv.includes("--git"));
    if (findings.length) {
      for (const finding of findings) console.error(finding);
      process.exitCode = 1;
    } else console.log("Checked " + count + " source files. Review new fixtures and media by hand.");
  } catch {
    console.error("Could not verify the source tree. Check the checkout and file permissions.");
    process.exitCode = 1;
  }
}
