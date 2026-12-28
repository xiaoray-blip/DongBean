const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { buildSync } = require("esbuild");

const lib = { exports: {} };
new Function("module", buildSync({
  stdin: {
    contents: 'export {compositionV2} from "./compositionV2"; export {samples} from "./labStudio";',
    resolveDir: path.resolve(__dirname, "../src/lib")
  }, platform: "node", format: "cjs", write: false, bundle: true
}).outputFiles[0].text)(lib);
const { compositionV2, samples } = lib.exports;

// Read the binary independently, including the last rest and the encoded chunk size.
function decodeMidi(base64) {
  const bytes = Buffer.from(base64, "base64");
  assert.equal(bytes.toString("base64"), base64);
  assert.equal(bytes.toString("ascii", 0, 4), "MThd");
  assert.equal(bytes.readUInt32BE(4), 6);
  assert.equal(bytes.readUInt16BE(8), 0);
  assert.equal(bytes.readUInt16BE(10), 1);
  assert.equal(bytes.readUInt16BE(12), 480);
  assert.equal(bytes.toString("ascii", 14, 18), "MTrk");
  assert.equal(bytes.readUInt32BE(18), bytes.length - 22);
  let position = 22, tick = 0, tempo, program, end;
  const events = [];
  const read = () => bytes.readUInt8(position++);
  function variable() {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const byte = read();
      value = value * 128 + (byte & 127);
      if (byte < 128) return value;
    }
    assert.fail("invalid variable-length value");
  }
  while (position < bytes.length) {
    tick += variable();
    const status = read();
    if (status === 0xff) {
      const type = read(), size = variable();
      if (type === 0x51) {
        assert.equal(size, 3);
        tempo = bytes.readUIntBE(position, 3);
      } else {
        assert.equal(type, 0x2f);
        assert.equal(size, 0);
        assert.equal(position, bytes.length);
        end = tick;
      }
      position += size;
    } else if (status === 0xc0) {
      program = read();
    } else {
      assert.ok(status === 0x90 || status === 0x80);
      const key = read(), velocity = read();
      assert.ok(key < 128 && velocity < 128);
      assert.equal(status === 0x90, velocity > 0);
      events.push([tick, status === 0x90 ? "on" : "off", key]);
    }
  }
  assert.equal(program, 0);
  assert.ok(tempo > 0 && end > 0);
  return { tempo, events, end };
}

test("支持全部现有工坊范例，结果可重复，图形中无外部引用或脚本", () => {
  for (const { code } of samples) {
    const result = compositionV2(code);
    assert.deepEqual(compositionV2(code), result);
    assert.match(result.svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="640" height="400" viewBox="0 0 640 400">/);
    assert.match(result.svg, /<\/svg>$/);
    assert.doesNotMatch(result.svg, /href|url\(|script|style=|onload|data:|undefined|NaN|Infinity/i);
    const midi = decodeMidi(result.midiBase64);
    assert.equal(midi.events.length, result.noteCount * 2);
    assert.equal(midi.tempo, Math.round(60e6 / result.bpm));
    assert.equal(midi.end, result.steps * 240);
  }
});

test("图形静态导出，处理负宽高、半径、线宽、三角及立方体六面，注释不进入文件", () => {
  const result = compositionV2([
    "// 个人作品 01", "底色 #134555", "矩形 50 20 -42 -19 #123456", "圆 .5 2 1 #eeeeee",
    "线 1 2 3 4 .5 #abbadc", "三角 1 2 3 4 5 6 #AABBCC", "立方体 300 200 80 #990011"
  ].join("\r\n"));
  assert.equal(result.shapeCount, 6);
  assert.equal(result.midiBase64, "");
  assert.equal(result.durationSeconds, 0);
  assert.doesNotMatch(result.svg, /个人作品/);
  assert.match(result.svg, /<rect x="8" y="1" width="42" height="19" fill="#123456"\/>/);
  assert.match(result.svg, /<circle cx="0.5" cy="2" r="1"/);
  assert.match(result.svg, /<line x1="1" y1="2" x2="3" y2="4" stroke-width="0.5"/);
  assert.match(result.svg, /<polygon points="1,2 3,4 5,6" fill="#AABBCC"/);
  assert.equal(result.svg.match(/<polygon /g).length, 7);
});

test("MIDI 单音轨使用八分音符，保留前中后休止、升号、重复音和多行旋律", () => {
  const result = compositionV2("速度 120\n旋律 - C3 F#4 -\n旋律 A4 A4 B6 - -");
  assert.equal(result.svg, "");
  assert.equal(result.noteCount, 5);
  assert.equal(result.steps, 9);
  assert.equal(result.durationSeconds, 2.25);
  assert.deepEqual(decodeMidi(result.midiBase64), {
    tempo: 500000, end: 2160, events: [
      [240, "on", 48], [480, "off", 48], [480, "on", 66], [720, "off", 66],
      [960, "on", 69], [1200, "off", 69], [1200, "on", 69], [1440, "off", 69],
      [1440, "on", 95], [1680, "off", 95]
    ]
  });
});

test("最大绘图与旋律规模、最长休止均可生成有界结果", () => {
  const cubes = compositionV2("立方体 -1600 -1600 420 #ffaa22\n".repeat(128));
  assert.ok(cubes.svg.length <= 262144);
  assert.equal(cubes.svg.match(/<polygon /g).length, 128 * 6);
  const full = compositionV2("速度 60\n旋律 " + "C4 ".repeat(48));
  assert.equal(full.durationSeconds, 24);
  assert.equal(decodeMidi(full.midiBase64).events.length, 96);
  const leadingRests = compositionV2("旋律 " + "- ".repeat(47) + "C4");
  assert.equal(decodeMidi(leadingRests.midiBase64).events[0][0], 47 * 240);
});

test("拒绝脚本、文件、外链、畸形输入、纯休止和超出限制的命令", () => {
  for (const invalid of [
    null, {}, "", "旋律 - - -", "速度 201\n旋律 C4", "旋律 B#6", "旋律 " + "C4 ".repeat(49),
    "底色 #ffccaa\n".repeat(129), "旋律 F#4" + " ".repeat(6000),
    "圆 0 0 Infinity #abcdef", "线 1 2 3 4 -1 #123456", "立方体 100 100 421 #123123",
    '底色 #123456" onload="alert(1)', "<script>1</script>", "底色 url(https://example.org)",
    "底色 #000000\n// https://example.org", "旋律 C4\n// <script/>", "旋律 C4\n// javascript:alert(1)",
    "旋律 C4\n// file:///example", "旋律 C4\n// fetch('example')", "constructor #111111", "__proto__ #000000"
  ]) assert.throws(() => compositionV2(invalid));
});
