import { appendEffectConfig } from "./prop-effect-config.mjs";
import { EFFECTS, emitterKind, hasChimney } from "./prop-particles.mjs";
import { propActions, setPropState } from "./prop-motion.mjs";
import {
  CARVED_COFFIN_TOP_TEXTURE,
  DEFAULT_APPEARANCE,
  HOUSE_WALL_TEXTURES,
  IRONBOUND_CRATE_SIDE_TEXTURE,
  MANAGED_RUTZ_TILE_MODE,
  MOUNTAIN_BOULDER_SIDE_TEXTURE,
  MOUNTAIN_BOULDER_TOP_TEXTURE,
  MOUNTAIN_PINE_SIDE_TEXTURE,
  MOUNTAIN_PINE_TOP_TEXTURE,
  MODULE_ID,
  RUTZ_MODULE_ID,
  checkRutzCompatibility,
  disableTile,
  enableTile,
  isHouseShape,
  isTreeShape,
  normalizeAppearance,
  readAppearance
} from "./props-data.mjs";
import { fitPlacementToModel } from "./prop-geometry.mjs";
import { placementMapIsReady, sceneHasMultipleLevels } from "../diorama/diorama-view-state.mjs";

export const CUSTOM_PRESETS_SETTING = "customPresets";
const PROP_PANEL_BUTTON_ID = "xjzl-diorama-props";
const RUTZ_PROPS_MODULE_IDS = Object.freeze(["rutz-tactics-props", "rutz-tactics-props-lite"]);

const HOUSE_PRESETS = [
  { id: "plaster-house", name: "白墙瓦房", width: 3, depth: 2, height: 1.25,
    topColor: "#655e55", sideColor: "#c4ad88", hasFacade: true },
  { id: "timber-house", name: "木梁长屋", width: 3, depth: 2, height: 1.25,
    topColor: "#94683e", sideColor: "#77523c", hasFacade: true },
  { id: "thatched-house", name: "茅顶小屋", width: 2, depth: 2, height: 0.85,
    topColor: "#a98a53", sideColor: "#876345", hasFacade: true },
  { id: "vermillion-manor", name: "朱门大宅", width: 3, depth: 2, height: 1.45,
    topColor: "#37495a", sideColor: "#a87d64" },
  { id: "jade-pavilion", name: "碧瓦楼阁", width: 2, depth: 2, height: 1.70,
    topColor: "#366b62", sideColor: "#9c784e" }
].map(({ id, name, width, depth, height, topColor, sideColor, hasFacade }) => {
  const root = `modules/${MODULE_ID}/resource`;
  const topView = `${root}/presets/${id}-top-view.png`;
  const modelPreview = `${root}/presets/${id}-model.png`;
  return Object.freeze({
    id, name, topView,
    catalogImage: hasFacade ? `${root}/materials/${id}-facade.png` : modelPreview,
    modelPreview,
    footprint: Object.freeze({ width, depth }),
    // 格子选区取整，模型仍使用各款固有宽深比。
    appearance: Object.freeze(normalizeAppearance({
      shape: id,
      height,
      topColor, sideColor,
      topTexture: topView,
      sideTexture: HOUSE_WALL_TEXTURES[id]
    }))
  });
});

const GATE_PRESETS = [
  { id: "courtyard-gate", name: "青瓦朱门", width: 6.8, depth: 2.2, height: 3.75 },
  { id: "memorial-paifang", name: "三间牌坊", width: 6.3, depth: 1.6, height: 4.5 }
].map(({ id, name, width, depth, height }) => {
  const root = `modules/${MODULE_ID}/resource`;
  const modelPreview = `${root}/presets/${id}-model.png`;
  return Object.freeze({
    id, name, modelPreview, catalogImage: modelPreview, preserveProgrammaticDraft: true,
    topView: `${root}/presets/${id}-top-view.png`,
    footprint: Object.freeze({ width: Math.ceil(width), depth: Math.ceil(depth) }),
    glbAsset: Object.freeze({
      src: `${root}/presets/${id}.glb`,
      dimensions: Object.freeze({ width, depth, height })
    }),
    appearance: Object.freeze(normalizeAppearance({
      ...DEFAULT_APPEARANCE, height,
      topTexture: `${root}/materials/chinese-gates-atlas.png`,
      sideTexture: `${root}/materials/chinese-gates-atlas.png`
    }))
  });
});

const STATIC_PROP_PRESETS = [
  { id: "garden-pavilion", name: "四角小凉亭", width: 1.8, depth: 1.8, height: 1.68 },
  { id: "banquet-table", name: "锦绣宴席桌", width: 2.4, depth: 2.4, height: 0.95 },
  { id: "seated-skeleton", name: "盘坐骷髅", width: 0.98, depth: 0.66, height: 1.12 },
  { id: "riverside-inn", name: "临江酒楼", width: 5, depth: 3.6, height: 3.85 },
  { id: "moon-bridge", name: "青石拱桥", width: 6, depth: 2, height: 1.55 },
  { id: "landscape-screen", name: "山水折屏", width: 1.8, depth: 0.36, height: 1.15 },
  { id: "weapon-rack", name: "朱漆武器架", width: 1.35, depth: 0.45, height: 1.25 },
  { id: "awning-boat", name: "乌篷船", width: 4, depth: 1.4, height: 1.45 },
  { id: "canopy-carriage", name: "锦篷马车", width: 3.3, depth: 1.12, height: 1.46 },
  { id: "city-gate", name: "雁关城门", width: 8, depth: 3, height: 5.1 },
  { id: "mountain-gate", name: "云阶山门", width: 5.4, depth: 2.4, height: 3.55 },
  { id: "herb-shop", name: "百草药铺", width: 4, depth: 3, height: 2.95 },
  { id: "smithy", name: "炉火铁匠铺", width: 4, depth: 3, height: 2.8 },
  { id: "escort-hall", name: "长风镖局", width: 5.6, depth: 3.4, height: 3.5 },
  { id: "timber-stairs", name: "回纹木楼梯", width: 3, depth: 1.5, height: 2.15 },
  { id: "iron-cage", name: "包铁囚笼", width: 1.6, depth: 1.4, height: 1.7 },
  { id: "silk-bed", name: "锦帐床榻", width: 2, depth: 1.3, height: 1.55 },
  { id: "wooden-square-table", name: "如意八仙桌", width: 1.46, depth: 1.46, height: 0.82 },
  { id: "wooden-long-table", name: "回纹长桌", width: 2.24, depth: 1.12, height: 0.82 },
  { id: "wooden-stool", name: "藤心方凳", width: 0.54, depth: 0.54, height: 0.48 },
  { id: "wooden-long-bench", name: "榆木长凳", width: 1.68, depth: 0.46, height: 0.48 },
  { id: "rush-cushion", name: "莲纹蒲团", width: 0.76, depth: 0.76, height: 0.16 },
  { id: "bronze-censer", name: "双耳铜香炉", width: 0.68, depth: 0.49, height: 0.62 },
  { id: "tavern-table", name: "客栈酒桌", width: 2.4, depth: 2.2, height: 1.22 },
  { id: "tea-court", name: "听雨茶座", width: 2.6, depth: 2.6, height: 1.14 },
  { id: "drum-stool", name: "锦面鼓凳", width: 0.54, depth: 0.54, height: 0.48 },
  { id: "shop-counter", name: "掌柜柜台", width: 2.8, depth: 0.92, height: 1.38 },
  { id: "scroll-shelf", name: "藏经书架", width: 2.25, depth: 0.62, height: 2.15 },
  { id: "waterwheel", name: "溪畔水车", width: 2.24, depth: 1.18, height: 2.36 },
  { id: "camphor", name: "香樟树", width: 2.8, depth: 2.6, height: 3.1 },
  { id: "meadow-grass", name: "短青草丛", width: 1.15, depth: 0.86, height: 0.26 },
  { id: "foxtail", name: "狗尾草丛", width: 0.95, depth: 0.75, height: 0.82 },
  { id: "fern", name: "青蕨丛", width: 1.12, depth: 0.94, height: 0.56 },
  { id: "poppies", name: "虞美人花丛", width: 1, depth: 0.82, height: 0.65 },
  { id: "lavender", name: "薰衣草丛", width: 0.94, depth: 0.76, height: 0.66 },
  { id: "daisies", name: "野雏菊丛", width: 0.9, depth: 0.7, height: 0.52 },
  { id: "sakura", name: "樱花树", width: 2.8, depth: 2.4, height: 2.65 },
  { id: "lacquer-chest", name: "鎏金宝箱", width: 1.12, depth: 0.72, height: 0.76 },
  { id: "treasure-hoard", name: "满藏宝箱", width: 1.12, depth: 0.94, height: 1.13 }
].map(({ id, name, width, depth, height }) => {
  const root = `modules/${MODULE_ID}/resource/presets/${id}`;
  const modelPreview = `${root}-model.png`;
  return Object.freeze({
    id, name, modelPreview, catalogImage: modelPreview, preserveProgrammaticDraft: true,
    topView: `${root}-top-view.png`,
    footprint: Object.freeze({ width: Math.ceil(width), depth: Math.ceil(depth) }),
    glbAsset: Object.freeze({
      src: `${root}.glb`,
      dimensions: Object.freeze({ width, depth, height })
    }),
    appearance: DEFAULT_APPEARANCE
  });
});

const BASE_PRESETS = Object.freeze([
  Object.freeze({
    id: "ironbound-crate",
    name: "包铁木箱",
    topView: "modules/xjzl-diorama-props/resource/presets/ironbound-crate-top-view.png",
    appearance: Object.freeze({
      ...DEFAULT_APPEARANCE,
      height: 1,
      bevel: 0.08,
      topColor: "#805f43",
      sideColor: "#694f3e",
      topTexture: "modules/xjzl-diorama-props/resource/materials/ironbound-crate-top.png",
      sideTexture: IRONBOUND_CRATE_SIDE_TEXTURE
    })
  }),
  Object.freeze({
    id: "sealed-wine-jar",
    name: "封泥酒坛",
    topView: "modules/xjzl-diorama-props/resource/presets/sealed-wine-jar-top-view.png",
    topViewScale: 0.83,
    glbAsset: Object.freeze({
      src: `modules/${MODULE_ID}/resource/presets/sealed-wine-jar.glb`,
      dimensions: Object.freeze({ width: 0.72, depth: 0.72, height: 0.81 })
    }),
    appearance: Object.freeze({
      ...DEFAULT_APPEARANCE,
      shape: "sealed-jar",
      footprintScale: 0.72,
      height: 0.81,
      bevel: 0.05,
      topColor: "#ba9b71",
      sideColor: "#8a6049",
      topTexture: "modules/xjzl-diorama-props/resource/materials/sealed-wine-jar-top.png",
      sideTexture: "modules/xjzl-diorama-props/resource/materials/sealed-wine-jar-side.png"
    })
  }),
  Object.freeze({
    id: "carved-stone-coffin",
    name: "雕花石棺",
    topView: "modules/xjzl-diorama-props/resource/presets/carved-stone-coffin-top-view.png",
    topViewScale: 2.16,
    footprint: Object.freeze({ width: 2, depth: 1 }),
    appearance: Object.freeze({
      ...DEFAULT_APPEARANCE,
      shape: "stone-coffin",
      modelAspectRatio: 2.4,
      footprintScale: 1.8,
      height: 0.4,
      bevel: 0.07,
      topColor: "#858478",
      sideColor: "#646b60",
      topTexture: CARVED_COFFIN_TOP_TEXTURE,
      sideTexture: "modules/xjzl-diorama-props/resource/materials/carved-stone-coffin-side.png"
    })
  }),
  Object.freeze({
    id: "bamboo-planter",
    name: "青瓷竹盆栽",
    topView: "modules/xjzl-diorama-props/resource/presets/bamboo-planter-top-view.png",
    appearance: Object.freeze({
      ...DEFAULT_APPEARANCE,
      shape: "bamboo-planter",
      footprintScale: 0.9,
      height: 0.88,
      bevel: 0.04,
      topColor: "#4d392e",
      sideColor: "#849886",
      topTexture: "modules/xjzl-diorama-props/resource/materials/terracotta-soil-top.png",
      sideTexture: "modules/xjzl-diorama-props/resource/materials/terracotta-pot-side.png"
    })
  }),
  Object.freeze({
    id: "stone-well",
    name: "青石井口",
    topView: "modules/xjzl-diorama-props/resource/presets/stone-well-top-view.png",
    footprint: Object.freeze({ width: 2, depth: 2 }),
    appearance: Object.freeze({
      ...DEFAULT_APPEARANCE,
      shape: "stone-well",
      footprintScale: 0.92,
      height: 0.56,
      bevel: 0.035,
      topColor: "#85887c",
      sideColor: "#656e63",
      topTexture: "modules/xjzl-diorama-props/resource/materials/old-well-stone-top.png",
      sideTexture: "modules/xjzl-diorama-props/resource/materials/old-well-stone-side.png"
    })
  }),
  Object.freeze({
    id: "wooden-training-dummy",
    name: "练功木人桩",
    topView: "modules/xjzl-diorama-props/resource/presets/wooden-training-dummy-top-view.png",
    appearance: Object.freeze({
      ...DEFAULT_APPEARANCE,
      shape: "wooden-training-dummy",
      footprintScale: 0.9,
      height: 1.15,
      bevel: 0.035,
      topColor: "#9e7d59",
      sideColor: "#785a42",
      topTexture: "modules/xjzl-diorama-props/resource/materials/training-wood-top.png",
      sideTexture: "modules/xjzl-diorama-props/resource/materials/training-wood-side.png"
    })
  }),
  Object.freeze({
    id: "mountain-pine",
    name: "山松",
    topView: "modules/xjzl-diorama-props/resource/presets/mountain-pine-top-view.png",
    topViewScale: 1.52,
    appearance: Object.freeze({
      ...DEFAULT_APPEARANCE,
      shape: "mountain-pine",
      modelAspectRatio: 1,
      footprintScale: 1.10,
      height: 2.55,
      bevel: 0.025,
      topColor: "#687651",
      sideColor: "#665343",
      topTexture: MOUNTAIN_PINE_TOP_TEXTURE,
      sideTexture: MOUNTAIN_PINE_SIDE_TEXTURE
    })
  }),
  Object.freeze({
    id: "mountain-boulder",
    name: "山道巨石",
    topView: "modules/xjzl-diorama-props/resource/presets/mountain-boulder-top-view-landscape.png",
    topViewScale: 1.41,
    footprint: Object.freeze({ width: 2, depth: 1 }),
    appearance: Object.freeze({
      ...DEFAULT_APPEARANCE,
      shape: "mountain-boulder",
      modelAspectRatio: 1.78,
      footprintScale: 0.88,
      height: 0.80,
      bevel: 0.035,
      topColor: "#92968f",
      sideColor: "#68716f",
      topTexture: MOUNTAIN_BOULDER_TOP_TEXTURE,
      sideTexture: MOUNTAIN_BOULDER_SIDE_TEXTURE
    })
  }),
  Object.freeze({
    id: "cherry-blossom-tree",
    name: "樱花树2",
    topView: "modules/xjzl-diorama-props/resource/presets/cherry-blossom-tree-top-view.png",
    topViewScale: 1.20,
    footprint: Object.freeze({ width: 2, depth: 2 }),
    appearance: Object.freeze({
      ...DEFAULT_APPEARANCE,
      shape: "cherry-blossom-tree",
      footprintScale: 1.02,
      height: 2.30,
      topColor: "#be8d91",
      sideColor: "#665046",
      topTexture: "modules/xjzl-diorama-props/resource/materials/cherry-blossom-tree-top.png",
      sideTexture: "modules/xjzl-diorama-props/resource/materials/cherry-blossom-tree-side.png"
    })
  }),
  Object.freeze({
    id: "weeping-willow",
    name: "垂柳",
    topView: "modules/xjzl-diorama-props/resource/presets/weeping-willow-top-view.png",
    topViewScale: 1.33,
    footprint: Object.freeze({ width: 2, depth: 2 }),
    appearance: Object.freeze({
      ...DEFAULT_APPEARANCE,
      shape: "weeping-willow",
      footprintScale: 1.06,
      height: 2.60,
      topColor: "#85905e",
      sideColor: "#696453",
      topTexture: "modules/xjzl-diorama-props/resource/materials/weeping-willow-top.png",
      sideTexture: "modules/xjzl-diorama-props/resource/materials/weeping-willow-side.png"
    })
  }),
  Object.freeze({
    id: "weathered-rock-cluster",
    name: "风化岩簇",
    topView: "modules/xjzl-diorama-props/resource/presets/weathered-rock-cluster-top-view.png",
    topViewScale: 1.25,
    footprint: Object.freeze({ width: 2, depth: 1 }),
    appearance: Object.freeze({
      ...DEFAULT_APPEARANCE,
      shape: "weathered-rock-cluster",
      modelAspectRatio: 1.72,
      footprintScale: 1.04,
      height: 0.75,
      topColor: "#9a9786",
      sideColor: "#766f62",
      topTexture: "modules/xjzl-diorama-props/resource/materials/weathered-rock-cluster-top.png",
      sideTexture: "modules/xjzl-diorama-props/resource/materials/weathered-rock-cluster-side.png"
    })
  })
]);

function presetVariant(baseId, id, name, appearance, footprint = { width: 1, depth: 1 }, glbAsset = null) {
  const base = BASE_PRESETS.find((preset) => preset.id === baseId);
  return Object.freeze({
    id,
    name,
    footprint: Object.freeze(footprint),
    ...(glbAsset ? { glbAsset } : {}),
    topView: `modules/${MODULE_ID}/resource/presets/${id}-top-view.png`,
    appearance: Object.freeze({ ...base.appearance, ...appearance })
  });
}

export const BUILTIN_PRESETS = Object.freeze([
  ...BASE_PRESETS,
  presetVariant("bamboo-planter", "grass-planter", "青瓷兰草盆栽", { shape: "grass-planter", height: 0.71 }),
  presetVariant("bamboo-planter", "flower-planter", "青瓷花卉盆栽", { shape: "flower-planter", height: 0.81 }),
  presetVariant("stone-well", "stone-lantern", "青石灯笼", {
    shape: "stone-lantern", footprintScale: 0.74, height: 1.05, topColor: "#9a9b8a", sideColor: "#71776a",
    topTexture: `modules/${MODULE_ID}/resource/materials/stone-lantern-top.png`
  }, { width: 1, depth: 1 }, Object.freeze({
    src: `modules/${MODULE_ID}/resource/presets/stone-lantern.glb`,
    dimensions: Object.freeze({ width: 0.74, depth: 0.74, height: 1.05 })
  })),
  ...HOUSE_PRESETS,
  ...GATE_PRESETS,
  ...STATIC_PROP_PRESETS,
  ...Object.entries(EFFECTS).map(([kind,{name}])=>({
    id:"fx-"+kind, effect:kind, name, preserveProgrammaticDraft:true,
    appearance:DEFAULT_APPEARANCE, footprint:{width:2, depth:2},
    topView:"modules/"+MODULE_ID+"/resource/presets/fx-"+kind+".png"
  }))
]);

/** 内置目录的单条预设入口与可选款式分组。 */
export const BUILTIN_GROUPS = [
  { id: "buildings", name: "建筑", presets: [...HOUSE_PRESETS, ...GATE_PRESETS].map(({ id }) => id).concat("garden-pavilion", "riverside-inn", "moon-bridge",
    "city-gate", "mountain-gate", "herb-shop", "smithy", "escort-hall", "timber-stairs") },
  { id: "furniture", name: "家具", presets: ["wooden-square-table", "wooden-long-table", "wooden-stool", "wooden-long-bench", "rush-cushion", "bronze-censer", "banquet-table", "landscape-screen", "weapon-rack", "silk-bed",
    "tavern-table", "tea-court", "drum-stool", "shop-counter", "scroll-shelf"] },
  { id: "transport", name: "舟车", presets: ["awning-boat", "canopy-carriage", "waterwheel"] },
  { id: "planters", name: "花草盆栽", presets: ["meadow-grass", "foxtail", "fern", "poppies", "lavender", "daisies", "bamboo-planter", "grass-planter", "flower-planter"] },
  { id: "trees", name: "树木", presets: ["mountain-pine", "sakura", "cherry-blossom-tree", "weeping-willow", "camphor"] },
  { id: "rocks", name: "岩石", presets: ["mountain-boulder", "weathered-rock-cluster"] },
  { id: "decor", name: "其他摆件", presets: [
    "ironbound-crate", "stone-well", "wooden-training-dummy", "carved-stone-coffin", "sealed-wine-jar", "stone-lantern", "seated-skeleton", "iron-cage", "lacquer-chest", "treasure-hoard"
  ] },
  { id:"effects", name:"环境特效", presets:Object.keys(EFFECTS).map(kind=>"fx-"+kind) }
];
const DEFAULT_PRESET = BUILTIN_PRESETS.find((preset) => BUILTIN_GROUPS[0].presets.includes(preset.id))
  ?? BUILTIN_PRESETS[0];
const ROCK_PRESET_IDS = BUILTIN_GROUPS.find((group) => group.id === "rocks").presets;
const ROCK_SIZES = [
  { id: "small", name: "小型 · 1 × 1 格", footprint: { width: 1, depth: 1 } },
  { id: "medium", name: "中型 · 2 × 1 格", footprint: { width: 2, depth: 1 } },
  { id: "large", name: "大型 · 3 × 2 格", footprint: { width: 3, depth: 2 } }
];
const DEFAULT_ROCK_SIZE = "medium";

const PRESET_PREFIXES = Object.freeze({ builtin: "builtin:", custom: "custom:" });
let BrowserApplication;
let browserInstance = null;
let tilePickerApiState = null;
let placementState = null;

/** 摆放工具接管指针期间暂停同一视图的悬停交互。 */
export function isPlacingProp(view) {
  return placementState?.view === view;
}

function setPropPanelButtonOn(on) {
  game.modules?.get?.(RUTZ_MODULE_ID)?.api?.setPanelButtonOn?.(PROP_PANEL_BUTTON_ID, on);
}

function customPresets() {
  if (!game.settings.settings.has(`${MODULE_ID}.${CUSTOM_PRESETS_SETTING}`)) return [];
  const value = game.settings.get(MODULE_ID, CUSTOM_PRESETS_SETTING);
  return Array.isArray(value) ? value.filter((preset) => preset?.id && preset?.name) : [];
}

function allPresets() {
  return [
    ...BUILTIN_PRESETS.map((preset) => ({ ...preset, key: `${PRESET_PREFIXES.builtin}${preset.id}`, kind: "builtin", isBuiltin: true })),
    ...customPresets().map((preset) => ({ ...preset, key: `${PRESET_PREFIXES.custom}${preset.id}`, kind: "custom", isBuiltin: false }))
  ];
}

function findPreset(key, rockSize) {
  const preset = allPresets().find((entry) => entry.key === key);
  const size = ROCK_SIZES.find((entry) => entry.id === rockSize);
  if (!preset || preset.kind !== "builtin" || !size || size.id === DEFAULT_ROCK_SIZE
      || !ROCK_PRESET_IDS.includes(preset.id)) return preset ?? null;

  const { footprint, appearance } = preset;
  const widthAt = ({ width, depth }) => fitPlacementToModel({ width, depth, appearance }).width;
  const height = Math.round(100 * appearance.height * widthAt(size.footprint) / widthAt(footprint)) / 100;
  return { ...preset, footprint: size.footprint, appearance: { ...appearance, height } };
}

function currentTileDocuments() {
  return (canvas?.tiles?.controlled ?? []).map((placeable) => placeable.document ?? placeable).filter((doc) => doc?.documentName === "Tile");
}

/** 只整理前版自动命名在面板中的显示，保留图块文档和自定义名称。 */
function previewTileName(tile) {
  const name = tile?.name;
  if (!name || !readAppearance(tile)) return name;
  const shortName = name.replace(/（(?:阶段三样品|第一批|第二批|阶段四首批)）$/, "");
  return BASE_PRESETS.some((preset) => preset.name === shortName) ? shortName : name;
}

function sameTileTargets(left, right) {
  if (left.length !== right.length) return false;
  const targets = new Map(left.map((tile) => [tile.id, tile]));
  return right.every((tile) => targets.get(tile.id) === tile);
}

function escapeHtml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("'", "&#39;");
}

function notifyError(message, error) {
  ui.notifications.error(message);
  console.error(`${MODULE_ID} | ${message}`, error);
}

function flattenFlagObject(source, prefix = "", result = {}) {
  for (const [key, value] of Object.entries(source ?? {})) {
    if (value === undefined) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) flattenFlagObject(value, path, result);
    else result[path] = value;
  }
  return result;
}

/** 将原生 TileConfig 不显示的预览 flags 展开为 V14 表单可提交的键。 */
export function flattenNewPropFlags(tile) {
  if (!readAppearance(tile)) return {};
  return flattenFlagObject({
    [`flags.${MODULE_ID}`]: tile.flags[MODULE_ID],
    [`flags.${RUTZ_MODULE_ID}`]: tile.flags?.[RUTZ_MODULE_ID]
  });
}

/** 把道具 flags 加到创建表单，并保留 TileConfig 中 GM 对普通画布显示值的选择。 */
export function mergeNewPropSubmission(formObject, tile) {
  const flags = flattenNewPropFlags(tile);
  const modulePrefix = `flags.${MODULE_ID}.`;
  for (const [name, value] of Object.entries(flags)) {
    if (name.startsWith(modulePrefix)) formObject[name] = value;
  }
  const rutzShowKey = `flags.${RUTZ_MODULE_ID}.show`;
  if (!Object.hasOwn(formObject, rutzShowKey) && Object.hasOwn(flags, rutzShowKey)) {
    formObject[rutzShowKey] = flags[rutzShowKey];
  }
  return formObject;
}

/**
 * 按启动时捕获的参数批量写入 Tile 外观，避免异步更新期间面板改选目标影响后续图块。
 */
export async function applyAppearanceToTileTargets({ targets, appearance, enabled, reapplyRutz }) {
  const compatibility = checkRutzCompatibility();
  if (!compatibility.compatible) throw new Error(`${compatibility.message} 原图块设置未修改。`);
  const targetSnapshot = [...targets];
  const writableTargets = targetSnapshot.filter((tile) => !isRutzOwnedTile(tile));
  const appearanceSnapshot = normalizeAppearance(appearance);
  const shouldEnable = enabled === true;
  const shouldReapplyRutz = reapplyRutz === true;
  let preservedRutzMode = false;

  for (const tile of writableTargets) {
    if (!shouldEnable) {
      await disableTile(tile);
      continue;
    }
    const moduleFlags = tile.flags?.[MODULE_ID] ?? {};
    const managedMode = moduleFlags._managedRutzDisplay?.managedValue;
    const modeChanged = managedMode === "3d" && tile.flags?.[RUTZ_MODULE_ID]?.show !== managedMode;
    if (modeChanged && !shouldReapplyRutz) {
      await tile.update({
        [`flags.${MODULE_ID}`]: {
          ...moduleFlags,
          ...appearanceSnapshot,
          _managedRutzDisplay: moduleFlags._managedRutzDisplay
        }
      });
      preservedRutzMode = true;
    } else await enableTile(tile, appearanceSnapshot);
  }
  return {
    targetCount: writableTargets.length,
    skippedCount: targetSnapshot.length - writableTargets.length,
    enabled: shouldEnable,
    preservedRutzMode
  };
}

/** 原生模型、平台、独立发射器与 Rutz Props 图块不接受程序化外观。 */
function isRutzOwnedTile(tile) {
  const rutzFlags = tile?.flags?.[RUTZ_MODULE_ID] ?? {};
  const hasRutzPropsItem = RUTZ_PROPS_MODULE_IDS.some((id) => tile?.flags?.[id]?.item);
  return Boolean(emitterKind(tile)) || (["model", "deck"].includes(rutzFlags.tileMode) && !readAppearance(tile)) || hasRutzPropsItem;
}

/** 为新图块指定当前楼层，并沿用 Rutz 多楼层的有限底部标高基准。 */
export function placementLevelDefaults(level, scene) {
  if (typeof level?.id !== "string" || !level.id) return {};
  const isMultiLevel = sceneHasMultipleLevels(scene);
  const bottom = level.elevation?.bottom;
  return {
    // 与 Rutz 的 levelFloorFt 保持一致：单楼层场景始终以 0 为渲染基准。
    elevation: isMultiLevel && Number.isFinite(bottom) ? bottom : 0,
    levels: [level.id]
  };
}

export { placementMapIsReady, sceneHasMultipleLevels } from "../diorama/diorama-view-state.mjs";

/** 计算从起点到终点的包含式格子范围；单击结果为一个格子。 */
export function placementCellBounds(start, end) {
  if (![start?.col, start?.row, end?.col, end?.row].every(Number.isInteger)) return null;
  const left = Math.min(start.col, end.col);
  const top = Math.min(start.row, end.row);
  const width = Math.abs(end.col - start.col) + 1;
  const height = Math.abs(end.row - start.row) + 1;
  return { left, top, width, height, right: left + width, bottom: top + height };
}

/** 计算内置预设单击摆放时使用的默认格子占地。 */
export function defaultPlacementBounds(start, preset) {
  if (![start?.col, start?.row].every(Number.isInteger)) return null;
  const width = Number.isInteger(preset?.footprint?.width) && preset.footprint.width > 0 ? preset.footprint.width : 1;
  const height = Number.isInteger(preset?.footprint?.depth) && preset.footprint.depth > 0 ? preset.footprint.depth : 1;
  return { left: start.col, top: start.row, width, height, right: start.col + width, bottom: start.row + height };
}

/** 生成原生 TileConfig 初值。发射器用标记图定位，GLB 只登记 Rutz 原生模型字段。 */
export function buildPresetTileCreateData({ preset, appearance, center, gridSize, bounds, level, scene, surface = null }) {
  if (!preset?.topView || !Number.isFinite(gridSize) || gridSize <= 0
      || !Number.isFinite(center?.x) || !Number.isFinite(center?.y) || !bounds) {
    throw new Error("道具预设的顶视图、网格尺寸或摆放中心不可用。");
  }
  const modelSize = preset.glbAsset?.dimensions;
  const createData = {
    name: preset.name,
    texture: {
      src: preset.topView,
      anchorX: 0.5,
      anchorY: 0.5,
      fit: "contain",
      scaleX: preset.topViewScaleX ?? preset.topViewScale ?? 1,
      scaleY: preset.topViewScaleY ?? preset.topViewScale ?? 1
    },
    x: Math.round(center.x),
    y: Math.round(center.y),
    width: Math.round(gridSize * (modelSize?.width ?? bounds.width)),
    height: Math.round(gridSize * (modelSize?.depth ?? bounds.height)),
    flags: preset.effect ? {
      [RUTZ_MODULE_ID]: { show: "3d", tileMode: MANAGED_RUTZ_TILE_MODE }
    } : preset.glbAsset ? {
      [RUTZ_MODULE_ID]: { show: "3d", tileMode: "model", model: preset.glbAsset.src }
    } : {
      [MODULE_ID]: {
        ...normalizeAppearance(appearance),
        _managedRutzDisplay: {
          wasSet: false,
          value: null,
          managedValue: "3d",
          tileModeWasSet: false,
          tileModeValue: null,
          managedTileMode: MANAGED_RUTZ_TILE_MODE
        }
      },
      [RUTZ_MODULE_ID]: { show: "3d", tileMode: MANAGED_RUTZ_TILE_MODE }
    }
  };
  Object.assign(createData, placementLevelDefaults(level, scene));
  // 表面命中的坐标已经是场景像素，标高则相对于当前楼层。
  if (surface) {
    createData.x = Math.round(surface.x);
    createData.y = Math.round(surface.y);
    createData.elevation = (createData.elevation ?? 0) + surface.liftFt;
  }
  return createData;
}

/** 悬停、拖动与松手共用格子范围，固定模型始终以终点格为准。 */
function placementBounds(preset, start, end, moved, surface) {
  if (surface) return defaultPlacementBounds({ col: 0, row: 0 }, preset);
  if (start?.type !== "cell" || end?.type !== "cell") return null;
  return moved && !preset.glbAsset ? placementCellBounds(start, end) : defaultPlacementBounds(end, preset);
}

/** 将格子范围转换为预览和正式新建共用的场景像素数据。 */
function placementData(preset, appearance, bounds, surface) {
  const dimensions = canvas.dimensions;
  const size = Number(dimensions?.size);
  if (!(Number.isFinite(size) && size > 0)) throw new Error("Foundry 场景网格尺寸不可用。");
  const originX = Math.floor(Number(dimensions.sceneX) / size + 1e-6) * size;
  const originY = Math.floor(Number(dimensions.sceneY) / size + 1e-6) * size;
  const center = {
    x: originX + (bounds.left + bounds.width / 2) * size,
    y: originY + (bounds.top + bounds.height / 2) * size
  };
  return buildPresetTileCreateData({
    preset, appearance, center, gridSize: size, bounds, level: canvas.level, scene: canvas.scene, surface
  });
}

/** 仅供当前视图的绘制阶段读取，虚影不加入场景文档或拾取集合。 */
export function placementGhostTile(view) {
  return placementState?.view === view ? placementState?.ghostTile ?? null : null;
}

function updatePlacementRangePreview(state, bounds) {
  const { view, rangeElement } = state;
  const project = view?.renderer?.project;
  if (!bounds || typeof project !== "function" || !rangeElement) return;
  const canvasRect = view.canvas.getBoundingClientRect();
  const rootRect = view.root.getBoundingClientRect();
  const corners = [
    [bounds.left, bounds.top],
    [bounds.right, bounds.top],
    [bounds.right, bounds.bottom],
    [bounds.left, bounds.bottom]
  ];
  const points = corners.map(([x, z]) => {
    const ground = view.renderer.groundAt?.(x, z, 1) ?? 0;
    const point = project.call(view.renderer, [x, ground + 0.02, z]);
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
    return { x: point.x + canvasRect.left - rootRect.left, y: point.y + canvasRect.top - rootRect.top };
  });
  if (points.some((point) => !point)) return;

  const xs = points.map((point) => point.x), ys = points.map((point) => point.y);
  const left = Math.min(...xs), top = Math.min(...ys);
  const width = Math.max(1, Math.max(...xs) - left), height = Math.max(1, Math.max(...ys) - top);
  const polygon = points.map((point) => `${((point.x - left) / width) * 100}% ${((point.y - top) / height) * 100}%`).join(", ");
  Object.assign(rangeElement.style, {
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    height: `${height}px`,
    clipPath: `polygon(${polygon})`
  });
  rangeElement.hidden = false;
}

/** 使用 Rutz 的屏幕坐标换算，并拾取 Token/门后方的地面格子。 */
function pickPlacementGround(view, clientX, clientY) {
  const point = view?._xy?.({ clientX, clientY });
  if (!Array.isArray(point) || point.length < 2 || !point.slice(0, 2).every(Number.isFinite)) return null;
  return view.renderer?.pick?.(point[0], point[1], { tokens: false, doors: false }) ?? null;
}

/** 道具起点保留 Rutz 原生立牌与道具命中，只关闭地面格上的 Token 脚底回退。 */
export function pickPlacementStart(view, clientX, clientY) {
  const point = view?._xy?.({ clientX, clientY });
  if (!Array.isArray(point) || point.length < 2 || !point.slice(0, 2).every(Number.isFinite)) return null;
  return view.renderer?.pick?.(point[0], point[1], { doors: false, tokenFootprintFallback: false }) ?? null;
}

/** 单击铁匠铺附着青烟，仅更新原 Tile，保留已有特效和 GM 调整过的参数。 */
export async function attachChimneySmoke(tile) {
  if (!game.user?.isGM || !hasChimney(tile) || tile.hidden || !tile.update) return false;
  const fx = tile.flags[MODULE_ID]?.fx;
  if (fx?.kind && !["smoke","off"].includes(fx.kind)) return false;
  if (fx?.kind === "smoke" && fx.origin !== "base") return true;
  const prefix = "flags."+MODULE_ID+".fx.";
  await tile.update({ [prefix+"kind"]:"smoke", [prefix+"origin"]:"chimney",
    [prefix+"offset"]:0, [prefix+"color"]:fx?.kind === "smoke" ? fx.color ?? EFFECTS.smoke.color : EFFECTS.smoke.color });
  return true;
}

function configurePropTileConfig(application, element) {
  if (application?.constructor?.name !== "TileConfig" || application.document?.documentName !== "Tile") return;
  const root = element instanceof HTMLElement ? element : element?.[0] ?? application.element;
  if (!root) return;
  // Rutz 在 setup 阶段才注册此渲染钩子，因此它会在本回调之后插入字段。
  // 微任务等本轮所有渲染钩子执行完再修正，确保隐藏字段的默认值也能通过原生校验。
  queueMicrotask(() => {
    const deckThickness = root.querySelector(`input[name="flags.${RUTZ_MODULE_ID}.deckThick"]`);
    deckThickness?.setAttribute("step", "any");
  });
  if (!checkRutzCompatibility().compatible) return;
  const document = application.document;
  const windowRoot = application.element instanceof HTMLElement ? application.element : root.closest?.(".application, .window-app") ?? root;
  const managedProp = Boolean(readAppearance(document));
  const emitter = emitterKind(document);
  appendEffectConfig(root, document);
  windowRoot.classList.add("xjzl-rutz-tile-config");
  const fit = () => {
    if (!windowRoot.isConnected) return;
    const top = Math.min(8, Math.max(0, window.innerHeight - 80));
    const headerHeight = windowRoot.querySelector(".window-header")?.offsetHeight ?? 32;
    try {
      application.setPosition?.({ top, height: "auto" });
    } catch (error) {
      console.warn(`${MODULE_ID} | 无法自动调整 TileConfig 窗口位置。`, error);
    }
    windowRoot.style.maxHeight = "calc(100vh - 16px)";
    const content = windowRoot.querySelector(".window-content");
    if (content) {
      content.style.maxHeight = `calc(100vh - ${headerHeight + 24}px)`;
      content.style.minHeight = "0";
      content.style.overflowY = "auto";
      content.style.overscrollBehavior = "contain";
    }
    const rutzApi = game.modules?.get?.(RUTZ_MODULE_ID)?.api;
    if (rutzApi?.isOpen && typeof rutzApi.toTop === "function") rutzApi.toTop(windowRoot);
    const rutzGroup = root.querySelector(".rdio-tile-mode");
    if (!rutzGroup) return;
    if (managedProp || emitter) {
      rutzGroup.classList.add("xjzl-prop-rutz-managed");
      const tileMode = rutzGroup.querySelector(`select[name="flags.${RUTZ_MODULE_ID}.tileMode"]`);
      if (tileMode) {
        tileMode.value = MANAGED_RUTZ_TILE_MODE;
        tileMode.hidden = true;
      }
      for (const control of rutzGroup.querySelectorAll(".rdio-tile-center, .rdio-tile-free")) control.hidden = true;
      const hint = rutzGroup.querySelector(".hint");
      if (hint && !hint.classList.contains("xjzl-prop-rutz-hint")) {
        hint.classList.add("xjzl-prop-rutz-hint");
        hint.textContent = emitter ? "编辑图块时，小星标表示发射器中心。请保留仅 3D 显示。" : "立体道具使用本模组的实体模型；Rutz 自带的平铺图像与立牌已停用。上方显示选项仍可控制普通 2D 画布中的顶视图。";
      }
    }
  };
  requestAnimationFrame(fit);

  if (!managedProp) return;
  const form = root?.matches?.("form") ? root : root?.querySelector?.("form");
  if (!form || form.dataset.xjzlPropFlags === "true") return;
  form.dataset.xjzlPropFlags = "true";
  const isNew = !document.collection?.has(document.id);
  form.addEventListener("formdata", (event) => {
    const data = event.formData;
    const object = data.object;
    if (isNew) mergeNewPropSubmission(object, document);
    object[`flags.${RUTZ_MODULE_ID}.tileMode`] = MANAGED_RUTZ_TILE_MODE;
    const names = new Set(Object.keys(object));
    for (const name of Array.from(data.keys())) if (!names.has(name)) data.delete(name);
    for (const [name, value] of Object.entries(object)) data.set(name, value);
  });
}

/** 固定受管道具的 Rutz 非地面模式，兼容原生 TileConfig 与 Rutz 的外观快捷菜单。 */
export function enforceManagedPropTileMode(tile, updateData) {
  const data = updateData ?? {};
  const flagsUpdate = data.flags;
  const nestedFlags = flagsUpdate && typeof flagsUpdate === "object" && !Array.isArray(flagsUpdate) ? flagsUpdate : null;
  const propUpdate = data[`flags.${MODULE_ID}`] ?? nestedFlags?.[MODULE_ID];
  const disabling = Object.hasOwn(data, `flags.-=${MODULE_ID}`)
    || Object.hasOwn(nestedFlags ?? {}, `-=${MODULE_ID}`)
    || data[`flags.${MODULE_ID}.enabled`] === false
    || Object.hasOwn(data, `flags.${MODULE_ID}.-=enabled`)
    || Object.hasOwn(propUpdate ?? {}, "-=enabled")
    || propUpdate?.enabled === false;
  const managedMode = tile?.flags?.[MODULE_ID]?._managedRutzDisplay?.managedTileMode;
  if (!readAppearance(tile) || managedMode !== MANAGED_RUTZ_TILE_MODE || disabling) return false;

  const rutzKey = `flags.${RUTZ_MODULE_ID}.tileMode`;
  const rutzDeleteKey = `flags.${RUTZ_MODULE_ID}.-=tileMode`;
  const nestedRutzFlags = nestedFlags?.[RUTZ_MODULE_ID];
  const nestedRutzDelete = nestedRutzFlags && Object.hasOwn(nestedRutzFlags, "-=tileMode");
  const modeWasExplicitlyUpdated = Object.hasOwn(data, rutzKey)
    || Object.hasOwn(data, rutzDeleteKey)
    || Boolean(nestedRutzFlags && (Object.hasOwn(nestedRutzFlags, "tileMode") || nestedRutzDelete));
  if (!modeWasExplicitlyUpdated) return false;

  if (Object.hasOwn(data, rutzDeleteKey)) delete data[rutzDeleteKey];
  if (nestedRutzDelete) delete nestedRutzFlags["-=tileMode"];
  if (nestedFlags) {
    if (!nestedRutzFlags || typeof nestedRutzFlags !== "object" || Array.isArray(nestedRutzFlags)) nestedFlags[RUTZ_MODULE_ID] = {};
    nestedFlags[RUTZ_MODULE_ID].tileMode = MANAGED_RUTZ_TILE_MODE;
  }
  if (!nestedFlags || Object.hasOwn(data, rutzKey)) data[rutzKey] = MANAGED_RUTZ_TILE_MODE;

  const managedModeKey = `flags.${MODULE_ID}._managedRutzDisplay.managedTileMode`;
  const propFlags = data[`flags.${MODULE_ID}`] ?? nestedFlags?.[MODULE_ID];
  if (propFlags?._managedRutzDisplay && typeof propFlags._managedRutzDisplay === "object") {
    propFlags._managedRutzDisplay.managedTileMode = MANAGED_RUTZ_TILE_MODE;
  } else data[managedModeKey] = MANAGED_RUTZ_TILE_MODE;
  return true;
}

function appClass() {
  if (BrowserApplication) return BrowserApplication;
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  BrowserApplication = class PropBrowserApplication extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "xjzl-diorama-props-browser",
      classes: ["xjzl-prop-browser"],
      window: { title: "立体道具", icon: "fa-solid fa-boxes-stacked", resizable: true },
      position: { width: 1080, height: 710 },
      actions: {
        changeProp: async function (_event, target) {
          const tile = this.selectedTiles[0];
          if (this.sceneId !== canvas.scene?.id || !sameTileTargets(this.selectedTiles, currentTileDocuments())) {
            ui.notifications.warn("图块选区已改变，请重新打开立体道具面板。");
            return;
          }
          try {
            await setPropState(tile, target.dataset.state);
            this.render({ force: true });
          } catch (error) { notifyError("切换道具状态失败。", error); }
        },
        chooseGroup: function (_event, target) { this.chooseGroup(target.dataset.groupId); },
        choosePreset: function (_event, target) { this.choosePreset(target.dataset.presetKey); },
        returnToProgrammaticDraft: function () { this.returnToProgrammaticDraft(); },
        apply: function () { this.apply().catch((error) => notifyError("应用立体外观失败。", error)); },
        place: function () { this.place().catch((error) => notifyError("启动立体道具摆放失败。", error)); },
        savePreset: function () { this.savePreset().catch((error) => notifyError("保存世界预设失败。", error)); },
        deletePreset: function () { this.deletePreset().catch((error) => notifyError("删除世界预设失败。", error)); }
      }
    };

    static PARTS = {
      browser: {
        // 保留模板的网格根节点；root:true 会将它展开到 .window-content 并丢掉布局容器。
        template: "modules/xjzl-diorama-props/templates/prop-browser.hbs",
        scrollable: ["", ".xjzl-prop-cards", ".xjzl-prop-picker-grid", ".xjzl-prop-inspector"]
      }
    };

    constructor(view) {
      super({});
      this.applying = false;
      this.groupChoices = new Map();
      this.rockSize = DEFAULT_ROCK_SIZE;
      this.refreshTargets(view);
    }

    refreshTargets(view, selectedTiles = currentTileDocuments(), sceneId = canvas.scene.id) {
      this.view = view;
      this.sceneId = sceneId;
      this.selectedTiles = selectedTiles;
      this.showAll = true;
      this.activeGroupId = null;
      this.search = "";
      this.selectedPresetKey = this.selectedTiles.length ? "" : `builtin:${DEFAULT_PRESET.id}`;
      this.programmaticDraft = null;
      this.draft = this.selectedTiles.length
        ? normalizeAppearance(readAppearance(this.selectedTiles[0]) ?? DEFAULT_APPEARANCE)
        : normalizeAppearance(DEFAULT_PRESET.appearance);
      this.enabled = this.selectedTiles.length ? this.selectedTiles.some((tile) => readAppearance(tile)) : true;
      this.reapplyRutz = false;
      this.status = "";
    }

    async _prepareContext(options) {
      const context = await super._prepareContext(options);
      const presets = allPresets();
      const preset = findPreset(this.selectedPresetKey, this.rockSize);
      const presetById = new Map(presets.filter((entry) => entry.isBuiltin).map((entry) => [entry.id, entry]));
      const groups = BUILTIN_GROUPS.map((group) => {
        const selected = this.activeGroupId === group.id;
        const entry = preset?.isBuiltin && group.presets.includes(preset.id)
          ? preset
          : presetById.get(this.groupChoices.get(group.id) ?? group.presets[0]);
        const image = entry.catalogImage ?? entry.topView;
        return { ...group, selected, image };
      });
      const selectedGroup = groups.find((group) => group.selected);
      const showAll = this.showAll || !selectedGroup;
      const ids = showAll ? groups.flatMap(group => group.presets) : selectedGroup.presets;
      const variants = ids.map(id => {
        const variant = presetById.get(id);
        return { ...variant, selected: preset?.isBuiltin && preset.id === id, pickerImage: variant.modelPreview ?? variant.catalogImage ?? variant.topView };
      });
      const rockSizes = preset?.isBuiltin && ROCK_PRESET_IDS.includes(preset.id)
        ? ROCK_SIZES.map((size) => ({ ...size, selected: this.rockSize === size.id }))
        : [];
      const footprint = preset?.isBuiltin ? defaultPlacementBounds({ col: 0, row: 0 }, preset) : null;
      const modelSize = preset?.glbAsset?.dimensions;
      const selectedTile = this.selectedTiles[0];
      const nativeSelection = !preset && Boolean(selectedTile) && this.selectedTiles.every(isRutzOwnedTile);
      const selectedModel = nativeSelection ? selectedTile.flags?.[RUTZ_MODULE_ID]?.model : null;
      const nativePreview = selectedModel && BUILTIN_PRESETS.find(entry => entry.glbAsset?.src === selectedModel);
      const isNativeModelPreset = Boolean(preset?.glbAsset || preset?.effect || nativeSelection);
      const hasProceduralAppearance = !isNativeModelPreset
        || Boolean(preset && preset.appearance.shape !== DEFAULT_APPEARANCE.shape);
      const rutzModeChanged = this.selectedTiles.some((tile) => {
        const moduleFlags = tile.flags?.[MODULE_ID];
        const managedMode = moduleFlags?._managedRutzDisplay?.managedValue;
        return managedMode === "3d" && tile.flags?.[RUTZ_MODULE_ID]?.show !== managedMode;
      });
      const previewTopView = preset?.topView || selectedTile?.texture?.src || "";
      const appearance = normalizeAppearance(this.draft);
      const house = !preset?.glbAsset && isHouseShape(appearance.shape) ? presetById.get(appearance.shape) : null;
      const compatibility = checkRutzCompatibility();
      return {
        ...context,
        groups,
        variants,
        rockSizes,
        showAll,
        search: this.search,
        catalogName: showAll ? "全部道具" : selectedGroup.name,
        builtinCount: presetById.size,
        placementFootprint: modelSize
          ? `原生 GLB · 实体 ${modelSize.width} × ${modelSize.depth} 格`
          : footprint ? `${footprint.width} × ${footprint.height} 格` : "",
        isNativeModelPreset,
        hasProceduralAppearance,
        nativeModelOnly: isNativeModelPreset && !hasProceduralAppearance,
        canReturnToProgrammaticDraft: Boolean(this.programmaticDraft),
        propActions: !preset && this.selectedTiles.length === 1 ? propActions(selectedTile) : [],
        appearanceEditHint: preset?.effect === "smoke"
          ? "单击炉火铁匠铺让烟从烟囱口冒出。Shift + 单击模型顶面可独立摆放。"
          : preset?.effect || (!preset && emitterKind(selectedTile)) ? "拖动可设置粒子范围，Shift + 单击可放在模型顶面。参数在图块设置中调整。" : preset?.glbAsset
          ? "单击自动叠放，Shift 强制贴地。双击已摆放的模型可调角度和颜色。"
          : nativeSelection ? "在「图块设置」调整模型，在「摆放方式」调色。" : "",
        customPresets: presets.filter((entry) => entry.kind === "custom").map((entry) => ({
          ...entry, selected: entry.key === this.selectedPresetKey, appearance: normalizeAppearance(entry.appearance)
        })),
        appearance,
        isHouse: Boolean(house),
        previewModel: preset?.modelPreview ?? nativePreview?.modelPreview ?? house?.modelPreview ?? "",
        previewHouse: house?.modelPreview ?? "",
        isSealedJar: appearance.shape === "sealed-jar",
        isStoneCoffin: appearance.shape === "stone-coffin",
        isBambooPlanter: appearance.shape === "bamboo-planter",
        isPlanter: ["bamboo-planter", "grass-planter", "flower-planter"].includes(appearance.shape),
        isFlowerPlanter: appearance.shape === "flower-planter",
        isStoneWell: appearance.shape === "stone-well",
        isStoneLantern: appearance.shape === "stone-lantern",
        isWoodenTrainingDummy: appearance.shape === "wooden-training-dummy",
        isGardenTree: isTreeShape(appearance.shape),
        isMountainPine: appearance.shape === "mountain-pine",
        isWeepingWillow: appearance.shape === "weeping-willow",
        isMountainBoulder: appearance.shape === "mountain-boulder",
        isWeatheredRockCluster: appearance.shape === "weathered-rock-cluster",
        previewShapeLabel: ({
          "sealed-jar": "陶坛三维形状示意",
          "stone-coffin": "石棺三维形状示意",
          "bamboo-planter": "竹盆栽三维形状示意",
          "grass-planter": "兰草盆栽三维形状示意",
          "flower-planter": "花卉盆栽三维形状示意",
          "stone-well": "石井口三维形状示意",
          "stone-lantern": "石灯笼三维形状示意",
          "wooden-training-dummy": "木人桩三维形状示意",
          "mountain-pine": "山松三维形状示意",
          "mountain-boulder": "山道巨石三维形状示意",
          "cherry-blossom-tree": "樱花树2三维形状示意",
          "weeping-willow": "垂柳三维形状示意",
          "weathered-rock-cluster": "风化岩簇三维形状示意"
        })[appearance.shape] ?? "箱体三维形状示意",
        enabled: this.enabled,
        rutzModeChanged,
        reapplyRutz: this.reapplyRutz,
        previewTopView: house ? appearance.topTexture : previewTopView,
        previewName: preset?.name || previewTileName(selectedTile) || "当前图块外观",
        hasSelection: this.selectedTiles.length > 0,
        selectedCount: this.selectedTiles.length,
        canPlace: preset?.kind === "builtin" && Boolean(preset.topView) && compatibility.compatible,
        canApply: hasProceduralAppearance && this.selectedTiles.length > 0 && !this.applying && compatibility.compatible,
        canDeletePreset: preset?.kind === "custom",
        compatible: compatibility.compatible,
        compatibilityMessage: compatibility.message,
        status: this.status
      };
    }

    async _onRender(context, options) {
      await super._onRender(context, options);
      this.element.classList.add("xjzl-prop-browser");
      this.filterCatalog(this.search);
      if (this._refreshPreview) {
        this.element.removeEventListener("input", this._refreshPreview);
        this.element.removeEventListener("change", this._refreshPreview);
      }
      this._refreshPreview = (event) => {
        if (event.target.matches('[name="catalogSearch"]')) {
          this.filterCatalog(event.target.value);
          return;
        }
        if (event.target.matches('select[name="rockSize"]')) {
          if (event.type === "change") {
            this.chooseRockSize(event.target.value);
          }
          return;
        }
        const appearance = this.readDraft();
        const model = this.element.querySelector(".xjzl-prop-model");
        model?.style.setProperty("--top-color", appearance.topColor);
        model?.style.setProperty("--side-color", appearance.sideColor);
      };
      this.element.addEventListener("input", this._refreshPreview);
      this.element.addEventListener("change", this._refreshPreview);
    }

    async _preClose(options) {
      await super._preClose(options);
      if (browserInstance === this) {
        browserInstance = null;
        cancelPropPlacement(this.view);
        setPropPanelButtonOn(false);
      }
    }

    readDraft() {
      const root = this.element;
      const read = (name) => root.querySelector(`[name="${name}"]`)?.value;
      const shapeField = root.querySelector('[name="shape"]');
      if (!shapeField) return this.draft;
      const enabledField = root.querySelector('[name="enabled"]');
      const reapplyField = root.querySelector('[name="reapplyRutz"]');
      if (enabledField) this.enabled = enabledField.checked;
      if (reapplyField) this.reapplyRutz = reapplyField.checked;
      this.draft = normalizeAppearance({
        enabled: true,
        shape: read("shape"),
        modelAspectRatio: read("modelAspectRatio"),
        footprintScale: read("footprintScale"),
        height: read("height"),
        bevel: read("bevel"),
        topColor: read("topColor") ?? this.draft?.topColor,
        sideColor: read("sideColor") ?? this.draft?.sideColor,
        topTexture: read("topTexture"),
        sideTexture: read("sideTexture")
      });
      return this.draft;
    }

    /** 卡片直接切换当前预览，原生模型可保留正在编辑的程序化草稿。 */
    choosePreset(key) {
      const preset = findPreset(key, this.rockSize);
      if (!preset) return;
      const editingProgrammaticAppearance = Boolean(this.element?.querySelector('[name="shape"]'));
      const currentDraft = editingProgrammaticAppearance ? this.readDraft() : this.draft;
      const returningToDraft = this.programmaticDraft?.key === key;
      let appearanceDraft;
      if (returningToDraft) {
        appearanceDraft = this.programmaticDraft.appearance;
        this.enabled = this.programmaticDraft.enabled;
        this.reapplyRutz = this.programmaticDraft.reapplyRutz;
        this.programmaticDraft = null;
      } else if (preset.preserveProgrammaticDraft) {
        appearanceDraft = currentDraft;
        if (editingProgrammaticAppearance) {
          this.programmaticDraft = {
            key: this.selectedPresetKey,
            appearance: currentDraft,
            enabled: this.enabled,
            reapplyRutz: this.reapplyRutz
          };
        }
      } else {
        appearanceDraft = normalizeAppearance(preset.appearance);
        this.programmaticDraft = null;
      }
      if (preset.isBuiltin) {
        const group = BUILTIN_GROUPS.find((entry) => entry.presets.includes(preset.id));
        this.groupChoices.set(group.id, preset.id);
        this.activeGroupId = group.id;
      } else {
        this.activeGroupId = null;
      }
      if (!preset.isBuiltin) this.showAll = true;
      this.selectedPresetKey = key;
      // 固定 GLB 不使用程序化外观；保留编辑中的草稿，避免应用/保存时写入 GLB 的贴图路径。
      this.draft = appearanceDraft;
      if (!preset.glbAsset && !preset.effect && !returningToDraft) this.enabled = true;
      this.status = "";
      this.render({ force: true });
    }

    /** 返回切换到原生 GLB 前暂存的程序化外观草稿。 */
    returnToProgrammaticDraft() {
      const savedDraft = this.programmaticDraft;
      if (!savedDraft) return;
      if (savedDraft.key) {
        this.choosePreset(savedDraft.key);
        return;
      }
      this.programmaticDraft = null;
      this.selectedPresetKey = "";
      this.draft = savedDraft.appearance;
      this.enabled = savedDraft.enabled;
      this.reapplyRutz = savedDraft.reapplyRutz;
      this.status = "";
      this.render({ force: true });
    }

    /** 在现有卡片上筛选，输入中文时不重绘表单或打断输入法。 */
    filterCatalog(value) {
      if (this.search !== value) this.element.querySelector(".xjzl-prop-picker-grid").scrollTop = 0;
      this.search = value;
      const query = value.trim().toLowerCase();
      let count = 0;
      for (const card of this.element.querySelectorAll(".xjzl-prop-picker-card")) {
        card.hidden = !card.textContent.toLowerCase().includes(query);
        if (!card.hidden) count++;
      }
      this.element.querySelector(".xjzl-prop-result-count").textContent = String(count);
      this.element.querySelector(".xjzl-prop-no-results").hidden = count > 0;
    }

    /** 只筛选目录分类；当前预览和草稿由具体款式卡片控制。 */
    chooseGroup(id) {
      const group = BUILTIN_GROUPS.find(entry => entry.id === id);
      if (!group && id !== "all") return;
      this.search = "";
      this.showAll = !group;
      this.activeGroupId = group?.id ?? null;
      const grid = this.element?.querySelector(".xjzl-prop-picker-grid");
      if (grid) grid.scrollTop = 0;
      this.render({ force: true });
    }

    chooseRockSize(size) {
      if (size === this.rockSize || !ROCK_SIZES.some((entry) => entry.id === size)) return;
      const preset = findPreset(this.selectedPresetKey, size);
      if (!preset?.isBuiltin || !ROCK_PRESET_IDS.includes(preset.id)) return;
      this.draft = { ...this.readDraft(), height: preset.appearance.height };
      this.rockSize = size;
      this.status = "";
      this.render({ force: true });
    }

    async apply() {
      if (this.applying) return;
      const compatibility = checkRutzCompatibility();
      if (!compatibility.compatible) {
        ui.notifications.error(`${compatibility.message} 未修改图块。`);
        return;
      }
      const selectedTiles = currentTileDocuments();
      if (this.sceneId !== canvas?.scene?.id || !sameTileTargets(this.selectedTiles, selectedTiles)) {
        this.refreshTargets(this.view, selectedTiles, canvas?.scene?.id ?? null);
        this.status = "场景或图块选区已变化，目标已同步；请确认目标后再次应用。";
        this.render({ force: true });
        return;
      }
      if (!this.selectedTiles.length) {
        ui.notifications.warn("请先在战术视图中选择一个或多个图块。");
        return;
      }
      const targets = [...this.selectedTiles];
      const appearance = this.readDraft();
      const enabled = this.enabled;
      const reapplyRutz = this.reapplyRutz;
      const operationSceneId = this.sceneId;
      this.applying = true;
      const applyButton = this.element?.querySelector('[data-action="apply"]');
      if (applyButton) {
        applyButton.disabled = true;
        applyButton.setAttribute("aria-busy", "true");
      }
      try {
        const { targetCount, skippedCount, enabled: appliedEnabled, preservedRutzMode } = await applyAppearanceToTileTargets({
          targets,
          appearance,
          enabled,
          reapplyRutz
        });
        // 操作期间若面板已切换到其他场景/选区，完成时不要覆盖新目标的界面状态。
        if (this.sceneId === operationSceneId && sameTileTargets(this.selectedTiles, targets)) {
          const skipNotice = skippedCount ? ` 已跳过 ${skippedCount} 个由 Rutz 管理的原生图块。` : "";
          this.status = appliedEnabled
            ? `已将立体外观写入 ${targetCount} 个图块。原有图片和摆放数据已保留。${preservedRutzMode ? " Rutz 的普通画布显示选择已保留；如需恢复默认仅 3D，请勾选重新接管后再应用。" : ""}${skipNotice}`
            : `已停用 ${targetCount} 个图块的立体外观。${skipNotice}`;
        }
      } finally {
        this.applying = false;
        const button = this.element?.querySelector('[data-action="apply"]');
        if (button) {
          button.removeAttribute("aria-busy");
          button.disabled = !this.selectedTiles.length || !checkRutzCompatibility().compatible;
        }
        if (this.rendered && this.element?.isConnected) this.render({ force: true });
      }
    }

    /** 完成面板关闭后交接画布输入，避免关闭清理取消刚启动的摆放。 */
    async place() {
      if (!checkRutzCompatibility().compatible) {
        ui.notifications.error(checkRutzCompatibility().message);
        return;
      }
      const preset = findPreset(this.selectedPresetKey, this.rockSize);
      if (preset?.kind !== "builtin" || !preset.topView) {
        ui.notifications.warn("新建图块需要带配套 2D 顶视图的内置预设。");
        return;
      }
      const appearance = this.readDraft();
      if (!preset.glbAsset && !preset.effect && !this.enabled) {
        ui.notifications.warn("新建立体图块需要启用立体外观。");
        return;
      }
      const view = this.view;
      // 进入摆放时跳过 Foundry 的收缩过渡，避免空面板遮挡画布。
      await this.close({ animate: false });
      armTilePlacement(view, preset, appearance);
    }

    async savePreset() {
      const compatibility = checkRutzCompatibility();
      if (!compatibility.compatible) {
        ui.notifications.warn(compatibility.message);
        return;
      }
      const appearance = this.readDraft();
      const enabled = this.enabled;
      const reapplyRutz = this.reapplyRutz;
      const operationPresetKey = this.selectedPresetKey;
      const operationTargets = [...this.selectedTiles];
      const operationSceneId = this.sceneId;
      const result = await foundry.applications.api.DialogV2.input({
        window: { title: "保存世界内立体外观预设" },
        content: '<form><div class="form-group"><label for="xjzl-preset-name">预设名称</label><input id="xjzl-preset-name" name="name" type="text" maxlength="48" required autofocus></div></form>',
        ok: { label: "保存预设" }
      });
      const name = String(result?.name ?? "").trim().slice(0, 48);
      if (!name) return;
      const presets = customPresets();
      const existing = presets.find((preset) => preset.name === name);
      const saved = { id: existing?.id ?? foundry.utils.randomID(), name, appearance };
      const updated = existing ? presets.map((preset) => preset.id === existing.id ? saved : preset) : [...presets, saved];
      await game.settings.set(MODULE_ID, CUSTOM_PRESETS_SETTING, updated);
      const sameEditingContext = this.selectedPresetKey === operationPresetKey
        && this.sceneId === operationSceneId
        && sameTileTargets(this.selectedTiles, operationTargets)
        && sameTileTargets(currentTileDocuments(), operationTargets);
      if (sameEditingContext) {
        const currentAppearance = this.element?.querySelector('[name="shape"]') ? this.readDraft() : this.draft;
        const appearanceChangedDuringSave = JSON.stringify(currentAppearance) !== JSON.stringify(appearance);
        const enabledChangedDuringSave = this.enabled !== enabled;
        const reapplyChangedDuringSave = this.reapplyRutz !== reapplyRutz;
        this.selectedPresetKey = `custom:${saved.id}`;
        this.draft = appearanceChangedDuringSave ? currentAppearance : appearance;
        this.enabled = enabledChangedDuringSave ? this.enabled : true;
        this.reapplyRutz = reapplyChangedDuringSave ? this.reapplyRutz : reapplyRutz;
      }
      this.status = `已保存“${name}”到当前世界。`;
      this.render({ force: true });
    }

    async deletePreset() {
      const compatibility = checkRutzCompatibility();
      if (!compatibility.compatible) {
        ui.notifications.warn(compatibility.message);
        return;
      }
      const preset = findPreset(this.selectedPresetKey);
      if (!preset || preset.kind !== "custom") return;
      const confirmed = await foundry.applications.api.DialogV2.confirm({
        window: { title: "删除自定义外观预设" },
        content: `<p>删除世界预设“${escapeHtml(preset.name)}”？已应用到图块的外观不会改变。</p>`,
        yes: { label: "删除预设" }
      });
      if (!confirmed) return;
      await game.settings.set(MODULE_ID, CUSTOM_PRESETS_SETTING, customPresets().filter((entry) => entry.id !== preset.id));
      this.selectedPresetKey = "";
      this.status = `已删除“${preset.name}”。`;
      this.render({ force: true });
    }
  };
  return BrowserApplication;
}

/** 从 Rutz 战术视图打开道具目录；当前选中的原生 Tile 会作为编辑目标。 */
export function openPropBrowser(view) {
  if (!game.user?.isGM) {
    ui.notifications.warn("只有 GM 可以管理立体道具。");
    return false;
  }
  if (!view?.root?.isConnected || !checkRutzCompatibility().compatible) {
    ui.notifications.warn("立体道具目录需要已打开的兼容版 Rutz 战术视图。");
    return false;
  }
  if (browserInstance?.rendered) {
    const selectedTiles = currentTileDocuments();
    const sceneId = canvas.scene.id;
    if (browserInstance.view !== view || browserInstance.sceneId !== sceneId || !sameTileTargets(browserInstance.selectedTiles, selectedTiles)) {
      browserInstance.refreshTargets(view, selectedTiles, sceneId);
      browserInstance.render({ force: true });
      setPropPanelButtonOn(true);
      return true;
    }
    browserInstance.bringToFront();
    setPropPanelButtonOn(true);
    return true;
  }
  browserInstance = new (appClass())(view);
  browserInstance.render({ force: true });
  setPropPanelButtonOn(true);
  return true;
}

/** 由 Rutz 面板关闭工具时关闭道具目录并取消未完成的摆放。 */
export function closePropBrowser(view = null) {
  const app = browserInstance;
  if (app && (!view || app.view === view)) app.close();
  cancelPropPlacement(view);
  setPropPanelButtonOn(false);
}

/** 在当前场景和楼层启动一次摆放，结束时统一释放虚影及输入监听。 */
function armTilePlacement(view, preset, appearance) {
  cancelPropPlacement();
  const sceneId = canvas?.scene?.id ?? null;
  const levelId = canvas?.level?.id ?? null;
  if (!view?.canvas?.isConnected || !sceneId) {
    ui.notifications.warn("战术视图已关闭或场景已切换，请重新打开立体道具面板。");
    return;
  }
  const clickBounds = defaultPlacementBounds({ col: 0, row: 0 }, preset);
  const clickFootprint = `${clickBounds.width} × ${clickBounds.height}`;
  const fixedModel = preset.glbAsset ?? null;
  const clickInstruction = preset.effect === "smoke" ? "单击炉火铁匠铺可直接附着到烟囱，拖动可独立摆放" : fixedModel
    ? `单击按模型默认尺寸 ${fixedModel.dimensions.width} × ${fixedModel.dimensions.depth} 格摆放`
    : `单击按预设占地 ${clickFootprint} 格摆放${preset.effect ? "，拖动可自定范围" : ""}`;
  const state = { view, sceneId, levelId, preset, cleanup: null, mapWaitNotified: false, drag: null, rangeElement: null };
  const banner = document.createElement("div");
  banner.className = "xjzl-prop-placement";
  const message = document.createElement("span");
  const instruction = `摆放「${preset.name}」：${clickInstruction}。${preset.effect ? "Shift + 单击模型顶面可叠放。" : "自动叠放，按住 Shift 强制贴地。"}`;
  message.textContent = placementMapIsReady(view, sceneId, levelId, canvas.scene)
    ? instruction : "等待 Rutz 加载当前楼层地图；地图就绪后再单击摆放。";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "取消";
  const rangeElement = document.createElement("div");
  rangeElement.className = "xjzl-prop-placement-range";
  rangeElement.hidden = true;
  state.rangeElement = rangeElement;
  view.root.append(rangeElement);
  banner.append(message, cancel);
  view.root.append(banner);

  const documentContextIsCurrent = () => view.root?.isConnected
    && view.canvas?.isConnected
    && !view.paused
    && (!game.modules?.get?.(RUTZ_MODULE_ID)?.api?.view || game.modules.get(RUTZ_MODULE_ID).api.view === view)
    && canvas?.scene?.id === state.sceneId
    && (canvas?.level?.id ?? null) === state.levelId;
  const api = game.modules?.get?.(RUTZ_MODULE_ID)?.api;
  let lastPointer = null;
  let cameraFrame = null;
  let lastMatrix = null;
  let ghostKey = null;
  const warnPreview = error => {
    if (!state.previewWarned) console.warn(`${MODULE_ID} | 无法显示摆放虚影。`, error);
    state.previewWarned = true;
  };
  // 只在落点或尺寸变化时刷新。原生接口失效时仍允许按原流程框选和提交。
  const showGhost = (bounds, surface = null) => {
    if (preset.effect || (fixedModel && typeof api?.setGhostModel !== "function")) return;
    const key = !bounds ? null : surface ? [surface.x, surface.y, surface.liftFt].join(",")
      : [bounds.left, bounds.top, bounds.width, bounds.height].join(",");
    if (key === ghostKey) return;
    try {
      const data = bounds && placementData(preset, appearance, bounds, surface);
      if (fixedModel) {
        api.setGhostModel(data ? {
          src: fixedModel.src, x: data.x, y: data.y, w: data.width, h: data.height,
          rot: 0, lift: surface?.liftFt ?? 0
        } : null);
      } else {
        state.ghostTile = data ? { ...data, id: "#placement", alpha: 0.55 } : null;
      }
      ghostKey = key;
      if (Number.isFinite(view.renderer?.version)) view.renderer.version++;
    } catch (error) {
      warnPreview(error);
      if (bounds && ghostKey) showGhost(null);
    }
  };
  const clearPreview = () => {
    lastPointer = null;
    if (cameraFrame !== null) window.cancelAnimationFrame(cameraFrame);
    cameraFrame = null;
    rangeElement.hidden = true;
    showGhost(null);
  };
  const pickSurface = event => {
    if (view.renderer?.opts?.models === "off" && !surfacePicker) return null;
    const dims = fixedModel?.dimensions;
    const surface = surfacePicker ? surfacePicker(view, event, preset)
      : api?.surfaceSpot?.(event, dims ? { w: dims.width, h: dims.depth, rot: 0 } : null);
    return surface && [surface.x, surface.y, surface.liftFt].every(Number.isFinite) ? surface : null;
  };
  // 普通道具优先落在朝上的表面，Shift 穿过模型和立牌拾取地形。
  const resolveSpot = event => {
    const surface = (preset.effect ? event.shiftKey : !event.shiftKey) ? pickSurface(event) : null;
    const hit = surface || (preset.effect && event.shiftKey) ? null
      : (preset.effect ? pickPlacementStart : pickPlacementGround)(view, event.clientX, event.clientY);
    return { surface, hit };
  };
  // Rutz 拾取使用最近一次绘制的镜头。键盘平移和缩放不会产生 pointermove。
  const watchCamera = () => {
    cameraFrame = null;
    if (!documentContextIsCurrent()) return cleanup();
    if (!placementMapIsReady(view, sceneId, levelId, canvas.scene)) return clearPreview();
    const matrix = view.renderer._lastCam?.vp;
    if (!lastPointer || !matrix) return;
    cameraFrame = window.requestAnimationFrame(watchCamera);
    if (!matrix.some((value, i) => value !== lastMatrix[i])) return;
    lastMatrix = matrix;
    if (!state.drag) return previewHover(lastPointer);
    // 单击锁定按下时的落点，拖出范围后只重新拾取终点。
    if (state.drag.moved) updateDragPreview(lastPointer);
    else if (!state.drag.surface && !state.drag.chimney) {
      updatePlacementRangePreview(state, defaultPlacementBounds(state.drag.start, preset));
    }
  };
  const trackPointer = event => {
    lastPointer = event;
    lastMatrix = view.renderer._lastCam?.vp;
    if (lastMatrix && cameraFrame === null) cameraFrame = window.requestAnimationFrame(watchCamera);
  };
  const previewHover = event => {
    if (preset.effect || state.drag) return;
    if (event.target !== view.canvas || !documentContextIsCurrent()
        || !placementMapIsReady(view, sceneId, levelId, canvas.scene)) return clearPreview();
    trackPointer(event);
    try {
      const { surface, hit } = resolveSpot(event);
      showGhost(placementBounds(preset, hit, hit, false, surface), surface);
    } catch (error) {
      clearPreview();
      warnPreview(error);
    }
  };
  const onPointerLeave = event => {
    if (event.target === view.canvas) clearPreview();
  };
  const cleanup = () => {
    clearPreview();
    const pointerId = state.drag?.pointerId;
    if (pointerId != null && view.canvas.hasPointerCapture?.(pointerId)) {
      try {
        view.canvas.releasePointerCapture(pointerId);
      } catch (error) {
        console.warn(`${MODULE_ID} | 无法释放范围拖动指针捕获。`, error);
      }
    }
    window.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("pointermove", onPointerMove, true);
    window.removeEventListener("pointerleave", onPointerLeave, true);
    window.removeEventListener("blur", clearPreview);
    window.removeEventListener("keyup", onKeyDown, true);
    window.removeEventListener("pointerup", onPointerUp, true);
    window.removeEventListener("pointercancel", onPointerCancel, true);
    if (state.releaseKeyClaim) {
      state.releaseKeyClaim();
      state.releaseKeyClaim = null;
    } else window.removeEventListener("keydown", onKeyDown, true);
    cancel.removeEventListener("click", cleanup);
    rangeElement.remove();
    banner.remove();
    if (placementState === state) placementState = null;
    setPropPanelButtonOn(false);
  };
  state.cleanup = cleanup;
  const onKeyDown = (event) => {
    if (event.key === "Shift" && lastPointer && !state.drag && !event.repeat) {
      const { target, clientX, clientY } = lastPointer;
      previewHover({ target, clientX, clientY, shiftKey: event.shiftKey });
    }
    if (event.type !== "keydown" || (event.code !== "Escape" && event.key !== "Escape") || placementState !== state) return false;
    event.preventDefault();
    if (!state.usesKeyClaim) event.stopImmediatePropagation();
    cleanup();
    return true;
  };
  const onPointerDown = (event) => {
    const target = event.target;
    const targetCanvas = view.canvas;
    if (!targetCanvas || !(target === targetCanvas || targetCanvas.contains(target)) || target.closest?.(".rdio-panel")) return;
    if (event.button === 2) {
      event.preventDefault();
      event.stopImmediatePropagation();
      cleanup();
      return;
    }
    if (event.button !== 0) return;
    if (!documentContextIsCurrent()) {
      cleanup();
      ui.notifications.warn("场景或楼层已切换，已取消旧场景的摆放操作。");
      return;
    }
    if (!placementMapIsReady(view, state.sceneId, state.levelId, canvas.scene)) {
      clearPreview();
      message.textContent = `等待 Rutz 加载当前楼层地图；地图就绪后再单击摆放。`;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!state.mapWaitNotified) {
        ui.notifications.warn("Rutz 当前楼层地图尚未就绪，已忽略这次点击；加载完成后请再次点击。");
        state.mapWaitNotified = true;
      }
      return;
    }
    // 摆放期间的画布指针手势均由本监听消费，避免无效命中继续触发 XJZL/Rutz 原生手势。
    event.preventDefault();
    event.stopImmediatePropagation();
    let chimney = null;
    let spot;
    try {
      spot = resolveSpot(event);
    } catch (error) {
      clearPreview();
      notifyError("摆放位置拾取失败。", error);
      return;
    }
    const { surface, hit } = spot;
    if (preset.effect && event.shiftKey && !surface) {
      clearPreview();
      ui.notifications.warn("请单击模型顶面，或松开 Shift 在地面摆放。");
      return;
    }
    if (!event.shiftKey && preset.effect === "smoke" && view.renderer?.opts?.models !== "off") {
      try {
        const model = placementPicker?.(view, event);
        const tile = model && canvas.scene.tiles?.get?.(model.id);
        if (hasChimney(tile) && !tile.hidden) chimney = tile;
      } catch (error) {
        notifyError("烟囱拾取失败，未修改建筑。", error);
        return;
      }
    }
    const start = chimney || surface ? pickPlacementGround(view, event.clientX, event.clientY) : hit;
    if (!chimney && !surface && start?.type !== "cell") {
      clearPreview();
      ui.notifications.warn("请在地形或模型顶面单击，按 Escape 可取消。");
      return;
    }
    trackPointer(event);
    state.drag = {
      pointerId: event.pointerId,
      chimney,
      surface,
      start,
      startX: event.clientX,
      startY: event.clientY,
      moved: false
    };
    try {
      targetCanvas.setPointerCapture?.(event.pointerId);
    } catch (error) {
      console.warn(`${MODULE_ID} | 无法捕获范围拖动指针，将继续监听窗口事件。`, error);
    }
    message.textContent = instruction;
    const bounds = placementBounds(preset, start, start, false, surface);
    showGhost(bounds, surface);
    if (chimney) message.textContent = "松开后为铁匠铺烟囱添加青烟，拖动则改为地面范围。";
    else if (surface) message.textContent = "松开后按模型表面标高摆放。";
    else updatePlacementRangePreview(state, bounds);
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("pointercancel", onPointerCancel, true);
  };
  const onPointerMove = (event) => {
    if (!state.drag) return previewHover(event);
    if (event.pointerId !== state.drag.pointerId) return;
    if (!documentContextIsCurrent()) {
      cleanup();
      ui.notifications.warn("场景或楼层已切换，已取消旧场景的摆放操作。");
      return;
    }
    if (!placementMapIsReady(view, state.sceneId, state.levelId, canvas.scene)) {
      clearPreview();
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!preset.effect) return;
    if (!state.drag.moved && Math.hypot(event.clientX - state.drag.startX, event.clientY - state.drag.startY) <= 6) return;
    state.drag.moved = true;
    trackPointer(event);
    updateDragPreview(event);
  };
  const updateDragPreview = event => {
    const hit = pickPlacementGround(view, event.clientX, event.clientY);
    const bounds = placementBounds(preset, state.drag.start, hit, true, null);
    if (!bounds) {
      rangeElement.hidden = true;
      return showGhost(null);
    }
    showGhost(bounds);
    updatePlacementRangePreview(state, bounds);
    message.textContent = `占地范围：${bounds.width} × ${bounds.height} 格；松开鼠标打开原生图块配置。`;
  };
  const onPointerUp = async (event) => {
    if (!state.drag || event.pointerId !== state.drag.pointerId) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!documentContextIsCurrent()) {
      cleanup();
      ui.notifications.warn("场景或楼层已切换，已取消旧场景的摆放操作。");
      return;
    }
    if (!placementMapIsReady(view, state.sceneId, state.levelId, canvas.scene)) {
      state.drag = null;
      clearPreview();
      message.textContent = "等待 Rutz 加载当前楼层地图；地图就绪后再单击摆放。";
      ui.notifications.warn("Rutz 当前楼层地图尚未就绪，已取消这次范围选择；加载完成后请重新操作。");
      return;
    }
    const moved = Boolean(preset.effect) && (state.drag.moved || Math.hypot(event.clientX - state.drag.startX, event.clientY - state.drag.startY) > 6);
    const chimney = state.drag.chimney;
    if (!moved && chimney) {
      cleanup();
      try {
        if (canvas.scene.tiles.get(chimney.id) !== chimney) return;
        if (await attachChimneySmoke(chimney)) ui.notifications.info("青烟已附着到铁匠铺烟囱，可在铁匠铺的图块设置中调整。");
        else ui.notifications.warn("未更改现有特效，请在铁匠铺的图块设置中选择香炉青烟。");
      } catch (error) {
        notifyError("无法给铁匠铺添加青烟。", error);
      }
      return;
    }
    const surface = !moved && state.drag.surface;
    const end = moved ? pickPlacementGround(view, event.clientX, event.clientY) : state.drag.start;
    const bounds = placementBounds(preset, state.drag.start, end, moved, surface);
    if (!bounds) {
      state.drag = null;
      clearPreview();
      message.textContent = instruction;
      ui.notifications.warn("请在地面格子上松开鼠标以完成摆放范围选择。");
      return;
    }
    cleanup();
    try {
      const createData = placementData(preset, appearance, bounds, surface);
      if (typeof canvas.tiles?._createPreview !== "function") {
        throw new Error("本机 Foundry TilesLayer._createPreview 接口不可用，未创建图块。");
      }
      await canvas.tiles._createPreview(createData, {
        renderSheet: true,
        top: 72,
        left: Math.max(8, Math.min(window.innerWidth - 500, Math.round(window.innerWidth * 0.55)))
      });
    } catch (error) {
      notifyError("原生图块预览未能打开，未提交新图块。", error);
    }
  };
  const onPointerCancel = (event) => {
    if (!state.drag || event.pointerId !== state.drag.pointerId) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    state.drag = null;
    clearPreview();
    message.textContent = instruction;
  };
  cancel.addEventListener("click", cleanup);
  // 在 window 捕获阶段先于 XJZL/Rutz 的画布放置监听接管该次点击。
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("pointermove", onPointerMove, true);
  window.addEventListener("pointerleave", onPointerLeave, true);
  window.addEventListener("blur", clearPreview);
  placementState = state;
  const claimKeys = game.modules?.get?.(RUTZ_MODULE_ID)?.api?.claimKeys;
  const releaseKeyClaim = typeof claimKeys === "function" ? claimKeys(onKeyDown) : null;
  if (typeof releaseKeyClaim === "function") {
    state.releaseKeyClaim = releaseKeyClaim;
    state.usesKeyClaim = true;
  } else {
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyDown, true);
  }
  setPropPanelButtonOn(true);
}

/** Rutz 关闭视图时清理一次性摆放监听。 */
export function cancelPropPlacement(view = null) {
  if (!placementState || (view && placementState.view !== view)) return;
  placementState.cleanup();
}

let menuPreview = null;

/** 仅向当前场景提供菜单草稿，不改动 Tile 文档。 */
export function tileMenuPreview(id) {
  return menuPreview && menuPreview.scene === canvas.scene ? menuPreview.values.get(id) : null;
}

/** 仅替换当前场景的渲染输入，保留 Rutz 每帧提供的位移、调色和其他模型数据。 */
export function previewMenuModels(models, boards = []) {
  if (!menuPreview || menuPreview.scene !== canvas.scene) return models;
  const result = [];
  const candidates = [...models];
  const size = Number(canvas.dimensions?.size);
  const api = game.modules?.get?.(RUTZ_MODULE_ID)?.api;
  const renderer = api?.view?.renderer;
  const floorValue = api?.viewFloor?.(canvas.scene)?.bottom;
  const floor = Number.isFinite(floorValue) ? floorValue : 0;
  const ftPer = Number(renderer?.opts?.ftPerLevel) || 5;
  const step = Number(renderer?.opts?.heightStep) || 1;
  const sceneFlags = canvas.scene?.flags?.[RUTZ_MODULE_ID] ?? {};
  let modelsEnabled = true;
  try { modelsEnabled = game.settings.get(RUTZ_MODULE_ID, "models") !== "off"; } catch { /* Rutz 默认开启模型 */ }

  // Only 2D GLBs are omitted from Rutz's model list by design. Match its scene, floor and visibility filters before
  // creating a temporary base record. Every placement mode then follows the same conversion path below.
  for (const [id, edit] of menuPreview.values) {
    const { tile, mode, hidden, show } = edit;
    const flags = tile.flags?.[RUTZ_MODULE_ID];
    if (!flags?.model || flags.tileMode !== "model" || flags.show !== "2d" || hidden
      || candidates.some(model => model.id === id) || !modelsEnabled
      || sceneFlags.viewTiles === "none" || (!sceneFlags.viewTiles && sceneFlags.hideTiles)
      || (tile.hidden && !game.user?.isGM) || Number(tile.alpha ?? 1) <= .02 || !(size > 0)) continue;
    const levels = tile.levels;
    const levelCount = canvas.scene?.levels?.size ?? 0;
    const levelId = api?.viewFloor?.(canvas.scene)?.levelId ?? canvas.level?.id;
    const levelCountForTile = levels?.size ?? levels?.length ?? 0;
    if (levelCount >= 2 && levelId && levelCountForTile
      && !(typeof levels.has === "function" ? levels.has(levelId) : Array.from(levels).includes(levelId))) continue;
    if (show !== "3d" && canvas.tiles?.get?.(id)?.visible === false) continue;
    const x0 = Math.floor(Number(canvas.dimensions.sceneX) / size + 1e-6) * size;
    const z0 = Math.floor(Number(canvas.dimensions.sceneY) / size + 1e-6) * size;
    const anchorX = Number(tile.anchorX ?? tile.texture?.anchorX ?? .5);
    const anchorY = Number(tile.anchorY ?? tile.texture?.anchorY ?? .5);
    const angle = (Number(tile.rotation) || 0) * Math.PI / 180;
    const dx = (.5 - anchorX) * tile.width, dy = (.5 - anchorY) * tile.height;
    const cx = tile.x + dx * Math.cos(angle) - dy * Math.sin(angle);
    const cy = tile.y + dx * Math.sin(angle) + dy * Math.cos(angle);
    const x = (cx - x0) / size, z = (cy - z0) / size;
    if (renderer?._visActive?.()
      && Math.max(renderer.visAt(x, z), renderer.visAt(x - .3, z - .3), renderer.visAt(x + .3, z + .3)) < .35
      && (renderer.memAt?.(x, z) ?? 0) < .4) continue;
    candidates.push({
      id, src: flags.model, x, z, w: Math.abs(tile.width) / size, h: Math.abs(tile.height) / size,
      rot: Number(tile.rotation) || 0, alpha: Number(tile.alpha ?? 1),
      lift: Math.max(0, Number(tile.elevation) - floor) / ftPer * step,
      free: flags.freeHeight === true,
      roll: Number(flags.roll) || 0,
      tilt: flags.tilt ? [Number(flags.tilt.x) || 0, Number(flags.tilt.z) || 0] : null,
      tint: null, look: flags.look ?? null, skin: flags.skin ?? null,
      tall: Number(flags.tall) > 0 ? Number(flags.tall) : 1
    });
  }
  for (const model of candidates) {
    const edit = tileMenuPreview(model.id);
    if (!edit) { result.push(model); continue; }
    if (edit.hidden) continue;
    const { tile, scale, mode, spin } = edit;
    const rot = edit.rotation ?? model.rot;
    const w = edit.width ?? model.w * scale, h = edit.height ?? model.h * scale;
    const next = { ...model, w, h, rot, tilt: edit.tilt ?? model.tilt };
    if (mode === "model" || !tile.texture?.src) { result.push(next); continue; }
    const { src, scaleX = 1, scaleY = 1 } = tile.texture;
    const width = w * Math.abs(scaleX), height = h * Math.abs(scaleY);
    if (mode === "panel" || mode === "upright") {
      const panel = mode === "panel";
      const turns = (spin + (panel ? 0 : Math.round(rot / 90)) + 4) % 4;
      boards.push({
        id: "tile:" + model.id, prop: true, src, name: "", label: "", play: true,
        x: model.x, z: model.z, w: Math.max(.5, Math.min(width, height)), mapW: w, mapH: h,
        mapRot: rot, panel: panel ? rot * Math.PI / 180 : null, propTurns: turns,
        propH: turns % 2 ? width : height, flip: scaleX < 0, lift: model.lift,
        alpha: model.alpha, tint: model.tint, color: [0, 0, 0], targets: [], targetBy: [],
        center: !panel && tile.flags[RUTZ_MODULE_ID].standCenter, free: model.free
      });
      continue;
    }
    // 平铺图由 Rutz 持久合成到地图，编辑时用薄贴片预览，避免重烘整张地图。
    if (!mode && tile.elevation >= (canvas.level?.elevation?.top ?? Infinity)) continue;
    const deck = mode === "deck";
    const thick = deck ? Math.min(2, Math.max(.02, Number(tile.flags[RUTZ_MODULE_ID].deckThick) || .15)) : .002;
    const flip = (scaleX < 0 ? "x" : "") + (scaleY < 0 ? "y" : "");
    result.push({ id: model.id, src: "deck:" + (flip ? "~" + flip + "|" : "") + src,
      x: model.x, z: model.z, w: width, h: height, rot, deck: true, thick, free: deck,
      lift: deck ? ((Number(tile.elevation) - floor) / ftPer) * step - thick : 0, alpha: model.alpha, tint: model.tint });
  }
  return result;
}

/** 同步 Rutz 菜单的尺寸、方向与显示方式，为 GLB 补充倾角编辑。 */
function configurePropMenuPreview(tiles) {
  const tile = tiles[0];
  const flags = tile?.flags?.[RUTZ_MODULE_ID] ?? {};
  const hasModel = flags?.tileMode === "model" && flags.model;
  if (!game.user?.isGM || (!hasModel && !readAppearance(tile))) return;
  const previous = document.querySelector(".rdio-tiledrop");
  // Rutz 在 window 捕获阶段拦截 Enter，必须先登记，等菜单实际关闭再保存。
  const controller = new AbortController();
  let panel;
  let confirmed = false;
  window.addEventListener("keydown", event => {
    if (panel?.isConnected && !event.defaultPrevented) confirmed = event.key === "Enter";
  }, { capture: true, signal: controller.signal });
  queueMicrotask(() => {
    panel = document.querySelector(".rdio-tiledrop");
    const turns = panel?.querySelector(".turns");
    const apply = panel?.querySelector('[data-a="go"]');
    if (!turns || !apply || panel === previous) {
      controller.abort();
      return;
    }
    const yaw = turns.querySelector?.(".deg input");
    const controls = document.createElement("div");
    controls.hidden = !hasModel;
    turns.after(controls);
    const normalize = value => Math.round((((value % 360) + 540) % 360 - 180) * 10) / 10;
    const angles = data => ({
      x: Number(data.tilt?.x) || 0,
      z: data.tilt ? Number(data.tilt.z) || 0 : Math.round((Number(data.roll) || 0) / 90) * 90
    });
    const initial = angles(flags);
    const inputs = {};
    for (const [axis, label] of [["x", "前后倾斜"], ["z", "侧向旋转"]]) {
      const row = document.createElement("div");
      row.className = "turns";
      row.innerHTML = `<span>${label}</span>
        <button type="button" title="减少 15°">−</button>
        <button type="button" title="归零">0°</button>
        <button type="button" title="增加 15°">+</button>
        <label class="deg"><input type="number" aria-label="${label}" step="any">°</label>`;
      const input = inputs[axis] = row.querySelector("input");
      input.value = String(normalize(initial[axis]));
      input.addEventListener("input", () => preview());
      row.querySelectorAll("button").forEach((button, index) => {
        button.addEventListener("click", event => {
          event.stopPropagation();
          input.value = String(index === 1 ? 0 : normalize(Number(input.value) + (index - 1) * 15));
          preview();
        });
      });
      controls.append(row);
    }
    let mode = hasModel ? "model" : MANAGED_RUTZ_TILE_MODE, spin = Number(flags.picTurns) || 0;
    let rotation, scale = 1, show = flags.show || (flags.tileMode ? "both" : "2d"), hidden = show === "2d";
    const longSide = Math.max(Math.abs(tile.width), Math.abs(tile.height)) / canvas.dimensions?.size;
    yaw?.addEventListener("input", () => {
      if (Number.isFinite(yaw.valueAsNumber)) rotation = yaw.valueAsNumber;
      preview();
    });
    panel.addEventListener("click", event => {
      const data = event.target.closest?.("button")?.dataset;
      if (!data) return;
      if (data.r !== undefined) rotation = Number(data.r);
      else if (data.m !== undefined && hasModel) mode = data.m;
      else if (data.v !== undefined) { show = data.v; hidden = show === "2d"; }
      else if (data.s !== undefined) spin = (spin + Number(data.s) + 4) % 4;
      else if (data.z !== undefined && tiles.length === 1 && longSide > 0) {
        // 原生尺寸标签只显示两位小数，用长边步进计算，避免窄边反复缩放后失真。
        const direction = Number(data.z);
        const length = longSide * scale;
        const unit = length + .01 * direction < 2 ? .5 : 1;
        scale = Math.min(60, Math.max(.5, (Math.round(length / unit) + direction) * unit)) / longSide;
      } else return;
      controls.hidden = mode !== "model";
      preview();
    });
    const overflow = panel.getBoundingClientRect().bottom - window.innerHeight + 8;
    if (overflow > 0) panel.style.top = Math.max(8, panel.offsetTop - overflow) + "px";

    // 原菜单的返回值不包含倾角。多选时仅同步改过的轴，保留各模型另一轴的角度。
    const readTilts = () => {
      const values = new Map();
      if (controls.hidden || canvas.scene !== tile.parent) return values;
      const changes = {};
      for (const [axis, input] of Object.entries(inputs)) {
        if (!Number.isFinite(input.valueAsNumber)) continue;
        const value = normalize(input.valueAsNumber);
        if (value !== normalize(initial[axis])) changes[axis] = value;
      }
      if (!Object.keys(changes).length) return values;
      for (const t of tiles) {
        const data = t.flags?.[RUTZ_MODULE_ID];
        if (data?.model) values.set(t.id, { ...angles(data), ...changes });
      }
      return values;
    };
    const draft = { scene: tile.parent, values: new Map() };
    const preview = () => {
      draft.values.clear();
      const tilts = readTilts();
      for (const target of tiles) {
        const tilt = tilts.get(target.id);
        const turned = rotation != null && normalize(rotation) !== normalize(tile.rotation ?? 0);
        const sourceSize = Number(canvas.dimensions?.size) || 1;
        draft.values.set(target.id, { tile: target, mode, spin, show, hidden, scale,
          width: Math.abs(target.width) / sourceSize * scale,
          height: Math.abs(target.height) / sourceSize * scale,
          rotation: turned ? rotation : undefined, tilt: tilt && [tilt.x, tilt.z] });
      }
      menuPreview = draft;
    };
    const finish = async () => {
      try {
        if (!confirmed) return;
        const updates = Array.from(readTilts(), ([_id, tilt]) => ({
          _id, [`flags.${RUTZ_MODULE_ID}.tilt`]: tilt
        }));
        if (updates.length) await tile.parent.updateEmbeddedDocuments("Tile", updates);
      } catch (error) {
        notifyError("模型倾角保存失败。", error);
      } finally {
        // 等写入完成再撤下预览，避免闪回旧角度或清除新菜单的草稿。
        if (menuPreview === draft) menuPreview = null;
      }
    };
    // 按钮事件与 Rutz 面板的冒泡回调之间可能执行微任务，以实际移除菜单为准。
    apply.addEventListener("click", () => { confirmed = true; });
    const observer = new MutationObserver(() => {
      if (panel.isConnected) return;
      observer.disconnect();
      controller.abort();
      void finish();
    });
    observer.observe(panel.parentElement, { childList: true });
  });
}

let surfacePicker, placementPicker;

/** 注册预设与图块配置，由适配层提供跨模型的表面拾取。 */
export function installPropBrowser(pickSurface, pickHit) {
  placementPicker = pickHit;
  surfacePicker = pickSurface;
  Hooks.on("renderTileConfig", configurePropTileConfig);
  Hooks.on("rutzDioramaTileMenu", configurePropMenuPreview);
  // preUpdateTile 将 false 视为取消信号；这里仅执行模式修正，不透传辅助函数结果。
  Hooks.on("preUpdateTile", (tile, updateData) => {
    enforceManagedPropTileMode(tile, updateData);
  });
  Hooks.on("canvasTearDown", () => cancelPropPlacement());
  Hooks.once("init", () => {
    if (!game.settings.settings.has(`${MODULE_ID}.${CUSTOM_PRESETS_SETTING}`)) {
      game.settings.register(MODULE_ID, CUSTOM_PRESETS_SETTING, {
        name: "立体道具自定义预设",
        scope: "world",
        config: false,
        type: Array,
        default: []
      });
    }
  });
}
