import { MODULE_ID } from "../props/props-data.mjs";
import {
  ACTION_SCALE_MAX,
  ACTION_SCALE_MIN,
  ACTION_SLOTS,
  clampActionScale,
  createEmptyActionSprites,
  isVideoActionSrc,
  normalizeActionSprites,
  readOwnActionSpritesRaw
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
  return ACTION_SLOTS.every(key => (
    normalized.slots[key].src === payload.slots[key].src
    && normalized.slots[key].scale === payload.slots[key].scale
  ));
}

/** 读取指定模式（`actor` | `token` | `proto`）在文档上已保存的动作配置。 */
export function readActionSpritesForMode(context, mode) {
  if (!context) return createEmptyActionSprites();
  return normalizeActionSprites(readStoredRawForMode(context, mode));
}

/** 持久化保存指定模式的动作配置到 Actor 原型或单 Token 文档。 */
export async function saveActionSpritesForMode(context, mode, sprites) {
  if (!context) return false;
  const payload = normalizeActionSprites(sprites);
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

function resolveIdlePreviewSrc(context, rutzPanel = null) {
  const panelImg = rutzPanel?.querySelector?.('[data-sprite="img"]')?.value?.trim?.();
  if (panelImg) return panelImg;
  const rutzImg = context?.doc?.flags?.[RUTZ_MODULE_ID]?.sprite?.img;
  if (rutzImg) return String(rutzImg).trim();
  const protoRutzImg = context?.placed
    ? context?.baseActor?.prototypeToken?.flags?.[RUTZ_MODULE_ID]?.sprite?.img
    : "";
  if (protoRutzImg) return String(protoRutzImg).trim();
  const actorImg = context?.baseActor?.img;
  if (actorImg && !String(actorImg).includes("mystery-man")) return String(actorImg).trim();
  const texImg = context?.doc?.texture?.src;
  return texImg ? String(texImg).trim() : "";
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

function buildEntrySectionHtml(context, mode, sprites) {
  const title = loc("XJZL.DioramaProps.ActionSprites.Title", "侠界战斗动作（2.5D）");
  const openLabel = loc("XJZL.DioramaProps.ActionSprites.OpenConfig", "配置与预览");
  const emptySlotText = loc("XJZL.DioramaProps.ActionSprites.EmptySlot", "未设置");
  const count = countConfiguredSlots(sprites);
  const countText = count > 0
    ? loc("XJZL.DioramaProps.ActionSprites.ConfiguredCount", "已配置 {count}/4", { count })
    : loc("XJZL.DioramaProps.ActionSprites.EmptyCount", "未配置");
  const scopeText = scopeBadgeText(context, mode);

  const pillsHtml = ACTION_SLOT_META.map(({ key, shortKey, fallbackShort, icon }) => {
    const slot = sprites?.slots?.[key] ?? { src: "", scale: 1 };
    const configured = Boolean(slot.src);
    const isVideo = configured && isVideoActionSrc(slot.src);
    const pct = Math.round(clampActionScale(slot.scale) * 100);
    const basename = configured ? formatMediaBasename(slot.src) : emptySlotText;
    const scaleBadge = configured && pct !== 100 ? `<span class="xjzl-as-pill__scale">${pct}%</span>` : "";
    const kindIcon = configured
      ? `<i class="fa-solid ${isVideo ? "fa-film" : "fa-image"} xjzl-as-pill__kind"></i>`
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

    constructor({ context, initialMode, initialSlot = null, idlePreviewSrc = "", onSaved = null } = {}) {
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
      this.activeSlot = this._pickInitialSlot(initialSlot);
      this.loopPreview = true;
      this.showGhost = Boolean(idlePreviewSrc && !isVideoActionSrc(idlePreviewSrc));
      this.saving = false;
    }

    _pickInitialSlot(preferred) {
      if (preferred && ACTION_SLOTS.includes(preferred)) return preferred;
      const cur = this.currentDraft();
      const firstConfigured = ACTION_SLOTS.find(k => Boolean(cur.slots[k]?.src));
      return firstConfigured ?? "attack";
    }

    currentDraft() {
      return this.drafts[this.mode] ?? createEmptyActionSprites();
    }

    isAnyDirty() {
      return Object.values(this.dirtyByMode).some(Boolean);
    }

    updateSession({ context, mode, initialSlot, idlePreviewSrc, onSaved } = {}) {
      if (context) this.context = context;
      if (typeof onSaved === "function") this.onSaved = onSaved;
      if (typeof idlePreviewSrc === "string") {
        this.idlePreviewSrc = idlePreviewSrc;
        if (!idlePreviewSrc || isVideoActionSrc(idlePreviewSrc)) this.showGhost = false;
      }
      if (mode && this.drafts[mode] && !this.isAnyDirty()) {
        this.mode = mode;
      }
      if (initialSlot && ACTION_SLOTS.includes(initialSlot)) {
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
      const scaleLabel = loc("XJZL.DioramaProps.ActionSprites.Scale", "画面缩放");
      const resetScaleLabel = loc("XJZL.DioramaProps.ActionSprites.ResetScale", "重置为 100%");
      const placeholder = loc("XJZL.DioramaProps.ActionSprites.Placeholder", "可选：WebM 视频或静态立绘路径");
      const emptyTag = loc("XJZL.DioramaProps.ActionSprites.EmptySlot", "未设置");
      const videoTag = loc("XJZL.DioramaProps.ActionSprites.VideoTag", "视频");
      const imageTag = loc("XJZL.DioramaProps.ActionSprites.ImageTag", "图片");

      return ACTION_SLOT_META.map(({ key, labelKey, fallbackLabel, icon }) => {
        const slot = draft.slots[key] ?? { src: "", scale: 1 };
        const scale = clampActionScale(slot.scale);
        const pct = Math.round(scale * 100);
        const activeClass = this.activeSlot === key ? "is-active" : "";
        const configured = Boolean(slot.src);
        const isVideo = configured && isVideoActionSrc(slot.src);
        const tagClass = !configured ? "is-empty" : (isVideo ? "is-video" : "is-image");
        const tagText = !configured ? emptyTag : (isVideo ? videoTag : imageTag);

        return `
          <div class="xjzl-as-card ${activeClass} ${configured ? "is-configured" : ""}" data-slot-card="${key}">
            <div class="xjzl-as-card__head">
              <div class="xjzl-as-card__title">
                <i class="${icon}"></i>
                <span>${esc(loc(labelKey, fallbackLabel))}</span>
                <span class="xjzl-as-tag ${tagClass}" data-slot-tag="${key}">${esc(tagText)}</span>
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
          </div>
        `;
      }).join("");
    }

    async _renderHTML() {
      const hint = loc("XJZL.DioramaProps.ActionSprites.Hint", "各槽位均可留空。战斗中视频从头播放一次，PNG、GIF 和 WebP 按静态图片显示。");
      const scopeHint = this.context?.placed && this.context?.baseActor
        ? `<p class="xjzl-as-scope-note">${esc(loc("XJZL.DioramaProps.ActionSprites.ScopeHint", "这里选择保存位置。当前指示物的生效归属由「战棋」标签页的「应用于」设置决定。"))}</p>`
        : "";
      const previewTitle = loc("XJZL.DioramaProps.ActionSprites.PreviewTitle", "实时预览");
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
              <div class="xjzl-as-preview-bar">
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
            this.dirtyByMode[targetMode] = true;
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

        const clearBtn = ev.target.closest?.("[data-slot-clear]");
        if (clearBtn) {
          ev.preventDefault();
          const key = clearBtn.dataset.slotClear;
          this.activeSlot = key;
          this._updateSlotField(key, { src: "", scale: 1 });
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

        if (ev.target.closest?.("[data-preview-replay]")) {
          ev.preventDefault();
          this._replayActiveVideo();
          return;
        }

        if (ev.target.closest?.("[data-preview-loop]")) {
          ev.preventDefault();
          this.loopPreview = !this.loopPreview;
          const btn = root.querySelector("[data-preview-loop]");
          btn?.classList?.toggle("is-on", this.loopPreview);
          const video = root.querySelector("[data-preview-media] video");
          if (video) {
            video.loop = this.loopPreview;
            if (this.loopPreview && video.paused) video.play?.().catch?.(() => {});
          }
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
          this.dirtyByMode[this.mode] = true;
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
          this.dirtyByMode[this.mode] = true;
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
          this.dirtyByMode[this.mode] = true;
          this._syncSlotMetaDom(srcKey);
          this._syncActiveCardClass();
          this._syncDirtyHint();
          this._refreshPreviewStage();
        }
      });

      root.addEventListener("change", ev => {
        if (this.saving) return;
        const srcKey = ev.target?.dataset?.slotSrc;
        if (srcKey) {
          this.activeSlot = srcKey;
          this.currentDraft().slots[srcKey].src = String(ev.target.value ?? "").trim();
          this.dirtyByMode[this.mode] = true;
          this._syncSlotMetaDom(srcKey);
          this._syncActiveCardClass();
          this._syncDirtyHint();
          this._refreshPreviewStage();
        }
      });
    }

    _updateSlotField(key, patch, { markDirty = true } = {}) {
      const root = this.element;
      const slot = this.currentDraft().slots[key];
      if (!slot) return;
      if (typeof patch.src === "string") slot.src = patch.src.trim();
      if (patch.scale !== undefined) slot.scale = clampActionScale(patch.scale);
      if (markDirty) this.dirtyByMode[this.mode] = true;

      if (root) {
        const srcEl = root.querySelector(`[data-slot-src="${key}"]`);
        const scaleEl = root.querySelector(`[data-slot-scale="${key}"]`);
        const outEl = root.querySelector(`[data-slot-scale-out="${key}"]`);
        if (srcEl && typeof patch.src === "string") srcEl.value = slot.src;
        if (scaleEl && patch.scale !== undefined) scaleEl.value = String(slot.scale);
        if (outEl && patch.scale !== undefined) outEl.textContent = `${Math.round(slot.scale * 100)}%`;
      }
      this._syncSlotMetaDom(key);
      this._syncDirtyHint();
    }

    _syncSlotMetaDom(key) {
      const root = this.element;
      if (!root) return;
      const slot = this.currentDraft().slots[key];
      const card = root.querySelector(`[data-slot-card="${key}"]`);
      const tag = root.querySelector(`[data-slot-tag="${key}"]`);
      const configured = Boolean(slot?.src);
      const isVideo = configured && isVideoActionSrc(slot.src);
      card?.classList?.toggle("is-configured", configured);
      if (tag) {
        tag.className = `xjzl-as-tag ${!configured ? "is-empty" : (isVideo ? "is-video" : "is-image")}`;
        tag.textContent = !configured
          ? loc("XJZL.DioramaProps.ActionSprites.EmptySlot", "未设置")
          : (isVideo
            ? loc("XJZL.DioramaProps.ActionSprites.VideoTag", "视频")
            : loc("XJZL.DioramaProps.ActionSprites.ImageTag", "图片"));
      }
    }

    _syncSlotsDom() {
      const root = this.element;
      if (!root) return;
      const draft = this.currentDraft();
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
      const slot = this.currentDraft().slots[this.activeSlot];
      const scale = clampActionScale(slot?.scale);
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
        pill.textContent = `${loc("XJZL.DioramaProps.ActionSprites.Scale", "画面缩放")}：${Math.round(scale * 100)}%`;
      }
    }

    _replayActiveVideo() {
      const video = this.element?.querySelector?.("[data-preview-media] video");
      if (!video) return;
      try {
        video.currentTime = 0;
      } catch {
        // 忽略尚未加载完成时的 seek 限制
      }
      video.play?.().catch?.(() => {});
    }

    _refreshPreviewStage() {
      const root = this.element;
      if (!root) return;
      const metaEntry = ACTION_SLOT_META.find(m => m.key === this.activeSlot) ?? ACTION_SLOT_META[0];
      const slot = this.currentDraft().slots[this.activeSlot] ?? { src: "", scale: 1 };
      const src = String(slot.src ?? "").trim();
      const isVideo = Boolean(src) && isVideoActionSrc(src);

      const titleEl = root.querySelector("[data-preview-slot-name]");
      const fileEl = root.querySelector("[data-preview-file]");
      const metaEl = root.querySelector("[data-preview-meta]");
      const mediaBox = root.querySelector("[data-preview-media]");
      const replayBtn = root.querySelector("[data-preview-replay]");
      const loopBtn = root.querySelector("[data-preview-loop]");

      if (titleEl) {
        titleEl.textContent = `${loc(metaEntry.labelKey, metaEntry.fallbackLabel)} · ${loc("XJZL.DioramaProps.ActionSprites.PreviewTitle", "实时预览")}`;
      }
      if (fileEl) {
        fileEl.textContent = src ? formatMediaBasename(src) : "";
      }
      if (replayBtn) replayBtn.hidden = !isVideo;
      if (loopBtn) {
        loopBtn.hidden = !isVideo;
        loopBtn.classList.toggle("is-on", this.loopPreview);
      }

      this._syncPreviewScale();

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
        video.loop = this.loopPreview;
        video.playsInline = true;
        video.crossOrigin = "anonymous";
        video.addEventListener("loadeddata", () => {
          if (!mediaBox.contains(video)) return;
          const dur = Number.isFinite(video.duration) && video.duration > 0 ? ` · ${video.duration.toFixed(2)}s` : "";
          if (metaEl) {
            metaEl.textContent = `${video.videoWidth || "?"} × ${video.videoHeight || "?"}${dur} · ${loc("XJZL.DioramaProps.ActionSprites.VideoTag", "视频")}`;
          }
        });
        video.addEventListener("error", () => {
          if (!mediaBox.contains(video)) return;
          if (metaEl) metaEl.textContent = "加载失败";
          mediaBox.innerHTML = `<div class="xjzl-as-stage__error"><i class="fa-solid fa-triangle-exclamation"></i><span>${esc(loc("XJZL.DioramaProps.ActionSprites.PreviewError", "无法加载该媒体文件，请检查路径或格式。"))}</span></div>`;
        });
        video.src = src;
        mediaBox.replaceChildren(video);
        video.play?.().catch?.(() => {});
      } else {
        const img = globalThis.document.createElement("img");
        img.className = "xjzl-as-stage__asset";
        img.alt = "";
        img.addEventListener("load", () => {
          if (!mediaBox.contains(img)) return;
          if (metaEl) {
            metaEl.textContent = `${img.naturalWidth || "?"} × ${img.naturalHeight || "?"} · ${loc("XJZL.DioramaProps.ActionSprites.ImageTag", "图片")}`;
          }
        });
        img.addEventListener("error", () => {
          if (!mediaBox.contains(img)) return;
          if (metaEl) metaEl.textContent = "加载失败";
          mediaBox.innerHTML = `<div class="xjzl-as-stage__error"><i class="fa-solid fa-triangle-exclamation"></i><span>${esc(loc("XJZL.DioramaProps.ActionSprites.PreviewError", "无法加载该媒体文件，请检查路径或格式。"))}</span></div>`;
        });
        img.src = src;
        mediaBox.replaceChildren(img);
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
          const saved = await saveActionSpritesForMode(this.context, m, this.drafts[m]);
          if (!saved) {
            throw new Error(`Action sprites update cancelled or rejected for mode "${m}"`);
          }
          this.dirtyByMode[m] = false;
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
    section.innerHTML = buildEntrySectionHtml(context, mode, sprites);
    section._xjzlSummaryState = { mode, sprites };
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
    const idlePreviewSrc = resolveIdlePreviewSrc(context, rutzPanel);
    openActionSpriteConfigWindow({
      context,
      initialMode: mode,
      initialSlot,
      idlePreviewSrc,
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
