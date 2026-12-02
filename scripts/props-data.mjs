/** 本模组的 Tile 外观数据及立体道具启停 API。 */
import { isRutz3Compatible, TARGET_RUTZ_VERSION } from "./diorama-view-state.mjs";

export const MODULE_ID = "xjzl-diorama-props";
export const RUTZ_MODULE_ID = "rutz-diorama";
export const SUPPORTED_RUTZ_VERSION = "2.8.1";
export const MANAGED_RUTZ_TILE_MODE = "panel";
const ASSET_ROOT = `modules/${MODULE_ID}/resource`;
export const TAVERN_WOOD_TOP_TEXTURE = `${ASSET_ROOT}/materials/tavern-wood-top.png`;
export const TAVERN_WOOD_SIDE_TEXTURE = `${ASSET_ROOT}/materials/tavern-wood-side.png`;
export const TAVERN_BENCH_TOP_TEXTURE = `${ASSET_ROOT}/materials/tavern-bench-top.png`;
export const IRONBOUND_CRATE_SIDE_TEXTURE = `modules/${MODULE_ID}/resource/materials/ironbound-crate-side.png`;
export const CARVED_COFFIN_TOP_TEXTURE = `modules/${MODULE_ID}/resource/materials/carved-stone-coffin-top.png`;
export const MOUNTAIN_PINE_TOP_TEXTURE = `${ASSET_ROOT}/materials/mountain-pine-top.png`;
export const MOUNTAIN_PINE_SIDE_TEXTURE = `${ASSET_ROOT}/materials/mountain-pine-side.png`;
export const MOUNTAIN_BOULDER_TOP_TEXTURE = `${ASSET_ROOT}/materials/mountain-boulder-top.png`;
export const MOUNTAIN_BOULDER_SIDE_TEXTURE = `${ASSET_ROOT}/materials/mountain-boulder-side.png`;
export const HOUSE_WALL_TEXTURES = Object.freeze({
  "plaster-house": `${ASSET_ROOT}/materials/plaster-house-walls.png`,
  "timber-house": `${ASSET_ROOT}/materials/timber-house-walls.png`,
  "thatched-house": `${ASSET_ROOT}/materials/thatched-house-walls.png`,
  "vermillion-manor": `${ASSET_ROOT}/materials/vermillion-manor-walls.png`,
  "jade-pavilion": `${ASSET_ROOT}/materials/jade-pavilion-walls.png`
});
const HOUSE_SHAPES = Object.keys(HOUSE_WALL_TEXTURES);
const LEGACY_HOUSE_FACADES = new Map(["plaster-house", "timber-house", "thatched-house"]
  .map((shape) => [`${ASSET_ROOT}/materials/${shape}-facade.png`, shape]));

/** 统一判断启用宏与渲染适配器使用的 Rutz 版本兼容性。 */
export function checkRutzCompatibility(module = globalThis.game?.modules?.get?.(RUTZ_MODULE_ID)) {
  if (!module?.active) {
    return { compatible: false, message: `请先启用 rutz-diorama ${SUPPORTED_RUTZ_VERSION}。` };
  }
  if (module.version !== SUPPORTED_RUTZ_VERSION) {
    if (module.version === TARGET_RUTZ_VERSION) {
      return {
        compatible: false,
        message: `Rutz Diorama ${TARGET_RUTZ_VERSION} 的原创道具渲染与编辑尚未在第一阶段启用；现有图块将保留原生显示和数据。`
      };
    }
    return {
      compatible: false,
      message: `立体道具仅兼容 rutz-diorama ${SUPPORTED_RUTZ_VERSION}，当前版本为 ${module.version ?? "未知"}。`
    };
  }
  return { compatible: true, message: "" };
}

/** 新道具的外观初值；height 使用 Rutz 渲染空间单位，1 个单位等于一格宽。 */
export const DEFAULT_APPEARANCE = Object.freeze({
  version: 1,
  enabled: true,
  shape: "beveled-box",
  modelAspectRatio: 1,
  footprintScale: 1,
  height: 1,
  bevel: 0.08,
  topColor: "#b7834d",
  sideColor: "#68452f",
  topTexture: "",
  sideTexture: ""
});

const COLOR_PATTERN = /^#[\da-f]{6}$/i;

const SUPPORTED_SHAPES = new Set([
  "beveled-box",
  "sealed-jar",
  "stone-coffin",
  "wooden-square-table",
  "wooden-stool",
  "bamboo-planter",
  "grass-planter",
  "flower-planter",
  "stone-lantern",
  "stone-well",
  "wooden-training-dummy",
  "mountain-pine",
  "mountain-boulder",
  "cherry-blossom-tree",
  "weeping-willow",
  "weathered-rock-cluster",
  ...HOUSE_SHAPES
]);

/** 房屋形状用于选择对应的实体屋顶轮廓与墙面图集。 */
export function isHouseShape(shape) {
  return Object.hasOwn(HOUSE_WALL_TEXTURES, shape);
}

/** 有枝叶遮挡、可在俯视中为受控 Token 局部让位的树形道具。 */
export function isTreeShape(shape) {
  return shape === "mountain-pine" || shape === "cherry-blossom-tree" || shape === "weeping-willow";
}

const SHAPE_DEFAULTS = Object.freeze({
  "stone-coffin": { aspect: 2.4, scale: 1.8 },
  "sealed-jar": { aspect: 1, scale: 0.72 },
  "wooden-square-table": { aspect: 1, scale: 0.92 },
  "wooden-stool": { aspect: 1, scale: 0.92 },
  "bamboo-planter": { aspect: 1, scale: 0.9 },
  "grass-planter": { aspect: 1, scale: 0.9 },
  "flower-planter": { aspect: 1, scale: 0.9 },
  "stone-lantern": { aspect: 1, scale: 0.74 },
  "stone-well": { aspect: 1, scale: 0.92 },
  "wooden-training-dummy": { aspect: 1, scale: 0.9 },
  "mountain-pine": { aspect: 1, scale: 1.10 },
  "mountain-boulder": { aspect: 1.78, scale: 0.88 },
  "cherry-blossom-tree": { aspect: 1, scale: 1.02 },
  "weeping-willow": { aspect: 1, scale: 1.06 },
  "weathered-rock-cluster": { aspect: 1.72, scale: 1.04 },
  "plaster-house": { aspect: 4 / 3, scale: 1 },
  "timber-house": { aspect: 5 / 3, scale: 1 },
  "thatched-house": { aspect: 3 / 2, scale: 1 },
  "vermillion-manor": { aspect: 3 / 2, scale: 1 },
  "jade-pavilion": { aspect: 1, scale: 1 }
});

/** 校验外观参数并保留自定义材质与摆放数据。 */
export function normalizeAppearance(source = {}) {
  const height = Number(source.height);
  const bevel = Number(source.bevel);
  const topTexture = normalizeTexturePath(source.topTexture);
  const sideTexture = normalizeTexturePath(source.sideTexture);
  const legacyFacadeShape = LEGACY_HOUSE_FACADES.get(sideTexture);
  let shape = SUPPORTED_SHAPES.has(source.shape) ? source.shape : DEFAULT_APPEARANCE.shape;
  // 第一版房屋共用立牌形状；从内置材质识别款式，保留已放置图块和自定义材质。
  if (source.shape === "illustrated-house") {
    shape = legacyFacadeShape ?? HOUSE_SHAPES.find((id) => topTexture === `${ASSET_ROOT}/presets/${id}-top-view.png`) ?? "plaster-house";
  }
  const shapeDefaults = SHAPE_DEFAULTS[shape] ?? { aspect: 1, scale: 1 };
  const modelAspectRatio = Number(source.modelAspectRatio);
  const footprintScale = Number(source.footprintScale);
  return {
    version: 1,
    enabled: source.enabled !== false,
    shape,
    modelAspectRatio: Number.isFinite(modelAspectRatio) ? Math.min(4, Math.max(0.25, modelAspectRatio)) : shapeDefaults.aspect,
    footprintScale: Number.isFinite(footprintScale) ? Math.min(2, Math.max(0.1, footprintScale)) : shapeDefaults.scale,
    height: Number.isFinite(height) ? Math.min(4, Math.max(0.05, height)) : DEFAULT_APPEARANCE.height,
    bevel: Number.isFinite(bevel) ? Math.min(0.2, Math.max(0, bevel)) : DEFAULT_APPEARANCE.bevel,
    topColor: COLOR_PATTERN.test(source.topColor) ? source.topColor : DEFAULT_APPEARANCE.topColor,
    sideColor: COLOR_PATTERN.test(source.sideColor) ? source.sideColor : DEFAULT_APPEARANCE.sideColor,
    topTexture,
    sideTexture: legacyFacadeShape && isHouseShape(shape) ? HOUSE_WALL_TEXTURES[legacyFacadeShape] : sideTexture
  };
}

/** 清理并限制贴图资源路径；空路径表示沿用分色回退。 */
export function normalizeTexturePath(path) {
  if (typeof path !== "string") return "";
  const normalized = path.trim();
  return normalized.length <= 1024 ? normalized : "";
}

/** 获取 TileDocument 上的本模组外观配置；未启用或版本不支持时返回 null。 */
export function readAppearance(tile) {
  const source = tile?.flags?.[MODULE_ID];
  if (!source || source.version !== 1 || source.enabled !== true) return null;
  return normalizeAppearance(source);
}

function asTileDocument(tile) {
  const doc = tile?.document ?? tile;
  if (doc?.documentName !== "Tile" || typeof doc.update !== "function") {
    throw new TypeError("需要 Foundry TileDocument 或其图块 Placeable。");
  }
  return doc;
}

/**
 * 启用一个立体道具图块。Rutz 设为仅 3D 与 panel 模式，扩展再过滤其原生立牌并绘制实体模型；panel 保留 Shift+滚轮精细旋转。
 * 初次接管前的 Rutz 显示值和图块模式会保留，供停用时安全恢复。
 */
export async function enableTile(tile, options = {}) {
  const compatibility = checkRutzCompatibility();
  if (!compatibility.compatible) {
    const message = `无法启用立体道具：${compatibility.message}原图块设置未修改。`;
    globalThis.ui?.notifications?.error?.(message);
    throw new Error(message);
  }
  const doc = asTileDocument(tile);
  const current = doc.flags?.[MODULE_ID] ?? {};
  const rutzFlags = doc.flags?.[RUTZ_MODULE_ID] ?? {};
  const rutzDisplay = rutzFlags.show;
  const rutzTileMode = rutzFlags.tileMode;
  const previousManaged = current._managedRutzDisplay ?? {};
  const managed = {
    wasSet: typeof previousManaged.wasSet === "boolean" ? previousManaged.wasSet : typeof rutzDisplay === "string",
    value: Object.hasOwn(previousManaged, "value") ? previousManaged.value : (typeof rutzDisplay === "string" ? rutzDisplay : null),
    managedValue: "3d",
    tileModeWasSet: typeof previousManaged.tileModeWasSet === "boolean" ? previousManaged.tileModeWasSet : typeof rutzTileMode === "string",
    tileModeValue: Object.hasOwn(previousManaged, "tileModeValue") ? previousManaged.tileModeValue : (typeof rutzTileMode === "string" ? rutzTileMode : null),
    managedTileMode: MANAGED_RUTZ_TILE_MODE
  };
  const appearance = normalizeAppearance({ ...current, ...options, enabled: true });
  return doc.update({
    [`flags.${MODULE_ID}`]: { ...appearance, _managedRutzDisplay: managed },
    [`flags.${RUTZ_MODULE_ID}.show`]: "3d",
    [`flags.${RUTZ_MODULE_ID}.tileMode`]: MANAGED_RUTZ_TILE_MODE
  });
}

/** 停用立体道具；只恢复仍保持本模组所设值的 Rutz 显示模式和图块模式。 */
export async function disableTile(tile) {
  const rutzModule = globalThis.game?.modules?.get?.(RUTZ_MODULE_ID);
  if (isRutz3Compatible(rutzModule)) {
    const compatibility = checkRutzCompatibility(rutzModule);
    globalThis.ui?.notifications?.error?.(`无法停用立体道具：${compatibility.message}原图块设置未修改。`);
    return false;
  }
  const doc = asTileDocument(tile);
  const current = doc.flags?.[MODULE_ID];
  if (!current) return doc;

  const update = { [`flags.-=${MODULE_ID}`]: null };
  const managed = current._managedRutzDisplay;
  const rutzFlags = doc.flags?.[RUTZ_MODULE_ID] ?? {};
  if (managed?.managedValue === "3d" && rutzFlags.show === managed.managedValue) {
    update[managed.wasSet ? `flags.${RUTZ_MODULE_ID}.show` : `flags.${RUTZ_MODULE_ID}.-=show`] = managed.value;
  }
  if (managed?.managedTileMode === MANAGED_RUTZ_TILE_MODE && rutzFlags.tileMode === managed.managedTileMode) {
    update[managed.tileModeWasSet ? `flags.${RUTZ_MODULE_ID}.tileMode` : `flags.${RUTZ_MODULE_ID}.-=tileMode`] = managed.tileModeValue;
  }
  return doc.update(update);
}

/** 将十六进制颜色转成 WebGL 使用的 0..1 RGB。 */
export function colorToRgb(color) {
  if (!COLOR_PATTERN.test(color)) return [1, 1, 1];
  return [1, 3, 5].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16) / 255);
}
