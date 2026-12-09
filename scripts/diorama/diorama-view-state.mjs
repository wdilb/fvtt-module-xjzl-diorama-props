const RUTZ_MODULE_ID = "rutz-diorama";
const VISION_BLOCKED_CLASS = "xjzl-diorama-vision-blocked";
const guardedViews = new WeakMap();

/** 本模组支持的 Rutz Diorama 版本。 */
export const TARGET_RUTZ_VERSION = "3.0.0";

/** 判断已启用的 Rutz 是否符合目标版本。 */
export function isRutz3Compatible(module = globalThis.game?.modules?.get?.(RUTZ_MODULE_ID)) {
  return Boolean(module?.active && module.version === TARGET_RUTZ_VERSION);
}

/** 判断场景是否使用多个 Rutz 可切换楼层。 */
export function sceneHasMultipleLevels(scene) {
  const levels = scene?.levels;
  return (levels?.size ?? levels?.contents?.length ?? levels?.length ?? 0) > 1;
}

/** 仅在 Rutz 地图标识与当前场景及楼层一致时允许进行 2.5D 交互。 */
export function placementMapIsReady(view, sceneId, levelId, scene) {
  if (!sceneId) return false;
  const mapLevelId = sceneHasMultipleLevels(scene) ? levelId : null;
  return view?._historyKey === `${sceneId}|${mapLevelId ?? ""}`;
}

function rutzSeesAll() {
  const game = globalThis.game;
  if (!game?.user?.isGM) return false;

  const rutzSettings = game.settings?.settings;
  if (rutzSettings?.has?.(`${RUTZ_MODULE_ID}.gmSeeAll`) && game.settings.get(RUTZ_MODULE_ID, "gmSeeAll")) return true;

  const controls = globalThis.ui?.controls?.controls;
  const groups = Array.isArray(controls) ? controls : Object.values(controls ?? {});
  for (const group of groups) {
    const tools = Array.isArray(group?.tools) ? group.tools : Object.values(group?.tools ?? {});
    if (tools.some((tool) => tool?.toggle && /gm.?vision/i.test(`${tool.name ?? ""} ${tool.title ?? ""}`) && tool.active)) return true;
  }

  const gmVisionSetting = "gm-vision.active";
  if (game.modules?.get?.("gm-vision")?.active && rutzSettings?.has?.(gmVisionSetting)) {
    return Boolean(game.settings.get("gm-vision", "active"));
  }
  return false;
}

/** 与 Rutz sightmap 使用相同条件判断视野贴图是否可用于绘制。 */
function hasVisionSource() {
  const sources = globalThis.canvas?.effects?.visionSources;
  const list = typeof sources?.values === "function" ? [...sources.values()] : Array.isArray(sources) ? sources : [];
  return list.some((source) => {
    const shape = source?.los ?? source?.shape;
    const points = Array.isArray(shape) ? shape : shape?.points;
    return source?.active !== false && points?.length >= 6;
  });
}

const requiresTokenVision = () => globalThis.canvas?.visibility?.tokenVision === true;

function viewMapMatchesCanvas(view) {
  const scene = globalThis.canvas?.scene;
  if (!scene?.id) return false;
  return placementMapIsReady(view, scene.id, globalThis.canvas?.level?.id ?? null, scene);
}

/** 普通玩家缺少有效视野源时遮住 Rutz 场景，并在 Rutz 更新遮罩后恢复显示。 */
export function syncDioramaVisionGuard(view) {
  const { renderer, root } = view ?? {};
  if (globalThis.game?.user?.isGM !== false || !root || typeof renderer?.setVisionmap !== "function") return;

  const mapReady = viewMapMatchesCanvas(view);
  let state = guardedViews.get(view);
  if (!state) {
    state = { awaitingMap: !mapReady, awaitingVisionUpdate: false };
    const setVisionmap = renderer.setVisionmap;
    const render = renderer.render;
    const setMap = view.setMap;
    renderer.setVisionmap = function xjzlSetDioramaVisionmap(map, ...args) {
      const result = setVisionmap.call(this, map, ...args);
      const sourceAvailable = requiresTokenVision() && hasVisionSource();
      if (requiresTokenVision() && (!sourceAvailable || (!map && this.opts?.visionStyle !== "off"))) {
        state.awaitingVisionUpdate = true;
        root.classList.add(VISION_BLOCKED_CLASS);
      } else if (sourceAvailable && (map || this.opts?.visionStyle === "off")) {
        state.awaitingVisionUpdate = false;
      }
      return result;
    };
    if (typeof render === "function") {
      renderer.render = function xjzlRenderDiorama(...args) {
        const result = render.apply(this, args);
        const visionReady = !requiresTokenVision()
          || !state.awaitingVisionUpdate && hasVisionSource() && (this.visOn || this.opts?.visionStyle === "off");
        if (visionReady && viewMapMatchesCanvas(view)) {
          state.awaitingMap = false;
          root.classList.remove(VISION_BLOCKED_CLASS);
        }
        return result;
      };
    }
    if (typeof setMap === "function") {
      view.setMap = function xjzlSetDioramaMap(...args) {
        state.awaitingMap = true;
        state.awaitingVisionUpdate = requiresTokenVision();
        return setMap.apply(this, args);
      };
    }
    guardedViews.set(view, state);
  }

  if (!mapReady) {
    state.awaitingMap = true;
    state.awaitingVisionUpdate = requiresTokenVision();
    root.classList.add(VISION_BLOCKED_CLASS);
  } else if (requiresTokenVision() && !hasVisionSource()) {
    state.awaitingVisionUpdate = true;
    root.classList.add(VISION_BLOCKED_CLASS);
  } else if (!requiresTokenVision() && !state.awaitingMap) root.classList.remove(VISION_BLOCKED_CLASS);
}

/** 判断本帧能否安全采样 Rutz 视野图；玩家视野未就绪时延后绘制。 */
export function visionMode(renderer) {
  if (globalThis.canvas?.visibility?.tokenVision === false) return { active: false, waitForSource: false };
  if (renderer?.opts?.visionStyle === "off" || renderer?.visPaused) return { active: false, waitForSource: false };
  const active = typeof renderer?._visActive === "function"
    ? renderer._visActive()
    : Boolean(renderer?.visOn && !renderer?.visPaused);
  if (active) return { active: true, waitForSource: false };
  const seesAll = rutzSeesAll();
  const gmWithoutVisionSource = globalThis.game?.user?.isGM && !hasVisionSource();
  return { active: false, waitForSource: !(seesAll || gmWithoutVisionSource) };
}
