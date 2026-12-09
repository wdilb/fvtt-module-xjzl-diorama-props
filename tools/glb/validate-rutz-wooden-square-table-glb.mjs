import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { DEFAULT_RUTZ_CORE, parseWithRutzGlb } from "./rutz-glb-validation.mjs";

const ROOT = new URL("../../", import.meta.url);
const GLB_PATH = new URL("resource/presets/wooden-square-table.glb", ROOT);
const RUTZ_CORE = process.argv[2] ?? DEFAULT_RUTZ_CORE;
const source = await readFile(GLB_PATH);
const { parts, box } = await parseWithRutzGlb(source, RUTZ_CORE);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function verifyWinding(part) {
  for (let offset = 0; offset < part.idx.length; offset += 3) {
    const a = part.idx[offset], b = part.idx[offset + 1], c = part.idx[offset + 2];
    const p = (i) => [part.pos[i * 3], part.pos[i * 3 + 1], part.pos[i * 3 + 2]];
    const n = (i) => [part.nrm[i * 3], part.nrm[i * 3 + 1], part.nrm[i * 3 + 2]];
    const pa = p(a), pb = p(b), pc = p(c);
    const ab = pb.map((value, axis) => value - pa[axis]);
    const ac = pc.map((value, axis) => value - pa[axis]);
    const cross = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
    const length = Math.hypot(...cross) || 1;
    const normal = n(a).map((value, axis) => value + n(b)[axis] + n(c)[axis]);
    const normalLength = Math.hypot(...normal) || 1;
    const dot = cross.reduce((sum, value, axis) => sum + value / length * normal[axis] / normalLength, 0);
    assert(dot > 0.999, `面「${part.name}」的三角形 ${offset / 3} 绕序与法线不一致（点积 ${dot}，索引 ${a}/${b}/${c}）。`);
  }
}

assert(parts.length === 3, `应解析出 3 个表面材质组，实际为 ${parts.length}。`);
assert(parts.reduce((sum, part) => sum + part.idx.length / 3, 0) === 108, "应解析出 108 个三角形。");
assert(parts.every((part) => part.image?.startsWith("blob:")), "顶面与侧面图集必须嵌入 GLB。");
assert(Math.min(...parts[0].uv.filter((_, index) => index % 2 === 1)) === 0
  && Math.max(...parts[0].uv.filter((_, index) => index % 2 === 1)) === 1, "桌面 UV 应完整覆盖顶面图集。");
const sideV = parts[1].uv.filter((_, index) => index % 2 === 1);
assert(Math.min(...sideV) >= 0.02 && Math.max(...sideV) >= 0.97, "桌裙、支脚和桌沿应映射到原侧面图集区域。");
for (const part of parts) verifyWinding(part);
const dimensions = box.max.map((value, axis) => value - box.min[axis]);
assert(Math.abs(dimensions[0] - 1.8032) <= 0.00002, `宽度不匹配：${dimensions[0]}`);
assert(Math.abs(dimensions[1] - 0.78) <= 0.00002, `高度不匹配：${dimensions[1]}`);
assert(Math.abs(dimensions[2] - 1.8032) <= 0.00002, `深度不匹配：${dimensions[2]}`);
assert(Math.abs(box.min[0] + 0.9016) <= 0.00002 && Math.abs(box.max[0] - 0.9016) <= 0.00002, "模型宽向中心不在原点。");
assert(Math.abs(box.min[1]) <= 0.00002 && Math.abs(box.min[2] + 0.9016) <= 0.00002
  && Math.abs(box.max[2] - 0.9016) <= 0.00002, "模型底面或深向中心不符。");

console.log(JSON.stringify({
  parser: "Rutz 3.0.0 parseGlb()",
  parts: parts.map(({ name, idx, image }) => ({ name, triangles: idx.length / 3, embeddedImage: image.startsWith("blob:") })),
  box,
  dimensions
}, null, 2));
