import * as rag from "./rag.mjs";

export function questionKey(text) {
  if (typeof text !== "string" || text.length > 180 || text.trim().length < 3) return "";
  const normalized = text.normalize("NFKC").toLowerCase();
  if (/[\u0000-\u001f<>@]|https?:|[a-z0-9+/_-]{24,}|(?:\d[\s().+-]*){7}/i.test(normalized)) return "";
  return normalized.replace(/[^\p{L}\p{N}]/gu, "");
}

function draft(row) {
  const { title, url, markdown } = row.data;
  const section = /^#{2,3} +([^\n]{3,80})$/m.exec(markdown)?.[1];
  const topic = Array.from(section?.trim() || title).slice(0, 50).join("");
  const question = /\p{Script=Han}/u.test(topic)
    ? "文中如何解释「" + topic + "」？有哪些具体例子？"
    : "How does the article explain “" + topic + "”? Which examples support its explanation?";
  return { id: row.id, title, url, question };
}

export function proposeQuestions(rows, now = Date.now(), limit = 5) {
  const date = new Date(now);
  if (!Number.isFinite(date.getTime()) || !Number.isSafeInteger(limit) || limit < 1) return [];
  const size = Math.min(50, limit);
  // The M12 id is the hash of the source URL. A rotating window over this
  // order covers the collection before repeating whenever membership is fixed.
  const sorted = [...rag.eligibleCorpus(rows, now)].sort((a, b) => a.id < b.id ? -1 : a.id === b.id ? 0 : 1);
  const urls = new Set();
  const pool = sorted.filter(row => {
    if (urls.has(row.data.url)) return false;
    urls.add(row.data.url);
    return true;
  });
  if (!pool.length) return [];
  const month = date.getUTCFullYear() * 12 + date.getUTCMonth();
  const start = (month * size % pool.length + pool.length) % pool.length;
  const drafts = [];
  for (let i = 0; i < Math.min(size, pool.length); i++) {
    drafts.push(draft(pool[(start + i) % pool.length]));
  }
  return drafts;
}

export function evaluateKnowledge(rows, questions, now = Date.now()) {
  const sources = new Map(rag.eligibleCorpus(rows, now).map(row => [row.id, row.data.url]));
  const usedUrls = new Set(), usedQuestions = new Set();
  const valid = [];
  const report = {
    total: 0, hits: 0, recall: null, noResults: 0,
    unconfirmed: 0, expired: 0, duplicates: 0, invalid: 0
  };
  for (const item of questions) {
    if (item?.confirmed !== true) { report.unconfirmed++; continue; }
    const { id, question } = item;
    const normalized = questionKey(question);
    if (typeof id !== "string" || !id.trim() || !normalized) { report.invalid++; continue; }
    // Always derive the expected URL from the current validated corpus.
    // A deleted, superseded or expired source no longer has a known answer.
    const url = sources.get(id);
    if (!url) { report.expired++; continue; }
    if (usedUrls.has(url) || usedQuestions.has(normalized)) { report.duplicates++; continue; }
    usedUrls.add(url);
    usedQuestions.add(normalized);
    valid.push({ url, question: question.trim() });
  }

  // This measures source retrieval. Whether a passage actually supports
  // a generated answer must be reviewed separately.
  report.total = valid.length;
  const index = valid.length > 1 ? rag.createKnowledgeIndex(rows, now) : null;
  for (const { url, question } of valid) {
    const top = index ? index.query(question, 5) : rag.queryKnowledge(rows, question, 5, now);
    if (!top.length) report.noResults++;
    if (top.slice(0, 5).some(hit => hit.url === url)) report.hits++;
  }
  if (report.total) report.recall = report.hits / report.total;
  return report;
}
