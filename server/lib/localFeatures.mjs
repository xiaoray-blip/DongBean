// Shared renderer and retrieval features. Callers own any caching policy.
export const EMBED_DIM = 256;
const STOP_TOKENS = new Set([
  "com", "cn", "net", "org", "io", "co", "gov", "edu", "www", "http", "https", "html", "htm", "php", "index", "home", "page", "site", "web"
]);

function fnv1a32(str, seed = 2166136261) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** 提取双语多粒度特征词（英文单词/子词 + CJK 字符 2-gram/3-gram + 域名分段） */
export function extractSemanticFeatures(text) {
  const cleaned = String(text || "")
    .toLowerCase()
    .replace(/https?:\/\//g, " ")
    .replace(/www\./g, " ")
    .trim();
  if (!cleaned) return [];

  const features = [];

  // 1) ASCII 词与子词特征（跳过域名通用后缀避免虚假碰撞）
  const asciiWords = cleaned.match(/[a-z0-9]{2,24}/g) ?? [];
  for (const w of asciiWords) {
    if (STOP_TOKENS.has(w)) continue;
    features.push(`w:${w}`);
    if (w.length >= 5) {
      features.push(`p:${w.slice(0, 4)}`);
    }
  }

  // 2) CJK 连续串的 2-gram / 3-gram
  const cjkRuns = cleaned.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  for (const run of cjkRuns) {
    const capped = run.slice(0, 40);
    for (let i = 0; i < capped.length - 1; i++) {
      features.push(`c2:${capped.slice(i, i + 2)}`);
      if (i + 3 <= capped.length) {
        features.push(`c3:${capped.slice(i, i + 3)}`);
      }
    }
  }

  return features;
}

/** Encode one bounded window without retaining its text or vector. */
export function embedFeatures(text) {
  const key = String(text || "").trim().slice(0, 260);
  if (!key) return new Float32Array(EMBED_DIM);

  const vec = new Float32Array(EMBED_DIM);
  const feats = extractSemanticFeatures(key);
  if (feats.length === 0) return vec;

  for (const f of feats) {
    const h1 = fnv1a32(f, 2166136261);
    const h2 = fnv1a32(f, 0x9e3779b9);
    const idx1 = h1 & (EMBED_DIM - 1);
    const sign1 = ((h1 >>> 16) & 1) === 0 ? 1 : -1;
    const idx2 = h2 & (EMBED_DIM - 1);
    const sign2 = ((h2 >>> 16) & 1) === 0 ? 1 : -1;
    const weight = f.startsWith("w:") ? 1.25 : f.startsWith("c2:") ? 1.15 : 0.9;
    vec[idx1] += sign1 * weight;
    vec[idx2] += sign2 * weight * 0.45;
  }

  let normSq = 0;
  for (let i = 0; i < vec.length; i++) normSq += vec[i] * vec[i];
  if (normSq > 1e-12) {
    const inv = 1 / Math.sqrt(normSq);
    for (let i = 0; i < vec.length; i++) vec[i] = vec[i] * inv;
  }
  return vec;
}
