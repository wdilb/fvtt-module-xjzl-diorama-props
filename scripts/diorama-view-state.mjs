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
