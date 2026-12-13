import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeGlbAsset } from "./glb-asset-pipeline.mjs";
import { buildGateAtlas, createAtlasMesh } from "./generate-chinese-gate-glbs.mjs";
import { encodePropPng, renderPropPreview } from "./prop-asset-preview.mjs";
import { BUILTIN_PRESETS } from "../../scripts/props/prop-browser.mjs";
import { bakeOcclusion } from "./prop-occlusion.mjs";
import { waterwheel } from "./waterwheel.mjs";
import { wildPlants } from "./wild-plants.mjs";
import { daisies } from "./daisies.mjs";
import { camphor, sakura } from "./sakura.mjs";
import { furniture } from "./furniture-meshes.mjs";
import { interiors } from "./interior-meshes.mjs";
import { townProps } from "./town-prop-meshes.mjs";
import { sceneProps } from "./scene-prop-meshes.mjs";

const TAU = 2 * Math.PI;
const PRESETS = new URL("../../resource/presets/", import.meta.url);
const steps = (count, fn) => Array.from({ length: count }, (_, index) => fn(index));
const unit = (v) => v.map((value) => value / Math.hypot(...v));

/** 旋转截面自底向外、再由表口向内排列，拐角处保留器皿口沿。 */
function turned(b, x, z, profile, { segments = 16, radiusAt = (radius) => radius, planar = false } = {}) {
  const outerRadius = Math.max(...profile.map(([radius]) => radius));
  for (let i = 0; i < profile.length - 1; i++) {
    const [r0, y0, material, v0 = 1] = profile[i];
    const [r1, y1, , v1 = 0] = profile[i + 1];
    for (let k = 0; k < segments; k++) {
      const u = k / segments, v = (k + 1) / segments;
      const point = (r, y, at, row) => {
        const radius = radiusAt(r, at, row);
        return [x + Math.cos(TAU * at) * radius, y, z + Math.sin(TAU * at) * radius];
      };
      const normal = (at) => unit([Math.cos(TAU * at) * (y1 - y0), r0 - r1, Math.sin(TAU * at) * (y1 - y0)]);
      const points = [point(r0, y0, u, i), point(r0, y0, v, i), point(r1, y1, v, i + 1), point(r1, y1, u, i + 1)];
      const normals = [normal(u), normal(v), normal(v), normal(u)];
      const uv = planar ? points.map(([px, , pz]) => [0.5 + (px - x) / (2 * outerRadius), 0.5 + (pz - z) / (2 * outerRadius)])
        : [[u, v0], [v, v0], [v, v1], [u, v1]];
      const indices = r0 === 0 ? [0, 2, 3] : [0, 1, 2];
      if (r0 === 0 || r1 === 0) {
        b.triangle(material, indices.map((j) => points[j]), normals[0], indices.map((j) => uv[j]));
      } else {
        b.quad(material, ...points, normals[0], uv, normals);
      }
    }
  }
}

/** 四柱敞亭以翘角攒尖顶为主，低栏给正面和石阶留出入口。 */
function pavilion(b) {
  const RED = 0, WOOD = 1, TILE = 2, STONE = 3, JADE = 5, GOLD = 6, PAINT = 7;
  b.box(STONE, 0, 0.045, 0.035, 1.41, 0.09, 1.41);
  b.box(STONE, 0, 0.108, 0.035, 1.33, 0.036, 1.33);
  for (let i = -3; i <= 3; i++) {
    b.box(STONE, i * 0.189, 0.132, 0.035, 0.185, 0.012, 1.328);
  }
  b.box(STONE, 0, 0.027, -0.754, 0.74, 0.054, 0.25);
  b.box(STONE, 0, 0.053, -0.702, 0.66, 0.106, 0.14);
  for (const x of [-0.58, 0.58]) for (const z of [-0.58, 0.58]) {
    b.box(STONE, x, 0.171, z, 0.179, 0.068, 0.179);
    turned(b, x, z, [[0, 0.203, RED], [0.064, 0.203, RED], [0.054, 1.06, RED], [0, 1.06, RED]], { segments: 12 });
    b.box(WOOD, x, 1.048, z, 0.154, 0.074, 0.154);
    b.box(JADE, x, 1.111, z, 0.223, 0.055, 0.223);
  }
  for (const sign of [-1, 1]) {
    b.box(WOOD, 0, 1.05, sign * 0.58, 1.31, 0.106, 0.084);
    b.box(WOOD, sign * 0.58, 1.05, 0, 0.084, 0.106, 1.31);
    b.box(PAINT, 0, 1.051, sign * 0.628, 1.13, 0.064, 0.016);
    b.box(PAINT, sign * 0.628, 1.051, 0, 0.016, 0.064, 1.13);
    for (const y of [0.30, 0.49]) b.box(RED, sign * 0.58, y, 0, 0.05, 0.043, 1.10);
    for (let i = -3; i <= 3; i++) b.box(JADE, sign * 0.58, 0.391, i * 0.137, 0.027, 0.168, 0.034);
    for (const x of [-0.58, 0.58]) b.beam(WOOD, [x, 0.90, sign * 0.58], [x * 0.68, 1.05, sign * 0.58], 0.043, 0.056);
  }
  for (const y of [0.30, 0.49]) b.box(RED, 0, y, 0.58, 1.10, 0.043, 0.05);
  for (let i = -3; i <= 3; i++) b.box(JADE, i * 0.137, 0.391, 0.58, 0.034, 0.168, 0.027);

  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const roofPoint = (side, u, t, lift = 0) => {
    const a = corners[side], c = corners[(side + 1) % 4];
    const radius = 0.018 + 0.868 * t;
    const y = 1.559 - 0.635 * t + 0.205 * t ** 3 + 0.105 * t ** 5 * Math.abs(2 * u - 1) ** 4;
    return [radius * (a[0] + (c[0] - a[0]) * u), y + lift, radius * (a[1] + (c[1] - a[1]) * u)];
  };
  for (let side = 0; side < 4; side++) {
    // 坡面和筒瓦共用一条曲线，屋角在檐段抬高，斜脊盖住相邻坡面接缝。
    for (let row = 0; row < 12; row++) for (let col = 0; col < 16; col++) {
      const u = col / 16, next = (col + 1) / 16, t = row / 12, end = (row + 1) / 12;
      const points = [roofPoint(side, u, t), roofPoint(side, next, t), roofPoint(side, next, end), roofPoint(side, u, end)];
      b.quad(TILE, ...points, [0, 1, 0], [[0, 0], [1, 0], [1, 0.125], [0, 0.125]]);
      b.quad(WOOD, ...points.map(([x, y, z]) => [x, y - 0.039, z]), [0, -1, 0]);
      if (row === 11) {
        const [a, c] = points.slice(2);
        b.quad(WOOD, a, c, c.map((v, i) => i === 1 ? v - 0.039 : v),
          a.map((v, i) => i === 1 ? v - 0.039 : v), [a[0] + c[0], 0, a[2] + c[2]]);
      }
    }
    for (let k = 1; k < 16; k++) {
      const start = k % 2 === 0 ? 0.19 + 0.09 * Math.abs(k - 8) / 7 : 0.42 + 0.12 * Math.abs(k - 8) / 7;
      b.tube(TILE, steps(10, (i) => roofPoint(side, k / 16, start + (1 - start) * i / 9,
        0.008 - 0.019 * Math.max(0, 1 - i / 2))), 0.012, 5);
    }
    b.tube(TILE, steps(12, (i) => roofPoint(side, 0, i / 11, 0.023)), 0.026, 8);
    b.tube(TILE, [roofPoint(side, 0, 0.96, 0.024), roofPoint(side, 0, 1, 0.026),
      roofPoint(side, 0, 1.022, 0.06)], 0.018, 7);
  }
  turned(b, 0, 0, [[0, 1.53, TILE], [0.092, 1.53, TILE], [0.063, 1.58, GOLD],
    [0.067, 1.601, JADE], [0.031, 1.64, GOLD], [0, 1.693, GOLD]]);
}

function plate(b, x, z, y, radius, material = 3, segments = 20) {
  turned(b, x, z, [[0, y, material], [radius * 0.8, y, material], [radius, y + 0.026, 2],
    [radius * 0.95, y + 0.034, material], [radius * 0.74, y + 0.012, material], [0, y + 0.012, material]], { segments, planar: true });
}

/** 宴席桌的红绸、漆木支脚、八份杯箸和桌中共享菜盘分别建模。 */
function banquet(b) {
  const WOOD = 0, CLOTH = 1, GOLD = 2, PORCELAIN = 3, CELADON = 4, ROAST = 5, GREENS = 6, BROCADE = 7;
  turned(b, 0, 0, [[0, 0.642, WOOD], [1.10, 0.642, WOOD], [1.16, 0.67, GOLD],
    [1.14, 0.704, WOOD], [0, 0.704, WOOD]], { segments: 64 });
  for (let i = 0; i < 4; i++) {
    const a = TAU * (i + 0.5) / 4, x = Math.cos(a), z = Math.sin(a);
    b.tube(WOOD, [[x * 0.81, 0.05, z * 0.81], [x * 0.76, 0.22, z * 0.76],
      [x * 0.64, 0.42, z * 0.64], [x * 0.7, 0.65, z * 0.7]], 0.082, 10);
    turned(b, x * 0.81, z * 0.81, [[0, 0, WOOD], [0.09, 0, WOOD], [0.09, 0.022, GOLD],
      [0.077, 0.049, WOOD], [0, 0.049, WOOD]], { segments: 12 });
  }
  turned(b, 0, 0, [[0, 0.702, CLOTH], [1.18, 0.702, CLOTH], [1.20, 0.715, CLOTH],
    [0, 0.715, CLOTH]], { segments: 96, planar: true });
  const fold = (radius, angle, row) => radius + [0.025, 0.024, 0.019, 0.012, 0][row] * Math.cos(TAU * angle * 16);
  turned(b, 0, 0, [[1.166, 0.472, GOLD, 1], [1.17, 0.485, GOLD, 0.94], [1.162, 0.504, BROCADE, 0.86],
    [1.185, 0.62, BROCADE, 0.31], [1.20, 0.715, BROCADE, 0]], { segments: 96, radiusAt: fold });

  for (let k = 0; k < 8; k++) {
    const angle = TAU * (k + 0.5) / 8, x = Math.cos(angle), z = Math.sin(angle);
    plate(b, x * 0.935, z * 0.935, 0.716, 0.135);
    const cx = x * 0.715 - z * 0.19, cz = z * 0.715 + x * 0.19;
    turned(b, cx, cz, [[0, 0.716, CELADON], [0.041, 0.716, CELADON], [0.064, 0.766, GOLD],
      [0.058, 0.771, PORCELAIN], [0.032, 0.731, PORCELAIN], [0, 0.731, PORCELAIN]], { planar: true });
    for (const d of [0.179, 0.198]) {
      b.tube(WOOD, [[x * 0.85 + z * d, 0.725, z * 0.85 - x * d],
        [x * 1.085 + z * d, 0.725, z * 1.085 - x * d]], 0.006, 5);
    }
  }

  turned(b, 0, 0, [[0, 0.717, CELADON], [0.2, 0.717, CELADON], [0.315, 0.808, GOLD],
    [0.299, 0.819, CELADON], [0.25, 0.735, CELADON], [0, 0.735, CELADON]], { segments: 32, planar: true });
  for (let i = 0; i < 37; i++) {
    const r = 0.24 * Math.sqrt(i / 37), a = i * 2.39996;
    const y = 0.803 + 0.066 * (1 - r / 0.24);
    turned(b, Math.cos(a) * r, Math.sin(a) * r, [[0, y - 0.059, ROAST], [0.035, y - 0.044, i % 3 === 0 ? GREENS : ROAST],
      [0.041, y - 0.014, i % 3 === 0 ? GREENS : ROAST], [0.014, y + 0.013, ROAST],
      [0, y + 0.014, ROAST]], { segments: 7 });
  }
  for (let k = 0; k < 5; k++) {
    const angle = TAU * k / 5 + 0.24, x = 0.54 * Math.cos(angle), z = 0.54 * Math.sin(angle);
    plate(b, x, z, 0.716, 0.172, k % 2 === 0 ? PORCELAIN : CELADON);
    if (k === 2) {
      // 一道整鱼用鱼身截面、叉尾和斜切花刀区分于其他菜盘。
      const local = (px, y, pz) => [x + px * Math.cos(angle) - pz * Math.sin(angle), y,
        z + px * Math.sin(angle) + pz * Math.cos(angle)];
      const rings = [[-0.104, 0.012], [-0.067, 0.042], [-0.014, 0.054], [0.046, 0.036], [0.107, 0.01]];
      const surface = ([px, r], at) => local(px, 0.764 + r * 0.67 * Math.sin(at), r * Math.cos(at));
      for (let i = 0; i < rings.length - 1; i++) for (let s = 0; s < 12; s++) {
        const a = TAU * s / 12, c = TAU * (s + 1) / 12;
        const n = [Math.cos(a) * -Math.sin(angle), Math.sin(a), Math.cos(a) * Math.cos(angle)];
        b.quad(ROAST, surface(rings[i], a), surface(rings[i], c), surface(rings[i + 1], c), surface(rings[i + 1], a), n);
      }
      for (const [ring, sign] of [[rings[0], -1], [rings.at(-1), 1]]) {
        const [px] = ring;
        const tip = local(px + sign * 0.009, 0.764, 0);
        for (let s = 0; s < 12; s++) {
          b.triangle(ROAST, [tip, surface(ring, TAU * s / 12), surface(ring, TAU * (s + 1) / 12)],
            [sign * Math.cos(angle), 0, sign * Math.sin(angle)]);
        }
      }
      for (const sign of [-1, 1]) b.tube(ROAST, [local(0.102, 0.77, 0), local(0.147, 0.773, sign * 0.034)], 0.012, 6);
      for (const px of [-0.047, -0.016, 0.016]) b.tube(GOLD, [local(px - 0.012, 0.792, -0.024),
        local(px, 0.800, 0), local(px + 0.014, 0.792, 0.023)], 0.004, 5);
      b.tube(WOOD, [local(-0.081, 0.781, 0.013), local(-0.081, 0.788, 0.013)], 0.007, 6);
      continue;
    }
    for (let j = -2; j <= 2; j++) {
      const a = angle + 0.4, dx = Math.cos(a), dz = Math.sin(a);
      const px = x + dz * j * 0.035, pz = z - dx * j * 0.035;
      const length = 0.105 - Math.abs(j) * 0.012;
      b.tube(k % 2 === 0 ? GREENS : ROAST,
        [[px - dx * length, 0.754, pz - dz * length], [px + dz * 0.017, 0.770 + (j % 2) * 0.007, pz - dx * 0.017],
          [px + dx * length, 0.755, pz + dz * length]], 0.022, 7);
    }
  }
}

/** 以带极点的经纬网格构建骨骼曲面，极点处只保留有效三角形。 */
function boneSurface(b, material, segments, rings, sample) {
  const surface = steps(rings + 1, (row) => steps(segments + 1, (col) => {
    const uv = [col / segments, row / rings];
    return { ...sample(...uv), uv };
  }));
  for (let row = 0; row < rings; row++) for (let col = 0; col < segments; col++) {
    const quad = [surface[row][col], surface[row][col + 1], surface[row + 1][col + 1], surface[row + 1][col]];
    if (row === 0 || row === rings - 1) {
      const triangle = row === 0 ? [quad[0], quad[2], quad[3]] : quad.slice(0, 3);
      b.triangle(material, triangle.map(({ point }) => point), quad[0].normal,
        triangle.map(({ uv }) => uv), triangle.map(({ normal }) => normal));
    } else {
      b.quad(material, ...quad.map(({ point }) => point), quad[0].normal,
        quad.map(({ uv }) => uv), quad.map(({ normal }) => normal));
    }
  }
}

function boneOval(b, center, radii) {
  boneSurface(b, 0, 12, 6, (u, v) => {
    const a = TAU * (u - 0.5), p = Math.PI * v;
    const direction = [Math.sin(a) * Math.sin(p), Math.cos(p), -Math.cos(a) * Math.sin(p)];
    return {
      point: direction.map((value, axis) => center[axis] + value * radii[axis]),
      normal: unit(direction.map((value, axis) => value / radii[axis]))
    };
  });
}

function smoothStep(start, end, value) {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

// 贴图与骨面使用相同的眼眶和鼻孔坐标，缩小后仍能看清轮廓。
function skullFeatures(u, v) {
  const x = Math.abs(u - 0.5);
  const orbitX = (x - 0.067) / 0.045;
  const orbitY = (v - 0.521 + (x - 0.067) * 0.15) / 0.079;
  const eye = (Math.abs(orbitX) ** 2.6 + Math.abs(orbitY) ** 2.6) ** (1 / 2.6);
  const noseWidth = 0.012 + 0.013 * smoothStep(0.59, 0.68, v);
  return { eye, nose: Math.hypot(x / noseWidth, (v - 0.639) / 0.057) };
}

function skullPoint(u, v) {
  const a = TAU * (u - 0.5), p = Math.PI * v;
  const span = Math.sin(p), front = Math.max(0, Math.cos(a)) ** 3;
  const cheek = Math.exp(-((v - 0.64) ** 2) / 0.006 - ((Math.abs(u - 0.5) - 0.16) ** 2) / 0.006);
  const lowerFace = smoothStep(0.58, 0.82, v);
  const maxilla = Math.exp(-((v - 0.79) ** 2) / 0.015);
  const { eye, nose } = skullFeatures(u, v);
  const sockets = 0.022 * (1 - smoothStep(0.28, 1.12, eye)) + 0.010 * (1 - smoothStep(0.22, 1.19, nose));
  return [
    Math.sin(a) * span * (0.128 - 0.037 * lowerFace + 0.012 * cheek),
    0.967 + 0.121 * Math.cos(p),
    0.040 - span * (0.120 * Math.cos(a) + (0.050 * lowerFace + 0.042 * maxilla + 0.008 * cheek) * front) + sockets
  ];
}

/** 头盖骨收窄到上颌，浅眼眶和连到两侧的下颌塑出轮廓。 */
function seatedSkull(b) {
  boneSurface(b, 1, 64, 40, (u, v) => {
    const delta = 0.001;
    const point = skullPoint(u, v);
    if (v === 0 || v === 1) return { point, normal: [0, v === 0 ? 1 : -1, 0] };
    const east = skullPoint(u + delta, v), west = skullPoint(u - delta, v);
    const down = skullPoint(u, v + delta), up = skullPoint(u, v - delta);
    const [ux, uy, uz] = east.map((value, axis) => value - west[axis]);
    const [vx, vy, vz] = down.map((value, axis) => value - up[axis]);
    return { point, normal: unit([uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]) };
  });
  b.tube(0, [[-0.080, 0.914, 0.001], [-0.078, 0.873, -0.030], [-0.054, 0.843, -0.060],
    [-0.027, 0.839, -0.081], [0, 0.839, -0.088], [0.027, 0.839, -0.081], [0.054, 0.843, -0.060],
    [0.078, 0.873, -0.030], [0.080, 0.914, 0.001]], 0.016, 10);
  boneOval(b, [0, 0.845, -0.073], [0.055, 0.017, 0.028]);
}

/** 以交叉的小腿、落在膝上的手和镂空胸廓表现全身盘坐姿势。 */
function seatedSkeleton(b) {
  const oval = (center, radii) => boneOval(b, center, radii);
  const tube = (path, radius, segments = 8) => b.tube(0, path, radius, segments);

  oval([0, 0.167, 0.112], [0.074, 0.103, 0.056]);
  tube([[-0.134, 0.139, 0.096], [-0.104, 0.077, 0.030], [-0.041, 0.075, -0.023],
    [0, 0.091, -0.030], [0.041, 0.075, -0.023], [0.104, 0.077, 0.030], [0.134, 0.139, 0.096]], 0.023);
  tube([[0, 0.16, 0.111], [0, 0.42, 0.117], [0, 0.63, 0.101], [0, 0.795, 0.068]], 0.032, 10);
  for (let i = 0; i < 11; i++) {
    const y = 0.255 + i * 0.045;
    oval([0, y, 0.109 - 0.05 * Math.max(0, (y - 0.55) / 0.25)], [0.052, 0.019, 0.046]);
  }
  oval([0, 0.589, -0.138], [0.028, 0.106, 0.026]);
  const ribs = [[0.665, 0.129], [0.623, 0.174], [0.579, 0.199], [0.534, 0.210], [0.488, 0.204], [0.440, 0.184]];
  for (const sign of [-1, 1]) {
    oval([sign * 0.111, 0.177, 0.098], [0.083, 0.090, 0.065]);
    tube([[sign * 0.018, 0.674, -0.138], [sign * 0.124, 0.708, -0.069],
      [sign * 0.21, 0.697, 0.028]], 0.020);
    for (const [i, [y, width]] of ribs.entries()) {
      const end = i === ribs.length - 1 ? 2.48 : i === ribs.length - 2 ? 2.67 : 3.01;
      tube(steps(12, (k) => {
        const a = 0.14 + (end - 0.14) * k / 11;
        return [sign * width * Math.sin(a), y - 0.05 * Math.sin(a) - 0.029 * (1 - Math.cos(a)) / 2,
          -0.01 + 0.132 * Math.cos(a)];
      }), i === 0 ? 0.016 : 0.015, 7);
    }

    const shoulder = [sign * 0.213, 0.676, 0.049];
    const elbow = [sign * 0.305, 0.398, 0.085];
    const wrist = [sign * 0.369, 0.224, -0.135];
    oval(shoulder, [0.045, 0.047, 0.044]);
    tube([shoulder, [sign * 0.264, 0.534, 0.071], elbow], 0.024);
    oval(elbow, [0.032, 0.037, 0.034]);
    for (const offset of [-0.015, 0.015]) {
      tube([[elbow[0] + offset, elbow[1], elbow[2]], [wrist[0] + offset, wrist[1], wrist[2]]], 0.012);
    }
    oval([sign * 0.372, 0.213, -0.149], [0.035, 0.023, 0.065]);

    const hip = [sign * 0.119, 0.139, 0.108];
    const knee = [sign * 0.413, 0.153, -0.077];
    // 两条胫骨交错向对侧收拢，交叉处错开高度，保留盘坐轮廓。
    const rise = sign === 1 ? 0.035 : 0;
    const ankle = [-sign * 0.225, 0.045 + rise, -0.281 - rise];
    tube([hip, [sign * 0.265, 0.115, 0.007], knee], 0.037, 10);
    oval(knee, [0.061, 0.058, 0.062]);
    const shin = [sign * 0.089, 0.074 + rise, -0.226 - rise];
    tube([knee, shin, ankle], 0.028, 10);
    tube([[knee[0] - sign * 0.02, knee[1] - 0.021, knee[2] + 0.019],
      [shin[0], shin[1] - 0.019, shin[2] + 0.039], [ankle[0], ankle[1], ankle[2] + 0.018]], 0.014);
    oval(ankle, [0.036, 0.039, 0.040]);
    tube([ankle, [-sign * 0.272, 0.042 + rise, -0.307 - rise]], 0.022);
    oval([-sign * 0.300, 0.031 + rise, -0.308 - rise], [0.052, 0.022, 0.036]);
  }
  oval([0, 0.823, 0.056], [0.047, 0.047, 0.042]);
  seatedSkull(b);
}

function clothColor(u, v) {
  const radius = Math.hypot(u - 0.5, v - 0.5);
  const angle = Math.atan2(v - 0.5, u - 0.5);
  const rosette = Math.abs(radius - 0.233 - 0.025 * Math.cos(angle * 12)) < 0.004;
  const thread = Math.sin(TAU * u * 24) * Math.sin(TAU * v * 24);
  return rosette || Math.abs(radius - 0.46) < 0.004 ? [188, 115, 52] : [142 + thread * 6, 28 + thread * 3, 43 + thread * 3];
}

function banquetColor(material, u, v) {
  if (material === 1) return clothColor(u, v);
  if (material === 7) {
    const scroll = Math.abs(v - 0.68 - 0.098 * Math.sin(u * TAU * 16));
    const diamond = Math.abs(Math.abs((u * 32) % 1 - 0.5) + Math.abs(v - 0.68) * 2.6 - 0.28);
    if (scroll < 0.014 || diamond < 0.021 || Math.abs(v - 0.28) < 0.016) return [194, 130, 57];
    return [129, 25, 39];
  }
  if (material === 3 || material === 4) {
    const radius = Math.hypot(u - 0.5, v - 0.5);
    if (Math.abs(radius - 0.445) < 0.019 || Math.abs(radius - 0.39) < 0.009) return [49, 104, 107];
    return material === 3 ? [234, 224, 195] : [137, 174, 147];
  }
  return [[91, 40, 31], null, [203, 153, 74], null, null, [190, 104, 42], [83, 125, 48]][material];
}

function boneColor(material, u, v) {
  if (material === 0) return [205, 193, 162];
  const { eye, nose } = skullFeatures(u, v);
  const shade = Math.max(0.73 * (1 - smoothStep(0.20, 1.11, eye)), 0.76 * (1 - smoothStep(0.18, 1.07, nose)));
  return [213 - 161 * shade, 201 - 159 * shade, 171 - 145 * shade];
}

/** 保持普通画布顶视图与模型一致，且材质直接嵌入 GLB。 */
function buildAtlas(materialCount, colorAt, size = 256) {
  const width = size * 4, height = size * 2, pixels = new Uint8Array(width * height * 4);
  for (let material = 0; material < materialCount; material++) {
    const ox = material % 4 * size, oy = Math.floor(material / 4) * size;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const u = Math.max(0, Math.min(1, (x - 2) / (size - 4))), v = Math.max(0, Math.min(1, (y - 2) / (size - 4)));
      const grain = ((Math.imul(x + 17, 374761393) ^ Math.imul(y + 3, 668265263)) >>> 0) % 101 / 100 - 0.5;
      const shade = grain * 7 + Math.sin(u * 131 + Math.sin(v * 23)) * 1.7;
      const color = colorAt(material, u, v), i = ((oy + y) * width + ox + x) * 4;
      for (let c = 0; c < 3; c++) pixels[i + c] = Math.max(0, Math.min(255, color[c] + shade));
      pixels[i + 3] = 255;
    }
  }
  return { width, height, pixels };
}

/** 同名色块合并为一个部件和一张局部图，保证长卷等跨块纹样只占一个调色行。 */
function splitAtlas(parts, atlas, names) {
  const size = atlas.width / 4;
  const materials = [], primitives = [];
  const groups = new Map();
  for (const part of parts) {
    const name = names[part.material];
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(part);
  }
  for (const [name, group] of groups) {
    if (!name) throw new Error("未命名的调色分区");
    const width = size * group.length;
    const pixels = new Uint8Array(width * size * 4);
    const mesh = { material: materials.length, positions: [], normals: [], uvs: [], indices: [] };
    if (group[0].colors) mesh.colors = [];
    for (const [slot, part] of group.entries()) {
      const x = part.material % 4, y = Math.floor(part.material / 4);
      for (let row = 0; row < size; row++) {
        const start = ((y * size + row) * atlas.width + x * size) * 4;
        pixels.set(atlas.pixels.subarray(start, start + size * 4), (row * width + slot * size) * 4);
      }
      const offset = mesh.positions.length / 3;
      for (const index of part.indices) mesh.indices.push(offset + index);
      for (const key of ["positions", "normals", "colors"]) {
        for (const value of part[key] ?? []) mesh[key].push(value);
      }
      for (let i = 0; i < part.uvs.length; i += 2) {
        mesh.uvs.push((part.uvs[i] * 4 - x + slot) / group.length, part.uvs[i+1] * 2 - y);
      }
    }
    materials.push({ name, imageBytes: encodePropPng(width, size, pixels) });
    primitives.push(mesh);
  }
  return { materials, primitives };
}

const assets = [
  ...sceneProps, ...townProps, ...furniture, ...interiors, ...wildPlants, camphor, daisies, sakura, waterwheel,
  { id: "garden-pavilion", build: pavilion, atlas: buildGateAtlas,
    names: ["朱漆梁柱", "深色木梁", "青灰筒瓦", "青石台基", "灰泥", "碧绿木栏", "铜顶饰", "金线彩绘"] },
  { id: "banquet-table", build: banquet, color: banquetColor, eyeDirection: [0.36, 0.84, -1],
    names: ["深红漆木", "锦缎", "金边", "青花瓷", "青釉瓷", "熟食", "青菜", "金绣垂边"] },
  { id: "seated-skeleton", build: seatedSkeleton, color: boneColor, eyeDirection: [0.32, 0.49, -1],
    names: ["旧骨", "头骨"] }
];

function selectedAssets() {
  return process.argv.includes("--furniture") ? furniture :
    process.argv.includes("--wild-plants") ? wildPlants :
    process.argv.includes("--plants") ? [...wildPlants, camphor, daisies] : process.argv.includes("--interiors") ? interiors :
    process.argv.includes("--waterwheel") ? [waterwheel] : process.argv.includes("--sakura") ? [sakura] : assets;
}

/** 依据预设尺寸导出底面 Y=0 的模型与预览，默认按命令行分组。 */
export async function generateStaticProps(selected = selectedAssets()) {
  for (const spec of selected) {
    const { name, glbAsset: { dimensions } } = BUILTIN_PRESETS.find(({ id }) => id === spec.id);
    const { width, depth, height } = dimensions;
    const mesh = createAtlasMesh();
    spec.build(mesh);
    const parts = mesh.parts.filter(({ indices }) => indices.length);
    const atlas = spec.atlas?.() ?? buildAtlas(spec.names.length, spec.color, spec.tileSize);
    const bounds = [width, height, depth].map((size, axis) => {
      let min = Infinity, max = -Infinity;
      for (const { positions } of parts) for (let i = axis; i < positions.length; i += 3) {
        min = Math.min(min, positions[i]);
        max = Math.max(max, positions[i]);
      }
      return { offset: axis === 1 ? min : (min + max) / 2, scale: size / (max - min) };
    });
    for (const part of parts) for (let i = 0; i < part.positions.length; i += 3) {
      const normal = unit(bounds.map(({ scale }, axis) => part.normals[i + axis] / scale));
      for (const [axis, { offset, scale }] of bounds.entries()) {
        part.positions[i + axis] = (part.positions[i + axis] - offset) * scale;
        part.normals[i + axis] = normal[axis];
      }
    }
    if (spec.occlusion) bakeOcclusion(parts, Math.hypot(width, height, depth));
    const asset = splitAtlas(parts, atlas, spec.names);
    if (spec.mask) {
      asset.materials.find(m => m.name === spec.mask).alphaMode = "MASK";
    }
    const glb = await encodeGlbAsset({ assetName: name, generator: "xjzl-diorama-props generate-static-prop-glbs.mjs", ...asset });
    const pixelsPerGrid = Math.ceil((spec.occlusion ? 512 : 640) / Math.min(width, depth) / 100) * 100;
    await writeFile(new URL(`${spec.id}.glb`, PRESETS), glb);
    await writeFile(new URL(`${spec.id}-top-view.png`, PRESETS), renderPropPreview(parts, atlas,
      { width: Math.round(width * pixelsPerGrid), height: Math.round(depth * pixelsPerGrid), top: true }));
    await writeFile(new URL(`${spec.id}-model.png`, PRESETS), renderPropPreview(parts, atlas,
      { width: 960, height: 720, eyeDirection: spec.eyeDirection }));
    console.log(`${name}：${parts.reduce((count, part) => count + part.indices.length / 3, 0)} 个三角形，${glb.length} 字节。`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await generateStaticProps();
