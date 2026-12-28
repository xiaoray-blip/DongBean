import test from "node:test";
import { createHash } from "node:crypto";
import { buildSync } from "esbuild";
import { mergeCorpus } from "../server/lib/corpusGate.mjs";
import * as evaluation from "../server/lib/knowledgeEval.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { evaluateKnowledge, proposeQuestions } from "../server/lib/knowledgeEval.mjs";
import { eligibleCorpus, queryKnowledge } from "../server/lib/rag.mjs";
import { syntheticKnowledge } from "../tools/eval/knowledge.mjs";

const { rows, questions, now } = syntheticKnowledge();
const cli = fileURLToPath(new URL("../tools/eval/knowledge.mjs", import.meta.url));

test("a UTC month has a stable, order-independent sample of up to five unconfirmed drafts", () => {
  const date = Date.UTC(2026, 10, 3);
  const data = syntheticKnowledge(date);
  const drafts = proposeQuestions(data.rows, date);
  assert.equal(drafts.length, 5);
  assert.equal(new Set(drafts.map(q => q.id)).size, 5);
  assert.deepEqual(proposeQuestions([...data.rows].reverse(), Date.UTC(2026, 10, 30, 23, 59)), drafts);
  const next = proposeQuestions(data.rows, Date.UTC(2026, 11, 1));
  assert.ok(next.every(q => !drafts.some(d => d.id === q.id)));
  for (const draft of drafts) {
    const source = data.rows.find(row => row.id === draft.id);
    assert.deepEqual(Object.keys(draft).sort(), ["id", "question", "title", "url"]);
    assert.equal(draft.title, source.data.title);
    assert.equal(draft.url, source.data.url);
    assert.ok(draft.question.length > 0 && draft.question.length <= 180);
  }
  const result = evaluateKnowledge(data.rows, drafts, date);
  assert.equal(result.unconfirmed, 5);
  assert.equal(result.total, 0);
  assert.equal(result.recall, null);
  assert.equal(proposeQuestions([rows[0], rows[0]], now).length, 1);
  assert.deepEqual(proposeQuestions([], now), []);
});

test("only confirmed, live and distinct source-question pairs count; invalid edits never become successes", () => {
  const first = questions[0], second = questions[1];
  const sample = [
    first,
    { ...first, question: "Another question pointing at the same source?" },
    { ...second, question: "  " + first.question.toUpperCase() + "！ " },
    { ...second, confirmed: "true" }, { ...second, confirmed: false },
    { ...second, question: "   " }, { ...second, question: "文".repeat(181) },
    { ...second, question: null }, { ...second, id: "" },
    { ...second, id: "deleted" }
  ];
  const result = evaluateKnowledge(rows, sample, now);
  assert.equal(result.total, 1);
  assert.equal(result.duplicates, 2);
  assert.equal(result.unconfirmed, 2);
  assert.equal(result.invalid, 4);
  assert.equal(result.expired, 1);
  const expired = evaluateKnowledge(rows, [first], now + 366 * 86_400_000);
  assert.equal(expired.expired, 1);
  assert.equal(expired.recall, null);
  assert.deepEqual(proposeQuestions(rows, now + 366 * 86_400_000), []);
});

test("matching a title or an unrelated hit is insufficient; a no-result query stays in the denominator", () => {
  const q = questions[0];
  const top = queryKnowledge(rows, q.question, 5, now);
  assert.ok(top.length);
  const wrong = rows.find(row => !top.some(hit => hit.url === row.data.url));
  const result = evaluateKnowledge(rows, [{ ...q, id: wrong.id }], now);
  assert.equal(result.total, 1);
  assert.equal(result.hits, 0);
  assert.equal(result.recall, 0);
  const empty = evaluateKnowledge(rows, [{ ...q, question: "zxqkptvfyyz" }], now);
  assert.equal(empty.total, 1);
  assert.equal(empty.noResults, 1);
  assert.equal(empty.recall, 0);
});

test("the fixed multilingual benchmark includes related distractors and reaches R@5 of at least 0.6", () => {
  // Freeze the cases and answer key, not the output of future retrievers.
  const inputs = JSON.stringify([rows.map(({ data }) => [data.url, data.title, data.markdown]), questions]);
  assert.equal(createHash("sha256").update(inputs).digest("hex"),
    "549e468c91436b282118cf0ef3c28c57a835ce9fe2a846534da219ff7842b06e");
  const valid = eligibleCorpus(rows, now);
  assert.ok(valid.length >= 24 && questions.length >= 20);
  assert.equal(valid.length, rows.length);
  assert.equal(new Set(valid.map(row => row.data.url)).size, rows.length);
  for (const { id, question } of questions) {
    const answer = valid.find(row => row.id === id);
    assert.ok(answer && !question.includes(answer.data.title));
    assert.ok(valid.filter(row => row.data.theme === answer.data.theme).length > 5);
  }
  const report = evaluateKnowledge(rows, questions, now);
  assert.equal(report.total, questions.length);
  assert.equal(report.recall, report.hits / questions.length);
  assert.ok(report.recall >= 0.6, JSON.stringify(report));
});

test("CLI is synthetic-only, requires explicit confirmation and never echoes question input in reports", () => {
  const run = (args, input = "") => spawnSync(process.execPath, [cli, ...args], { input, encoding:"utf8" });
  const baseline = run([]);
  assert.equal(baseline.status, 0, baseline.stderr);
  const summary = JSON.parse(baseline.stdout);
  assert.ok(summary.recall >= 0.6 && summary.total >= 20 && summary.articles >= 24);
  assert.doesNotMatch(baseline.stdout, /https:|corpus-/);
  const drafts = JSON.parse(run(["--propose"]).stdout);
  assert.equal(drafts.length, 5);
  const pending = JSON.parse(run(["--confirmed"], JSON.stringify(drafts)).stdout);
  assert.equal(pending.total, 0);
  drafts[0].confirmed = true;
  drafts[0].question = "Personal text must not be echoed";
  const report = run(["--confirmed"], JSON.stringify(drafts));
  assert.equal(report.status, 0);
  assert.equal(JSON.parse(report.stdout).total, 1);
  assert.doesNotMatch(report.stdout + report.stderr, /Personal text|https:|corpus-/);
  const invalid = run(["--confirmed"], "Personal text: malformed");
  assert.notEqual(invalid.status, 0);
  assert.doesNotMatch(invalid.stdout + invalid.stderr, /Personal text/);
});

test("monthly sample rotation uses the selected size and never offers more than 50 documents", () => {
  let collection = [];
  for (let i = 0; i < 54; i++) {
    const markdown = Array.from({ length:320 }, (_, j) => String.fromCodePoint(0x5500 + i * 320 + j)).join("");
    collection = mergeCorpus(collection,
      { url:"https://docs.example.org/articles/item-" + i, quality:"S", label:"strong_pos", theme:"science", textLen:320 },
      { title:"Example number " + i, markdown, textLen:320 }, now - 1000);
  }
  assert.equal(collection.length, 54);
  assert.equal(proposeQuestions(collection, now, 100).length, 50);
  assert.deepEqual(proposeQuestions(collection, now, 0), []);
  const ordered = collection.map(r => r.id).sort();
  for (const size of [5, 7, 50]) {
    for (const month of [10, 11]) {
      const offset = (2026 * 12 + month) * size;
      const items = proposeQuestions(collection, Date.UTC(2026, month, 1), size);
      assert.deepEqual(items.map(q => q.id), Array.from({ length:size }, (_, i) => ordered[(offset + i) % ordered.length]));
    }
  }
});

test("question keys match the desktop confirmation limits, reject sensitive text and normalize punctuation", () => {
  const key = evaluation.questionKey;
  assert.equal(key("  ＦＯＯ  bar？"), key("foo-bar"));
  assert.equal(key("文".repeat(180)).length, 180);
  for (const invalid of [null, "a", "!!!", "a".repeat(181), "word@email.example", "go https://docs.example.org/",
                         "private 12345678", "<data>"]) assert.equal(key(invalid), "");
});

test("one valid question uses direct search, multiple questions share a single ephemeral index", () => {
  const bundle = buildSync({entryPoints:["server/lib/knowledgeEval.mjs"], bundle:true, write:false,
    format:"cjs", platform:"node", external:["./rag.mjs"] });
  const unit = { exports:{} };
  const calls = [];
  const search = (question, k) => { assert.equal(k, 5); calls.push(question); return []; };
  const rag = {
    eligibleCorpus: data => data,
    queryKnowledge(data, query, k, ts) {
      assert.equal(data, rows);
      assert.equal(ts, now);
      calls.push("direct");
      return search(query, k);
    },
    createKnowledgeIndex(data, ts) {
      assert.equal(data, rows);
      assert.equal(ts, now);
      calls.push("index");
      return { query:search };
    }
  };
  new Function("module", "require", bundle.outputFiles[0].text)(unit, name => {
    assert.equal(name, "./rag.mjs");
    return rag;
  });
  unit.exports.evaluateKnowledge(rows, [questions[0], questions[0]], now);
  assert.deepEqual(calls, ["direct", questions[0].question]);
  calls.length = 0;
  unit.exports.evaluateKnowledge(rows, questions.slice(0, 3), now);
  assert.deepEqual(calls, ["index", ...questions.slice(0, 3).map(q => q.question)]);
});
