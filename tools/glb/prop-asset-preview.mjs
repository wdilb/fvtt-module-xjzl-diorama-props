import { deflateSync } from "node:zlib";

function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ -1) >>> 0;
}

/** 将离线生成的 RGBA 像素写为 PNG，不依赖浏览器或额外图像库。 */
export function encodePropPng(width, height, pixels) {
  const chunk = (type, data) => {
    const name = Buffer.from(type);
    const header = Buffer.alloc(4), tail = Buffer.alloc(4);
    header.writeUInt32BE(data.length);
    tail.writeUInt32BE(crc32(Buffer.concat([name, data])));
    return Buffer.concat([header, name, data, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) rows.set(pixels.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
const normalize = (v) => v.map((value) => value / Math.hypot(...v));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * 以正交相机和深度缓冲渲染资产网格，用同一份 UV/法线制作目录图和普通画布顶视图。
 * 顶视图按实体比例铺满宽深，调用方应传入相同宽深比，供原生 Tile contain 使用；正面朝 -Z。
 */
export function renderPropPreview(parts, atlas, { width, height, top = false, front = false, eyeDirection }) {
  const eye = top ? [0, 1, 0] : normalize(eyeDirection ?? (front ? [0, 0.22, -1] : [0.42, 0.36, -1]));
  const right = top ? [1, 0, 0] : normalize(cross(eye, [0, 1, 0]));
  const up = top ? [0, 0, -1] : cross(right, eye);
  const light = normalize([-0.6, 1, -0.8]);
  let left = Infinity, bottom = Infinity, rightEdge = -Infinity, topEdge = -Infinity;
  for (const part of parts) for (let v = 0; v < part.positions.length; v += 3) {
    const p = part.positions.slice(v, v + 3), x = dot(p, right), y = dot(p, up);
    left = Math.min(left, x); rightEdge = Math.max(rightEdge, x);
    bottom = Math.min(bottom, y); topEdge = Math.max(topEdge, y);
  }
  const scale = Math.min(width / (rightEdge - left), height / (topEdge - bottom)) * (top ? 1 : 0.90);
  const sx = top ? width / (rightEdge - left) : scale, sy = top ? height / (topEdge - bottom) : scale;
  const project = (p) => [width / 2 + (dot(p, right) - (left + rightEdge) / 2) * sx,
    height / 2 - (dot(p, up) - (bottom + topEdge) / 2) * sy, dot(p, eye)];
  const pixels = new Uint8Array(width * height * 4), depth = new Float32Array(width * height).fill(-Infinity);
  for (const part of parts) for (let i = 0; i < part.indices.length; i += 3) {
    const ids = part.indices.slice(i, i + 3);
    const points = ids.map((id) => project(part.positions.slice(id * 3, id * 3 + 3)));
    const faceNormal = ids.reduce((sum, id) => sum.map((v, a) => v + part.normals[id * 3 + a]), [0, 0, 0]);
    if (dot(faceNormal, eye) <= 0) continue;
    const [a, b, c] = points;
    const area = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(area) < 1e-8) continue;
    const minX = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), maxX = Math.min(width - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const minY = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), maxY = Math.min(height - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const w0 = ((b[1] - c[1]) * (x + 0.5 - c[0]) + (c[0] - b[0]) * (y + 0.5 - c[1])) / area;
      const w1 = ((c[1] - a[1]) * (x + 0.5 - c[0]) + (a[0] - c[0]) * (y + 0.5 - c[1])) / area;
      const w2 = 1 - w0 - w1;
      if (Math.min(w0, w1, w2) < -1e-7) continue;
      const weights = [w0, w1, w2], at = y * width + x;
      const z = dot(weights, points.map((p) => p[2]));
      if (z <= depth[at]) continue;
      const interpolate = (array, stride, axis) => ids.reduce((sum, id, k) => sum + array[id * stride + axis] * weights[k], 0);
      const u = interpolate(part.uvs, 2, 0), v = interpolate(part.uvs, 2, 1);
      const tx = Math.min(atlas.width - 1, Math.max(0, Math.floor(u * atlas.width)));
      const ty = Math.min(atlas.height - 1, Math.max(0, Math.floor(v * atlas.height)));
      const texel = (ty * atlas.width + tx) * 4;
      if (atlas.pixels[texel + 3] < 128) continue;
      depth[at] = z;
      const normal = normalize([0, 1, 2].map((axis) => interpolate(part.normals, 3, axis)));
      const shade = 0.56 + 0.44 * Math.max(0, dot(normal, light));
      for (let channel = 0; channel < 3; channel++) {
        const tint = part.colors ? interpolate(part.colors, 3, channel) ** (1 / 2.2) : 1;
        pixels[at * 4 + channel] = Math.min(255, atlas.pixels[texel + channel] * shade * tint);
      }
      pixels[at * 4 + 3] = 255;
    }
  }
  return encodePropPng(width, height, pixels);
}
