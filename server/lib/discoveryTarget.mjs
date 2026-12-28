import { createHash } from "node:crypto";
import { hostKey, isCrawlHostname } from "./cn-filter.mjs";

const origins = new Set(["engage", "like", "favorite", "ambient", "manual"]);
const word = /^[\p{L}\p{N}\p{M}+#_.-]{2,32}$/u;

// An API key configured on a remote or standalone service is not an embedded
// process capability. Check both endpoints plus the ephemeral key in a header.
export function acceptsLocalTarget(req, key) {
  const socket = req.socket;
  const token = req.headers.authorization || req.headers["x-browse-key"];
  return process.env.BROWSE_EMBEDDED_PROXY_PENDING === "1" && !!process.send && process.connected &&
    process.env.BROWSE_BIND_HOST === "127.0.0.1" && socket.localAddress === "127.0.0.1" &&
    socket.remoteAddress === "127.0.0.1" && req.headers.host === "127.0.0.1:" + socket.localPort &&
    /^[0-9a-f]{64}$/.test(key) && typeof token === "string" && token.replace(/^Bearer\s+/i, "") === key;
}

// Only the digest is used as a cache key. Never return or persist the target.
export function discoveryScope(theme, target) {
  if (target === undefined) return { key: theme, anchors: [], excludes: () => false, local: false };
  if (!theme || !target || typeof target !== "object" || Array.isArray(target) ||
      Object.keys(target).some(k => !["anchors", "excludeHosts", "source"].includes(k))) return null;
  const { anchors, excludeHosts, source } = target;
  if (!origins.has(source) || !Array.isArray(anchors) || anchors.length > 6 ||
      !Array.isArray(excludeHosts) || excludeHosts.length > 64 ||
      anchors.some(s => typeof s !== "string" || !word.test(s) || !/\p{L}/u.test(s)) ||
      excludeHosts.some(h => !isCrawlHostname(h))) return null;
  const terms = [...new Set(anchors.map(s => s.toLowerCase()))];
  const blocked = new Set(excludeHosts.map(h => h.toLowerCase().replace(/^www\./, "").replace(/\.$/, "")));
  const key = createHash("sha256").update(JSON.stringify([theme, source, terms, [...blocked].sort()])).digest("hex");
  return {
    key, anchors: terms, local: true,
    excludes(href) {
      const host = hostKey(href);
      for (const item of blocked) if (host === item || host.endsWith("." + item)) return true;
      return false;
    }
  };
}
