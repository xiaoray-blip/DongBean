// Minimal DNS wire codec for the crawler's A/AAAA DoH requests. The caller
// applies the same alias-chain and address policy to wire and JSON answers.
import { isCrawlHostname } from "./cn-filter.mjs";

function check(ok) {
  if (!ok) throw new Error("invalid DNS message");
}

function question(host, type) {
  check(isCrawlHostname(host) && /^[a-zA-Z0-9.-]+$/.test(host));
  check(type === "A" || type === "AAAA");
  return { name: host.toLowerCase().replace(/\.$/, ""), type: type === "A" ? 1 : 28 };
}

export function encodeDnsQuery(host, type) {
  const q = question(host, type);
  // A label length replaces each dot, plus the first length and root octet.
  const packet = Buffer.alloc(12 + q.name.length + 2 + 4);
  packet.writeUInt16BE(0x0100, 2); // RD, zero transaction ID
  packet.writeUInt16BE(1, 4);
  let offset = 12;
  for (const label of q.name.split(".")) {
    packet[offset++] = label.length;
    offset += packet.write(label, offset, "ascii");
  }
  offset++; // zero root
  packet.writeUInt16BE(q.type, offset);
  packet.writeUInt16BE(1, offset + 2); // IN
  return packet;
}

export function decodeDnsMessage(packet, host, type) {
  const q = question(host, type);
  check(Buffer.isBuffer(packet) && packet.length >= 12 && packet.length <= 65535);
  check(packet.readUInt16BE(0) === 0);
  // QR=1, standard opcode, TC=0, reserved Z=0, NOERROR.
  check((packet.readUInt16BE(2) & 0xfa4f) === 0x8000);
  check(packet.readUInt16BE(4) === 1);
  const answers = packet.readUInt16BE(6);
  const additionalStart = answers + packet.readUInt16BE(8);
  const total = additionalStart + packet.readUInt16BE(10);
  check(total <= 128);

  let offset = 12;
  // Only completed names supply compression targets. This excludes cycles,
  // forward references and pointers into the middle of labels or other fields.
  const suffixes = new Map();
  function readName(end = packet.length, mailbox = false) {
    const labels = [];
    let suffix = "";
    while (true) {
      check(offset < end);
      const start = offset;
      const size = packet[offset++];
      if (size === 0 || (size & 0xc0) === 0xc0) {
        if (size !== 0) {
          check(offset < end);
          const target = ((size & 63) << 8) | packet[offset++];
          check(suffixes.has(target));
          suffix = suffixes.get(target);
        }
        suffixes.set(start, suffix);
        break;
      }
      check(size <= 63 && offset + size <= end && labels.length < 127);
      const label = packet.toString("latin1", offset, offset + size);
      // SOA RNAME stores the mailbox local part in one arbitrary label.
      if (!mailbox || labels.length) check(/^[a-zA-Z0-9_-]+$/.test(label));
      labels.push({ start, label: label.toLowerCase() });
      offset += size;
    }
    for (const { start, label } of labels.reverse()) {
      suffix = suffix ? label + "." + suffix : label;
      check(suffix.length <= 253);
      suffixes.set(start, suffix);
    }
    return suffix;
  }

  check(readName() === q.name && offset + 4 <= packet.length);
  check(packet.readUInt16BE(offset) === q.type && packet.readUInt16BE(offset + 2) === 1);
  offset += 4;

  const records = [];
  let seenOpt = false;
  for (let i = 0; i < total; i++) {
    const name = readName();
    check(offset + 10 <= packet.length);
    const rrType = packet.readUInt16BE(offset);
    const rrClass = packet.readUInt16BE(offset + 2);
    const TTL = packet.readUInt32BE(offset + 4);
    const size = packet.readUInt16BE(offset + 8);
    offset += 10;
    const end = offset + size;
    check(end <= packet.length);
    if (i < answers) {
      check(isCrawlHostname(name) && (rrType === q.type || rrType === 5) && TTL <= 0x7fffffff);
    }
    if (rrType !== 41) check(rrClass === 1);

    let data;
    if (rrType === 1) {
      check(size === 4);
      data = packet.subarray(offset, end).join(".");
      offset = end;
    } else if (rrType === 28) {
      check(size === 16);
      const groups = [];
      for (; offset < end; offset += 2) groups.push(packet.readUInt16BE(offset).toString(16));
      data = groups.join(":");
    } else if (rrType === 5 || rrType === 2) { // CNAME or NS
      data = readName(end);
      if (i < answers) check(isCrawlHostname(data));
    } else if (rrType === 6) { // SOA in a negative response
      readName(end);
      readName(end, true);
      offset += 20; // serial, refresh, retry, expire, minimum
    } else if (rrType === 41) { // OPT: extended RCODE and EDNS version must be zero
      check(i >= additionalStart && !seenOpt && name === "" && (TTL >>> 16) === 0);
      seenOpt = true;
      while (offset < end) {
        check(offset + 4 <= end);
        offset += 4 + packet.readUInt16BE(offset + 2);
      }
    } else {
      offset = end; // opaque authority/additional data
    }
    check(offset === end);
    if (i < answers) records.push({ name, type: rrType, TTL, data });
  }
  check(offset === packet.length);
  return { Status: 0, TC: false, Question: [q], Answer: records };
}
