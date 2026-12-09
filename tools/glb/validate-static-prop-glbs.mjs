import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { MODULE_ID } from "../../scripts/props/props-data.mjs";
import { BUILTIN_GROUPS, BUILTIN_PRESETS } from "../../scripts/props/prop-browser.mjs";
import { parseWithRutzGlb, verifyGlbSurface } from "./rutz-glb-validation.mjs";

const assetUrl = (path) => new URL(path.replace(`modules/${MODULE_ID}/`, "../../"), import.meta.url);
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
for (const [id, category] of [["garden-pavilion", "buildings"], ["banquet-table", "furniture"], ["seated-skeleton", "decor"]]) {
  const preset = BUILTIN_PRESETS.find((entry) => entry.id === id);
  assert.deepEqual(BUILTIN_GROUPS.filter(({ presets }) => presets.includes(id)).map((group) => group.id), [category]);
  const [bytes, topView, modelPreview] = await Promise.all(
    [preset.glbAsset.src, preset.topView, preset.modelPreview].map((path) => readFile(assetUrl(path)))
  );
  const { parts, box } = await parseWithRutzGlb(bytes, process.argv[2]);
  const { width, height, depth } = preset.glbAsset.dimensions;
  for (const [axis, size] of [width, height, depth].entries()) {
    assert.ok(Math.abs(box.max[axis] - box.min[axis] - size) < 2e-5, `${id} 包围盒与登记尺寸不一致。`);
  }
  assert.ok(Math.abs(box.min[1]) < 1e-6, `${id} 底面必须位于 Y=0。`);
  for (const axis of [0, 2]) assert.ok(Math.abs(box.min[axis] + box.max[axis]) < 1e-6, `${id} 宽深必须以原点为中心。`);
  for (const png of [topView, modelPreview]) {
    assert.deepEqual(png.subarray(0, 8), pngSignature);
    assert.equal(png[25], 6, `${id} 预览图必须保留透明通道。`);
  }
  assert.ok(Math.abs(topView.readUInt32BE(16) / topView.readUInt32BE(20) - width / depth) < 1e-6);
  assert.equal(new Set(parts.map(({ image }) => image)).size, parts.length, `${id} 每个材质必须有独立的内嵌贴图。`);
  for (const part of parts) verifyGlbSurface(part);
  console.log(`${preset.name}：Rutz parseGlb() 通过，尺寸 ${width} × ${height} × ${depth} 格，${parts.length} 种内嵌材质。`);
}
