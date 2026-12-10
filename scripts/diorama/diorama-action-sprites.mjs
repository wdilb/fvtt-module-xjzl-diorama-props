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

const VIDEO_EXT_RE = /\.(webm|mp4|m4v|ogv)(\?|#|$)/i;
const VALID_SLOTS = new Set(ACTION_SLOTS);

/** 活跃动作状态表：tokenId -> ActionState */
const activeActions = new Map();
/** 按 WebGL2RenderingContext 隔离的一次性媒体与纹理池：gl -> Map<cacheKey, MediaEntry> */
const mediaPoolsByGl = new WeakMap();
/** 记录最近打开过动作立牌的渲染器/视图，用于设置变更与场景销毁时清理 */
let boundView = null;
let actionSeq = 0;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function clampActionScale(scale) {
  const num = Number(scale);
  if (!Number.isFinite(num) || num <= 0) return 1;
  return Math.round(clamp(num, ACTION_SCALE_MIN, ACTION_SCALE_MAX) * 100) / 100;
}

export function createEmptyActionSprites() {
  return {
    version: 1,
    slots: {
      attack: { src: "", scale: 1 },
      cast: { src: "", scale: 1 },
      hit: { src: "", scale: 1 },
      ultimate: { src: "", scale: 1 }
    }
  };
}

/** 规范化单个动作槽位配置 `{ src, scale }`。 */
export function normalizeActionSlot(raw) {
  const src = typeof raw?.src === "string" ? raw.src.trim() : "";
  const scale = clampActionScale(raw?.scale);
  return { src, scale };
}

/** 规范化完整的 `actionSprites` 旗标对象，确保四个槽位齐全且数值合法。 */
export function normalizeActionSprites(raw) {
  const result = createEmptyActionSprites();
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

/** 计算视频播放的兜底最大时长（防止坏视频未触发 ended 导致卡死）。 */
export function computeVideoFallbackTimeoutMs(videoDurationSec, slot) {
  if (Number.isFinite(videoDurationSec) && videoDurationSec > 0) {
    return Math.min(15000, Math.round(videoDurationSec * 1000 + 250));
  }
  return FALLBACK_VIDEO_MAX_DURATIONS[slot] ?? 2500;
}

/** 读取文档自身持有的 `actionSprites` 原始配置（不解析继承）。 */
export function readOwnActionSpritesRaw(doc) {
  return doc?.flags?.[MODULE_ID]?.actionSprites ?? null;
}

/** 判断原始 `actionSprites` 对象是否配置了至少一个非空媒体路径。 */
export function hasAnyConfiguredSlot(raw) {
  if (!raw?.slots || typeof raw.slots !== "object") return false;
  return ACTION_SLOTS.some(key => typeof raw.slots[key]?.src === "string" && raw.slots[key].src.trim().length > 0);
}

function hasExplicitActionSpritesConfig(raw) {
  return Boolean(raw && typeof raw === "object" && (Number(raw.version) >= 1 || (raw.slots && typeof raw.slots === "object")));
}

/**
 * 解析 Token 或 PrototypeToken 生效的战斗动作配置。
 * 继承规则严格对齐 Rutz `sprite-tab.js#followsCharacter`：
 * - 场景 Token 且 `flags["rutz-diorama"].spriteOwn !== true` 时，优先继承原型 Token：
 *   当原型开启了 `spriteShared` 或本身明确保存过 `actionSprites` 配置（即使全部槽位已被清空）时，读取原型 Token；
 * - 否则读取文档自身的 `actionSprites`。
 */
export function resolveActionSpritesForDoc(doc, { gameActors = globalThis.game?.actors } = {}) {
  if (!doc) return createEmptyActionSprites();
  const isPlacedToken = doc.documentName === "Token";
  if (isPlacedToken) {
    const ownFlag = doc.flags?.[RUTZ_MODULE_ID]?.spriteOwn === true;
    if (!ownFlag) {
      const baseActor = (doc.actorId && gameActors?.get?.(doc.actorId)) || doc.actor || null;
      const proto = baseActor?.prototypeToken ?? null;
      if (proto) {
        const protoRaw = readOwnActionSpritesRaw(proto);
        const protoShared = proto.flags?.[RUTZ_MODULE_ID]?.spriteShared === true;
        if (protoShared || hasExplicitActionSpritesConfig(protoRaw)) {
          return normalizeActionSprites(protoRaw);
        }
      }
    }
  }
  return normalizeActionSprites(readOwnActionSpritesRaw(doc));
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
  if (renderer.flatTokens === true) return true;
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

/** 判断 `_standeeLayout` 中的条目是否应跳过动作立牌处理。 */
export function shouldSkipLayoutEntry(L) {
  const t = L?.t;
  if (!t || t.prop) return true;
  const id = String(t.id ?? "");
  if (!id || id.endsWith("#ghost") || id.endsWith("#start")) return true;
  if ((L.fall ?? 0) >= 0.35 || Boolean(t.fallen)) return true;
  return false;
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
 * 将世界方向向量投影到相机右轴 `camRight`，计算自动面向目标后的 `L.flip`。
 * 当待机图声明了朝向（`t.facing` 为 `1` 或 `-1`）且目标在屏幕左右有明显分量时翻转；
 * 若 `t.facing === 0`（无方向性立牌）或目标几乎正对镜头前后，则保持原 `currentFlip`。
 */
export function computeFacingFlip(currentFlip, tFacing, dirX, dirZ, camRight) {
  const facing = Math.sign(Number(tFacing) || 0);
  if (!facing || !Array.isArray(camRight) || camRight.length < 3) return currentFlip;
  const dotRight = dirX * (Number(camRight[0]) || 0) + dirZ * (Number(camRight[2]) || 0);
  if (Math.abs(dotRight) <= 0.05) return currentFlip;
  return (dotRight >= 0 ? 1 : -1) * facing;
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

function applyStandeeTextureParams(gl, isVideo) {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, isVideo ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR);
}

function uploadSourceToEntry(gl, entry, source, generateMip) {
  if (!gl || !source) return false;
  try {
    if (!entry.tex) {
      entry.tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, entry.tex);
      applyStandeeTextureParams(gl, entry.isVideo);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, entry.tex);
    }
    // 严格对齐 Rutz STANDEE_VS / STANDEE_FS，防止倒立或黑边
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    if (generateMip) gl.generateMipmap(gl.TEXTURE_2D);
    return true;
  } catch (error) {
    entry.failed = true;
    console.warn(`${MODULE_ID} | 上传动作立牌纹理失败: ${entry.src}`, error);
    return false;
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
      entry.video.currentTime = 0;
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
  try {
    video.loop = false;
    video.currentTime = 0;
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
  // 取得视频实际时长后从当前开播时刻重算截止时间，既允许长视频播完也同步横幅时长
  if (Number.isFinite(video.duration) && video.duration > 0) {
    const playStartAt = performance.now();
    const nextMax = computeVideoFallbackTimeoutMs(video.duration, state.slot);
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

function ensureMediaEntry(gl, tokenId, slot, src) {
  if (!gl || !tokenId || !slot || !src) return null;
  const pool = getMediaPool(gl);
  const key = makeMediaCacheKey(tokenId, slot, src);
  const existing = pool.get(key);
  if (existing && !existing.disposed) return existing;

  const isVideo = isVideoActionSrc(src);
  const entry = {
    key,
    tokenId,
    slot,
    src,
    isVideo,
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
          v.currentTime = 0;
        } catch {
          // 忽略暂停或复位异常
        }
      }
      wakeView();
    }, { once: true });

    v.addEventListener("ended", () => {
      if (entry.disposed || !entry.activeActionId) return;
      const cur = activeActions.get(tokenId);
      if (cur && cur.actionId === entry.activeActionId) {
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
        if (uploadSourceToEntry(gl, entry, img, true)) {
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
  const src = resolveActionSlot(token?.document ?? token, slot).src;
  if (!tokenId || !src) return false;
  const entry = ensureMediaEntry(gl, tokenId, slot, src);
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

/** 预热当前楼层可见范围内 Token 已配置的动作立牌首帧，避免首次出招等待解码。 */
export function warmSceneActionSprites(view, { enabled = true } = {}) {
  if (!view?.renderer?.gl || !enabled) return 0;
  boundView = view;
  const gl = view.renderer.gl;
  const pool = getMediaPool(gl);
  const isGM = globalThis.game?.user?.isGM === true;
  const placeables = globalThis.canvas?.tokens?.placeables ?? [];
  const activeKeys = new Set();
  let warmed = 0;

  for (const token of placeables) {
    const doc = token?.document;
    const tokenId = String(doc?.id ?? token?.id ?? "");
    if (!tokenId) continue;
    if (!token.renderable || (!token.visible && !isGM)) continue;
    if (isTokenBlockedForAction(token, { isGM })) continue;
    const resolved = resolveActionSpritesForDoc(doc);
    for (const slot of ACTION_SLOTS) {
      const src = resolved.slots[slot].src;
      if (!src) continue;
      const key = makeMediaCacheKey(tokenId, slot, src);
      activeKeys.add(key);
      const entry = ensureMediaEntry(gl, tokenId, slot, src);
      if (entry && !entry.failed) warmed++;
    }
  }

  // 清理当前场景已不再使用的旧缓存条目
  for (const [key, entry] of pool) {
    if (!activeKeys.has(key) && entry.activeActionId === 0) {
      disposeMediaEntry(gl, entry);
      pool.delete(key);
    }
  }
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

/** 停止全部活跃动作并释放当前 GL 池中的视频与纹理。 */
export function stopDioramaActionSprites({ disposePool = false } = {}) {
  for (const state of [...activeActions.values()]) {
    finishActionState(state, "stopped");
  }
  activeActions.clear();
  if (disposePool && boundView?.renderer?.gl) {
    const gl = boundView.renderer.gl;
    const pool = mediaPoolsByGl.get(gl);
    if (pool) {
      for (const entry of pool.values()) disposeMediaEntry(gl, entry);
      pool.clear();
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
    const gl = renderer?.gl ?? null;
    const entry = gl ? ensureMediaEntry(gl, tokenId, slot, slotConfig.src) : null;
    if (entry?.failed) {
      return { started: false, hasMedia: false, duration: 0, reason: "media-failed" };
    }
    if (current) finishActionState(current, "overridden");
    const duration = isVideo
      ? computeVideoFallbackTimeoutMs(entry?.video?.duration, slot)
      : (DEFAULT_IMAGE_DURATIONS[slot] ?? 600);
    const actionId = ++actionSeq;
    const state = {
      actionId,
      tokenId,
      token,
      slot,
      moveName: String(moveName || ""),
      scale: slotConfig.scale,
      isVideo,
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
    return { started: true, hasMedia: false, lungeOnly: true, duration };
  }

  return { started: false, hasMedia: false, duration: 0, reason: "no-media" };
}

/**
 * 在 Rutz `_standeeLayout` 返回后叠加动作立牌渲染变换（应在受击击退反应前执行）。
 * - 自动面向目标；
 * - 仅当媒体纹理首帧就绪后替换 `L.rec` 与 `L.uv`，并锁定待机基准身高；
 * - 对静态攻击图/运功图或默认前冲施加轻量动作位移与倾斜，不修改 `L.ring`。
 */
export function applyActionSpritesToStandeeLayout(renderer, layout, cam, now = performance.now()) {
  if (!Array.isArray(layout) || layout.length === 0 || activeActions.size === 0) return layout;

  // 清理过期或已销毁的状态
  for (const [id, state] of activeActions) {
    if (isActionExpired(state, now) || state.token?.destroyed) {
      finishActionState(state, "expired");
      activeActions.delete(id);
    }
  }
  if (activeActions.size === 0 || isRendererFlatOrUnavailable(renderer)) return layout;

  const camRight = cam?.right ?? [1, 0, 0];
  const gl = renderer?.gl ?? null;

  for (const L of layout) {
    if (shouldSkipLayoutEntry(L)) continue;
    const t = L.t;
    const id = String(t.id);
    const state = activeActions.get(id);
    if (!state) continue;
    if (isActionExpired(state, now) || state.token?.destroyed) {
      finishActionState(state, "expired");
      continue;
    }

    const progress = clamp((now - state.startedAt) / Math.max(1, state.duration), 0, 1);

    // 1. 出招方向自动朝向目标（仅当待机图声明了朝向且方向不在前后正中线）
    if (state.hasDir) {
      L.flip = computeFacingFlip(L.flip, t.facing, state.dirX, state.dirZ, camRight);
    }

    // 2. 替换动作图/视频（首帧未就绪时保留待机立牌，防止闪烁空白）
    if (state.hasMedia && state.entry?.ready && state.entry.tex) {
      if (state.entry.isVideo) {
        refreshVideoTextureIfNeeded(gl, state.entry);
      }
      L.rec = {
        tex: state.entry.tex,
        w: state.entry.w,
        h: state.entry.h,
        ready: true
      };
      L.uv = [0, 0, 1, 1];
      const sized = computeActionStandeeSize(L.h, state.entry.w, state.entry.h, state.scale);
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
  }
  return layout;
}

/** 测试或外部状态查询辅助：读取某 Token 当前活跃动作快照。 */
export function getActiveDioramaActionState(tokenId) {
  return activeActions.get(String(tokenId ?? "")) ?? null;
}
