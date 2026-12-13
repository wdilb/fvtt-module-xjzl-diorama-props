import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { DEFAULT_RUTZ_CORE, parseWithRutzGlb, verifyGlbSurface } from "./rutz-glb-validation.mjs";

const ROOT = new URL("../../", import.meta.url);
const GLB_PATH = new URL("resource/presets/wooden-square-table.glb", ROOT);
const RUTZ_CORE = process.argv[2] ?? DEFAULT_RUTZ_CORE;
const source = await readFile(GLB_PATH);
const { parts, box } = await parseWithRutzGlb(source, RUTZ_CORE);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

assert(parts.map(part => part.name).join("/") === "紫檀/铜嵌/桌心", "八仙桌材质分区不符。");
for (const part of parts) verifyGlbSurface(part);
const dimensions = box.max.map((value, axis) => value - box.min[axis]);
assert(Math.abs(dimensions[0] - 1.46) <= 0.00002, `宽度不匹配：${dimensions[0]}`);
assert(Math.abs(dimensions[1] - 0.82) <= 0.00002, `高度不匹配：${dimensions[1]}`);
assert(Math.abs(dimensions[2] - 1.46) <= 0.00002, `深度不匹配：${dimensions[2]}`);
assert(Math.abs(box.min[0] + 0.73) <= 0.00002 && Math.abs(box.max[0] - 0.73) <= 0.00002, "模型宽向中心不在原点。");
assert(Math.abs(box.min[1]) <= 0.00002 && Math.abs(box.min[2] + 0.73) <= 0.00002
  && Math.abs(box.max[2] - 0.73) <= 0.00002, "模型底面或深向中心不符。");

console.log(JSON.stringify({
  parser: "Rutz 3.0.0 parseGlb()",
  parts: parts.map(({ name, idx, image }) => ({ name, triangles: idx.length / 3, embeddedImage: image.startsWith("blob:") })),
  box,
  dimensions
}, null, 2));
