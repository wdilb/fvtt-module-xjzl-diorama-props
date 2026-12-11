import { MODULE_ID } from "../props/props-data.mjs";
import {
  ACTION_DURATION_MAX,
  ACTION_DURATION_MIN,
  ACTION_RATE_MAX,
  ACTION_RATE_MIN,
  ACTION_SCALE_MAX,
  ACTION_SCALE_MIN,
  ACTION_SHEET_FPS_MAX,
  ACTION_SHEET_FPS_MIN,
  ACTION_SHEET_GRID_MAX,
  ACTION_SHEET_GRID_MIN,
  ACTION_SLOTS,
  ACTION_TIME_MAX,
  DEFAULT_IMAGE_DURATIONS,
  DEFAULT_SHEET_FPS,
  DEFAULT_ULTIMATE_TARGET_FX_SIZE,
  ULTIMATE_TARGET_FX_SIZE_MAX,
  ULTIMATE_TARGET_FX_SIZE_MIN,
  clampActionDuration,
  clampActionRate,
  clampActionScale,
  clampActionTime,
  clampSheetFps,
  clampSheetGrid,
  clampUltimateTargetFxSize,
  computeClipEndLeadSec,
  computeVideoClipTiming,
  createDefaultIdlePlayback,
  createDefaultUltimateTargetFx,
  createEmptyActionSprites,
  hasCustomIdlePlayback,
  isSpriteSheetSlot,
  isVideoActionSrc,
  normalizeActionSlot,
  normalizeActionSprites,
  normalizeIdlePlayback,
  normalizeUltimateTargetFx,
  readOwnActionSpritesRaw,
  resolveRutzStandingMedia,
  resolveSpriteSheetMetrics,
  resolveStaticImageDurationMs
} from "./diorama-action-sprites.mjs";

const RUTZ_MODULE_ID = "rutz-diorama";
const INSTALLED_ATTR = "data-xjzl-action-sprites";

let installed = false;
let ActionSpriteAppClass = null;
let ActionSpriteAppBase = null;
const openConfigApps = new Map();

export const ACTION_SLOT_META = Object.freeze([
  {
    key: "attack",
    labelKey: "XJZL.DioramaProps.ActionSprites.Slots.Attack",
    shortKey: "XJZL.DioramaProps.ActionSprites.ShortSlots.Attack",
    fallbackLabel: "攻击动作",
    fallbackShort: "攻击",
    icon: "fa-solid fa-bolt"
  },
  {
    key: "cast",
    labelKey: "XJZL.DioramaProps.ActionSprites.Slots.Cast",
    shortKey: "XJZL.DioramaProps.ActionSprites.ShortSlots.Cast",
    fallbackLabel: "运功动作",
    fallbackShort: "运功",
    icon: "fa-solid fa-hand-sparkles"
  },
  {
    key: "hit",
    labelKey: "XJZL.DioramaProps.ActionSprites.Slots.Hit",
    shortKey: "XJZL.DioramaProps.ActionSprites.ShortSlots.Hit",
    fallbackLabel: "受击动作",
    fallbackShort: "受击",
    icon: "fa-solid fa-burst"
  },
  {
    key: "ultimate",
    labelKey: "XJZL.DioramaProps.ActionSprites.Slots.Ultimate",
    shortKey: "XJZL.DioramaProps.ActionSprites.ShortSlots.Ultimate",
    fallbackLabel: "绝招演出",
    fallbackShort: "绝招",
    icon: "fa-solid fa-wand-magic-sparkles"
  }
]);

function loc(key, fallback, data = null) {
  if (data && typeof globalThis.game?.i18n?.format === "function") {
    const formatted = globalThis.game.i18n.format(key, data);
    if (formatted && formatted !== key) return formatted;
  }
  const value = globalThis.game?.i18n?.localize?.(key);
  if (value && value !== key) return value;
  if (!data) return fallback;
  return String(fallback).replace(/\{(\w+)\}/g, (_m, name) => String(data[name] ?? ""));
}

function esc(value) {
  return globalThis.foundry?.utils?.escapeHTML
    ? globalThis.foundry.utils.escapeHTML(String(value ?? ""))
    : String(value ?? "").replace(/[&<>"']/g, ch => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "\"": "&quot;",
      "'": "&#39;"
    }[ch]));
}

/** 从素材路径提取可读文件名（自动解码 URL 编码的中文路径）。 */
export function formatMediaBasename(src) {
  const clean = String(src ?? "").trim().split(/[?#]/)[0];
  if (!clean) return "";
  const raw = clean.split("/").pop() || clean;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function openMediaPicker(currentPath, onPicked) {
  const FP = globalThis.foundry?.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
  if (!FP) return;
  new FP({
    type: "imagevideo",
    current: String(currentPath ?? ""),
    callback: path => onPicked?.(path)
  }).render(true);
}

/** 解析当前配置窗对应的 Token/PrototypeToken 与所属 Actor 上下文。 */
export function resolveActionSpriteTargetContext(app, doc = app?.document ?? app?.token ?? null) {
  if (!doc) return null;
  const placed = doc.documentName === "Token";
  const baseActor = placed
    ? ((doc.actorId && globalThis.game?.actors?.get?.(doc.actorId)) || doc.actor || null)
    : (doc.parent ?? doc.actor ?? app?.actor ?? null);
  const canActor = placed && baseActor
    ? Boolean(globalThis.game?.user?.isGM || baseActor.isOwner)
    : false;
  const targetKey = String(doc.uuid || (placed ? `token:${doc.id || doc.name || "cur"}` : `proto:${baseActor?.id || doc.name || "cur"}`));
  const targetName = String(doc.name || baseActor?.name || "");
  return { doc, placed, baseActor, canActor, targetKey, targetName };
}

function readStoredRawForMode(context, mode) {
  if (!context) return null;
  if ((mode === "actor" || !context.placed) && context.baseActor?.prototypeToken) {
    return readOwnActionSpritesRaw(context.baseActor.prototypeToken);
  }
  return readOwnActionSpritesRaw(context.doc);
}

function isActionSpritesStoredEqual(rawStored, payload) {
  if (!rawStored || typeof rawStored !== "object") return false;
  if (Number(rawStored.version) !== Number(payload.version)) return false;
  const normalized = normalizeActionSprites(rawStored);
  const ia = normalized.idle;
  const ib = payload.idle;
  const idleEqual = ia.start === ib.start
    && ia.end === ib.end
    && ia.rate === ib.rate
    && ia.cols === ib.cols
    && ia.rows === ib.rows
    && ia.frames === ib.frames
    && ia.fps === ib.fps;
  if (!idleEqual) return false;
  const storedHasSlots = Boolean(rawStored.slots && typeof rawStored.slots === "object");
  const payloadHasSlots = Boolean(payload.slots && typeof payload.slots === "object");
  if (storedHasSlots !== payloadHasSlots) return false;
  if (!payloadHasSlots) return true;
  if (normalized.attackOnDamage !== Boolean(payload.attackOnDamage)) return false;
  const tfA = normalized.ultimateTargetFx;
  const tfB = normalizeUltimateTargetFx(payload.ultimateTargetFx);
  const targetFxEqual = tfA.enabled === tfB.enabled
    && tfA.src === tfB.src
    && tfA.mode === tfB.mode
    && tfA.size === tfB.size
    && tfA.start === tfB.start
    && tfA.end === tfB.end
    && tfA.rate === tfB.rate
    && tfA.duration === tfB.duration
    && tfA.cols === tfB.cols
    && tfA.rows === tfB.rows
    && tfA.frames === tfB.frames
    && tfA.fps === tfB.fps
    && tfA.blend === tfB.blend
    && tfA.additive === tfB.additive;
  if (!targetFxEqual) return false;
  return ACTION_SLOTS.every(key => {
    const a = normalized.slots[key];
    const b = payload.slots[key];
    return a.src === b.src
      && a.scale === b.scale
      && a.start === b.start
      && a.end === b.end
      && a.rate === b.rate
      && a.duration === b.duration
      && a.cols === b.cols
      && a.rows === b.rows
      && a.frames === b.frames
      && a.fps === b.fps;
  });
}

function formatTrimAndRateSummary(cfg) {
  const parts = [];
  if (cfg.start > 0 || cfg.end > 0) {
    parts.push(cfg.end > cfg.start ? `${cfg.start}–${cfg.end}s` : `${cfg.start}s+`);
  }
  if (cfg.rate !== 1) parts.push(`${cfg.rate}x`);
  return parts.join(" · ");
}

function formatSheetSummary(cfg) {
  const metrics = resolveSpriteSheetMetrics(cfg);
  const frameTag = cfg.frames > 0 && cfg.frames < metrics.totalCells ? `(${metrics.frameCount}f)` : "";
  return `${metrics.cols}×${metrics.rows}${frameTag} · ${metrics.fps}fps`;
}

/** 格式化绝招目标位 3D 特效摘要（未设置路径时返回空串）。 */
export function formatUltimateTargetFxSummary(targetFx) {
  const cfg = normalizeUltimateTargetFx(targetFx);
  if (!cfg.src) return "";
  const modeText = cfg.mode === "ground"
    ? loc("XJZL.DioramaProps.ActionSprites.UltimateTargetModeGround", "贴地阵法")
    : loc("XJZL.DioramaProps.ActionSprites.UltimateTargetModeUpright", "竖立爆发");
  const parts = [`${modeText} · ${cfg.size}格`];
  let mediaSummary = "";
  if (isVideoActionSrc(cfg.src)) mediaSummary = formatTrimAndRateSummary(cfg);
  else if (isSpriteSheetSlot(cfg)) mediaSummary = formatSheetSummary(cfg);
  else if (cfg.duration > 0) mediaSummary = `${cfg.duration}ms`;
  if (mediaSummary) parts.push(mediaSummary);
  return parts.join(" · ");
}

/** 格式化槽位播放参数摘要（全部为默认值时返回空串）。 */
export function formatActionSlotSummary(slotConfig) {
  const slot = normalizeActionSlot(slotConfig);
  if (!slot.src) return "";
  if (isVideoActionSrc(slot.src)) return formatTrimAndRateSummary(slot);
  if (isSpriteSheetSlot(slot)) return formatSheetSummary(slot);
  if (slot.duration > 0) return `${slot.duration}ms`;
  return "";
}

/** 格式化原始待机立牌的播放参数摘要（无自定义参数时返回空串）。 */
export function formatIdlePlaybackSummary(idleConfig, src = "") {
  const idle = normalizeIdlePlayback(idleConfig);
  if (!hasCustomIdlePlayback(idle, src)) return "";
  const cleanSrc = typeof src === "string" ? src.trim() : "";
  if (cleanSrc) {
    return isVideoActionSrc(cleanSrc) ? formatTrimAndRateSummary(idle) : formatSheetSummary(idle);
  }
  const parts = [];
  const trim = formatTrimAndRateSummary(idle);
  if (trim) parts.push(trim);
  if (idle.cols * idle.rows > 1) parts.push(formatSheetSummary(idle));
  return parts.join(" · ");
}

/** 读取指定模式（`actor` | `token` | `proto`）在文档上已保存的动作配置。 */
export function readActionSpritesForMode(context, mode) {
  if (!context) return createEmptyActionSprites();
  return normalizeActionSprites(readStoredRawForMode(context, mode));
}

/** 持久化保存指定模式的动作配置到 Actor 原型或单 Token 文档。 */
export async function saveActionSpritesForMode(context, mode, sprites, { includeSlots } = {}) {
  if (!context) return false;
  const existingRaw = readStoredRawForMode(context, mode);
  const normalized = normalizeActionSprites(sprites);
  const hasExistingSlots = Boolean(
    existingRaw && typeof existingRaw === "object" && existingRaw.slots && typeof existingRaw.slots === "object"
  );
  const hasConfiguredSlots = ACTION_SLOTS.some(key => Boolean(normalized.slots[key]?.src))
    || normalized.attackOnDamage
    || normalized.ultimateTargetFx.enabled
    || Boolean(normalized.ultimateTargetFx.src);
  // 仅配置待机且此前从未保存过动作槽时省略空 slots，避免覆盖场景 Token 既有动作槽
  const shouldWriteSlots = hasExistingSlots
    || hasConfiguredSlots
    || includeSlots === true
    || (includeSlots === undefined && !hasCustomIdlePlayback(normalized.idle));
  const payload = shouldWriteSlots
    ? normalized
    : { version: normalized.version, idle: normalized.idle };
  let updated = undefined;
  let invoked = false;

  if (mode === "actor" && context.placed && context.baseActor?.update) {
    invoked = true;
    updated = await context.baseActor.update({ [`prototypeToken.flags.${MODULE_ID}.actionSprites`]: payload });
  } else if (!context.placed && context.baseActor?.update) {
    invoked = true;
    updated = await context.baseActor.update({ [`prototypeToken.flags.${MODULE_ID}.actionSprites`]: payload });
  } else if (typeof context.doc?.update === "function") {
    invoked = true;
    updated = await context.doc.update({ [`flags.${MODULE_ID}.actionSprites`]: payload });
  }

  if (!invoked) return false;
  if (updated) return true;
  // Foundry 在无 diff 或被 preUpdate 钩子取消时均可能返回 undefined，需核对实际存储值
  return isActionSpritesStoredEqual(readStoredRawForMode(context, mode), payload);
}

function isActorOwnershipSelected(panel) {
  const ownBox = panel?.querySelector?.(`input[name="flags.${RUTZ_MODULE_ID}.spriteOwn"]`);
  if (ownBox) return !ownBox.checked;
  const actorBtn = panel?.querySelector?.('[data-target="actor"]');
  if (actorBtn) return actorBtn.classList.contains("on");
  return false;
}

function resolveIdleSrcForMode(context, mode, rutzPanel = null) {
  if (rutzPanel) {
    const panelMode = !context?.placed
      ? "proto"
      : (context?.baseActor && isActorOwnershipSelected(rutzPanel) ? "actor" : "token");
    if (panelMode === mode) {
      const panelImg = rutzPanel.querySelector?.('[data-sprite="img"]')?.value?.trim?.();
      if (panelImg) return panelImg;
    }
  }
  if (mode === "actor" && context?.baseActor?.prototypeToken) {
    const protoSrc = resolveRutzStandingMedia(context.baseActor.prototypeToken).standingSrc;
    if (protoSrc) return protoSrc;
  }
  const docSrc = resolveRutzStandingMedia(context?.doc).standingSrc;
  if (docSrc) return docSrc;
  const actorImg = context?.baseActor?.img;
  if (actorImg && !String(actorImg).includes("mystery-man")) return String(actorImg).trim();
  const texImg = context?.doc?.texture?.src;
  return texImg ? String(texImg).trim() : "";
}

function resolveIdlePreviewSrc(context, rutzPanel = null) {
  return resolveIdleSrcForMode(context, context?.placed ? "token" : "proto", rutzPanel);
}

function countConfiguredSlots(sprites) {
  let count = 0;
  for (const key of ACTION_SLOTS) {
    if (sprites?.slots?.[key]?.src) count++;
  }
  return count;
}

function scopeBadgeText(context, mode) {
  if (!context?.placed) return loc("XJZL.DioramaProps.ActionSprites.ScopeProto", "原型指示物");
  return mode === "actor"
    ? loc("XJZL.DioramaProps.ActionSprites.ScopeActor", "角色共享")
    : loc("XJZL.DioramaProps.ActionSprites.ScopeToken", "仅此指示物");
}

function buildEntrySectionHtml(context, mode, sprites, idleSrc = "") {
  const title = loc("XJZL.DioramaProps.ActionSprites.Title", "侠界战斗动作（2.5D）");
  const openLabel = loc("XJZL.DioramaProps.ActionSprites.OpenConfig", "配置与预览");
  const emptySlotText = loc("XJZL.DioramaProps.ActionSprites.EmptySlot", "未设置");
  const count = countConfiguredSlots(sprites);
  const countText = count > 0
    ? loc("XJZL.DioramaProps.ActionSprites.ConfiguredCount", "已配置 {count}/4", { count })
    : loc("XJZL.DioramaProps.ActionSprites.EmptyCount", "未配置");
  const scopeText = scopeBadgeText(context, mode);
  const idleSummary = formatIdlePlaybackSummary(sprites?.idle, idleSrc);
  const idleBadgeHtml = idleSummary
    ? `<button type="button" class="xjzl-as-badge xjzl-as-badge--idle" data-action-open-slot="idle" title="${esc(loc("XJZL.DioramaProps.ActionSprites.IdleSlotTitle", "待机立牌（原始）"))}">${esc(loc("XJZL.DioramaProps.ActionSprites.IdleShort", "待机"))} · ${esc(idleSummary)}</button>`
    : "";

  const pillsHtml = ACTION_SLOT_META.map(({ key, shortKey, fallbackShort, icon }) => {
    const slot = sprites?.slots?.[key] ?? normalizeActionSlot({});
    const configured = Boolean(slot.src);
    const isVideo = configured && isVideoActionSrc(slot.src);
    const isSheet = configured && !isVideo && isSpriteSheetSlot(slot);
    const pct = Math.round(clampActionScale(slot.scale) * 100);
    const basename = configured ? formatMediaBasename(slot.src) : emptySlotText;
    const scaleBadge = configured && pct !== 100 ? `<span class="xjzl-as-pill__scale">${pct}%</span>` : "";
    const kindIconName = isVideo ? "fa-film" : (isSheet ? "fa-grip" : "fa-image");
    const kindIcon = configured
      ? `<i class="fa-solid ${kindIconName} xjzl-as-pill__kind"></i>`
      : "";

    return `
      <button type="button"
        class="xjzl-as-pill ${configured ? "is-configured" : "is-empty"}"
        data-action-open-slot="${key}"
        title="${esc(configured ? slot.src : emptySlotText)}">
        <span class="xjzl-as-pill__top">
          <i class="${icon} xjzl-as-pill__icon"></i>
          <span class="xjzl-as-pill__name">${esc(loc(shortKey, fallbackShort))}</span>
          ${kindIcon}
          ${scaleBadge}
        </span>
        <span class="xjzl-as-pill__file">${esc(basename)}</span>
      </button>
    `;
  }).join("");

  return `
    <div class="xjzl-as-entry">
      <div class="xjzl-as-entry__head">
        <div class="xjzl-as-entry__title-wrap">
          <h4><i class="fa-solid fa-swords"></i> ${esc(title)}</h4>
          <span class="xjzl-as-badge xjzl-as-badge--scope" data-action-scope-badge="1">${esc(scopeText)}</span>
          <span class="xjzl-as-badge xjzl-as-badge--count ${count > 0 ? "is-configured" : ""}" data-action-count-badge="1">${esc(countText)}</span>
          ${idleBadgeHtml}
        </div>
        <button type="button" class="xjzl-as-open-btn" data-action-open="1">
          <i class="fa-solid fa-sliders"></i> ${esc(openLabel)}
        </button>
      </div>
      <div class="xjzl-as-entry__slots">
        ${pillsHtml}
      </div>
    </div>
  `;
}

function getActionSpriteAppClass() {
  const ApplicationV2 = globalThis.foundry?.applications?.api?.ApplicationV2;
  if (!ApplicationV2) return null;
  if (ActionSpriteAppClass && ActionSpriteAppBase === ApplicationV2) return ActionSpriteAppClass;
  ActionSpriteAppBase = ApplicationV2;

  ActionSpriteAppClass = class ActionSpriteConfigApplication extends ApplicationV2 {
    static DEFAULT_OPTIONS = {
      classes: ["xjzl-action-sprites-window"],
      window: {
        title: "侠界战斗动作（2.5D）",
        icon: "fa-solid fa-swords",
        resizable: true
      },
      position: {
        width: 900,
        height: 640
      }
    };

    constructor({ context, initialMode, initialSlot = null, idlePreviewSrc = "", rutzPanel = null, onSaved = null } = {}) {
      const targetSuffix = context?.targetName ? ` · ${context.targetName}` : "";
      super({
        id: `xjzl-action-sprites-${String(context?.targetKey || "default").replace(/[^a-zA-Z0-9_-]/g, "_")}`,
        window: {
          title: `${loc("XJZL.DioramaProps.ActionSprites.Title", "侠界战斗动作（2.5D）")}${targetSuffix}`,
          icon: "fa-solid fa-swords",
          resizable: true
        }
      });
      this.context = context;
      this.onSaved = onSaved;
      this.rutzPanel = rutzPanel;
      this.idlePreviewSrc = idlePreviewSrc;
      this.mode = initialMode ?? (context?.placed ? "token" : "proto");
      this.drafts = context?.placed
        ? {
          actor: readActionSpritesForMode(context, "actor"),
          token: readActionSpritesForMode(context, "token")
        }
        : {
          proto: readActionSpritesForMode(context, "proto")
        };
      this.dirtyByMode = { actor: false, token: false, proto: false };
      this.slotsDirtyByMode = { actor: false, token: false, proto: false };
      this.activeSlot = this._pickInitialSlot(initialSlot);
      this.loopPreview = true;
      this.previewPaused = false;
      this.showGhost = Boolean(idlePreviewSrc && !isVideoActionSrc(idlePreviewSrc));
      this.saving = false;
      this._previewRaf = 0;
      this._previewToken = 0;
      this._previewPlayCtrl = null;
      this._lastRenderedParamsMode = null;
    }

    _pickInitialSlot(preferred) {
      if (preferred === "idle" || (preferred && ACTION_SLOTS.includes(preferred))) return preferred;
      const cur = this.currentDraft();
      const firstConfigured = ACTION_SLOTS.find(k => Boolean(cur.slots[k]?.src));
      if (firstConfigured) return firstConfigured;
      const idleSrc = this._resolveCurrentIdleSrc();
      if (idleSrc && (isVideoActionSrc(idleSrc) || hasCustomIdlePlayback(cur.idle, idleSrc))) {
        return "idle";
      }
      return "attack";
    }

    _isIdleSlot() {
      return this.activeSlot === "idle";
    }

    _isUltimateTargetSlot() {
      return this.activeSlot === "ultimateTarget";
    }

    _resolveCurrentIdleSrc() {
      return resolveIdleSrcForMode(this.context, this.mode, this.rutzPanel) || this.idlePreviewSrc || "";
    }

    _getActiveNormalizedConfig() {
      const draft = this.currentDraft();
      if (this._isIdleSlot()) {
        const idle = normalizeIdlePlayback(draft.idle);
        return { ...idle, scale: 1, duration: 0, src: this._resolveCurrentIdleSrc() };
      }
      if (this._isUltimateTargetSlot()) {
        return { ...normalizeUltimateTargetFx(draft.ultimateTargetFx), scale: 1 };
      }
      return normalizeActionSlot(draft.slots[this.activeSlot]);
    }

    _getActiveTargetConfig() {
      const draft = this.currentDraft();
      if (this._isIdleSlot()) return draft.idle;
      if (this._isUltimateTargetSlot()) return draft.ultimateTargetFx;
      return draft.slots[this.activeSlot];
    }

    _markDirty(mode = this.mode, { slots = false } = {}) {
      this.dirtyByMode[mode] = true;
      if (slots) this.slotsDirtyByMode[mode] = true;
    }

    currentDraft() {
      return this.drafts[this.mode] ?? createEmptyActionSprites();
    }

    isAnyDirty() {
      return Object.values(this.dirtyByMode).some(Boolean);
    }

    updateSession({ context, mode, initialSlot, idlePreviewSrc, rutzPanel, onSaved } = {}) {
      if (context) this.context = context;
      if (rutzPanel !== undefined) this.rutzPanel = rutzPanel;
      if (typeof onSaved === "function") this.onSaved = onSaved;
      if (typeof idlePreviewSrc === "string") {
        this.idlePreviewSrc = idlePreviewSrc;
        if (!idlePreviewSrc || isVideoActionSrc(idlePreviewSrc)) this.showGhost = false;
      }
      if (mode && this.drafts[mode] && !this.isAnyDirty()) {
        this.mode = mode;
      }
      if (initialSlot === "idle" || (initialSlot && ACTION_SLOTS.includes(initialSlot))) {
        this.activeSlot = initialSlot;
      }
      this.render();
    }

    _buildScopeControlHtml() {
      if (this.context?.placed && this.context?.baseActor) {
        const actorLabel = loc("XJZL.DioramaProps.ActionSprites.ScopeActor", "角色共享");
        const tokenLabel = loc("XJZL.DioramaProps.ActionSprites.ScopeToken", "仅此指示物");
        const dis = this.context.canActor ? "" : 'disabled data-perm-disabled="1"';
        return `
          <div class="xjzl-as-scope-switch" role="group">
            <button type="button" class="xjzl-as-scope-btn ${this.mode === "actor" ? "is-on" : ""}" data-win-mode="actor" ${dis}>
              <i class="fa-solid fa-user"></i> ${esc(actorLabel)}
            </button>
            <button type="button" class="xjzl-as-scope-btn ${this.mode === "token" ? "is-on" : ""}" data-win-mode="token">
              <i class="fa-solid fa-chess-pawn"></i> ${esc(tokenLabel)}
            </button>
          </div>
        `;
      }
      return `<span class="xjzl-as-badge xjzl-as-badge--scope">${esc(scopeBadgeText(this.context, this.mode))}</span>`;
    }

    _buildCardsHtml() {
      const draft = this.currentDraft();
      const browseLabel = loc("XJZL.DioramaProps.ActionSprites.Browse", "选择文件");
      const clearLabel = loc("XJZL.DioramaProps.ActionSprites.Clear", "清空");
      const resetLabel = loc("XJZL.DioramaProps.ActionSprites.Reset", "重置");
      const scaleLabel = loc("XJZL.DioramaProps.ActionSprites.Scale", "画面缩放");
      const resetScaleLabel = loc("XJZL.DioramaProps.ActionSprites.ResetScale", "重置为 100%");
      const placeholder = loc("XJZL.DioramaProps.ActionSprites.Placeholder", "可选：WebM 视频、雪碧图或静态立绘路径");
      const emptyTag = loc("XJZL.DioramaProps.ActionSprites.EmptySlot", "未设置");
      const videoTag = loc("XJZL.DioramaProps.ActionSprites.VideoTag", "视频");
      const sheetTag = loc("XJZL.DioramaProps.ActionSprites.SheetTag", "雪碧图");
      const imageTag = loc("XJZL.DioramaProps.ActionSprites.ImageTag", "图片");

      const idleSrc = this._resolveCurrentIdleSrc();
      const idleCfg = normalizeIdlePlayback(draft.idle);
      const idleIsVideo = Boolean(idleSrc) && isVideoActionSrc(idleSrc);
      const idleIsSheet = Boolean(idleSrc) && !idleIsVideo && idleCfg.cols * idleCfg.rows > 1;
      const idleTagClass = !idleSrc ? "is-empty" : (idleIsVideo ? "is-video" : (idleIsSheet ? "is-sheet" : "is-image"));
      const idleTagText = !idleSrc ? emptyTag : (idleIsVideo ? videoTag : (idleIsSheet ? sheetTag : imageTag));
      const idleSummary = formatIdlePlaybackSummary(idleCfg, idleSrc);
      const idleHasCustom = hasCustomIdlePlayback(idleCfg, idleSrc);
      const idleTitle = loc("XJZL.DioramaProps.ActionSprites.IdleSlotTitle", "待机立牌（原始）");
      const idlePathHint = loc("XJZL.DioramaProps.ActionSprites.IdlePathHint", "路径在「战棋」页设置");
      const idleFileText = idleSrc ? formatMediaBasename(idleSrc) : emptyTag;

      const idleCardHtml = `
        <div class="xjzl-as-card xjzl-as-card--idle ${this.activeSlot === "idle" ? "is-active" : ""} ${idleHasCustom ? "is-configured" : ""}" data-slot-card="idle">
          <div class="xjzl-as-card__head">
            <div class="xjzl-as-card__title">
              <i class="fa-solid fa-person"></i>
              <span>${esc(idleTitle)}</span>
              <span class="xjzl-as-tag ${idleTagClass}" data-slot-tag="idle">${esc(idleTagText)}</span>
              <span class="xjzl-as-card__summary" data-slot-summary="idle" ${idleSummary ? "" : "hidden"}>${esc(idleSummary)}</span>
            </div>
            <button type="button" class="xjzl-as-clear-btn" data-slot-clear="idle" title="${esc(resetLabel)}">
              <i class="fa-solid fa-rotate-left"></i> ${esc(resetLabel)}
            </button>
          </div>
          <div class="xjzl-as-card__idle-ref">
            <i class="fa-solid fa-link"></i>
            <span class="xjzl-as-card__idle-file" data-idle-src-name="1" title="${esc(idleSrc)}">${esc(idleFileText)}</span>
            <span class="xjzl-as-card__idle-hint">${esc(idlePathHint)}</span>
          </div>
        </div>
      `;

      const attackOnDamageLabel = loc("XJZL.DioramaProps.ActionSprites.AttackOnDamage", "应用伤害时联动播放");
      const attackOnDamageHint = loc("XJZL.DioramaProps.ActionSprites.AttackOnDamageHint", "出招时不播放，待应用伤害扣血时同步出手");
      const ultTargetEnableLabel = loc("XJZL.DioramaProps.ActionSprites.UltimateTargetEnable", "播完后在目标处播放 3D 特效（含切镜）");
      const ultTargetTitle = loc("XJZL.DioramaProps.ActionSprites.UltimateTargetTitle", "目标位 3D 特效");
      const ultTargetPlaceholder = loc("XJZL.DioramaProps.ActionSprites.UltimateTargetPlaceholder", "选择目标位爆发视频 / 雪碧图 / 贴地阵法");
      const ultTargetModeLabel = loc("XJZL.DioramaProps.ActionSprites.UltimateTargetMode", "展示方式");
      const ultTargetUprightLabel = loc("XJZL.DioramaProps.ActionSprites.UltimateTargetModeUpright", "竖立爆发");
      const ultTargetGroundLabel = loc("XJZL.DioramaProps.ActionSprites.UltimateTargetModeGround", "贴地阵法");
      const ultTargetSizeLabel = loc("XJZL.DioramaProps.ActionSprites.UltimateTargetSize", "范围(格)");
      const ultTargetAdditiveLabel = loc("XJZL.DioramaProps.ActionSprites.UltimateTargetAdditive", "加色发光");
      const ultTargetAdditiveHint = loc(
        "XJZL.DioramaProps.ActionSprites.UltimateTargetAdditiveHint",
        "默认关闭以保留正常不透明度；仅纯黑底光效素材需要勾选"
      );

      const targetFx = normalizeUltimateTargetFx(draft.ultimateTargetFx);
      const tfConfigured = Boolean(targetFx.src);
      const tfVideo = tfConfigured && isVideoActionSrc(targetFx.src);
      const tfSheet = tfConfigured && !tfVideo && isSpriteSheetSlot(targetFx);
      const tfTagClass = !tfConfigured ? "is-empty" : (tfVideo ? "is-video" : (tfSheet ? "is-sheet" : "is-image"));
      const tfTagText = !tfConfigured ? emptyTag : (tfVideo ? videoTag : (tfSheet ? sheetTag : imageTag));
      const tfSummary = formatUltimateTargetFxSummary(targetFx);

      const ultimateTargetCardHtml = `
        <div class="xjzl-as-card xjzl-as-card--sub ${this.activeSlot === "ultimateTarget" ? "is-active" : ""} ${tfConfigured ? "is-configured" : ""}"
          data-slot-card="ultimateTarget"
          ${targetFx.enabled ? "" : "hidden"}>
          <div class="xjzl-as-card__head">
            <div class="xjzl-as-card__title">
              <i class="fa-solid fa-crosshairs"></i>
              <span>${esc(ultTargetTitle)}</span>
              <span class="xjzl-as-tag ${tfTagClass}" data-slot-tag="ultimateTarget">${esc(tfTagText)}</span>
              <span class="xjzl-as-card__summary" data-slot-summary="ultimateTarget" ${tfSummary ? "" : "hidden"}>${esc(tfSummary)}</span>
            </div>
            <button type="button" class="xjzl-as-clear-btn" data-slot-clear="ultimateTarget" title="${esc(clearLabel)}">
              <i class="fa-solid fa-xmark"></i> ${esc(clearLabel)}
            </button>
          </div>
          <div class="xjzl-as-card__path">
            <input type="text"
              value="${esc(targetFx.src)}"
              placeholder="${esc(ultTargetPlaceholder)}"
              data-target-fx-src="1">
            <button type="button"
              class="xjzl-as-icon-btn"
              data-target-fx-pick="1"
              data-tooltip="${esc(browseLabel)}"
              aria-label="${esc(browseLabel)}">
              <i class="fa-solid fa-file-import"></i>
            </button>
          </div>
          <div class="xjzl-as-card__fx-row">
            <label class="xjzl-as-card__fx-mode">
              <span>${esc(ultTargetModeLabel)}</span>
              <select data-target-fx-mode="1">
                <option value="upright" ${targetFx.mode === "upright" ? "selected" : ""}>${esc(ultTargetUprightLabel)}</option>
                <option value="ground" ${targetFx.mode === "ground" ? "selected" : ""}>${esc(ultTargetGroundLabel)}</option>
              </select>
            </label>
            <span class="xjzl-as-card__scale-label">${esc(ultTargetSizeLabel)}</span>
            <input type="range"
              min="${ULTIMATE_TARGET_FX_SIZE_MIN}"
              max="${ULTIMATE_TARGET_FX_SIZE_MAX}"
              step="0.25"
              value="${targetFx.size}"
              data-target-fx-size="1">
            <output class="xjzl-as-card__scale-out" data-target-fx-size-out="1">${targetFx.size}格</output>
            <label class="xjzl-as-card__fx-check" title="${esc(ultTargetAdditiveHint)}">
              <input type="checkbox" data-target-fx-additive="1" ${targetFx.additive ? "checked" : ""}>
              <span>${esc(ultTargetAdditiveLabel)}</span>
            </label>
          </div>
        </div>
      `;

      const actionCardsHtml = ACTION_SLOT_META.map(({ key, labelKey, fallbackLabel, icon }) => {
        const slot = normalizeActionSlot(draft.slots[key]);
        const scale = clampActionScale(slot.scale);
        const pct = Math.round(scale * 100);
        const activeClass = this.activeSlot === key ? "is-active" : "";
        const configured = Boolean(slot.src);
        const isVideo = configured && isVideoActionSrc(slot.src);
        const isSheet = configured && !isVideo && isSpriteSheetSlot(slot);
        const tagClass = !configured ? "is-empty" : (isVideo ? "is-video" : (isSheet ? "is-sheet" : "is-image"));
        const tagText = !configured ? emptyTag : (isVideo ? videoTag : (isSheet ? sheetTag : imageTag));
        const summary = formatActionSlotSummary(slot);
        const extraOptionHtml = key === "attack"
          ? `<label class="xjzl-as-card__opt">
              <input type="checkbox" data-opt-toggle="attackOnDamage" ${draft.attackOnDamage ? "checked" : ""}>
              <span>${esc(attackOnDamageLabel)}</span>
              <span class="xjzl-as-card__opt-hint">${esc(attackOnDamageHint)}</span>
            </label>`
          : (key === "ultimate"
            ? `<label class="xjzl-as-card__opt">
                <input type="checkbox" data-opt-toggle="ultimateTargetEnabled" ${targetFx.enabled ? "checked" : ""}>
                <span>${esc(ultTargetEnableLabel)}</span>
              </label>`
            : "");

        const cardHtml = `
          <div class="xjzl-as-card ${activeClass} ${configured ? "is-configured" : ""}" data-slot-card="${key}">
            <div class="xjzl-as-card__head">
              <div class="xjzl-as-card__title">
                <i class="${icon}"></i>
                <span>${esc(loc(labelKey, fallbackLabel))}</span>
                <span class="xjzl-as-tag ${tagClass}" data-slot-tag="${key}">${esc(tagText)}</span>
                <span class="xjzl-as-card__summary" data-slot-summary="${key}" ${summary ? "" : "hidden"}>${esc(summary)}</span>
              </div>
              <button type="button" class="xjzl-as-clear-btn" data-slot-clear="${key}" title="${esc(clearLabel)}">
                <i class="fa-solid fa-xmark"></i> ${esc(clearLabel)}
              </button>
            </div>
            <div class="xjzl-as-card__path">
              <input type="text"
                value="${esc(slot.src)}"
                placeholder="${esc(placeholder)}"
                data-slot-src="${key}">
              <button type="button"
                class="xjzl-as-icon-btn"
                data-slot-pick="${key}"
                data-tooltip="${esc(browseLabel)}"
                aria-label="${esc(browseLabel)}">
                <i class="fa-solid fa-file-import"></i>
              </button>
            </div>
            <div class="xjzl-as-card__scale">
              <span class="xjzl-as-card__scale-label">${esc(scaleLabel)}</span>
              <input type="range"
                min="${ACTION_SCALE_MIN}"
                max="${ACTION_SCALE_MAX}"
                step="0.05"
                value="${scale}"
                data-slot-scale="${key}">
              <output class="xjzl-as-card__scale-out" data-slot-scale-out="${key}">${pct}%</output>
              <button type="button"
                class="xjzl-as-scale-reset"
                data-slot-scale-reset="${key}"
                title="${esc(resetScaleLabel)}">1:1</button>
            </div>
            ${extraOptionHtml}
          </div>
        `;
        return key === "ultimate" ? `${cardHtml}${ultimateTargetCardHtml}` : cardHtml;
      }).join("");

      return `${idleCardHtml}${actionCardsHtml}`;
    }

    async _renderHTML() {
      const hint = loc("XJZL.DioramaProps.ActionSprites.Hint", "各槽位均可留空。支持 WebM 视频（可裁剪区间与倍速）、雪碧图序列帧，以及静态立绘（受击推荐静态图配合击退闪白）。");
      const scopeHint = this.context?.placed && this.context?.baseActor
        ? `<p class="xjzl-as-scope-note">${esc(loc("XJZL.DioramaProps.ActionSprites.ScopeHint", "这里选择保存位置。当前指示物的生效归属由「战棋」标签页的「应用于」设置决定。"))}</p>`
        : "";
      const previewTitle = loc("XJZL.DioramaProps.ActionSprites.PreviewTitle", "实时预览");
      const pauseLabel = loc("XJZL.DioramaProps.ActionSprites.Pause", "暂停");
      const replayLabel = loc("XJZL.DioramaProps.ActionSprites.Replay", "重播一次");
      const loopLabel = loc("XJZL.DioramaProps.ActionSprites.Loop", "循环播放");
      const compareLabel = loc("XJZL.DioramaProps.ActionSprites.CompareIdle", "对照待机立牌");
      const clearAllLabel = loc("XJZL.DioramaProps.ActionSprites.ClearAll", "全部清空");
      const cancelLabel = loc("XJZL.DioramaProps.ActionSprites.Cancel", "取消");
      const saveLabel = loc("XJZL.DioramaProps.ActionSprites.Save", "保存配置");
      const unsavedText = loc("XJZL.DioramaProps.ActionSprites.UnsavedHint", "有未保存的修改");
      const hasGhostImg = Boolean(this.idlePreviewSrc && !isVideoActionSrc(this.idlePreviewSrc));

      return `
        <div class="xjzl-as-shell">
          <header class="xjzl-as-topbar">
            <div class="xjzl-as-topbar__left">
              <p class="xjzl-as-topbar__hint">${esc(hint)}</p>
              ${scopeHint}
            </div>
            <div class="xjzl-as-topbar__right">
              ${this._buildScopeControlHtml()}
            </div>
          </header>
          <div class="xjzl-as-main">
            <section class="xjzl-as-slots" data-as-slots="1">
              ${this._buildCardsHtml()}
            </section>
            <section class="xjzl-as-preview-pane">
              <div class="xjzl-as-preview-head">
                <div class="xjzl-as-preview-title">
                  <span data-preview-slot-name="1">${esc(previewTitle)}</span>
                  <span class="xjzl-as-preview-file" data-preview-file="1"></span>
                </div>
                <span class="xjzl-as-preview-meta" data-preview-meta="1"></span>
              </div>
              <div class="xjzl-as-stage" data-preview-stage="1">
                <div class="xjzl-as-stage__ring"></div>
                ${hasGhostImg
                  ? `<img class="xjzl-as-stage__ghost" src="${esc(this.idlePreviewSrc)}" alt="" data-preview-ghost-img="1" ${this.showGhost ? "" : "hidden"}>`
                  : ""}
                <div class="xjzl-as-stage__media" data-preview-media="1"></div>
              </div>
              <div class="xjzl-as-params" data-preview-params="1" hidden></div>
              <div class="xjzl-as-preview-bar">
                <button type="button" class="xjzl-as-ctrl-btn" data-preview-toggle-play="1" hidden>
                  <i class="fa-solid fa-pause"></i> ${esc(pauseLabel)}
                </button>
                <button type="button" class="xjzl-as-ctrl-btn" data-preview-replay="1" hidden>
                  <i class="fa-solid fa-rotate-right"></i> ${esc(replayLabel)}
                </button>
                <button type="button" class="xjzl-as-ctrl-btn ${this.loopPreview ? "is-on" : ""}" data-preview-loop="1" hidden>
                  <i class="fa-solid fa-repeat"></i> ${esc(loopLabel)}
                </button>
                ${hasGhostImg
                  ? `<button type="button" class="xjzl-as-ctrl-btn ${this.showGhost ? "is-on" : ""}" data-preview-ghost="1">
                      <i class="fa-solid fa-person"></i> ${esc(compareLabel)}
                    </button>`
                  : ""}
                <span class="xjzl-as-preview-time" data-preview-time="1" hidden></span>
                <span class="xjzl-as-preview-scale-pill" data-preview-scale-pill="1"></span>
              </div>
            </section>
          </div>
          <footer class="xjzl-as-footer">
            <button type="button" class="xjzl-as-danger-btn" data-act="clear-all">
              <i class="fa-solid fa-trash-can"></i> ${esc(clearAllLabel)}
            </button>
            <span class="xjzl-as-dirty-hint" data-dirty-hint="1" ${this.isAnyDirty() ? "" : "hidden"}>${esc(unsavedText)}</span>
            <span class="xjzl-as-spacer"></span>
            <button type="button" class="xjzl-as-cancel-btn" data-act="cancel">${esc(cancelLabel)}</button>
            <button type="button" class="xjzl-as-save-btn" data-act="save">
              <i class="fa-solid fa-floppy-disk"></i> ${esc(saveLabel)}
            </button>
          </footer>
        </div>
      `;
    }

    _replaceHTML(result, content) {
      content.innerHTML = result;
      this._refreshPreviewStage();
    }

    _onFirstRender(context, options) {
      super._onFirstRender?.(context, options);
      const root = this.element?.querySelector?.(".window-content") ?? this.element;
      if (!root) return;

      root.addEventListener("keydown", ev => ev.stopPropagation());

      root.addEventListener("click", ev => {
        if (this.saving) {
          ev.preventDefault();
          return;
        }
        const modeBtn = ev.target.closest?.("[data-win-mode]");
        if (modeBtn && !modeBtn.disabled) {
          ev.preventDefault();
          const nextMode = modeBtn.dataset.winMode;
          if (nextMode && nextMode !== this.mode && this.drafts[nextMode]) {
            this.mode = nextMode;
            this._syncSlotsDom();
            this._syncModeButtonsDom();
            this._refreshPreviewStage();
          }
          return;
        }

        const pickBtn = ev.target.closest?.("[data-slot-pick]");
        if (pickBtn) {
          ev.preventDefault();
          const key = pickBtn.dataset.slotPick;
          const targetMode = this.mode;
          const slotChanged = this.activeSlot !== key;
          this.activeSlot = key;
          this._syncActiveCardClass();
          if (slotChanged) this._refreshPreviewStage();
          const currentPath = this.drafts[targetMode]?.slots?.[key]?.src ?? "";
          openMediaPicker(currentPath, path => {
            if (this.saving) return;
            const targetDraft = this.drafts[targetMode];
            if (!targetDraft?.slots?.[key]) return;
            targetDraft.slots[key].src = String(path ?? "").trim();
            this._markDirty(targetMode, { slots: true });
            if (this.mode === targetMode) {
              const input = this.element?.querySelector?.(`[data-slot-src="${key}"]`);
              if (input) input.value = targetDraft.slots[key].src;
              this._syncSlotMetaDom(key);
              if (this.activeSlot === key) this._refreshPreviewStage();
            }
            this._syncDirtyHint();
          });
          return;
        }

        const pickTargetFxBtn = ev.target.closest?.("[data-target-fx-pick]");
        if (pickTargetFxBtn) {
          ev.preventDefault();
          const targetMode = this.mode;
          const slotChanged = this.activeSlot !== "ultimateTarget";
          this.activeSlot = "ultimateTarget";
          this._syncActiveCardClass();
          if (slotChanged) this._refreshPreviewStage();
          const currentPath = this.drafts[targetMode]?.ultimateTargetFx?.src ?? "";
          openMediaPicker(currentPath, path => {
            if (this.saving) return;
            const targetDraft = this.drafts[targetMode];
            if (!targetDraft?.ultimateTargetFx) return;
            targetDraft.ultimateTargetFx.src = String(path ?? "").trim();
            this._markDirty(targetMode, { slots: true });
            if (this.mode === targetMode) {
              const input = this.element?.querySelector?.("[data-target-fx-src]");
              if (input) input.value = targetDraft.ultimateTargetFx.src;
              this._syncSlotMetaDom("ultimateTarget");
              if (this.activeSlot === "ultimateTarget") this._refreshPreviewStage();
            }
            this._syncDirtyHint();
          });
          return;
        }

        const clearBtn = ev.target.closest?.("[data-slot-clear]");
        if (clearBtn) {
          ev.preventDefault();
          const key = clearBtn.dataset.slotClear;
          this.activeSlot = key;
          if (key === "idle") {
            this.currentDraft().idle = createDefaultIdlePlayback();
            this._markDirty(this.mode, { slots: false });
            this._syncSlotMetaDom("idle");
            this._syncDirtyHint();
          } else if (key === "ultimateTarget") {
            const wasEnabled = Boolean(this.currentDraft().ultimateTargetFx?.enabled);
            this.currentDraft().ultimateTargetFx = { ...createDefaultUltimateTargetFx(), enabled: wasEnabled };
            this._markDirty(this.mode, { slots: true });
            this._syncSlotsDom();
            this._syncDirtyHint();
          } else {
            this._updateSlotField(key, normalizeActionSlot({}));
          }
          this._syncActiveCardClass();
          this._refreshPreviewStage();
          return;
        }

        const resetScaleBtn = ev.target.closest?.("[data-slot-scale-reset]");
        if (resetScaleBtn) {
          ev.preventDefault();
          const key = resetScaleBtn.dataset.slotScaleReset;
          const curSlot = this.currentDraft().slots[key];
          const wasNonDefault = clampActionScale(curSlot?.scale) !== 1;
          const slotChanged = this.activeSlot !== key;
          this.activeSlot = key;
          this._updateSlotField(key, { scale: 1 }, { markDirty: wasNonDefault });
          this._syncActiveCardClass();
          if (slotChanged) this._refreshPreviewStage();
          else this._syncPreviewScale();
          return;
        }

        const paramActBtn = ev.target.closest?.("[data-param-act]");
        if (paramActBtn) {
          ev.preventDefault();
          this._handleParamAction(paramActBtn.dataset.paramAct);
          return;
        }

        if (ev.target.closest?.("[data-preview-toggle-play]")) {
          ev.preventDefault();
          this._togglePreviewPlay();
          return;
        }

        if (ev.target.closest?.("[data-preview-replay]")) {
          ev.preventDefault();
          this._replayActivePreview();
          return;
        }

        if (ev.target.closest?.("[data-preview-loop]")) {
          ev.preventDefault();
          this.loopPreview = !this.loopPreview;
          const btn = root.querySelector("[data-preview-loop]");
          btn?.classList?.toggle("is-on", this.loopPreview);
          this._previewPlayCtrl?.setLoop?.(this.loopPreview);
          return;
        }

        if (ev.target.closest?.("[data-preview-ghost]")) {
          ev.preventDefault();
          this.showGhost = !this.showGhost;
          root.querySelector("[data-preview-ghost]")?.classList?.toggle("is-on", this.showGhost);
          const ghost = root.querySelector("[data-preview-ghost-img]");
          if (ghost) ghost.hidden = !this.showGhost;
          return;
        }

        const card = ev.target.closest?.("[data-slot-card]");
        if (card) {
          const key = card.dataset.slotCard;
          if (key && key !== this.activeSlot) {
            this.activeSlot = key;
            this._syncActiveCardClass();
            this._refreshPreviewStage();
          }
          return;
        }

        const act = ev.target.closest?.("[data-act]")?.dataset?.act;
        if (act === "clear-all") {
          ev.preventDefault();
          this.drafts[this.mode] = createEmptyActionSprites();
          if (this.activeSlot === "ultimateTarget") this.activeSlot = "ultimate";
          this._markDirty(this.mode, { slots: true });
          this._syncSlotsDom();
          this._syncDirtyHint();
          this._refreshPreviewStage();
          return;
        }
        if (act === "cancel") {
          ev.preventDefault();
          this.close();
          return;
        }
        if (act === "save") {
          ev.preventDefault();
          this._handleSave();
        }
      });

      root.addEventListener("input", ev => {
        if (this.saving) return;
        const scaleKey = ev.target?.dataset?.slotScale;
        if (scaleKey) {
          const slotChanged = this.activeSlot !== scaleKey;
          this.activeSlot = scaleKey;
          const scale = clampActionScale(ev.target.value);
          this.currentDraft().slots[scaleKey].scale = scale;
          this._markDirty(this.mode, { slots: true });
          const outEl = root.querySelector(`[data-slot-scale-out="${scaleKey}"]`);
          if (outEl) outEl.textContent = `${Math.round(scale * 100)}%`;
          this._syncActiveCardClass();
          this._syncDirtyHint();
          if (slotChanged) this._refreshPreviewStage();
          else this._syncPreviewScale();
          return;
        }

        const srcKey = ev.target?.dataset?.slotSrc;
        if (srcKey) {
          this.activeSlot = srcKey;
          this.currentDraft().slots[srcKey].src = String(ev.target.value ?? "").trim();
          this._markDirty(this.mode, { slots: true });
          this._syncSlotMetaDom(srcKey);
          this._syncActiveCardClass();
          this._syncDirtyHint();
          this._refreshPreviewStage();
          return;
        }

        if (ev.target?.dataset?.targetFxSrc) {
          this.activeSlot = "ultimateTarget";
          this.currentDraft().ultimateTargetFx.src = String(ev.target.value ?? "").trim();
          this._markDirty(this.mode, { slots: true });
          this._syncSlotMetaDom("ultimateTarget");
          this._syncActiveCardClass();
          this._syncDirtyHint();
          this._refreshPreviewStage();
          return;
        }

        if (ev.target?.dataset?.targetFxSize) {
          const slotChanged = this.activeSlot !== "ultimateTarget";
          this.activeSlot = "ultimateTarget";
          const nextSize = clampUltimateTargetFxSize(ev.target.value);
          this.currentDraft().ultimateTargetFx.size = nextSize;
          this._markDirty(this.mode, { slots: true });
          const outEl = root.querySelector("[data-target-fx-size-out]");
          if (outEl) outEl.textContent = `${nextSize}格`;
          this._syncSlotMetaDom("ultimateTarget");
          this._syncActiveCardClass();
          this._syncDirtyHint();
          if (slotChanged) this._refreshPreviewStage();
          else this._syncPreviewScale();
          return;
        }

        const paramKey = ev.target?.dataset?.param;
        if (paramKey) {
          this._handleParamFieldChange(paramKey, ev.target.value, { commit: false });
        }
      });

      root.addEventListener("change", ev => {
        if (this.saving) return;
        const optToggle = ev.target?.dataset?.optToggle;
        if (optToggle === "attackOnDamage") {
          this.currentDraft().attackOnDamage = Boolean(ev.target.checked);
          this._markDirty(this.mode, { slots: true });
          this._syncDirtyHint();
          return;
        }
        if (optToggle === "ultimateTargetEnabled") {
          const checked = Boolean(ev.target.checked);
          this.currentDraft().ultimateTargetFx.enabled = checked;
          this._markDirty(this.mode, { slots: true });
          const subCard = root.querySelector('[data-slot-card="ultimateTarget"]');
          if (subCard) subCard.hidden = !checked;
          if (!checked && this.activeSlot === "ultimateTarget") {
            this.activeSlot = "ultimate";
            this._syncActiveCardClass();
            this._refreshPreviewStage();
          } else if (checked) {
            this.activeSlot = "ultimateTarget";
            this._syncActiveCardClass();
            this._refreshPreviewStage();
          }
          this._syncDirtyHint();
          return;
        }

        if (ev.target?.dataset?.targetFxSrc) {
          this.activeSlot = "ultimateTarget";
          this.currentDraft().ultimateTargetFx.src = String(ev.target.value ?? "").trim();
          this._markDirty(this.mode, { slots: true });
          this._syncSlotMetaDom("ultimateTarget");
          this._syncActiveCardClass();
          this._syncDirtyHint();
          this._refreshPreviewStage();
          return;
        }

        if (ev.target?.dataset?.targetFxMode) {
          this.activeSlot = "ultimateTarget";
          this.currentDraft().ultimateTargetFx.mode = ev.target.value === "ground" ? "ground" : "upright";
          this._markDirty(this.mode, { slots: true });
          this._syncSlotMetaDom("ultimateTarget");
          this._syncActiveCardClass();
          this._syncDirtyHint();
          return;
        }

        if (ev.target?.dataset?.targetFxAdditive) {
          this.activeSlot = "ultimateTarget";
          const checked = Boolean(ev.target.checked);
          this.currentDraft().ultimateTargetFx.blend = checked ? "additive" : "normal";
          this.currentDraft().ultimateTargetFx.additive = checked;
          this._markDirty(this.mode, { slots: true });
          this._syncActiveCardClass();
          this._syncDirtyHint();
          return;
        }

        const srcKey = ev.target?.dataset?.slotSrc;
        if (srcKey) {
          this.activeSlot = srcKey;
          this.currentDraft().slots[srcKey].src = String(ev.target.value ?? "").trim();
          this._markDirty(this.mode, { slots: true });
          this._syncSlotMetaDom(srcKey);
          this._syncActiveCardClass();
          this._syncDirtyHint();
          this._refreshPreviewStage();
          return;
        }

        const paramKey = ev.target?.dataset?.param;
        if (paramKey) {
          this._handleParamFieldChange(paramKey, ev.target.value, { commit: true });
        }
      });
    }

    _updateSlotField(key, patch, { markDirty = true } = {}) {
      const root = this.element;
      const slot = this.currentDraft().slots[key];
      if (!slot) return;
      const merged = normalizeActionSlot({ ...slot, ...patch });
      Object.assign(slot, merged);
      if (markDirty) this._markDirty(this.mode, { slots: true });

      if (root) {
        const srcEl = root.querySelector(`[data-slot-src="${key}"]`);
        const scaleEl = root.querySelector(`[data-slot-scale="${key}"]`);
        const outEl = root.querySelector(`[data-slot-scale-out="${key}"]`);
        if (srcEl && patch.src !== undefined) srcEl.value = slot.src;
        if (scaleEl && patch.scale !== undefined) scaleEl.value = String(slot.scale);
        if (outEl && patch.scale !== undefined) outEl.textContent = `${Math.round(slot.scale * 100)}%`;
      }
      this._syncSlotMetaDom(key);
      this._syncDirtyHint();
    }

    _syncSlotMetaDom(key) {
      const root = this.element;
      if (!root) return;
      const card = root.querySelector(`[data-slot-card="${key}"]`);
      const tag = root.querySelector(`[data-slot-tag="${key}"]`);
      const summaryEl = root.querySelector(`[data-slot-summary="${key}"]`);

      if (key === "idle") {
        const idleSrc = this._resolveCurrentIdleSrc();
        const idleCfg = normalizeIdlePlayback(this.currentDraft().idle);
        const isVideo = Boolean(idleSrc) && isVideoActionSrc(idleSrc);
        const isSheet = Boolean(idleSrc) && !isVideo && idleCfg.cols * idleCfg.rows > 1;
        card?.classList?.toggle("is-configured", hasCustomIdlePlayback(idleCfg, idleSrc));
        if (tag) {
          tag.className = `xjzl-as-tag ${!idleSrc ? "is-empty" : (isVideo ? "is-video" : (isSheet ? "is-sheet" : "is-image"))}`;
          tag.textContent = !idleSrc
            ? loc("XJZL.DioramaProps.ActionSprites.EmptySlot", "未设置")
            : (isVideo
              ? loc("XJZL.DioramaProps.ActionSprites.VideoTag", "视频")
              : (isSheet
                ? loc("XJZL.DioramaProps.ActionSprites.SheetTag", "雪碧图")
                : loc("XJZL.DioramaProps.ActionSprites.ImageTag", "图片")));
        }
        const fileEl = root.querySelector("[data-idle-src-name]");
        if (fileEl) {
          fileEl.textContent = idleSrc ? formatMediaBasename(idleSrc) : loc("XJZL.DioramaProps.ActionSprites.EmptySlot", "未设置");
          fileEl.title = idleSrc;
        }
        if (summaryEl) {
          const summary = formatIdlePlaybackSummary(idleCfg, idleSrc);
          summaryEl.textContent = summary;
          summaryEl.hidden = !summary;
        }
        return;
      }

      if (key === "ultimateTarget") {
        const targetFx = normalizeUltimateTargetFx(this.currentDraft().ultimateTargetFx);
        const configured = Boolean(targetFx.src);
        const isVideo = configured && isVideoActionSrc(targetFx.src);
        const isSheet = configured && !isVideo && isSpriteSheetSlot(targetFx);
        card?.classList?.toggle("is-configured", configured);
        if (tag) {
          tag.className = `xjzl-as-tag ${!configured ? "is-empty" : (isVideo ? "is-video" : (isSheet ? "is-sheet" : "is-image"))}`;
          tag.textContent = !configured
            ? loc("XJZL.DioramaProps.ActionSprites.EmptySlot", "未设置")
            : (isVideo
              ? loc("XJZL.DioramaProps.ActionSprites.VideoTag", "视频")
              : (isSheet
                ? loc("XJZL.DioramaProps.ActionSprites.SheetTag", "雪碧图")
                : loc("XJZL.DioramaProps.ActionSprites.ImageTag", "图片")));
        }
        if (summaryEl) {
          const summary = formatUltimateTargetFxSummary(targetFx);
          summaryEl.textContent = summary;
          summaryEl.hidden = !summary;
        }
        return;
      }

      const slot = normalizeActionSlot(this.currentDraft().slots[key]);
      const configured = Boolean(slot?.src);
      const isVideo = configured && isVideoActionSrc(slot.src);
      const isSheet = configured && !isVideo && isSpriteSheetSlot(slot);
      card?.classList?.toggle("is-configured", configured);
      if (tag) {
        tag.className = `xjzl-as-tag ${!configured ? "is-empty" : (isVideo ? "is-video" : (isSheet ? "is-sheet" : "is-image"))}`;
        tag.textContent = !configured
          ? loc("XJZL.DioramaProps.ActionSprites.EmptySlot", "未设置")
          : (isVideo
            ? loc("XJZL.DioramaProps.ActionSprites.VideoTag", "视频")
            : (isSheet
              ? loc("XJZL.DioramaProps.ActionSprites.SheetTag", "雪碧图")
              : loc("XJZL.DioramaProps.ActionSprites.ImageTag", "图片")));
      }
      if (summaryEl) {
        const summary = formatActionSlotSummary(slot);
        summaryEl.textContent = summary;
        summaryEl.hidden = !summary;
      }
    }

    _syncSlotsDom() {
      const root = this.element;
      if (!root) return;
      const draft = this.currentDraft();
      this._syncSlotMetaDom("idle");
      for (const key of ACTION_SLOTS) {
        const slot = draft.slots[key];
        const srcEl = root.querySelector(`[data-slot-src="${key}"]`);
        const scaleEl = root.querySelector(`[data-slot-scale="${key}"]`);
        const outEl = root.querySelector(`[data-slot-scale-out="${key}"]`);
        if (srcEl) srcEl.value = slot.src;
        if (scaleEl) scaleEl.value = String(slot.scale);
        if (outEl) outEl.textContent = `${Math.round(clampActionScale(slot.scale) * 100)}%`;
        this._syncSlotMetaDom(key);
      }
      const attackOptEl = root.querySelector('[data-opt-toggle="attackOnDamage"]');
      if (attackOptEl) attackOptEl.checked = Boolean(draft.attackOnDamage);
      const targetFx = normalizeUltimateTargetFx(draft.ultimateTargetFx);
      const ultEnableEl = root.querySelector('[data-opt-toggle="ultimateTargetEnabled"]');
      if (ultEnableEl) ultEnableEl.checked = targetFx.enabled;
      const subCardEl = root.querySelector('[data-slot-card="ultimateTarget"]');
      if (subCardEl) subCardEl.hidden = !targetFx.enabled;
      if (!targetFx.enabled && this.activeSlot === "ultimateTarget") {
        this.activeSlot = "ultimate";
      }
      const tfSrcEl = root.querySelector("[data-target-fx-src]");
      const tfModeEl = root.querySelector("[data-target-fx-mode]");
      const tfSizeEl = root.querySelector("[data-target-fx-size]");
      const tfSizeOutEl = root.querySelector("[data-target-fx-size-out]");
      const tfAddEl = root.querySelector("[data-target-fx-additive]");
      if (tfSrcEl) tfSrcEl.value = targetFx.src;
      if (tfModeEl) tfModeEl.value = targetFx.mode;
      if (tfSizeEl) tfSizeEl.value = String(targetFx.size);
      if (tfSizeOutEl) tfSizeOutEl.textContent = `${targetFx.size}格`;
      if (tfAddEl) tfAddEl.checked = targetFx.additive;
      this._syncSlotMetaDom("ultimateTarget");
      this._syncActiveCardClass();
    }

    _syncModeButtonsDom() {
      const root = this.element;
      if (!root) return;
      for (const btn of root.querySelectorAll("[data-win-mode]")) {
        btn.classList.toggle("is-on", btn.dataset.winMode === this.mode);
      }
    }

    _syncActiveCardClass() {
      const root = this.element;
      if (!root) return;
      for (const card of root.querySelectorAll("[data-slot-card]")) {
        card.classList.toggle("is-active", card.dataset.slotCard === this.activeSlot);
      }
    }

    _syncDirtyHint() {
      const hint = this.element?.querySelector?.("[data-dirty-hint]");
      if (hint) hint.hidden = !this.isAnyDirty();
    }

    _syncPreviewScale() {
      const root = this.element;
      if (!root) return;
      const isIdle = this._isIdleSlot();
      const isUltTarget = this._isUltimateTargetSlot();
      const hideGhost = isIdle || isUltTarget;
      const slot = isIdle || isUltTarget ? null : this.currentDraft().slots[this.activeSlot];
      const targetSize = isUltTarget
        ? clampUltimateTargetFxSize(this.currentDraft().ultimateTargetFx?.size)
        : 0;
      const scale = isIdle
        ? 1
        : (isUltTarget
          ? Math.max(0.5, Math.min(2.2, targetSize / DEFAULT_ULTIMATE_TARGET_FX_SIZE))
          : clampActionScale(slot?.scale));
      const basePct = 0.62;
      const maxPct = 0.88;
      const desiredPct = basePct * scale;
      const refZoom = desiredPct > maxPct ? (maxPct / desiredPct) : 1;
      const assetPct = Math.min(maxPct, desiredPct);
      const stage = root.querySelector("[data-preview-stage]");
      const pill = root.querySelector("[data-preview-scale-pill]");
      stage?.style?.setProperty?.("--xjzl-preview-scale", String(scale));
      stage?.style?.setProperty?.("--xjzl-asset-pct", `${(assetPct * 100).toFixed(2)}%`);
      stage?.style?.setProperty?.("--xjzl-ref-zoom", refZoom.toFixed(4));
      if (pill) {
        pill.hidden = isIdle;
        pill.textContent = isIdle
          ? ""
          : (isUltTarget
            ? loc("XJZL.DioramaProps.ActionSprites.UltimateTargetRangePill", "范围：{size} 格", { size: targetSize })
            : `${loc("XJZL.DioramaProps.ActionSprites.Scale", "画面缩放")}：${Math.round(scale * 100)}%`);
      }
      const ghostBtn = root.querySelector("[data-preview-ghost]");
      const ghostImg = root.querySelector("[data-preview-ghost-img]");
      if (ghostBtn) ghostBtn.hidden = hideGhost;
      if (ghostImg) ghostImg.hidden = hideGhost || !this.showGhost;
    }

    _stopPreviewLoop() {
      this._previewToken++;
      if (this._previewRaf) {
        globalThis.cancelAnimationFrame?.(this._previewRaf);
        this._previewRaf = 0;
      }
      this._previewPlayCtrl = null;
    }

    _syncPlayToggleBtn(paused) {
      const btn = this.element?.querySelector?.("[data-preview-toggle-play]");
      if (!btn) return;
      this.previewPaused = Boolean(paused);
      const label = this.previewPaused
        ? loc("XJZL.DioramaProps.ActionSprites.Play", "继续")
        : loc("XJZL.DioramaProps.ActionSprites.Pause", "暂停");
      const icon = this.previewPaused ? "fa-play" : "fa-pause";
      btn.innerHTML = `<i class="fa-solid ${icon}"></i> ${esc(label)}`;
      btn.classList?.toggle?.("is-on", !this.previewPaused);
    }

    _togglePreviewPlay() {
      this._previewPlayCtrl?.togglePlay?.();
    }

    _replayActivePreview() {
      this._previewPlayCtrl?.replay?.();
    }

    _buildVideoParamsHtml(slot) {
      const startLabel = loc("XJZL.DioramaProps.ActionSprites.TrimStart", "起点(s)");
      const endLabel = loc("XJZL.DioramaProps.ActionSprites.TrimEnd", "终点(s)");
      const endPh = loc("XJZL.DioramaProps.ActionSprites.TrimEndAuto", "末尾");
      const markTitle = loc("XJZL.DioramaProps.ActionSprites.MarkCurrent", "取当前帧");
      const resetTrimTitle = loc("XJZL.DioramaProps.ActionSprites.ResetTrim", "重置区间");
      const rateLabel = loc("XJZL.DioramaProps.ActionSprites.Rate", "倍速");
      const resetRateTitle = loc("XJZL.DioramaProps.ActionSprites.ResetRate", "重置为 1x");
      const rate = clampActionRate(slot.rate);
      const endVal = slot.end > slot.start ? String(slot.end) : "";

      return `
        <div class="xjzl-as-params__row">
          <label class="xjzl-as-param-field">
            <span>${esc(startLabel)}</span>
            <input type="number" min="0" max="${ACTION_TIME_MAX}" step="0.05" value="${slot.start}" data-param="start">
            <button type="button" class="xjzl-as-mini-btn" data-param-act="mark-start" title="${esc(markTitle)}">
              <i class="fa-solid fa-crosshairs"></i>
            </button>
          </label>
          <label class="xjzl-as-param-field">
            <span>${esc(endLabel)}</span>
            <input type="number" min="0" max="${ACTION_TIME_MAX}" step="0.05" value="${esc(endVal)}" placeholder="${esc(endPh)}" data-param="end">
            <button type="button" class="xjzl-as-mini-btn" data-param-act="mark-end" title="${esc(markTitle)}">
              <i class="fa-solid fa-flag-checkered"></i>
            </button>
          </label>
          <button type="button" class="xjzl-as-mini-btn" data-param-act="reset-trim" title="${esc(resetTrimTitle)}">
            <i class="fa-solid fa-rotate-left"></i>
          </button>
        </div>
        <div class="xjzl-as-params__row xjzl-as-params__row--rate">
          <span class="xjzl-as-params__label">${esc(rateLabel)}</span>
          <input type="range" min="${ACTION_RATE_MIN}" max="${ACTION_RATE_MAX}" step="0.05" value="${rate}" data-param="rate">
          <output class="xjzl-as-params__out" data-param-rate-out="1">${rate}x</output>
          <button type="button" class="xjzl-as-mini-btn" data-param-act="reset-rate" title="${esc(resetRateTitle)}">1x</button>
          <span class="xjzl-as-params__badge" data-param-duration-badge="1"></span>
        </div>
      `;
    }

    _buildImageParamsHtml(slot) {
      const isSheet = isSpriteSheetSlot(slot);
      const staticModeLabel = loc("XJZL.DioramaProps.ActionSprites.ModeStatic", "静态立绘");
      const sheetModeLabel = loc("XJZL.DioramaProps.ActionSprites.ModeSheet", "雪碧图序列");
      const durationLabel = loc("XJZL.DioramaProps.ActionSprites.DurationMs", "显示时长(ms)");
      const defaultSlotKey = this._isUltimateTargetSlot() ? "ultimate" : this.activeSlot;
      const defaultDur = DEFAULT_IMAGE_DURATIONS[defaultSlotKey] ?? 600;
      const durPh = loc("XJZL.DioramaProps.ActionSprites.DurationDefault", "默认 {ms}ms", { ms: defaultDur });
      const resetDurTitle = loc("XJZL.DioramaProps.ActionSprites.ResetDuration", "恢复默认时长");
      const staticTip = this.activeSlot === "hit"
        ? loc("XJZL.DioramaProps.ActionSprites.HitStaticTip", "受击静态图会自动叠加坡度击退、闪白与粒子。")
        : loc("XJZL.DioramaProps.ActionSprites.ImageStaticTip", "填 0 使用槽位默认时长。");
      const colsLabel = loc("XJZL.DioramaProps.ActionSprites.SheetCols", "列数");
      const rowsLabel = loc("XJZL.DioramaProps.ActionSprites.SheetRows", "行数");
      const framesLabel = loc("XJZL.DioramaProps.ActionSprites.SheetFrames", "有效帧");
      const fpsLabel = loc("XJZL.DioramaProps.ActionSprites.SheetFps", "帧率");
      const allFramesPh = loc("XJZL.DioramaProps.ActionSprites.SheetFramesAll", "全部");

      const modeRow = `
        <div class="xjzl-as-params__row xjzl-as-params__row--head">
          <div class="xjzl-as-mode-switch" role="group">
            <button type="button" class="xjzl-as-mode-btn ${!isSheet ? "is-on" : ""}" data-param-act="mode-static">${esc(staticModeLabel)}</button>
            <button type="button" class="xjzl-as-mode-btn ${isSheet ? "is-on" : ""}" data-param-act="mode-sheet">${esc(sheetModeLabel)}</button>
          </div>
          <span class="xjzl-as-params__badge" data-param-duration-badge="1"></span>
        </div>
      `;

      if (!isSheet) {
        if (this._isIdleSlot()) {
          const idleImgTip = loc("XJZL.DioramaProps.ActionSprites.IdleStaticTip", "静态待机立绘无需额外裁剪；若使用多帧雪碧图可切换为雪碧图序列。");
          return `
            ${modeRow}
            <div class="xjzl-as-params__row">
              <span class="xjzl-as-params__tip">${esc(idleImgTip)}</span>
            </div>
          `;
        }
        const durVal = slot.duration > 0 ? String(slot.duration) : "";
        return `
          ${modeRow}
          <div class="xjzl-as-params__row">
            <label class="xjzl-as-param-field">
              <span>${esc(durationLabel)}</span>
              <input type="number" min="0" max="${ACTION_DURATION_MAX}" step="50" value="${esc(durVal)}" placeholder="${esc(durPh)}" data-param="duration">
            </label>
            <button type="button" class="xjzl-as-mini-btn" data-param-act="reset-duration" title="${esc(resetDurTitle)}">
              <i class="fa-solid fa-rotate-left"></i>
            </button>
            <span class="xjzl-as-params__tip">${esc(staticTip)}</span>
          </div>
        `;
      }

      const framesVal = slot.frames > 0 ? String(slot.frames) : "";
      return `
        ${modeRow}
        <div class="xjzl-as-params__row xjzl-as-params__row--grid">
          <label class="xjzl-as-param-field">
            <span>${esc(colsLabel)}</span>
            <input type="number" min="${ACTION_SHEET_GRID_MIN}" max="${ACTION_SHEET_GRID_MAX}" step="1" value="${slot.cols}" data-param="cols">
          </label>
          <label class="xjzl-as-param-field">
            <span>${esc(rowsLabel)}</span>
            <input type="number" min="${ACTION_SHEET_GRID_MIN}" max="${ACTION_SHEET_GRID_MAX}" step="1" value="${slot.rows}" data-param="rows">
          </label>
          <label class="xjzl-as-param-field">
            <span>${esc(framesLabel)}</span>
            <input type="number" min="0" max="${ACTION_SHEET_GRID_MAX * ACTION_SHEET_GRID_MAX}" step="1" value="${esc(framesVal)}" placeholder="${esc(allFramesPh)}" data-param="frames">
          </label>
          <label class="xjzl-as-param-field">
            <span>${esc(fpsLabel)}</span>
            <input type="number" min="${ACTION_SHEET_FPS_MIN}" max="${ACTION_SHEET_FPS_MAX}" step="1" value="${slot.fps}" data-param="fps">
          </label>
        </div>
      `;
    }

    _syncPreviewParamsReadout() {
      const root = this.element;
      if (!root) return;
      const slot = this._getActiveNormalizedConfig();
      const badgeEl = root.querySelector("[data-param-duration-badge]");
      const rateOutEl = root.querySelector("[data-param-rate-out]");

      if (isVideoActionSrc(slot.src)) {
        if (rateOutEl) rateOutEl.textContent = `${slot.rate}x`;
        if (badgeEl) {
          const videoDur = this._previewPlayCtrl?.getDuration?.() ?? 0;
          const timing = computeVideoClipTiming(videoDur, slot);
          badgeEl.textContent = timing
            ? loc("XJZL.DioramaProps.ActionSprites.ActualDuration", "实播 {sec}s", { sec: timing.wallSec.toFixed(2) })
            : loc("XJZL.DioramaProps.ActionSprites.RateOnly", "倍速 {rate}x", { rate: slot.rate });
        }
        return;
      }

      if (isSpriteSheetSlot(slot)) {
        const metrics = resolveSpriteSheetMetrics(slot);
        if (badgeEl) {
          badgeEl.textContent = loc("XJZL.DioramaProps.ActionSprites.SheetSummaryBadge", "{frames} 帧 · {sec}s", {
            frames: metrics.frameCount,
            sec: (metrics.durationMs / 1000).toFixed(2)
          });
        }
      } else if (badgeEl) {
        if (this._isIdleSlot()) {
          badgeEl.textContent = loc("XJZL.DioramaProps.ActionSprites.IdleStaticBadge", "Rutz 原生");
        } else {
          const durSlotKey = this._isUltimateTargetSlot() ? "ultimate" : this.activeSlot;
          const ms = resolveStaticImageDurationMs(durSlotKey, slot);
          badgeEl.textContent = loc("XJZL.DioramaProps.ActionSprites.StaticDurationBadge", "显示 {ms}ms", { ms });
        }
      }
    }

    _syncPreviewParamsPanel({ forceRebuild = false } = {}) {
      const root = this.element;
      const box = root?.querySelector?.("[data-preview-params]");
      if (!box) return;
      const slot = this._getActiveNormalizedConfig();
      const src = String(slot.src ?? "").trim();
      if (!src) {
        box.hidden = true;
        box.innerHTML = "";
        this._lastRenderedParamsMode = null;
        return;
      }

      const modeKey = isVideoActionSrc(src)
        ? `video:${this.activeSlot}`
        : (isSpriteSheetSlot(slot) ? `sheet:${this.activeSlot}` : `static:${this.activeSlot}`);

      box.hidden = false;
      if (forceRebuild || this._lastRenderedParamsMode !== modeKey) {
        this._lastRenderedParamsMode = modeKey;
        box.innerHTML = isVideoActionSrc(src)
          ? this._buildVideoParamsHtml(slot)
          : this._buildImageParamsHtml(slot);
      }
      this._syncPreviewParamsReadout();
    }

    _syncParamInputsFromSlot() {
      const root = this.element;
      const box = root?.querySelector?.("[data-preview-params]");
      if (!box) return;
      const slot = this._getActiveNormalizedConfig();
      const setVal = (name, val) => {
        const el = box.querySelector(`[data-param="${name}"]`);
        if (el) el.value = String(val);
      };
      setVal("start", slot.start);
      setVal("end", slot.end > slot.start ? slot.end : "");
      setVal("rate", slot.rate);
      setVal("duration", slot.duration > 0 ? slot.duration : "");
      setVal("cols", slot.cols);
      setVal("rows", slot.rows);
      setVal("frames", slot.frames > 0 ? slot.frames : "");
      setVal("fps", slot.fps);
      this._syncPreviewParamsReadout();
    }

    _handleParamFieldChange(paramKey, rawVal, { commit = false } = {}) {
      const target = this._getActiveTargetConfig();
      if (!target) return;
      const normalizeTarget = obj => (
        this._isIdleSlot()
          ? normalizeIdlePlayback(obj)
          : (this._isUltimateTargetSlot() ? normalizeUltimateTargetFx(obj) : normalizeActionSlot(obj))
      );
      this._markDirty(this.mode, { slots: !this._isIdleSlot() });

      if (paramKey === "rate") {
        target.rate = clampActionRate(rawVal);
        this._previewPlayCtrl?.syncSlot?.(normalizeTarget(target));
      } else if (paramKey === "start") {
        const nextStart = clampActionTime(rawVal);
        target.start = nextStart;
        if (commit) {
          if (target.end > 0 && target.end <= nextStart) target.end = 0;
          this._syncParamInputsFromSlot();
        }
        this._previewPlayCtrl?.syncSlot?.(normalizeTarget(target));
      } else if (paramKey === "end") {
        const num = Number(rawVal);
        if (!Number.isFinite(num) || num <= 0) {
          target.end = 0;
        } else {
          const clamped = clampActionTime(num);
          target.end = commit && clamped <= target.start ? 0 : clamped;
        }
        if (commit) this._syncParamInputsFromSlot();
        this._previewPlayCtrl?.syncSlot?.(normalizeTarget(target));
      } else if (paramKey === "duration" && !this._isIdleSlot()) {
        target.duration = clampActionDuration(rawVal);
        if (commit) this._syncParamInputsFromSlot();
      } else if (paramKey === "cols" || paramKey === "rows") {
        const nextGrid = clampSheetGrid(rawVal);
        target[paramKey] = nextGrid;
        const normalized = normalizeTarget(target);
        target.frames = normalized.frames;
        const renderedWasSheet = this._lastRenderedParamsMode === `sheet:${this.activeSlot}`;
        const isNowSheet = normalized.cols * normalized.rows > 1;
        if (commit && renderedWasSheet !== isNowSheet) {
          this._syncSlotMetaDom(this.activeSlot);
          this._syncDirtyHint();
          this._refreshPreviewStage();
          return;
        }
        if (commit) this._syncParamInputsFromSlot();
        this._previewPlayCtrl?.syncSlot?.(normalized);
      } else if (paramKey === "frames") {
        const normalized = normalizeTarget({ ...target, frames: rawVal });
        target.frames = normalized.frames;
        if (commit) this._syncParamInputsFromSlot();
        this._previewPlayCtrl?.syncSlot?.(normalized);
      } else if (paramKey === "fps") {
        target.fps = clampSheetFps(rawVal);
        if (commit) this._syncParamInputsFromSlot();
        this._previewPlayCtrl?.syncSlot?.(normalizeTarget(target));
      }

      this._syncSlotMetaDom(this.activeSlot);
      this._syncDirtyHint();
      this._syncPreviewParamsReadout();
    }

    _handleParamAction(action) {
      const target = this._getActiveTargetConfig();
      if (!target) return;
      const normalizeTarget = obj => (
        this._isIdleSlot()
          ? normalizeIdlePlayback(obj)
          : (this._isUltimateTargetSlot() ? normalizeUltimateTargetFx(obj) : normalizeActionSlot(obj))
      );

      const isSlotTarget = !this._isIdleSlot();

      if (action === "mark-start") {
        const curTime = clampActionTime(this._previewPlayCtrl?.getCurrentTime?.() ?? 0);
        target.start = curTime;
        if (target.end > 0 && target.end <= curTime) target.end = 0;
        this._markDirty(this.mode, { slots: isSlotTarget });
        this._syncParamInputsFromSlot();
        this._previewPlayCtrl?.syncSlot?.(normalizeTarget(target));
      } else if (action === "mark-end") {
        const curTime = clampActionTime(this._previewPlayCtrl?.getCurrentTime?.() ?? 0);
        const minEnd = clampActionTime(target.start + 0.05);
        target.end = curTime > target.start ? curTime : minEnd;
        this._markDirty(this.mode, { slots: isSlotTarget });
        this._syncParamInputsFromSlot();
        this._previewPlayCtrl?.syncSlot?.(normalizeTarget(target));
      } else if (action === "reset-trim") {
        target.start = 0;
        target.end = 0;
        this._markDirty(this.mode, { slots: isSlotTarget });
        this._syncParamInputsFromSlot();
        this._previewPlayCtrl?.syncSlot?.(normalizeTarget(target));
      } else if (action === "reset-rate") {
        target.rate = 1;
        this._markDirty(this.mode, { slots: isSlotTarget });
        this._syncParamInputsFromSlot();
        this._previewPlayCtrl?.syncSlot?.(normalizeTarget(target));
      } else if (action === "reset-duration" && !this._isIdleSlot()) {
        target.duration = 0;
        this._markDirty(this.mode, { slots: true });
        this._syncParamInputsFromSlot();
      } else if (action === "mode-static") {
        target.cols = 1;
        target.rows = 1;
        target.frames = 0;
        this._markDirty(this.mode, { slots: isSlotTarget });
        this._syncSlotMetaDom(this.activeSlot);
        this._syncDirtyHint();
        this._refreshPreviewStage();
        return;
      } else if (action === "mode-sheet") {
        if (clampSheetGrid(target.cols) * clampSheetGrid(target.rows) <= 1) {
          target.cols = 4;
          target.rows = 2;
          target.frames = 0;
          target.fps = target.fps || DEFAULT_SHEET_FPS;
        }
        this._markDirty(this.mode, { slots: isSlotTarget });
        this._syncSlotMetaDom(this.activeSlot);
        this._syncDirtyHint();
        this._refreshPreviewStage();
        return;
      }

      this._syncSlotMetaDom(this.activeSlot);
      this._syncDirtyHint();
      this._syncPreviewParamsReadout();
    }

    _refreshPreviewStage() {
      const root = this.element;
      if (!root) return;
      this._stopPreviewLoop();
      const previewToken = this._previewToken;

      const isIdle = this._isIdleSlot();
      const isUltTarget = this._isUltimateTargetSlot();
      const metaEntry = ACTION_SLOT_META.find(m => m.key === this.activeSlot) ?? ACTION_SLOT_META[0];
      const slot = this._getActiveNormalizedConfig();
      const src = String(slot.src ?? "").trim();
      const isVideo = Boolean(src) && isVideoActionSrc(src);
      const isSheet = Boolean(src) && !isVideo && isSpriteSheetSlot(slot);

      const titleEl = root.querySelector("[data-preview-slot-name]");
      const fileEl = root.querySelector("[data-preview-file]");
      const metaEl = root.querySelector("[data-preview-meta]");
      const mediaBox = root.querySelector("[data-preview-media]");
      const playToggleBtn = root.querySelector("[data-preview-toggle-play]");
      const replayBtn = root.querySelector("[data-preview-replay]");
      const loopBtn = root.querySelector("[data-preview-loop]");
      const timeEl = root.querySelector("[data-preview-time]");

      if (titleEl) {
        const slotLabel = isIdle
          ? loc("XJZL.DioramaProps.ActionSprites.IdleSlotTitle", "待机立牌（原始）")
          : (isUltTarget
            ? loc("XJZL.DioramaProps.ActionSprites.UltimateTargetTitle", "目标位 3D 特效")
            : loc(metaEntry.labelKey, metaEntry.fallbackLabel));
        titleEl.textContent = `${slotLabel} · ${loc("XJZL.DioramaProps.ActionSprites.PreviewTitle", "实时预览")}`;
      }
      if (fileEl) {
        fileEl.textContent = src ? formatMediaBasename(src) : "";
      }
      const showAnimCtrls = isVideo || isSheet;
      if (playToggleBtn) playToggleBtn.hidden = !showAnimCtrls;
      if (replayBtn) replayBtn.hidden = !showAnimCtrls;
      if (loopBtn) {
        loopBtn.hidden = !showAnimCtrls;
        loopBtn.classList.toggle("is-on", this.loopPreview);
      }
      if (timeEl) {
        timeEl.hidden = !isVideo;
        timeEl.textContent = "";
      }

      this._syncPreviewScale();
      this._syncPreviewParamsPanel({ forceRebuild: true });

      if (!mediaBox) return;
      const oldVideo = mediaBox.querySelector("video");
      if (oldVideo) {
        try {
          oldVideo.pause?.();
          oldVideo.removeAttribute?.("src");
          oldVideo.load?.();
        } catch {
          // 忽略销毁旧预览视频的异常
        }
      }

      if (!src) {
        if (metaEl) metaEl.textContent = loc("XJZL.DioramaProps.ActionSprites.EmptySlot", "未设置");
        mediaBox.innerHTML = `
          <div class="xjzl-as-stage__empty">
            <i class="fa-regular fa-image"></i>
            <strong>${esc(loc("XJZL.DioramaProps.ActionSprites.PreviewEmpty", "当前槽位尚未配置动作素材"))}</strong>
            <span>${esc(loc("XJZL.DioramaProps.ActionSprites.PreviewEmptySub", "选择文件或输入素材路径即可预览。"))}</span>
          </div>
        `;
        return;
      }

      if (metaEl) metaEl.textContent = "加载中…";

      if (isVideo) {
        const video = globalThis.document.createElement("video");
        video.className = "xjzl-as-stage__asset";
        video.muted = true;
        video.autoplay = true;
        video.loop = false;
        video.playsInline = true;
        video.crossOrigin = "anonymous";

        let curSlot = slot;
        const updateVideoTimeReadout = () => {
          if (!timeEl) return;
          const cur = Number(video.currentTime) || 0;
          const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
          timeEl.textContent = dur > 0 ? `${cur.toFixed(2)}s / ${dur.toFixed(2)}s` : `${cur.toFixed(2)}s`;
        };
        const applyClipBounds = ({ seekToStart = false } = {}) => {
          const timing = computeVideoClipTiming(video.duration, curSlot);
          try {
            video.playbackRate = curSlot.rate;
            if (seekToStart) {
              video.currentTime = timing ? timing.effectiveStart : curSlot.start;
            }
          } catch {
            // 忽略视频未加载完成时的属性设置异常
          }
          return timing;
        };

        const tickVideo = () => {
          if (previewToken !== this._previewToken || !mediaBox.contains(video)) return;
          const timing = computeVideoClipTiming(video.duration, curSlot);
          const endLead = timing?.hasCustomEnd
            ? computeClipEndLeadSec(timing.effectiveStart, timing.effectiveEnd, 0.015)
            : 0;
          if (timing?.hasCustomEnd && !video.paused && video.currentTime >= timing.effectiveEnd - endLead) {
            if (this.loopPreview) {
              try {
                video.currentTime = timing.effectiveStart;
              } catch {
                // 忽略 seek 异常
              }
            } else {
              video.pause?.();
              try {
                video.currentTime = timing.effectiveEnd;
              } catch {
                // 忽略 seek 异常
              }
              this._syncPlayToggleBtn(true);
            }
          }
          updateVideoTimeReadout();
          if (typeof globalThis.requestAnimationFrame === "function") {
            this._previewRaf = globalThis.requestAnimationFrame(tickVideo);
          }
        };

        const seekBackToClipStartIfOutside = timing => {
          if (!timing) return;
          const cur = Number(video.currentTime) || 0;
          const endLead = computeClipEndLeadSec(timing.effectiveStart, timing.effectiveEnd, 0.02);
          if (video.ended || cur < timing.effectiveStart - 0.02 || cur >= timing.effectiveEnd - endLead) {
            try { video.currentTime = timing.effectiveStart; } catch { /* 忽略 seek 异常 */ }
          }
        };

        this._previewPlayCtrl = {
          getCurrentTime: () => Number(video.currentTime) || 0,
          getDuration: () => Number(video.duration) || 0,
          syncSlot: nextSlot => {
            curSlot = nextSlot;
            applyClipBounds({ seekToStart: false });
          },
          setLoop: () => {
            if (this.loopPreview && video.paused) {
              seekBackToClipStartIfOutside(applyClipBounds({ seekToStart: false }));
              video.play?.().catch?.(() => {});
              this._syncPlayToggleBtn(false);
            }
          },
          togglePlay: () => {
            if (video.paused) {
              seekBackToClipStartIfOutside(applyClipBounds({ seekToStart: false }));
              video.play?.().catch?.(() => {});
              this._syncPlayToggleBtn(false);
            } else {
              video.pause?.();
              this._syncPlayToggleBtn(true);
            }
          },
          replay: () => {
            applyClipBounds({ seekToStart: true });
            video.play?.().catch?.(() => {});
            this._syncPlayToggleBtn(false);
          }
        };

        video.addEventListener("loadeddata", () => {
          if (previewToken !== this._previewToken || !mediaBox.contains(video)) return;
          const dur = Number.isFinite(video.duration) && video.duration > 0 ? ` · ${video.duration.toFixed(2)}s` : "";
          if (metaEl) {
            metaEl.textContent = `${video.videoWidth || "?"} × ${video.videoHeight || "?"}${dur} · ${loc("XJZL.DioramaProps.ActionSprites.VideoTag", "视频")}`;
          }
          applyClipBounds({ seekToStart: curSlot.start > 0 });
          this._syncPreviewParamsReadout();
          updateVideoTimeReadout();
        });
        video.addEventListener("ended", () => {
          if (previewToken !== this._previewToken || !mediaBox.contains(video)) return;
          if (this.loopPreview) {
            applyClipBounds({ seekToStart: true });
            video.play?.().catch?.(() => {});
          } else {
            this._syncPlayToggleBtn(true);
          }
        });
        video.addEventListener("error", () => {
          if (previewToken !== this._previewToken || !mediaBox.contains(video)) return;
          this._stopPreviewLoop();
          if (metaEl) metaEl.textContent = "加载失败";
          mediaBox.innerHTML = `<div class="xjzl-as-stage__error"><i class="fa-solid fa-triangle-exclamation"></i><span>${esc(loc("XJZL.DioramaProps.ActionSprites.PreviewError", "无法加载该媒体文件，请检查路径或格式。"))}</span></div>`;
        });
        video.src = src;
        mediaBox.replaceChildren(video);
        this._syncPlayToggleBtn(false);
        video.play?.().catch?.(() => {});
        if (typeof globalThis.requestAnimationFrame === "function") {
          this._previewRaf = globalThis.requestAnimationFrame(tickVideo);
        }
      } else {
        const img = globalThis.document.createElement("img");
        img.className = "xjzl-as-stage__asset";
        img.alt = "";
        let curSlot = slot;
        let sheetMetrics = isSheet ? resolveSpriteSheetMetrics(curSlot) : null;
        let sheetCanvas = null;
        let sheetCtx = null;
        let sheetStartAt = performance.now();
        let sheetPaused = false;
        let sheetPausedAtFrame = 0;

        if (isSheet) {
          const maybeCanvas = globalThis.document.createElement("canvas");
          const ctx = maybeCanvas?.getContext?.("2d") ?? null;
          if (ctx) {
            sheetCanvas = maybeCanvas;
            sheetCanvas.className = "xjzl-as-stage__asset";
            sheetCtx = ctx;
          }
        }

        const drawSheetFrame = frameIdx => {
          if (!sheetCanvas || !sheetCtx || !sheetMetrics) return;
          const nw = img.naturalWidth || img.width || 0;
          const nh = img.naturalHeight || img.height || 0;
          if (!nw || !nh) return;
          const fw = Math.max(1, Math.floor(nw / sheetMetrics.cols));
          const fh = Math.max(1, Math.floor(nh / sheetMetrics.rows));
          if (sheetCanvas.width !== fw || sheetCanvas.height !== fh) {
            sheetCanvas.width = fw;
            sheetCanvas.height = fh;
          }
          const idx = Math.max(0, Math.min(sheetMetrics.frameCount - 1, frameIdx));
          const col = idx % sheetMetrics.cols;
          const row = Math.floor(idx / sheetMetrics.cols);
          sheetCtx.clearRect(0, 0, fw, fh);
          sheetCtx.drawImage(img, col * fw, row * fh, fw, fh, 0, 0, fw, fh);
        };

        const tickSheet = now => {
          if (previewToken !== this._previewToken || !sheetCanvas || !mediaBox.contains(sheetCanvas)) return;
          if (!sheetPaused && sheetMetrics) {
            const elapsedSec = Math.max(0, (now - sheetStartAt) / 1000);
            const rawFrame = Math.floor(elapsedSec * sheetMetrics.fps);
            if (rawFrame >= sheetMetrics.frameCount) {
              if (this.loopPreview) {
                sheetStartAt = now;
                sheetPausedAtFrame = 0;
                drawSheetFrame(0);
              } else {
                sheetPausedAtFrame = sheetMetrics.frameCount - 1;
                drawSheetFrame(sheetPausedAtFrame);
                sheetPaused = true;
                this._syncPlayToggleBtn(true);
              }
            } else {
              sheetPausedAtFrame = rawFrame;
              drawSheetFrame(rawFrame);
            }
          }
          if (!sheetPaused && typeof globalThis.requestAnimationFrame === "function") {
            this._previewRaf = globalThis.requestAnimationFrame(tickSheet);
          } else {
            this._previewRaf = 0;
          }
        };

        if (isSheet) {
          this._previewPlayCtrl = {
            syncSlot: nextSlot => {
              curSlot = nextSlot;
              sheetMetrics = resolveSpriteSheetMetrics(curSlot);
              sheetStartAt = performance.now();
              if (sheetPaused) drawSheetFrame(sheetPausedAtFrame);
            },
            setLoop: () => {
              if (this.loopPreview && sheetPaused) {
                sheetPaused = false;
                sheetStartAt = performance.now();
                this._syncPlayToggleBtn(false);
                if (!this._previewRaf && typeof globalThis.requestAnimationFrame === "function") {
                  this._previewRaf = globalThis.requestAnimationFrame(tickSheet);
                }
              }
            },
            togglePlay: () => {
              if (sheetPaused) {
                sheetPaused = false;
                const frameDurMs = 1000 / Math.max(1, sheetMetrics?.fps ?? 12);
                const startFrame = sheetPausedAtFrame >= (sheetMetrics?.frameCount ?? 1) - 1 ? 0 : sheetPausedAtFrame;
                sheetStartAt = performance.now() - startFrame * frameDurMs;
                this._syncPlayToggleBtn(false);
                if (!this._previewRaf && typeof globalThis.requestAnimationFrame === "function") {
                  this._previewRaf = globalThis.requestAnimationFrame(tickSheet);
                }
              } else {
                sheetPaused = true;
                this._syncPlayToggleBtn(true);
              }
            },
            replay: () => {
              sheetPaused = false;
              sheetPausedAtFrame = 0;
              sheetStartAt = performance.now();
              drawSheetFrame(0);
              this._syncPlayToggleBtn(false);
              if (!this._previewRaf && typeof globalThis.requestAnimationFrame === "function") {
                this._previewRaf = globalThis.requestAnimationFrame(tickSheet);
              }
            }
          };
        }

        img.addEventListener("load", () => {
          if (previewToken !== this._previewToken) return;
          if (!sheetCanvas && !mediaBox.contains(img)) return;
          if (sheetCanvas && !mediaBox.contains(sheetCanvas)) return;
          if (metaEl) {
            const tag = isSheet
              ? loc("XJZL.DioramaProps.ActionSprites.SheetTag", "雪碧图")
              : loc("XJZL.DioramaProps.ActionSprites.ImageTag", "图片");
            metaEl.textContent = `${img.naturalWidth || "?"} × ${img.naturalHeight || "?"} · ${tag}`;
          }
          if (sheetCanvas) {
            sheetStartAt = performance.now();
            drawSheetFrame(0);
            this._syncPlayToggleBtn(false);
            if (typeof globalThis.requestAnimationFrame === "function") {
              this._previewRaf = globalThis.requestAnimationFrame(tickSheet);
            }
          }
        });
        img.addEventListener("error", () => {
          if (previewToken !== this._previewToken) return;
          this._stopPreviewLoop();
          if (metaEl) metaEl.textContent = "加载失败";
          mediaBox.innerHTML = `<div class="xjzl-as-stage__error"><i class="fa-solid fa-triangle-exclamation"></i><span>${esc(loc("XJZL.DioramaProps.ActionSprites.PreviewError", "无法加载该媒体文件，请检查路径或格式。"))}</span></div>`;
        });
        img.src = src;
        mediaBox.replaceChildren(sheetCanvas ?? img);
      }
    }

    _setSavingState(saving) {
      this.saving = Boolean(saving);
      const root = this.element;
      if (!root) return;
      const shell = root.querySelector(".xjzl-as-shell") ?? root;
      shell.classList?.toggle?.("is-saving", this.saving);
      for (const el of root.querySelectorAll("input, button")) {
        el.disabled = this.saving || el.dataset?.permDisabled === "1";
      }
    }

    async _handleSave() {
      if (this.saving) return;

      const modesToSave = Object.entries(this.dirtyByMode)
        .filter(([m, dirty]) => dirty && this.drafts[m])
        .map(([m]) => m);

      if (modesToSave.length === 0) {
        await this.close();
        return;
      }

      this._setSavingState(true);
      let anySaved = false;
      try {
        for (const m of modesToSave) {
          const saved = await saveActionSpritesForMode(this.context, m, this.drafts[m], {
            includeSlots: Boolean(this.slotsDirtyByMode[m])
          });
          if (!saved) {
            throw new Error(`Action sprites update cancelled or rejected for mode "${m}"`);
          }
          this.dirtyByMode[m] = false;
          this.slotsDirtyByMode[m] = false;
          anySaved = true;
        }

        this.onSaved?.(this.mode, this.currentDraft());
        globalThis.ui?.notifications?.info?.(loc("XJZL.DioramaProps.ActionSprites.SavedNotice", "已保存 2.5D 战斗动作配置。"));
        await this.close();
      } catch (error) {
        if (anySaved) this.onSaved?.(this.mode, this.currentDraft());
        this._syncDirtyHint();
        console.warn(`${MODULE_ID} | 保存 2.5D 战斗动作配置失败。`, error);
        globalThis.ui?.notifications?.error?.(loc("XJZL.DioramaProps.ActionSprites.SaveError", "保存 2.5D 战斗动作配置失败。"));
      } finally {
        this._setSavingState(false);
      }
    }

    /** 关闭时暂停预览，保留当前画面直到窗口移除。 */
    async close(options) {
      this._stopPreviewLoop();
      const video = this.element?.querySelector?.("[data-preview-media] video");
      if (video) {
        try {
          video.pause?.();
        } catch {
          // 忽略关闭时暂停预览视频异常
        }
      }
      if (this.context?.targetKey && openConfigApps.get(this.context.targetKey) === this) {
        openConfigApps.delete(this.context.targetKey);
      }
      try {
        return await super.close(options);
      } finally {
        if (video) {
          try {
            video.pause?.();
            video.removeAttribute?.("src");
            video.load?.();
          } catch {
            // 忽略关闭时媒体清理异常
          }
        }
      }
    }
  };

  return ActionSpriteAppClass;
}

/** 打开独立的 2.5D 战斗动作立牌配置与实时预览窗口。 */
export function openActionSpriteConfigWindow({
  context,
  initialMode = null,
  initialSlot = null,
  idlePreviewSrc = "",
  rutzPanel = null,
  onSaved = null
} = {}) {
  if (!context) return null;
  const AppClass = getActionSpriteAppClass();
  if (!AppClass) return null;

  const existing = openConfigApps.get(context.targetKey);
  if (existing && (existing.rendered === true || existing.element?.isConnected)) {
    existing.updateSession({
      context,
      mode: initialMode,
      initialSlot,
      idlePreviewSrc,
      rutzPanel,
      onSaved
    });
    existing.bringToFront?.();
    return existing;
  }

  const app = new AppClass({
    context,
    initialMode,
    initialSlot,
    idlePreviewSrc,
    rutzPanel,
    onSaved
  });
  openConfigApps.set(context.targetKey, app);
  app.render(true);
  return app;
}

function mountActionSpriteSection(app, root, { allowFallback = false } = {}) {
  const context = resolveActionSpriteTargetContext(app);
  if (!context || !root) return false;

  const rutzPanel = root.querySelector(`.tab.rdio-sprite-tab[data-tab="rdioSprite"]`);
  if (!rutzPanel && !allowFallback) return false;

  const existing = root.querySelector(`[${INSTALLED_ATTR}="1"]`);
  if (rutzPanel) {
    if (existing && rutzPanel.contains(existing)) {
      existing._xjzlRefreshSummary?.();
      return true;
    }
    existing?.remove();
  } else if (existing) {
    existing._xjzlRefreshSummary?.();
    return true;
  }

  const activeMode = () => {
    if (!context.placed) return "proto";
    if (rutzPanel && context.baseActor && isActorOwnershipSelected(rutzPanel)) return "actor";
    return "token";
  };

  const section = globalThis.document.createElement("section");
  section.setAttribute(INSTALLED_ATTR, "1");
  section.className = rutzPanel
    ? "xjzl-action-sprites-section"
    : "xjzl-action-sprites-section xjzl-action-sprites-fallback";

  const refreshSummary = () => {
    const mode = activeMode();
    const sprites = readActionSpritesForMode(context, mode);
    const idleSrc = resolveIdleSrcForMode(context, mode, rutzPanel);
    section.innerHTML = buildEntrySectionHtml(context, mode, sprites, idleSrc);
    section._xjzlSummaryState = { mode, sprites, idleSrc };
  };
  section._xjzlRefreshSummary = refreshSummary;

  refreshSummary();

  if (rutzPanel) {
    rutzPanel.appendChild(section);
  } else {
    const form = root.tagName === "FORM" ? root : (root.querySelector("form") ?? root.querySelector(".window-content") ?? root);
    const footer = form.querySelector("footer, .sheet-footer, .form-footer");
    if (footer && footer.parentElement === form) footer.before(section);
    else form.appendChild(section);
  }

  // 阻止事件冒泡到 Rutz .rdio-sprite-tab，避免点击扩展按钮误触发 Rutz 待机立牌脏标记
  for (const evType of ["input", "change"]) {
    section.addEventListener(evType, ev => ev.stopPropagation());
  }

  section.addEventListener("click", event => {
    const openBtn = event.target.closest?.("[data-action-open]");
    const slotBtn = event.target.closest?.("[data-action-open-slot]");
    if (!openBtn && !slotBtn) return;

    event.preventDefault();
    event.stopPropagation();

    const mode = activeMode();
    const initialSlot = slotBtn?.dataset?.actionOpenSlot ?? null;
    const idlePreviewSrc = resolveIdleSrcForMode(context, mode, rutzPanel);
    openActionSpriteConfigWindow({
      context,
      initialMode: mode,
      initialSlot,
      idlePreviewSrc,
      rutzPanel,
      onSaved: () => {
        if (section.isConnected) refreshSummary();
      }
    });
  });

  if (rutzPanel && context.placed && context.baseActor) {
    rutzPanel.addEventListener("click", event => {
      const targetBtn = event.target.closest?.("[data-target]");
      if (!targetBtn || targetBtn.disabled) return;
      globalThis.queueMicrotask?.(() => {
        if (section.isConnected) refreshSummary();
      });
    });
  }

  return true;
}

function handleRenderTokenConfig(app, html) {
  if (!globalThis.game?.modules?.get?.(RUTZ_MODULE_ID)?.active) return;
  const root = html instanceof HTMLElement ? html : (html?.[0] ?? app?.element);
  if (!root) return;

  if (mountActionSpriteSection(app, root, { allowFallback: false })) return;

  // 若本模组先于 Rutz 收到同轮渲染钩子，等待本轮钩子与微任务结束再优先挂入 Rutz 标签页，确认缺失才降级
  const scheduleFallbackCheck = () => {
    if (!root.isConnected) return;
    if (mountActionSpriteSection(app, root, { allowFallback: false })) return;
    if (typeof globalThis.setTimeout === "function") {
      globalThis.setTimeout(() => {
        if (root.isConnected) mountActionSpriteSection(app, root, { allowFallback: true });
      }, 30);
    } else {
      mountActionSpriteSection(app, root, { allowFallback: true });
    }
  };
  if (typeof globalThis.queueMicrotask === "function") {
    globalThis.queueMicrotask(scheduleFallbackCheck);
  } else {
    scheduleFallbackCheck();
  }
}

/** 注册 Token / 原型 Token 配置窗中的 2.5D 战斗动作扩展入口 UI。 */
export function installActionSpriteConfigTab() {
  if (installed || typeof globalThis.Hooks?.on !== "function") return false;
  installed = true;
  for (const hookName of ["renderTokenConfig", "renderPrototypeTokenConfig", "renderTokenApplication"]) {
    globalThis.Hooks.on(hookName, handleRenderTokenConfig);
  }
  return true;
}
