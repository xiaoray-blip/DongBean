// Deterministic DNS wire packets only. No network or DNS calls.
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeDnsMessage, encodeDnsQuery } from "../lib/dnsMessage.mjs";

const bytes = value => Buffer.from(value.replace(/\s/g, ""), "hex");
const host = "example.com";
const qname = "076578616d706c6503636f6d00";
const a = qname + "00010001";
const aaaa = qname + "001c0001";
const header = "0000 8180 0001 0001 0000 0000";
const record = "c00c 0001 0001 0000003c 0004 01010101";
const valid = bytes(header + a + record);
const decode = (buf, type = "A") => decodeDnsMessage(buf, host, type);

test("A and AAAA queries have ID zero, RD, an absolute hostname and one IN question", () => {
  assert.deepEqual(encodeDnsQuery("EXAMPLE.com.", "A"), bytes("0000 0100 0001 0000 0000 0000" + a));
  assert.deepEqual(encodeDnsQuery(host, "AAAA"), bytes("0000 0100 0001 0000 0000 0000" + aaaa));
  for (const domain of ["127.0.0.1", "no.lan", "a..com", "a".repeat(64) + ".com", null]) {
    assert.throws(() => encodeDnsQuery(domain, "A"));
  }
  for (const type of ["ANY", "MX", "toString", 1]) assert.throws(() => encodeDnsQuery(host, type));
});

test("a compressed owner and a previous CNAME target decode to DNS JSON", () => {
  const alias = "c00c 0005 0001 0000003c 0006 0363646ec00c";
  const packet = bytes("0000 8180 0001 0002 0000 0000" + a + alias +
    "c029 0001 0001 0000000a 0004 08080808");
  assert.deepEqual(decode(packet), {
    Status: 0, TC: false, Question: [{ name: host, type: 1 }],
    Answer: [{ name: host, type: 5, TTL: 60, data: "cdn.example.com" },
      { name: "cdn.example.com", type: 1, TTL: 10, data: "8.8.8.8" }]
  });
  assert.equal(decode(valid).Answer[0].data, "1.1.1.1");
  const v6 = bytes(header + aaaa + "c00c 001c 0001 0000000c 0010 26064700470000000000000000001111");
  assert.equal(new URL("https://[" + decode(v6, "AAAA").Answer[0].data + "]").hostname, "[2606:4700:4700::1111]");
});

test("empty AAAA with an SOA, glue and OPT never supplies the glue as an answer", () => {
  const nodata = bytes("0000 8180 0001 0000 0001 0002" + aaaa +
    "c00c 0006 0001 0000003c 0020 026e73c00c 046d61696cc00c" + "00000001".repeat(5) +
    record + "00 0029 04d0 00000000 0000");
  assert.deepEqual(decode(nodata, "AAAA").Answer, []);
  assert.throws(() => decode(nodata.subarray(0,-1), "AAAA"));
  nodata[nodata.length - 6] = 1; // extended RCODE
  assert.throws(() => decode(nodata, "AAAA"));
});

test("rejects bad headers, questions, counts, lengths, classes and answer types", () => {
  for (let end = 0; end < valid.length; end++) assert.throws(() => decode(valid.subarray(0, end)));
  assert.throws(() => decode(Buffer.concat([valid, Buffer.from([0])])));
  assert.throws(() => decodeDnsMessage(valid, "different.example", "A"));
  assert.throws(() => decode(valid, "AAAA"));
  for (const [offset, value] of [[0,1],[2,0x0180],[2,0x8980],[2,0x8380],[2,0x8183],
    [4,2],[6,129],[8,65535],[10,1],[27,2],[31,28],[31,16],[33,3],[39,3],[39,5]]) {
    const bad = Buffer.from(valid);
    bad.writeUInt16BE(value, offset);
    assert.throws(() => decode(bad));
  }
  for (const data of ["0001 c0", "0003 c00c00", "0002 c029", "0006 0363646ec029"]) {
    assert.throws(() => decode(bytes(header + a + "c00c 0005 0001 0000003c " + data)));
  }
});

test("compression pointers must refer to a previously decoded label boundary", () => {
  for (const owner of ["c01d", "c000", "c00d", "c020", "ffff", "0363646ec01d", "40", "80", "03612e62c00c"]) {
    assert.throws(() => decode(bytes(header + a + record.replace("c00c", owner))));
  }
  const expanded = ("3f" + "61".repeat(63)).repeat(4) + "c00c";
  assert.throws(() => decode(bytes(header + a + record.replace("c00c", expanded))));
});

test("size limits and RDATA boundaries apply even when the packet has enough bytes", () => {
  const badV6 = bytes(header + aaaa + "c00c 001c 0001 0000000c 000f" + "01".repeat(15));
  assert.throws(() => decode(badV6, "AAAA"));
  const additional = "0000 8180 0001 0000 0000 0001" + a;
  for (const rr of [
    "c00c 0006 0001 0000003c 0017 c00cc00c" + "00".repeat(19),
    "00 0029 04d0 00000000 0004 000c0001",
    "00 0029 04d0 00010000 0000",
    "c00c 0029 04d0 00000000 0000",
    "00 000a 0001 0000003c ffff" + "00".repeat(65535)
  ]) assert.throws(() => decode(bytes(additional + rr)));
  // Each of these 129 records is valid in isolation.
  assert.throws(() => decode(bytes("0000 8180 0001 0081 0000 0000" + a + record.repeat(129))));
});

test("a dot inside a SOA mailbox label is allowed only as opaque metadata", () => {
  const mailbox = "03612e62c00c"; // a.b@example.com
  const packet = bytes("0000 8180 0001 0000 0001 0000" + a +
    "c00c 0006 0001 0000003c 001c c00c" + mailbox + "00000001".repeat(5));
  assert.deepEqual(decode(packet).Answer, []);
  assert.throws(() => decode(bytes(header + a + "c00c 0005 0001 0000003c 0006" + mailbox)));
});
