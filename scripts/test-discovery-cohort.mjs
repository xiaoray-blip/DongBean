import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { countListedLinks, digest, labelledEntry, readCohort, recordFailure, summarize, verifyCohort } from "./discovery-cohort.mjs";

test("public labelled inputs are complete, disjoint by host and pinned before any requests", () => {
  const data = readCohort();
  assert.equal(data.directories.length, 10);
  assert.equal(data.products.length, 20);
  const altered = structuredClone(data);
  altered.products[0].entries[0] = "https://example.org/different";
  assert.throws(() => verifyCohort(altered), /Frozen/);
  const repeated = structuredClone(data);
  repeated.products[0].url = repeated.directories[0].url;
  assert.throws(() => verifyCohort(repeated), /duplicate/);
  data.products.pop();
  assert.throws(() => verifyCohort(data), /Incomplete/);
});

test("only the exact screened final destination earns label credit", () => {
  const entries = ["https://a.example/piano", "https://a.example/drums/"];
  assert.equal(labelledEntry(null, entries), -1);
  assert.equal(labelledEntry({ href: entries[1] }, entries), 1);
  for (const href of [entries[0] + "-news", entries[0] + "?page=1", entries[1] + "#admin",
      "https://other.example/piano", "https://a.example/", "https://a.example/drums"]) {
    assert.equal(labelledEntry({ href }, entries), -1);
  }
});

test("failed sites, empty directories and unlabelled destinations cannot shrink the denominator", () => {
  const cohort = readCohort();
  const rows = [
    ...cohort.directories.map(({ url }, i) => ({ url, kind: "directory", status: "recognized", candidates: i < 8 ? 3 : 0 })),
    ...cohort.products.map(({ url }, i) => ({ url, kind: "product", status: i === 19 ? "timeout" : "direct", entryIndex: i < 12 ? 0 : -1 }))
  ];
  assert.deepEqual(summarize(rows, cohort), { sha256: digest, withCandidates: 8, matched: 12, offList: 7, targetMet: true });
  rows[10].entryIndex = 999;
  assert.equal(summarize(rows, cohort).matched, 11);
  assert.equal(summarize(rows, cohort).targetMet, false);
  rows[10].entryIndex = 0;
  rows[0].status = "robots_disallow";
  assert.equal(summarize(rows, cohort).targetMet, false);
  assert.throws(() => summarize([...rows].reverse(), cohort), /Missing/);
  assert.throws(() => summarize(rows.slice(1), cohort), /Missing/);
});

test("both samples require a separate explicit live flag", () => {
  const file = fileURLToPath(new URL("./check-discovery-pages.mjs", import.meta.url));
  for (const args of [[], ["--labelled"]]) {
    const r = spawnSync(process.execPath, [file, ...args], {
      encoding: "utf8", windowsHide: true, timeout: 10_000, env: { ...process.env, BROWSE_CRAWL_PROXY: "1" }
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /No network requests/);
  }
});

test("a reset during TLS is not a DNS policy failure and diagnostics never expose raw errors", () => {
  const reset = Object.assign(Error("Client network socket disconnected before secure TLS connection was established"), { code: "ECONNRESET" });
  for (const [error, status] of [
    [reset, "transport"],
    [Object.assign(Error("connection reset"), { code: "ECONNRESET", crawlPhase: "tls_handshake" }), "tls_reset"],
    [Error("unverified crawl network"), "dns_policy"],
    [Error("non-public crawl address"), "dns_policy"],
    [Error("invalid DoH response"), "dns_policy"],
    [Error("network changed"), "network_changed"],
    [Error("crawl lookup timeout"), "timeout"],
    [Error("network error at https://hidden.example/?key=private"), "transport"]
  ]) {
    const result = {};
    recordFailure(result, error);
    assert.deepEqual(result, { status });
  }
  const result = {};
  recordFailure(result, Object.assign(Error("robots_fetch_failed"), { failureKind: "raw input" }));
  assert.deepEqual(result, { status: "robots_fetch_failed", failureKind: "unknown" });
});

test("fragment normalization is limited to homepage link diagnostics", () => {
  const entries = ["https://a.example/editor", "https://a.example/play", "https://a.example/demo"];
  const links = [{ href: entries[0] + "#open" }, { href: entries[0] + "#run" },
    { href: entries[1], auxiliary: true }, { href: entries[2] + "?name=demo" }];
  assert.equal(countListedLinks(links, entries), 1);
  assert.equal(labelledEntry(links[0], entries), -1);
});

test("ranking diagnostics count exact matches before probing without reporting URLs", async () => {
  const { rankDiagnostics } = await import("./check-discovery-pages.mjs");
  const choices = ["https://test.example/units", "https://test.example/notes", "https://test.example/cards"];
  const entries = [choices[2], "https://test.example/units/", choices[1] + "#x"];
  assert.deepEqual(rankDiagnostics(choices, entries), {
    eligibleCandidates: 3, eligibleListed: 1, topTwoListed: 0, firstListedRank: 3
  });
  assert.deepEqual(rankDiagnostics(choices, [choices[1], choices[0]]), {
    eligibleCandidates: 3, eligibleListed: 2, topTwoListed: 2, firstListedRank: 1
  });
  assert.deepEqual(rankDiagnostics([], entries), {
    eligibleCandidates: 0, eligibleListed: 0, topTwoListed: 0, firstListedRank: 0
  });
  assert.equal(labelledEntry(null, entries), -1);
});
