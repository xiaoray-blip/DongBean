/** World axes point right, up and towards the viewer. Each column already includes its radius. */
export type Solid = {
  center: number[];
  axes: number[][];
  color: string;
  shine: number;
  blush?: boolean;
};

const empty = -1e6;
const saturate = (v: number) => Math.min(1, Math.max(0, v));
// Gently roll the highlights into white, preserving the local hue.
const shoulder = (v: number) => v < 228 ? v : 255 - 729 / (v - 201);

/** Orthographic ellipsoid renderer. Buffers and sampling patterns are reused for every pose. */
export function createRaster(canvas: HTMLCanvasElement): (solids: Solid[]) => void {
  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) throw new Error("无法创建咚豆的画布");
  const w = canvas.width, h = canvas.height;
  const scale = h / 5.6;
  const frame = ctx.createImageData(w, h);
  const rgba = frame.data;
  const resolved = ctx.createImageData(w, h);
  const pad = Math.ceil(scale * 0.56) + 2;
  const stride = w + pad * 2;
  const start = pad * (stride + 1);
  const size = stride * (h + pad * 2);
  const zBuffer = new Float32Array(size);
  const nx = new Float32Array(size), ny = new Float32Array(size), nz = new Float32Array(size);
  const occlusion = new Float32Array(size);
  const material = new Int32Array(size);
  const cheek = new Float32Array(size);
  const colors = new Map<string, number>();

  // Interleave four rotations over a 2x2 pixel block. The neighbouring samples
  // are combined using depth weights so shadows don't leak across silhouettes.
  const taps = 16;
  const dx = new Int32Array(taps * 4), dy = new Int32Array(taps * 4);
  const delta = new Int32Array(taps * 4), distanceSq = new Float32Array(taps * 4);
  const weight = new Float32Array(taps * 4);
  const radius = [0.035, 0.105, 0.24, 0.54];
  for (let i = 0; i < taps * 4; i++) {
    const ring = (i >> 2) & 3;
    const angle = ((i & 3) + (i >> 4) / 4 + ring * 0.41) * Math.PI / 2;
    const r = Math.max(1, radius[ring] * scale);
    const x = Math.round(Math.cos(angle) * r), y = Math.round(Math.sin(angle) * r);
    dx[i] = x;
    dy[i] = y;
    delta[i] = x - y * stride;
    distanceSq[i] = x * x + y * y;
    weight[i] = (1 + 0.26 * (0.8 * y - 0.6 * x) / r) / taps;
  }
  const neighbours = [-1, 1, -stride, stride, -stride-1, -stride+1, stride-1, stride+1];
  const distFalloff = 1 / ((0.57 * scale) ** 2);
  const depthFalloff = 1 / ((0.085 * scale) ** 2);

  function raster(solid: Solid, id: number) {
    const [a, b, c] = solid.axes;
    const [x, y, z] = solid.center;
    const cx = w * 0.5 - 0.5 + x * scale;
    const cy = h * 0.5 - 0.5 + (2.65 - y) * scale;
    const cz = z * scale;
    // S = A Aᵀ. The xy block determines the ellipse seen by the camera.
    // Conditioning on (x,y) gives the exact front intersection as a tilted
    // plane plus a square root. The gradient below is its analytic normal.
    const cov = (i: number, j: number) =>
      (a[i] * a[j] + b[i] * b[j] + c[i] * c[j]) * scale * scale;
    const xx = cov(0, 0), xy = cov(0, 1), xz = cov(0, 2);
    const yy = cov(1, 1), yz = cov(1, 2), zz = cov(2, 2);
    const invY = 1 / yy, shear = xy * invY;
    const radiusX2 = xx - shear * xy;
    if (!(radiusX2 > 1e-9 && yy > 1e-9)) return;
    const invX = 1 / radiusX2;
    const slopeX = (xz - shear * yz) * invX;
    const slopeY = (yz - slopeX * xy) * invY;
    const thickness = Math.sqrt(Math.max(0, zz - slopeX * xz - slopeY * yz));
    if (!(thickness > 1e-6)) return;
    const halfY = Math.sqrt(yy);
    const minY = Math.max(0, Math.ceil(cy - halfY));
    const maxY = Math.min(h - 1, Math.floor(cy + halfY));
    for (let row = minY; row <= maxY; row++) {
      const v = cy - row;
      const center = cx + v * shear;
      const remaining = 1 - v * v * invY;
      const span = Math.sqrt(Math.max(0, remaining * radiusX2));
      const last = Math.min(w - 1, Math.floor(center + span));
      const first = Math.max(0, Math.ceil(center - span));
      const base = start + row * stride;
      const z0 = cz + v * slopeY;
      for (let col = first; col <= last; col++) {
        const p = base + col;
        const u = col - center;
        const g = u * invX;
        const q = Math.sqrt(Math.max(0, remaining - u * g));
        const depth = z0 + slopeX * (col - cx) + thickness * q;
        if (depth <= zBuffer[p]) continue;
        const gx = thickness * g - slopeX * q;
        const gy = thickness * (v * invY - shear * g) - slopeY * q;
        const len = 1 / Math.sqrt(gx * gx + gy * gy + q * q);
        nx[p] = gx * len;
        ny[p] = gy * len;
        nz[p] = q * len;
        zBuffer[p] = depth;
        material[p] = id;
        if (solid.blush) {
          const px = (col - cx) / scale, py = v / scale, pz = (depth - cz) / scale;
          const dot = (axis: number[]) => axis[0]*px + axis[1]*py + axis[2]*pz;
          const lx = Math.abs(dot(a) / 1.527), ly = dot(b) / 1.238;
          const u = (lx - .895) * 2.67, vCheek = (ly + .243) * 4.53;
          const red = Math.max(0, 1 - u*u - vCheek*vCheek);
          cheek[p] = dot(c) > 0 ? red * red : 0;
        } else cheek[p] = 0;
      }
    }
  }

  function shadeContacts() {
    const range = 1.55 * scale;
    for (let row = 0; row < h; row++) {
      const base = start + row * stride;
      for (let x = 0; x < w; x++) {
        const p = base + x;
        const z = zBuffer[p];
        if (z === empty) continue;
        const a = nx[p], b = ny[p], c = nz[p];
        const end = (((row & 1) * 2 + (x & 1)) + 1) * taps;
        let sum = 0;
        for (let k = end - taps; k < end; k++) {
          const dz = zBuffer[p + delta[k]] - z;
          if (dz < -range || dz > range) continue;
          const dot = a * dx[k] + b * dy[k] + c * dz - 0.08;
          if (dot <= 0) continue;
          const d2 = distanceSq[k] + dz * dz;
          sum += dot * weight[k] / (Math.sqrt(d2) * (1 + d2 * distFalloff));
        }
        occlusion[p] = sum;
      }
    }
  }

  function light(palette: number[], gloss: number[]) {
    for (let row = 0; row < h; row++) {
      const base = start + row * stride;
      let out = row * w * 4;
      for (let col = 0; col < w; col++, out += 4) {
        const p = base + col;
        const z = zBuffer[p];
        if (z === empty) continue;
        const id = material[p], color = palette[id], s = gloss[id];
        const r = color >> 16, g = (color >> 8) & 255, b = color & 255;
        let sum = occlusion[p] * 2, norm = 2;
        for (let j = 0; j < 8; j++) {
          const q = p + neighbours[j];
          const d = z - zBuffer[q];
          const k = (j < 4 ? 1 : 0.65) / (1 + d * d * depthFalloff);
          sum += occlusion[q] * k;
          norm += k;
        }
        const ao = Math.min(0.5, 1.24 * sum / norm);
        const x = nx[p], y = ny[p], front = nz[p];
        const key = saturate((-0.48 * x + 0.64 * y + 0.6 * front + 0.32) / 1.32);
        const side = Math.max(0, 0.77 * x + 0.45 * y - 0.45 * front);
        const rim = side * side * (1 - front);
        const sky = 0.05 * y + 0.02 * front;
        const diffuse = 0.71 + key * 0.34 + sky;
        const cool = (1 - key) * (1 - 0.45 * y);
        // Warm softbox, narrow glossy reflection and cooler back edge.
        const half = Math.max(0, -0.268328 * x + 0.357771 * y + 0.894427 * front);
        const l2 = half * half, l4 = l2 * l2, l8 = l4 * l4, l16 = l8 * l8;
        const l32 = l16 * l16, l64 = l32 * l32;
        const shine = s * (61 * l16 + 300 * s * s * l64 * l64);
        const edge = rim * (90 + 65 * s);
        const baseLight = 1 - ao;
        const reflection = (1 - 1.55 * ao) * (shine + edge);
        const tint = (1 - 1.55 * ao) * edge;
        rgba[out] = shoulder((r * diffuse + 6 * cool) * baseLight + reflection - 0.28 * tint);
        rgba[out + 1] = shoulder((g * (diffuse - 0.019 * cool) + 4 * cool) * baseLight + reflection - 0.08 * tint);
        rgba[out + 2] = shoulder((b * (diffuse + 0.033 * cool) + 11 * cool) * baseLight + reflection);
        if (cheek[p]) {
          rgba[out] += 28 * cheek[p];
          rgba[out+1] -= 85 * cheek[p];
          rgba[out+2] -= 64 * cheek[p];
        }
        rgba[out + 3] = 255;
      }
    }
  }

  // Soften only contours between primitives. Blend in premultiplied form to
  // keep transparent edges clean against both dark and light workspaces.
  function resolveEdges() {
    const dest = resolved.data;
    dest.set(rgba);
    for (let row = 0; row < h; row++) {
      let p = start + row * stride;
      let k = row * w * 4;
      for (let x = 0; x < w; x++, p++, k += 4) {
        const m = material[p];
        if (material[p-1] === m && material[p+1] === m &&
            material[p-stride] === m && material[p+stride] === m) continue;
        let mass = 0, red = 0, green = 0, blue = 0;
        for (let j = -1; j <= 1; j++) {
          if (row + j < 0 || row + j >= h) continue;
          for (let i = -1; i <= 1; i++) {
            if (x + i < 0 || x + i >= w) continue;
            const q = k + 4 * (j * w + i);
            if (!rgba[q + 3]) continue;
            const a = (i ? 1 : 6) * (j ? 1 : 6);
            mass += a;
            red += rgba[q] * a;
            green += rgba[q+1] * a;
            blue += rgba[q+2] * a;
          }
        }
        if (!mass) continue;
        dest[k] = red / mass;
        dest[k+1] = green / mass;
        dest[k+2] = blue / mass;
        dest[k+3] = mass * (255 / 64);
      }
    }
  }

  const palette: number[] = [], gloss: number[] = [];
  return (solids) => {
    zBuffer.fill(empty);
    material.fill(-1);
    rgba.fill(0);
    for (let i = 0; i < solids.length; i++) {
      const s = solids[i];
      let c = colors.get(s.color);
      if (c === undefined) {
        c = parseInt(s.color.slice(1), 16);
        colors.set(s.color, c);
      }
      palette[i] = c;
      gloss[i] = saturate(s.shine ?? 0.15);
      raster(s, i);
    }
    shadeContacts();
    light(palette, gloss);
    resolveEdges();
    ctx.putImageData(resolved, 0, 0);
  };
}
