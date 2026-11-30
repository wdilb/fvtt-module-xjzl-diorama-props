/** 本模组的 Tile 外观数据和兼容阶段一宏的公开 API。 */
export const MODULE_ID = "xjzl-diorama-props";
export const RUTZ_MODULE_ID = "rutz-diorama";
export const SUPPORTED_RUTZ_VERSION = "2.8.1";

/** 统一判断启用宏与渲染适配器使用的 Rutz 版本兼容性。 */
export function checkRutzCompatibility(module = globalThis.game?.modules?.get?.(RUTZ_MODULE_ID)) {
  if (!module?.active) {
    return { compatible: false, message: `请先启用 rutz-diorama ${SUPPORTED_RUTZ_VERSION}。` };
  }
  if (module.version !== SUPPORTED_RUTZ_VERSION) {
    return {
      compatible: false,
      message: `立体箱体仅兼容 rutz-diorama ${SUPPORTED_RUTZ_VERSION}，当前版本为 ${module.version ?? "未知"}。`
    };
  }
  return { compatible: true, message: "" };
}

export const DEFAULT_APPEARANCE = Object.freeze({
  version: 1,
  enabled: true,
  shape: "beveled-box",
  height: 0.9,
  bevel: 0.08,
  topColor: "#b7834d",
  sideColor: "#68452f",
  topTexture: "",
  sideTexture: ""
});

const COLOR_PATTERN = /^#[\da-f]{6}$/i;

/** 只接受当前样机支持的参数，并把数值限制在可稳定绘制的范围内。 */
export function normalizeAppearance(source = {}) {
  const height = Number(source.height);
  const bevel = Number(source.bevel);
  return {
    version: 1,
    enabled: source.enabled !== false,
    shape: source.shape === "beveled-box" ? source.shape : DEFAULT_APPEARANCE.shape,
    height: Number.isFinite(height) ? Math.min(4, Math.max(0.05, height)) : DEFAULT_APPEARANCE.height,
    bevel: Number.isFinite(bevel) ? Math.min(0.2, Math.max(0, bevel)) : DEFAULT_APPEARANCE.bevel,
    topColor: COLOR_PATTERN.test(source.topColor) ? source.topColor : DEFAULT_APPEARANCE.topColor,
    sideColor: COLOR_PATTERN.test(source.sideColor) ? source.sideColor : DEFAULT_APPEARANCE.sideColor,
    topTexture: normalizeTexturePath(source.topTexture),
    sideTexture: normalizeTexturePath(source.sideTexture)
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
 * 启用一个图块的箱体样机。保存外观参数，并将 Rutz 显示模式设为 2D，避免原 Tile 图片与几何重叠。
 * 重复调用可作为重新应用；初次记录的 Rutz 显示值会保留，供停用时安全恢复。
 */
export async function enableTile(tile, options = {}) {
  const compatibility = checkRutzCompatibility();
  if (!compatibility.compatible) {
    const message = `无法启用立体箱体：${compatibility.message}原图块设置未修改。`;
    globalThis.ui?.notifications?.error?.(message);
    throw new Error(message);
  }
  const doc = asTileDocument(tile);
  const current = doc.flags?.[MODULE_ID] ?? {};
  const rutzDisplay = doc.flags?.[RUTZ_MODULE_ID]?.show;
  const managed = current._managedRutzDisplay ?? {
    wasSet: typeof rutzDisplay === "string",
    value: typeof rutzDisplay === "string" ? rutzDisplay : null,
    managedValue: "2d"
  };
  const appearance = normalizeAppearance({ ...current, ...options, enabled: true });
  return doc.update({
    [`flags.${MODULE_ID}`]: { ...appearance, _managedRutzDisplay: managed },
    [`flags.${RUTZ_MODULE_ID}.show`]: "2d"
  });
}

/** 停用箱体样机；仅当 Rutz 显示值仍由本模组管理时恢复原值。 */
export async function disableTile(tile) {
  const doc = asTileDocument(tile);
  const current = doc.flags?.[MODULE_ID];
  if (!current) return doc;

  const update = { [`flags.-=${MODULE_ID}`]: null };
  const managed = current._managedRutzDisplay;
  const rutzDisplay = doc.flags?.[RUTZ_MODULE_ID]?.show;
  if (managed?.managedValue === "2d" && rutzDisplay === "2d") {
    update[managed.wasSet ? `flags.${RUTZ_MODULE_ID}.show` : `flags.${RUTZ_MODULE_ID}.-=show`] = managed.value;
  }
  return doc.update(update);
}

/** 将十六进制颜色转成 WebGL 使用的 0..1 RGB。 */
export function colorToRgb(color) {
  if (!COLOR_PATTERN.test(color)) return [1, 1, 1];
  return [1, 3, 5].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16) / 255);
}
