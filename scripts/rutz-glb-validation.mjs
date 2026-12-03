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
