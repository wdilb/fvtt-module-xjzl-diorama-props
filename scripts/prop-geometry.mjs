import { buildBeveledBox } from "./box-geometry.mjs";
import { CARVED_COFFIN_TOP_TEXTURE, colorToRgb, TAVERN_WOOD_SIDE_TEXTURE } from "./props-data.mjs";

const TABLE_LEG_OFFSET = 0.39;
const TABLE_LEG_SIZE = 0.085;
// 桌沿、支脚与桌裙各取图集的一块。UV 原点在左下，边界向内留出采样余量。
const TABLE_EDGE_UV = [0.006, 0.76, 0.494, 0.97];
const TABLE_LEG_UV = [0.01, 0.025, 0.104, 0.71];
const TABLE_APRON_UV = [0.14, 0.43, 0.49, 0.71];
const TABLE_FACE_SHADES = [0.9, 0.78, 0.86, 1];
const FULL_UV = [0, 0, 1, 1];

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
  const frameTop = baseY + height * 0.83;
  const edgeOptions = { topColor, sideColor, sideShades: TABLE_FACE_SHADES };
  addCuboid(vertex, { ...edgeOptions, width: width * 0.98, depth: depth * 0.98,
    bottomY: baseY + height * 0.82, topY: baseY + height, rotateTopUv: !useAtlas, sideUv: useAtlas ? TABLE_EDGE_UV : FULL_UV });

  for (const xSign of [-1, 1]) for (const zSign of [-1, 1]) {
    addCuboid(vertex, { ...edgeOptions, x: xSign * width * TABLE_LEG_OFFSET, z: zSign * depth * TABLE_LEG_OFFSET,
      width: width * TABLE_LEG_SIZE, depth: depth * TABLE_LEG_SIZE, bottomY: baseY, topY: frameTop,
      topSurface: 2, sideUv: useAtlas ? TABLE_LEG_UV : FULL_UV });
  }
  const apron = { ...edgeOptions, bottomY: baseY + height * 0.64, topY: frameTop, topSurface: 2,
    sideUv: useAtlas ? TABLE_APRON_UV : FULL_UV };
  for (const sign of [-1, 1]) {
    addCuboid(vertex, { ...apron, z: sign * depth * TABLE_LEG_OFFSET, width: width * 0.71, depth: depth * 0.052 });
    addCuboid(vertex, { ...apron, x: sign * width * TABLE_LEG_OFFSET, width: width * 0.052, depth: depth * 0.71 });
  }
  return new Float32Array(out);
}

const CONTACT_BOUNDS = {
  "sealed-jar": [0.32, 0.32],
  "bamboo-planter": [0.40, 0.40],
  "wooden-stool": [0.46, 0.46],
  "wooden-training-dummy": [0.33, 0.33]
};

/** 为落地道具生成接触阴影。桌凳按各自的支脚位置绘制，浮空道具交由场景投影。 */
export function buildPropContactShadow(placement, groundY) {
  if (!Number.isFinite(groundY) || Math.abs(placement.baseY - groundY) > 0.02) return null;
  const fitted = fitPlacementToModel(placement);
  const { width, depth, appearance: { shape } } = fitted;
  const { out, vertex } = createBuilder(fitted);
  const y = groundY + 0.003;
  const color = colorToRgb("#393129");
  const uv = [0, 0];
  const addShadow = (x, z, rx, rz, opacity, segments) => {
    const perimeter = (i) => {
      const angle = i / segments * Math.PI * 2;
      return [x + Math.cos(angle) * rx, z + Math.sin(angle) * rz];
    };
    for (let i = 0; i < segments; i++) {
      vertex([x, z], y, color, uv, 2, 1, opacity);
      vertex(perimeter(i), y, color, uv, 2, 1, 0);
      vertex(perimeter(i + 1), y, color, uv, 2, 1, 0);
    }
  };
  const isStool = shape === "wooden-stool";
  const hasFeet = isStool || shape === "wooden-square-table";
  const [rx, rz] = CONTACT_BOUNDS[shape] ?? [0.57, 0.55];
  addShadow(width * 0.026, depth * 0.028, width * rx, depth * rz, hasFeet ? 0.24 : 0.42, 24);
  if (hasFeet) {
    const footX = isStool ? 0.37 : TABLE_LEG_OFFSET;
    const footZ = isStool ? 0.37 : TABLE_LEG_OFFSET;
    for (const xSign of [-1, 1]) for (const zSign of [-1, 1]) {
      addShadow(width * xSign * footX, depth * zSign * footZ, width * 0.092, depth * 0.09, 0.48, 12);
    }
  }
  return new Float32Array(out);
}

/** 生成一格木凳的方形坐面、四条外撇凳腿与围合横撑。 */
export function buildWoodenStool(placement) {
  const { appearance, width, depth, height, baseY } = placement;
  if (!(width > 0 && depth > 0 && height > 0)) return new Float32Array();
  const { out, vertex } = createBuilder(placement);
  const topColor = colorToRgb(appearance.topColor), sideColor = colorToRgb(appearance.sideColor);
  const useAtlas = appearance.sideTexture === TAVERN_WOOD_SIDE_TEXTURE;
  const materials = { topColor, sideColor, sideShades: TABLE_FACE_SHADES };

  for (const xSign of [-1, 1]) for (const zSign of [-1, 1]) {
    addCuboid(vertex, {
      x: xSign * width * 0.33,
      z: zSign * depth * 0.33,
      bottomX: xSign * width * 0.37,
      bottomZ: zSign * depth * 0.37,
      width: width * 0.12,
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
      width: width * 0.075,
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

/** 生成青瓷盆、带节竹秆与错落的开花枝。花和竹叶共用顶点颜色层。 */
export function buildBambooPlanter(placement) {
  const { appearance, width, depth, height } = placement;
  if (!(width > 0 && depth > 0 && height > 0)) return new Float32Array();
  const { out, vertex } = createBuilder(placement);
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

  const soilTop = soilY + height * 0.015;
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

/** 按固有宽深比例计算模型尺寸；footprintScale 可独立放大模型并超出 Tile 选区。 */
export function fitPlacementToModel(placement) {
  const { width, depth, appearance } = placement;
  if (!appearance || !(width > 0 && depth > 0)) return placement;
  const fallbackAspect = appearance?.shape === "stone-coffin" ? 2.4 : 1;
  const aspect = Number(appearance?.modelAspectRatio) || fallbackAspect;
  const scaleDefaults = {
    "stone-coffin": 1.8,
    "sealed-jar": 0.72,
    "wooden-square-table": 0.92,
    "wooden-stool": 0.92,
    "bamboo-planter": 0.9,
    "stone-well": 0.92,
    "wooden-training-dummy": 0.9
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

/** 根据预设形状生成 Rutz 绘制所需的统一顶点格式。 */
export function buildPropGeometry(placement) {
  const fitted = fitPlacementToModel(placement);
  switch (fitted.appearance.shape) {
    case "sealed-jar": return buildSealedJar(fitted);
    case "stone-coffin": return buildStoneCoffin(fitted);
    case "wooden-square-table": return buildWoodenSquareTable(fitted);
    case "wooden-stool": return buildWoodenStool(fitted);
    case "bamboo-planter": return buildBambooPlanter(fitted);
    case "stone-well": return buildStoneWell(fitted);
    case "wooden-training-dummy": return buildWoodenTrainingDummy(fitted);
    default: return buildBeveledBox(fitted);
  }
}
