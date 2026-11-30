import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { applyAppearanceToTileTargets, BUILTIN_PRESETS, cancelPropPlacement, flattenNewPropFlags, mergeNewPropSubmission, openPropBrowser, placementCellBounds, placementLevelDefaults, placementMapIsReady } from "../scripts/prop-browser.mjs";
import { MODULE_ID, RUTZ_MODULE_ID, SUPPORTED_RUTZ_VERSION } from "../scripts/props-data.mjs";

async function withGlobalsAsync(values, callback) {
  const keys = Object.keys(values);
  const previous = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(values)) globalThis[key] = value;
  try {
    return await callback();
  } finally {
    for (const key of keys) {
      const descriptor = previous.get(key);
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
}

test("内置箱体预设带配套的 2D 顶视图和顶侧材质", () => {
  assert.equal(BUILTIN_PRESETS.length, 1);
  assert.match(BUILTIN_PRESETS[0].topView, /ironbound-crate-top\.svg$/);
  assert.match(BUILTIN_PRESETS[0].appearance.topTexture, /crate-top\.svg$/);
  assert.match(BUILTIN_PRESETS[0].appearance.sideTexture, /crate-side\.svg$/);
  for (const path of [
    "../resource/presets/ironbound-crate-top.svg",
    "../resource/materials/crate-top.svg",
    "../resource/materials/crate-side.svg"
  ]) {
    assert.match(readFileSync(new URL(path, import.meta.url), "utf8"), /<svg\b/);
  }
});

test("原生 TileConfig 新建提交桥只展开已启用图块的外观 flags", () => {
  const tile = {
    flags: {
      [MODULE_ID]: {
        version: 1,
        enabled: true,
        height: 0.9,
        _managedRutzDisplay: { wasSet: false, value: null, managedValue: "2d" }
      },
      [RUTZ_MODULE_ID]: { show: "2d" }
    }
  };
  const flags = flattenNewPropFlags(tile);
  assert.equal(flags[`flags.${MODULE_ID}.enabled`], true);
  assert.equal(flags[`flags.${MODULE_ID}._managedRutzDisplay.wasSet`], false);
  assert.equal(flags[`flags.${RUTZ_MODULE_ID}.show`], "2d");
  assert.deepEqual(flattenNewPropFlags({ flags: {} }), {});
  assert.equal(flattenNewPropFlags({ flags: { [MODULE_ID]: { version: 1, enabled: true } } })[`flags.${RUTZ_MODULE_ID}.show`], undefined);

  const formObject = { "texture.src": "worlds/campaign/maps/crate.webp" };
  mergeNewPropSubmission(formObject, tile);
  assert.equal(formObject[`flags.${MODULE_ID}.enabled`], true);
  assert.equal(formObject[`flags.${RUTZ_MODULE_ID}.show`], "2d");
  const chosenDisplay = { [`flags.${RUTZ_MODULE_ID}.show`]: "3d" };
  mergeNewPropSubmission(chosenDisplay, tile);
  assert.equal(chosenDisplay[`flags.${RUTZ_MODULE_ID}.show`], "3d");
});

test("新图块初值沿用 Rutz 的单楼层与多楼层标高基准", () => {
  const multiLevelScene = { levels: [{ id: "ground" }, { id: "upper" }] };
  const singleLevelScene = { levels: [{ id: "ground" }] };
  assert.deepEqual(placementLevelDefaults({ id: "upper", elevation: { bottom: 15 } }, multiLevelScene), {
    elevation: 15,
    levels: ["upper"]
  });
  assert.deepEqual(placementLevelDefaults({ id: "ground", elevation: { bottom: 15 } }, singleLevelScene), {
    elevation: 0,
    levels: ["ground"]
  });
  assert.deepEqual(placementLevelDefaults({ id: "ground", elevation: { bottom: -Infinity } }, multiLevelScene), {
    elevation: 0,
    levels: ["ground"]
  });
  assert.deepEqual(placementLevelDefaults(null), {});
});

test("摆放等待与当前场景和楼层匹配的 Rutz 地图标识", () => {
  const multiLevelScene = { levels: [{ id: "level-1" }, { id: "level-2" }] };
  const view = { _historyKey: "scene-1|level-1" };
  assert.equal(placementMapIsReady(view, "scene-1", "level-1", multiLevelScene), true);
  assert.equal(placementMapIsReady(view, "scene-1", "level-2", multiLevelScene), false);
  assert.equal(placementMapIsReady(view, "scene-2", "level-1", multiLevelScene), false);
  const singleLevelView = { _historyKey: "scene-1|" };
  assert.equal(placementMapIsReady(singleLevelView, "scene-1", "only-level", { levels: [{ id: "only-level" }] }), true);
});

test("拖拽范围按首尾格子包含计算，单击仍为单格", () => {
  assert.deepEqual(placementCellBounds({ col: 2, row: 3 }, { col: 4, row: 5 }), {
    left: 2, top: 3, width: 3, height: 3, right: 5, bottom: 6
  });
  assert.deepEqual(placementCellBounds({ col: 4, row: 5 }, { col: 2, row: 3 }), {
    left: 2, top: 3, width: 3, height: 3, right: 5, bottom: 6
  });
  assert.deepEqual(placementCellBounds({ col: 2, row: 3 }, { col: 2, row: 3 }), {
    left: 2, top: 3, width: 1, height: 1, right: 3, bottom: 4
  });
  assert.equal(placementCellBounds({ col: 2.5, row: 3 }, { col: 2, row: 3 }), null);
});

test("批量应用固定目标和外观快照，不受异步期间面板状态变化影响", async () => {
  let releaseFirst;
  let markFirstEntered;
  const firstEntered = new Promise((resolve) => { markFirstEntered = resolve; });
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
  const updates = [];
  const makeTile = (id) => ({
    id,
    documentName: "Tile",
    flags: {},
    async update(data) {
      updates.push({ id, data });
      if (id === "tile-a") {
        markFirstEntered();
        await firstGate;
      }
    }
  });
  const tileA = makeTile("tile-a");
  const tileB = makeTile("tile-b");
  const mutableTargets = [tileA, tileB];
  const operation = {
    targets: mutableTargets,
    appearance: { height: 1.25, topColor: "#abcdef" },
    enabled: true,
    reapplyRutz: false
  };
  const game = { modules: new Map([[RUTZ_MODULE_ID, { active: true, version: SUPPORTED_RUTZ_VERSION }]]) };

  await withGlobalsAsync({ game }, async () => {
    const pending = applyAppearanceToTileTargets(operation);
    await firstEntered;
    mutableTargets.splice(1, 1);
    operation.enabled = false;
    operation.appearance.height = 3.5;
    releaseFirst();
    const result = await pending;
    assert.deepEqual(result, { targetCount: 2, enabled: true, preservedRutzMode: false });
  });

  assert.deepEqual(updates.map(({ id }) => id), ["tile-a", "tile-b"]);
  for (const { data } of updates) {
    assert.equal(data[`flags.${MODULE_ID}`].enabled, true);
    assert.equal(data[`flags.${MODULE_ID}`].height, 1.25);
    assert.equal(data[`flags.${MODULE_ID}`].topColor, "#abcdef");
  }
});

test("面板重复提交锁、置顶和无效摆放点击拦截正确", async () => {
  let app;
  let frontCalls = 0;
  let releaseFirst;
  let markFirstEntered;
  const firstEntered = new Promise((resolve) => { markFirstEntered = resolve; });
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
  const updates = [];
  const makeTile = (id) => ({
    id,
    documentName: "Tile",
    flags: {},
    async update(data) {
      updates.push({ id, data });
      if (id === "tile-a") {
        markFirstEntered();
        await firstGate;
      }
    }
  });
  const tileA = makeTile("tile-a");
  const tileB = makeTile("tile-b");
  const controls = {
    enabled: { checked: true },
    reapplyRutz: { checked: false },
    height: { value: "0.9" },
    bevel: { value: "0.08" },
    topColor: { value: "#b7834d" },
    sideColor: { value: "#68452f" },
    topTexture: { value: "" },
    sideTexture: { value: "" }
  };
  const applyButton = {
    disabled: false,
    attributes: new Map(),
    setAttribute(name, value) { this.attributes.set(name, value); },
    removeAttribute(name) { this.attributes.delete(name); }
  };
  const element = {
    isConnected: true,
    classList: { add() {} },
    querySelector(selector) {
      const name = /name="([^"]+)"/.exec(selector)?.[1];
      if (name) return controls[name] ?? null;
      if (selector.includes('data-action="apply"')) return applyButton;
      return null;
    }
  };
  class ApplicationV2 {
    constructor() { app = this; this.element = element; this.rendered = false; }
    render() { this.rendered = true; return this; }
    async close() { this.rendered = false; await this._preClose({}); }
    bringToFront() { frontCalls++; }
    async _preClose() {}
  }
  const game = {
    user: { isGM: true },
    settings: { settings: new Map() },
    modules: new Map([[RUTZ_MODULE_ID, { active: true, version: SUPPORTED_RUTZ_VERSION }]])
  };
  const canvas = {
    scene: { id: "scene-1" },
    tiles: { controlled: [{ document: tileA }, { document: tileB }] }
  };
  const foundry = { applications: { api: { ApplicationV2, HandlebarsApplicationMixin: (Base) => Base } } };
  const ui = { notifications: { warn() {}, error() {} } };
  const windowListeners = new Map();
  const placementCanvas = {
    isConnected: true,
    contains(target) { return target === this; },
    getBoundingClientRect() { return { left: 100, top: 50 }; }
  };
  const viewRoot = { isConnected: true, append() {}, getBoundingClientRect() { return { left: 100, top: 50 }; } };
  let hitAt = () => ({ type: "token" });
  let groundHitAt = () => null;
  const groundPickOptions = [];
  const view = {
    root: viewRoot,
    canvas: placementCanvas,
    _historyKey: "scene-1|level-1",
    pickAt: (x, y) => hitAt(x, y),
    _xy: ({ clientX, clientY }) => [clientX - 100, clientY - 50],
    renderer: {
      groundAt: () => 0,
      project: ([x, , z]) => ({ x: x * 10, y: z * 10 }),
      pick: (x, y, options) => {
        groundPickOptions.push(options);
        return groundHitAt(x + 100, y + 50);
      }
    }
  };
  const domElements = [];
  const makeElement = () => {
    const element = {
      style: {},
      append() {},
      remove() { this.removed = true; },
      addEventListener() {},
      removeEventListener() {}
    };
    domElements.push(element);
    return element;
  };
  const document = { createElement: makeElement };
  const window = {
    innerWidth: 1600,
    addEventListener(type, listener) { windowListeners.set(type, listener); },
    removeEventListener(type) { windowListeners.delete(type); }
  };

  await withGlobalsAsync({ canvas, document, foundry, game, ui, window }, async () => {
    assert.equal(openPropBrowser(view), true);
    assert.equal(openPropBrowser(view), true);
    assert.equal(frontCalls, 1);
    const firstApply = app.apply();
    await firstEntered;
    assert.equal(applyingButtonDisabled(applyButton), true);
    controls.enabled.checked = false;
    app.readDraft();
    await app.apply();
    assert.equal(updates.length, 1);
    releaseFirst();
    await firstApply;
    assert.equal(applyButton.disabled, false);
    assert.equal(applyButton.attributes.has("aria-busy"), false);
    await app._preClose({});

    canvas.tiles.controlled = [];
    let previewData = null;
    canvas.tiles._createPreview = async (data) => { previewData = data; };
    canvas.scene.levels = [{ id: "level-1" }, { id: "level-2" }];
    canvas.level = { id: "level-1", elevation: { bottom: 0 } };
    canvas.dimensions = { size: 100, sceneX: 25, sceneY: 25 };
    controls.enabled.checked = true;
    assert.equal(openPropBrowser(view), true);
    await app.place();
    let prevented = false;
    let stopped = false;
    const event = {
      button: 0,
      target: placementCanvas,
      clientX: 40,
      clientY: 60,
      preventDefault() { prevented = true; },
      stopImmediatePropagation() { stopped = true; }
    };
    await windowListeners.get("pointerdown")(event);
    assert.equal(prevented, true);
    assert.equal(stopped, true);

    hitAt = (x, y) => {
      if (x === 40 && y === 60) return { type: "cell", col: 2, row: 3 };
      if (x === 41 && y === 60) return { type: "cell", col: 3, row: 3 };
      return { type: "token", id: "token-1" };
    };
    groundHitAt = (x, y) => x === 90 && y === 100
      ? { type: "cell", col: 4, row: 5 }
      : null;
    const pointerEvent = (type, x, y) => ({
      type,
      button: 0,
      pointerId: 12,
      target: placementCanvas,
      clientX: x,
      clientY: y,
      preventDefault() {},
      stopImmediatePropagation() {}
    });
    await windowListeners.get("pointerdown")(pointerEvent("pointerdown", 40, 60));
    await windowListeners.get("pointermove")(pointerEvent("pointermove", 90, 100));
    const rangeElement = domElements.find((entry) => entry.className === "xjzl-prop-placement-range");
    assert.equal(rangeElement.hidden, false);
    assert.match(rangeElement.style.clipPath, /^polygon\(/);
    await windowListeners.get("pointerup")(pointerEvent("pointerup", 90, 100));
    assert.equal(previewData.width, 300);
    assert.equal(previewData.height, 300);
    assert.equal(previewData.x, 350);
    assert.equal(previewData.y, 450);
    assert.deepEqual(previewData.levels, ["level-1"]);
    assert.equal(groundPickOptions.length, 2);
    assert.ok(groundPickOptions.every((options) => options.tokens === false && options.doors === false));
    assert.equal(windowListeners.has("pointerdown"), false);

    controls.enabled.checked = true;
    assert.equal(openPropBrowser(view), true);
    await app.place();
    await windowListeners.get("pointerdown")(pointerEvent("pointerdown", 40, 60));
    await windowListeners.get("pointerup")(pointerEvent("pointerup", 41, 60));
    assert.equal(previewData.width, 100);
    assert.equal(previewData.height, 100);
    assert.equal(previewData.x, 250);
    assert.equal(previewData.y, 350);
    assert.equal(groundPickOptions.length, 2);
    cancelPropPlacement(view);
  });

  assert.deepEqual(updates.map(({ id }) => id), ["tile-a", "tile-b"]);
  assert.ok(updates.every(({ data }) => data[`flags.${MODULE_ID}`]?.enabled === true));
});

function applyingButtonDisabled(button) {
  return button.disabled && button.attributes.get("aria-busy") === "true";
}
