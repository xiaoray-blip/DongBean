import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeCorpus, pruneCorpus, simhash } from "../lib/corpusGate.mjs";

const day = 86_400_000;
const now = 1_800_000_000_000;
const candidate = {
  url: "https://docs.example.org/articles/intro", theme: "dev", quality: "A", label: "pos", textLen: 500
};
function text(n, start = 0x4e00) {
  return Array.from({ length: n }, (_, i) => String.fromCodePoint(start + i)).join("");
}
const article = { title: "An article", markdown: text(500), textLen: 500 };
const insert = (rows = [], c = {}, a = {}, when = now) =>
  mergeCorpus(rows, { ...candidate, ...c }, { ...article, ...a }, when);
const derived = (kind, id, hosts, data = {}) => ({ kind, id, hosts, data });

test("only the public article fields are retained, with a stable M11-compatible identity", () => {
  const source = Object.freeze([]);
  const [item] = insert(source, { quality: "S", label: "strong_pos", title: "PRIVATE", ts: now }, { raw: "PRIVATE" });
  assert.match(item.id, /^corpus[-:][a-z0-9]+$/);
  assert.ok(item.id.length <= 128);
  assert.equal(insert()[0].id, item.id);
  assert.deepEqual(item, {
    kind: "corpus", id: item.id, hosts: ["docs.example.org"],
    data: {
      schemaVersion: 1, url: candidate.url, title: article.title, markdown: article.markdown,
      theme: "dev", quality: "S", fetchedAt: now, ttlAt: now + 90 * day,
      simhash: simhash(article.markdown), source: "anon-refetch"
    }
  });
});

test("both sides of the original measured length have an inclusive 40% boundary", () => {
  for (const textLen of [300, 700]) {
    assert.equal(insert([], {}, { textLen, markdown: text(textLen) }).length, 1);
  }
  for (const textLen of [299, 701, NaN, 500.25, "500", undefined]) {
    assert.deepEqual(insert([], {}, { textLen }), []);
  }
  // The original DOM can include navigation. The denominator is the original,
  // never the smaller anonymous page or the formatted Markdown.
  assert.deepEqual(insert([], { textLen: 1000 }, { markdown: text(800), textLen: 599 }), []);
  assert.equal(insert([], { textLen: 1000 }, { markdown: text(350), textLen: 600 }).length, 1);
});

test("insufficient effective text, invalid metadata and unsafe URL variants never enter the vault", () => {
  const rows = Object.freeze([]);
  for (const invalid of [
    { label: "weak_pos" }, { label: "strong_neg" }, { quality: "B" }, { quality: 95 },
    { theme: "" }, { theme: "dev/1" }, { textLen: null }, { textLen: 500.5 }, { textLen: 0 },
    { textLen: "500" }, { textLen: 299 }, { textLen: Infinity }
  ]) assert.equal(insert(rows, invalid), rows);
  for (const url of [
    "http://docs.example.org/", "https://user@docs.example.org/", "file:///tmp/document",
    "https://a.example.org:1234/", "https://a.example.org/p?q=1", "https://a.example.org/p#part",
    "https://a.example.org/p?", "https://a.example.org/p#", "https://127.0.0.1/", "https://localhost/",
    "https://a.example.org/a/../b", "https://a.example.org./", "", null
  ]) assert.equal(insert(rows, { url }), rows);
  for (const invalid of [
    { title: "   " }, { title: "a".repeat(201) }, { title: 23 }, { markdown: null },
    { markdown: text(299) + "-".repeat(100) }, { markdown: "a".repeat(100001) }
  ]) assert.equal(insert(rows, {}, invalid), rows);
  assert.equal(mergeCorpus(rows, candidate, null, now), rows);
  assert.equal(mergeCorpus(rows, null, article, now), rows);
  assert.equal(insert(rows, {}, {}, NaN), rows);
});

test("SimHash is 64 bits and stable under formatting, case, width and whitespace changes", () => {
  const fingerprint = simhash("Ｗｅｂ  Design: 2026\n" + article.markdown);
  assert.match(fingerprint, /^[a-f0-9]{16}$/);
  assert.equal(fingerprint, simhash("## web design 2026\t" + article.markdown));
  assert.notEqual(simhash("abc"), simhash("xyz"));
  assert.notEqual(simhash(article.markdown), simhash(text(500, 0x6400)));
});

test("a Hamming distance of three merges; four keeps both", () => {
  const [current] = insert();
  // Keep a fixed fingerprint vector: persisted fingerprints must remain
  // comparable across versions of the application.
  assert.equal(current.data.simhash, "0f854f7bfd10161e");
  for (const [extra, distance, count] of [[7, 3, 1], [14, 4, 2]]) {
    const markdown = article.markdown + article.markdown.slice(8, 8 + extra);
    const bits = BigInt("0x" + current.data.simhash) ^ BigInt("0x" + simhash(markdown));
    assert.equal(bits.toString(2).replaceAll("0", "").length, distance);
    const result = insert([current], { url: "https://books.example.org/chapter" },
      { markdown, textLen: markdown.length });
    assert.equal(result.length, count);
    assert.equal(result.at(-1).data.markdown, markdown);
  }
});

test("a longer near-duplicate wins across hosts without changing its source array", () => {
  const first = insert();
  const obsoleteIndex = derived("index", "stale", first[0].hosts);
  const source = Object.freeze([...first, obsoleteIndex]);
  const longer = insert(source, { url: "https://new.example.org/news" },
    { markdown: article.markdown + article.markdown.slice(8, 10), textLen: 502 });
  assert.equal(longer.length, 1);
  assert.deepEqual(longer[0].hosts, ["new.example.org"]);
  assert.deepEqual(source[0].hosts, ["docs.example.org"]);
  assert.equal(insert(longer), longer);
});

test("same URL refreshes one stable identity; changed content invalidates linked material, identical content does not", () => {
  const [first] = insert();
  const index = derived("index", "i", first.hosts, { corpusId: first.id });
  const updated = insert([first, index], {}, {}, now + 1);
  assert.equal(updated.length, 2);
  assert.ok(updated.includes(index));
  assert.equal(updated.find(row => row.kind === "corpus").data.fetchedAt, now + 1);
  const changed = insert(updated, {}, { markdown: text(400, 0x6300), textLen: 400 }, now + 2);
  assert.equal(changed.length, 1);
  assert.equal(changed[0].id, first.id);
  assert.equal(changed[0].data.markdown, text(400, 0x6300));

  // If an updated URL now mirrors a longer existing article, neither the
  // superseded text nor an index derived from it should survive.
  const [mirror] = insert([], { url: "https://books.example.org/intro" },
    { markdown: text(400, 0x6300) + "!", textLen: 401 });
  const mirrored = insert([first, index, mirror], {}, { markdown: text(400, 0x6300), textLen: 400 }, now + 2);
  assert.deepEqual(mirrored.map(item => item.id), [mirror.id]);
});

test("expiration is inclusive at the deadline: 90 days for ai/dev/news and 365 days otherwise", () => {
  for (const theme of ["ai", "dev", "news", "music", "other"]) {
    const days = ["ai", "dev", "news"].includes(theme) ? 90 : 365;
    const rows = insert([], { theme });
    assert.equal(rows[0].data.ttlAt, now + days * day);
    assert.equal(pruneCorpus(rows, now + days * day - 1), rows);
    assert.deepEqual(pruneCorpus(rows, now + days * day), []);
    assert.equal(insert(rows, { theme }, {}, now + days * day).length, 1);
  }
});

test("pruning respects explicit source links, invalidates unscoped derivatives, preserves preferences", () => {
  const [dead] = insert();
  const [fresh] = insert([], { theme: "music", url: "https://docs.example.org/fresh" });
  const keep = [fresh,
    derived("sample", "pref", dead.hosts), derived("pair", "pair", dead.hosts),
    derived("index", "keep", dead.hosts, { corpusId: fresh.id }),
    derived("cache", "other", ["other.example.org"])
  ];
  const remove = [
    dead, derived("index", "stale", dead.hosts), derived("cache", "answers", dead.hosts),
    derived("eval", "report", [], { corpusIds: [fresh.id, dead.id] }),
    derived("adapter", "model", []), derived("cache", "all", [])
  ];
  assert.deepEqual(pruneCorpus(Object.freeze([...keep, ...remove]), now + 90 * day), keep);
});
