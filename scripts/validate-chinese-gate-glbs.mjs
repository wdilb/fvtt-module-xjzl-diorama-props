import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { BUILTIN_GROUPS, BUILTIN_PRESETS } from "./prop-browser.mjs";
import { DEFAULT_RUTZ_CORE, parseWithRutzGlb } from "./rutz-glb-validation.mjs";

const ROOT = new URL("../", import.meta.url);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => a.map((v, axis) => v - b[axis]);
const dot = (a, b) => a.reduce((sum, v, axis) => sum + v * b[axis], 0);

function verifySurface(part) {
  assert.ok(part.image?.startsWith("blob:"), `${part.name} 必须使用 GLB 内嵌图集。`);
  for (const values of [part.pos, part.nrm, part.uv]) assert.ok(values.every(Number.isFinite), `${part.name} 含非有限顶点属性。`);
  assert.ok(part.uv.every((value) => value >= 0 && value <= 1), `${part.name} 的 UV 超出图集。`);
  for (let i = 0; i < part.nrm.length; i += 3) {
    assert.ok(Math.abs(Math.hypot(...part.nrm.slice(i, i + 3)) - 1) < 1e-5, `${part.name} 的法线未单位化。`);
  }
  for (let i = 0; i < part.idx.length; i += 3) {
    const ids = part.idx.slice(i, i + 3);
    assert.ok(ids.every((id) => id < part.pos.length / 3), `${part.name} 的顶点索引越界。`);
    const [a, b, c] = Array.from(ids, (id) => Array.from(part.pos.slice(id * 3, id * 3 + 3)));
    const n = cross(sub(b, a), sub(c, a)), length = Math.hypot(...n);
    assert.ok(length > 1e-10, `${part.name} 含退化三角形 ${i / 3}。`);
    const average = [0, 1, 2].map((axis) => ids.reduce((sum, id) => sum + part.nrm[id * 3 + axis], 0));
    assert.ok(dot(n, average) / length / Math.hypot(...average) > 0.65, `${part.name} 三角形 ${i / 3} 的法线与绕序不一致。`);
  }
}

/** 沿 -Z 至 +Z 穿过模型，检查通透开间与主体以外区域没有被不可见平面封死。 */
function intersectsAt(parts, x, y) {
  const origin = [x, y, -3], direction = [0, 0, 1];
  for (const part of parts) for (let i = 0; i < part.idx.length; i += 3) {
    const [a, b, c] = Array.from(part.idx.slice(i, i + 3), (id) => Array.from(part.pos.slice(id * 3, id * 3 + 3)));
    const ab = sub(b, a), ac = sub(c, a), h = cross(direction, ac), det = dot(ab, h);
    if (Math.abs(det) < 1e-8) continue;
    const s = sub(origin, a), u = dot(s, h) / det;
    if (u < 0 || u > 1) continue;
    const q = cross(s, ab), v = dot(direction, q) / det, t = dot(ac, q) / det;
    if (v >= 0 && u + v <= 1 && t > 0) return true;
  }
  return false;
}

for (const spec of [
  { id: "courtyard-gate", dimensions: [6.8, 3.75, 2.2], triangles: 27816, parts: 7 },
  { id: "memorial-paifang", dimensions: [6.3, 4.5, 1.6], triangles: 33928, parts: 7 }
]) {
  const bytes = await readFile(new URL(`resource/presets/${spec.id}.glb`, ROOT));
  const jsonLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)));
  const materialTextureIndices = gltf.materials.map((material) => material.pbrMetallicRoughness?.baseColorTexture?.index);
  assert.equal(new Set(materialTextureIndices).size, materialTextureIndices.length,
    "每种材质必须引用自己的裁切图，不能串用同一张颜色图。");
  assert.equal(gltf.images.length, materialTextureIndices.length, "每种材质都应嵌入对应的裁切图。");
  const { parts, box } = await parseWithRutzGlb(bytes, process.argv[2] ?? DEFAULT_RUTZ_CORE);
  const preset = BUILTIN_PRESETS.find(({ id }) => id === spec.id);
  const topView = await readFile(new URL(`resource/presets/${spec.id}-top-view.png`, ROOT));
  assert.equal(topView[25], 6, "普通画布顶视图必须保留透明通道。");
  assert.ok(Math.abs(topView.readUInt32BE(16) / topView.readUInt32BE(20) - spec.dimensions[0] / spec.dimensions[2]) < 1e-6,
    "顶视图宽深比必须与实体一致，避免原生 Tile contain 产生额外留白。");
  const dimensions = box.max.map((value, axis) => value - box.min[axis]);
  assert.equal(parts.length, spec.parts);
  assert.equal(new Set(parts.map(({ image }) => image)).size, parts.length,
    "各材质应使用独立的裁切图集，避免重复上传整张大图。");
  for (const part of parts) {
    const image = new URL(part.image);
    assert.ok(image.href.startsWith("blob:"));
    assert.ok(part.uv.every((uv) => uv >= 0 && uv <= 1), `${part.name} 的裁切 UV 应位于 0–1。`);
    assert.ok(part.pos.length / 3 < part.idx.length,
      `${part.name} 应复用位置、法线、UV 完全一致的顶点。`);
  }
  assert.equal(parts.reduce((sum, part) => sum + part.idx.length / 3, 0), spec.triangles);
  assert.deepEqual([preset.glbAsset.dimensions.width, preset.glbAsset.dimensions.height, preset.glbAsset.dimensions.depth], spec.dimensions);
  for (let axis = 0; axis < 3; axis++) assert.ok(Math.abs(dimensions[axis] - spec.dimensions[axis]) < 2e-5);
  assert.ok(Math.abs(box.min[1]) < 1e-6, "台基底面必须位于 Y=0。");
  for (const axis of [0, 2]) assert.ok(Math.abs(box.min[axis] + box.max[axis]) < 1e-6, "宽深必须以原点为中心。");
  assert.deepEqual(BUILTIN_GROUPS.filter((group) => group.presets.includes(spec.id)).map(({ id }) => id), ["buildings"]);
  for (const part of parts) verifySurface(part);
  if (spec.id === "memorial-paifang") {
    for (const x of [0, -1.93, 1.93]) for (const y of [0.75, 1.3, 1.8]) {
      assert.equal(intersectsAt(parts, x, y), false, `牌坊门洞 x=${x}, y=${y} 不应封闭。`);
    }
    for (const x of [-2.71, -1.155, 1.155, 2.71]) assert.equal(intersectsAt(parts, x, 1.3), true, "四根立柱必须保留实体。");
  } else {
    for (const x of [-0.55, 0.55]) assert.equal(intersectsAt(parts, x, 1.5), true, "大门双扇门应为关闭状态。");
    for (const x of [-3.15, -2.6, -2.0, 2.0, 2.6, 3.15]) for (const y of [0.6, 1.5, 2.1]) {
      assert.equal(intersectsAt(parts, x, y), true, "大门左右短墙应连续连接门框。");
    }
    for (const x of [-2.6, 2.6]) assert.equal(intersectsAt(parts, x, 2.7), false, "墙帽应低于主檐，保持高低层次。");
    for (const x of [-3.5, 3.5]) assert.equal(intersectsAt(parts, x, 1.5), false, "短墙不得超出登记占地。");
  }
  const vertices = parts.reduce((sum, part) => sum + part.pos.length / 3, 0);
  const triangles = parts.reduce((sum, part) => sum + part.idx.length / 3, 0);
  const reduction = (1 - vertices / (triangles * 3)) * 100;
  console.log(`${preset.name}：Rutz parseGlb() 通过，${triangles} 三角形，${vertices} 顶点（减少 ${reduction.toFixed(1)}%），材质贴图各一份，尺寸 ${dimensions.map((v) => v.toFixed(2)).join(" × ")} 格，门洞/主体边界正常。`);
}
