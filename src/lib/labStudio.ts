export const studioSyntax = "画布 640×400，左上角是 (0,0)。每行一条，空格分隔，不写行号。色为 #RRGGBB。" +
  "命令：底色 色 | 圆 x y 半径 色 | 线 x1 y1 x2 y2 线宽 色 | 矩形 x y 宽 高 色 | 三角 x1 y1 x2 y2 x3 y3 色 | " +
  "立方体 中心x 中心y 边长 色 | 速度 BPM | 旋律 C4 E4 G4 - A4。速度 60 到 200，音名 C3 至 B6，可升半音如 F#4，- 表示休止。最多 128 行和 48 个音。";

export const studioExample = `底色 #133638
圆 437 137 89 #efd59e
圆 124 112 3 #e6bc81
圆 202 68 2 #faf2d7
圆 554 46 3 #e6bc81
圆 303 44 2 #faf2d7
圆 72 57 2 #faf2d7
圆 348 108 2 #e6bc81
圆 600 115 2 #faf2d7
三角 -70 260 119 143 359 260 #426966
三角 69 260 278 155 512 260 #54847b
三角 190 260 318 182 570 260 #426966
三角 400 260 583 140 780 260 #2a5755
三角 -45 173 255 260 -45 260 #214947
矩形 0 260 640 140 #39716c
线 0 261 640 261 3 #a4be9e
线 378 270 515 270 3 #ecd29c
线 390 278 500 278 3 #e3bf88
线 397 286 453 286 2 #f4dfa8
线 416 292 482 292 2 #afbf95
线 382 302 434 302 3 #96b598
线 448 312 475 312 2 #eed39a
线 407 323 452 323 2 #f6daaa
线 55 301 127 301 2 #61968a
线 161 282 222 282 2 #a4be9e
三角 0 295 0 400 502 400 #184040
三角 640 303 640 400 197 400 #102c32
三角 19 332 66 137 113 332 #102c32
三角 84 346 121 231 158 346 #102c32
三角 498 361 537 218 576 361 #102c32
三角 528 361 582 146 636 361 #102c32
立方体 239 179 87 #ffb567
速度 85
旋律 E4 G4 B4 D5 B4 G4 E4 - D4 E4 G4 A4 G4 E4 D4 -`;

export const samples = [
  { title: "月下浮岛", code: studioExample },
  { title: "折纸飞鸟", code: `底色 #fae7bb
圆 452 148 112 #f89c65
矩形 0 250 640 150 #ebcb8f
三角 0 270 499 313 0 400 #8bb5a1
三角 640 279 640 400 75 400 #346e6a
三角 0 400 242 339 492 400 #184444
三角 88 148 279 194 313 250 #155a50
三角 217 50 313 250 371 170 #ffffff
三角 217 50 266 185 313 250 #d8b97e
三角 371 170 313 250 414 128 #2e7871
三角 414 128 396 155 473 156 #123e3c
三角 313 250 233 185 371 170 #77aa9e
线 407 274 512 274 4 #fff2cf
线 391 287 451 287 2 #fff2cf
线 453 295 488 295 3 #fff2cf
速度 124
旋律 D4 F#4 A4 D5 E5 D5 A4 - B4 A4 F#4 E4 D4` },
  { title: "玻璃和弦", code: `底色 #13243b
圆 320 200 172 #1b3752
圆 320 200 145 #214760
圆 320 200 116 #13243b
线 48 200 592 200 2 #4c7289
立方体 109 200 55 #f5c470
立方体 210 200 72 #8cccc4
立方体 320 200 90 #eb896f
立方体 430 200 72 #8cccc4
立方体 531 200 55 #f5c470
速度 98
旋律 C4 E4 G4 B4 C5 B4 G4 E4 D4 F4 A4 C5 D5 C5 A4 F4
旋律 E4 G4 B4 D5 E5 D5 B4 G4 C5 - G4 E4 C4 - - -` }
];

const dimensions = { 底色: 0, 圆: 3, 矩形: 4, 线: 5, 三角: 6, 立方体: 3 };
type Shape = { kind: keyof typeof dimensions; args: number[]; color: string };
type Score = { shapes: Shape[]; bpm: number; notes: number[] };
export const maxLength = 6000;

function requireNumber(raw: string, lo: number, hi: number) {
  const n = Number(raw);
  if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(raw) || !Number.isFinite(n) || n < lo || n > hi) {
    throw Error(`请填写 ${lo} 至 ${hi} 之间的数字`);
  }
  return n;
}

function frequency(note: string) {
  if (note === "-") return 0;
  const parts = /^([A-G])(#?)([3-6])$/i.exec(note);
  if (!parts) throw Error("音名请用 C3 到 B6，如 E4、F#4 或 -");
  const step = [0, 2, 4, 5, 7, 9, 11]["CDEFGAB".indexOf(parts[1].toUpperCase())];
  const semitones = (Number(parts[3]) - 4) * 12 + step + parts[2].length - 9;
  if (semitones > 26) throw Error("音高不能超过 B6");
  return 440 * Math.pow(2, semitones / 12);
}

// This is a closed, bounded drawing language. No scripts, imports, paths or URLs.
export function parseStudio(code: string): { score: Score | null; error: string } {
  if (code.length > maxLength) return { score: null, error: `作品请控制在 ${maxLength} 字内` };
  const score: Score = { shapes: [], bpm: 100, notes: [] };
  const lines = code.trimEnd().split(/\r?\n/);
  if (lines.length > 128) return { score: null, error: "作品请控制在 128 行内" };
  let line = 0;
  try {
    for (const source of lines) {
      line++;
      const text = source.trim();
      if (!text || text.startsWith("//")) continue;
      const [command, ...values] = text.split(/\s+/);
      if (command === "速度") {
        if (values.length !== 1) throw Error("速度只需一个数字");
        score.bpm = requireNumber(values[0], 60, 200);
      } else if (command === "旋律") {
        if (!values.length || score.notes.length + values.length > 48) throw Error("请填写音名，全曲最多 48 个音");
        score.notes.push(...values.map(frequency));
      } else {
        if (!Object.hasOwn(dimensions, command)) throw Error("不认识这条指令，请查看下方语法");
        const kind = command as Shape["kind"];
        const color = values.pop();
        if (values.length !== dimensions[kind]) throw Error(`${kind}需要 ${dimensions[kind]} 个数字和颜色`);
        if (!color || !/^#[a-fA-F0-9]{6}$/.test(color)) throw Error("请用六位色值，如 #125343");
        const args = values.map(v => requireNumber(v, -1600, 1600));
        if (kind === "立方体") requireNumber(values[2], 1, 420);
        if (kind === "圆") requireNumber(values[2], 1, 1600);
        if (kind === "线") requireNumber(values[4], 0.5, 200);
        score.shapes.push({ kind, args, color });
      }
    }
    if (!score.shapes.length && !score.notes.length) throw Error("添加一个图形或一段旋律");
    return { score, error: "" };
  } catch (err) {
    return { score: null, error: `第 ${line} 行 · ${(err as Error).message}` };
  }
}

type Context = CanvasRenderingContext2D;
export type Angles = { yaw: number; pitch: number };
export const initialAngles = { yaw: 0.62, pitch: -0.39 };

function cube(ctx: Context, shape: Shape, { yaw, pitch }: Angles) {
  const [cx, cy, size] = shape.args;
  const a = Math.cos(yaw), b = Math.sin(yaw), c = Math.cos(pitch), d = Math.sin(pitch);
  const vertices = Array.from({ length: 8 }, (_, i) => {
    const x = (i & 1 ? 1 : -1) * size / 2;
    const y = (i & 2 ? 1 : -1) * size / 2;
    const z = (i & 4 ? 1 : -1) * size / 2;
    const z1 = z * a - x * b;
    const depth = y * d + z1 * c;
    const p = 980 / (980 - depth);
    return { x: cx + (x * a + z * b) * p, y: cy + (y * c - z1 * d) * p, depth };
  });
  const faces = [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]];
  const depth = (face: number[]) => face.reduce((sum, i) => sum + vertices[i].depth, 0);
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  for (const face of faces.sort((u, v) => depth(u) - depth(v))) {
    ctx.beginPath();
    for (const i of face) ctx.lineTo(vertices[i].x, vertices[i].y);
    ctx.closePath();
    ctx.fillStyle = shape.color + (depth(face) > 0 ? "44" : "12");
    ctx.strokeStyle = shape.color + (depth(face) > 0 ? "ff" : "55");
    ctx.fill();
    ctx.stroke();
  }
}

export function drawStudio(canvas: HTMLCanvasElement, score: Score | null, angles: Angles) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(canvas.width / 640, 0, 0, canvas.height / 400, 0, 0);
  ctx.fillStyle = "#f1ebdc";
  ctx.fillRect(0, 0, 640, 400);
  if (!score) return;
  for (const shape of score.shapes) {
    const { kind, args, color } = shape;
    const [x, y, z, w, a, b] = args;
    ctx.fillStyle = ctx.strokeStyle = color;
    if (kind === "底色") ctx.fillRect(0, 0, 640, 400);
    if (kind === "矩形") ctx.fillRect(x, y, z, w);
    if (kind === "圆") {
      ctx.beginPath();
      ctx.arc(x, y, z, 0, 2 * Math.PI);
      ctx.fill();
    }
    if (kind === "线" || kind === "三角") {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(z, w);
      if (kind === "线") {
        ctx.lineWidth = a;
        ctx.lineCap = "round";
        ctx.stroke();
      } else {
        ctx.lineTo(a, b);
        ctx.closePath();
        ctx.fill();
      }
    }
    if (kind === "立方体") cube(ctx, shape, angles);
  }
}
