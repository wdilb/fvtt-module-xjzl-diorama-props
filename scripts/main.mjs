import { setPropState } from "./props/prop-motion.mjs";
import { checkRutzCompatibility, disableTile, enableTile, MODULE_ID, RUTZ_MODULE_ID } from "./props/props-data.mjs";
import { installDioramaAdapter, pickPlacementHit, pickPropSurface, requestDioramaFrame, restoreTileApiPicker } from "./props/diorama-adapter.mjs";
import { initDioramaCompat } from "./diorama/diorama-compat.mjs";
import { installActionSpriteConfigTab } from "./diorama/diorama-sprite-config.mjs";
import { isRutz3Compatible, syncDioramaVisionGuard } from "./diorama/diorama-view-state.mjs";
import { cancelPropPlacement, closePropBrowser, installPropBrowser, openPropBrowser } from "./props/prop-browser.mjs";
import { initDioramaIdolShow } from "./shows/idol/show.mjs";

Hooks.once("init", () => game.settings.register(MODULE_ID, "propAudio", {
  name:"宝箱与朱门开合音效", scope:"client", config:true, type:Boolean, default:true
}));

Hooks.once("init", () => game.settings.register(MODULE_ID, "particleQuality", {
  name:"局部环境粒子", scope:"client", config:true, type:Number, default:1,
  choices:{ 0:"关闭", 0.5:"减半", 1:"标准" },
  onChange:()=>requestDioramaFrame(canvas?.scene?.id)
}));

initDioramaCompat();
installActionSpriteConfigTab();
installPropBrowser(pickPropSurface, pickPlacementHit);
initDioramaIdolShow();

function currentView() {
  return game.modules?.get?.(RUTZ_MODULE_ID)?.api?.view ?? null;
}

function installCurrentView() {
  const view = currentView();
  if (!view) return;
  if (!checkRutzCompatibility().compatible) {
    cancelPropPlacement(view);
    restoreTileApiPicker();
    return;
  }
  syncDioramaVisionGuard(view);
  installDioramaAdapter(view);
}

/** 模组启动：注册世界预设和启停 API，并接入 Rutz 的立体道具面板与拾取器。 */
Hooks.on("rutzTurnMarkerPause", (source, paused) => {
  if (source !== RUTZ_MODULE_ID) return;
  if (paused) installCurrentView();
  else {
    const view = currentView();
    closePropBrowser(view);
  }
});

Hooks.on("canvasReady", installCurrentView);
Hooks.on("visibilityRefresh", () => {
  if (isRutz3Compatible()) syncDioramaVisionGuard(currentView());
});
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
      setPropState,
      disableTile,
      openPropBrowser,
      refresh: () => requestDioramaFrame(canvas?.scene?.id)
    };
  }
  queueMicrotask(installCurrentView);
  setTimeout(installCurrentView, 0);
});
