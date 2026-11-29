import { disableTile, enableTile, MODULE_ID, RUTZ_MODULE_ID } from "./props-data.mjs";
import { installDioramaAdapter, requestDioramaFrame } from "./diorama-adapter.mjs";

function currentView() {
  return game.modules?.get?.(RUTZ_MODULE_ID)?.api?.view ?? null;
}

function installCurrentView() {
  const view = currentView();
  if (view) installDioramaAdapter(view);
}

/** 模组初始化：注册阶段一图块 API，并在 Rutz 创建视图后安装实例级渲染适配。 */
Hooks.on("rutzTurnMarkerPause", (source, paused) => {
  if (source === RUTZ_MODULE_ID && paused) installCurrentView();
});

Hooks.on("canvasReady", installCurrentView);
for (const hook of ["createTile", "updateTile", "deleteTile"]) {
  Hooks.on(hook, (tile) => requestDioramaFrame(tile?.parent?.id));
}

Hooks.once("ready", () => {
  const module = game.modules?.get?.(MODULE_ID);
  if (module) {
    module.api = {
      ...(module.api ?? {}),
      enableTile,
      disableTile,
      refresh: () => requestDioramaFrame(canvas?.scene?.id)
    };
  }
  queueMicrotask(installCurrentView);
  setTimeout(installCurrentView, 0);
});
