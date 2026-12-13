import { writeFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeGlbAsset } from "./glb-asset-pipeline.mjs";
import { encodePropPng, renderPropPreview } from "./prop-asset-preview.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ATLAS_PATH = resolve(ROOT, "resource/materials/chinese-gates-atlas.png");
const NAMES = ["朱漆木构", "深色木梁", "青灰筒瓦", "青石台基", "米白灰泥", "青绿彩绘", "旧金铜饰", "金线彩画"];
const RED = 0, WOOD = 1, TILE = 2, STONE = 3, PLASTER = 4, JADE = 5, GOLD = 6, PAINT = 7;
const add = (a, b) => a.map((v, i) => v + b[i]);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const mul = (a, s) => a.map((v) => v * s);
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => mul(a, 1 / Math.hypot(...a));

/** 共用的原创图集：木纹、灰泥、石纹、瓦面和青绿金线彩画均由确定性函数生成。 */
export function buildGateAtlas() {
  const width = 1024, height = 512, size = 256;
  const pixels = new Uint8Array(width * height * 4);
  const colors = [[116, 42, 30], [65, 39, 24], [88, 108, 118], [151, 153, 140],
    [216, 211, 190], [48, 100, 91], [188, 143, 63], [37, 79, 73]];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const cell = Math.floor(x / size) + Math.floor(y / size) * 4;
    const u = (x % size) / (size - 1), v = (y % size) / (size - 1);
    const noise = ((Math.imul(x + 1, 374761393) ^ Math.imul(y + 11, 668265263)) >>> 0) % 101 / 100 - 0.5;
    let shade = noise * 5, color = colors[cell];
    if (cell === RED || cell === WOOD) {
      shade += Math.sin(u * 150 + Math.sin(v * 16) * 1.4) * 3 + Math.sin(u * 620 + Math.sin(v * 8)) * 1.5;
      shade -= 10 * Math.exp(-Math.min(u, 1 - u) * 65);
    }
    if (cell === STONE || cell === PLASTER) shade += Math.sin(u * 19 + Math.sin(v * 23)) * 2 + Math.sin(u * 81 + v * 57) * 1.4;
    if (cell === TILE) {
      const seam = (v * 8) % 1;
      shade += Math.cos(u * Math.PI * 2) * 4 - (seam < 0.06 ? 15 : 0) + (seam > 0.90 ? 7 : 0);
    }
    if (cell === GOLD) shade += Math.sin(v * 11) * 7 + Math.sin(u * 35) * 3;
    if (cell === PAINT) {
      // 卷草和菱花采用连续线饰，避免贴图承担门洞等实体结构。
      const border = Math.min(v, 1 - v);
      const diamond = Math.abs(Math.abs((u * 4) % 1 - 0.5) + Math.abs(v - 0.5) * 0.73 - 0.30);
      const scroll = Math.abs(v - 0.5 - Math.sin(u * Math.PI * 8) * 0.21);
      if (border < 0.065 || diamond < 0.017 || scroll < 0.013) color = [192, 156, 76];
      else if (border < 0.12) color = [79, 131, 115];
    }
    const at = (y * width + x) * 4;
    for (let c = 0; c < 3; c++) pixels[at + c] = Math.max(0, Math.min(255, color[c] + shade));
    pixels[at + 3] = 255;
  }
  return { width, height, pixels };
}

/** 为四列两行的道具图集构建索引网格，支持分面及平滑法线。 */
export function createAtlasMesh() {
  const parts = NAMES.map((_, material) => ({ material, positions: [], normals: [], uvs: [], indices: [] }));
  const vertices = NAMES.map(() => new Map());
  function triangle(material, points, expected, uv = [[0, 1], [1, 1], [1, 0]], normals = null) {
    let normal = unit(cross(sub(points[1], points[0]), sub(points[2], points[0])));
    if (dot(normal, expected) < 0) {
      points = [points[0], points[2], points[1]];
      uv = [uv[0], uv[2], uv[1]];
      if (normals) normals = [normals[0], normals[2], normals[1]];
      normal = mul(normal, -1);
    }
    const p = parts[material], vertexMap = vertices[material];
    for (let i = 0; i < 3; i++) {
      const vertexNormal = normals?.[i] ?? normal;
      const key = [...points[i], ...vertexNormal, ...uv[i]].map((value) => Math.round(value * 1e7)).join(",");
      let index = vertexMap.get(key);
      if (index === undefined) {
        index = p.positions.length / 3;
        vertexMap.set(key, index);
        p.positions.push(...points[i]); p.normals.push(...vertexNormal);
      // 图集每格内缩两像素，避免 mipmap 在材质边缘串色。
        p.uvs.push((material % 4 * 256 + 2 + uv[i][0] * 252) / 1024,
          (Math.floor(material / 4) * 256 + 2 + uv[i][1] * 252) / 512);
      }
      p.indices.push(index);
    }
  }
  function quad(m, a, b, c, d, n, uv = [[0, 1], [1, 1], [1, 0], [0, 0]], normals = null) {
    triangle(m, [a, b, c], n, [uv[0], uv[1], uv[2]], normals ? [normals[0], normals[1], normals[2]] : null);
    triangle(m, [a, c, d], n, [uv[0], uv[2], uv[3]], normals ? [normals[0], normals[2], normals[3]] : null);
  }
  function box(m, x, y, z, w, h, d) {
    const a = [x - w / 2, y - h / 2, z - d / 2], b = [x + w / 2, y + h / 2, z + d / 2];
    quad(m, [a[0], a[1], a[2]], [b[0], a[1], a[2]], [b[0], b[1], a[2]], [a[0], b[1], a[2]], [0, 0, -1]);
    quad(m, [b[0], a[1], b[2]], [a[0], a[1], b[2]], [a[0], b[1], b[2]], [b[0], b[1], b[2]], [0, 0, 1]);
    quad(m, [a[0], a[1], b[2]], [a[0], a[1], a[2]], [a[0], b[1], a[2]], [a[0], b[1], b[2]], [-1, 0, 0]);
    quad(m, [b[0], a[1], a[2]], [b[0], a[1], b[2]], [b[0], b[1], b[2]], [b[0], b[1], a[2]], [1, 0, 0]);
    quad(m, [a[0], b[1], a[2]], [b[0], b[1], a[2]], [b[0], b[1], b[2]], [a[0], b[1], b[2]], [0, 1, 0]);
    quad(m, [a[0], a[1], b[2]], [b[0], a[1], b[2]], [b[0], a[1], a[2]], [a[0], a[1], a[2]], [0, -1, 0]);
  }
  function tube(m, path, radius, segments = 8, caps = true) {
    const closed = Math.hypot(...sub(path[0], path.at(-1))) < 1e-8;
    const tangents = path.map((_, i) => closed && (i === 0 || i === path.length - 1)
      ? unit(sub(path[1], path.at(-2)))
      : unit(sub(path[Math.min(path.length - 1, i + 1)], path[Math.max(0, i - 1)])));
    // 整条路径共用稳定的参考轴，避免门环在切线越过阈值时扭转、翻面。
    const candidates = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const score = (axis) => Math.min(...tangents.map((tangent) => 1 - dot(tangent, axis) ** 2));
    const reference = candidates.reduce((best, axis) => score(axis) > score(best) ? axis : best);
    const rings = path.map((p, i) => {
      const tangent = tangents[i];
      const a = unit(cross(tangent, reference)), b = cross(tangent, a);
      return Array.from({ length: segments }, (_, k) => {
        const angle = k / segments * Math.PI * 2, normal = add(mul(a, Math.cos(angle)), mul(b, Math.sin(angle)));
        return { p: add(p, mul(normal, radius)), n: normal };
      });
    });
    for (let i = 0; i < path.length - 1; i++) for (let k = 0; k < segments; k++) {
      const next = (k + 1) % segments;
      const vertices = [rings[i][k], rings[i][next], rings[i + 1][next], rings[i + 1][k]];
      quad(m, ...vertices.map((v) => v.p), vertices[0].n, undefined, vertices.map((v) => v.n));
    }
    if (caps) for (const i of [0, path.length - 1]) {
      const normal = unit(sub(path[i], path[i === 0 ? 1 : i - 1]));
      for (let k = 0; k < segments; k++) triangle(m, [path[i], rings[i][k].p, rings[i][(k + 1) % segments].p], normal);
    }
  }
  function beam(m, a, b, width, depth) {
    const direction = unit(sub(b, a)), side = [0, 0, depth / 2], across = mul(unit(cross(direction, side)), width / 2);
    const ring = (p) => [add(add(p, across), side), add(sub(p, across), side), sub(sub(p, across), side), sub(add(p, across), side)];
    const ra = ring(a), rb = ring(b);
    quad(m, ...ra, mul(direction, -1)); quad(m, ...rb, direction);
    for (let k = 0; k < 4; k++) quad(m, ra[k], rb[k], rb[(k + 1) % 4], ra[(k + 1) % 4], sub(ra[k], a));
  }
  return { parts, triangle, quad, box, tube, beam };
}

function stoneFoot(b, x, top, depth = 0.76) {
  b.box(STONE, x, 0.07, 0, 0.61, 0.14, depth);
  b.box(STONE, x, 0.30, 0, 0.46, 0.32, depth * 0.72);
  b.box(STONE, x, 0.49, 0, 0.53, 0.08, depth * 0.82);
  if (top > 0.53) b.tube(RED, [[x, 0.53, 0], [x, top, 0]], 0.14, 16);
}

function ring(b, x, y, z, radius, material = GOLD, thickness = 0.014) {
  const path = Array.from({ length: 25 }, (_, k) => [x + Math.cos(k / 24 * Math.PI * 2) * radius,
    y + Math.sin(k / 24 * Math.PI * 2) * radius, z]);
  b.tube(material, path, thickness, 6, false);
}

function paintedBeam(b, x, y, width, height, z = 0) {
  b.box(RED, x, y, z, width, height + 0.07, 0.30);
  for (const side of [-1, 1]) {
    b.box(PAINT, x, y, z + side * 0.16, width - 0.08, height, 0.035);
    for (const edge of [-1, 1]) b.box(GOLD, x, y + edge * (height / 2 - 0.015), z + side * 0.18, width - 0.06, 0.018, 0.018);
  }
}

/** 逐层出跳的斗栱、檐枋和椽头承托屋顶，正反两侧都有完整实体。 */
function brackets(b, cx, width, y, depth, painted) {
  b.box(WOOD, cx, y - 0.08, 0, width * 0.85, 0.12, depth * 0.55);
  const count = Math.max(4, Math.round(width / 0.36));
  for (let k = 0; k <= count; k++) {
    const x = cx + (k / count - 0.5) * width * 0.78;
    for (const side of [-1, 1]) {
      const z = side * depth * 0.23;
      b.box(painted ? RED : WOOD, x, y - 0.025, z, 0.13, 0.16, 0.15);
      b.box(WOOD, x, y + 0.045, z + side * 0.06, 0.27, 0.065, 0.18);
      b.box(painted ? JADE : WOOD, x, y + 0.11, z + side * 0.12, 0.10, 0.11, 0.20);
      b.box(WOOD, x, y + 0.17, z + side * 0.15, 0.33, 0.055, 0.21);
      b.box(WOOD, x, y + 0.205, side * depth * 0.30, 0.065, 0.055, depth * 0.35);
    }
  }
  for (const side of [-1, 1]) b.box(painted ? PAINT : WOOD, cx, y + 0.21, side * depth * 0.39, width * 0.94, 0.085, 0.07);
}

/** 四坡庑殿瓦顶：短正脊、斜戗脊、起翘檐角，筒瓦与瓦当均为几何体。 */
function roof(b, cx, width, depth, base, rise) {
  const w = width / 2, d = depth / 2, nx = 32, nz = 16;
  const heightAt = (x, z) => {
    const hip = Math.max(0, (Math.abs(x / w) - 0.68) / 0.32);
    const slope = Math.max(Math.abs(z / d), hip);
    return base + rise * (1 - slope) + 0.14 * Math.abs(z / d) ** 5 + 0.16 * Math.abs(x / w) ** 8;
  };
  const point = (x, z, offset = 0) => [cx + x, heightAt(x, z) + offset, z];
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const x0 = (i / nx * 2 - 1) * w, x1 = ((i + 1) / nx * 2 - 1) * w;
    const z0 = (j / nz * 2 - 1) * d, z1 = ((j + 1) / nz * 2 - 1) * d;
    b.quad(TILE, point(x0, z0), point(x1, z0), point(x1, z1), point(x0, z1), [0, 1, 0]);
    b.quad(WOOD, point(x0, z0, -0.065), point(x1, z0, -0.065), point(x1, z1, -0.065), point(x0, z1, -0.065), [0, -1, 0]);
  }
  // 檐口封边沿曲线起翘，正反面与山面均闭合。
  for (const side of [-1, 1]) {
    for (let i = 0; i < nx; i++) {
      const x0 = (i / nx * 2 - 1) * w, x1 = ((i + 1) / nx * 2 - 1) * w, z = side * d;
      b.quad(JADE, point(x0, z), point(x1, z), point(x1, z, -0.065), point(x0, z, -0.065), [0, 0, side]);
    }
    for (let j = 0; j < nz; j++) {
      const z0 = (j / nz * 2 - 1) * d, z1 = ((j + 1) / nz * 2 - 1) * d, x = side * w;
      b.quad(JADE, point(x, z0), point(x, z1), point(x, z1, -0.065), point(x, z0, -0.065), [side, 0, 0]);
    }
  }
  const rows = Math.round(width / 0.12);
  for (let i = 0; i < rows; i++) {
    const x = (i / (rows - 1) * 2 - 1) * (w - 0.055);
    for (const side of [-1, 1]) {
      const path = Array.from({ length: 9 }, (_, j) => point(x, side * j / 8 * d, 0.022));
      b.tube(TILE, path, 0.028, 6);
      // 圆瓦当和浅色端帽在斜视中仍可辨认。
      const end = path.at(-1);
      b.tube(STONE, [end, add(end, [0, 0, side * 0.024])], 0.030, 8);
    }
  }
  b.tube(JADE, [point(-w * 0.68, 0, 0.045), point(0, 0, 0.045), point(w * 0.68, 0, 0.045)], 0.065, 8);
  for (const side of [-1, 1]) {
    const ridgeEnd = point(side * w * 0.68, 0, 0.05);
    b.tube(JADE, [ridgeEnd, add(ridgeEnd, [side * 0.04, 0.10, 0]), add(ridgeEnd, [side * 0.015, 0.17, 0])], 0.045, 8);
    for (const face of [-1, 1]) {
      const path = Array.from({ length: 9 }, (_, k) => {
        const t = k / 8;
        return point(side * w * (0.68 + t * 0.32), face * d * t, 0.045);
      });
      const end = path.at(-1);
      path.push(add(end, [side * 0.045, 0.095, face * 0.015]));
      b.tube(JADE, path, 0.035, 6);
    }
  }
}

/** 为大门短墙制作较低的双坡瓦帽，墙帽接入门框，保持主檐的高低层次。 */
function gateSideWall(b, side) {
  const cx = side * 2.58, halfWidth = 0.90, halfDepth = 0.48;
  b.box(STONE, cx, 0.13, 0.04, 1.72, 0.26, 0.62);
  b.box(STONE, cx, 0.30, 0.04, 1.70, 0.08, 0.57);
  b.box(PLASTER, cx, 1.28, 0.04, 1.65, 1.88, 0.48);
  b.box(STONE, cx, 2.20, 0.04, 1.70, 0.08, 0.55);
  const point = (x, z) => [x, 2.49 - 0.26 * Math.abs(z / halfDepth) + 0.05 * Math.abs(z / halfDepth) ** 5, z];
  const x0 = cx - halfWidth, x1 = cx + halfWidth, bottom = 2.20;
  b.quad(WOOD, [x0, bottom, -halfDepth], [x1, bottom, -halfDepth],
    [x1, bottom, halfDepth], [x0, bottom, halfDepth], [0, -1, 0]);
  for (const face of [-1, 1]) {
    for (let j = 0; j < 6; j++) {
      const z0 = face * halfDepth * j / 6, z1 = face * halfDepth * (j + 1) / 6;
      b.quad(TILE, point(x0, z0), point(x1, z0), point(x1, z1), point(x0, z1), [0, 1, 0]);
      for (const [x, normal] of [[x0, [-1, 0, 0]], [x1, [1, 0, 0]]]) {
        b.quad(TILE, point(x, z0), point(x, z1), [x, bottom, z1], [x, bottom, z0], normal);
      }
    }
    const z = face * halfDepth;
    b.quad(JADE, point(x0, z), point(x1, z), [x1, bottom, z], [x0, bottom, z], [0, 0, face]);
    for (let i = 0; i < 15; i++) {
      const x = x0 + 0.05 + (halfWidth * 2 - 0.10) * i / 14;
      const path = Array.from({ length: 7 }, (_, j) => add(point(x, face * halfDepth * j / 6), [0, 0.022, 0]));
      b.tube(TILE, path, 0.028, 6);
      const end = path.at(-1);
      b.tube(STONE, [end, add(end, [0, 0, face * 0.024])], 0.030, 8);
    }
  }
  b.tube(JADE, [[x0, 2.54, 0], [x1, 2.54, 0]], 0.045, 8);
}

/** 构建较宽的朱门主体、台阶及左右对称的短白墙，不附加院落或房体。 */
function courtyardGate(b, record = null) {
  // 台阶集中在门洞前后，两侧短墙另设低矮石基。
  b.box(STONE, 0, 0.055, 0, 3.55, 0.11, 2.20);
  b.box(STONE, 0, 0.16, 0.04, 3.34, 0.10, 1.74);
  b.box(STONE, 0, 0.26, 0.08, 3.14, 0.10, 1.28);
  for (const side of [-1, 1]) {
    const x = side * 1.37;
    b.box(STONE, x, 0.40, 0.04, 0.48, 0.18, 0.65);
    b.box(PLASTER, x, 1.43, 0.04, 0.40, 1.88, 0.52);
    b.box(STONE, x, 2.39, 0.04, 0.47, 0.10, 0.60);
    b.box(WOOD, side * 1.105, 1.31, 0, 0.12, 1.94, 0.35);
    for (const face of [-1, 1]) {
      const starts = record && b.parts.map(p => p.positions.length / 3);
      b.box(RED, side * 0.53, 1.29, face * 0.09, 1.035, 1.86, 0.08);
      for (let k = 1; k < 5; k++) b.box(WOOD, side * 0.53 - 0.52 + k * 0.207, 1.29, face * 0.134, 0.008, 1.77, 0.008);
      for (const offset of [-0.465, 0.465]) b.box(WOOD, side * 0.53 + offset, 1.29, face * 0.145, 0.065, 1.86, 0.055);
      for (const y of [0.41, 2.17]) b.box(WOOD, side * 0.53, y, face * 0.145, 1.035, 0.09, 0.055);
      for (let row = 0; row < 7; row++) for (let col = 0; col < 5; col++) {
        const x = side * 0.53 + (col - 2) * 0.17, y = 0.59 + row * 0.237;
        b.tube(GOLD, [[x, y, face * 0.17], [x, y, face * 0.199]], 0.023, 8);
      }
      const hx = side * 0.19;
      b.tube(GOLD, [[hx, 1.40, face * 0.17], [hx, 1.40, face * 0.225]], 0.067, 12);
      ring(b, hx, 1.31, face * 0.245, 0.078);
      if (record) b.parts.forEach((p,i) => record(side, NAMES[i], starts[i], p.positions.length / 3));
      b.box(STONE, side * 1.05, 0.43, face * 0.40, 0.22, 0.24, 0.29);
      b.tube(STONE, [[side * 1.05, 0.60, face * 0.29], [side * 1.05, 0.60, face * 0.51]], 0.13, 16);
    }
  }
  b.box(WOOD, 0, 2.26, 0, 2.32, 0.14, 0.40);
  b.box(PLASTER, 0, 2.51, 0.04, 3.15, 0.26, 0.56);
  b.box(STONE, 0, 2.67, 0.04, 3.30, 0.08, 0.64);
  // 门簪与双面的角部牙子，让大门从背面也有完整结构。
  for (const face of [-1, 1]) {
    for (const x of [-0.72, -0.24, 0.24, 0.72]) b.tube(WOOD, [[x, 2.28, face * 0.21], [x, 2.28, face * 0.30]], 0.055, 8);
    for (const side of [-1, 1]) {
      b.beam(WOOD, [side * 0.80, 2.18, face * 0.21], [side * 1.08, 1.97, face * 0.21], 0.10, 0.07);
      b.beam(GOLD, [side * 0.84, 2.15, face * 0.255], [side * 1.05, 1.99, face * 0.255], 0.022, 0.016);
    }
  }
  brackets(b, 0, 3.63, 2.78, 1.65, false);
  roof(b, 0, 3.90, 1.78, 3.02, 0.46);
  // 门洞、门框和主檐同步加宽，保持连接位置；金属饰件随门扇一起变换。
  for (const part of b.parts) for (let i = 0; i < part.positions.length; i += 3) {
    part.positions[i] *= 1.18;
    const normal = unit([part.normals[i] / 1.18, part.normals[i + 1], part.normals[i + 2]]);
    for (let axis = 0; axis < 3; axis++) part.normals[i + axis] = normal[axis];
  }
  for (const side of [-1, 1]) gateSideWall(b, side);
}

function memorialArch(b) {
  const pillars = [-2.70, -1.15, 1.15, 2.70];
  for (const x of pillars) {
    const inner = Math.abs(x) < 2;
    stoneFoot(b, x, inner ? 3.55 : 2.76, 1.30);
    for (const y of [0.64, inner ? 3.06 : 2.41]) {
      b.tube(JADE, [[x, y - 0.055, 0], [x, y + 0.055, 0]], 0.147, 16);
      for (const offset of [-0.055, 0.055]) b.tube(GOLD, [[x, y + offset - 0.009, 0], [x, y + offset + 0.009, 0]], 0.151, 16);
    }
    for (const side of [-1, 1]) {
      // 抱鼓石以低矮斜撑收在柱脚范围内，不封住三处门洞。
      b.box(STONE, x, 0.20, side * 0.43, 0.32, 0.25, 0.33);
      b.tube(STONE, [[x - 0.16, 0.40, side * 0.37], [x + 0.16, 0.40, side * 0.37]], 0.19, 12);
    }
  }
  // 仅柱梁连接：三个开间自台基至额枋下方保持贯通。
  for (const [cx, span, base] of [[0, 2.30, 3.61], [-1.925, 1.55, 2.88], [1.925, 1.55, 2.88]]) {
    paintedBeam(b, cx, base - 0.75, span, 0.16);
    paintedBeam(b, cx, base - 0.38, span, 0.24);
    b.box(RED, cx, base - 0.10, 0, span + 0.12, 0.13, 0.34);
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) {
        const x = cx + end * (span / 2 - 0.16);
        b.beam(RED, [x, base - 0.83, side * 0.07], [x - end * 0.26, base - 1.03, side * 0.07], 0.10, 0.20);
        b.beam(GOLD, [x, base - 0.86, side * 0.18], [x - end * 0.23, base - 1.02, side * 0.18], 0.018, 0.015);
      }
    }
    brackets(b, cx, span + 0.30, base, 1.28, true);
    roof(b, cx, span + 0.72, 1.42, base + 0.24, cx === 0 ? 0.43 : 0.34);
  }
  // 匾额采用金边与卷草团花，不嵌入场景专属文字。
  for (const face of [-1, 1]) {
    b.box(GOLD, 0, 3.22, face * 0.22, 1.56, 0.43, 0.07);
    b.box(WOOD, 0, 3.22, face * 0.264, 1.47, 0.35, 0.03);
    b.box(PAINT, 0, 3.22, face * 0.285, 1.36, 0.26, 0.015);
    for (const x of [-0.43, 0, 0.43]) {
      ring(b, x, 3.22, face * 0.307, 0.073, GOLD, 0.009);
      for (const dir of [-1, 1]) b.beam(GOLD, [x, 3.16, face * 0.307], [x + dir * 0.06, 3.22, face * 0.307], 0.012, 0.012);
    }
  }
}

export const CHINESE_GATE_ASSETS = Object.freeze([
  { id: "courtyard-gate", name: "青瓦朱门", dimensions: [6.8, 3.75, 2.2], build: courtyardGate },
  { id: "memorial-paifang", name: "三间牌坊", dimensions: [6.3, 4.5, 1.6], build: memorialArch }
]);

/** 构建独立门式建筑的静态网格；+Y 向上、正面 -Z、台基底面 Y=0。 */
export function buildChineseGate(spec) {
  const b = createAtlasMesh();
  spec.build(b);
  const parts = b.parts.filter((part) => part.indices.length);
  const scales = spec.dimensions.map((size, axis) => {
    let min = Infinity, max = -Infinity;
    for (const part of parts) for (let i = axis; i < part.positions.length; i += 3) {
      min = Math.min(min, part.positions[i]); max = Math.max(max, part.positions[i]);
    }
    return size / (max - min);
  });
  // 按实体外缘统一到登记尺寸；非均匀缩放的法线使用逆转置，保持受光正确。
  for (const part of parts) for (let i = 0; i < part.positions.length; i += 3) {
    const normal = unit(part.normals.slice(i, i + 3).map((v, axis) => v / scales[axis]));
    for (let axis = 0; axis < 3; axis++) {
      part.positions[i + axis] *= scales[axis]; part.normals[i + axis] = normal[axis];
    }
  }
  return parts;
}

/** 生成可复现的原创 GLB、嵌入图集、透明顶视图及目录立体图。 */
async function generate() {
  const atlas = buildGateAtlas();
  await writeFile(ATLAS_PATH, encodePropPng(atlas.width, atlas.height, atlas.pixels));
  const atlasTiles = NAMES.map((_, material) => {
    const pixels = new Uint8Array(256 * 256 * 4);
    const originX = material % 4 * 256, originY = Math.floor(material / 4) * 256;
    for (let y = 0; y < 256; y++) {
      const start = ((originY + y) * atlas.width + originX) * 4;
      pixels.set(atlas.pixels.subarray(start, start + 256 * 4), y * 256 * 4);
    }
    return encodePropPng(256, 256, pixels);
  });
  for (const spec of CHINESE_GATE_ASSETS) {
    const primitives = buildChineseGate(spec);
    const materials = NAMES.map((name, index) => ({ name, imageBytes: atlasTiles[index], imageName: `${name}.png` }));
    const glbPrimitives = primitives.map((part) => ({
      ...part,
      uvs: Float32Array.from(part.uvs, (value, axis) => {
        const material = part.material;
        return axis % 2 === 0
          ? (value * atlas.width - material % 4 * 256 - 2) / 252
          : (value * atlas.height - Math.floor(material / 4) * 256 - 2) / 252;
      })
    }));
    const output = await encodeGlbAsset({ assetName: spec.name,
      generator: `xjzl-diorama-props generate-chinese-gate-glbs.mjs ${spec.id}`, materials, primitives: glbPrimitives });
    await writeFile(resolve(ROOT, `resource/presets/${spec.id}.glb`), output);
    const bounds = [0, 1, 2].map((axis) => {
      let min = Infinity, max = -Infinity;
      for (const p of primitives) for (let i = axis; i < p.positions.length; i += 3) {
        min = Math.min(min, p.positions[i]); max = Math.max(max, p.positions[i]);
      }
      return { min, max, size: max - min };
    });
    await writeFile(resolve(ROOT, `resource/presets/${spec.id}-top-view.png`),
      renderPropPreview(primitives, atlas, { width: Math.round(spec.dimensions[0] * 320), height: Math.round(spec.dimensions[2] * 320), top: true }));
    await writeFile(resolve(ROOT, `resource/presets/${spec.id}-model.png`),
      renderPropPreview(primitives, atlas, { width: 1200, height: 900 }));
    console.log(JSON.stringify({ id: spec.id, bounds, triangles: primitives.reduce((n, p) => n + p.indices.length / 3, 0), bytes: output.length }));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await generate();
