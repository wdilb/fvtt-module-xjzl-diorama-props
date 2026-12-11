import { MODULE_ID } from "../props/props-data.mjs";
import { sceneHasMultipleLevels } from "./diorama-view-state.mjs";

const RUTZ_MODULE_ID = "rutz-diorama";

export const ACTION_SLOTS = Object.freeze(["attack", "cast", "hit", "ultimate"]);
export const ACTION_PRIORITY = Object.freeze({
  idle: 0,
  hit: 2,
  cast: 3,
  attack: 3,
  ultimate: 4
});
export const DEFAULT_IMAGE_DURATIONS = Object.freeze({
  attack: 520,
  cast: 750,
  hit: 480,
  ultimate: 1800
});
export const FALLBACK_VIDEO_MAX_DURATIONS = Object.freeze({
  attack: 2500,
  cast: 3000,
  hit: 2000,
  ultimate: 6000
});
export const DEFAULT_LUNGE_DURATION_MS = 380;
export const ACTION_SCALE_MIN = 0.5;
export const ACTION_SCALE_MAX = 2.5;
export const ACTION_TIME_MAX = 60;
export const ACTION_RATE_MIN = 0.25;
export const ACTION_RATE_MAX = 4;
export const ACTION_DURATION_MIN = 120;
export const ACTION_DURATION_MAX = 10000;
export const ACTION_SHEET_GRID_MIN = 1;
export const ACTION_SHEET_GRID_MAX = 16;
export const ACTION_SHEET_FPS_MIN = 1;
export const ACTION_SHEET_FPS_MAX = 60;
export const DEFAULT_SHEET_FPS = 12;
export const ULTIMATE_TARGET_FX_SIZE_MIN = 0.8;
export const ULTIMATE_TARGET_FX_SIZE_MAX = 8;
export const DEFAULT_ULTIMATE_TARGET_FX_SIZE = 2.5;
export const ULTIMATE_TARGET_FX_MODES = Object.freeze(["upright", "ground"]);

const VIDEO_EXT_RE = /\.(webm|mp4|m4v|ogv)(\?|#|$)/i;
const VALID_SLOTS = new Set(ACTION_SLOTS);
const VALID_TARGET_FX_MODES = new Set(ULTIMATE_TARGET_FX_MODES);

/** 活跃动作状态表：tokenId -> ActionState */
const activeActions = new Map();
/** 按 WebGL2RenderingContext 隔离的一次性媒体与纹理池：gl -> Map<cacheKey, MediaEntry> */
const mediaPoolsByGl = new WeakMap();
/** 按 WebGL2RenderingContext 隔离的原始待机循环媒体共享池：gl -> Map<poolKey, IdleEntry> */
const idleMediaPoolsByGl = new WeakMap();
/** 按渲染器记录最近一帧是否存在活跃的自定义待机动画时间戳 */
const idleAnimStateByRenderer = new WeakMap();
/** 按渲染器节流待机媒体池 GC 的时间戳 */
const idleGcAtByGl = new WeakMap();
/** 记录最近打开过动作立牌的渲染器/视图，用于设置变更与场景销毁时清理 */
let boundView = null;
let actionSeq = 0;

const MYSTERY_TOKEN_SRCS = new Set([
  "icons/svg/mystery-man.svg",
  "icons/svg/mystery-man-black.svg"
]);

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function clampActionScale(scale) {
  const num = Number(scale);
  if (!Number.isFinite(num) || num <= 0) return 1;
  return Math.round(clamp(num, ACTION_SCALE_MIN, ACTION_SCALE_MAX) * 100) / 100;
}

/** 夹紧视频裁剪时间点（秒），非正数或非法值归 0。 */
export function clampActionTime(sec) {
  const num = Number(sec);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(clamp(num, 0, ACTION_TIME_MAX) * 100) / 100;
}

/** 夹紧视频播放倍速（0.25x ~ 4x），非法值回退为 1。 */
export function clampActionRate(rate) {
  const num = Number(rate);
  if (!Number.isFinite(num) || num <= 0) return 1;
  return Math.round(clamp(num, ACTION_RATE_MIN, ACTION_RATE_MAX) * 100) / 100;
}

/** 夹紧静态图显示时长（毫秒），0 表示沿用槽位默认时长。 */
export function clampActionDuration(ms) {
  const num = Number(ms);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(clamp(num, ACTION_DURATION_MIN, ACTION_DURATION_MAX));
}

/** 夹紧雪碧图网格列/行数（1 ~ 16）。 */
export function clampSheetGrid(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 1) return 1;
  return Math.round(clamp(num, ACTION_SHEET_GRID_MIN, ACTION_SHEET_GRID_MAX));
}

/** 夹紧雪碧图播放帧率（1 ~ 60 fps）。 */
export function clampSheetFps(fps) {
  const num = Number(fps);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_SHEET_FPS;
  return Math.round(clamp(num, ACTION_SHEET_FPS_MIN, ACTION_SHEET_FPS_MAX));
}

/** 夹紧绝招目标位 3D 特效尺寸（格）。 */
export function clampUltimateTargetFxSize(size) {
  const num = Number(size);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_ULTIMATE_TARGET_FX_SIZE;
  return Math.round(clamp(num, ULTIMATE_TARGET_FX_SIZE_MIN, ULTIMATE_TARGET_FX_SIZE_MAX) * 100) / 100;
}

/** 创建绝招目标位 3D 特效默认配置。 */
export function createDefaultUltimateTargetFx() {
  return {
    enabled: false,
    src: "",
    mode: "upright",
    size: DEFAULT_ULTIMATE_TARGET_FX_SIZE,
    start: 0,
    end: 0,
    rate: 1,
    duration: 0,
    cols: 1,
    rows: 1,
    frames: 0,
    fps: DEFAULT_SHEET_FPS,
    blend: "normal",
    additive: false
  };
}

/** 规范化绝招目标位 3D 特效配置，缺失或非法字段回退默认值（旧版未含 `blend` 的存档自动回退为 `"normal"`）。 */
export function normalizeUltimateTargetFx(raw) {
  const src = typeof raw?.src === "string" ? raw.src.trim() : "";
  const mode = VALID_TARGET_FX_MODES.has(raw?.mode) ? raw.mode : "upright";
  const start = clampActionTime(raw?.start);
  const rawEnd = clampActionTime(raw?.end);
  const end = rawEnd > start ? rawEnd : 0;
  const cols = clampSheetGrid(raw?.cols);
  const rows = clampSheetGrid(raw?.rows);
  const maxCells = cols * rows;
  const rawFrames = Math.round(Number(raw?.frames) || 0);
  const frames = rawFrames >= 1 && rawFrames < maxCells ? rawFrames : 0;
  const blend = raw?.blend === "additive" ? "additive" : "normal";
  const additive = blend === "additive";
  return {
    enabled: Boolean(raw?.enabled),
    src,
    mode,
    size: clampUltimateTargetFxSize(raw?.size),
    start,
    end,
    rate: clampActionRate(raw?.rate),
    duration: clampActionDuration(raw?.duration),
    cols,
    rows,
    frames,
    fps: clampSheetFps(raw?.fps),
    blend,
    additive
  };
}

function createDefaultActionSlot() {
  return {
    src: "",
    scale: 1,
    start: 0,
    end: 0,
    rate: 1,
    duration: 0,
    cols: 1,
    rows: 1,
    frames: 0,
    fps: DEFAULT_SHEET_FPS
  };
}

/** 创建原始动态待机立牌的默认播放控制参数（不存储路径，路径仍由 Rutz 管理）。 */
export function createDefaultIdlePlayback() {
  return {
    start: 0,
    end: 0,
    rate: 1,
    cols: 1,
    rows: 1,
    frames: 0,
    fps: DEFAULT_SHEET_FPS
  };
}

/** 规范化原始待机立牌播放控制参数，缺失字段补齐默认值。 */
export function normalizeIdlePlayback(raw) {
  const start = clampActionTime(raw?.start);
  const rawEnd = clampActionTime(raw?.end);
  const end = rawEnd > start ? rawEnd : 0;
  const rate = clampActionRate(raw?.rate);
  const cols = clampSheetGrid(raw?.cols);
  const rows = clampSheetGrid(raw?.rows);
  const maxCells = cols * rows;
  const rawFrames = Math.round(Number(raw?.frames) || 0);
  const frames = rawFrames >= 1 && rawFrames < maxCells ? rawFrames : 0;
  const fps = clampSheetFps(raw?.fps);
  return { start, end, rate, cols, rows, frames, fps };
}

/** 判断待机立牌是否配置了有效的自定义播放参数（裁剪、倍速或雪碧图）。 */
export function hasCustomIdlePlayback(idleConfig, src = "") {
  const idle = normalizeIdlePlayback(idleConfig);
  const cleanSrc = typeof src === "string" ? src.trim() : "";
  if (cleanSrc) {
    if (isVideoActionSrc(cleanSrc)) {
      return idle.start > 0 || idle.end > idle.start || idle.rate !== 1;
    }
    return idle.cols * idle.rows > 1;
  }
  return idle.start > 0 || idle.end > idle.start || idle.rate !== 1 || idle.cols * idle.rows > 1;
}

export function createEmptyActionSprites() {
  return {
    version: 1,
    idle: createDefaultIdlePlayback(),
    attackOnDamage: false,
    ultimateTargetFx: createDefaultUltimateTargetFx(),
    slots: {
      attack: createDefaultActionSlot(),
      cast: createDefaultActionSlot(),
      hit: createDefaultActionSlot(),
      ultimate: createDefaultActionSlot()
    }
  };
}

/** 规范化单个动作槽位配置，缺失的新增字段自动补齐安全默认值以向后兼容。 */
export function normalizeActionSlot(raw) {
  const src = typeof raw?.src === "string" ? raw.src.trim() : "";
  const scale = clampActionScale(raw?.scale);
  const start = clampActionTime(raw?.start);
  const rawEnd = clampActionTime(raw?.end);
  const end = rawEnd > start ? rawEnd : 0;
  const rate = clampActionRate(raw?.rate);
  const duration = clampActionDuration(raw?.duration);
  const cols = clampSheetGrid(raw?.cols);
  const rows = clampSheetGrid(raw?.rows);
  const maxCells = cols * rows;
  const rawFrames = Math.round(Number(raw?.frames) || 0);
  const frames = rawFrames >= 1 && rawFrames < maxCells ? rawFrames : 0;
  const fps = clampSheetFps(raw?.fps);
  return { src, scale, start, end, rate, duration, cols, rows, frames, fps };
}

/** 规范化完整的 `actionSprites` 旗标对象，确保待机控制、联动配置与四个战斗槽位齐全且数值合法。 */
export function normalizeActionSprites(raw) {
  const result = createEmptyActionSprites();
  result.idle = normalizeIdlePlayback(raw?.idle);
  result.attackOnDamage = Boolean(raw?.attackOnDamage);
  result.ultimateTargetFx = normalizeUltimateTargetFx(raw?.ultimateTargetFx);
  const slots = raw?.slots;
  if (!slots || typeof slots !== "object") return result;
  for (const key of ACTION_SLOTS) {
    result.slots[key] = normalizeActionSlot(slots[key]);
  }
  return result;
}

/** 判断路径是否属于视频格式（`<video>` 一次性播完路径）。 */
export function isVideoActionSrc(src) {
  return typeof src === "string" && VIDEO_EXT_RE.test(src.trim());
}

/** 判断槽位配置是否为雪碧图序列帧（非视频且网格总格数 > 1）。 */
export function isSpriteSheetSlot(slotConfig) {
  if (!slotConfig || isVideoActionSrc(slotConfig.src)) return false;
  return clampSheetGrid(slotConfig.cols) * clampSheetGrid(slotConfig.rows) > 1;
}

/** 解析雪碧图网格参数、有效帧数和总播放时长。 */
export function resolveSpriteSheetMetrics(slotConfig) {
  const cols = clampSheetGrid(slotConfig?.cols);
  const rows = clampSheetGrid(slotConfig?.rows);
  const totalCells = cols * rows;
  const rawFrames = Math.round(Number(slotConfig?.frames) || 0);
  const frameCount = rawFrames >= 1 && rawFrames < totalCells ? rawFrames : totalCells;
  const fps = clampSheetFps(slotConfig?.fps);
  const isSheet = !isVideoActionSrc(slotConfig?.src) && totalCells > 1;
  const durationMs = Math.max(100, Math.round((frameCount / fps) * 1000));
  return { isSheet, cols, rows, totalCells, frameCount, fps, durationMs };
}

/**
 * 计算雪碧图指定帧在 Rutz Standee 坐标系中的归一化 UV `[u0, v0, u1, v1]`。
 * 纹理按左上原点上传（`UNPACK_FLIP_Y_WEBGL = false`），`row` 从上到下递增。
 * 当传入真实纹理宽高时内缩半像素以防止线性过滤时邻格像素渗色。
 */
export function computeSpriteSheetFrameUv(frameIndex, cols, rows, texW = 0, texH = 0) {
  const safeCols = clampSheetGrid(cols);
  const safeRows = clampSheetGrid(rows);
  const total = safeCols * safeRows;
  const idx = clamp(Math.floor(Number(frameIndex) || 0), 0, total - 1);
  const col = idx % safeCols;
  const row = Math.floor(idx / safeCols);
  let u0 = col / safeCols;
  let v0 = row / safeRows;
  let u1 = (col + 1) / safeCols;
  let v1 = (row + 1) / safeRows;
  const w = Number(texW);
  const h = Number(texH);
  if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
    if (w / safeCols >= 4) {
      const padU = Math.min(0.5 / w, (1 / safeCols) * 0.02);
      u0 += padU;
      u1 -= padU;
    }
    if (h / safeRows >= 4) {
      const padV = Math.min(0.5 / h, (1 / safeRows) * 0.02);
      v0 += padV;
      v1 -= padV;
    }
  }
  return [u0, v0, u1, v1];
}

/** 计算视频裁剪终点判停提前量，避免极短区间回跳或结束阈值早于起点。 */
export function computeClipEndLeadSec(startSec, endSec, maxLeadSec = 0.015) {
  const span = Math.max(0, (Number(endSec) || 0) - (Number(startSec) || 0));
  return Math.min(maxLeadSec, span * 0.25);
}

/** 计算视频在起止裁剪与倍速下的有效播放区间及实际耗时。 */
export function computeVideoClipTiming(videoDurationSec, { start = 0, end = 0, rate = 1 } = {}) {
  const safeRate = clampActionRate(rate);
  const safeStart = clampActionTime(start);
  const safeEnd = clampActionTime(end);
  if (Number.isFinite(videoDurationSec) && videoDurationSec > 0) {
    const effectiveStart = safeStart < videoDurationSec - 0.02 ? safeStart : 0;
    const hasCustomEnd = safeEnd > effectiveStart && safeEnd < videoDurationSec - 0.01;
    const effectiveEnd = hasCustomEnd ? safeEnd : videoDurationSec;
    const clipSec = Math.max(0.05, effectiveEnd - effectiveStart);
    return {
      effectiveStart,
      effectiveEnd,
      hasCustomEnd,
      rate: safeRate,
      clipSec,
      wallSec: clipSec / safeRate
    };
  }
  if (safeEnd > safeStart) {
    const clipSec = Math.max(0.05, safeEnd - safeStart);
    return {
      effectiveStart: safeStart,
      effectiveEnd: safeEnd,
      hasCustomEnd: true,
      rate: safeRate,
      clipSec,
      wallSec: clipSec / safeRate
    };
  }
  return null;
}

/** 计算视频播放的兜底最大时长（支持起止裁剪与倍速换算，兼容旧 2 参数调用）。 */
export function computeVideoFallbackTimeoutMs(videoDurationSec, slot, clipConfig = null) {
  const timing = computeVideoClipTiming(videoDurationSec, clipConfig ?? {});
  if (timing) {
    const hasCustomClipOrRate = Boolean(
      clipConfig
      && (clampActionTime(clipConfig.start) > 0
        || clampActionTime(clipConfig.end) > 0
        || clampActionRate(clipConfig.rate) !== 1)
    );
    const rawMs = Math.max(120, Math.round(timing.wallSec * 1000 + 250));
    return hasCustomClipOrRate ? rawMs : Math.min(15000, rawMs);
  }
  const baseMs = FALLBACK_VIDEO_MAX_DURATIONS[slot] ?? 2500;
  if (clipConfig?.rate !== undefined) {
    const safeRate = clampActionRate(clipConfig.rate);
    if (safeRate !== 1) {
      return Math.min(15000, Math.max(250, Math.round(baseMs / safeRate)));
    }
  }
  return baseMs;
}

/** 解析普通静态图片（非雪碧图）的实际持续时长。 */
export function resolveStaticImageDurationMs(slot, slotConfig) {
  const customMs = clampActionDuration(slotConfig?.duration);
  if (customMs > 0) return customMs;
  return DEFAULT_IMAGE_DURATIONS[slot] ?? 600;
}

/** 读取文档自身持有的 `actionSprites` 原始配置（不解析继承）。 */
export function readOwnActionSpritesRaw(doc) {
  return doc?.flags?.[MODULE_ID]?.actionSprites ?? null;
}

function hasAnyConfiguredActionSlot(raw) {
  if (!raw?.slots || typeof raw.slots !== "object") return false;
  return ACTION_SLOTS.some(key => typeof raw.slots[key]?.src === "string" && raw.slots[key].src.trim().length > 0);
}

function hasExplicitOwnRutzStandingMedia(doc) {
  const ownImg = doc?.flags?.[RUTZ_MODULE_ID]?.sprite?.img;
  if (typeof ownImg === "string" && ownImg.trim().length > 0) return true;
  const rawLegacy = typeof doc?.getFlag === "function"
    ? doc.getFlag(RUTZ_MODULE_ID, "standee")
    : doc?.flags?.[RUTZ_MODULE_ID]?.standee;
  return typeof rawLegacy === "string" && rawLegacy.trim().length > 0;
}

/** 判断原始 `actionSprites` 对象是否配置了至少一个有效动作、待机控制或联动开关。 */
export function hasAnyConfiguredSlot(raw) {
  const targetFx = raw?.ultimateTargetFx;
  const hasTargetFx = Boolean(targetFx?.enabled && typeof targetFx?.src === "string" && targetFx.src.trim());
  return hasCustomIdlePlayback(raw?.idle)
    || Boolean(raw?.attackOnDamage)
    || hasTargetFx
    || hasAnyConfiguredActionSlot(raw);
}

function hasExplicitActionSpritesConfig(raw) {
  return Boolean(
    raw
    && typeof raw === "object"
    && (Number(raw.version) >= 1
      || (raw.slots && typeof raw.slots === "object")
      || (raw.idle && typeof raw.idle === "object")
      || typeof raw.attackOnDamage === "boolean"
      || (raw.ultimateTargetFx && typeof raw.ultimateTargetFx === "object"))
  );
}

function hasExplicitActionSlotsConfig(raw) {
  return Boolean(
    raw
    && typeof raw === "object"
    && ((raw.slots && typeof raw.slots === "object")
      || typeof raw.attackOnDamage === "boolean"
      || (raw.ultimateTargetFx && typeof raw.ultimateTargetFx === "object"))
  );
}

/**
 * 解析 Token 或 PrototypeToken 生效的战斗动作与待机控制配置。
 * 继承规则严格对齐 Rutz `sprite-tab.js#followsCharacter`：
 * - 场景 Token 且 `flags["rutz-diorama"].spriteOwn !== true` 时，优先继承原型 Token：
 *   若原型开启了 `spriteShared` 则整份继承；否则动作归属仅看原型是否显式保存过 `slots` 对象，
 *   待机参数独立按自身/Rutz 立绘与原型待机判定，避免重置待机或清空最后一个共享动作时改变动作归属。
 * - 否则读取文档自身的 `actionSprites`。
 */
export function resolveActionSpritesForDoc(doc, { gameActors = globalThis.game?.actors } = {}) {
  if (!doc) return createEmptyActionSprites();
  const ownRaw = readOwnActionSpritesRaw(doc);
  const isPlacedToken = doc.documentName === "Token";
  if (isPlacedToken) {
    const ownFlag = doc.flags?.[RUTZ_MODULE_ID]?.spriteOwn === true;
    if (!ownFlag) {
      const baseActor = (doc.actorId && gameActors?.get?.(doc.actorId)) || doc.actor || null;
      const proto = baseActor?.prototypeToken ?? null;
      if (proto) {
        const protoRaw = readOwnActionSpritesRaw(proto);
        const protoShared = proto.flags?.[RUTZ_MODULE_ID]?.spriteShared === true;
        if (protoShared) {
          return normalizeActionSprites(protoRaw);
        }
        if (hasExplicitActionSpritesConfig(protoRaw)) {
          const slotsRaw = hasExplicitActionSlotsConfig(protoRaw) ? protoRaw : ownRaw;
          const normalizedSlots = normalizeActionSprites(slotsRaw);
          const useOwnIdle = hasCustomIdlePlayback(ownRaw?.idle) || hasExplicitOwnRutzStandingMedia(doc);
          const idleRaw = useOwnIdle
            ? ownRaw?.idle
            : (hasCustomIdlePlayback(protoRaw?.idle) ? protoRaw?.idle : ownRaw?.idle);
          return {
            version: 1,
            idle: normalizeIdlePlayback(idleRaw),
            attackOnDamage: normalizedSlots.attackOnDamage,
            ultimateTargetFx: normalizedSlots.ultimateTargetFx,
            slots: normalizedSlots.slots
          };
        }
      }
    }
  }
  return normalizeActionSprites(ownRaw);
}

/** 读取文档生效的原始待机立牌播放控制参数。 */
export function resolveIdlePlaybackForDoc(doc, options) {
  return resolveActionSpritesForDoc(doc, options).idle;
}

/**
 * 解析 Token 或 PrototypeToken 在 Rutz 中实际生效的主待机路径与选中路径。
 * 严格遵循 Rutz `sprite-tab.js` 的归属继承及默认立绘回退顺序。
 */
export function resolveRutzStandingMedia(doc, { gameActors = globalThis.game?.actors, standeeSource = null } = {}) {
  if (!doc) return { standingSrc: "", activeSrc: "" };
  const isPlaced = doc.documentName === "Token";
  const actor = isPlaced
    ? ((doc.actorId && gameActors?.get?.(doc.actorId)) || doc.actor || null)
    : (doc.parent ?? doc.actor ?? null);
  const proto = isPlaced ? (actor?.prototypeToken ?? null) : null;
  const protoRutz = proto?.flags?.[RUTZ_MODULE_ID];
  const ownFlag = doc.flags?.[RUTZ_MODULE_ID]?.spriteOwn === true;
  const followsChar = isPlaced && !ownFlag && Boolean(protoRutz?.spriteShared && protoRutz?.sprite);
  const rutzSprite = (followsChar ? protoRutz?.sprite : doc.flags?.[RUTZ_MODULE_ID]?.sprite) ?? {};

  const explicitImg = typeof rutzSprite?.img === "string" ? rutzSprite.img.trim() : "";
  const activeSrc = typeof rutzSprite?.active === "string" ? rutzSprite.active.trim() : "";
  if (explicitImg) {
    return { standingSrc: explicitImg, activeSrc };
  }

  const rawLegacy = typeof doc.getFlag === "function"
    ? doc.getFlag(RUTZ_MODULE_ID, "standee")
    : doc.flags?.[RUTZ_MODULE_ID]?.standee;
  const legacyImg = typeof rawLegacy === "string" ? rawLegacy.trim() : "";
  if (legacyImg) {
    return { standingSrc: legacyImg, activeSrc };
  }

  const itemPilesData = doc.flags?.["item-piles"]?.data ?? actor?.flags?.["item-piles"]?.data;
  const isLootPile = Boolean(itemPilesData?.enabled)
    && (itemPilesData.type === "pile" || itemPilesData.type === "container" || itemPilesData.type === undefined);
  const texSrc = typeof doc.texture?.src === "string" ? doc.texture.src.trim() : "";
  if (isLootPile && texSrc) {
    return { standingSrc: texSrc, activeSrc };
  }

  let sourceMode = standeeSource;
  if (!sourceMode) {
    sourceMode = "actor";
    try {
      const val = globalThis.game?.settings?.get?.(RUTZ_MODULE_ID, "standeeSource");
      if (typeof val === "string" && val) sourceMode = val;
    } catch {
      // 未注册设置时沿用 Rutz 默认 "actor"
    }
  }

  let fallback = "";
  const randomPicked = isPlaced && Boolean(proto?.randomImg) && Boolean(texSrc) && !texSrc.includes("*");
  if (sourceMode === "actor" && !randomPicked) {
    const actorImg = typeof actor?.img === "string" ? actor.img.trim() : "";
    if (actorImg && !MYSTERY_TOKEN_SRCS.has(actorImg)) fallback = actorImg;
  }
  if (!fallback) {
    const ringSubject = doc.ring?.enabled ? doc.ring?.subject?.texture : "";
    fallback = (typeof ringSubject === "string" ? ringSubject.trim() : "") || texSrc;
  }
  return { standingSrc: fallback, activeSrc };
}

/** 读取指定槽位生效配置 `{ src, scale }`；无效槽位返回空配置。 */
export function resolveActionSlot(doc, slot, options) {
  if (!VALID_SLOTS.has(slot)) return { src: "", scale: 1 };
  const resolved = resolveActionSpritesForDoc(doc, options);
  return resolved.slots[slot];
}

/** 判断指定槽位是否配置了非空动作图/视频。 */
export function hasConfiguredActionSlot(doc, slot, options) {
  return Boolean(resolveActionSlot(doc, slot, options).src);
}

/** 判断当前活跃动作在 `now` 时刻是否已结束。 */
export function isActionExpired(state, now = performance.now()) {
  if (!state || state.ended) return true;
  if (Number.isFinite(state.deadlineAt) && now >= state.deadlineAt) return true;
  return false;
}

/**
 * 优先级仲裁：同级或更高级的新动作可覆盖旧动作，低级动作不得打断高级动作。
 */
export function canOverrideAction(currentState, nextSlot, now = performance.now()) {
  if (!VALID_SLOTS.has(nextSlot)) return false;
  if (!currentState || isActionExpired(currentState, now)) return true;
  const curPrio = ACTION_PRIORITY[currentState.slot] ?? 0;
  const nextPrio = ACTION_PRIORITY[nextSlot] ?? 0;
  return nextPrio >= curPrio;
}

/** 判断渲染器是否处于俯视模式或禁用立牌动作的状态。 */
export function isRendererFlatOrUnavailable(renderer) {
  if (!renderer) return true;
  if (renderer.topDown === true || renderer.flatTokens === true) return true;
  const pitch = Number(renderer.cam?.pitch);
  return Number.isFinite(pitch) && pitch >= 80;
}

function isTokenOnActiveLevel(doc) {
  const scene = globalThis.canvas?.scene;
  if (!sceneHasMultipleLevels(scene)) return true;
  const activeLevelId = globalThis.canvas?.level?.id ?? null;
  if (!activeLevelId || !doc) return true;
  if (typeof doc.level === "string" && doc.level) {
    return doc.level === activeLevelId;
  }
  const levels = doc.levels;
  const count = levels?.size ?? levels?.length ?? 0;
  if (count > 0) {
    return levels.has ? levels.has(activeLevelId) : Boolean(levels.includes?.(activeLevelId));
  }
  return true;
}

function findRendererStandeeLayout(renderer, tokenId) {
  if (!renderer || !tokenId) return { hasLayout: false, entry: null };
  if (typeof renderer._layoutOf === "function") {
    return {
      hasLayout: Array.isArray(renderer._layout) || renderer._layoutIds != null,
      entry: renderer._layoutOf(tokenId) ?? null
    };
  }
  if (Array.isArray(renderer._layout)) {
    return {
      hasLayout: true,
      entry: renderer._layout.find(item => String(item?.t?.id ?? "") === tokenId) ?? null
    };
  }
  return { hasLayout: false, entry: null };
}

/** 判断 Token 是否处于被动作立牌屏蔽的状态（隐藏、销毁、非当前楼层或已倒地）。 */
export function isTokenBlockedForAction(token, { isGM = globalThis.game?.user?.isGM, renderer = null } = {}) {
  if (!token || token.destroyed) return true;
  if (token.document?.hidden && !isGM) return true;
  if (!isTokenOnActiveLevel(token.document)) return true;
  const tokenId = String(token.document?.id ?? token.id ?? "");
  if (renderer && tokenId) {
    const { hasLayout, entry } = findRendererStandeeLayout(renderer, tokenId);
    if (hasLayout && (!entry || shouldSkipLayoutEntry(entry))) return true;
  }
  return false;
}

function isNonTokenLayoutEntry(L) {
  const t = L?.t;
  if (!t || t.prop) return true;
  const id = String(t.id ?? "");
  return !id || id.endsWith("#ghost") || id.endsWith("#start");
}

function isFallenLayoutEntry(L) {
  return (L?.fall ?? 0) >= 0.35 || Boolean(L?.t?.fallen);
}

/** 判断 `_standeeLayout` 中的条目是否应跳过动作立牌处理。 */
export function shouldSkipLayoutEntry(L) {
  return isNonTokenLayoutEntry(L) || isFallenLayoutEntry(L);
}

function readTokenCenterXY(token) {
  if (!token) return null;
  if (Number.isFinite(token.center?.x) && Number.isFinite(token.center?.y)) {
    return { x: Number(token.center.x), y: Number(token.center.y) };
  }
  const doc = token.document ?? token;
  if (Number.isFinite(doc.x) && Number.isFinite(doc.y)) {
    const w = Number(token.w ?? doc.width) || 0;
    const h = Number(token.h ?? doc.height) || 0;
    return { x: Number(doc.x) + w * 0.5, y: Number(doc.y) + h * 0.5 };
  }
  return null;
}

/**
 * 计算目标中心相对于施放者的世界平面单位方向向量 `(dirX, dirZ)`。
 * Foundry 2D 的 `(x, y)` 对应 3D 的 `(x, z)` 平面；排除施放者自身。
 */
export function computeTargetWorldDirection(casterToken, targetTokens = []) {
  const origin = readTokenCenterXY(casterToken);
  if (!origin || !Array.isArray(targetTokens) || targetTokens.length === 0) {
    return { hasDir: false, dirX: 0, dirZ: 0 };
  }
  const casterDocId = casterToken?.document?.id ?? casterToken?.id ?? null;
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (const target of targetTokens) {
    if (!target || target === casterToken) continue;
    const targetDocId = target?.document?.id ?? target?.id ?? null;
    if (casterDocId && targetDocId && casterDocId === targetDocId) continue;
    const center = readTokenCenterXY(target);
    if (!center) continue;
    sumX += center.x;
    sumY += center.y;
    count++;
  }
  if (count === 0) return { hasDir: false, dirX: 0, dirZ: 0 };
  const dx = sumX / count - origin.x;
  const dz = sumY / count - origin.y;
  const len = Math.hypot(dx, dz);
  if (len <= 1e-4) return { hasDir: false, dirX: 0, dirZ: 0 };
  return { hasDir: true, dirX: dx / len, dirZ: dz / len };
}

/**
 * 解析世界方向 `(dirX, dirZ)` 在相机水平右轴上的屏幕朝向：
 * 返回 `1`（朝右）、`-1`（朝左），正前后（`|dotRight| <= 0.05`）或参数无效时返回 `0`。
 */
function resolveTargetScreenSide(dirX, dirZ, camRight) {
  if (!Array.isArray(camRight) || camRight.length < 3) return 0;
  const dotRight = dirX * (Number(camRight[0]) || 0) + dirZ * (Number(camRight[2]) || 0);
  if (Math.abs(dotRight) <= 0.05) return 0;
  return dotRight >= 0 ? 1 : -1;
}

/**
 * 将世界方向向量投影到相机右轴 `camRight`，计算自动面向目标后的 `L.flip`。
 * 当待机图声明了朝向（`t.facing` 为 `1` 或 `-1`）且目标在屏幕左右有明显分量时翻转；
 * 若 `t.facing === 0`（无方向性立牌）或目标几乎正对镜头前后，则保持原 `currentFlip`。
 */
export function computeFacingFlip(currentFlip, tFacing, dirX, dirZ, camRight) {
  const facing = Math.sign(Number(tFacing) || 0);
  if (!facing) return currentFlip;
  const screenSide = resolveTargetScreenSide(dirX, dirZ, camRight);
  if (!screenSide) return currentFlip;
  return screenSide * facing;
}

/**
 * 将动作面向目标时的屏幕朝向同步回写到 Rutz 渲染器的本地朝向缓存 `_faces`。
 * 这样动作播放结束切回待机立牌时仍会保持面向目标，同时对齐 Rutz 的 `F` 手动翻转与移动转向语义；
 * 若 Rutz 私有 `_faces` 映射缺失或条目为残影/无方向立牌，则静默降级返回 `false`。
 * @param {object} renderer - Rutz 渲染器实例
 * @param {object} t - Rutz 渲染 Token 数据（含 `id`、`facing`、`flip`、`x`、`z`）
 * @param {number} screenSide - 目标屏幕左右方向（`1` 右 / `-1` 左）
 * @returns {boolean} 是否成功同步
 */
export function syncRendererTokenFacing(renderer, t, screenSide) {
  const side = Math.sign(Number(screenSide) || 0);
  const facing = Math.sign(Number(t?.facing) || 0);
  if (!side || !facing || !renderer || !t) return false;
  const id = String(t.id ?? "");
  if (!id || id.endsWith("#ghost") || id.endsWith("#start")) return false;
  const faces = renderer._faces;
  if (!(faces instanceof Map)) return false;

  const flipSeen = Boolean(t.flip);
  const existing = faces.get(id);
  if (existing && typeof existing === "object") {
    existing.face = side;
    existing.flipSeen = flipSeen;
    if (Number.isFinite(renderer.frameNo)) existing.seen = renderer.frameNo;
    return true;
  }
  if (!Number.isFinite(t.x) || !Number.isFinite(t.z)) return false;
  faces.set(id, {
    x: t.x,
    z: t.z,
    face: side,
    flipSeen,
    seen: Number.isFinite(renderer.frameNo) ? renderer.frameNo : 0
  });
  return true;
}

/**
 * 锁定待机基准身高并应用槽位画面缩放倍率。
 * 绕开 Rutz 的 `maxW` 宽度挤压，防止宽幅挥砍或绝招特效把人物身高压矮。
 */
export function computeActionStandeeSize(baseH, imgW, imgH, slotScale = 1) {
  const safeBaseH = Number.isFinite(baseH) && baseH > 0 ? baseH : 1;
  const scale = clampActionScale(slotScale);
  const wPx = Math.max(1, Number(imgW) || 1);
  const hPx = Math.max(1, Number(imgH) || 1);
  const imgAspect = hPx / wPx;
  const h = safeBaseH * scale;
  const w = Math.min(safeBaseH * 4, h / Math.max(0.15, imgAspect));
  return { w, h, hDraw: h };
}

/**
 * 采样默认前冲微动画曲线（`progress` ∈ [0, 1]）。
 * - `0 -> 0.18`：快速前探至峰值 `0.28` 格；
 * - `0.18 -> 0.42`：短暂定格出招停顿；
 * - `0.42 -> 1.0`：平滑回位至 `0`。
 * @returns {{ offsetCells: number, tilt: number }}
 */
export function sampleAttackLunge(progress, { amplitudeScale = 1, photosafe = false } = {}) {
  if (photosafe) return { offsetCells: 0, tilt: 0 };
  const p = clamp(Number(progress) || 0, 0, 1);
  let k = 0;
  if (p < 0.18) {
    const t = clamp(p / 0.18, 0, 1);
    k = 1 - Math.pow(Math.max(0, 1 - t), 3);
  } else if (p < 0.42) {
    const t = clamp((p - 0.18) / 0.24, 0, 1);
    k = 1 - Math.sin(t * Math.PI) * 0.04;
  } else {
    const t = clamp((p - 0.42) / 0.58, 0, 1);
    k = Math.pow(Math.max(0, 1 - t), 2.2);
  }
  const offsetCells = 0.28 * amplitudeScale * k;
  const tilt = clamp(0.14 * amplitudeScale * k, 0, 0.14);
  return { offsetCells, tilt };
}

/** 采样静态运功图的微弱悬浮呼吸垂直偏移。 */
export function sampleCastHoverOffset(progress, { photosafe = false } = {}) {
  if (photosafe) return 0;
  const p = clamp(Number(progress) || 0, 0, 1);
  return Math.sin(p * Math.PI) * 0.08;
}

/* -------------------------------------------- */
/*  WebGL2 一次性媒体池与帧更新                   */
/* -------------------------------------------- */

function getMediaPool(gl) {
  if (!gl) return null;
  let pool = mediaPoolsByGl.get(gl);
  if (!pool) {
    pool = new Map();
    mediaPoolsByGl.set(gl, pool);
  }
  return pool;
}

function makeMediaCacheKey(tokenId, slot, src) {
  return `${tokenId}|${slot}|${src}`;
}

function applyStandeeTextureParams(gl, noMipmap) {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, noMipmap ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR);
}

function uploadSourceToEntry(gl, entry, source, generateMip) {
  if (!gl || !source) return false;
  try {
    if (!entry.tex) {
      entry.tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, entry.tex);
      applyStandeeTextureParams(gl, entry.isVideo || entry.isSheet);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, entry.tex);
    }
    // 严格对齐 Rutz STANDEE_VS / STANDEE_FS，防止倒立或黑边
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    if (generateMip && !entry.isSheet && !entry.isVideo) gl.generateMipmap(gl.TEXTURE_2D);
    return true;
  } catch (error) {
    entry.failed = true;
    console.warn(`${MODULE_ID} | 上传动作立牌纹理失败: ${entry.src}`, error);
    return false;
  }
}

function seekVideoSafely(video, targetSec) {
  if (!video) return;
  const safeTarget = clampActionTime(targetSec);
  const maxSeek = Number.isFinite(video.duration) && video.duration > 0
    ? Math.max(0, video.duration - 0.02)
    : safeTarget;
  const nextTime = safeTarget <= maxSeek ? safeTarget : 0;
  try {
    video.currentTime = nextTime;
  } catch {
    // 部分流媒体在 readyState 刚达标时不允许设置 currentTime
  }
}

function disposeMediaEntry(gl, entry) {
  if (!entry) return;
  entry.disposed = true;
  entry.pendingPlayActionId = 0;
  if (entry.video) {
    try {
      entry.video.pause();
      entry.video.removeAttribute("src");
      entry.video.load();
    } catch {
      // 忽略已卸载媒体元素抛出的错误
    }
    entry.video = null;
  }
  if (entry.img) {
    entry.img.onload = null;
    entry.img.onerror = null;
    entry.img = null;
  }
  if (gl && entry.tex) {
    try {
      gl.deleteTexture(entry.tex);
    } catch {
      // 上下文可能已丢失
    }
    entry.tex = null;
  }
  entry.ready = false;
}

function wakeView(view = boundView) {
  if (view) view._wakeAt = performance.now();
}

function finishActionState(state, reason = "ended") {
  if (!state || state.ended) return;
  state.ended = true;
  if (state.timeoutId) {
    globalThis.clearTimeout?.(state.timeoutId);
    state.timeoutId = 0;
  }
  if (activeActions.get(state.tokenId) === state) {
    activeActions.delete(state.tokenId);
  }
  const entry = state.entry;
  if (entry?.video && entry.activeActionId === state.actionId) {
    entry.activeActionId = 0;
    try {
      if (!entry.video.paused) entry.video.pause();
      entry.video.playbackRate = 1;
      seekVideoSafely(entry.video, entry.defaultStartTime ?? 0);
    } catch {
      // 忽略尚未完成加载的 seek 限制
    }
  }
  if (typeof state.onFinish === "function") {
    try {
      state.onFinish(reason);
    } catch (error) {
      console.warn(`${MODULE_ID} | 动作立牌结束回调异常。`, error);
    }
  }
  wakeView();
}

function startVideoPlayback(entry, state) {
  const video = entry?.video;
  if (!video || entry.disposed) return null;
  entry.activeActionId = state.actionId;
  entry.pendingPlayActionId = 0;
  entry.freshFrame = true;
  entry.lastUploadedTime = -1;

  const clip = state.clip ?? { start: 0, end: 0, rate: 1 };
  const timing = computeVideoClipTiming(video.duration, clip);
  const targetStart = timing ? timing.effectiveStart : clip.start;
  state.clipEffectiveEnd = timing?.hasCustomEnd ? timing.effectiveEnd : 0;

  try {
    video.loop = Boolean(state.loopMedia);
    video.playbackRate = clip.rate;
    if (Math.abs((Number(video.currentTime) || 0) - targetStart) > 0.03 || targetStart === 0) {
      video.currentTime = targetStart;
    }
  } catch {
    // 部分流媒体在 readyState 刚达标时不允许设置 currentTime
  }
  let playPromise = null;
  try {
    const rawPlay = video.play?.();
    if (rawPlay && typeof rawPlay.then === "function") {
      playPromise = Promise.resolve(rawPlay).then(
        () => {
          if (state.ended) {
            if (entry.activeActionId === 0 || entry.activeActionId === state.actionId) {
              try { if (!video.paused) video.pause(); } catch { /* 忽略取消后的暂停异常 */ }
            }
            return false;
          }
          return true;
        },
        () => {
          if (!state.ended) finishActionState(state, "play-failed");
          return false;
        }
      );
    }
  } catch {
    finishActionState(state, "play-failed");
    return null;
  }
  // 取得视频实际时长或裁剪区间后从当前开播时刻重算截止时间（外部指定持续时长时不覆盖）
  if (!(state.durationOverrideMs > 0) && ((Number.isFinite(video.duration) && video.duration > 0) || timing)) {
    const playStartAt = performance.now();
    const nextMax = computeVideoFallbackTimeoutMs(video.duration, state.slot, clip);
    state.duration = nextMax;
    state.deadlineAt = playStartAt + nextMax;
    if (state.timeoutId) globalThis.clearTimeout?.(state.timeoutId);
    state.timeoutId = globalThis.setTimeout?.(() => {
      finishActionState(state, "timeout");
    }, Math.max(16, nextMax)) ?? 0;
    if (typeof state.onDurationChange === "function") {
      try {
        state.onDurationChange(nextMax);
      } catch (error) {
        console.warn(`${MODULE_ID} | 动作立牌时长同步回调异常。`, error);
      }
    }
  }
  return playPromise;
}

function ensureMediaEntry(gl, tokenId, slot, src, { isSheet = false, startTime = 0 } = {}) {
  if (!gl || !tokenId || !slot || !src) return null;
  const pool = getMediaPool(gl);
  const key = makeMediaCacheKey(tokenId, slot, src);
  const nextStartTime = clampActionTime(startTime);
  const existing = pool.get(key);
  if (existing && !existing.disposed) {
    const nextIsSheet = !existing.isVideo && Boolean(isSheet);
    if (existing.defaultStartTime !== nextStartTime) {
      existing.defaultStartTime = nextStartTime;
      if (existing.isVideo && existing.video && existing.activeActionId === 0 && existing.video.paused) {
        seekVideoSafely(existing.video, nextStartTime);
      }
    }
    if (!existing.isVideo && existing.isSheet !== nextIsSheet) {
      existing.isSheet = nextIsSheet;
      if (existing.tex && existing.ready) {
        gl.bindTexture(gl.TEXTURE_2D, existing.tex);
        applyStandeeTextureParams(gl, nextIsSheet);
        if (!nextIsSheet && existing.img) {
          uploadSourceToEntry(gl, existing, existing.img, true);
        }
      }
    }
    return existing;
  }

  const isVideo = isVideoActionSrc(src);
  const entry = {
    key,
    tokenId,
    slot,
    src,
    isVideo,
    isSheet: !isVideo && Boolean(isSheet),
    defaultStartTime: isVideo ? nextStartTime : 0,
    tex: null,
    w: 1,
    h: 1,
    ready: false,
    failed: false,
    disposed: false,
    video: null,
    img: null,
    freshFrame: false,
    lastUploadedTime: -1,
    activeActionId: 0,
    pendingPlayActionId: 0
  };
  pool.set(key, entry);

  if (typeof globalThis.document?.createElement !== "function") {
    return entry;
  }

  if (isVideo) {
    const v = globalThis.document.createElement("video");
    Object.assign(v, {
      muted: true,
      loop: false,
      playsInline: true,
      preload: "auto",
      crossOrigin: "anonymous"
    });
    entry.video = v;

    if (typeof v.requestVideoFrameCallback === "function") {
      const onFrame = () => {
        if (entry.disposed) return;
        entry.freshFrame = true;
        v.requestVideoFrameCallback(onFrame);
      };
      v.requestVideoFrameCallback(onFrame);
    }

    v.addEventListener("loadeddata", () => {
      if (entry.disposed) return;
      entry.w = Math.max(1, v.videoWidth || 1);
      entry.h = Math.max(1, v.videoHeight || 1);
      if (uploadSourceToEntry(gl, entry, v, false)) {
        entry.ready = true;
        entry.lastUploadedTime = v.currentTime;
      }
      const pendingState = entry.pendingPlayActionId
        ? activeActions.get(tokenId)
        : null;
      if (pendingState && pendingState.actionId === entry.pendingPlayActionId && !isActionExpired(pendingState)) {
        startVideoPlayback(entry, pendingState);
      } else {
        try {
          v.pause();
          seekVideoSafely(v, entry.defaultStartTime);
        } catch {
          // 忽略暂停或复位异常
        }
      }
      wakeView();
    }, { once: true });

    v.addEventListener("seeked", () => {
      if (entry.disposed || !entry.ready) return;
      entry.freshFrame = true;
      if (entry.activeActionId === 0 && v.readyState >= 2) {
        if (uploadSourceToEntry(gl, entry, v, false)) {
          entry.lastUploadedTime = v.currentTime;
          entry.freshFrame = false;
        }
      }
    });

    v.addEventListener("ended", () => {
      if (entry.disposed || !entry.activeActionId) return;
      const cur = activeActions.get(tokenId);
      if (cur && cur.actionId === entry.activeActionId) {
        if (cur.loopMedia && !isActionExpired(cur)) {
          seekVideoSafely(v, cur.clip?.start ?? entry.defaultStartTime ?? 0);
          v.play?.().catch?.(() => {});
          return;
        }
        finishActionState(cur, "ended");
      }
    });

    v.addEventListener("error", () => {
      entry.failed = true;
      entry.pendingPlayActionId = 0;
      const cur = activeActions.get(tokenId);
      if (cur && cur.entry === entry && (cur.actionId === entry.activeActionId || cur.entry === entry)) {
        finishActionState(cur, "error");
      }
    }, { once: true });

    v.src = src;
  } else {
    const ImgCtor = globalThis.Image;
    if (typeof ImgCtor === "function") {
      const img = new ImgCtor();
      entry.img = img;
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (entry.disposed) return;
        entry.w = Math.max(1, img.naturalWidth || img.width || 128);
        entry.h = Math.max(1, img.naturalHeight || img.height || 128);
        if (uploadSourceToEntry(gl, entry, img, !entry.isSheet)) {
          entry.ready = true;
        }
        wakeView();
      };
      img.onerror = () => {
        entry.failed = true;
        const cur = activeActions.get(tokenId);
        if (cur && cur.entry === entry) finishActionState(cur, "error");
      };
      img.src = src;
    }
  }
  return entry;
}

/**
 * 确保指定动作槽媒体达到可用状态（用于绝招接管前确认首次加载不会报错吞演出）。
 * - 无 GL 环境或已就绪时同步返回 `true`；已失败时同步返回 `false`；
 * - 正在加载时短暂等待首帧/错误/超时，成功返回 `true`，失败或超时返回 `false`。
 */
export function ensureActionMediaReady(view, token, slot, timeoutMs = 1200) {
  const gl = view?.renderer?.gl ?? null;
  if (!gl) return true;
  const tokenId = String(token?.document?.id ?? token?.id ?? "");
  const slotConfig = resolveActionSlot(token?.document ?? token, slot);
  if (!tokenId || !slotConfig.src) return false;
  const entry = ensureMediaEntry(gl, tokenId, slot, slotConfig.src, {
    isSheet: isSpriteSheetSlot(slotConfig),
    startTime: slotConfig.start
  });
  if (!entry || entry.failed || entry.disposed) return false;
  if (entry.ready) return true;

  const mediaEl = entry.video ?? entry.img;
  if (!mediaEl || typeof mediaEl.addEventListener !== "function") return false;

  return new Promise(resolve => {
    let settled = false;
    let timer = 0;
    const finish = ok => {
      if (settled) return;
      settled = true;
      if (timer) globalThis.clearTimeout?.(timer);
      resolve(Boolean(ok && entry.ready && !entry.failed && !entry.disposed));
    };
    const okEvent = entry.isVideo ? "loadeddata" : "load";
    mediaEl.addEventListener(okEvent, () => finish(true), { once: true });
    mediaEl.addEventListener("error", () => finish(false), { once: true });
    timer = globalThis.setTimeout?.(() => finish(false), Math.max(100, timeoutMs)) ?? 0;
  });
}

function refreshVideoTextureIfNeeded(gl, entry) {
  if (!gl || !entry?.isVideo || !entry.ready || !entry.video || entry.disposed) return;
  const v = entry.video;
  if (v.readyState < 2) return;
  const hasNewFrame = entry.freshFrame || v.currentTime !== entry.lastUploadedTime;
  if (!hasNewFrame) return;
  entry.freshFrame = false;
  entry.lastUploadedTime = v.currentTime;
  uploadSourceToEntry(gl, entry, v, false);
}

function getIdleMediaPool(gl) {
  if (!gl) return null;
  let pool = idleMediaPoolsByGl.get(gl);
  if (!pool) {
    pool = new Map();
    idleMediaPoolsByGl.set(gl, pool);
  }
  return pool;
}

function makeIdleMediaPoolKey(src, idle, wantPlay) {
  if (isVideoActionSrc(src)) {
    return `v|${src}|${idle.start}|${idle.end}|${idle.rate}|${wantPlay ? "p" : "h"}`;
  }
  return `s|${src}`;
}

function findCanvasTokenDocById(tokenId) {
  const id = String(tokenId ?? "");
  if (!id) return null;
  const tokensLayer = globalThis.canvas?.tokens;
  const direct = tokensLayer?.get?.(id)?.document;
  if (direct) return direct;
  const placeables = tokensLayer?.placeables;
  if (Array.isArray(placeables)) {
    for (const tok of placeables) {
      if (String(tok?.document?.id ?? tok?.id ?? "") === id) {
        return tok.document ?? tok;
      }
    }
  }
  return null;
}

function resolveCustomIdleForRendererToken(t) {
  if (!t || t.prop) return null;
  const id = String(t.id ?? "");
  if (!id || id.endsWith("#ghost") || id.endsWith("#start")) return null;
  const src = typeof t.src === "string" ? t.src.trim() : "";
  if (!src) return null;
  const doc = findCanvasTokenDocById(id);
  if (!doc) return null;
  const idle = resolveIdlePlaybackForDoc(doc);
  if (!hasCustomIdlePlayback(idle, src)) return null;
  // 若 Rutz 当前正在展示另一张独立配置的「选中立绘(active)」，不误套用主待机的裁剪参数
  const { standingSrc, activeSrc } = resolveRutzStandingMedia(doc);
  if (activeSrc && activeSrc !== standingSrc && src === activeSrc) return null;
  return { doc, idle, isVideo: isVideoActionSrc(src), src };
}

function ensureIdleMediaEntry(gl, src, idle, isVideo, playSlot, { autoPlay = false } = {}) {
  if (!gl || !src) return null;
  const pool = getIdleMediaPool(gl);
  const key = makeIdleMediaPoolKey(src, idle, playSlot);
  const existing = pool.get(key);
  if (existing && !existing.disposed) {
    existing.lastDrawnAt = performance.now();
    return existing;
  }

  const entry = {
    key,
    src,
    isVideo: Boolean(isVideo),
    isSheet: !isVideo,
    defaultStartTime: isVideo ? clampActionTime(idle.start) : 0,
    wantPlay: Boolean(autoPlay),
    playing: false,
    lastDrawnAt: performance.now(),
    tex: null,
    w: 1,
    h: 1,
    ready: false,
    failed: false,
    disposed: false,
    video: null,
    img: null,
    freshFrame: false,
    lastUploadedTime: -1,
    activeActionId: 0,
    pendingPlayActionId: 0
  };
  pool.set(key, entry);

  if (typeof globalThis.document?.createElement !== "function") {
    return entry;
  }

  if (isVideo) {
    const v = globalThis.document.createElement("video");
    Object.assign(v, {
      muted: true,
      loop: false,
      playsInline: true,
      preload: "auto",
      crossOrigin: "anonymous"
    });
    entry.video = v;

    if (typeof v.requestVideoFrameCallback === "function") {
      const onFrame = () => {
        if (entry.disposed) return;
        entry.freshFrame = true;
        v.requestVideoFrameCallback(onFrame);
      };
      v.requestVideoFrameCallback(onFrame);
    }

    v.addEventListener("loadeddata", () => {
      if (entry.disposed) return;
      entry.w = Math.max(1, v.videoWidth || 1);
      entry.h = Math.max(1, v.videoHeight || 1);
      if (entry.defaultStartTime > 0) {
        seekVideoSafely(v, entry.defaultStartTime);
      }
      if (uploadSourceToEntry(gl, entry, v, false)) {
        entry.ready = true;
        entry.lastUploadedTime = v.currentTime;
      }
      if (entry.wantPlay) {
        try {
          v.playbackRate = idle.rate;
          v.play?.()?.catch?.(() => {});
        } catch {
          // 忽略自动播放被阻止异常
        }
      } else {
        try {
          v.pause?.();
        } catch {
          // 忽略暂停异常
        }
      }
      wakeView();
    }, { once: true });

    v.addEventListener("seeked", () => {
      if (entry.disposed || !entry.ready) return;
      entry.freshFrame = true;
      if (v.readyState >= 2 && uploadSourceToEntry(gl, entry, v, false)) {
        entry.lastUploadedTime = v.currentTime;
        entry.freshFrame = false;
      }
      wakeView();
    });

    v.addEventListener("ended", () => {
      if (entry.disposed || !entry.wantPlay) return;
      const timing = computeVideoClipTiming(v.duration, idle);
      const start = timing ? timing.effectiveStart : idle.start;
      seekVideoSafely(v, start);
      try {
        v.playbackRate = idle.rate;
        v.play?.()?.catch?.(() => {});
      } catch {
        // 忽略循环重播异常
      }
    });

    v.addEventListener("error", () => {
      entry.failed = true;
    }, { once: true });

    v.src = src;
  } else {
    const ImgCtor = globalThis.Image;
    if (typeof ImgCtor === "function") {
      const img = new ImgCtor();
      entry.img = img;
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (entry.disposed) return;
        entry.w = Math.max(1, img.naturalWidth || img.width || 128);
        entry.h = Math.max(1, img.naturalHeight || img.height || 128);
        if (uploadSourceToEntry(gl, entry, img, false)) {
          entry.ready = true;
        }
        wakeView();
      };
      img.onerror = () => {
        entry.failed = true;
      };
      img.src = src;
    }
  }
  return entry;
}

function stepIdleVideoEntry(gl, entry, idle, wantPlay, now) {
  if (!entry || entry.disposed || !entry.video) return;
  entry.wantPlay = Boolean(wantPlay);
  entry.lastDrawnAt = now;
  const v = entry.video;
  if (!entry.ready || v.readyState < 2) return;

  const timing = computeVideoClipTiming(v.duration, idle);
  const start = timing ? timing.effectiveStart : clampActionTime(idle.start);
  const end = timing?.hasCustomEnd ? timing.effectiveEnd : 0;

  if (!wantPlay) {
    entry.playing = false;
    try {
      if (!v.paused) v.pause?.();
      if (Math.abs((Number(v.currentTime) || 0) - start) > 0.04) {
        seekVideoSafely(v, start);
      }
    } catch {
      // 忽略暂停复位异常
    }
    refreshVideoTextureIfNeeded(gl, entry);
    return;
  }

  entry.playing = true;
  try {
    v.loop = false;
    if (v.playbackRate !== idle.rate) v.playbackRate = idle.rate;
    const cur = Number(v.currentTime) || 0;
    const endLead = end > start ? computeClipEndLeadSec(start, end, 0.015) : 0;
    if (cur < start - 0.05 || (end > start && cur >= end - endLead) || v.ended) {
      seekVideoSafely(v, start);
    }
    if (v.paused) {
      v.play?.()?.catch?.(() => {});
    }
  } catch {
    // 忽略待机循环播放异常
  }
  refreshVideoTextureIfNeeded(gl, entry);
}

function gcIdleMediaPool(gl, now) {
  const pool = idleMediaPoolsByGl.get(gl);
  if (!pool || pool.size === 0) return;
  const lastGc = idleGcAtByGl.get(gl) ?? 0;
  if (now - lastGc < 1000) return;
  idleGcAtByGl.set(gl, now);
  for (const [key, entry] of pool) {
    const idleMs = now - (entry.lastDrawnAt ?? now);
    if (entry.video && idleMs > 1500) {
      try {
        if (!entry.video.paused) entry.video.pause?.();
      } catch {
        // 忽略空闲暂停异常
      }
      entry.wantPlay = false;
      entry.playing = false;
    }
    if (idleMs > 15000) {
      disposeMediaEntry(gl, entry);
      pool.delete(key);
    }
  }
}

/**
 * 在 Rutz `_standeeLayout` 执行前，临时将已接管待机视频的 Token 的 `play` 置为 `false`，
 * 让 Rutz 仅保留其静态首帧/裁切计算而不另外解码一份后台视频（避免双份解码）。
 */
export function holdCustomIdleStandeeTokens(renderer, { enabled = true } = {}) {
  if (!enabled || !renderer || isRendererFlatOrUnavailable(renderer) || !Array.isArray(renderer.tokens)) {
    return null;
  }
  const held = [];
  for (const t of renderer.tokens) {
    if (!t || t.play === false) continue;
    const info = resolveCustomIdleForRendererToken(t);
    if (info?.isVideo) {
      held.push({ token: t, origPlay: t.play });
      t.play = false;
    }
  }
  return held.length > 0 ? held : null;
}

/** 还原 `holdCustomIdleStandeeTokens` 临时修改的 `token.play`。 */
export function restoreCustomIdleStandeeTokens(heldList) {
  if (!Array.isArray(heldList)) return;
  for (const item of heldList) {
    if (item?.token) item.token.play = item.origPlay;
  }
}

/** 当前渲染器上是否存在正在循环播放的自定义待机立牌（供 `needsFrame` 持续刷帧）。 */
export function hasActiveDioramaIdlePlayback(renderer, now = performance.now()) {
  if (!renderer || isRendererFlatOrUnavailable(renderer)) return false;
  const lastAt = idleAnimStateByRenderer.get(renderer) ?? 0;
  return lastAt > 0 && now - lastAt <= 250;
}

/** 暂停待机池中的所有循环视频（例如切回 2D 视图或 Rutz 调用 `pauseVideos` 时）。 */
export function pauseDioramaIdleVideos(renderer = boundView?.renderer) {
  const gl = renderer?.gl;
  if (!gl) return;
  const pool = idleMediaPoolsByGl.get(gl);
  if (!pool) return;
  for (const entry of pool.values()) {
    entry.wantPlay = false;
    entry.playing = false;
    if (entry.video) {
      try {
        if (!entry.video.paused) entry.video.pause?.();
      } catch {
        // 忽略暂停异常
      }
    }
  }
  if (renderer) idleAnimStateByRenderer.delete(renderer);
}

/** 预热当前楼层可见范围内 Token 已配置的战斗动作与自定义待机立牌首帧。 */
export function warmSceneActionSprites(view, { enabled = true } = {}) {
  if (!view?.renderer?.gl || !enabled) return 0;
  boundView = view;
  const gl = view.renderer.gl;
  const pool = getMediaPool(gl);
  const idlePool = getIdleMediaPool(gl);
  const isGM = globalThis.game?.user?.isGM === true;
  const placeables = globalThis.canvas?.tokens?.placeables ?? [];
  const activeKeys = new Set();
  const activeIdleKeys = new Set();
  const activeTargetFxSrcs = new Set();
  let warmed = 0;

  for (const token of placeables) {
    const doc = token?.document;
    const tokenId = String(doc?.id ?? token?.id ?? "");
    if (!tokenId) continue;
    if (!token.renderable || (!token.visible && !isGM)) continue;
    if (isTokenBlockedForAction(token, { isGM })) continue;
    const resolved = resolveActionSpritesForDoc(doc);
    for (const slot of ACTION_SLOTS) {
      const slotCfg = resolved.slots[slot];
      const src = slotCfg.src;
      if (!src) continue;
      const key = makeMediaCacheKey(tokenId, slot, src);
      activeKeys.add(key);
      const entry = ensureMediaEntry(gl, tokenId, slot, src, {
        isSheet: isSpriteSheetSlot(slotCfg),
        startTime: slotCfg.start
      });
      if (entry && !entry.failed) warmed++;
    }

    if (resolved.ultimateTargetFx?.enabled && resolved.ultimateTargetFx.src) {
      activeTargetFxSrcs.add(resolved.ultimateTargetFx.src);
      const tfEntry = ensureTargetFxMediaEntry(resolved.ultimateTargetFx.src, { startTime: resolved.ultimateTargetFx.start });
      if (tfEntry && !tfEntry.failed) warmed++;
    }
    const { standingSrc } = resolveRutzStandingMedia(doc);
    if (standingSrc && hasCustomIdlePlayback(resolved.idle, standingSrc)) {
      const isVid = isVideoActionSrc(standingSrc);
      const rendererToken = Array.isArray(view.renderer.tokens)
        ? view.renderer.tokens.find(item => String(item?.id ?? "") === tokenId)
        : null;
      const playSlot = rendererToken ? rendererToken.play !== false : true;
      const idleKey = makeIdleMediaPoolKey(standingSrc, resolved.idle, playSlot);
      activeIdleKeys.add(idleKey);
      // 预热只准备首帧与起点位置，由实际渲染帧按可见状态启动播放
      const idleEntry = ensureIdleMediaEntry(gl, standingSrc, resolved.idle, isVid, playSlot);
      if (idleEntry && !idleEntry.failed) warmed++;
    }
  }

  // 清理当前场景已不再使用的旧缓存条目
  for (const [key, entry] of pool) {
    if (!activeKeys.has(key) && entry.activeActionId === 0) {
      disposeMediaEntry(gl, entry);
      pool.delete(key);
    }
  }
  if (idlePool) {
    for (const [key, entry] of idlePool) {
      if (!activeIdleKeys.has(key)) {
        disposeMediaEntry(gl, entry);
        idlePool.delete(key);
      }
    }
  }
  for (const [src, entry] of targetFxMediaCache) {
    if ((!activeTargetFxSrcs.has(src) || entry.failed) && entry.activeFxId === 0 && activeUltimateTargetFx?.entry !== entry) {
      disposeTargetFxMediaEntry(entry);
      targetFxMediaCache.delete(src);
    }
  }
  if (Number.isFinite(view.renderer.version)) view.renderer.version++;
  wakeView(view);
  return warmed;
}

/** 释放指定 Token 持有的所有动作纹理与视频，并停止其当前动作。 */
export function disposeTokenActionSprites(tokenId, renderer = boundView?.renderer) {
  const id = String(tokenId ?? "");
  if (!id) return;
  const cur = activeActions.get(id);
  if (cur) finishActionState(cur, "disposed");
  const gl = renderer?.gl;
  if (!gl) return;
  const pool = mediaPoolsByGl.get(gl);
  if (!pool) return;
  const prefix = `${id}|`;
  for (const [key, entry] of pool) {
    if (key.startsWith(prefix)) {
      disposeMediaEntry(gl, entry);
      pool.delete(key);
    }
  }
}

/** 停止指定槽位的所有活跃动作（例如停止绝招舞台时同步结束绝招立牌状态）。 */
export function stopDioramaActionSlot(slot) {
  if (!VALID_SLOTS.has(slot)) return;
  for (const state of [...activeActions.values()]) {
    if (state.slot === slot) finishActionState(state, "stopped");
  }
}

/** 延长带有指定标签的活跃动作持续时间（用于绝招二阶段目标特效同步持续受击）。 */
export function extendTaggedDioramaActions(tag, nextDurationMs, { now = performance.now() } = {}) {
  const cleanTag = String(tag || "");
  if (!cleanTag) return 0;
  const safeDur = Math.max(120, Math.round(Number(nextDurationMs) || 0));
  let updated = 0;
  for (const state of [...activeActions.values()]) {
    if (state.tag !== cleanTag || state.ended) continue;
    state.durationOverrideMs = safeDur;
    state.duration = Math.max(safeDur, Math.round(now - state.startedAt + safeDur));
    state.deadlineAt = now + safeDur;
    if (state.timeoutId) globalThis.clearTimeout?.(state.timeoutId);
    state.timeoutId = globalThis.setTimeout?.(() => {
      finishActionState(state, "timeout");
    }, Math.max(16, safeDur)) ?? 0;
    updated++;
  }
  if (updated > 0) wakeView();
  return updated;
}

/** 停止并结束带有指定标签的活跃动作。 */
export function stopTaggedDioramaActions(tag, reason = "stopped") {
  const cleanTag = String(tag || "");
  if (!cleanTag) return 0;
  let stopped = 0;
  for (const state of [...activeActions.values()]) {
    if (state.tag === cleanTag && !state.ended) {
      finishActionState(state, reason);
      stopped++;
    }
  }
  return stopped;
}

/** 停止全部活跃动作并释放当前 GL 池中的战斗与待机视频纹理。 */
export function stopDioramaActionSprites({ disposePool = false } = {}) {
  for (const state of [...activeActions.values()]) {
    finishActionState(state, "stopped");
  }
  activeActions.clear();
  stopUltimateTargetFx("stopped");
  pauseDioramaIdleVideos(boundView?.renderer);
  if (disposePool) {
    disposeTargetFxMediaCache();
  }
  if (disposePool && boundView?.renderer?.gl) {
    const gl = boundView.renderer.gl;
    const pool = mediaPoolsByGl.get(gl);
    if (pool) {
      for (const entry of pool.values()) disposeMediaEntry(gl, entry);
      pool.clear();
    }
    const idlePool = idleMediaPoolsByGl.get(gl);
    if (idlePool) {
      for (const entry of idlePool.values()) disposeMediaEntry(gl, entry);
      idlePool.clear();
    }
  }
  if (disposePool) boundView = null;
}

/** 当前是否存在尚未过期的动作立牌/前冲状态（供 `needsFrame` 唤醒渲染循环）。 */
export function hasActiveDioramaActionSprites(now = performance.now()) {
  for (const [id, state] of activeActions) {
    if (isActionExpired(state, now) || state.token?.destroyed) {
      finishActionState(state, "expired");
      activeActions.delete(id);
    } else {
      return true;
    }
  }
  return false;
}

/**
 * 触发一次 Token 战斗动作立牌或默认前冲。
 * @returns {{ started: boolean, hasMedia: boolean, lungeOnly?: boolean, duration: number, reason?: string }}
 */
export function triggerDioramaAction({
  view = null,
  token,
  targetTokens = [],
  slot = "attack",
  moveName = "",
  photosafe = false,
  enabled = true,
  allowDefaultLunge = true,
  durationOverrideMs = 0,
  loopMedia = false,
  tag = "",
  onFinish = null,
  onDurationChange = null,
  now = performance.now()
} = {}) {
  if (!enabled) return { started: false, hasMedia: false, duration: 0, reason: "disabled" };
  if (!VALID_SLOTS.has(slot)) return { started: false, hasMedia: false, duration: 0, reason: "invalid-slot" };

  const activeView = view ?? boundView;
  if (activeView) boundView = activeView;
  const renderer = activeView?.renderer ?? null;
  if (isRendererFlatOrUnavailable(renderer)) {
    return { started: false, hasMedia: false, duration: 0, reason: "flat-or-unavailable" };
  }
  if (isTokenBlockedForAction(token, { renderer })) {
    return { started: false, hasMedia: false, duration: 0, reason: "token-blocked" };
  }

  const tokenId = String(token.document?.id ?? token.id ?? "");
  if (!tokenId) return { started: false, hasMedia: false, duration: 0, reason: "no-token-id" };

  const current = activeActions.get(tokenId);
  if (!canOverrideAction(current, slot, now)) {
    return { started: false, hasMedia: false, duration: 0, reason: "lower-priority" };
  }

  const slotConfig = resolveActionSlot(token.document ?? token, slot);
  const { hasDir, dirX, dirZ } = computeTargetWorldDirection(token, targetTokens);

  if (slotConfig.src) {
    const isVideo = isVideoActionSrc(slotConfig.src);
    const sheetMetrics = !isVideo && isSpriteSheetSlot(slotConfig)
      ? resolveSpriteSheetMetrics(slotConfig)
      : null;
    const clip = isVideo
      ? { start: slotConfig.start, end: slotConfig.end, rate: slotConfig.rate }
      : null;
    const gl = renderer?.gl ?? null;
    const entry = gl
      ? ensureMediaEntry(gl, tokenId, slot, slotConfig.src, {
        isSheet: Boolean(sheetMetrics),
        startTime: clip?.start ?? 0
      })
      : null;
    if (entry?.failed) {
      return { started: false, hasMedia: false, duration: 0, reason: "media-failed" };
    }
    if (current) finishActionState(current, "overridden");
    const overrideMs = Number(durationOverrideMs) > 0 ? Math.max(120, Math.round(Number(durationOverrideMs))) : 0;
    const duration = overrideMs > 0
      ? overrideMs
      : (isVideo
        ? computeVideoFallbackTimeoutMs(entry?.video?.duration, slot, clip)
        : (sheetMetrics
          ? sheetMetrics.durationMs
          : resolveStaticImageDurationMs(slot, slotConfig)));
    const actionId = ++actionSeq;
    const state = {
      actionId,
      tokenId,
      token,
      slot,
      moveName: String(moveName || ""),
      scale: slotConfig.scale,
      isVideo,
      loopMedia: Boolean(loopMedia),
      durationOverrideMs: overrideMs,
      tag: String(tag || ""),
      clip,
      clipEffectiveEnd: clip && clip.end > clip.start ? clip.end : 0,
      sheet: sheetMetrics,
      hasMedia: true,
      lungeOnly: false,
      entry,
      hasDir,
      dirX,
      dirZ,
      photosafe: Boolean(photosafe),
      startedAt: now,
      duration,
      deadlineAt: now + duration,
      ended: false,
      timeoutId: 0,
      onFinish,
      onDurationChange
    };
    activeActions.set(tokenId, state);

    let playPromise = null;
    if (entry && isVideo) {
      if (entry.ready) {
        playPromise = startVideoPlayback(entry, state);
        if (state.ended) {
          return { started: false, hasMedia: false, duration: 0, reason: "play-failed" };
        }
      } else {
        entry.pendingPlayActionId = actionId;
      }
    }

    if (!state.timeoutId) {
      state.timeoutId = globalThis.setTimeout?.(() => {
        finishActionState(state, "timeout");
      }, Math.max(16, state.deadlineAt - now)) ?? 0;
    }

    wakeView(activeView);
    return {
      started: true,
      hasMedia: true,
      isVideo,
      lungeOnly: false,
      duration: state.duration,
      playPromise,
      cancel: () => finishActionState(state, "cancelled")
    };
  }

  if (slot === "attack" && allowDefaultLunge && !photosafe) {
    if (current) finishActionState(current, "overridden");
    const duration = DEFAULT_LUNGE_DURATION_MS;
    const state = {
      actionId: ++actionSeq,
      tokenId,
      token,
      slot,
      moveName: String(moveName || ""),
      scale: 1,
      isVideo: false,
      loopMedia: false,
      durationOverrideMs: 0,
      tag: String(tag || ""),
      hasMedia: false,
      lungeOnly: true,
      entry: null,
      hasDir,
      dirX,
      dirZ,
      photosafe: false,
      startedAt: now,
      duration,
      deadlineAt: now + duration,
      ended: false,
      timeoutId: 0,
      onFinish
    };
    activeActions.set(tokenId, state);
    state.timeoutId = globalThis.setTimeout?.(() => {
      finishActionState(state, "timeout");
    }, duration) ?? 0;
    wakeView(activeView);
    return { started: true, hasMedia: false, isVideo: false, lungeOnly: true, duration };
  }

  return { started: false, hasMedia: false, duration: 0, reason: "no-media" };
}

/** 按 Rutz 立牌比例公式以单帧尺寸计算待机雪碧图的宽、高与绘制高（避免横排雪碧图被整图宽高比压矮）。 */
export function computeIdleSpriteSheetStandeeSize(renderer, L, frameW, frameH) {
  const safeFrameW = Math.max(1, Number(frameW) || 1);
  const safeFrameH = Math.max(1, Number(frameH) || 1);
  const t = L?.t ?? {};
  if (!renderer?.opts && typeof renderer?.standeeStretch !== "function") {
    const baseH = Math.max(0.05, Number(L?.h) || 1);
    const sized = computeActionStandeeSize(baseH, safeFrameW, safeFrameH, 1);
    const fall = Number(L?.fall) || 0;
    const hDraw = fall > 0 && Number.isFinite(L?.hDraw) ? Number(L.hDraw) : sized.hDraw;
    return { w: sized.w, h: sized.h, hDraw };
  }
  const standeeScale = Number(renderer?.opts?.standeeScale) || 1;
  const upright = typeof renderer?.standeeStretch === "function"
    ? Math.max(0.2, Number(renderer.standeeStretch()) || 1)
    : 1;
  const tw = Number(t.w) || 1;
  const fk = tw <= 0.5 ? 0.5 : tw <= 1 ? 1 : 0.75 * tw + 0.25;
  const sizeK = Number(t.sizeK) > 0 ? Number(t.sizeK) : 0;
  const heightK = Number(t.heightK) > 0 ? Number(t.heightK) : 1;
  const k = (tw > 1 ? Math.max(sizeK, fk) : (sizeK || fk)) * heightK;
  const aspect = safeFrameH / safeFrameW;
  let h = 1.2 * standeeScale * k;
  let w = h / Math.max(0.05, aspect);
  const maxW = Math.max(tw, k) * 1.25 * Math.max(1, standeeScale);
  if (w > maxW) {
    w = maxW;
    h = w * aspect;
  }
  h *= upright;
  const fall = Number(L?.fall) || 0;
  const front = t.fallWay === "front" && t.fallen !== "dead";
  const hDraw = fall > 0 && !front ? h * (1 - fall * (1 - 1 / upright)) : h;
  return { w, h, hDraw };
}

function resolveActionBaseHeight(renderer, gl, L, t, idleEnabled) {
  if (idleEnabled && gl && (renderer?.opts || typeof renderer?.standeeStretch === "function")) {
    const customIdle = resolveCustomIdleForRendererToken(t);
    if (customIdle && !customIdle.isVideo) {
      const metrics = resolveSpriteSheetMetrics({ ...customIdle.idle, src: customIdle.src });
      if (metrics.isSheet) {
        const wantPlay = t.play !== false;
        const idleEntry = ensureIdleMediaEntry(gl, customIdle.src, customIdle.idle, false, wantPlay);
        if (idleEntry && !idleEntry.failed && idleEntry.ready && idleEntry.tex) {
          return computeIdleSpriteSheetStandeeSize(renderer, L, idleEntry.w / metrics.cols, idleEntry.h / metrics.rows).h;
        }
      }
    }
  }
  return L.h;
}

function applyIdleStandeeToLayoutEntry(renderer, gl, L, t, now) {
  if (!gl) return false;
  const customIdle = resolveCustomIdleForRendererToken(t);
  if (!customIdle) return false;
  const wantPlay = t.play !== false;
  if (customIdle.isVideo) {
    const entry = ensureIdleMediaEntry(gl, customIdle.src, customIdle.idle, true, wantPlay, { autoPlay: wantPlay });
    if (!entry || entry.failed) return false;
    stepIdleVideoEntry(gl, entry, customIdle.idle, wantPlay, now);
    if (entry.ready && entry.tex) {
      // 仅替换纹理，完整保留 Rutz 算好的画幅裁切框 L.uv、身高 L.h 与朝向 L.flip
      L.rec = {
        tex: entry.tex,
        w: entry.w,
        h: entry.h,
        ready: true
      };
      return wantPlay;
    }
    return false;
  }

  const metrics = resolveSpriteSheetMetrics({ ...customIdle.idle, src: customIdle.src });
  if (!metrics.isSheet) return false;
  const entry = ensureIdleMediaEntry(gl, customIdle.src, customIdle.idle, false, wantPlay);
  if (!entry || entry.failed || !entry.ready || !entry.tex) return false;
  const frameIndex = wantPlay
    ? Math.floor(((Math.max(0, now) / 1000) * metrics.fps) % metrics.frameCount)
    : 0;
  L.rec = {
    tex: entry.tex,
    w: entry.w,
    h: entry.h,
    ready: true
  };
  L.uv = computeSpriteSheetFrameUv(frameIndex, metrics.cols, metrics.rows, entry.w, entry.h);
  const sized = computeIdleSpriteSheetStandeeSize(renderer, L, entry.w / metrics.cols, entry.h / metrics.rows);
  L.w = sized.w;
  L.h = sized.h;
  L.hDraw = sized.hDraw;
  return wantPlay;
}

function refreshStandeeOverlapFade(renderer, layout, cam) {
  if (!Array.isArray(layout) || layout.length === 0) return;
  if (!Array.isArray(cam?.right) || cam.right.length < 3 || !Array.isArray(cam?.up) || cam.up.length < 3) return;
  const [rx, ry, rz] = cam.right;
  const [ux, uy, uz] = cam.up;
  const isGhost = t => !t || Boolean(t.ghost) || Boolean(t.prop)
    || String(t.id ?? "").endsWith("#ghost") || String(t.id ?? "").endsWith("#start");
  for (const L of layout) {
    if (!Array.isArray(L?.base) || L.base.length < 3) continue;
    const x = L.base[0] * rx + L.base[1] * ry + L.base[2] * rz;
    const y = L.base[0] * ux + L.base[1] * uy + L.base[2] * uz;
    const w = Number(L.w) || 0;
    const h = Number(L.h) || 0;
    L.rect = [x - w * 0.42, y, x + w * 0.42, y + h * uy];
    L.fade = 1;
  }
  const focus = Array.isArray(renderer?._focus)
    ? renderer._focus.filter(L => Array.isArray(L?.rect) && L.rect.length >= 4)
    : layout.filter(L => (L?.t?.controlled || L?.t?.hovered) && !isGhost(L.t) && !((L.fall ?? 0) > 0.5) && Array.isArray(L?.rect));
  for (const F of focus) {
    const fa = Math.max(1e-6, (F.rect[2] - F.rect[0]) * (F.rect[3] - F.rect[1]));
    for (const L of layout) {
      if (L === F || focus.includes(L) || !Array.isArray(L?.rect)) continue;
      if (!Number.isFinite(L.depth) || !Number.isFinite(F.depth) || L.depth <= F.depth + 0.05) continue;
      const ox = Math.min(L.rect[2], F.rect[2]) - Math.max(L.rect[0], F.rect[0]);
      const oy = Math.min(L.rect[3], F.rect[3]) - Math.max(L.rect[1], F.rect[1]);
      if (ox > 0 && oy > 0 && (ox * oy) / fa > 0.15) L.fade = 0.38;
    }
  }
}

/**
 * 在 Rutz `_standeeLayout` 返回后叠加战斗动作与自定义待机立牌渲染变换（应在受击击退反应前执行）。
 * - 战斗动作槽：自动面向目标、替换 `L.rec`/`L.uv` 并锁定基准身高；
 * - 自定义待机：视频替换 `L.rec` 但完整保留 Rutz `L.uv`/`L.w`/`L.h`，雪碧图按单帧比例更新 `L.w`/`L.h`/`L.hDraw` 与 `L.uv`。
 */
export function applyActionSpritesToStandeeLayout(
  renderer,
  layout,
  cam,
  now = performance.now(),
  { idleEnabled = true } = {}
) {
  if (!Array.isArray(layout) || layout.length === 0) {
    pauseDioramaIdleVideos(renderer);
    if (renderer?.gl) gcIdleMediaPool(renderer.gl, now);
    return layout;
  }

  // 清理过期或已销毁的战斗动作状态
  for (const [id, state] of activeActions) {
    if (isActionExpired(state, now) || state.token?.destroyed) {
      finishActionState(state, "expired");
      activeActions.delete(id);
    }
  }
  if (isRendererFlatOrUnavailable(renderer)) {
    pauseDioramaIdleVideos(renderer);
    if (renderer?.gl) gcIdleMediaPool(renderer.gl, now);
    return layout;
  }

  const camRight = cam?.right ?? [1, 0, 0];
  const gl = renderer?.gl ?? null;
  let anyIdleAnim = false;
  let anySizeChanged = false;

  for (const L of layout) {
    if (isNonTokenLayoutEntry(L)) continue;
    const prevW = L.w;
    const prevH = L.h;
    try {
      const t = L.t;
      if (isFallenLayoutEntry(L)) {
        if (idleEnabled && applyIdleStandeeToLayoutEntry(renderer, gl, L, t, now)) {
          anyIdleAnim = true;
        }
        continue;
      }
      const id = String(t.id);
      const state = activeActions.get(id);

      if (!state) {
        if (idleEnabled && applyIdleStandeeToLayoutEntry(renderer, gl, L, t, now)) {
          anyIdleAnim = true;
        }
        continue;
      }

      if (isActionExpired(state, now) || state.token?.destroyed) {
        finishActionState(state, "expired");
        if (idleEnabled && applyIdleStandeeToLayoutEntry(renderer, gl, L, t, now)) {
          anyIdleAnim = true;
        }
        continue;
      }

      const progress = clamp((now - state.startedAt) / Math.max(1, state.duration), 0, 1);

      // 1. 出招方向自动朝向目标（仅当待机图声明了朝向且方向不在前后正中线），并同步持久朝向；
      //    若动作播放中途玩家按 F 手动翻转（t.flip 变化），保留 Rutz 已翻转的朝向且不再覆写 _faces.flipSeen
      if (state.hasDir) {
        const screenSide = resolveTargetScreenSide(state.dirX, state.dirZ, camRight);
        if (screenSide) {
          const curFlipFlag = Boolean(t.flip);
          if (!state.facingSynced) {
            state.facingSynced = true;
            state.syncedFlipFlag = curFlipFlag;
            state.syncedScreenSide = screenSide;
            L.flip = computeFacingFlip(L.flip, t.facing, state.dirX, state.dirZ, camRight);
            syncRendererTokenFacing(renderer, t, screenSide);
          } else if (curFlipFlag === state.syncedFlipFlag) {
            L.flip = computeFacingFlip(L.flip, t.facing, state.dirX, state.dirZ, camRight);
            if (screenSide !== state.syncedScreenSide) {
              state.syncedScreenSide = screenSide;
              syncRendererTokenFacing(renderer, t, screenSide);
            }
          }
        }
      }

      // 2. 替换动作图/视频/雪碧图（首帧未就绪时保留自定义待机立牌，防止闪烁或露出整张雪碧图）
      if (state.hasMedia && state.entry?.ready && state.entry.tex) {
        if (state.entry.isVideo) {
          const video = state.entry.video;
          const clipStart = state.clip?.start ?? 0;
          const clipEndTol = computeClipEndLeadSec(clipStart, state.clipEffectiveEnd, 0.012);
          if (video && state.clipEffectiveEnd > 0 && video.currentTime >= state.clipEffectiveEnd - clipEndTol) {
            if (state.loopMedia) {
              seekVideoSafely(video, clipStart);
              if (video.paused) video.play?.().catch?.(() => {});
            } else {
              finishActionState(state, "clip-ended");
              if (idleEnabled && applyIdleStandeeToLayoutEntry(renderer, gl, L, t, now)) {
                anyIdleAnim = true;
              }
              continue;
            }
          }
          refreshVideoTextureIfNeeded(gl, state.entry);
        }
        const baseH = resolveActionBaseHeight(renderer, gl, L, t, idleEnabled);
        L.rec = {
          tex: state.entry.tex,
          w: state.entry.w,
          h: state.entry.h,
          ready: true
        };
        if (state.sheet) {
          const elapsedSec = Math.max(0, (now - state.startedAt) / 1000);
          const rawIndex = Math.floor(elapsedSec * state.sheet.fps);
          const frameIndex = state.loopMedia
            ? rawIndex % state.sheet.frameCount
            : Math.min(state.sheet.frameCount - 1, rawIndex);
          L.uv = computeSpriteSheetFrameUv(frameIndex, state.sheet.cols, state.sheet.rows, state.entry.w, state.entry.h);
          const frameW = state.entry.w / state.sheet.cols;
          const frameH = state.entry.h / state.sheet.rows;
          const sized = computeActionStandeeSize(baseH, frameW, frameH, state.scale);
          L.w = sized.w;
          L.h = sized.h;
          L.hDraw = sized.hDraw;
          continue;
        }

        L.uv = [0, 0, 1, 1];
        const sized = computeActionStandeeSize(baseH, state.entry.w, state.entry.h, state.scale);
        L.w = sized.w;
        L.h = sized.h;
        L.hDraw = sized.hDraw;

        // 静态图轻量动感
        if (!state.entry.isVideo && !state.photosafe) {
          if (state.slot === "attack" && Array.isArray(L.base) && L.base.length >= 3) {
            const lungeDirX = state.hasDir ? state.dirX : (Number(camRight[0]) || 0) * ((L.flip ?? 1) >= 0 ? 1 : -1);
            const lungeDirZ = state.hasDir ? state.dirZ : (Number(camRight[2]) || 0) * ((L.flip ?? 1) >= 0 ? 1 : -1);
            const { offsetCells, tilt } = sampleAttackLunge(progress, { amplitudeScale: 0.6, photosafe: false });
            L.base = [L.base[0] + lungeDirX * offsetCells, L.base[1], L.base[2] + lungeDirZ * offsetCells];
            if ((L.fall ?? 0) < 0.25 && tilt > 1e-4) {
              const dot = lungeDirX * (Number(camRight[0]) || 0) + lungeDirZ * (Number(camRight[2]) || 0);
              L.fall = tilt;
              L.fallDir = dot >= 0 ? 1 : -1;
            }
          } else if (state.slot === "cast" && Array.isArray(L.base) && L.base.length >= 3) {
            const lift = sampleCastHoverOffset(progress, { photosafe: false });
            L.base = [L.base[0], L.base[1] + lift, L.base[2]];
          }
        }
        continue;
      }

      // 动作未就绪或默认前冲期间仍先维持自定义待机渲染
      if (idleEnabled && applyIdleStandeeToLayoutEntry(renderer, gl, L, t, now)) {
        anyIdleAnim = true;
      }

      // 3. 未配置攻击图时的默认前冲微动画（不触碰 L.ring）
      if (state.lungeOnly && !state.photosafe && Array.isArray(L.base) && L.base.length >= 3) {
        const lungeDirX = state.hasDir ? state.dirX : (Number(camRight[0]) || 0) * ((L.flip ?? 1) >= 0 ? 1 : -1);
        const lungeDirZ = state.hasDir ? state.dirZ : (Number(camRight[2]) || 0) * ((L.flip ?? 1) >= 0 ? 1 : -1);
        const { offsetCells, tilt } = sampleAttackLunge(progress, { amplitudeScale: 1, photosafe: false });
        L.base = [
          L.base[0] + lungeDirX * offsetCells,
          L.base[1],
          L.base[2] + lungeDirZ * offsetCells
        ];
        if ((L.fall ?? 0) < 0.25 && tilt > 1e-4) {
          const dot = lungeDirX * (Number(camRight[0]) || 0) + lungeDirZ * (Number(camRight[2]) || 0);
          L.fall = tilt;
          L.fallDir = dot >= 0 ? 1 : -1;
        }
      }
    } finally {
      if (L.w !== prevW || L.h !== prevH) anySizeChanged = true;
    }
  }
  if (anySizeChanged) refreshStandeeOverlapFade(renderer, layout, cam);
  if (renderer) idleAnimStateByRenderer.set(renderer, anyIdleAnim ? now : 0);
  if (gl) gcIdleMediaPool(gl, now);
  return layout;
}

/** 测试或外部状态查询辅助：读取某 Token 当前活跃动作快照。 */
export function getActiveDioramaActionState(tokenId) {
  return activeActions.get(String(tokenId ?? "")) ?? null;
}

/* -------------------------------------------- */
/*  绝招目标位 3D 特效媒体池与生命周期           */
/* -------------------------------------------- */

const targetFxMediaCache = new Map();
let activeUltimateTargetFx = null;
let targetFxSeq = 0;

function settleTargetFxWaiters(entry, ok) {
  const waiters = entry?.waiters;
  if (!Array.isArray(waiters) || waiters.length === 0) return;
  const list = waiters.splice(0);
  for (const finish of list) {
    try {
      finish(ok);
    } catch {
      // 忽略单个等待者异常
    }
  }
}

function disposeTargetFxMediaEntry(entry) {
  if (!entry) return;
  entry.disposed = true;
  settleTargetFxWaiters(entry, false);
  if (entry.video) {
    try {
      entry.video.pause?.();
      entry.video.removeAttribute?.("src");
      entry.video.load?.();
    } catch {
      // 忽略卸载清理异常
    }
    entry.video = null;
  }
  if (entry.img) {
    entry.img.onload = null;
    entry.img.onerror = null;
    entry.img = null;
  }
  entry.ready = false;
}

function disposeTargetFxMediaCache() {
  for (const entry of targetFxMediaCache.values()) {
    disposeTargetFxMediaEntry(entry);
  }
  targetFxMediaCache.clear();
}

function finishUltimateTargetFx(reason = "ended") {
  const state = activeUltimateTargetFx;
  if (!state || state.ended) return false;
  state.ended = true;
  activeUltimateTargetFx = null;
  if (state.timeoutId) {
    globalThis.clearTimeout?.(state.timeoutId);
    state.timeoutId = 0;
  }
  const vid = state.entry?.video;
  if (vid && state.entry?.activeFxId === state.fxId) {
    state.entry.activeFxId = 0;
    try {
      if (!vid.paused) vid.pause?.();
      seekVideoSafely(vid, state.entry.defaultStartTime);
    } catch {
      // 忽略视频暂停或复位异常
    }
  }
  if (typeof state.onFinish === "function") {
    try {
      state.onFinish(reason);
    } catch (error) {
      console.warn(`${MODULE_ID} | 绝招目标特效结束回调异常。`, error);
    }
  }
  wakeView();
  return true;
}

function armTargetFxPlaybackClock(state, durationMs, now = performance.now()) {
  if (!state || state.ended) return;
  const nextMax = Math.max(16, Math.round(Number(durationMs) || state.duration || 1800));
  state.startedAt = now;
  state.duration = nextMax;
  state.deadlineAt = now + nextMax;
  if (state.timeoutId) {
    globalThis.clearTimeout?.(state.timeoutId);
    state.timeoutId = 0;
  }
  state.timeoutId = globalThis.setTimeout?.(() => {
    if (activeUltimateTargetFx === state) finishUltimateTargetFx("timeout");
  }, nextMax) ?? 0;
}

function startTargetFxVideoPlayback(entry, state) {
  const video = entry?.video;
  if (!video || entry.disposed || state.ended) return null;
  entry.activeFxId = state.fxId;
  const clip = state.clip ?? { start: 0, end: 0, rate: 1 };
  const timing = computeVideoClipTiming(video.duration, clip);
  const targetStart = timing ? timing.effectiveStart : clip.start;
  state.clipEffectiveEnd = timing?.hasCustomEnd ? timing.effectiveEnd : 0;

  try {
    video.loop = false;
    video.playbackRate = clip.rate;
    if (Math.abs((Number(video.currentTime) || 0) - targetStart) > 0.03 || targetStart === 0) {
      video.currentTime = targetStart;
    }
  } catch {
    // 部分流媒体刚就绪时暂不允许设置 currentTime
  }

  const hasKnownDuration = (Number.isFinite(video.duration) && video.duration > 0) || Boolean(timing);
  const nextMax = hasKnownDuration
    ? computeVideoFallbackTimeoutMs(video.duration, "ultimate", clip)
    : state.duration;
  state.duration = nextMax;

  let playPromise = null;
  try {
    const rawPlay = video.play?.();
    if (rawPlay && typeof rawPlay.then === "function") {
      state.playConfirmed = false;
      if (state.timeoutId) {
        globalThis.clearTimeout?.(state.timeoutId);
        state.timeoutId = 0;
      }
      // 等待 play() 兑现期间由外部 1200ms 确认窗口兜底，避免短视频在开播前过期
      state.deadlineAt = Infinity;
      playPromise = Promise.resolve(rawPlay).then(
        () => {
          if (state.ended) {
            if (entry.activeFxId === 0 || entry.activeFxId === state.fxId) {
              try { if (!video.paused) video.pause?.(); } catch { /* 忽略 */ }
            }
            return false;
          }
          state.playConfirmed = true;
          armTargetFxPlaybackClock(state, nextMax, performance.now());
          wakeView();
          return true;
        },
        () => {
          if (!state.ended) finishUltimateTargetFx("play-failed");
          return false;
        }
      );
    } else {
      state.playConfirmed = true;
      armTargetFxPlaybackClock(state, nextMax, performance.now());
      if (hasKnownDuration && typeof state.onDurationChange === "function") {
        try {
          state.onDurationChange(nextMax);
        } catch (error) {
          console.warn(`${MODULE_ID} | 绝招目标特效时长同步异常。`, error);
        }
      }
    }
  } catch {
    finishUltimateTargetFx("play-failed");
    return null;
  }

  return playPromise;
}

function ensureTargetFxMediaEntry(src, { startTime = 0 } = {}) {
  const cleanSrc = typeof src === "string" ? src.trim() : "";
  if (!cleanSrc) return null;
  const nextStart = clampActionTime(startTime);
  const existing = targetFxMediaCache.get(cleanSrc);
  if (existing && !existing.disposed) {
    if (existing.failed && existing.activeFxId === 0 && activeUltimateTargetFx?.entry !== existing) {
      disposeTargetFxMediaEntry(existing);
      targetFxMediaCache.delete(cleanSrc);
    } else {
      if (existing.defaultStartTime !== nextStart) {
        existing.defaultStartTime = nextStart;
        if (existing.isVideo && existing.video && existing.activeFxId === 0 && existing.video.paused) {
          seekVideoSafely(existing.video, nextStart);
        }
      }
      return existing;
    }
  }

  const isVideo = isVideoActionSrc(cleanSrc);
  const entry = {
    src: cleanSrc,
    isVideo,
    defaultStartTime: isVideo ? nextStart : 0,
    w: 128,
    h: 128,
    ready: false,
    failed: false,
    disposed: false,
    video: null,
    img: null,
    waiters: [],
    activeFxId: 0
  };
  targetFxMediaCache.set(cleanSrc, entry);

  if (typeof globalThis.document?.createElement !== "function" && (!isVideo && typeof globalThis.Image !== "function")) {
    return entry;
  }

  if (isVideo) {
    if (typeof globalThis.document?.createElement !== "function") return entry;
    const v = globalThis.document.createElement("video");
    Object.assign(v, {
      muted: true,
      loop: false,
      playsInline: true,
      preload: "auto",
      crossOrigin: "anonymous"
    });
    entry.video = v;
    v.addEventListener?.("loadeddata", () => {
      if (entry.disposed) return;
      entry.w = Math.max(1, v.videoWidth || 128);
      entry.h = Math.max(1, v.videoHeight || 128);
      entry.ready = true;
      settleTargetFxWaiters(entry, true);
      const cur = activeUltimateTargetFx;
      if (cur && cur.entry === entry && !cur.ended) {
        startTargetFxVideoPlayback(entry, cur);
      } else {
        try {
          v.pause?.();
          seekVideoSafely(v, entry.defaultStartTime);
        } catch {
          // 忽略复位异常
        }
      }
      wakeView();
    }, { once: true });
    v.addEventListener?.("ended", () => {
      if (entry.disposed) return;
      const cur = activeUltimateTargetFx;
      if (cur && cur.entry === entry && cur.fxId === entry.activeFxId) {
        finishUltimateTargetFx("ended");
      }
    });
    v.addEventListener?.("error", () => {
      entry.failed = true;
      settleTargetFxWaiters(entry, false);
      const cur = activeUltimateTargetFx;
      if (cur && cur.entry === entry) {
        finishUltimateTargetFx("error");
      }
    }, { once: true });
    v.src = cleanSrc;
  } else if (typeof globalThis.Image === "function") {
    const img = new globalThis.Image();
    entry.img = img;
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (entry.disposed) return;
      entry.w = Math.max(1, img.naturalWidth || img.width || 128);
      entry.h = Math.max(1, img.naturalHeight || img.height || 128);
      entry.ready = true;
      settleTargetFxWaiters(entry, true);
      wakeView();
    };
    img.onerror = () => {
      entry.failed = true;
      settleTargetFxWaiters(entry, false);
      const cur = activeUltimateTargetFx;
      if (cur && cur.entry === entry) {
        finishUltimateTargetFx("error");
      }
    };
    img.src = cleanSrc;
  }

  return entry;
}

function isUltimateTargetVisible(tok, { isGM = globalThis.game?.user?.isGM === true, renderer = null } = {}) {
  if (!tok || tok.destroyed) return false;
  if (tok.visible === false && !isGM) return false;
  return !isTokenBlockedForAction(tok, { isGM, renderer });
}

/** 筛选当前场景与楼层内可被绝招目标特效聚焦的合法受击 Token 列表（排除施法者与不可见/跨楼层目标）。 */
export function filterValidUltimateTargets(casterToken, targetTokens, renderer = boundView?.renderer) {
  if (!Array.isArray(targetTokens) || targetTokens.length === 0) return [];
  const casterId = String(casterToken?.document?.id ?? casterToken?.id ?? "");
  const isGM = globalThis.game?.user?.isGM === true;
  const seen = new Set();
  const out = [];
  for (const tok of targetTokens) {
    if (!isUltimateTargetVisible(tok, { isGM, renderer })) continue;
    const tokId = String(tok.document?.id ?? tok.id ?? "");
    if (!tokId || (casterId && tokId === casterId) || seen.has(tokId)) continue;
    seen.add(tokId);
    out.push(tok);
  }
  return out;
}

function resolveTargetFxConfigInput(docOrConfig) {
  if (!docOrConfig) return null;
  if (docOrConfig.ultimateTargetFx) return normalizeUltimateTargetFx(docOrConfig.ultimateTargetFx);
  if (docOrConfig.src !== undefined && docOrConfig.mode !== undefined) return normalizeUltimateTargetFx(docOrConfig);
  return resolveActionSpritesForDoc(docOrConfig).ultimateTargetFx;
}

/** 预热绝招配置中的目标位 3D 特效媒体（供绝招阶段一提前缓冲视频/贴图）。 */
export function warmUltimateTargetFxMedia(docOrConfig) {
  const cfg = resolveTargetFxConfigInput(docOrConfig);
  if (!cfg?.enabled || !cfg.src) return null;
  return ensureTargetFxMediaEntry(cfg.src, { startTime: cfg.start });
}

/** 等待绝招阶段二目标特效媒体就绪（已就绪/无宿主DOM同步返回 `true`，失败同步返回 `false`）。 */
export function ensureUltimateTargetFxMediaReady(docOrConfig, timeoutMs = 1200) {
  const cfg = resolveTargetFxConfigInput(docOrConfig);
  if (!cfg?.enabled || !cfg.src) return false;
  const entry = ensureTargetFxMediaEntry(cfg.src, { startTime: cfg.start });
  if (!entry || entry.failed || entry.disposed) return false;
  if (entry.ready || (!entry.video && !entry.img)) return true;

  return new Promise(resolve => {
    let settled = false;
    let timer = 0;
    const finish = ok => {
      if (settled) return;
      settled = true;
      if (timer) globalThis.clearTimeout?.(timer);
      const idx = entry.waiters.indexOf(finish);
      if (idx >= 0) entry.waiters.splice(idx, 1);
      resolve(Boolean(ok && entry.ready && !entry.failed && !entry.disposed));
    };
    entry.waiters.push(finish);
    timer = globalThis.setTimeout?.(() => finish(false), Math.max(100, timeoutMs)) ?? 0;
  });
}

/**
 * 启动绝招阶段二：在所有有效目标位置播放在地或竖立的 3D 特效。
 * @returns {{ started: boolean, duration: number, getDuration?: Function, playPromise?: Promise<boolean>|null, reason?: string, cancel?: Function }}
 */
export function startUltimateTargetFx({
  view = null,
  config = null,
  targetTokens = [],
  photosafe = false,
  onFinish = null,
  onDurationChange = null,
  now = performance.now()
} = {}) {
  const activeView = view ?? boundView;
  if (activeView) boundView = activeView;
  const renderer = activeView?.renderer ?? null;
  if (isRendererFlatOrUnavailable(renderer)) {
    return { started: false, duration: 0, reason: "flat-or-unavailable" };
  }

  const cfg = normalizeUltimateTargetFx(config);
  if (!cfg.enabled || !cfg.src) {
    return { started: false, duration: 0, reason: "disabled" };
  }

  const targets = Array.isArray(targetTokens) ? targetTokens.filter(tok => tok && !tok.destroyed) : [];
  if (targets.length === 0) {
    return { started: false, duration: 0, reason: "no-targets" };
  }

  const entry = ensureTargetFxMediaEntry(cfg.src, { startTime: cfg.start });
  if (!entry || entry.failed) {
    return { started: false, duration: 0, reason: "media-failed" };
  }

  if (activeUltimateTargetFx) {
    finishUltimateTargetFx("overridden");
  }

  const isVideo = isVideoActionSrc(cfg.src);
  const sheet = !isVideo && clampSheetGrid(cfg.cols) * clampSheetGrid(cfg.rows) > 1
    ? resolveSpriteSheetMetrics(cfg)
    : null;
  const clip = isVideo ? { start: cfg.start, end: cfg.end, rate: cfg.rate } : null;
  const duration = isVideo
    ? computeVideoFallbackTimeoutMs(entry.video?.duration, "ultimate", clip)
    : (sheet ? sheet.durationMs : resolveStaticImageDurationMs("ultimate", cfg));

  const fxId = ++targetFxSeq;
  const state = {
    fxId,
    fxPrefix: `xjzl_ult_target_${fxId}`,
    renderer,
    cfg,
    entry,
    targets,
    isVideo,
    sheet,
    clip,
    clipEffectiveEnd: clip && clip.end > clip.start ? clip.end : 0,
    photosafe: Boolean(photosafe),
    startedAt: now,
    duration,
    deadlineAt: now + duration,
    ended: false,
    playConfirmed: !isVideo || !entry.video,
    timeoutId: 0,
    onFinish,
    onDurationChange
  };
  activeUltimateTargetFx = state;

  let playPromise = null;
  if (isVideo && entry.ready && entry.video) {
    playPromise = startTargetFxVideoPlayback(entry, state);
    if (state.ended) {
      return { started: false, duration: 0, reason: "play-failed", playPromise: null };
    }
  }

  if (!state.timeoutId && !playPromise) {
    state.timeoutId = globalThis.setTimeout?.(() => {
      finishUltimateTargetFx("timeout");
    }, Math.max(16, state.deadlineAt - now)) ?? 0;
  }

  if (Number.isFinite(renderer?.version)) renderer.version++;
  wakeView(activeView);
  return {
    started: true,
    duration: state.duration,
    getDuration: () => state.duration,
    playPromise,
    cancel: () => {
      if (activeUltimateTargetFx === state) finishUltimateTargetFx("cancelled");
    }
  };
}

/** 停止当前正在播放的绝招目标位 3D 特效。 */
export function stopUltimateTargetFx(reason = "stopped") {
  return finishUltimateTargetFx(reason);
}

/** 当前是否存在尚未结束的绝招目标位 3D 特效（供 `needsFrame` 维持刷新）。 */
export function hasActiveUltimateTargetFx(now = performance.now()) {
  const state = activeUltimateTargetFx;
  if (!state) return false;
  if (state.ended || now >= state.deadlineAt) {
    finishUltimateTargetFx("expired");
    return false;
  }
  if (isRendererFlatOrUnavailable(state.renderer)) {
    finishUltimateTargetFx("flat-or-unavailable");
    return false;
  }
  return true;
}

/** 为 Rutz `setEffects` 生成当前帧的绝招目标位 3D 特效绘制项。 */
export function buildUltimateTarget3DEffects(renderer, metrics, now = performance.now()) {
  const state = activeUltimateTargetFx;
  if (!state || state.ended) return [];
  if (isRendererFlatOrUnavailable(renderer ?? state.renderer)) {
    finishUltimateTargetFx("flat-or-unavailable");
    return [];
  }
  if (now >= state.deadlineAt || state.entry?.failed || state.entry?.disposed) {
    finishUltimateTargetFx(state.entry?.failed ? "error" : "expired");
    return [];
  }

  if (state.isVideo && state.entry?.video) {
    const clipStart = state.clip?.start ?? 0;
    const clipEndTol = computeClipEndLeadSec(clipStart, state.clipEffectiveEnd, 0.012);
    if (state.clipEffectiveEnd > 0 && state.entry.video.currentTime >= state.clipEffectiveEnd - clipEndTol) {
      finishUltimateTargetFx("clip-ended");
      return [];
    }
  }

  if (state.isVideo && !state.playConfirmed) return [];
  const entry = state.entry;
  if (!entry?.ready) return [];
  const source = entry.video ?? entry.img;
  if (!source) return [];

  let uv = [0, 0, 1, 1];
  let frameW = entry.w || 128;
  let frameH = entry.h || 128;
  if (state.sheet) {
    const elapsedSec = Math.max(0, (now - state.startedAt) / 1000);
    const frameIndex = Math.min(state.sheet.frameCount - 1, Math.floor(elapsedSec * state.sheet.fps));
    uv = computeSpriteSheetFrameUv(frameIndex, state.sheet.cols, state.sheet.rows, entry.w, entry.h);
    frameW = Math.max(1, entry.w / state.sheet.cols);
    frameH = Math.max(1, entry.h / state.sheet.rows);
  }

  const aspect = frameW > 0 && frameH > 0 ? clamp(frameW / frameH, 0.35, 3) : 1;
  const maxCells = state.cfg.size;
  const spanW = aspect >= 1 ? maxCells : maxCells * aspect;
  const spanH = aspect >= 1 ? maxCells / aspect : maxCells;

  // 提取当前水平右向与深度方向；竖立模式需反除 Rutz fxUprightScale 并在当前镜头 yaw 下对齐屏幕比例
  const cam = renderer?.cam;
  let rightX = Number(cam?.right?.[0]);
  let rightZ = Number(cam?.right?.[2]);
  let backX = Number(cam?.back?.[0]);
  let backZ = Number(cam?.back?.[2]);
  if (!Number.isFinite(rightX) || !Number.isFinite(rightZ) || !Number.isFinite(backX) || !Number.isFinite(backZ)) {
    const yawDeg = Number(cam?.yaw ?? renderer?.camTarget?.yaw) || 0;
    const yawRad = yawDeg * (Math.PI / 180);
    rightX = Math.cos(yawRad);
    rightZ = -Math.sin(yawRad);
    backX = Math.sin(yawRad);
    backZ = Math.cos(yawRad);
  } else {
    const rLen = Math.hypot(rightX, rightZ) || 1;
    rightX /= rLen;
    rightZ /= rLen;
    const bLen = Math.hypot(backX, backZ) || 1;
    backX /= bLen;
    backZ /= bLen;
  }

  const isGround = state.cfg.mode === "ground";
  const uprightScale = isGround ? 1 : Math.max(0.2, Number(renderer?.opts?.fxUprightScale) || 0.8);
  const effW = spanW / uprightScale;
  const effH = spanH / uprightScale;
  const axX = rightX * effW;
  const axZ = rightZ * effW;
  const ayX = backX * effH;
  const ayZ = backZ * effH;

  let alpha = 1;
  if (!state.isVideo && !state.sheet) {
    const p = clamp((now - state.startedAt) / Math.max(1, state.duration), 0, 1);
    const fadeIn = clamp(p / 0.12, 0, 1);
    const fadeOut = clamp((1 - p) / 0.22, 0, 1);
    alpha = Math.min(fadeIn, fadeOut);
  }

  const out = [];
  const isGM = globalThis.game?.user?.isGM === true;
  for (const tok of state.targets) {
    if (!isUltimateTargetVisible(tok, { isGM, renderer })) continue;
    const tokId = String(tok.document?.id ?? tok.id ?? "");
    if (!tokId) continue;
    const tokLayout = renderer?._layout?.find?.(L => String(L?.t?.id ?? "") === tokId);
    let cx = NaN;
    let cz = NaN;
    if (Array.isArray(tokLayout?.base) && tokLayout.base.length >= 3) {
      cx = Number(tokLayout.base[0]);
      cz = Number(tokLayout.base[2]);
    } else if (tok.center && metrics?.size > 0) {
      cx = (Number(tok.center.x) - Number(metrics.ox || 0)) / metrics.size;
      cz = (Number(tok.center.y) - Number(metrics.oy || 0)) / metrics.size;
    }
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) continue;

    out.push({
      id: `${state.fxPrefix}_${tokId}`,
      source,
      dynamic: state.isVideo,
      p0: [cx - 0.5 * axX - 0.5 * ayX, cz - 0.5 * axZ - 0.5 * ayZ],
      px: [cx + 0.5 * axX - 0.5 * ayX, cz + 0.5 * axZ - 0.5 * ayZ],
      py: [cx - 0.5 * axX + 0.5 * ayX, cz - 0.5 * axZ + 0.5 * ayZ],
      uv,
      mode: state.cfg.mode,
      tok: tokId,
      attach: !isGround,
      alpha,
      tint: [1, 1, 1],
      additive: state.cfg.additive,
      light: !state.photosafe,
      ...(isGround ? {} : { xjzlFrontBoost: 1.8 })
    });
  }
  return out;
}

/** 测试或外部状态查询辅助：读取当前活跃绝招目标特效快照。 */
export function getActiveUltimateTargetFxState() {
  return activeUltimateTargetFx;
}

/** 测试或外部状态查询辅助：检查指定目标特效路径当前是否仍保留在缓存中。 */
export function hasCachedTargetFxMedia(src) {
  const cleanSrc = typeof src === "string" ? src.trim() : "";
  return Boolean(cleanSrc && targetFxMediaCache.has(cleanSrc));
}
