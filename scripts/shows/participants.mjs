import { placementMapIsReady, sceneHasMultipleLevels } from "../diorama/diorama-view-state.mjs";

/** 取得战术画布已载入的场景与楼层，供导演镜头核对。 */
export function currentMap(view) {
  const scene = canvas?.scene;
  const levelId = canvas?.level?.id ?? null;
  if (!canvas?.ready || !placementMapIsReady(view, scene?.id, levelId, scene)) return null;
  return { sceneId: scene.id, levelId: sceneHasMultipleLevels(scene) ? levelId : null };
}

/** 读取当前客户端绘制的可见立牌。隐藏、感知轮廓和视野记忆均不可作为取景对象。 */
export function visibleStandee(view, id) {
  const layout = view.renderer?._layoutOf?.(id);
  if (!layout || layout.t.sensed || layout.t.memory || (layout.t.alpha ?? 1) <= 0) return null;
  if (!game.user.isGM && !canvas.tokens?.get(id)?.isVisible) return null;
  return layout;
}
