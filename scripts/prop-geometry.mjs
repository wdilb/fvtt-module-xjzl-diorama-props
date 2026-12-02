import { buildBeveledBox } from "./box-geometry.mjs";
import {
  CARVED_COFFIN_TOP_TEXTURE,
  colorToRgb,
  HOUSE_WALL_TEXTURES,
  isHouseShape,
  MODULE_ID,
  TAVERN_WOOD_SIDE_TEXTURE
} from "./props-data.mjs";

const TABLE_LEG_OFFSET = 0.39;
const TABLE_LEG_SIZE = 0.085;
// 桌沿、支脚与桌裙各取图集的一块。UV 原点在左下，边界向内留出采样余量。
const TABLE_EDGE_UV = [0.006, 0.76, 0.494, 0.97];
const TABLE_LEG_UV = [0.01, 0.025, 0.104, 0.71];
const TABLE_APRON_UV = [0.14, 0.43, 0.49, 0.71];
const TABLE_FACE_SHADES = [0.9, 0.78, 0.86, 1];
const FULL_UV = [0, 0, 1, 1];
/** 与坡面采样共用的巨石底缘坐标，顺序必须与底环网格一致。 */
export const MOUNTAIN_BOULDER_SUPPORT_POINTS = Object.freeze([
  [-0.40, -0.28], [-0.26, -0.47], [0.08, -0.50], [0.34, -0.39], [0.49, -0.14],
  [0.45, 0.22], [0.22, 0.41], [-0.10, 0.49], [-0.38, 0.34], [-0.50, 0.04]
].map((point) => Object.freeze(point)));

function shade(rgb, factor) {
  return rgb.map((channel) => Math.min(1, Math.max(0, channel * factor)));
}

function geometryWriter(placement, out) {
  const rotation = Number(placement.rotation ?? 0) * Math.PI / 180;
  const cos = Math.cos(rotation), sin = Math.sin(rotation);
  return (point, y, color, uv, surface, shadeFactor = 1, opacity = 1) => {
    const x = placement.x + point[0] * cos - point[1] * sin;
    const z = placement.z + point[0] * sin + point[1] * cos;
    out.push(x, y, z, color[0], color[1], color[2], placement.alpha * opacity, uv[0], uv[1], surface, shadeFactor);
  };
}

function triangle(vertex, a, b, c, color, uvA, uvB, uvC, surface, shadeFactor = 1) {
  vertex(a.point, a.y, color, uvA, surface, shadeFactor);
  vertex(b.point, b.y, color, uvB, surface, shadeFactor);
  vertex(c.point, c.y, color, uvC, surface, shadeFactor);
}

function addVerticalFace(vertex, lowerA, lowerB, upperB, upperA, color, surface, shadeFactor, [u0, v0, u1, v1]) {
  const uv00 = [u0, v0], uv10 = [u1, v0], uv11 = [u1, v1], uv01 = [u0, v1];
  triangle(vertex, lowerA, lowerB, upperB, color, uv00, uv10, uv11, surface, shadeFactor);
  triangle(vertex, lowerA, upperB, upperA, color, uv00, uv11, uv01, surface, shadeFactor);
}

function addCuboid(vertex, {
  x = 0,
  z = 0,
  bottomX = x,
  bottomZ = z,
  width,
  depth,
  bottomY,
  topY,
  topColor,
  sideColor,
  topSurface = 0,
  sideSurface = 1,
  rotateTopUv = false,
  sideUv = FULL_UV,
  sideShades = [0.91, 0.86, 1, 1.05]
}) {
  const x0 = x - width / 2, x1 = x + width / 2;
  const z0 = z - depth / 2, z1 = z + depth / 2;
  const corners = [
    { point: [x0, z0], y: topY }, { point: [x1, z0], y: topY },
    { point: [x1, z1], y: topY }, { point: [x0, z1], y: topY }
  ];
  const topUv = (point) => rotateTopUv
    ? [(point[1] - z0) / depth, (point[0] - x0) / width]
    : [(point[0] - x0) / width, (point[1] - z0) / depth];
  const center = { point: [x, z], y: topY };
  for (let index = 0; index < 4; index++) {
    const next = (index + 1) % 4;
    triangle(vertex, center, corners[index], corners[next], topColor,
      [0.5, 0.5], topUv(corners[index].point), topUv(corners[next].point), topSurface);
  }

  const bottomCorners = corners.map(({ point: [px, pz] }) => ({
    point: [px + bottomX - x, pz + bottomZ - z], y: bottomY
  }));
  for (let index = 0; index < 4; index++) {
    const next = (index + 1) % 4;
    addVerticalFace(vertex, bottomCorners[index], bottomCorners[next], corners[next], corners[index],
      sideColor, sideSurface, sideShades[index], sideUv);
  }
}

function addCylinder(vertex, start, end, radius, color, { segments = 10, sideSurface = 1, capSurface = 0, closeStart = false } = {}) {
  const axis = [end[0] - start[0], end[1] - start[1], end[2] - start[2]];
  const length = Math.hypot(...axis);
  if (!(length > 1e-6 && radius > 0)) return;
  const direction = axis.map((value) => value / length);
  const reference = Math.abs(direction[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const normalize = (v) => {
    const magnitude = Math.hypot(...v) || 1;
    return v.map((value) => value / magnitude);
  };
  const basisA = normalize(cross(direction, reference));
  const basisB = normalize(cross(direction, basisA));
  const pointOnRing = (center, angle) => [
    center[0] + radius * (basisA[0] * Math.cos(angle) + basisB[0] * Math.sin(angle)),
    center[1] + radius * (basisA[1] * Math.cos(angle) + basisB[1] * Math.sin(angle)),
    center[2] + radius * (basisA[2] * Math.cos(angle) + basisB[2] * Math.sin(angle))
  ];
  const toVertex = (position) => ({ point: [position[0], position[2]], y: position[1] });

  for (let index = 0; index < segments; index++) {
    const angle0 = index / segments * Math.PI * 2;
    const angle1 = (index + 1) / segments * Math.PI * 2;
    const a0 = pointOnRing(start, angle0), a1 = pointOnRing(start, angle1);
    const b0 = pointOnRing(end, angle0), b1 = pointOnRing(end, angle1);
    const u0 = index / segments, u1 = (index + 1) / segments;
    const middle = (angle0 + angle1) / 2;
    const light = 0.87 + 0.13 * Math.cos(middle - 1);
    const side = sideSurface === 2 ? shade(color, light) : color;
    triangle(vertex, toVertex(a0), toVertex(a1), toVertex(b1), side,
      [u0, 0], [u1, 0], [u1, 1], sideSurface, light);
    triangle(vertex, toVertex(a0), toVertex(b1), toVertex(b0), side,
      [u0, 0], [u1, 1], [u0, 1], sideSurface, light);
    const uv0 = [0.5 + 0.5 * Math.cos(angle0), 0.5 + 0.5 * Math.sin(angle0)];
    const uv1 = [0.5 + 0.5 * Math.cos(angle1), 0.5 + 0.5 * Math.sin(angle1)];
    triangle(vertex, toVertex(end), toVertex(b0), toVertex(b1), color, [0.5, 0.5], uv0, uv1, capSurface);
    if (closeStart) triangle(vertex, toVertex(start), toVertex(a1), toVertex(a0), color, [0.5, 0.5], uv1, uv0, capSurface);
  }
}

function addLeaf(vertex, start, end, width, color, shadeFactor = 1) {
  const dx = end[0] - start[0], dz = end[2] - start[2];
  const planarLength = Math.hypot(dx, dz) || 1;
  const side = [-dz / planarLength * width * 0.5, 0, dx / planarLength * width * 0.5];
  const middle = [
    start[0] + (end[0] - start[0]) * 0.48,
    start[1] + (end[1] - start[1]) * 0.58,
    start[2] + (end[2] - start[2]) * 0.48
  ];
  const position = (center, direction) => ({
    point: [center[0] + direction[0], center[2] + direction[2]],
    y: center[1] + direction[1]
  });
  const startV = position(start, [0, 0, 0]);
  const middleLeft = position(middle, side), middleRight = position(middle, side.map((value) => -value));
  const tip = position(end, [0, 0, 0]);
  const light = shade(color, shadeFactor);
  triangle(vertex, startV, middleLeft, tip, light, [0, 1], [0, 0.5], [0.5, 0], 2);
  triangle(vertex, startV, tip, middleRight, shade(light, 0.78), [0, 1], [0.5, 0], [1, 0.5], 2);
}

/** 画出有浅杯形起伏的五瓣花，斜视会看到外瓣，俯视可读出花心。 */
function addBlossom(vertex, [x, y, z], radius, liftScale, petals, centerColor, phase) {
  const point = (angle, distance, lift) => ({
    point: [x + radius * distance * Math.cos(angle), z + radius * distance * Math.sin(angle)],
    y: y + liftScale * lift
  });
  const uv = [0, 0];
  const center = point(phase, 0, 0.06);
  for (let i = 0; i < 5; i++) {
    const angle = phase + i * Math.PI * 2 / 5;
    const base = point(angle, 0.14, 0);
    const left = point(angle - 0.54, 0.68, 0.27);
    const tipLeft = point(angle - 0.25, 0.99, 0.43);
    const tipRight = point(angle + 0.28, 1, 0.37);
    const right = point(angle + 0.51, 0.67, 0.18);
    const fold = point(angle, 0.62, 0.07);
    const rim = [base, left, tipLeft, tipRight, right, base];
    for (let j = 0; j < rim.length - 1; j++) {
      const color = j === 0 || j === 4 ? petals[1] : petals[0];
      triangle(vertex, fold, rim[j], rim[j + 1], color, uv, uv, uv, 2);
    }
  }
  for (let i = 0; i < 8; i++) {
    const a = phase + i * Math.PI / 4, b = a + Math.PI / 4;
    triangle(vertex, center, point(a, 0.23, 0.025), point(b, 0.23, 0.025), centerColor, uv, uv, uv, 2);
  }
}

function createBuilder(placement) {
  const out = [];
  return { out, vertex: geometryWriter(placement, out) };
}

/** 组合桌面、桌裙和四条支脚，保持旧木家具的桌底留空。 */
export function buildWoodenSquareTable(placement) {
  const { appearance, width, depth, height, baseY } = placement;
  if (!(width > 0 && depth > 0 && height > 0)) return new Float32Array();
  const { out, vertex } = createBuilder(placement);
  const topColor = colorToRgb(appearance.topColor), sideColor = colorToRgb(appearance.sideColor);
  const useAtlas = appearance.sideTexture === TAVERN_WOOD_SIDE_TEXTURE;
  const longTable = width > depth * 1.5;
  const frameTop = baseY + height * 0.83;
  const edgeOptions = { topColor, sideColor, sideShades: TABLE_FACE_SHADES };
  addCuboid(vertex, { ...edgeOptions, width: width * 0.98, depth: depth * 0.98,
    bottomY: baseY + height * 0.82, topY: baseY + height,
    rotateTopUv: longTable || !useAtlas, sideUv: useAtlas ? TABLE_EDGE_UV : FULL_UV });

  for (const xSign of [-1, 1]) for (const zSign of [-1, 1]) {
    addCuboid(vertex, { ...edgeOptions, x: xSign * width * TABLE_LEG_OFFSET, z: zSign * depth * TABLE_LEG_OFFSET,
      width: (longTable ? depth : width) * TABLE_LEG_SIZE, depth: depth * TABLE_LEG_SIZE, bottomY: baseY, topY: frameTop,
      topSurface: 2, sideUv: useAtlas ? TABLE_LEG_UV : FULL_UV });
  }
  const apron = { ...edgeOptions, bottomY: baseY + height * 0.64, topY: frameTop, topSurface: 2,
    sideUv: useAtlas ? TABLE_APRON_UV : FULL_UV };
  for (const sign of [-1, 1]) {
    addCuboid(vertex, { ...apron, z: sign * depth * TABLE_LEG_OFFSET, width: width * 0.71, depth: depth * 0.052 });
    addCuboid(vertex, { ...apron, x: sign * width * TABLE_LEG_OFFSET, width: (longTable ? depth : width) * 0.052, depth: depth * 0.71 });
  }
  return new Float32Array(out);
}

const CONTACT_BOUNDS = {
  "sealed-jar": [0.32, 0.32],
  "bamboo-planter": [0.40, 0.40],
  "grass-planter": [0.40, 0.40],
  "flower-planter": [0.40, 0.40],
  "stone-lantern": [0.40, 0.40],
  "wooden-stool": [0.46, 0.46],
  "wooden-training-dummy": [0.33, 0.33],
  "mountain-pine": [0.23, 0.22],
  "mountain-boulder": [0.52, 0.40],
  "cherry-blossom-tree": [0.19, 0.20],
  "weeping-willow": [0.21, 0.21]
};

/** 为落地道具生成接触阴影。支脚和各块岩石分别落影，浮空道具交由场景投影。 */
export function buildPropContactShadow(placement, groundY) {
  if (!Number.isFinite(groundY) || Math.abs(placement.baseY - groundY) > 0.02) return null;
  const fitted = fitPlacementToModel(placement);
  const { width, depth, appearance: { shape } } = fitted;
  const { out, vertex } = createBuilder(fitted);
  const y = groundY + 0.003;
  const color = colorToRgb("#393129");
  const uv = [0, 0];
  const addShadow = (x, z, rx, rz, opacity, segments, floorY = y) => {
    const perimeter = (i) => {
      const angle = i / segments * Math.PI * 2;
      return [x + Math.cos(angle) * rx, z + Math.sin(angle) * rz];
    };
    for (let i = 0; i < segments; i++) {
      vertex([x, z], floorY, color, uv, 2, 1, opacity);
      vertex(perimeter(i), floorY, color, uv, 2, 1, 0);
      vertex(perimeter(i + 1), floorY, color, uv, 2, 1, 0);
    }
  };
  if (shape === "weathered-rock-cluster") {
    for (const [i, [x, z, w, d]] of ROCK_CLUSTER_LAYOUT.entries()) {
      addShadow(x * width, z * depth, w * width * 0.58, d * depth * 0.61, 0.38, 16,
        y + (placement.terrainOffsets?.[i]?.[0] ?? 0));
    }
    return new Float32Array(out);
  }
  const isStool = shape === "wooden-stool";
  const hasFeet = isStool || shape === "wooden-square-table";
  const [rx, rz] = CONTACT_BOUNDS[shape] ?? [0.57, 0.55];
  addShadow(width * 0.026, depth * (shape === "mountain-pine" ? 0.10 : 0.028),
    width * rx, depth * rz, hasFeet ? 0.24 : 0.42, 24);
  if (hasFeet) {
    const footX = isStool ? 0.37 : TABLE_LEG_OFFSET;
    const footZ = isStool ? 0.37 : TABLE_LEG_OFFSET;
    for (const xSign of [-1, 1]) for (const zSign of [-1, 1]) {
      addShadow(width * xSign * footX, depth * zSign * footZ, width * 0.092, depth * 0.09, 0.48, 12);
    }
  }
  return new Float32Array(out);
}

/** 生成木凳坐面、四条外撇凳腿与围合横撑，长凳的腿宽按短边计算。 */
export function buildWoodenStool(placement) {
  const { appearance, width, depth, height, baseY } = placement;
  if (!(width > 0 && depth > 0 && height > 0)) return new Float32Array();
  const { out, vertex } = createBuilder(placement);
  const topColor = colorToRgb(appearance.topColor), sideColor = colorToRgb(appearance.sideColor);
  const useAtlas = appearance.sideTexture === TAVERN_WOOD_SIDE_TEXTURE;
  const longSeat = width > depth * 1.5;
  const crossSection = longSeat ? depth : width;
  const materials = { topColor, sideColor, sideShades: TABLE_FACE_SHADES };

  for (const xSign of [-1, 1]) for (const zSign of [-1, 1]) {
    addCuboid(vertex, {
      x: xSign * width * 0.33,
      z: zSign * depth * 0.33,
      bottomX: xSign * width * 0.37,
      bottomZ: zSign * depth * 0.37,
      width: crossSection * 0.12,
      depth: depth * 0.12,
      bottomY: baseY,
      topY: baseY + height * 0.8,
      ...materials,
      topSurface: 2,
      sideUv: useAtlas ? TABLE_LEG_UV : FULL_UV
    });
  }

  for (const zSign of [-1, 1]) {
    addCuboid(vertex, {
      z: zSign * depth * 0.33,
      width: width * 0.67,
      depth: depth * 0.075,
      bottomY: baseY + height * 0.52,
      topY: baseY + height * 0.72,
      ...materials,
      topSurface: 2,
      sideUv: useAtlas ? TABLE_APRON_UV : FULL_UV
    });
  }
  for (const xSign of [-1, 1]) {
    addCuboid(vertex, {
      x: xSign * width * 0.33,
      width: crossSection * 0.075,
      depth: depth * 0.67,
      bottomY: baseY + height * 0.52,
      topY: baseY + height * 0.72,
      ...materials,
      topSurface: 2,
      sideUv: useAtlas ? TABLE_APRON_UV : FULL_UV
    });
  }

  addCuboid(vertex, {
    width: width * 0.94,
    depth: depth * 0.9,
    bottomY: baseY + height * 0.78,
    topY: baseY + height,
    ...materials,
    sideUv: useAtlas ? TABLE_EDGE_UV : FULL_UV
  });
  return new Float32Array(out);
}

/** 绘制各盆栽共用的青瓷盆、盆沿和泥土，并返回种植高度。 */
function addPlanterPot(vertex, placement) {
  const { appearance, width, depth, height } = placement;
  const sideColor = colorToRgb(appearance.sideColor), topColor = colorToRgb(appearance.topColor);
  const rimColor = colorToRgb("#cdbd9d");
  const radius = Math.min(width, depth) * 0.5;
  const segments = 20;
  const profileHeight = 0.6;
  const outerProfile = [[0.62, 0], [0.82, 0.09], [0.97, 0.26], [1, 0.39], [0.96, 0.52], [1.04, profileHeight]];
  for (let band = 0; band < outerProfile.length - 1; band++) {
    const [lowerRadius, lowerY] = outerProfile[band], [upperRadius, upperY] = outerProfile[band + 1];
    for (let index = 0; index < segments; index++) {
      const a0 = index / segments * Math.PI * 2, a1 = (index + 1) / segments * Math.PI * 2;
      const point = (r, a) => [radius * r * Math.cos(a), radius * r * Math.sin(a)];
      const p00 = { point: point(lowerRadius, a0), y: placement.baseY + height * lowerY };
      const p10 = { point: point(lowerRadius, a1), y: placement.baseY + height * lowerY };
      const p11 = { point: point(upperRadius, a1), y: placement.baseY + height * upperY };
      const p01 = { point: point(upperRadius, a0), y: placement.baseY + height * upperY };
      const u0 = index / segments, u1 = (index + 1) / segments;
      const roundShade = 0.91 + 0.11 * Math.cos((a0 + a1) / 2 - 2.7);
      triangle(vertex, p00, p10, p11, sideColor, [u0, lowerY / profileHeight], [u1, lowerY / profileHeight], [u1, upperY / profileHeight], 1, roundShade);
      triangle(vertex, p00, p11, p01, sideColor, [u0, lowerY / profileHeight], [u1, upperY / profileHeight], [u0, upperY / profileHeight], 1, roundShade);
    }
  }

  const innerRadius = radius * 0.8;
  const lipOuter = radius * 1.04, lipInner = innerRadius;
  const lipY = placement.baseY + height * profileHeight;
  const soilY = placement.baseY + height * 0.51;
  for (let index = 0; index < segments; index++) {
    const a0 = index / segments * Math.PI * 2, a1 = (index + 1) / segments * Math.PI * 2;
    const point = (r, a) => [radius * r * Math.cos(a), radius * r * Math.sin(a)];
    const outer0 = { point: point(lipOuter / radius, a0), y: lipY };
    const outer1 = { point: point(lipOuter / radius, a1), y: lipY };
    const inner0 = { point: point(lipInner / radius, a0), y: lipY };
    const inner1 = { point: point(lipInner / radius, a1), y: lipY };
    triangle(vertex, outer0, inner0, inner1, rimColor, [0, 0], [1, 0], [1, 1], 2);
    triangle(vertex, outer0, inner1, outer1, rimColor, [0, 0], [1, 1], [0, 1], 2);
    const innerBottom0 = { point: point(0.72, a0), y: soilY };
    const innerBottom1 = { point: point(0.72, a1), y: soilY };
    const innerTop0 = { point: point(0.8, a0), y: lipY };
    const innerTop1 = { point: point(0.8, a1), y: lipY };
    triangle(vertex, innerBottom0, innerBottom1, innerTop1, sideColor, [index / segments, 0], [(index + 1) / segments, 0], [(index + 1) / segments, 1], 1, 0.76);
    triangle(vertex, innerBottom0, innerTop1, innerTop0, sideColor, [index / segments, 0], [(index + 1) / segments, 1], [index / segments, 1], 1, 0.76);
  }
  const soilCenter = { point: [0, 0], y: soilY };
  for (let index = 0; index < segments; index++) {
    const a0 = index / segments * Math.PI * 2, a1 = (index + 1) / segments * Math.PI * 2;
    const point0 = [innerRadius * Math.cos(a0), innerRadius * Math.sin(a0)];
    const point1 = [innerRadius * Math.cos(a1), innerRadius * Math.sin(a1)];
    const uv = (p) => [0.5 + p[0] / (radius * 2), 0.5 + p[1] / (radius * 2)];
    triangle(vertex, soilCenter, { point: point0, y: soilY }, { point: point1, y: soilY }, topColor,
      uv(soilCenter.point), uv(point0), uv(point1), 0);
  }

  return { soilTop: soilY + height * 0.015, radius };
}

/** 生成青瓷盆、带节竹秆与错落的开花枝。花和竹叶共用顶点颜色层。 */
export function buildBambooPlanter(placement) {
  const { width, depth, height } = placement;
  if (!(width > 0 && depth > 0 && height > 0)) return new Float32Array();
  const { out, vertex } = createBuilder(placement);
  const { soilTop, radius } = addPlanterPot(vertex, placement);
  const culms = [
    { x: -0.14, z: -0.08, dx: -0.15, dz: -0.1, h: 0.43 },
    { x: 0.08, z: -0.12, dx: 0.06, dz: -0.15, h: 0.47 },
    { x: -0.1, z: 0.06, dx: -0.08, dz: 0.14, h: 0.44 },
    { x: 0.12, z: 0.08, dx: 0.16, dz: 0.07, h: 0.4 },
    { x: 0.01, z: 0.14, dx: 0.02, dz: 0.14, h: 0.45 }
  ];
  const green = [0.33, 0.46, 0.28], nodeGreen = [0.57, 0.61, 0.41], leafGreen = [0.43, 0.54, 0.35];
  for (let index = 0; index < culms.length; index++) {
    const culm = culms[index];
    const sx = width * culm.x, sz = depth * culm.z;
    const ex = sx + width * culm.dx, ez = sz + depth * culm.dz;
    const start = [sx, soilTop, sz];
    const end = [ex, soilTop + height * culm.h, ez];
    const stemRadius = Math.min(width, depth) * 0.028;
    addCylinder(vertex, start, end, stemRadius, green,
      { segments: 7, sideSurface: 2, capSurface: 2 });
    const axisX = end[0] - start[0], axisZ = end[2] - start[2];
    for (const nodeLevel of [0.28, 0.56, 0.82]) {
      const nodeCenter = [
        start[0] + axisX * nodeLevel,
        start[1] + (end[1] - start[1]) * nodeLevel,
        start[2] + axisZ * nodeLevel
      ];
      const nodeHalf = 0.009;
      addCylinder(vertex,
        [nodeCenter[0] - axisX * nodeHalf, nodeCenter[1] - (end[1] - start[1]) * nodeHalf, nodeCenter[2] - axisZ * nodeHalf],
        [nodeCenter[0] + axisX * nodeHalf, nodeCenter[1] + (end[1] - start[1]) * nodeHalf, nodeCenter[2] + axisZ * nodeHalf],
        stemRadius * 1.32, nodeGreen, { segments: 7, sideSurface: 2, capSurface: 2 });
    }
    for (let leafIndex = 0; leafIndex < 4; leafIndex++) {
      const level = 0.27 + leafIndex * 0.17;
      const anchor = [start[0] + axisX * level, start[1] + (end[1] - start[1]) * level, start[2] + axisZ * level];
      const direction = (leafIndex + index) % 2 ? 1 : -1;
      const spread = width * (0.16 + (leafIndex % 2) * 0.025);
      const tips = [
        [anchor[0] + spread * direction, anchor[1] + height * 0.04, anchor[2] - spread * 0.48],
        [anchor[0] - spread * 0.38, anchor[1] + height * 0.05, anchor[2] + spread * direction],
        [anchor[0] - spread * direction, anchor[1] + height * 0.03, anchor[2] - spread * 0.32]
      ];
      for (let tipIndex = 0; tipIndex < tips.length; tipIndex++) {
        addLeaf(vertex, anchor, tips[tipIndex], width * 0.105, leafGreen, 0.94 + tipIndex * 0.035);
      }
    }
  }
  const ivory = [[0.92, 0.82, 0.62], [0.72, 0.56, 0.38]];
  const apricot = [[0.88, 0.63, 0.54], [0.70, 0.44, 0.40]];
  const pollen = [0.69, 0.44, 0.22];
  const blossoms = [
    [-0.248, 0.08, 0.88, 0.111, 0.25, ivory],
    [0.06, -0.266, 0.94, 0.109, 0.46, apricot],
    [0.243, 0.092, 0.885, 0.119, 0.1, ivory],
    [-0.02, 0.242, 0.80, 0.087, 0.8, apricot]
  ];
  for (const [x, z, level, size, phase, color] of blossoms) {
    const bloom = [width * x, placement.baseY + height * level, depth * z];
    addCylinder(vertex, [bloom[0] * 0.54, soilTop, bloom[2] * 0.54], bloom, radius * 0.032,
      green, { segments: 5, sideSurface: 2, capSurface: 2 });
    const bloomRadius = size * radius * 2;
    addBlossom(vertex, bloom, bloomRadius, Math.min(bloomRadius, height * (1 - level)), color, pollen, phase);
  }
  return new Float32Array(out);
}

/** 以折面和渐细的宽度绘制兰叶，分段控制叶片弧度。 */
function addArchingBlade(vertex, [x, y, z], angle, reach, lift, width, color) {
  const dx = Math.cos(angle), dz = Math.sin(angle);
  const rows = [[0, 0.08], [0.28, 0.84], [0.58, 1], [0.84, 0.48], [1, 0]].map(([t, span]) => {
    const spread = width * span * 0.5;
    const rise = lift * Math.sin(t * Math.PI * 0.73);
    const point = [x + dx * reach * t, z + dz * reach * t];
    return [-1, 0, 1].map((side) => ({
      point: [point[0] - dz * spread * side, point[1] + dx * spread * side],
      y: y + rise - Math.abs(side) * spread * 0.35
    }));
  });
  const uv = [0, 0];
  for (let i = 1; i < rows.length; i++) {
    for (let j = 0; j < 2; j++) {
      const from = rows[i - 1], to = rows[i];
      const tint = shade(color, j === 0 ? 0.82 + i * 0.025 : 0.96 + i * 0.026);
      triangle(vertex, from[j], to[j], from[j + 1], tint, uv, uv, uv, 2);
      if (i < rows.length - 1) triangle(vertex, from[j + 1], to[j], to[j + 1], tint, uv, uv, uv, 2);
    }
  }
}

/** 以同一口青瓷盆承托弧形兰叶，花卉款在叶层间增添错落的花序。 */
function buildLeafPlanter(placement) {
  const { appearance, width, depth, height, baseY } = placement;
  if (!(width > 0 && depth > 0 && height > 0)) return new Float32Array();
  const { out, vertex } = createBuilder(placement);
  const { soilTop, radius } = addPlanterPot(vertex, placement);
  const flowering = appearance.shape === "flower-planter";
  const leafColors = [[0.38, 0.47, 0.29], [0.51, 0.56, 0.34], [0.32, 0.46, 0.34], [0.60, 0.63, 0.39]];
  const tufts = [[0.03, -0.10], [-0.29, -0.14], [0.31, -0.17], [0.26, 0.30], [-0.28, 0.25]];
  for (const [index, [x, z]] of tufts.entries()) {
    for (let blade = 0; blade < (flowering ? 4 : 6); blade++) {
      const seed = index * 7 + blade;
      const angle = index * 2.2 + blade * 2.399;
      const reach = radius * (0.36 + 0.38 * (0.5 + 0.5 * Math.sin(seed * 4.21)));
      const lift = height * (0.16 + (flowering ? 0.18 : 0.30) * (0.5 + 0.5 * Math.cos(seed * 2.15)));
      addArchingBlade(vertex, [x * radius, soilTop, z * radius], angle, reach, lift,
        radius * (0.14 + 0.085 * Math.sin(seed * 1.82) ** 2), leafColors[seed % leafColors.length]);
    }
  }
  if (flowering) {
    const rose = [[0.85, 0.59, 0.61], [0.68, 0.43, 0.46]];
    const cream = [[0.91, 0.79, 0.60], [0.76, 0.62, 0.44]];
    const pollen = [0.70, 0.49, 0.26];
    const blooms = [[-0.43, 0.14, 0.87, 0.22, rose], [0.23, 0.40, 0.86, 0.22, cream],
      [0.43, -0.22, 0.92, 0.24, rose], [-0.12, -0.33, 0.95, 0.25, cream], [-0.05, 0.04, 0.91, 0.21, rose]];
    for (const [index, [x, z, level, size, petals]] of blooms.entries()) {
      const bloom = [x * radius, baseY + level * height, z * radius];
      const root = [bloom[0] * 0.39, soilTop, bloom[2] * 0.39];
      const stemEnd = [bloom[0] * 0.70, bloom[1] - height * 0.13, bloom[2] * 0.72];
      const stem = { segments: 5, sideSurface: 2, capSurface: 2 };
      addCylinder(vertex, root, stemEnd, radius * 0.032, leafColors[2], stem);
      addCylinder(vertex, stemEnd, bloom, radius * 0.024, leafColors[0], stem);
      addBlossom(vertex, bloom, radius * size, height * 0.078, petals, pollen, index * 0.73);
    }
  }
  return new Float32Array(out);
}

/** 以石脚承托带窗火室和斜面石顶，暖色窗面仅用于视觉表现。 */
function buildStoneLantern(placement) {
  const { appearance, width, depth, height, baseY } = placement;
  if (!(width > 0 && depth > 0 && height > 0)) return new Float32Array();
  const { out, vertex } = createBuilder(placement);
  const topColor = colorToRgb(appearance.topColor), sideColor = colorToRgb(appearance.sideColor);
  const outline = [[-0.37, -0.5], [0.37, -0.5], [0.5, -0.37], [0.5, 0.37],
    [0.37, 0.5], [-0.37, 0.5], [-0.5, 0.37], [-0.5, -0.37]];
  const y = (level) => baseY + height * level;
  const topUv = ({ point }) => [0.5 + point[0] / width, 0.5 + point[1] / depth];
  const stoneStrip = [0.132, 0.581, 0.237, 0.964];
  const lighting = [0.87, 0.82, 0.87, 0.92, 1.02, 1.04, 0.98, 0.94];
  const profile = (sections, roof = false) => {
    const rings = sections.map(([level, scale]) => outline.map(([x, z]) => ({
      point: [x * width * scale, z * depth * scale], y: y(level)
    })));
    for (let row = 1; row < rings.length; row++) {
      const from = rings[row - 1], to = rings[row];
      for (let i = 0; i < outline.length; i++) {
        const j = (i + 1) % outline.length;
        const factor = lighting[i];
        if (roof && row >= 3) {
          const tint = shade(topColor, factor);
          triangle(vertex, from[i], from[j], to[j], tint, topUv(from[i]), topUv(from[j]), topUv(to[j]), 0);
          if (sections[row][1] > 0) triangle(vertex, from[i], to[j], to[i], tint, topUv(from[i]), topUv(to[j]), topUv(to[i]), 0);
        } else {
          addVerticalFace(vertex, from[i], from[j], to[j], to[i], shade(sideColor, factor), 1, factor, stoneStrip);
        }
      }
    }
  };
  profile([[0, 0.69], [0.036, 0.81], [0.11, 0.81], [0.16, 0.67], [0.18, 0.38], [0.22, 0.32],
    [0.35, 0.25], [0.42, 0.36], [0.45, 0.60], [0.49, 0.65], [0.53, 0.60]]);
  const fireRoom = { sideUv: stoneStrip, topSurface: 2, topColor, sideColor };
  addCuboid(vertex, { ...fireRoom, width: width * 0.37, depth: depth * 0.37, bottomY: y(0.515), topY: y(0.74),
    sideColor: [0.68, 0.47, 0.27], topColor: [0.78, 0.63, 0.37], sideSurface: 2 });
  addCuboid(vertex, { ...fireRoom, width: width * 0.38, depth: depth * 0.38, bottomY: y(0.557), topY: y(0.704),
    sideColor: [0.83, 0.65, 0.38], topColor: [0.83, 0.65, 0.38], sideSurface: 2 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    addCuboid(vertex, { ...fireRoom, x: sx * width * 0.23, z: sz * depth * 0.23,
      width: width * 0.12, depth: depth * 0.12, bottomY: y(0.516), topY: y(0.761) });
  }
  profile([[0.71, 0.66], [0.755, 0.82], [0.771, 1], [0.816, 0.91], [0.851, 0.61], [0.921, 0.27], [0.938, 0.15]], true);
  profile([[0.927, 0.19], [0.957, 0.18], [0.981, 0.11], [1, 0]], true);
  return new Float32Array(out);
}

/** 构造八块略不规则的青石井圈与暗井底，保留清楚的石砌接缝和井口深度。 */
export function buildStoneWell(placement) {
  const { appearance, width, depth, height } = placement;
  if (!(width > 0 && depth > 0 && height > 0)) return new Float32Array();
  const { out, vertex } = createBuilder(placement);
  const topColor = colorToRgb(appearance.topColor), sideColor = colorToRgb(appearance.sideColor);
  const outerRadius = Math.min(width, depth) * 0.48;
  const innerRadius = outerRadius * 0.58;
  const bottomY = placement.baseY;
  const innerBottomY = placement.baseY + height * 0.12;
  const topY = placement.baseY + height;
  const segments = 8;
  const blockVariation = [0.98, 1.025, 0.99, 1.035, 0.975, 1.02, 0.985, 1.015];
  for (let index = 0; index < segments; index++) {
    const a0 = index / segments * Math.PI * 2, a1 = (index + 1) / segments * Math.PI * 2;
    const point = (radius, angle, block) => {
      const variedRadius = radius * blockVariation[block % segments];
      return [variedRadius * Math.cos(angle), variedRadius * Math.sin(angle)];
    };
    const outer0 = point(outerRadius, a0, index), outer1 = point(outerRadius, a1, index + 1);
    const inner0 = point(innerRadius, a0, index), inner1 = point(innerRadius, a1, index + 1);
    const outerLower0 = { point: outer0, y: bottomY }, outerLower1 = { point: outer1, y: bottomY };
    const outerTop0 = { point: outer0, y: topY }, outerTop1 = { point: outer1, y: topY };
    const innerLower0 = { point: inner0, y: innerBottomY }, innerLower1 = { point: inner1, y: innerBottomY };
    const innerTop0 = { point: inner0, y: topY }, innerTop1 = { point: inner1, y: topY };
    const u0 = index / segments, u1 = (index + 1) / segments;
    triangle(vertex, outerLower0, outerLower1, outerTop1, sideColor, [u0, 0], [u1, 0], [u1, 1], 1, 0.92);
    triangle(vertex, outerLower0, outerTop1, outerTop0, sideColor, [u0, 0], [u1, 1], [u0, 1], 1, 0.92);
    triangle(vertex, innerLower0, innerTop1, innerLower1, sideColor, [u0, 0], [u1, 1], [u1, 0], 1, 0.67);
    triangle(vertex, innerLower0, innerTop0, innerTop1, sideColor, [u0, 0], [u0, 1], [u1, 1], 1, 0.67);
    const uv = (p) => [p[0] / (outerRadius * 2) + 0.5, p[1] / (outerRadius * 2) + 0.5];
    triangle(vertex, innerTop0, outerTop0, outerTop1, topColor,
      uv(inner0), uv(outer0), uv(outer1), 0, 0.9);
    triangle(vertex, innerTop0, outerTop1, innerTop1, topColor,
      uv(inner0), uv(outer1), uv(inner1), 0, 0.9);
  }
  const darkPit = [0.12, 0.17, 0.15];
  const pitCenter = { point: [0, 0], y: innerBottomY };
  for (let index = 0; index < segments; index++) {
    const a0 = index / segments * Math.PI * 2, a1 = (index + 1) / segments * Math.PI * 2;
    const p0 = [innerRadius * Math.cos(a0), innerRadius * Math.sin(a0)];
    const p1 = [innerRadius * Math.cos(a1), innerRadius * Math.sin(a1)];
    triangle(vertex, pitCenter, { point: p0, y: innerBottomY }, { point: p1, y: innerBottomY }, darkPit,
      [0, 0], [1, 0], [1, 1], 2);
  }
  return new Float32Array(out);
}

/** 生成木人桩的方座、圆形桩顶、双臂和错位练习桩手。 */
export function buildWoodenTrainingDummy(placement) {
  const { appearance, width, depth, height } = placement;
  if (!(width > 0 && depth > 0 && height > 0)) return new Float32Array();
  const { out, vertex } = createBuilder(placement);
  const topColor = colorToRgb(appearance.topColor), sideColor = colorToRgb(appearance.sideColor);
  const bottom = placement.baseY;
  const radius = Math.min(width, depth);
  addCuboid(vertex, { width: width * 0.52, depth: depth * 0.52,
    bottomY: bottom, topY: bottom + height * 0.12, topColor, sideColor, topSurface: 2 });

  const postBase = bottom + height * 0.1;
  const headBase = bottom + height * 0.84;
  addCylinder(vertex, [0, postBase, 0], [0, headBase, 0], radius * 0.13, sideColor,
    { segments: 12, sideSurface: 1, capSurface: 0 });
  addCylinder(vertex, [0, headBase, 0], [0, bottom + height, 0], radius * 0.19, topColor,
    { segments: 12, sideSurface: 1, capSurface: 0 });

  const armColor = shade(sideColor, 0.96);
  const shoulderY = bottom + height * 0.58;
  const armRadius = radius * 0.065;
  const armReach = width * 0.41;
  addCylinder(vertex, [-armReach, shoulderY, 0], [armReach, shoulderY, 0], armRadius, armColor,
    { segments: 10, sideSurface: 1, capSurface: 0, closeStart: true });

  // 两支错开高度和方向，避免原先双层四向横杆形成十字架/树桩剪影。
  addCylinder(vertex, [0, bottom + height * 0.36, 0], [0, bottom + height * 0.36, depth * 0.39], radius * 0.07, armColor,
    { segments: 10, sideSurface: 1, capSurface: 0 });
  addCylinder(vertex, [width * 0.08, bottom + height * 0.48, -depth * 0.04],
    [width * 0.34, bottom + height * 0.48, -depth * 0.32], radius * 0.055, armColor,
    { segments: 10, sideSurface: 1, capSurface: 0 });
  return new Float32Array(out);
}

function addTreeWood(vertex, path, bark, segments, phase = 0) {
  const cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x];
  const unit = (v) => v.map((component) => component / Math.hypot(...v));
  const [start, end] = [path[0], path.at(-1)];
  const reference = Math.abs(end[1] - start[1]) > Math.hypot(end[0] - start[0], end[2] - start[2])
    ? [1, 0, 0] : [0, 1, 0];
  const rings = path.map(([x, y, z, radius], band) => {
    const previous = path[Math.max(0, band - 1)], next = path[Math.min(path.length - 1, band + 1)];
    const axis = unit(next.slice(0, 3).map((component, i) => component - previous[i]));
    const across = unit(cross(axis, reference)), up = cross(axis, across);
    return Array.from({ length: segments }, (_, index) => {
      const angle = index * Math.PI * 2 / segments;
      const r = radius * (1 + 0.12 * Math.cos(angle * 3 + phase));
      const offset = across.map((component, i) => r * (Math.cos(angle) * component + Math.sin(angle) * up[i]));
      return { point: [x + offset[0], z + offset[2]], y: y + offset[1] };
    });
  });
  for (let band = 0; band < rings.length - 1; band++) {
    const lower = rings[band], upper = rings[band + 1];
    for (let index = 0; index < segments; index++) {
      const next = (index + 1) % segments;
      const light = 0.83 + 0.21 * Math.cos((index + 0.5) * Math.PI * 2 / segments + 2.3);
      addVerticalFace(vertex, lower[index], lower[next], upper[next], upper[index], shade(bark, light), 1, light,
        [index / segments, band / (rings.length - 1), (index + 1) / segments, (band + 1) / (rings.length - 1)]);
    }
  }
}

// 每片枝叶沿叶轴裁窄，保留折面与枝尖弧度，减少图集边缘的透明像素。
const FOLIAGE_PROFILE = [[0, 0.12], [0.24, 0.70], [0.53, 1], [0.80, 0.78], [1, 0.17]];
const BRANCH_SPRAYS = [
  [0.10, -0.83, 0.91], [0.23, 0.99, 0.96], [0.43, -1.04, 0.97],
  [0.61, 0.67, 1], [0.76, -0.57, 0.89], [0.92, 0.15, 0.86],
  // 向内的枝叶衔接邻枝。避免所有面片都沿主枝指向冠缘，造成大块透空。
  [0.30, 1.76, 1.04], [0.48, -1.63, 0.95], [0.66, 2.50, 0.84]
];

/** 在主枝局部坐标中生成一片弯折的枝叶，UV 限定在对应的图集单元内。 */
function addFoliageSpray(vertex, placement, anchor, angle, length, spread, tilt, color, index, animated) {
  const { width, depth, height, baseY } = placement;
  const [x, y, z] = anchor;
  const sin = Math.sin(angle), cos = Math.cos(angle);
  const atlasU = (index % 2) * 0.5, atlasV = 1 - ((index >> 1) % 2) * 0.5;
  const roll = Math.sin(index * 1.75) * (animated ? 0.058 : 0.076);
  // 枝片之间按冠层高度取光，避免相邻面片各自形成一块独立的明暗。
  const light = 0.76 + 0.19 * y + 0.035 * Math.sin(angle - 0.6);
  const rows = FOLIAGE_PROFILE.map(([along, halfSpan]) => [-halfSpan, 0, halfSpan].map((side) => {
    const reach = length * along;
    const cross = spread * (side + Math.sin(index * 1.6) * 0.17 * along);
    const level = y + along * tilt + 0.040 * Math.sin(Math.PI * along)
      + roll * side * along - 0.052 * Math.abs(side) * Math.sin(Math.PI * along);
    return {
      point: [(x + reach * cos - cross * sin) * width, (z + reach * sin + cross * cos) * depth],
      y: baseY + level * height,
      uv: [atlasU + 0.025 + along * 0.45, atlasV - 0.25 - side * 0.218],
      surface: animated ? 3 + along ** 1.65 : 6,
      light: light + 0.11 * along - 0.045 * Math.abs(side)
    };
  }));
  const emit = (...corners) => {
    for (const point of corners) {
      vertex(point.point, point.y, shade(color, point.light), point.uv, point.surface, point.light);
    }
  };
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    for (let j = 0; j < 2; j++) {
      emit(a[j], b[j], b[j + 1]);
      emit(a[j], b[j + 1], a[j + 1]);
    }
  }
}

/** 从分叉处到枝尖交错布置枝叶，分别覆盖冠缘和相邻枝条间的空隙。 */
function addBranchFoliage(vertex, placement, elbow, tip, length, spread, color, index, animated) {
  const direction = Math.atan2(tip[2] - elbow[2], tip[0] - elbow[0]);
  for (const [i, [along, turn, scale]] of BRANCH_SPRAYS.entries()) {
    const anchor = elbow.map((value, axis) => value + (tip[axis] - value) * along);
    const seed = index * 13 + i;
    const angle = direction + turn * (index % 2 === 0 ? 1 : -1) + 0.13 * Math.sin(seed);
    const tilt = (animated ? 0.022 : 0.011) + 0.045 * Math.sin(seed * 1.85);
    addFoliageSpray(vertex, placement, anchor, angle, length * scale,
      spread * (0.88 + 0.15 * Math.sin(seed * 2.6)), tilt, color, seed, animated);
  }
}

function treeWoodWriter(vertex, { width, depth, height, baseY, appearance }) {
  const bark = colorToRgb(appearance.sideColor);
  const scale = Math.min(width, depth);
  return (path, segments, phase) => addTreeWood(vertex, path.map(([x, y, z, r]) =>
    [x * width, baseY + y * height, z * depth, r * scale]), bark, segments, phase);
}

/** 以固定的弯干和主枝承托交叠的松枝，风权重从每枝的挂点向枝尖增加。 */
export function buildMountainPine(placement) {
  const { appearance, width, depth, height } = placement;
  if (!(width > 0 && depth > 0 && height > 0)) return new Float32Array();
  const { out, vertex } = createBuilder(placement);
  const needles = colorToRgb(appearance.topColor);
  const wood = treeWoodWriter(vertex, placement);
  const trunk = [
    [0.035, -0.008, 0.085, 0.090], [0.002, 0.12, 0.080, 0.063], [-0.072, 0.27, 0.044, 0.053],
    [-0.095, 0.40, 0.012, 0.046], [-0.055, 0.54, -0.035, 0.034],
    [0.027, 0.66, -0.065, 0.025], [0.110, 0.75, -0.095, 0.015], [0.132, 0.83, -0.10, 0.003]
  ];
  wood(trunk, 11, 0.4);
  for (const [x, z] of [[-0.20, 0.15], [0.20, 0.25], [0.11, -0.14], [0.24, 0.02], [-0.11, -0.04]]) {
    wood([[0.035, 0.035, 0.085, 0.036], [x * 0.60, 0.014, z * 0.63, 0.022], [x, 0.001, z, 0.004]], 6, x * 8);
  }

  const limbs = [
    [2, [-0.19, 0.43, 0.11], [-0.40, 0.49, 0.15], 0.29, 0.15],
    [3, [0.10, 0.47, 0.12], [0.37, 0.55, 0.20], 0.29, 0.16],
    [3, [-0.12, 0.53, -0.10], [-0.33, 0.60, -0.25], 0.27, 0.15],
    [4, [0.08, 0.61, -0.08], [0.32, 0.68, -0.19], 0.28, 0.16],
    [4, [-0.11, 0.65, 0.04], [-0.31, 0.71, 0.12], 0.29, 0.15],
    [5, [0.03, 0.71, 0.08], [0.16, 0.76, 0.19], 0.25, 0.16],
    [5, [-0.07, 0.75, -0.06], [-0.19, 0.81, -0.15], 0.26, 0.15],
    [6, [0.12, 0.79, -0.08], [0.23, 0.83, -0.12], 0.21, 0.14],
    [3, [-0.09, 0.55, 0.048], [0.031, 0.618, 0.13], 0.216, 0.127]
  ];
  for (const [i, [fork, elbow, end, length, spread]] of limbs.entries()) {
    const diameter = i < 5 ? 0.04 - i * 0.003 : 0.013;
    wood([[...trunk[fork].slice(0, 3), diameter], [...elbow, diameter * 0.65], [...end, 0.003]], 7, i * 0.8);
    addBranchFoliage(vertex, placement, elbow, end, length, spread, needles, i, true);
  }
  return new Float32Array(out);
}

function addFallingPetals(vertex, { width, depth, height, baseY }) {
  const edge = [0.93, 0.73, 0.74], fold = [0.78, 0.51, 0.55];
  const outline = [[0.47, 0], [0.05, 0.46], [0.24, 0.95], [0.52, 0.85], [0.78, 1], [1, 0.51]];
  const origins = [
    [-0.30, 0.69, 0.02], [-0.19, 0.60, 0.27], [-0.12, 0.81, -0.20],
    [0.03, 0.68, 0.34], [0.21, 0.66, 0.16], [0.29, 0.76, -0.17], [0.38, 0.62, 0.01]
  ];
  for (const [index, [x, y, z]] of origins.entries()) {
    const point = [x * width, z * depth];
    const seed = ((index * 29 + 11) % 97) / 97;
    const fall = 9 + Math.max(0, height * y - 0.045);
    // 同一枚花瓣共用落点与种子，UV 记录旋转前的局部轮廓。
    for (const [side, tip] of outline.entries()) {
      const color = side < 3 ? edge : fold;
      for (const uv of [[0.49, 0.49], tip, outline[(side + 1) % outline.length]]) {
        vertex(point, baseY + y * height, color, uv, fall, seed);
      }
    }
  }
}

/** 生成樱花树的枝干与交叠的带叶花枝，并输出少量由场景时间驱动的花瓣。 */
export function buildCherryBlossomTree(placement) {
  const { appearance, width, depth, height } = placement;
  if (!(width > 0 && depth > 0 && height > 0)) return new Float32Array();
  const { out, vertex } = createBuilder(placement);
  const wood = treeWoodWriter(vertex, placement);
  const blossom = colorToRgb(appearance.topColor);
  const trunk = [[0.01, -0.01, 0.055, 0.068], [-0.045, 0.16, 0.035, 0.050],
    [-0.082, 0.35, 0.012, 0.046], [-0.027, 0.52, -0.035, 0.031],
    [0.036, 0.67, -0.10, 0.020], [0.083, 0.83, -0.13, 0.003]];
  wood(trunk, 10, 0.9);
  for (const [x, z] of [[-0.12, 0.13], [0.12, 0.12], [0.11, -0.055], [-0.07, -0.060]]) {
    wood([[0.01, 0.04, 0.055, 0.030], [x * 0.7, 0.014, z * 0.76, 0.015], [x, 0.001, z, 0.003]], 6, z * 11);
  }
  const limbs = [
    [2, [-0.155, 0.55, 0.07], [-0.318, 0.62, 0.14], 0.224, 0.136],
    [2, [0.12, 0.55, 0.07], [0.315, 0.65, 0.16], 0.221, 0.144],
    [3, [-0.17, 0.65, -0.07], [-0.32, 0.74, -0.19], 0.212, 0.148],
    [3, [0.14, 0.67, -0.08], [0.29, 0.76, -0.22], 0.218, 0.144],
    [3, [0.01, 0.67, 0.09], [-0.08, 0.73, 0.25], 0.176, 0.139],
    [4, [0.13, 0.76, 0.02], [0.20, 0.84, 0.14], 0.195, 0.137],
    [4, [-0.10, 0.77, -0.09], [-0.23, 0.86, -0.06], 0.188, 0.135],
    [4, [0.05, 0.78, -0.125], [0.085, 0.87, -0.225], 0.179, 0.143],
    [5, [0.075, 0.86, -0.025], [0.04, 0.90, 0.04], 0.166, 0.117],
    [3, [-0.025, 0.614, 0.072], [0.107, 0.69, 0.164], 0.16, 0.122]
  ];
  for (const [i, [fork, elbow, tip, length, spread]] of limbs.entries()) {
    const diameter = i < 5 ? 0.029 : 0.013;
    wood([[...trunk[fork].slice(0, 3), diameter], [...elbow, diameter * 0.64], [...tip, 0.003]], 7, i);
    addBranchFoliage(vertex, placement, elbow, tip, length, spread, blossom, i, false);
  }
  addFallingPetals(vertex, placement);
  return new Float32Array(out);
}

function addWillowFrond(vertex, placement, [x, y, z], angle, length, spread, index, color) {
  const { width, depth, height, baseY } = placement;
  const cross = angle + (index % 2 ? 1.01 : 1.73);
  const column = index % 4;
  const rows = [0, 0.14, 0.33, 0.54, 0.75, 0.90, 1];
  const broad = [0.27, 0.68, 1, 0.97, 0.72, 0.46, 0.15];
  const points = rows.map((t, i) => {
    const reach = (0.115 + 0.11 * length) * Math.sin(t * 1.72);
    const sx = x + Math.cos(angle) * reach, sz = z + Math.sin(angle) * reach;
    const level = baseY + height * (y - length * (0.08 * t + 0.92 * t ** 1.62));
    const bends = 7 + t * t;
    return [-1, 1].map((side) => ({
      p: [(sx + Math.cos(cross) * spread * broad[i] * side) * width,
        (sz + Math.sin(cross) * spread * broad[i] * side) * depth],
      y: level + side * (1 - t) * 0.035,
      uv: [column * 0.25 + (side < 0 ? 0.012 : 0.238), 0.482 - t * 0.466],
      bends
    }));
  });
  const light = 0.84 + 0.14 * (0.5 - Math.sin(angle));
  const rgb = shade(color, light);
  const face = (...faceVertices) => {
    for (const { p, y, uv, bends } of faceVertices) vertex(p, y, rgb, uv, bends, light);
  };
  for (let i = 1; i < points.length; i++) {
    const [a, b] = points[i - 1], [c, d] = points[i];
    face(a, c, d);
    face(a, d, b);
  }
}

/** 生成垂柳。细柳条从实际枝干挂点弧垂，叶帘从挂点到末端逐渐增加摇摆。 */
export function buildWeepingWillow(placement) {
  const { appearance, width, depth, height } = placement;
  if (!(width > 0 && depth > 0 && height > 0)) return new Float32Array();
  const { out, vertex } = createBuilder(placement);
  const wood = treeWoodWriter(vertex, placement);
  const leaves = colorToRgb(appearance.topColor);
  const trunk = [[-0.065, -0.009, 0.055, 0.083], [-0.095, 0.14, 0.055, 0.055],
    [-0.098, 0.32, 0.014, 0.041], [-0.034, 0.48, -0.051, 0.035],
    [0.055, 0.64, -0.086, 0.026], [0.096, 0.79, -0.068, 0.014], [0.10, 0.88, -0.060, 0.003]];
  wood(trunk, 10, 0.56);
  for (const [x, z] of [[-0.23, 0.11], [0.085, 0.17], [0.071, -0.075], [-0.21, -0.055]]) {
    wood([[-0.065, 0.045, 0.055, 0.035], [x * 0.76, 0.014, z * 0.78, 0.020], [x, 0.001, z, 0.003]], 6, x * 11);
  }
  const limbs = [
    [3, [-0.19, 0.64, 0.08], [-0.32, 0.79, 0.12], 2.79, 0.64],
    [3, [-0.10, 0.67, 0.23], [-0.17, 0.76, 0.33], 2.02, 0.65],
    [3, [0.19, 0.65, 0.15], [0.33, 0.78, 0.24], 0.60, 0.56],
    [4, [0.24, 0.70, -0.13], [0.37, 0.82, -0.10], -0.30, 0.65],
    [4, [0.14, 0.76, -0.21], [0.26, 0.85, -0.30], -0.83, 0.64],
    [4, [-0.10, 0.72, -0.19], [-0.21, 0.82, -0.32], -2.22, 0.59],
    [5, [0.02, 0.85, 0.03], [-0.10, 0.895, 0.095], 2.52, 0.33],
    [5, [0.15, 0.85, -0.012], [0.20, 0.875, 0.07], 0.80, 0.43]
  ];
  for (const [i, [fork, elbow, tip, angle, length]] of limbs.entries()) {
    const radius = i < 6 ? 0.029 : 0.014;
    wood([[...trunk[fork].slice(0, 3), radius], [...elbow, radius * 0.58], [...tip, 0.003]], 7, i + 0.3);
    // 细条从枝段上分散起落，较短的内条连接树冠，较长的外条形成叶帘。
    const count = i < 6 ? 8 : 6;
    for (let j = 0; j < count; j++) {
      const along = 0.22 + 0.78 * (j / (count - 1));
      const anchor = elbow.map((value, axis) => value + (tip[axis] - value) * along);
      const exitAngle = angle + (j % 2 ? -1 : 1) * (0.18 + (j % 4) * 0.27);
      const reach = length * (0.60 + along * 0.24 + ((j * 5 + i) % 7) * 0.035);
      addWillowFrond(vertex, placement, anchor, exitAngle, reach, 0.038 + (j % 3) * 0.006, i * 7 + j, leaves);
    }
  }
  return new Float32Array(out);
}

/** 不对称的山道巨石。贴地的下缘随地形延伸，上方断面保持各自的坡度和轮廓。 */
export function buildMountainBoulder(placement) {
  const { appearance, width, depth, height, baseY } = placement;
  if (!(width > 0 && depth > 0 && height > 0)) return new Float32Array();
  const { out, vertex } = createBuilder(placement);
  const topColor = colorToRgb(appearance.topColor), sideColor = colorToRgb(appearance.sideColor);
  const point = ([x, y, z]) => ({ point: [x * width, z * depth], y: baseY + height * y });
  const bottom = MOUNTAIN_BOULDER_SUPPORT_POINTS.map(([x, z], index) => {
    const foot = point([x, -0.013, z]);
    foot.y += Math.min(0, placement.terrainOffsets?.[index] ?? 0);
    return foot;
  });
  const belt = [
    [-0.46, 0.32, -0.29], [-0.29, 0.43, -0.46], [0.03, 0.36, -0.50], [0.30, 0.31, -0.40],
    [0.49, 0.24, -0.18], [0.48, 0.30, 0.16], [0.28, 0.46, 0.40], [-0.03, 0.29, 0.49],
    [-0.35, 0.45, 0.41], [-0.50, 0.35, 0.09]
  ].map(point);
  const shoulder = [
    [-0.39, 0.70, -0.22], [-0.27, 0.88, -0.37], [-0.05, 0.85, -0.40], [0.21, 0.73, -0.32],
    [0.39, 0.59, -0.14], [0.36, 0.71, 0.14], [0.18, 0.58, 0.31], [-0.04, 0.68, 0.31],
    [-0.34, 0.77, 0.26], [-0.43, 0.59, 0.06]
  ].map(point);
  const tone = placement.rockTone ?? 1;
  const sideLight = [1.00, 0.93, 0.82, 0.74, 0.87, 1.04, 0.90, 0.73, 0.97, 1.04];
  for (let i = 0; i < belt.length; i++) {
    const next = (i + 1) % belt.length;
    const u0 = i / belt.length, u1 = (i + 1) / belt.length;
    const light = sideLight[i] * tone;
    addVerticalFace(vertex, bottom[i], bottom[next], belt[next], belt[i], shade(sideColor, light * 0.85),
      1, light * 0.85, [u0, 0, u1, 0.48]);
    const uv = [[u0, 0.48], [u1, 0.48], [u1, 1], [u0, 1]];
    triangle(vertex, belt[i], belt[next], shoulder[next], shade(sideColor, light),
      uv[0], uv[1], uv[2], 1, light);
    const breakLight = light * (i === 5 || i === 8 ? 1.09 : 0.95);
    triangle(vertex, belt[i], shoulder[next], shoulder[i], shade(sideColor, breakLight),
      uv[0], uv[2], uv[3], 1, breakLight);
  }

  const ridgeA = point([-0.21, 1, -0.18]);
  const ridgeB = point([0.105, 0.89, 0.055]);
  const ridgeC = point([-0.11, 0.86, 0.19]);
  const facets = [
    [ridgeA, 0, 1, 1.08], [ridgeA, 1, 2, 1.13], [ridgeA, 2, 3, 1.12],
    [ridgeA, 3, ridgeB, 1.12], [ridgeB, 3, 4, 0.98], [ridgeB, 4, 5, 0.93],
    [ridgeB, 5, 6, 0.98], [ridgeB, 6, 7, 0.87], [ridgeB, 7, ridgeC, 0.89],
    [ridgeA, ridgeB, ridgeC, 1.23], [ridgeC, 7, 8, 1.08], [ridgeC, 8, 9, 1.02],
    [ridgeC, 9, 0, 1.00], [ridgeC, 0, ridgeA, 1.13]
  ];
  const uv = ({ point: [x, z] }) => [0.5 + x / width, 0.5 - z / depth];
  for (const [a, b, c, light] of facets) {
    const vertices = [a, b, c].map((entry) => shoulder[entry] ?? entry);
    triangle(vertex, ...vertices, shade(topColor, light * tone), ...vertices.map(uv), 5, light * tone);
  }
  return new Float32Array(out);
}

const ROCK_CLUSTER_LAYOUT = [
  [-0.19, -0.13, 0.54, 0.67, 1.00, -22, 1.00],
  [0.24, 0.07, 0.48, 0.63, 0.72, 23, 0.93],
  [-0.015, 0.285, 0.40, 0.30, 0.39, -29, 1.04],
  [-0.379, 0.23, 0.23, 0.34, 0.34, 49, 0.88],
  [0.39, -0.22, 0.22, 0.29, 0.28, -37, 0.98]
];

/** 拆出岩簇各块岩石的世界位置。调用方须先按模型宽深比适配图块尺寸。 */
export function rockClusterParts(placement) {
  const { x, z, width, depth, height, baseY, rotation = 0 } = placement;
  const angle = rotation * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return ROCK_CLUSTER_LAYOUT.map(([px, pz, w, d, h, yaw, rockTone], index) => {
    const dx = px * width, dz = pz * depth;
    const [groundOffset = 0, ...terrainOffsets] = placement.terrainOffsets?.[index] ?? [];
    return {
      ...placement, x: x + dx * cos - dz * sin, z: z + dx * sin + dz * cos,
      width: width * w, depth: depth * d, height: height * h, baseY: baseY + groundOffset,
      rotation: rotation + yaw, terrainOffsets, rockTone
    };
  });
}

/** 组合五块岩体，按整组图块统一旋转，同时保留每块石头自己的接地高度。 */
export function buildWeatheredRockCluster(placement) {
  const meshes = rockClusterParts(placement).map((rock) => buildMountainBoulder(rock));
  const vertices = new Float32Array(meshes.reduce((length, mesh) => length + mesh.length, 0));
  let offset = 0;
  for (const mesh of meshes) {
    vertices.set(mesh, offset);
    offset += mesh.length;
  }
  return vertices;
}

/** 按固有宽深比例计算模型尺寸；footprintScale 可独立放大模型并超出 Tile 选区。 */
export function fitPlacementToModel(placement) {
  const { width, depth, appearance } = placement;
  if (!appearance || !(width > 0 && depth > 0)) return placement;
  const fallbackAspect = { "stone-coffin": 2.4, "mountain-boulder": 1.78, "weathered-rock-cluster": 1.72 }[appearance.shape] ?? 1;
  const aspect = Number(appearance?.modelAspectRatio) || fallbackAspect;
  const scaleDefaults = {
    "stone-coffin": 1.8,
    "sealed-jar": 0.72,
    "wooden-square-table": 0.92,
    "wooden-stool": 0.92,
    "bamboo-planter": 0.9,
    "grass-planter": 0.9,
    "flower-planter": 0.9,
    "stone-lantern": 0.74,
    "stone-well": 0.92,
    "wooden-training-dummy": 0.9,
    "mountain-pine": 1.10,
    "mountain-boulder": 0.88,
    "cherry-blossom-tree": 1.02,
    "weeping-willow": 1.06,
    "weathered-rock-cluster": 1.04
  };
  const scale = Number(appearance?.footprintScale) || scaleDefaults[appearance?.shape] || 1;
  if (!(Number.isFinite(aspect) && aspect > 0 && Number.isFinite(scale) && scale > 0)) return placement;
  const modelWidth = Math.min(width, depth * aspect) * scale;
  const modelDepth = modelWidth / aspect;
  return { ...placement, width: modelWidth, depth: modelDepth };
}

/** 生成按环形截面旋转的封泥陶坛；侧面 UV 沿环绕方向连续。 */
export function buildSealedJar(placement) {
  const { appearance } = placement;
  const { width, depth, height } = placement;
  if (!(width > 0 && depth > 0 && height > 0)) return new Float32Array();

  const radius = Math.min(width, depth) * 0.5;
  const profile = [
    [0.54, 0], [0.56, 0.075], [0.71, 0.14], [0.91, 0.28],
    [1, 0.45], [0.98, 0.57], [0.88, 0.68], [0.69, 0.75], [0.53, 0.8],
    [0.49, 0.89], [0.59, 0.915], [0.64, 0.945], [0.63, 1]
  ];
  const segments = 24;
  const sideBase = colorToRgb(appearance.sideColor);
  const topBase = colorToRgb(appearance.topColor);
  const out = [];
  const vertex = geometryWriter(placement, out);
  const rings = profile.map(([radiusScale, yScale]) => ({
    radius: radius * radiusScale,
    y: placement.baseY + height * yScale,
    v: yScale
  }));

  for (let band = 0; band < rings.length - 1; band++) {
    const lower = rings[band], upper = rings[band + 1];
    for (let segment = 0; segment < segments; segment++) {
      const a0 = segment / segments * Math.PI * 2;
      const a1 = (segment + 1) / segments * Math.PI * 2;
      const point = (ring, angle) => [ring.radius * Math.cos(angle), ring.radius * Math.sin(angle)];
      const p00 = { point: point(lower, a0), y: lower.y };
      const p10 = { point: point(lower, a1), y: lower.y };
      const p11 = { point: point(upper, a1), y: upper.y };
      const p01 = { point: point(upper, a0), y: upper.y };
      const uv00 = [segment / segments, lower.v];
      const uv10 = [(segment + 1) / segments, lower.v];
      const uv11 = [(segment + 1) / segments, upper.v];
      const uv01 = [segment / segments, upper.v];
      const middle = (a0 + a1) / 2;
      const shadeFactor = 0.87 + 0.14 * Math.cos(middle - 2.5);
      const sideColor = shade(sideBase, shadeFactor);
      triangle(vertex, p00, p10, p11, sideColor, uv00, uv10, uv11, 1, shadeFactor);
      triangle(vertex, p00, p11, p01, sideColor, uv00, uv11, uv01, 1, shadeFactor);
    }
  }

  const top = rings.at(-1);
  const center = { point: [0, 0], y: top.y };
  const topUv = (point) => [0.5 + point[0] / (top.radius * 2), 0.5 + point[1] / (top.radius * 2)];
  for (let segment = 0; segment < segments; segment++) {
    const a0 = segment / segments * Math.PI * 2;
    const a1 = (segment + 1) / segments * Math.PI * 2;
    const p0 = { point: [top.radius * Math.cos(a0), top.radius * Math.sin(a0)], y: top.y };
    const p1 = { point: [top.radius * Math.cos(a1), top.radius * Math.sin(a1)], y: top.y };
    triangle(vertex, center, p0, p1, topBase, topUv(center.point), topUv(p0.point), topUv(p1.point), 0);
  }

  return new Float32Array(out);
}

/** 生成带削肩棺身和厚盖沿的八边形石棺。 */
export function buildStoneCoffin(placement) {
  const { appearance } = placement;
  const { width, depth, height } = placement;
  if (!(width > 0 && depth > 0 && height > 0)) return new Float32Array();

  const halfWidth = width / 2, halfDepth = depth / 2;
  const footprint = [
    [-0.36, -0.5], [0.36, -0.5], [0.5, -0.2], [0.5, 0.22],
    [0.31, 0.5], [-0.31, 0.5], [-0.5, 0.22], [-0.5, -0.2]
  ];
  const bevel = Math.min(0.09, height * 0.12, Math.max(0.005, appearance.bevel));
  const rings = [
    { y: 0, scale: 0.88, v: 0 },
    { y: bevel, scale: 0.97, v: 0.1 },
    { y: height * 0.57, scale: 0.99, v: 0.57 },
    { y: height * 0.65, scale: 1.06, v: 0.65 },
    { y: height * 0.84, scale: 1.06, v: 0.84 },
    { y: height, scale: 0.97, v: 1 }
  ].map((ring) => ({
    ...ring,
    y: placement.baseY + ring.y,
    points: footprint.map(([x, z]) => [x * halfWidth * ring.scale, z * halfDepth * ring.scale])
  }));

  const sideBase = colorToRgb(appearance.sideColor);
  const topBase = colorToRgb(appearance.topColor);
  const out = [];
  const vertex = geometryWriter(placement, out);

  for (let band = 0; band < rings.length - 1; band++) {
    const lower = rings[band], upper = rings[band + 1];
    for (let i = 0; i < footprint.length; i++) {
      const next = (i + 1) % footprint.length;
      const midpointX = (lower.points[i][0] + lower.points[next][0]) / 2;
      const midpointZ = (lower.points[i][1] + lower.points[next][1]) / 2;
      const shadeFactor = 0.82 + 0.16 * Math.max(0, -midpointX / halfWidth * 0.45 - midpointZ / halfDepth * 0.55);
      const sideColor = shade(sideBase, shadeFactor);
      const p00 = { point: lower.points[i], y: lower.y };
      const p10 = { point: lower.points[next], y: lower.y };
      const p11 = { point: upper.points[next], y: upper.y };
      const p01 = { point: upper.points[i], y: upper.y };
      const u0 = i / footprint.length, u1 = (i + 1) / footprint.length;
      triangle(vertex, p00, p10, p11, sideColor, [u0, lower.v], [u1, lower.v], [u1, upper.v], 1, shadeFactor);
      triangle(vertex, p00, p11, p01, sideColor, [u0, lower.v], [u1, upper.v], [u0, upper.v], 1, shadeFactor);
    }
  }

  const top = rings.at(-1);
  const center = { point: [0, 0], y: top.y };
  const fittedArt = appearance.topTexture === CARVED_COFFIN_TOP_TEXTURE;
  const uvScale = fittedArt ? 0.5 * 0.97 : 1.07;
  const topUv = (point) => [point[0] / (width * uvScale) + 0.5, point[1] / (depth * uvScale) + 0.5];
  for (let i = 0; i < top.points.length; i++) {
    const next = (i + 1) % top.points.length;
    const p0 = { point: top.points[i], y: top.y };
    const p1 = { point: top.points[next], y: top.y };
    triangle(vertex, center, p0, p1, topBase, topUv(center.point), topUv(p0.point), topUv(p1.point), 0);
  }

  return new Float32Array(out);
}

const HOUSE_PROFILES = {
  "plaster-house": { wall: [0.86, 0.75], eave: 0.65, roofDepth: 0.91, ridge: 1,
    trim: "#514740", roofUv: [0.012, 0.068, 0.988, 0.93], ridgeV: 0.535 },
  "timber-house": { wall: [0.84, 0.75], eave: 0.60, roofDepth: 0.96, ridge: 0.61,
    trim: "#533827", roofUv: [0.012, 0.052, 0.988, 0.95], ridgeV: 0.533 },
  "thatched-house": { wall: [0.85, 0.72], eave: 0.65, roofDepth: 0.89, ridge: 1,
    trim: "#725137", roofUv: [0.014, 0.105, 0.986, 0.89], ridgeV: 0.553 },
  "vermillion-manor": { wall: [0.84, 0.76], eave: 0.62, roofDepth: 0.94, ridge: 0.63,
    trim: "#473536", roofUv: [0.024, 0.028, 0.976, 0.972], ridgeV: 0.519 },
  "jade-pavilion": { wall: [0.825, 0.805], eave: 0.72, roofDepth: 0.97, ridge: 0.44,
    trim: "#3f5046", roofUv: [0.024, 0.028, 0.976, 0.972], ridgeV: 0.511, floorBand: 0.447 }
};

/** 返回房屋屋檐矩形相对拟合模型宽深的比例，供拾取回退沿用实际屋顶边界。 */
export function getHouseRoofExtents(shape) {
  const profile = HOUSE_PROFILES[shape];
  return profile ? [0.49, profile.roofDepth / 2] : null;
}
// 从 -Z 开始，沿背、右、正、左依次取图集的四个象限，留出纹理采样余量。
const HOUSE_WALL_UVS = [
  [0.504, 0.506, 0.996, 0.995], [0.504, 0.005, 0.996, 0.495],
  [0.004, 0.506, 0.496, 0.995], [0.004, 0.005, 0.496, 0.495]
];
const HOUSE_WALL_SHADES = [0.82, 0.89, 1, 0.94];

function houseRing(x, z, y) {
  return [[-x, -z], [x, -z], [x, z], [-x, z]].map((point) => ({ point, y }));
}

/** 生成固定于图块的四面墙和带折坡的屋顶；瓦线沿屋顶水平投影取样。 */
function buildHouse(placement) {
  const { appearance, width, depth, height, baseY } = placement;
  if (!(width > 0 && depth > 0 && height > 0)) return new Float32Array();
  const { out, vertex } = createBuilder(placement);
  const profile = HOUSE_PROFILES[appearance.shape];
  const roofColor = colorToRgb(appearance.topColor), wallColor = colorToRgb(appearance.sideColor);
  const trimColor = colorToRgb(profile.trim);
  const wallX = width * profile.wall[0] / 2, wallZ = depth * profile.wall[1] / 2;
  const roofX = width * 0.49, roofZ = depth * profile.roofDepth / 2;
  const ridgeY = baseY + height, eaveY = baseY + height * profile.eave;
  const shoulderY = eaveY + (ridgeY - eaveY) * 0.39;
  const thickness = height * 0.041, wallY = eaveY - thickness;
  const wallBase = houseRing(wallX, wallZ, baseY), wallTop = houseRing(wallX, wallZ, wallY);
  const usesAtlas = Object.values(HOUSE_WALL_TEXTURES).includes(appearance.sideTexture);
  const faceUv = usesAtlas ? HOUSE_WALL_UVS : [FULL_UV, FULL_UV, FULL_UV, FULL_UV];
  for (const [face, light] of HOUSE_WALL_SHADES.entries()) {
    const next = (face + 1) % 4;
    addVerticalFace(vertex, wallBase[next], wallBase[face], wallTop[face], wallTop[next],
      shade(wallColor, light), 1, light, faceUv[face]);
  }
  if (profile.floorBand) {
    // 腰檐和两层墙面图集的分界对齐，给楼阁的层间木梁留出真实出挑。
    const bandY = baseY + (wallY - baseY) * profile.floorBand;
    addCuboid(vertex, {
      width: wallX * 2 + width * 0.085, depth: wallZ * 2 + depth * 0.085,
      bottomY: bandY - height * 0.017, topY: bandY + height * 0.012,
      topColor: shade(trimColor, 1.1), sideColor: shade(trimColor, 0.8), topSurface: 2, sideSurface: 2
    });
  }

  const hipped = profile.ridge < 1;
  const eave = houseRing(roofX, roofZ, eaveY);
  const shoulder = houseRing(roofX * (0.48 + 0.52 * profile.ridge), roofZ * 0.48, shoulderY);
  const ridge = houseRing(roofX * profile.ridge, 0, ridgeY);
  const builtInRoof = appearance.topTexture === `modules/${MODULE_ID}/resource/presets/${appearance.shape}-top-view.png`;
  const [u0, v0, u1, v1] = builtInRoof ? profile.roofUv : FULL_UV;
  const centerV = builtInRoof ? profile.ridgeV : 0.5;
  const roofUv = ({ point: [x, z] }) => [
    u0 + (x / roofX + 1) * 0.5 * (u1 - u0),
    centerV - z / roofZ * (z > 0 ? centerV - v0 : v1 - centerV)
  ];
  const roofTriangle = (a, b, c, light) => {
    // 沿用带方向明暗的顶面贴图通道，屋坡不随镜头更换。
    triangle(vertex, a, b, c, shade(roofColor, light), roofUv(a), roofUv(b), roofUv(c), 5, light);
  };
  const trimEdge = (a, b, light) => {
    const lower = (p) => ({ point: p.point, y: p.y - thickness });
    addVerticalFace(vertex, lower(a), lower(b), b, a, shade(trimColor, light), 2, 1, FULL_UV);
  };
  for (const [face, light] of [0.86, 0.91, 1, 0.94].entries()) {
    const next = (face + 1) % 4;
    trimEdge(eave[face], eave[next], light);
    if (!hipped && face % 2 === 1) continue;
    roofTriangle(eave[face], eave[next], shoulder[next], light);
    roofTriangle(eave[face], shoulder[next], shoulder[face], light);
    roofTriangle(shoulder[face], shoulder[next], ridge[next], light * 0.98);
    if (face % 2 === 0) roofTriangle(shoulder[face], ridge[next], ridge[face], light * 0.98);
  }
  const uv = [0, 0];
  const soffit = houseRing(roofX, roofZ, wallY);
  triangle(vertex, soffit[0], soffit[1], soffit[2], shade(trimColor, 0.69), uv, uv, uv, 2);
  triangle(vertex, soffit[0], soffit[2], soffit[3], shade(trimColor, 0.69), uv, uv, uv, 2);

  if (!hipped) {
    // 山墙沿两道屋坡收口，檐板外伸，侧视仍可看到墙与屋顶之间的层次。
    const shoulderZ = roofZ * 0.48;
    const endY = eaveY + (shoulderY - eaveY) * (roofZ - wallZ) / (roofZ - shoulderZ) - thickness;
    const gableOutline = [[-wallZ, wallY], [-wallZ, endY], [-shoulderZ, shoulderY - thickness],
      [0, ridgeY - thickness], [shoulderZ, shoulderY - thickness], [wallZ, endY], [wallZ, wallY]];
    for (const [side, corners] of [[1, [1, 2]], [-1, [0, 3]]]) {
      const [a, b] = corners;
      trimEdge(eave[a], shoulder[a], 0.89);
      trimEdge(shoulder[a], ridge[a], 0.89);
      trimEdge(ridge[b], shoulder[b], 0.89);
      trimEdge(shoulder[b], eave[b], 0.89);
      const center = { point: [side * wallX, 0], y: wallY };
      const points = gableOutline.map(([z, y]) => ({ point: [side * wallX, z], y }));
      const gableUv = ({ point: [, z], y }) => [
        0.57 + (z / wallZ + 1) * 0.025,
        0.28 + (y - wallY) / (ridgeY - wallY) * 0.14
      ];
      for (let i = 0; i < points.length - 1; i++) {
        triangle(vertex, center, points[i], points[i + 1], shade(wallColor, 0.75),
          gableUv(center), gableUv(points[i]), gableUv(points[i + 1]), usesAtlas ? 1 : 2, 0.74);
      }
    }
  }
  return new Float32Array(out);
}

/** 根据预设形状生成 Rutz 绘制所需的统一顶点格式。 */
export function buildPropGeometry(placement) {
  const fitted = fitPlacementToModel(placement);
  if (isHouseShape(fitted.appearance.shape)) return buildHouse(fitted);
  switch (fitted.appearance.shape) {
    case "sealed-jar": return buildSealedJar(fitted);
    case "stone-coffin": return buildStoneCoffin(fitted);
    case "wooden-square-table": return buildWoodenSquareTable(fitted);
    case "wooden-stool": return buildWoodenStool(fitted);
    case "bamboo-planter": return buildBambooPlanter(fitted);
    case "grass-planter":
    case "flower-planter": return buildLeafPlanter(fitted);
    case "stone-lantern": return buildStoneLantern(fitted);
    case "stone-well": return buildStoneWell(fitted);
    case "wooden-training-dummy": return buildWoodenTrainingDummy(fitted);
    case "mountain-pine": return buildMountainPine(fitted);
    case "mountain-boulder": return buildMountainBoulder(fitted);
    case "cherry-blossom-tree": return buildCherryBlossomTree(fitted);
    case "weeping-willow": return buildWeepingWillow(fitted);
    case "weathered-rock-cluster": return buildWeatheredRockCluster(fitted);
    default: return buildBeveledBox(fitted);
  }
}
