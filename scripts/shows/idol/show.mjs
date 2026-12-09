import { RUTZ_MODULE_ID } from "../../props/props-data.mjs";
import { isRutz3Compatible, placementMapIsReady, sceneHasMultipleLevels } from "../../diorama/diorama-view-state.mjs";
import { drawIdolLights, IDOL_SHOW_DURATION, IDOL_LIGHT_CUES } from "./effects.mjs";
import { registerDioramaShowPanel } from "../panel.mjs";

const DIRECTOR_ID = "rutz-director";
const CUE_ID = "xjzl-idol-show";
let getDirectorState;
let showPanel;

function currentMap(view) {
  const scene = canvas?.scene;
  const levelId = canvas?.level?.id ?? null;
  if (!canvas?.ready || !placementMapIsReady(view, scene?.id, levelId, scene)) return null;
  return { sceneId: scene.id, levelId: sceneHasMultipleLevels(scene) ? levelId : null };
}

// 立牌布局反映客户端实际绘制的 Token 及其楼层和高度。
function visibleStandee(view, id) {
  if (!game.user.isGM && !canvas.tokens?.get(id)?.isVisible) return null;
  const layout = view.renderer?._layoutOf?.(id);
  if (!layout || layout.t.sensed || layout.t.memory || (layout.t.alpha ?? 1) <= 0) return null;
  return layout;
}

function buildCue(map, renderer, layout) {
  const { t, base, w } = layout;
  const height = (layout.hDraw ?? layout.h) / (renderer.standeeStretch?.() || 1);
  const aspect = renderer.canvas.clientWidth / Math.max(renderer.canvas.clientHeight, 1);
  const zoom = Math.max(2.15, height * 0.92, w / Math.max(0.5, aspect));
  const center = { x: base[0], y: base[1] + height * 0.54, z: base[2] };

  // 拉近、扫过舞台侧面，再从另一侧定格。回程由 Director 插值到原镜头。
  return {
    id: CUE_ID,
    ...map,
    focusTargetId: t.id,
    lockCamera: true,
    lockInput: true,
    hideUi: true,
    letterbox: 0.075,
    restoreCamera: true,
    restoreMs: 780,
    totalMs: IDOL_SHOW_DURATION,
    steps: [
      {
        at: 0, dur: 1050,
        camera: { ...center, zoom: zoom * 1.13, pitch: 36, yawDelta: -34, ease: "outCubic" },
        post: { tilt: 0.75, vig: 0.75 }
      },
      {
        at: 1050, dur: 5450,
        camera: { zoom, pitch: 26, yawDelta: 155, ease: "inOutSine" }
      },
      {
        at: 6500, dur: IDOL_SHOW_DURATION - 6500,
        camera: { zoom: zoom * 1.09, pitch: 34, yawDelta: 22, ease: "outCubic" }
      },
      ...IDOL_LIGHT_CUES.map(({ at, tint }, index) => ({
        at,
        dur: index === 0 ? 750 : 480,
        tokens: [{ tokenId: t.id, tint, ease: "inOutSine" }]
      }))
    ]
  };
}

async function playIdolShow(api) {
  const view = api.view;

  const tokens = canvas?.tokens?.controlled ?? [];
  if (tokens.length !== 1) {
    ui.notifications.warn("请先选中一个要登台的 Token。");
    return;
  }

  const map = currentMap(view);
  const token = tokens[0];
  const layout = map && !token.document.hidden && visibleStandee(view, token.id);
  if (!layout) {
    ui.notifications.warn("请选中当前战术视图中可见的 Token。");
    return;
  }
  const result = await game.rutzDirector.play(buildCue(map, view.renderer, layout), { sync: true });
  showPanel?.refresh();
  return result;
}

/** 在战术视图开启期间读取 Director 的演出状态，让灯光和镜头使用同一条时间轴。 */
function watchView(view, getState, onEnd) {
  let frame;
  let overlay;
  let context;
  let lastCueId = null;

  function removeOverlay() {
    overlay?.remove();
    overlay = context = null;
  }

  function tick(now) {
    if (!view.root?.isConnected) {
      removeOverlay();
      onEnd();
      return;
    }
    frame = requestAnimationFrame(tick);
    const active = getState(view)?.active;
    const cue = active?.cue;
    const currentCueId = cue?.id === CUE_ID ? CUE_ID : null;
    if (currentCueId !== lastCueId) {
      lastCueId = currentCueId;
      showPanel?.refresh();
    }
    const map = cue?.id === CUE_ID && currentMap(view);
    const elapsed = active ? now - active.startAt : 0;
    const layout = map && map.sceneId === cue.sceneId && map.levelId === cue.levelId
      && elapsed < IDOL_SHOW_DURATION && visibleStandee(view, cue.focusTargetId);
    if (!layout) {
      removeOverlay();
      return;
    }

    const renderer = view.renderer;
    const width = renderer.canvas.clientWidth;
    const height = renderer.canvas.clientHeight;
    const feet = renderer.project(layout.base);
    const head = renderer.project([layout.base[0], layout.base[1] + (layout.hDraw ?? layout.h), layout.base[2]]);
    if (!width || !height || !feet || !head) {
      removeOverlay();
      return;
    }

    if (!overlay) {
      overlay = document.createElement("canvas");
      overlay.className = "xjzl-idol-lights";
      overlay.setAttribute("aria-hidden", "true");
      // 保持效果覆盖战术画布，即使客户端仍缓存旧版样式清单。
      Object.assign(overlay.style, { position: "absolute", inset: "0", width: "100%", height: "100%", pointerEvents: "none" });
      context = overlay.getContext("2d");
      const stage = view.root.querySelector(":scope > .rd-stage");
      if (stage) stage.prepend(overlay);
      else {
        overlay.style.zIndex = "2";
        view.root.appendChild(overlay);
      }
    }
    if (!context) return;

    const scale = Math.min(globalThis.devicePixelRatio || 1, 1.5);
    const bufferWidth = Math.ceil(width * scale);
    const bufferHeight = Math.ceil(height * scale);
    if (overlay.width !== bufferWidth || overlay.height !== bufferHeight) {
      overlay.width = bufferWidth;
      overlay.height = bufferHeight;
    }
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, width, height);
    drawIdolLights(context, width, height, feet, head, elapsed);
  }

  frame = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(frame);
    removeOverlay();
  };
}

/** 仅在 Director 可用时注册 GM 按钮及客户端舞台灯光。 */
export function initDioramaIdolShow() {
  Hooks.once("ready", async () => {
    if (!game.modules.get(DIRECTOR_ID)?.active || !isRutz3Compatible()) return;
    try {
      // Director 通过宏 API 播放及同步，读取当前时间轴需要它的内部视图状态。
      ({ getDirectorState } = await import("../../../../rutz-director/scripts/director-engine.js"));
      const api = game.modules.get(RUTZ_MODULE_ID)?.api;
      if (!api || typeof getDirectorState !== "function" || typeof game.rutzDirector?.play !== "function") return;

      let watchedView;
      let stopWatching;
      function stop() {
        stopWatching?.();
        stopWatching = watchedView = null;
      }
      function start() {
        const view = api.view;
        if (!view?.root?.isConnected || view.paused || watchedView === view) return;
        stop();
        watchedView = view;
        stopWatching = watchView(view, getDirectorState, stop);
      }

      Hooks.on("rutzTurnMarkerPause", (source, paused) => {
        if (source !== RUTZ_MODULE_ID) return;
        if (paused) start();
        else {
          showPanel?.close();
          stop();
        }
      });
      Hooks.on("canvasReady", start);
      Hooks.on("canvasTearDown", () => {
        stop();
        const state = getDirectorState(api.view);
        if (state?.active?.cue?.id === CUE_ID) state.stop({ restoreCamera: true, restoreInstant: true });
      });
      start();

      if (!game.user.isGM) return;
      const shows = [{
        id: CUE_ID,
        name: "偶像演出",
        description: "柔光扫台 · 彗尾星尘 · 金箔谢幕",
        macro: 'await game.modules.get("xjzl-diorama-props").api.playIdolShow();',
        play: () => playIdolShow(api)
      }];
      const module = game.modules.get("xjzl-diorama-props");
      module.api = {
        ...(module.api ?? {}),
        playIdolShow: () => playIdolShow(api)
      };
      const currentShow = () => {
        const id = getDirectorState(api.view)?.active?.cue?.id;
        return shows.some((show) => show.id === id) ? id : null;
      };
      showPanel = registerDioramaShowPanel(api, shows, currentShow, () => {
        if (currentShow()) game.rutzDirector.stop({ sync: true, restoreCamera: true });
      });
    } catch (error) {
      console.warn("xjzl-diorama-props | 无法接入 Director 偶像演出", error);
    }
  });
}
