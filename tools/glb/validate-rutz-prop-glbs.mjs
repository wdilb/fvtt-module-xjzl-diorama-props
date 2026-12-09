import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseWithRutzGlb, DEFAULT_RUTZ_CORE } from "./rutz-glb-validation.mjs";

const ROOT = new URL("../../", import.meta.url);
const RUTZ_CORE = process.argv[2] ?? DEFAULT_RUTZ_CORE;
const ASSETS = [
  { id: "stone-lantern", dimensions: [0.74, 1.05, 0.74], parts: 3 },
  { id: "sealed-wine-jar", dimensions: [0.72, 0.81, 0.72], parts: 2 }
];

function verifyWinding(part, minimumDot = 0.82) {
  for (let offset = 0; offset < part.idx.length; offset += 3) {
    const ids = [part.idx[offset], part.idx[offset + 1], part.idx[offset + 2]];
    const position = (i) => [part.pos[i * 3], part.pos[i * 3 + 1], part.pos[i * 3 + 2]];
    const normal = (i) => [part.nrm[i * 3], part.nrm[i * 3 + 1], part.nrm[i * 3 + 2]];
    const [a, b, c] = ids.map(position);
    const ab = b.map((value, axis) => value - a[axis]);
    const ac = c.map((value, axis) => value - a[axis]);
    const cross = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
    const crossLength = Math.hypot(...cross) || 1;
    const average = ids.reduce((sum, id) => sum.map((value, axis) => value + normal(id)[axis]), [0, 0, 0]);
    const normalLength = Math.hypot(...average) || 1;
    const dot = cross.reduce((sum, value, axis) => sum + value / crossLength * average[axis] / normalLength, 0);
    assert.ok(dot > minimumDot, `材质「${part.name}」三角形 ${offset / 3} 绕序与法线不一致（${dot}）。`);
  }
}

function verifyDimensions(box, expected, name) {
  const dimensions = box.max.map((value, axis) => value - box.min[axis]);
  dimensions.forEach((value, axis) => assert.ok(Math.abs(value - expected[axis]) <= 0.00002,
    `${name} 第 ${axis} 轴尺寸应为 ${expected[axis]} 格，实际 ${value}。`));
  assert.ok(Math.abs(box.min[1]) <= 0.00002, `${name} 模型底面应落在 Y=0。`);
  assert.ok(Math.abs((box.min[0] + box.max[0]) / 2) <= 0.00002, `${name} 模型 X 轴中心不在原点。`);
  assert.ok(Math.abs((box.min[2] + box.max[2]) / 2) <= 0.00002, `${name} 模型 Z 轴中心不在原点。`);
  return dimensions;
}

function verifyJarSurface(part) {
  assert.ok(part.image?.startsWith("blob:"), "坛身图集必须内嵌在 GLB 中。");
  const us = part.uv.filter((_, index) => index % 2 === 0);
  assert.ok(Math.min(...us) <= 1e-6 && Math.max(...us) >= 1 - 1e-6, "坛身 UV 必须从 U=0 连续环绕到 U=1。");
  const seam = new Map();
  let uniqueNormals = new Set();
  for (let vertex = 0; vertex < part.pos.length / 3; vertex++) {
    const at = vertex * 3, uvAt = vertex * 2, u = part.uv[uvAt];
    if (u < 1e-6 || u > 1 - 1e-6) {
      const key = [part.pos[at], part.pos[at + 1], part.pos[at + 2]].map((value) => Math.round(value * 1e5)).join(",");
      const normal = [part.nrm[at], part.nrm[at + 1], part.nrm[at + 2]];
      if (!seam.has(key)) seam.set(key, []);
      seam.get(key).push(normal);
    }
    const normal = [part.nrm[at], part.nrm[at + 1], part.nrm[at + 2]];
    const radialDot = part.pos[at] * normal[0] + part.pos[at + 2] * normal[2];
    assert.ok(radialDot > 0, "坛身法线必须朝外，避免圆腹受光反转。");
    uniqueNormals.add(normal.map((value) => Math.round(value * 1e4)).join(","));
  }
  assert.ok(uniqueNormals.size > 24, "坛身应使用连续曲面法线，不应退化为少量平面法线。");
  assert.ok([...seam.values()].some((normals) => normals.length > 1), "坛身应保留 U 接缝两侧的重合边界顶点。");
  for (const normals of seam.values()) {
    if (normals.length < 2) continue;
    const first = normals[0];
    for (const normal of normals.slice(1)) {
      const dot = first.reduce((sum, value, axis) => sum + value * normal[axis], 0);
      assert.ok(dot > 0.999, `U 接缝两侧法线应连续，实际点积 ${dot}。`);
    }
  }
}

for (const spec of ASSETS) {
  const bytes = await readFile(new URL(`resource/presets/${spec.id}.glb`, ROOT));
  const { parts, box } = await parseWithRutzGlb(bytes, RUTZ_CORE);
  assert.equal(parts.length, spec.parts, `${spec.id} 材质组数量不符。`);
  const dimensions = verifyDimensions(box, spec.dimensions, spec.id);
  assert.ok(parts.every((part) => part.idx.length > 0), `${spec.id} 包含空材质组。`);
  assert.ok(parts.filter((part) => part.image?.startsWith("blob:")).length >= (spec.id === "stone-lantern" ? 2 : 2),
    `${spec.id} 的原始图集没有完整内嵌。`);
  for (const part of parts) verifyWinding(part, spec.id === "sealed-wine-jar" ? 0.82 : 0.999);

  if (spec.id === "stone-lantern") {
    const warmWindows = parts.find((part) => part.name === "青石灯笼暖色窗面");
    assert.ok(warmWindows && warmWindows.col, "灯笼暖色窗面必须保留顶点颜色。");
    assert.ok(warmWindows.col.some((value, index) => index % 3 === 0 && value > warmWindows.col[index + 1]
      && warmWindows.col[index + 1] > warmWindows.col[index + 2]), "灯笼窗面必须保留暖色而非灰石色。 ");
  } else {
    verifyJarSurface(parts.find((part) => part.name === "封泥酒坛坛身"));
  }

  console.log(JSON.stringify({
    asset: spec.id,
    parser: "Rutz 3.0.0 parseGlb()",
    triangles: parts.reduce((sum, part) => sum + part.idx.length / 3, 0),
    parts: parts.map(({ name, idx, image }) => ({ name, triangles: idx.length / 3, embeddedImage: image?.startsWith("blob:") ?? false })),
    box,
    dimensions
  }, null, 2));
}
