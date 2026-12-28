import { useEffect, useRef, useState } from "react";
import {WorldBuild} from "../world/WorldStudio";
import { type ComponentInstance } from "../protocol";

export function Interactive3DViewport() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rot, setRot] = useState({ yaw: 0.62, pitch: 0.42, zoom: 1.0 });
  const dragRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);

  useEffect(() => {
    const cvs = canvasRef.current;
    if (!cvs) return;
    const ctx = cvs.getContext("2d");
    if (!ctx) return;
    const w = cvs.width;
    const h = cvs.height;
    ctx.clearRect(0, 0, w, h);

    const cy = Math.cos(rot.yaw);
    const sy = Math.sin(rot.yaw);
    const cp = Math.cos(rot.pitch);
    const sp = Math.sin(rot.pitch);

    const project = (x: number, y: number, z: number) => {
      const rx = x * cy - z * sy;
      const rz = x * sy + z * cy;
      const ry = y * cp - rz * sp;
      const fz = y * sp + rz * cp + 5.2;
      const scale = (220 * rot.zoom) / Math.max(1.2, fz);
      return { x: w / 2 + rx * scale, y: h / 2 + ry * scale, depth: fz };
    };

    // 绘制 3D 立体模块
    const blocks = [
      { cx: -0.75, cy: 0, cz: -0.75, sx: 0.58, sy: 0.22, sz: 0.58, color: "#2b7a6f", label: "模块 A" },
      { cx: 0.75, cy: 0, cz: -0.75, sx: 0.58, sy: 0.22, sz: 0.58, color: "#3b82f6", label: "模块 B" },
      { cx: -0.75, cy: 0, cz: 0.75, sx: 0.58, sy: 0.22, sz: 0.58, color: "#d97706", label: "模块 C" },
      { cx: 0.75, cy: 0, cz: 0.75, sx: 0.58, sy: 0.32, sz: 0.58, color: "#7c3aed", label: "模块 D" }
    ];

    // 基板
    const basePts = [
      project(-1.65, 0.24, -1.65),
      project(1.65, 0.24, -1.65),
      project(1.65, 0.24, 1.65),
      project(-1.65, 0.24, 1.65)
    ];
    ctx.beginPath();
    basePts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.fillStyle = "rgba(31, 111, 99, 0.10)";
    ctx.strokeStyle = "rgba(100, 116, 139, 0.45)";
    ctx.lineWidth = 1.2;
    ctx.fill();
    ctx.stroke();

    for (const b of blocks) {
      const verts = [
        project(b.cx - b.sx, b.cy - b.sy, b.cz - b.sz),
        project(b.cx + b.sx, b.cy - b.sy, b.cz - b.sz),
        project(b.cx + b.sx, b.cy - b.sy, b.cz + b.sz),
        project(b.cx - b.sx, b.cy - b.sy, b.cz + b.sz),
        project(b.cx - b.sx, b.cy + b.sy, b.cz - b.sz),
        project(b.cx + b.sx, b.cy + b.sy, b.cz - b.sz),
        project(b.cx + b.sx, b.cy + b.sy, b.cz + b.sz),
        project(b.cx - b.sx, b.cy + b.sy, b.cz + b.sz)
      ];
      const edges = [
        [0, 1], [1, 2], [2, 3], [3, 0],
        [4, 5], [5, 6], [6, 7], [7, 4],
        [0, 4], [1, 5], [2, 6], [3, 7]
      ];
      ctx.beginPath();
      ctx.moveTo(verts[0].x, verts[0].y);
      ctx.lineTo(verts[1].x, verts[1].y);
      ctx.lineTo(verts[2].x, verts[2].y);
      ctx.lineTo(verts[3].x, verts[3].y);
      ctx.closePath();
      ctx.fillStyle = b.color + "33";
      ctx.fill();

      ctx.strokeStyle = b.color;
      ctx.lineWidth = 1.6;
      for (const [u, v] of edges) {
        ctx.beginPath();
        ctx.moveTo(verts[u].x, verts[u].y);
        ctx.lineTo(verts[v].x, verts[v].y);
        ctx.stroke();
      }
      const center = project(b.cx, b.cy - b.sy - 0.1, b.cz);
      ctx.fillStyle = b.color;
      ctx.font = "11px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(b.label, center.x, center.y);
    }
  }, [rot]);

  return (
    <div className="pf-3d-box">
      <canvas
        ref={canvasRef}
        width={480}
        height={290}
        className="pf-3d-canvas"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = { x: e.clientX, y: e.clientY, yaw: rot.yaw, pitch: rot.pitch };
        }}
        onPointerMove={(e) => {
          if (!dragRef.current) return;
          const dx = (e.clientX - dragRef.current.x) * 0.01;
          const dy = (e.clientY - dragRef.current.y) * 0.01;
          setRot((r) => ({
            ...r,
            yaw: dragRef.current!.yaw + dx,
            pitch: Math.max(-1.2, Math.min(1.2, dragRef.current!.pitch + dy))
          }));
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onWheel={(e) => {
          e.preventDefault();
          setRot((r) => ({
            ...r,
            zoom: Math.max(0.6, Math.min(1.8, r.zoom + (e.deltaY < 0 ? 0.08 : -0.08)))
          }));
        }}
      />
      <small className="pf-drop-hint">拖拽旋转三维模型场景 · 滚轮缩放视角</small>
    </div>
  );
}

export default function Creative3DCanvasView({ instance }: { instance: ComponentInstance }) {
  const [tab, setTab] = useState<"paint" | "3d">(
    instance.config.tab === "3d" ? "3d" : "paint"
  );
  const [brushColor, setBrushColor] = useState("#1f6f63");
  const [brushSize, setBrushSize] = useState(3);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);

  useEffect(() => {
    const cvs = canvasRef.current;
    if (!cvs) return;
    const ctx = cvs.getContext("2d");
    if (!ctx) return;
    if (typeof instance.config.imageDataUrl === "string" && instance.config.imageDataUrl) {
      const img = new Image();
      img.onload = () => {
        ctx.clearRect(0, 0, cvs.width, cvs.height);
        ctx.drawImage(img, 0, 0, cvs.width, cvs.height);
      };
      img.src = instance.config.imageDataUrl;
    }
  }, [instance.config.imageDataUrl]);

  return (
    <div className="pf-creative-pane">
      <header className="pf-pane-header">
        <div className="pf-seg-switch">
          <button type="button" className={tab === "paint" ? "active" : ""} onClick={() => setTab("paint")}>
            绘画画布
          </button>
          <button type="button" className={tab === "3d" ? "active" : ""} onClick={() => setTab("3d")}>
            三维设计 (3D)
          </button>
        </div>
        {tab === "3d"&&<WorldBuild/>}
        {tab === "paint" && (
          <div className="pf-row-gap">
            {["#1f6f63", "#1e293b", "#c2410c", "#4338ca"].map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`笔刷颜色 ${c}`}
                className={"pf-color-dot" + (brushColor === c ? " active" : "")}
                style={{ backgroundColor: c }}
                onClick={() => setBrushColor(c)}
              />
            ))}
            <input
              type="range"
              min={1}
              max={12}
              value={brushSize}
              onChange={(e) => setBrushSize(Number(e.target.value))}
              aria-label="笔刷粗细"
            />
            <button
              type="button"
              className="pf-text-btn"
              onClick={() => {
                const cvs = canvasRef.current;
                cvs?.getContext("2d")?.clearRect(0, 0, cvs.width, cvs.height);
              }}
            >
              清空
            </button>
          </div>
        )}
      </header>

      <div className="pf-creative-body">
        {tab === "3d" ? (
          <Interactive3DViewport />
        ) : (
          <canvas
            ref={canvasRef}
            width={500}
            height={320}
            className="pf-paint-canvas"
            onPointerDown={(e) => {
              const cvs = canvasRef.current;
              const ctx = cvs?.getContext("2d");
              if (!cvs || !ctx) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              drawingRef.current = true;
              const r = cvs.getBoundingClientRect();
              ctx.beginPath();
              ctx.moveTo(((e.clientX - r.left) / r.width) * cvs.width, ((e.clientY - r.top) / r.height) * cvs.height);
            }}
            onPointerMove={(e) => {
              if (!drawingRef.current) return;
              const cvs = canvasRef.current;
              const ctx = cvs?.getContext("2d");
              if (!cvs || !ctx) return;
              const r = cvs.getBoundingClientRect();
              ctx.strokeStyle = brushColor;
              ctx.lineWidth = brushSize;
              ctx.lineCap = "round";
              ctx.lineTo(((e.clientX - r.left) / r.width) * cvs.width, ((e.clientY - r.top) / r.height) * cvs.height);
              ctx.stroke();
            }}
            onPointerUp={() => {
              drawingRef.current = false;
            }}
          />
        )}
      </div>
    </div>
  );
}
