import { initialAngles, maxLength, parseStudio } from "./labStudio";

type Score = NonNullable<ReturnType<typeof parseStudio>["score"]>;
type Shape = Score["shapes"][number];

const width = 640, height = 400;
const ticksPerBeat = 480;
const stepTicks = ticksPerBeat / 2; // Each LabStudio step is one eighth note.

// Only serialize validated numbers and the six-digit colours from parseStudio.
// No source text, comments, IDs, CSS or resource references enter the result.
function n(value: number) {
  if (!Number.isFinite(value) || Math.abs(value) > 6400) throw Error("绘图数值超出范围");
  return Number(value.toFixed(6));
}

function rect(x: number, y: number, w: number, h: number, color: string) {
  // Canvas permits negative dimensions and SVG requires positive ones.
  return `<rect x="${n(x + Math.min(w, 0))}" y="${n(y + Math.min(h, 0))}" width="${n(Math.abs(w))}" height="${n(Math.abs(h))}" fill="${color}"/>`;
}

function cube({ args: [cx, cy, size], color }: Shape) {
  // Match drawStudio's initial perspective, back-to-front order and translucent faces.
  const { yaw, pitch } = initialAngles;
  const a = Math.cos(yaw), b = Math.sin(yaw), c = Math.cos(pitch), d = Math.sin(pitch);
  const vertices = Array.from({ length: 8 }, (_, i) => {
    const x = (i & 1 ? 1 : -1) * size / 2;
    const y = (i & 2 ? 1 : -1) * size / 2;
    const z = (i & 4 ? 1 : -1) * size / 2;
    const z1 = z * a - x * b;
    const depth = y * d + z1 * c;
    const p = 980 / (980 - depth);
    return { x: n(cx + (x * a + z * b) * p), y: n(cy + (y * c - z1 * d) * p), depth };
  });
  const faces = [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]];
  const depth = (face: number[]) => face.reduce((sum, i) => sum + vertices[i].depth, 0);
  return faces.sort((u, v) => depth(u) - depth(v)).map(face => {
    const front = depth(face) > 0;
    const points = face.map(i => vertices[i].x + "," + vertices[i].y).join(" ");
    return `<polygon points="${points}" fill="${color}" fill-opacity="${front ? 0.266667 : 0.070588}" stroke="${color}" stroke-opacity="${front ? 1 : 0.333333}" stroke-width="2" stroke-linejoin="round"/>`;
  }).join("\n");
}

function draw(shape: Shape): string {
  const { kind, color, args } = shape;
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw Error("无效色值");
  const [x, y, z, w, a, b] = args.map(n);
  switch (kind) {
    case "底色": return rect(0, 0, width, height, color);
    case "矩形": return rect(x, y, z, w, color);
    case "圆": return `<circle cx="${x}" cy="${y}" r="${z}" fill="${color}"/>`;
    case "线": return `<line x1="${x}" y1="${y}" x2="${z}" y2="${w}" stroke-width="${a}" stroke="${color}" stroke-linecap="round"/>`;
    case "三角": return `<polygon points="${x},${y} ${z},${w} ${a},${b}" fill="${color}"/>`;
    case "立方体": return cube(shape);
  }
}

function vector(shapes: Shape[]) {
  if (!shapes.length) return "";
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    rect(0, 0, width, height, "#f1ebdc"),
    ...shapes.map(draw),
    "</svg>"
  ].join("\n");
  if (svg.length > 262144) throw Error("矢量作品过大");
  return svg;
}

// Standard MIDI File type 0, single piano track, big-endian headers.
// Even a full bar sequence of 48 rests fits a two-byte variable-length delta.
function midi({ notes, bpm }: Score) {
  const tempo = Math.round(60_000_000 / bpm);
  const track = [0, 0xff, 0x51, 3, tempo >> 16, (tempo >> 8) & 255, tempo & 255, 0, 0xc0, 0];
  function event(ticks: number, ...bytes: number[]) {
    if (ticks < 0 || ticks >= 16384) throw Error("音符时长超出范围");
    if (ticks >= 128) track.push(128 | (ticks >> 7));
    track.push(ticks & 127, ...bytes);
  }
  let wait = 0;
  for (const hz of notes) {
    if (hz === 0) {
      wait += stepTicks;
      continue;
    }
    const key = Math.round(69 + 12 * Math.log2(hz / 440));
    if (!Number.isInteger(key) || key < 48 || key > 95) throw Error("音高超出范围");
    event(wait, 0x90, key, 84);
    event(stepTicks, 0x80, key, 0);
    wait = 0;
  }
  event(wait, 0xff, 0x2f, 0);
  const size = track.length;
  const bytes = [
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, ticksPerBeat >> 8, ticksPerBeat & 255,
    0x4d, 0x54, 0x72, 0x6b, 0, 0, size >> 8, size & 255,
    ...track
  ];
  return btoa(String.fromCharCode(...bytes));
}

export function compositionV2(source: string) {
  if (typeof source !== "string" || source.length > maxLength) throw Error("作品须为 6000 字以内的纯文本");
  // Comments are optional labels. Reject markup, URIs and code even in ignored lines.
  for (const raw of source.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("//") && !/^\/\/[\p{L}\p{N}\p{Zs}\t，。！？、：_-]*$/u.test(line)) {
      throw Error("注释仅支持简短文字，请移除链接和代码");
    }
  }
  const { score, error } = parseStudio(source);
  if (!score) throw Error(error);
  const noteCount = score.notes.filter(hz => hz > 0).length;
  if (!noteCount && !score.shapes.length) throw Error("请添加图形或可听的音符");
  return {
    svg: vector(score.shapes),
    midiBase64: noteCount ? midi(score) : "",
    bpm: score.bpm,
    shapeCount: score.shapes.length,
    noteCount,
    steps: score.notes.length,
    durationSeconds: noteCount ? score.notes.length * 30 / score.bpm : 0
  };
}
