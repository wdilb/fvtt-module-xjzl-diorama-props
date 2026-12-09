import { writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BUILTIN_PRESETS } from "../../scripts/props/prop-browser.mjs";
import { buildGlbPrimitives, encodeGlbAsset } from "./glb-asset-pipeline.mjs";
import { buildPropGeometry } from "../../scripts/props/prop-geometry.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ASSETS = [
  {
    id: "stone-lantern",
    surfaces: [
      { name: "青石灯笼斜顶石面", image: "top", normalMode: "up" },
      { name: "青石灯笼石柱", image: "side", normalMode: "radial" },
      { name: "青石灯笼暖色窗面", normalMode: "radial-or-up" }
    ],
    expectedSize: [0.74, 1.05, 0.74]
  },
  {
    id: "sealed-wine-jar",
    surfaces: [
      { name: "封泥酒坛封口", image: "top", normalMode: "up" },
      { name: "封泥酒坛坛身", image: "side", normalMode: "radial", smoothNormals: true }
    ],
    expectedSize: [0.72, 0.81, 0.72]
  }
];

function presetFor(id) {
  const preset = BUILTIN_PRESETS.find((entry) => entry.id === id);
  if (!preset) throw new Error(`找不到内置预设「${id}」。`);
  return preset;
}

function geometryFor(preset) {
  return buildPropGeometry({
    id: `glb-source-${preset.id}`,
    x: 0,
    z: 0,
    width: preset.footprint?.width ?? 1,
    depth: preset.footprint?.depth ?? 1,
    height: preset.appearance.height,
    baseY: 0,
    alpha: 1,
    rotation: 0,
    appearance: preset.appearance
  });
}

/** 从原创程序化网格和现有图集生成两款固定造型的原生 GLB 资产。 */
async function generateAsset(spec) {
  const preset = presetFor(spec.id);
  const mesh = geometryFor(preset);
  const materials = spec.surfaces.map(({ name, image, normalMode, smoothNormals }) => ({
    name,
    ...(image ? { imagePath: resolve(ROOT, preset.appearance[`${image}Texture`].replace("modules/xjzl-diorama-props/", "")) } : {}),
    normalMode,
    smoothNormals,
    vertexColorMode: "source"
  }));
  const primitives = buildGlbPrimitives(mesh, materials);
  if (primitives.length !== spec.surfaces.length) throw new Error(`${preset.name} 的表面材质分组数量有变化。`);
  const output = await encodeGlbAsset({
    assetName: preset.name,
    generator: `xjzl-diorama-props tools/glb/generate-rutz-prop-glbs.mjs ${spec.id}`,
    materials,
    primitives
  });
  const path = resolve(ROOT, `resource/presets/${spec.id}.glb`);
  await writeFile(path, output);
  const vertexPositions = mesh.filter((_, index) => index % 11 < 3);
  const axes = [0, 1, 2].map((axis) => {
    const values = vertexPositions.filter((_, index) => index % 3 === axis);
    return Math.max(...values) - Math.min(...values);
  });
  for (let axis = 0; axis < 3; axis++) {
    if (Math.abs(axes[axis] - spec.expectedSize[axis]) > 0.00002) {
      throw new Error(`${preset.name} 第 ${axis} 轴尺寸不匹配：${axes[axis]} 格。`);
    }
  }
  return { path, name: preset.name, triangles: primitives.reduce((sum, part) => sum + part.indices.length / 3, 0), dimensions: axes, bytes: output.byteLength };
}

for (const spec of ASSETS) {
  const result = await generateAsset(spec);
  console.log(`生成 ${result.path}：${result.triangles} 个三角形，包围盒 ${result.dimensions.map((value) => value.toFixed(4)).join(" × ")} 格，${result.bytes} 字节。`);
}
