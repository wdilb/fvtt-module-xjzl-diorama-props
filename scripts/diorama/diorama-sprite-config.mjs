import { MODULE_ID } from "../props/props-data.mjs";
import {
  ACTION_SCALE_MAX,
  ACTION_SCALE_MIN,
  ACTION_SLOTS,
  clampActionScale,
  createEmptyActionSprites,
  normalizeActionSprites,
  readOwnActionSpritesRaw,
  resolveActionSpritesForDoc
} from "./diorama-action-sprites.mjs";

const RUTZ_MODULE_ID = "rutz-diorama";
const INSTALLED_ATTR = "data-xjzl-action-sprites";

let installed = false;

const SLOT_META = Object.freeze([
  {
    key: "attack",
    labelKey: "XJZL.DioramaProps.ActionSprites.Slots.Attack",
    fallbackLabel: "攻击动作"
  },
  {
    key: "cast",
    labelKey: "XJZL.DioramaProps.ActionSprites.Slots.Cast",
    fallbackLabel: "运功动作"
  },
  {
    key: "hit",
    labelKey: "XJZL.DioramaProps.ActionSprites.Slots.Hit",
    fallbackLabel: "受击动作"
  },
  {
    key: "ultimate",
    labelKey: "XJZL.DioramaProps.ActionSprites.Slots.Ultimate",
    fallbackLabel: "绝招演出"
  }
]);

function loc(key, fallback) {
  const value = globalThis.game?.i18n?.localize?.(key);
  return value && value !== key ? value : fallback;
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

function openMediaPicker(input) {
  const FP = globalThis.foundry?.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
  if (!FP) return;
  new FP({
    type: "imagevideo",
    current: input.value,
    callback: path => {
      input.value = path;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }).render(true);
}

function buildSectionHtml(sprites) {
  const title = loc("XJZL.DioramaProps.ActionSprites.Title", "侠界战斗动作（2.5D）");
  const hint = loc(
    "XJZL.DioramaProps.ActionSprites.Hint",
    "各槽位均可留空。支持透明 WebM、PNG 和静态 WebP。视频从头播放一次。"
  );
  const browseLabel = loc("XJZL.DioramaProps.ActionSprites.Browse", "选择文件");
  const clearLabel = loc("XJZL.DioramaProps.ActionSprites.Clear", "清空");
  const scaleLabel = loc("XJZL.DioramaProps.ActionSprites.Scale", "画面缩放");
  const placeholder = loc("XJZL.DioramaProps.ActionSprites.Placeholder", "可选：WebM 视频或静态立绘路径");

  const rowsHtml = SLOT_META.map(({ key, labelKey, fallbackLabel }) => {
    const slot = sprites.slots[key] ?? { src: "", scale: 1 };
    const pct = Math.round(clampActionScale(slot.scale) * 100);
    return `
      <div class="xjzl-action-slot" data-action-slot="${key}">
        <div class="xjzl-action-slot__header">
          <span class="xjzl-action-slot__label">${esc(loc(labelKey, fallbackLabel))}</span>
          <button type="button" class="xjzl-action-slot__clear" data-action-clear="${key}" data-tooltip="${esc(clearLabel)}" aria-label="${esc(clearLabel)}">
            <i class="fa-solid fa-xmark"></i> ${esc(clearLabel)}
          </button>
        </div>
        <div class="form-fields xjzl-action-slot__path">
          <input type="text"
            name="flags.${MODULE_ID}.actionSprites.slots.${key}.src"
            value="${esc(slot.src)}"
            placeholder="${esc(placeholder)}"
            data-action-src="${key}">
          <button type="button" class="icon fa-solid fa-file-import"
            data-action-pick="${key}"
            data-tooltip="${esc(browseLabel)}"
            aria-label="${esc(browseLabel)}"></button>
        </div>
        <div class="form-fields xjzl-action-slot__scale">
          <span class="xjzl-action-slot__scale-label">${esc(scaleLabel)}</span>
          <input type="range"
            name="flags.${MODULE_ID}.actionSprites.slots.${key}.scale"
            min="${ACTION_SCALE_MIN}"
            max="${ACTION_SCALE_MAX}"
            step="0.05"
            value="${clampActionScale(slot.scale)}"
            data-action-scale="${key}">
          <output class="xjzl-action-slot__scale-out" data-action-scale-out="${key}">${pct}%</output>
        </div>
      </div>
    `;
  }).join("");

  return `
    <div class="xjzl-action-sprites-section__head">
      <h4><i class="fa-solid fa-swords"></i> ${esc(title)}</h4>
      <p class="hint">${esc(hint)}</p>
    </div>
    <div class="xjzl-action-sprites-list">
      ${rowsHtml}
    </div>
    <input type="hidden" name="flags.${MODULE_ID}.actionSprites.version" value="1">
  `;
}

function readFormActionSprites(container) {
  const data = createEmptyActionSprites();
  for (const key of ACTION_SLOTS) {
    const srcEl = container.querySelector(`[data-action-src="${key}"]`);
    const scaleEl = container.querySelector(`[data-action-scale="${key}"]`);
    data.slots[key] = {
      src: String(srcEl?.value ?? "").trim(),
      scale: clampActionScale(scaleEl?.value)
    };
  }
  return normalizeActionSprites(data);
}

function setFormActionSprites(container, sprites) {
  const normalized = normalizeActionSprites(sprites);
  for (const key of ACTION_SLOTS) {
    const srcEl = container.querySelector(`[data-action-src="${key}"]`);
    const scaleEl = container.querySelector(`[data-action-scale="${key}"]`);
    const outEl = container.querySelector(`[data-action-scale-out="${key}"]`);
    const slot = normalized.slots[key];
    if (srcEl) srcEl.value = slot.src;
    if (scaleEl) scaleEl.value = String(slot.scale);
    if (outEl) outEl.textContent = `${Math.round(slot.scale * 100)}%`;
  }
}

function isActorOwnershipSelected(panel) {
  const ownBox = panel?.querySelector?.(`input[name="flags.${RUTZ_MODULE_ID}.spriteOwn"]`);
  if (ownBox) return !ownBox.checked;
  const actorBtn = panel?.querySelector?.('[data-target="actor"]');
  if (actorBtn) return actorBtn.classList.contains("on");
  return false;
}

function mountActionSpriteSection(app, root, { allowFallback = false } = {}) {
  const doc = app?.token ?? app?.document ?? null;
  if (!doc || !root) return false;

  const rutzPanel = root.querySelector(`.tab.rdio-sprite-tab[data-tab="rdioSprite"]`);
  if (!rutzPanel && !allowFallback) return false;
  const existing = root.querySelector(`[${INSTALLED_ATTR}="1"]`);
  if (rutzPanel) {
    if (existing && rutzPanel.contains(existing)) return true;
    existing?.remove();
  } else if (existing) {
    return true;
  }

  const placed = doc.documentName === "Token";
  const baseActor = placed
    ? ((doc.actorId && globalThis.game?.actors?.get?.(doc.actorId)) || doc.actor || null)
    : null;

  // 为“角色共享”与“仅此 Token”分别维护独立草稿与修改状态，切换归属时不串写或互相覆盖
  const drafts = {
    actor: placed && baseActor
      ? normalizeActionSprites(readOwnActionSpritesRaw(baseActor.prototypeToken))
      : createEmptyActionSprites(),
    token: normalizeActionSprites(readOwnActionSpritesRaw(doc))
  };
  const dirtyByMode = { actor: false, token: false };
  const activeMode = () => (rutzPanel && placed && baseActor && isActorOwnershipSelected(rutzPanel) ? "actor" : "token");

  const section = globalThis.document.createElement("section");
  section.setAttribute(INSTALLED_ATTR, "1");
  section.className = rutzPanel
    ? "xjzl-action-sprites-section"
    : "xjzl-action-sprites-section xjzl-action-sprites-fallback";
  // 初次填表直接使用当前归属自己的草稿，避免将共享配置误显示到“仅此 Token”表单中
  section.innerHTML = buildSectionHtml(drafts[activeMode()]);
  section._xjzlDraftState = { drafts, dirtyByMode };

  if (rutzPanel) {
    rutzPanel.appendChild(section);
  } else {
    const form = root.tagName === "FORM" ? root : (root.querySelector("form") ?? root.querySelector(".window-content") ?? root);
    const footer = form.querySelector("footer, .sheet-footer, .form-footer");
    if (footer && footer.parentElement === form) footer.before(section);
    else form.appendChild(section);
  }

  const captureCurrentDraft = () => {
    const mode = activeMode();
    drafts[mode] = readFormActionSprites(section);
    dirtyByMode[mode] = true;
  };

  section.addEventListener("click", event => {
    const pickBtn = event.target.closest?.("[data-action-pick]");
    if (pickBtn) {
      event.preventDefault();
      event.stopPropagation();
      const key = pickBtn.dataset.actionPick;
      const input = section.querySelector(`[data-action-src="${key}"]`);
      if (input) openMediaPicker(input);
      return;
    }
    const clearBtn = event.target.closest?.("[data-action-clear]");
    if (clearBtn) {
      event.preventDefault();
      event.stopPropagation();
      const key = clearBtn.dataset.actionClear;
      const srcEl = section.querySelector(`[data-action-src="${key}"]`);
      const scaleEl = section.querySelector(`[data-action-scale="${key}"]`);
      const outEl = section.querySelector(`[data-action-scale-out="${key}"]`);
      if (srcEl) srcEl.value = "";
      if (scaleEl) scaleEl.value = "1";
      if (outEl) outEl.textContent = "100%";
      captureCurrentDraft();
      srcEl?.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });

  // 阻止冒泡到 Rutz .rdio-sprite-tab，避免只改动作槽时误标记 Rutz 待机立牌为已修改并覆盖 spriteShared
  section.addEventListener("input", event => {
    event.stopPropagation();
    const scaleKey = event.target?.dataset?.actionScale;
    if (scaleKey) {
      const outEl = section.querySelector(`[data-action-scale-out="${scaleKey}"]`);
      if (outEl) {
        outEl.textContent = `${Math.round(clampActionScale(event.target.value) * 100)}%`;
      }
    }
    captureCurrentDraft();
  });

  section.addEventListener("change", event => {
    event.stopPropagation();
    captureCurrentDraft();
  });

  if (rutzPanel && placed && baseActor) {
    rutzPanel.addEventListener("click", event => {
      const targetBtn = event.target.closest?.("[data-target]");
      if (!targetBtn || targetBtn.disabled) return;
      globalThis.queueMicrotask?.(() => {
        const nextMode = activeMode();
        setFormActionSprites(section, drafts[nextMode]);
      });
    });
  }

  const form = section.closest("form");
  if (form && !form.dataset.xjzlActionSpritesSubmit) {
    form.dataset.xjzlActionSpritesSubmit = "1";
    form.addEventListener("submit", () => {
      const hostSection = form.querySelector(`[${INSTALLED_ATTR}="1"]`);
      if (!hostSection) return;

      const state = hostSection._xjzlDraftState;
      if (!state) return;
      const hostPanel = form.querySelector(`.tab.rdio-sprite-tab[data-tab="rdioSprite"]`);
      const mode = placed && baseActor && hostPanel && isActorOwnershipSelected(hostPanel) ? "actor" : "token";
      const disableFields = () => {
        const fields = [...hostSection.querySelectorAll(`[name^="flags.${MODULE_ID}.actionSprites."]`)];
        for (const el of fields) el.disabled = true;
        globalThis.setTimeout?.(() => {
          for (const el of fields) el.disabled = false;
        }, 0);
      };

      if (mode === "actor") {
        if (state.dirtyByMode.actor) {
          const payload = normalizeActionSprites(state.drafts.actor);
          baseActor.update({ [`prototypeToken.flags.${MODULE_ID}.actionSprites`]: payload })
            .catch(error => console.warn(`${MODULE_ID} | 保存角色共享战斗动作立牌失败。`, error));
        }
        // 与 Rutz sprite-tab 保持一致：角色共享模式下临时禁用表单控件，防止把共享草稿写入单 Token 覆盖
        disableFields();
      } else if (!state.dirtyByMode.token && !readOwnActionSpritesRaw(doc)) {
        // 无论是原型 Token 还是单 Token，未修改动作槽且自身原无配置时均不写入冗余空对象
        disableFields();
      }
    }, true);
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

/** 注册 Token / 原型 Token 配置窗中的 2.5D 战斗动作扩展槽位 UI。 */
export function installActionSpriteConfigTab() {
  if (installed || typeof globalThis.Hooks?.on !== "function") return false;
  installed = true;
  for (const hookName of ["renderTokenConfig", "renderPrototypeTokenConfig", "renderTokenApplication"]) {
    globalThis.Hooks.on(hookName, handleRenderTokenConfig);
  }
  return true;
}
