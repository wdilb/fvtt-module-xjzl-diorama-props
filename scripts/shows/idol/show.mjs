import { RUTZ_MODULE_ID } from "../../props/props-data.mjs";
import { isRutz3Compatible } from "../../diorama/diorama-view-state.mjs";
import { drawIdolLights, IDOL_SHOW_DURATION, IDOL_LIGHT_CUES } from "./effects.mjs";
import { registerDioramaShowPanel } from "../panel.mjs";
import { currentMap, visibleStandee } from "../participants.mjs";
import { installStandoffFraming, playStandoffShow, STANDOFF_ID } from "../standoff/show.mjs";
import { createStandoffEffects } from "../standoff/effects.mjs";

const DIRECTOR_ID = "rutz-director";
const CUE_ID = "xjzl-idol-show";
let getDirectorState;
let showPanel;

const isCustomShow = (id) => id === CUE_ID || id === STANDOFF_ID;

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

/** 在战术视图开启期间读取 Director 的时间轴，管理本地演出效果。 */
function watchView(view, getState, onEnd) {
  let frame;
  let overlay;
  let context;
  let lastCueId = null;
  const updateStandoffEffects = createStandoffEffects(view);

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
    const state = getState(view);
    const active = state?.active;
    const cue = active?.cue;
    const elapsed = active ? now - active.startAt : 0;
    const standoff = cue?.id === STANDOFF_ID;
    updateStandoffEffects(standoff && state.active === active ? elapsed : null);
    const id = state?.active?.cue?.id;
    const currentCueId = isCustomShow(id) ? id : null;
    if (currentCueId !== lastCueId) {
      lastCueId = currentCueId;
      showPanel?.refresh();
    }
    const map = cue?.id === CUE_ID && currentMap(view);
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
    updateStandoffEffects(null);
  };
}

/** 仅在 Director 可用时注册自定义演出面板和客户端效果。 */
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
        const state = getDirectorState(view);
        if (state) installStandoffFraming(view.renderer, () => getDirectorState(view));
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
        const state = getDirectorState(api.view);
        if (state?.active?.cue?.id === CUE_ID) state.stop({ restoreCamera: true, restoreInstant: true });
        stop();
      });
      start();

      if (!game.user.isGM) return;
      const shows = [{
        id: CUE_ID,
        name: "偶像演出",
        description: "柔光扫台 · 彗尾星尘 · 金箔谢幕",
        macro: 'await game.modules.get("xjzl-diorama-props").api.playIdolShow();',
        play: () => playIdolShow(api)
      }, {
        id: STANDOFF_ID,
        name: "武侠对峙",
        description: "冷影暖光 · 逐步收紧的单人正反打 · 风尘",
        requiresTarget: true,
        macro: 'await game.modules.get("xjzl-diorama-props").api.playStandoffShow();',
        play: () => playStandoffShow(api.view)
      }];
      const module = game.modules.get("xjzl-diorama-props");
      module.api = {
        ...(module.api ?? {}),
        playIdolShow: () => playIdolShow(api),
        playStandoffShow: () => playStandoffShow(api.view)
      };
      const currentShow = () => {
        const id = getDirectorState(api.view)?.active?.cue?.id;
        return shows.some((show) => show.id === id) ? id : null;
      };
      showPanel = registerDioramaShowPanel(api, shows, currentShow, () => {
        if (currentShow()) game.rutzDirector.stop({ sync: true, restoreCamera: true });
      });
    } catch (error) {
      console.warn("xjzl-diorama-props | 无法接入 Director 自定义演出", error);
    }
  });
}
