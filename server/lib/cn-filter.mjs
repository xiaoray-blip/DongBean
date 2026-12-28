import { isIP } from "node:net";

/** 大陆境内通常无法直接访问或极不稳定的域名（与 scripts/cn-blocked-hosts.mjs 同步） */
export const BLOCKED_SUFFIXES = [
  "google.com",
  "google.cn",
  "youtube.com",
  "youtu.be",
  "twitter.com",
  "x.com",
  "facebook.com",
  "instagram.com",
  "whatsapp.com",
  "telegram.org",
  "reddit.com",
  "medium.com",
  "wikipedia.org",
  "wiktionary.org",
  "wikivoyage.org",
  "wikihow.com",
  "archive.org",
  "bbc.com",
  "bbc.co.uk",
  "reuters.com",
  "apnews.com",
  "theguardian.com",
  "economist.com",
  "ft.com",
  "nytimes.com",
  "wsj.com",
  "washingtonpost.com",
  "latimes.com",
  "cnn.com",
  "businessinsider.com",
  "bloomberg.com",
  "techcrunch.com",
  "theverge.com",
  "wired.com",
  "arstechnica.com",
  "vice.com",
  "vox.com",
  "substack.com",
  "notion.so",
  "figma.com",
  "discord.com",
  "discord.gg",
  "twitch.tv",
  "spotify.com",
  "netflix.com",
  "pinterest.com",
  "tumblr.com",
  "snapchat.com",
  "linkedin.com",
  "dropbox.com",
  "slack.com",
  "paypal.com",
  "stripe.com",
  "producthunt.com",
  "news.ycombinator.com",
  "khanacademy.org",
  "coursera.org",
  "edx.org",
  "duolingo.com",
  "brilliant.org",
  "gutenberg.org",
  "openlibrary.org",
  "flickr.com",
  "unsplash.com",
  "pexels.com",
  "eff.org",
  "privacyguides.org",
  "haveibeenpwned.com",
  "observatory.mozilla.org",
  "developer.chrome.com",
  "web.dev",
  "vscode.dev",
  "scholar.google.com",
  "cloudflare.com",
  "vercel.com",
  "netlify.com",
  "fly.io",
  "railway.app",
  "render.com",
  "digitalocean.com",
  "linode.com",
  "hetzner.com",
  "vultr.com",
  "fastly.com",
  "akamai.com",
  "aljazeera.com",
  "dw.com",
  "france24.com",
  "channelnewsasia.com"
];

export function hostKey(href) {
  return new URL(href).hostname.replace(/^www\./i, "").replace(/\.$/, "").toLowerCase();
}

export function isBlockedHost(href) {
  const host = hostKey(href);
  return BLOCKED_SUFFIXES.some((s) => host === s || host.endsWith("." + s));
}

// Require an ASCII DNS name. The URL parser has already converted IDNs to ASCII.
export function isCrawlHostname(host) {
  if (typeof host !== "string") return false;
  const h = host.toLowerCase().replace(/\.$/, "");
  if (h.length > 253 || !h.includes(".") || isIP(h) ||
      /\.(?:local|localhost|internal|lan|home|arpa|localdomain|onion|invalid|intranet|corp|private)$/.test(h)) return false;
  const labels = h.split(".");
  return /[a-z]/.test(labels.at(-1)) && !/^0x[0-9a-f]+$/.test(labels.at(-1)) &&
    labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

export function isPrivateOrLocalHost(href) {
  try {
    const u = new URL(href);
    return u.protocol !== "https:" || !!(u.username || u.password || u.port) || !isCrawlHostname(u.hostname);
  } catch {
    return true;
  }
}
