import { MODULE_ID } from "../props/props-data.mjs";

const STAGE_BANNER_CLASS = "xjzl-diorama-ult-banner";
const STAGE_ACTIVE_CLASS = "xjzl-diorama-ult-banner--visible";

let activeStage = null;

function readTokenCellCenter(view, token) {
  const renderer = view?.renderer;
  const tokenId = String(token?.document?.id ?? token?.id ?? "");
  const layoutEntry = tokenId && typeof renderer?._layoutOf === "function"
    ? renderer._layoutOf(tokenId)
    : Array.isArray(renderer?._layout)
      ? renderer._layout.find(item => String(item?.t?.id ?? "") === tokenId)
      : null;

  if (layoutEntry && Array.isArray(layoutEntry.base) && layoutEntry.base.length >= 3) {
    const x = Number(layoutEntry.base[0]);
    const z = Number(layoutEntry.base[2]);
    if (Number.isFinite(x) && Number.isFinite(z)) return { x, z };
  }

  const dims = globalThis.canvas?.dimensions;
  const size = Number(dims?.size) || 0;
  if (size > 0 && Number.isFinite(token?.center?.x) && Number.isFinite(token?.center?.y)) {
    const sceneX = Number(dims?.sceneX) || 0;
    const sceneY = Number(dims?.sceneY) || 0;
    return {
      x: (token.center.x - sceneX) / size,
      z: (token.center.y - sceneY) / size
    };
  }
  return null;
}

/**
 * 判断渲染器当前是否允许绝招舞台微调相机。
 * 遵循安全规则：`camLock`（玩家跟随 GM 镜头）或俯视模式不触碰相机。
 */
export function canAdjustUltimateCamera(renderer, { reduced = false } = {}) {
  if (reduced || !renderer?.camTarget) return false;
  if (renderer.camLock) return false;
  if (renderer.topDown || renderer.flatTokens === true) return false;
  const pitch = Number(renderer.cam?.pitch);
  if (Number.isFinite(pitch) && pitch >= 80) return false;
  return true;
}

function createStageBannerElement(root, actorName, moveName) {
  if (!root || typeof globalThis.document?.createElement !== "function") return null;
  for (const old of root.querySelectorAll?.(`.${STAGE_BANNER_CLASS}`) ?? []) {
    old.remove();
  }
  const el = globalThis.document.createElement("div");
  el.className = STAGE_BANNER_CLASS;
  el.setAttribute("aria-live", "polite");

  const actorEl = globalThis.document.createElement("div");
  actorEl.className = "xjzl-diorama-ult-banner__actor";
  actorEl.textContent = actorName || "";

  const moveEl = globalThis.document.createElement("div");
  moveEl.className = "xjzl-diorama-ult-banner__move";
  moveEl.textContent = moveName || "";

  el.append(actorEl, moveEl);
  root.appendChild(el);
  if (typeof globalThis.requestAnimationFrame === "function") {
    globalThis.requestAnimationFrame(() => {
      if (el.isConnected) el.classList.add(STAGE_ACTIVE_CLASS);
    });
  } else {
    el.classList.add(STAGE_ACTIVE_CLASS);
  }
  return el;
}

function attachCameraInteractionWatch(stage) {
  const canvasEl = stage?.view?.canvas;
  if (!canvasEl || typeof canvasEl.addEventListener !== "function") return () => {};
  const markInteracted = () => {
    if (activeStage === stage) stage.userInteracted = true;
  };
  canvasEl.addEventListener("pointerdown", markInteracted, { capture: true, passive: true });
  canvasEl.addEventListener("wheel", markInteracted, { capture: true, passive: true });
  return () => {
    canvasEl.removeEventListener("pointerdown", markInteracted, { capture: true });
    canvasEl.removeEventListener("wheel", markInteracted, { capture: true });
  };
}

/**
 * 启动 2.5D 绝招轻量舞台：展示招式名无遮挡横幅，并在允许时将相机温和拉近施放者。
 */
export function startUltimateStage(view, { token, moveName = "", durationMs = 2000, reduced = false } = {}) {
  if (!view) return null;
  const renderer = view.renderer ?? null;
  const actorName = String(token?.name ?? token?.actor?.name ?? "").trim();
  const titleText = String(moveName || "").trim();

  // 若上一个舞台尚未结束，保留其未被打断的原始相机位置以便最终还原
  const prevSavedCamera = activeStage?.renderer === renderer && !activeStage.userInteracted
    ? activeStage.savedCamera
    : null;
  if (activeStage) {
    stopUltimateStage({ restoreCamera: false });
  }

  let savedCamera = prevSavedCamera;
  if (canAdjustUltimateCamera(renderer, { reduced })) {
    const camTarget = renderer.camTarget;
    if (!savedCamera) {
      savedCamera = {
        x: Number(camTarget.x),
        z: Number(camTarget.z),
        zoom: Number(camTarget.zoom)
      };
    }
    const center = readTokenCellCenter(view, token);
    if (center) {
      camTarget.x = center.x;
      camTarget.z = center.z;
    }
    const baseZoom = Number.isFinite(savedCamera.zoom) ? savedCamera.zoom : Number(camTarget.zoom);
    if (Number.isFinite(baseZoom) && baseZoom > 0) {
      camTarget.zoom = Math.min(baseZoom, Math.max(4.5, baseZoom * 0.76));
    }
    renderer._clampTarget?.();
    if (Number.isFinite(renderer.version)) renderer.version++;
    view._wakeAt = performance.now();
  }

  const bannerEl = createStageBannerElement(view.root, actorName, titleText);
  const stage = {
    view,
    renderer,
    savedCamera,
    userInteracted: false,
    bannerEl,
    timerId: 0,
    detachListeners: null
  };
  activeStage = stage;
  stage.detachListeners = attachCameraInteractionWatch(stage);

  const safeDuration = Math.max(400, Math.min(16000, Number(durationMs) || 2000));
  stage.timerId = globalThis.setTimeout?.(() => {
    stopUltimateStage({ restoreCamera: true, stage });
  }, safeDuration) ?? 0;

  return stage;
}

/** 同步延长/刷新已启动绝招舞台的持续时间（例如首次加载长视频获取元数据后）。 */
export function extendUltimateStageDuration(stage, durationMs) {
  if (!stage || activeStage !== stage) return false;
  if (stage.timerId) {
    globalThis.clearTimeout?.(stage.timerId);
    stage.timerId = 0;
  }
  const safeDuration = Math.max(400, Math.min(16000, Number(durationMs) || 2000));
  stage.timerId = globalThis.setTimeout?.(() => {
    stopUltimateStage({ restoreCamera: true, stage });
  }, safeDuration) ?? 0;
  return true;
}

/**
 * 结束绝招舞台：清理横幅 DOM 与计时器；若玩家期间未主动拖动视角，则平滑恢复原镜头。
 * 传入 `stage` 时仅关闭匹配实例，防止前序绝招收尾误关后续角色的舞台。
 */
export function stopUltimateStage({ restoreCamera = true, stage: expectedStage = null } = {}) {
  const stage = activeStage;
  if (!stage || (expectedStage && stage !== expectedStage)) return false;
  activeStage = null;

  if (stage.timerId) {
    globalThis.clearTimeout?.(stage.timerId);
    stage.timerId = 0;
  }
  try {
    stage.detachListeners?.();
  } catch (error) {
    console.warn(`${MODULE_ID} | 清理绝招舞台监听失败。`, error);
  }
  stage.bannerEl?.remove?.();

  const renderer = stage.renderer;
  const saved = stage.savedCamera;
  if (
    restoreCamera
    && saved
    && !stage.userInteracted
    && renderer?.camTarget
    && !renderer.camLock
    && !renderer.topDown
  ) {
    if (Number.isFinite(saved.x)) renderer.camTarget.x = saved.x;
    if (Number.isFinite(saved.z)) renderer.camTarget.z = saved.z;
    if (Number.isFinite(saved.zoom)) renderer.camTarget.zoom = saved.zoom;
    renderer._clampTarget?.();
    if (Number.isFinite(renderer.version)) renderer.version++;
    if (stage.view) stage.view._wakeAt = performance.now();
  }
  return true;
}

/** 供渲染循环判断绝招舞台是否仍在运行。 */
export function isUltimateStageActive() {
  return Boolean(activeStage);
}
