import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

export const DEFAULT_RUTZ_CORE = "D:/tools/fvtt/data/Data/modules/rutz-diorama/scripts/core/diorama-core.js";

/** 从本机指定版本的 Rutz 源码载入真实 parseGlb()，避免用不同实现代替运行时解析器。 */
export async function parseWithRutzGlb(buffer, rutzCorePath = DEFAULT_RUTZ_CORE) {
  const source = await readFile(rutzCorePath, "utf8");
  const parseSource = source.match(/^export function parseGlb\(buf\) \{[\s\S]*?^\}/m)?.[0];
  if (!parseSource) throw new Error(`无法从 Rutz 源码读取 parseGlb()：${rutzCorePath}`);
  const parserModule = `data:text/javascript;base64,${Buffer.from(`${parseSource}\n`).toString("base64")}`;
  const { parseGlb } = await import(parserModule);
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  return parseGlb(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

/** 校验模型经 Rutz 解析后的内嵌材质、顶点属性和三角面方向。 */
export function verifyGlbSurface(part) {
  const sub = (a, b) => a.map((v, axis) => v - b[axis]);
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
    const ab = sub(b, a), ac = sub(c, a);
    const normal = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
    const length = Math.hypot(...normal);
    assert.ok(length > 1e-10, `${part.name} 含退化三角形 ${i / 3}。`);
    const average = [0, 1, 2].map((axis) => ids.reduce((sum, id) => sum + part.nrm[id * 3 + axis], 0));
    const cosine = normal.reduce((sum, value, axis) => sum + value * average[axis], 0) / length / Math.hypot(...average);
    assert.ok(cosine > 0.65, `${part.name} 三角形 ${i / 3} 的法线与绕序不一致（${cosine}）。`);
  }
}
