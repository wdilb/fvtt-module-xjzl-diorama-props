import { disableTile, enableTile, MODULE_ID, RUTZ_MODULE_ID } from "./props-data.mjs";
import { installDioramaAdapter, requestDioramaFrame, restoreTileApiPicker } from "./diorama-adapter.mjs";
import { initDioramaCompat, installDioramaFootprintPickPatch, installDioramaRendererFxPatch } from "./diorama-compat.mjs";
import { cancelPropPlacement, installPropBrowser, openPropBrowser } from "./prop-browser.mjs";

initDioramaCompat();
installPropBrowser();

function currentView() {
  return game.modules?.get?.(RUTZ_MODULE_ID)?.api?.view ?? null;
}

function installCurrentView() {
  const view = currentView();
  if (!view) return;
  installDioramaAdapter(view);
  installDioramaFootprintPickPatch(view.renderer);
  installDioramaRendererFxPatch(view.renderer);
}

/** 模组启动：注册世界预设和启停 API，并接入 Rutz 的立体道具面板与拾取器。 */
Hooks.on("rutzTurnMarkerPause", (source, paused) => {
  if (source !== RUTZ_MODULE_ID) return;
  if (paused) installCurrentView();
  else {
    const view = currentView();
    queueMicrotask(() => {
      if (view && currentView() !== view) cancelPropPlacement(view);
    });
  }
});

Hooks.on("canvasReady", installCurrentView);
Hooks.on("canvasTearDown", restoreTileApiPicker);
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
      openPropBrowser,
      refresh: () => requestDioramaFrame(canvas?.scene?.id)
    };
  }
  queueMicrotask(installCurrentView);
  setTimeout(installCurrentView, 0);
});
