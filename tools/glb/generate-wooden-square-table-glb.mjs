import { writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BUILTIN_PRESETS } from "../../scripts/props/prop-browser.mjs";
import { buildPropGeometry } from "../../scripts/props/prop-geometry.mjs";
import { encodeGlbAsset } from "./glb-asset-pipeline.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const OUTPUT = resolve(ROOT, "resource/presets/wooden-square-table.glb");
const SURFACES = [0, 1, 2];
const SURFACE_NAMES = ["木方桌桌面", "木方桌侧面", "木方桌局部顶面"];

function vectorLength([x, y, z]) {
  return Math.hypot(x, y, z);
}

function faceNormal(a, b, c) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const normal = [
    ab[1] * ac[2] - ab[2] * ac[1],
    ab[2] * ac[0] - ab[0] * ac[2],
    ab[0] * ac[1] - ab[1] * ac[0]
  ];
  const length = vectorLength(normal) || 1;
  return normal.map((value) => value / length);
}

function shouldReverse(surface, normal, center) {
  if (surface === 1) return normal[0] * center[0] + normal[2] * center[2] < 0;
  return normal[1] < 0;
}

function buildParts(mesh) {
  const parts = new Map(SURFACES.map((surface) => [surface, { positions: [], normals: [], uvs: [], colors: [], indices: [] }]));
  for (let offset = 0; offset < mesh.length; offset += 33) {
    const surface = Math.round(mesh[offset + 9]);
    const part = parts.get(surface);
    if (!part) throw new Error(`木方桌网格含未预期的材质面 ${surface}。`);
    let corners = [0, 1, 2].map((vertex) => {
      const at = offset + vertex * 11;
      return {
        position: [mesh[at], mesh[at + 1], mesh[at + 2]],
        uv: [mesh[at + 7], mesh[at + 8]]
      };
    });
    let normal = faceNormal(...corners.map(({ position }) => position));
    const center = corners.reduce((sum, corner) => [
      sum[0] + corner.position[0] / 3,
      sum[1] + corner.position[1] / 3,
      sum[2] + corner.position[2] / 3
    ], [0, 0, 0]);
    if (shouldReverse(surface, normal, center)) {
      corners = [corners[0], corners[2], corners[1]];
      normal = normal.map((value) => -value);
    }
    const first = part.positions.length / 3;
    for (const [index, corner] of corners.entries()) {
      part.positions.push(...corner.position);
      part.normals.push(...normal);
      // buildPropGeometry 用左下原点；Rutz 的 GLB 上传不翻转图像，故转换到 GLTF 的上方 V 原点。
      part.uvs.push(corner.uv[0], 1 - corner.uv[1]);
      part.colors.push(1, 1, 1);
      part.indices.push(first + index);
    }
  }
  return parts;
}

/** 从木方桌默认外观生成可复现的、嵌入原创图集的 Rutz GLB 对照资产。 */
async function generate() {
  const preset = BUILTIN_PRESETS.find(({ id }) => id === "wooden-square-table");
  if (!preset) throw new Error("找不到木方桌默认预设。");
  const mesh = buildPropGeometry({
    id: "glb-source",
    x: 0,
    z: 0,
    width: preset.footprint.width,
    depth: preset.footprint.depth,
    height: preset.appearance.height,
    baseY: 0,
    alpha: 1,
    rotation: 0,
    appearance: preset.appearance
  });
  if (mesh.length / 33 !== 108) throw new Error(`默认木方桌面数变化：${mesh.length / 33} 个三角形。`);

  const materials = SURFACE_NAMES.map((name, index) => ({
    name,
    imagePath: resolve(ROOT, (index === 1 ? preset.appearance.sideTexture : preset.appearance.topTexture)
      .replace("modules/xjzl-diorama-props/", "")),
    baseColorFactor: [1, 1, 1, 1]
  }));
  const primitives = [...buildParts(mesh)].map(([surface, part]) => ({
    material: surface,
    positions: new Float32Array(part.positions),
    normals: new Float32Array(part.normals),
    uvs: new Float32Array(part.uvs),
    colors: new Float32Array(part.colors),
    indices: new Uint32Array(part.indices)
  }));
  const output = await encodeGlbAsset({
    assetName: "木方桌",
    generator: "xjzl-diorama-props wooden-square-table",
    materials,
    primitives
  });
  await writeFile(OUTPUT, output);
  return { output: OUTPUT, triangles: mesh.length / 33, bytes: output.byteLength };
}

const result = await generate();
console.log(`生成 ${result.output}：${result.triangles} 个三角形，${result.bytes} 字节。`);
