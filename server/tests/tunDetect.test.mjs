// All lookups are simulated, including the system DNS adapter.
import { test } from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";
import os from "node:os";
import { createTunDetector } from "../lib/tunDetect.mjs";

const answers = [{ address: "198.18.1.2", family: 4 }, { address: "198.19.1.2", family: 4 }];
const isFake = ({ address }) => answers.some(entry => entry.address === address);

test("TUN detection is lazy and checks all answers to three independent control names", async t => {
  const calls = [];
  t.mock.method(dns.promises, "lookup", async (host, options) => {
    calls.push({ host, options });
    return answers;
  });
  const detect = createTunDetector({ isFake, networkKey: () => "demo" });
  assert.equal(calls.length, 0);
  assert.equal(await detect(), true);
  assert.deepEqual(calls.map(c => c.host).sort(), ["cloudflare.com", "example.com", "wikipedia.org"]);
  for (const { options } of calls) assert.deepEqual(options, { all: true });
});

test("one empty, malformed, mixed or failed control makes the entire result inconclusive", async () => {
  for (const failure of [[], null, undefined, Array(1), [null], [{ ...answers[0], family: 6 }],
    [...answers, { address: "8.8.8.8", family: 4 }], [...answers, { address: "10.0.0.2", family: 4 }],
    new Error("DNS failure")]) {
    const detect = createTunDetector({ isFake, networkKey: () => "demo", lookup: async host => {
      if (host !== "wikipedia.org") return answers;
      if (failure instanceof Error) throw failure;
      return failure;
    } });
    assert.equal(await detect(), false);
  }
});

test("concurrent checks share a run; positives last 10 min and failures only 30 s", async () => {
  let now = 0, calls = 0, valid = true;
  const detect = createTunDetector({ isFake, now: () => now, networkKey: () => "wifi", lookup: async () => {
    calls++;
    return valid ? answers : [];
  } });
  assert.deepEqual(await Promise.all([detect(), detect(), detect()]), [true, true, true]);
  assert.equal(calls, 3);
  valid = false;
  now = 599_999;
  assert.equal(await detect(), true);
  now++;
  assert.equal(await detect(), false);
  valid = true;
  now += 29_999;
  assert.equal(await detect(), false);
  now++;
  assert.equal(await detect(), true);
  assert.equal(calls, 9);
  now = 1;
  valid = false;
  assert.equal(await detect(), false, "a clock rollback must not prolong a positive");
});

test("a DNS server or interface change invalidates both positive and negative results", async t => {
  let server = "127.0.0.1", ip = "10.0.0.9", valid = true;
  t.mock.method(dns, "getServers", () => [server]);
  t.mock.method(os, "networkInterfaces", () => {
    if (!ip) throw new Error("offline");
    return { eth0: [{ address: ip, internal: false, family: "IPv4" }] };
  });
  const detect = createTunDetector({ isFake, lookup: async () => valid ? answers : [] });
  assert.equal(await detect(), true);
  server = "127.0.0.2";
  valid = false;
  assert.equal(await detect(), false);
  ip = "10.0.0.10";
  valid = true;
  assert.equal(await detect(), true);
  ip = "";
  assert.equal(await detect(), false);
});

test("responses from a previous network cannot validate a new network or overwrite its cache", { timeout: 1500 }, async () => {
  let network = "a", release, calls = 0;
  const slow = new Promise(resolve => { release = resolve; });
  const detect = createTunDetector({ isFake, networkKey: () => network, lookup: () => {
    calls++;
    return network === "a" ? slow : answers;
  } });
  const first = detect();
  network = "b";
  assert.equal(await detect(), true);
  network = "a";
  release(answers);
  assert.equal(await first, false, "old A request was superseded by B even though back on A");
  network = "b";
  assert.equal(await detect(), true);
  assert.equal(calls, 6);
});

test("reject a network change during lookup even before the next call", async () => {
  let network = "office";
  const detect = createTunDetector({ isFake, networkKey: () => network, lookup: async () => {
    network = "guest";
    return answers;
  } });
  assert.equal(await detect(), false);
  assert.equal(await detect(), true);
  network = "";
  assert.equal(await detect(), false);
});

test("a stalled lookup times out and late answers cannot revive its short negative cache", { timeout: 1500 }, async () => {
  let release, calls = 0, now = 0;
  const slow = new Promise(resolve => { release = resolve; });
  const detect = createTunDetector({
    isFake, timeoutMs: 10, now: () => now, networkKey: () => "wifi",
    lookup: () => { calls++; return slow; }
  });
  assert.deepEqual(await Promise.all([detect(), detect()]), [false, false]);
  release(answers);
  now = 29_999;
  assert.equal(await detect(), false);
  assert.equal(calls, 3);
  now++;
  assert.equal(await detect(), true);
  assert.equal(calls, 6);
});

test("no active interface or missing DNS configuration cannot prove a TUN", async t => {
  let up = false, servers = ["127.0.0.1"];
  t.mock.method(dns, "getServers", () => servers);
  t.mock.method(os, "networkInterfaces", () => up
    ? { eth0: [{ address: "10.0.0.1", internal: false }] }
    : { lo: [{ address: "127.0.0.1", internal: true }] });
  const detect = createTunDetector({ isFake, lookup: async () => answers });
  assert.equal(await detect(), false);
  up = true;
  assert.equal(await detect(), true);
  servers = [];
  assert.equal(await detect(), false);
});
