import assert from "node:assert/strict";
import { previewMenuModels } from "../scripts/props/prop-browser.mjs";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { applyAppearanceToTileTargets, BUILTIN_GROUPS, BUILTIN_PRESETS, buildPresetTileCreateData, cancelPropPlacement, defaultPlacementBounds, enforceManagedPropTileMode, flattenNewPropFlags, installPropBrowser, isPlacingProp, mergeNewPropSubmission, openPropBrowser, pickPlacementStart, placementCellBounds, placementGhostTile, placementLevelDefaults, placementMapIsReady } from "../scripts/props/prop-browser.mjs";
import { DEFAULT_APPEARANCE, isHouseShape, MANAGED_RUTZ_TILE_MODE, MODULE_ID, RUTZ_MODULE_ID, SUPPORTED_RUTZ_VERSION } from "../scripts/props/props-data.mjs";

function loadHandlebars() {
  const localRequire = createRequire(import.meta.url);
  try {
    return localRequire("handlebars");
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
    const appPath = process.env.FOUNDRY_APP_PATH
      ?? "D:/tools/fvtt/Foundry Virtual Tabletop V14/App/resources/app";
    const handlebarsPath = path.join(appPath, "node_modules/handlebars");
    return existsSync(handlebarsPath) ? createRequire(path.join(appPath, "package.json"))("handlebars") : null;
  }
}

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

test("模型菜单在确认后等待原生关闭再保存倾角，重新打开保留角度，取消不写入", async () => {
  const hooks = new Map();
  const flags = { tileMode: "model", model: "test.glb", show: "2d", roll: 90 };
  let panel, removed, writes = 0;
  const scene = {
    async updateEmbeddedDocuments(type, updates) {
      writes++;
      flags.tilt = updates[0][`flags.${RUTZ_MODULE_ID}.tilt`];
    }
  };
  const tile = { id: "model", parent: scene, x: 100, y: 200, elevation: -15, width: 150, height: 75, texture: { src: "top.png" }, flags: { [RUTZ_MODULE_ID]: flags } };
  const inputs = [];
  const win = new EventTarget();
  win.innerHeight = 900;
  await withGlobalsAsync({
    Hooks: { on: (key, fn) => hooks.set(key, fn), once() {} },
    game: { user: { isGM: true }, modules: { get: id => id === RUTZ_MODULE_ID ? { api: { viewFloor: () => ({ bottom: -10, levelId: "current" }) } } : null } },
    canvas: { scene: Object.assign(scene, { levels: { size: 2 } }), level: { id: "current", elevation: { bottom: -10 } }, tiles: { get: () => ({ visible: false }) },
      dimensions: { size: 100, sceneX: 30, sceneY: -20 } }, window: win,
    MutationObserver: class {
      constructor(fn) { removed = fn; }
      observe() {}
      disconnect() {}
    },
    document: {
      querySelector: () => panel,
      createElement: () => ({
        append() {}, querySelectorAll: () => [],
        querySelector() {
          const input = new EventTarget();
          Object.defineProperty(input, "valueAsNumber", { get() { return Number(this.value); } });
          inputs.push(input);
          return input;
        }
      })
    }
  }, async () => {
    installPropBrowser();
    for (const action of ["apply", "Enter", "Escape"]) {
      inputs.length = 0;
      hooks.get("rutzDioramaTileMenu")([tile]);
      const apply = new EventTarget();
      panel = Object.assign(new EventTarget(), {
        isConnected: true, getBoundingClientRect: () => ({ bottom: 400 }),
        querySelector: selector => selector.includes("go") ? apply : { after() {} }
      });
      await Promise.resolve();
      assert.equal(inputs[0].value, action === "apply" ? "0" : "30");
      inputs[0].value = action === "Escape" ? "90" : "30";
      inputs[1].value = action === "apply" ? "0" : "-15";
      const before = writes;
      const models = [{ id: tile.id, tilt: null, w: 1.5, h: .75, rot: 0, lift: 0 }, { id: "other" }];
      const click = dataset => {
        panel.closest = () => ({ dataset });
        panel.dispatchEvent(new Event("click"));
      };
      click({ z: "1" });
      click({ r: "90" });
      click({ v: "2d" });
      assert.deepEqual(previewMenuModels(models), [models[1]]);
      click({ v: "3d" });
      const enabledOnly3d = previewMenuModels([models[1]]);
      assert.equal(enabledOnly3d.length, 2);
      assert.equal(enabledOnly3d[1].src, "test.glb");
      assert.deepEqual([enabledOnly3d[1].x, enabledOnly3d[1].z], [1, 3],
        "补建模型使用 Rutz 对齐后的地图原点");
      assert.equal(enabledOnly3d[1].roll, 90, "补建时保留旧版侧转角");
      click({ v: "2d" });
      click({ v: "both" });
      canvas.tiles.get = () => ({ visible: true });
      click({ v: "both" });
      click({ m: "panel" });
      const boards = [];
      assert.deepEqual(previewMenuModels(models, boards), [models[1]]);
      assert.equal(boards[0].panel, Math.PI / 2);
      click({ m: "deck" });
      const deckPreview = previewMenuModels([models[1]]).find(model => model.id === tile.id);
      assert.equal(deckPreview.src, "deck:top.png");
      assert.equal(deckPreview.lift, -1.15, "平台标高保留当前楼层以下的负高度");
      tile.levels = new Set(["another"]);
      assert.deepEqual(previewMenuModels([models[1]]), [models[1]], "其他楼层的 GLB 不会补入当前预览");
      tile.levels = new Set(["current"]);
      click({ m: "model" });
      inputs[0].dispatchEvent(new Event("input"));
      const rendered = previewMenuModels([models[1]]);
      assert.deepEqual([rendered[1].w, rendered[1].h, rendered[1].rot], [2, 1, 90]);
      const existingRendered = previewMenuModels(models);
      assert.deepEqual([existingRendered[0].w, existingRendered[0].h, existingRendered[0].rot], [2, 1, 90]);
      assert.equal(previewMenuModels([{ ...models[0], w: 2, h: 1 }, models[1]])[0].w, 2,
        "原生菜单保存尺寸期间按目标宽高预览，不重复缩放");
      assert.deepEqual(rendered[1].tilt, [action === "Escape" ? 90 : 30, action === "apply" ? 0 : -15]);
      assert.equal(rendered[0], models[1]);
      assert.equal(models[0].tilt, null);
      assert.equal(writes, before);
      if (action === "apply") apply.dispatchEvent(new Event("click"));
      else win.dispatchEvent(Object.assign(new Event("keydown"), { key: action }));
      // 浏览器可在按钮监听器结束、原生面板收到冒泡事件之前执行微任务。
      await Promise.resolve();
      assert.equal(writes, before);
      panel.isConnected = false;
      removed();
      await Promise.resolve();
      assert.equal(previewMenuModels(models), models);
      assert.equal(writes, before + Number(action !== "Escape"));
    }
    assert.deepEqual(flags.tilt, { x: 30, z: -15 });
  });
});

test("立体道具关闭和最小化时，Foundry 的行内尺寸应能覆盖窗口上限", () => {
  const css = readFileSync(new URL("../styles/prop-browser.css", import.meta.url), "utf8");
  const rules = Array.from(css.matchAll(/\.application\.xjzl-prop-browser\s*\{([^}]*)\}/g), match => match[1]).join("\n");
  for (const dimension of ["max-width", "max-height"]) {
    assert.match(rules, new RegExp(`${dimension}\\s*:[^;]+;`));
    assert.doesNotMatch(rules, new RegExp(`${dimension}\\s*:[^;]*!\\s*important`, "i"));
  }
});

test("内置预设使用完整的原创图片，原有道具沿用默认尺寸和外观", () => {
  assert.equal(BUILTIN_PRESETS.length, 67);
  assert.equal(new Set(BUILTIN_PRESETS.map((preset) => preset.id)).size, BUILTIN_PRESETS.length);
  assert.ok(BUILTIN_PRESETS.every((preset) => !/[()（）]/.test(preset.name)));
  assert.equal(DEFAULT_APPEARANCE.height, 1);
  assert.equal(BUILTIN_PRESETS[0].name, "包铁木箱");
  assert.equal(BUILTIN_PRESETS[0].appearance.height, 1);
  assert.match(BUILTIN_PRESETS[0].topView, /ironbound-crate-top-view\.png$/);
  assert.match(BUILTIN_PRESETS[0].appearance.topTexture, /ironbound-crate-top\.png$/);
  assert.match(BUILTIN_PRESETS[0].appearance.sideTexture, /ironbound-crate-side\.png$/);
  assert.equal(BUILTIN_PRESETS[1].name, "封泥酒坛");
  assert.equal(BUILTIN_PRESETS[1].appearance.shape, "sealed-jar");
  assert.equal(BUILTIN_PRESETS[1].appearance.footprintScale, 0.72);
  assert.equal(BUILTIN_PRESETS[1].appearance.height, 0.81);
  assert.equal(BUILTIN_PRESETS[1].topViewScale, 0.83);
  assert.match(BUILTIN_PRESETS[1].topView, /sealed-wine-jar-top-view\.png$/);
  assert.match(BUILTIN_PRESETS[1].appearance.topTexture, /sealed-wine-jar-top\.png$/);
  assert.match(BUILTIN_PRESETS[1].appearance.sideTexture, /sealed-wine-jar-side\.png$/);
  assert.match(BUILTIN_PRESETS[1].glbAsset.src, /sealed-wine-jar\.glb$/);
  assert.deepEqual(BUILTIN_PRESETS[1].glbAsset.dimensions, { width: 0.72, depth: 0.72, height: 0.81 });
  assert.equal(BUILTIN_PRESETS[2].name, "雕花石棺");
  assert.equal(BUILTIN_PRESETS[2].appearance.shape, "stone-coffin");
  assert.equal(BUILTIN_PRESETS[2].appearance.height, 0.4);
  assert.equal(BUILTIN_PRESETS[2].appearance.modelAspectRatio, 2.4);
  assert.equal(BUILTIN_PRESETS[2].appearance.footprintScale, 1.8);
  assert.equal(BUILTIN_PRESETS[2].topViewScale, 2.16);
  assert.deepEqual(BUILTIN_PRESETS[2].footprint, { width: 2, depth: 1 });
  assert.match(BUILTIN_PRESETS[2].topView, /carved-stone-coffin-top-view\.png$/);
  assert.match(BUILTIN_PRESETS[2].appearance.topTexture, /carved-stone-coffin-top\.png$/);
  assert.match(BUILTIN_PRESETS[2].appearance.sideTexture, /carved-stone-coffin-side\.png$/);
  for (const id of ["wooden-square-table", "wooden-long-table", "wooden-stool", "wooden-long-bench", "rush-cushion", "bronze-censer"]) {
    const preset = BUILTIN_PRESETS.find(entry => entry.id === id);
    assert.ok(preset.glbAsset.src.endsWith(id + ".glb"));
    assert.equal(preset.catalogImage, preset.modelPreview);
    assert.equal(preset.preserveProgrammaticDraft, true);
  }
  assert.equal(BUILTIN_PRESETS[3].appearance.shape, "bamboo-planter");
  assert.equal(BUILTIN_PRESETS[3].appearance.height, 0.88);
  assert.equal(BUILTIN_PRESETS[4].appearance.shape, "stone-well");
  assert.deepEqual(BUILTIN_PRESETS[4].footprint, { width: 2, depth: 2 });
  assert.equal(BUILTIN_PRESETS[5].appearance.shape, "wooden-training-dummy");
  assert.equal(BUILTIN_PRESETS[5].appearance.height, 1.15);
  assert.equal(BUILTIN_PRESETS[6].appearance.shape, "mountain-pine");
  assert.equal(BUILTIN_PRESETS[7].appearance.shape, "mountain-boulder");
  assert.deepEqual(BUILTIN_PRESETS[7].footprint, { width: 2, depth: 1 });
  assert.deepEqual(BUILTIN_PRESETS.slice(8, 11).map(({ id }) => id),
    ["cherry-blossom-tree", "weeping-willow", "weathered-rock-cluster"]);

  assert.equal(BUILTIN_PRESETS[8].name, "樱花树2");
  assert.equal(BUILTIN_PRESETS[8].appearance.shape, "cherry-blossom-tree");
  assert.equal(BUILTIN_PRESETS.filter(p => p.name.includes("樱")).filter(p => !p.effect).length, 2);
  assert.match(BUILTIN_PRESETS.find(p => p.id === "sakura").glbAsset.src, /sakura\.glb$/);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  for (const [path, requiresAlpha] of [
    ["../resource/presets/ironbound-crate-top-view.png", true],
    ["../resource/materials/ironbound-crate-top.png", false],
    ["../resource/materials/ironbound-crate-side.png", false],
    ["../resource/presets/sealed-wine-jar-top-view.png", true],
    ["../resource/materials/sealed-wine-jar-top.png", false],
    ["../resource/materials/sealed-wine-jar-side.png", false],
    ["../resource/presets/carved-stone-coffin-top-view.png", true],
    ["../resource/materials/carved-stone-coffin-top.png", false],
    ["../resource/materials/carved-stone-coffin-side.png", false],
    ["../resource/presets/wooden-square-table-top-view.png", true],
    ["../resource/presets/wooden-stool-top-view.png", true],
    ["../resource/presets/bamboo-planter-top-view.png", true],
    ["../resource/presets/stone-well-top-view.png", true],
    ["../resource/presets/wooden-training-dummy-top-view.png", true],
    ["../resource/materials/terracotta-soil-top.png", false],
    ["../resource/materials/terracotta-pot-side.png", false],
    ["../resource/materials/old-well-stone-top.png", false],
    ["../resource/materials/old-well-stone-side.png", false],
    ["../resource/materials/training-wood-top.png", false],
    ["../resource/materials/training-wood-side.png", false],
    ...BUILTIN_PRESETS.slice(6).filter(({ appearance }) => !isHouseShape(appearance.shape)).flatMap(({ topView, appearance }) => {
      const paths = [[topView, true]];
      if (appearance !== DEFAULT_APPEARANCE) {
        paths.push([appearance.topTexture, false], [appearance.sideTexture, false]);
      }
      return paths.map(([path, alpha]) => [path.replace(`modules/${MODULE_ID}/`, "../"), alpha]);
    })
  ]) {
    const image = readFileSync(new URL(path, import.meta.url));
    assert.deepEqual(image.subarray(0, 8), signature);
    assert.equal(image.toString("ascii", 12, 16), "IHDR");
    assert.ok(image.readUInt32BE(16) >= 512 && image.readUInt32BE(20) >= 512);
    if (requiresAlpha) assert.equal(image[25], 6, "2D 顶视图必须包含 RGBA 透明通道");
  }
});

test("单体道具归入其他摆件，目录缩略图选择覆盖全部摆件", () => {
  for (const id of ["stone-lantern", "sealed-wine-jar"]) {
    const preset = BUILTIN_PRESETS.find((entry) => entry.id === id);
    const groups = BUILTIN_GROUPS.filter((group) => group.presets.includes(id));
    assert.equal(groups.length, 1);
    assert.equal(groups[0].id, "decor");
    assert.ok(preset.topView, `${preset.name} 应提供款式缩略图`);
  }
  assert.deepEqual(BUILTIN_GROUPS.find((group) => group.id === "decor").presets, [
    "ironbound-crate", "stone-well", "wooden-training-dummy", "carved-stone-coffin", "sealed-wine-jar", "stone-lantern", "seated-skeleton", "iron-cage", "lacquer-chest", "treasure-hoard"
  ]);
  assert.equal(BUILTIN_GROUPS.length, 8);
  assert.deepEqual(BUILTIN_GROUPS.flatMap(group => group.presets).sort(), BUILTIN_PRESETS.map(p => p.id).sort());
});

test("模板保留兼具 GLB 摆放与程序化外观的预设入口", (t) => {
  const Handlebars = loadHandlebars();
  if (!Handlebars) return t.skip("未找到 Handlebars；设置 FOUNDRY_APP_PATH 可使用 Foundry 自带版本");
  const template = Handlebars.compile(readFileSync(new URL("../templates/prop-browser.hbs", import.meta.url), "utf8"));
  const render = (values) => template({
    appearance: { height: 1, bevel: 0.05, topColor: "#aa9966", sideColor: "#665544", topTexture: "top.png", sideTexture: "side.png", shape: "box" },
    groups: [], variants: [], customPresets: [], rockSizes: [],
    catalogName: "其他摆件", builtinCount: 1, previewName: "道具", previewTopView: "top.png",
    placementFootprint: "原生 GLB · 实体 1 × 1 格", compatible: true, canPlace: true,
    hasSelection: true, selectedCount: 1, canApply: true, ...values
  });

  for (const [id, name, shapeFlag] of [
    ["sealed-wine-jar", "封泥酒坛", "isSealedJar"],
    ["stone-lantern", "青石灯笼", "isStoneLantern"]
  ]) {
    const html = render({
      previewName: name, appearance: { height: 1, bevel: 0.05, topColor: "#aa9966", sideColor: "#665544", topTexture: "top.png", sideTexture: "side.png", shape: id },
      isNativeModelPreset: true, hasProceduralAppearance: true, nativeModelOnly: false,
      [shapeFlag]: true, canApply: true
    });
    assert.match(html, /材质与高度/);
    assert.match(html, /data-action="apply"/);
    assert.match(html, /data-action="place"/);
    assert.match(html, /data-action="savePreset"/);
    assert.match(html, /轮廓示意/);
    assert.doesNotMatch(html, /暂无立体预览/);
  }

  const nativeOnly = render({ isNativeModelPreset: true, hasProceduralAppearance: false, nativeModelOnly: true, canApply: false });
  assert.doesNotMatch(nativeOnly, /材质与高度|data-action="apply"|data-action="savePreset"/);
  assert.match(nativeOnly, /data-action="place"/);
  assert.match(nativeOnly, /暂无立体预览/);

  const nativeOnlyWithDraft = render({
    isNativeModelPreset: true, hasProceduralAppearance: false, nativeModelOnly: true,
    canApply: false, canReturnToProgrammaticDraft: true
  });
  assert.doesNotMatch(nativeOnlyWithDraft, /材质与高度|data-action="apply"|data-action="savePreset"/);
  assert.match(nativeOnlyWithDraft, /data-action="place"/);
  assert.match(nativeOnlyWithDraft, /data-action="returnToProgrammaticDraft"/);
});

test("通过 GLB 预设摆放原生模型 Tile，程序化预设仍写入原有外观 flags", () => {
  const scene = { levels: { size: 2 } };
  const level = { id: "upper-floor", elevation: { bottom: 15 } };
  for (const preset of BUILTIN_PRESETS.filter(entry => entry.glbAsset)) {
    const data = buildPresetTileCreateData({
      preset, appearance: preset.appearance, center: { x: 405, y: 275 }, gridSize: 100,
      bounds: { width: 1, height: 1 }, level, scene
    });
    assert.equal(data.texture.src, preset.topView);
    assert.equal(data.x, 405);
    assert.equal(data.y, 275);
    assert.equal(data.width, Math.round(100 * preset.glbAsset.dimensions.width));
    assert.equal(data.height, Math.round(100 * preset.glbAsset.dimensions.depth));
    assert.deepEqual(data.flags[RUTZ_MODULE_ID], {
      show: "3d", tileMode: "model", model: preset.glbAsset.src
    });
    assert.equal(data.flags[MODULE_ID], undefined, "GLB Tile 不应被程序化 Tile 接管");
    assert.deepEqual(data.levels, [level.id]);
    assert.equal(data.elevation, level.elevation.bottom);
  }

  const well = BUILTIN_PRESETS.find(({ id }) => id === "stone-well");
  const procedural = buildPresetTileCreateData({
    preset: well, appearance: well.appearance, center: { x: 300, y: 200 }, gridSize: 100,
    bounds: { width: 2, height: 2 }, level: null, scene: { levels: { size: 1 } }
  });
  assert.equal(procedural.width, 200);
  assert.equal(procedural.height, 200);
  assert.equal(procedural.flags[MODULE_ID].shape, "stone-well");
  assert.equal(procedural.flags[RUTZ_MODULE_ID].tileMode, MANAGED_RUTZ_TILE_MODE);
});

test("Rutz 3.0 渲染程序化道具 TileConfig 时不写入旧文档", async () => {
  const hookMap = new Map();
  let tileWrites = 0;
  const scheduledFrames = [];
  const oldAppearance = { version: 1, enabled: true, shape: "beveled-box", height: 0.78 };
  const tile = {
    documentName: "Tile",
    id: "old-prop",
    flags: {
      [MODULE_ID]: oldAppearance,
      [RUTZ_MODULE_ID]: { show: "2d", tileMode: "center" }
    },
    async update() { tileWrites++; }
  };
  let domMutations = 0;
  class FakeElement {
    querySelector(selector) {
      if (selector === ".xjzl-tile-effects") return this.effects;
      return selector === 'input[name="flags.rutz-diorama.deckThick"]' ? this.deck : null;
    }
    constructor() {
      this.classList = { add() { domMutations++; } };
      this.effects = {};
      this.style = {};
    }
  }
  class TileConfig {
    constructor() { this.document = tile; this.element = new FakeElement(); }
  }

  await withGlobalsAsync({
    game: {
      user: { isGM: true },
      modules: { get: id => id === RUTZ_MODULE_ID ? { active: true, version: "3.0.1" } : null },
      settings: { settings: new Map() }
    },
    Hooks: {
      on(name, callback) {
        if (!hookMap.has(name)) hookMap.set(name, []);
        hookMap.get(name).push(callback);
      },
      once(name, callback) {
        if (!hookMap.has(name)) hookMap.set(name, []);
        hookMap.get(name).push(callback);
      }
    },
    HTMLElement: FakeElement,
    requestAnimationFrame: callback => scheduledFrames.push(callback),
    ui: { notifications: { error() {}, warn() {} } }
  }, async () => {
    installPropBrowser();
    const config = new TileConfig();
    for (const callback of hookMap.get("renderTileConfig") ?? []) callback(config, config.element);
    config.element.deck = { step: "0.05", setAttribute(key, value) { this[key] = value; } };
    await Promise.resolve();
    assert.equal(config.element.deck.step, "any");
    assert.equal(domMutations, 1, "3.0 下受管 TileConfig 添加本模组样式标记");
    assert.equal(scheduledFrames.length, 1, "表单显示调整延后到渲染帧执行");

    const updateData = { [`flags.${RUTZ_MODULE_ID}.tileMode`]: "model" };
    for (const callback of hookMap.get("preUpdateTile") ?? []) callback(tile, updateData);
    assert.deepEqual(updateData, { [`flags.${RUTZ_MODULE_ID}.tileMode`]: "model" });

    assert.equal(tileWrites, 0);
    assert.deepEqual(tile.flags, {
      [MODULE_ID]: oldAppearance,
      [RUTZ_MODULE_ID]: { show: "2d", tileMode: "center" }
    }, "原有外观 flags 和 Rutz 显示配置应保持原样");
  });
});

test("房屋预设使用四象限墙面图集和透明预览，顶视图与模型比例一致", () => {
  const houses = BUILTIN_PRESETS.filter(({ appearance }) => isHouseShape(appearance.shape));
  assert.deepEqual(houses.map(({ footprint }) => footprint), [
    { width: 3, depth: 2 }, { width: 3, depth: 2 }, { width: 2, depth: 2 },
    { width: 3, depth: 2 }, { width: 2, depth: 2 }
  ]);
  for (const { topView, modelPreview, catalogImage, appearance } of houses) {
    assert.equal(topView, appearance.topTexture);
    for (const path of new Set([topView, appearance.sideTexture, modelPreview, catalogImage])) {
      const png = readFileSync(new URL(path.replace(`modules/${MODULE_ID}/`, "../"), import.meta.url));
      assert.equal(png.toString("ascii", 12, 16), "IHDR");
      assert.equal(png[25], path === appearance.sideTexture ? 2 : 6);
      assert.ok(png.readUInt32BE(16) >= 280 && png.readUInt32BE(20) >= 160);
      if (path === appearance.sideTexture) {
        assert.equal(png.readUInt32BE(16), 1024);
        assert.equal(png.readUInt32BE(20), 512);
      }
      if (path === topView) {
        assert.ok(Math.abs(png.readUInt32BE(16) / png.readUInt32BE(20) - appearance.modelAspectRatio) < 0.01);
      }
    }
  }
});

test("原生 TileConfig 新建提交桥只展开已启用图块的外观 flags", () => {
  const tile = {
    flags: {
      [MODULE_ID]: {
        version: 1,
        enabled: true,
        height: 0.9,
        _managedRutzDisplay: {
          wasSet: false,
          value: null,
          managedValue: "3d",
          tileModeWasSet: false,
          tileModeValue: null,
          managedTileMode: MANAGED_RUTZ_TILE_MODE
        }
      },
      [RUTZ_MODULE_ID]: { show: "3d", tileMode: MANAGED_RUTZ_TILE_MODE }
    }
  };
  const flags = flattenNewPropFlags(tile);
  assert.equal(flags[`flags.${MODULE_ID}.enabled`], true);
  assert.equal(flags[`flags.${MODULE_ID}._managedRutzDisplay.wasSet`], false);
  assert.equal(flags[`flags.${RUTZ_MODULE_ID}.show`], "3d");
  assert.equal(flags[`flags.${RUTZ_MODULE_ID}.tileMode`], MANAGED_RUTZ_TILE_MODE);
  assert.deepEqual(flattenNewPropFlags({ flags: {} }), {});
  assert.equal(flattenNewPropFlags({ flags: { [MODULE_ID]: { version: 1, enabled: true } } })[`flags.${RUTZ_MODULE_ID}.show`], undefined);

  const formObject = { "texture.src": "worlds/campaign/maps/crate.webp" };
  mergeNewPropSubmission(formObject, tile);
  assert.equal(formObject[`flags.${MODULE_ID}.enabled`], true);
  assert.equal(formObject[`flags.${RUTZ_MODULE_ID}.show`], "3d");
  const chosenDisplay = { [`flags.${RUTZ_MODULE_ID}.show`]: "2d" };
  mergeNewPropSubmission(chosenDisplay, tile);
  assert.equal(chosenDisplay[`flags.${RUTZ_MODULE_ID}.show`], "2d");
});

test("Rutz 3.0 快捷菜单不能将已接管道具切换到地面平铺", () => {
  const tile = { flags: { [MODULE_ID]: {
    version: 1, enabled: true, _managedRutzDisplay: { managedTileMode: MANAGED_RUTZ_TILE_MODE }
  } } };
  const menuUpdate = { [`flags.${RUTZ_MODULE_ID}.tileMode`]: "flat" };
  assert.equal(enforceManagedPropTileMode(tile, menuUpdate), true);
  assert.equal(menuUpdate[`flags.${RUTZ_MODULE_ID}.tileMode`], MANAGED_RUTZ_TILE_MODE);
  assert.equal(menuUpdate[`flags.${MODULE_ID}._managedRutzDisplay.managedTileMode`], MANAGED_RUTZ_TILE_MODE);

  const nestedUpdate = {
    flags: {
      [MODULE_ID]: { _managedRutzDisplay: { managedTileMode: "flat" } },
      [RUTZ_MODULE_ID]: { tileMode: "flat" }
    }
  };
  assert.equal(enforceManagedPropTileMode(tile, nestedUpdate), true);
  assert.equal(nestedUpdate.flags[RUTZ_MODULE_ID].tileMode, MANAGED_RUTZ_TILE_MODE);
  assert.equal(nestedUpdate.flags[MODULE_ID]._managedRutzDisplay.managedTileMode, MANAGED_RUTZ_TILE_MODE);

  const disableUpdate = {
    [`flags.-=${MODULE_ID}`]: null,
    [`flags.${RUTZ_MODULE_ID}.tileMode`]: "flat"
  };
  assert.equal(enforceManagedPropTileMode(tile, disableUpdate), false);
  assert.equal(disableUpdate[`flags.${RUTZ_MODULE_ID}.tileMode`], "flat");

  const normalUpdate = { [`flags.${RUTZ_MODULE_ID}.tileMode`]: "flat" };
  assert.equal(enforceManagedPropTileMode({ flags: {} }, normalUpdate), false);
  assert.equal(normalUpdate[`flags.${RUTZ_MODULE_ID}.tileMode`], "flat");

  const legacyTile = { flags: { [MODULE_ID]: { version: 1, enabled: true, height: 1 } } };
  const legacyUpdate = { [`flags.${RUTZ_MODULE_ID}.tileMode`]: "model" };
  assert.equal(enforceManagedPropTileMode(legacyTile, legacyUpdate), false,
    "尚未由新路径接管的旧图块保留历史模式");
  assert.equal(legacyUpdate[`flags.${RUTZ_MODULE_ID}.tileMode`], "model");
});

test("preUpdateTile 注册回调不会取消普通图块更新或道具停用", async () => {
  const handlers = new Map();
  const Hooks = {
    on(name, callback) {
      const callbacks = handlers.get(name) ?? [];
      callbacks.push(callback);
      handlers.set(name, callbacks);
    },
    once() {},
    call(name, ...args) {
      for (const callback of handlers.get(name) ?? []) if (callback(...args) === false) return false;
      return true;
    }
  };
  const ordinaryTile = { flags: {} };
  const managedTile = {
    flags: {
      [MODULE_ID]: { version: 1, enabled: true, _managedRutzDisplay: { managedTileMode: MANAGED_RUTZ_TILE_MODE } },
      [RUTZ_MODULE_ID]: { tileMode: MANAGED_RUTZ_TILE_MODE }
    }
  };
  await withGlobalsAsync({ Hooks }, async () => {
    installPropBrowser();
    assert.equal(Hooks.call("preUpdateTile", ordinaryTile, { x: 100 }), true);
    assert.equal(Hooks.call("preUpdateTile", managedTile, { [`flags.-=${MODULE_ID}`]: null }), true);
    const modeUpdate = { [`flags.${RUTZ_MODULE_ID}.tileMode`]: "flat" };
    assert.equal(Hooks.call("preUpdateTile", managedTile, modeUpdate), true);
    assert.equal(modeUpdate[`flags.${RUTZ_MODULE_ID}.tileMode`], MANAGED_RUTZ_TILE_MODE);
  });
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

test("道具起点关闭脚底 Token 回退，但保留原生命中选项", () => {
  let received;
  const view = {
    _xy: ({ clientX, clientY }) => [clientX + 1, clientY + 2],
    renderer: { pick: (x, y, options) => {
      received = { x, y, options };
      return { type: "cell", col: 3, row: 4 };
    } }
  };
  assert.deepEqual(pickPlacementStart(view, 100, 200), { type: "cell", col: 3, row: 4 });
  assert.deepEqual(received, {
    x: 101,
    y: 202,
    options: { doors: false, tokenFootprintFallback: false }
  });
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
  assert.deepEqual(defaultPlacementBounds({ col: 2, row: 3 }, BUILTIN_PRESETS[2]), {
    left: 2, top: 3, width: 2, height: 1, right: 4, bottom: 4
  });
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
    assert.deepEqual(result, { targetCount: 2, skippedCount: 0, enabled: true, preservedRutzMode: false });
  });

  assert.deepEqual(updates.map(({ id }) => id), ["tile-a", "tile-b"]);
  for (const { data } of updates) {
    assert.equal(data[`flags.${MODULE_ID}`].enabled, true);
    assert.equal(data[`flags.${MODULE_ID}`].height, 1.25);
    assert.equal(data[`flags.${MODULE_ID}`].topColor, "#abcdef");
  }
});

test("外观批量应用跳过原生 GLB、平台与 Rutz Props 图块", async () => {
  const updates = [];
  const makeTile = (id, flags = {}) => ({
    id, documentName: "Tile", flags,
    async update(data) { updates.push({ id, data }); }
  });
  const ordinary = makeTile("ordinary");
  const managed = makeTile("managed", { [MODULE_ID]: { version: 1, enabled: true } });
  const deck = makeTile("deck", { [RUTZ_MODULE_ID]: { tileMode: "deck" } });
  const nativeGlb = makeTile("native-glb", { [RUTZ_MODULE_ID]: { tileMode: "model", model: "worlds/test/model.glb" } });
  const rutzProp = makeTile("rutz-prop", {
    "rutz-tactics-props": { item: "chest" }, [RUTZ_MODULE_ID]: { tileMode: "flat" }
  });
  const rutzPropLite = makeTile("rutz-prop-lite", {
    "rutz-tactics-props-lite": { item: "barrel" }, [RUTZ_MODULE_ID]: { tileMode: "model", model: "worlds/test/barrel.glb" }
  });
  const game = { modules: new Map([[RUTZ_MODULE_ID, { active: true, version: SUPPORTED_RUTZ_VERSION }]]) };

  await withGlobalsAsync({ game }, async () => {
    const result = await applyAppearanceToTileTargets({
      targets: [ordinary, managed, deck, nativeGlb, rutzProp, rutzPropLite],
      appearance: { height: 1.2, topColor: "#abcdef" },
      enabled: true,
      reapplyRutz: false
    });
    assert.deepEqual(result, { targetCount: 2, skippedCount: 4, enabled: true, preservedRutzMode: false });
  });

  assert.deepEqual(updates.map(({ id }) => id), ["ordinary", "managed"]);
  assert.ok(updates.every(({ data }) => data[`flags.${RUTZ_MODULE_ID}.tileMode`] === MANAGED_RUTZ_TILE_MODE));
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
  tileA.name = "青石井口（第二批）";
  tileA.flags[MODULE_ID] = { version: 1, enabled: true, shape: "stone-well" };
  const controls = {
    enabled: { checked: true },
    reapplyRutz: { checked: false },
    shape: { value: "stone-well" },
    modelAspectRatio: { value: "1" },
    footprintScale: { value: "1" },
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
    static RENDER_STATES = { NONE: 0, RENDERING: 1, RENDERED: 2, CLOSING: -2, CLOSED: -1 };
    constructor() { app = this; this.element = element; this.rendered = false; this.state = ApplicationV2.RENDER_STATES.NONE; }
    render() {
      this.state = ApplicationV2.RENDER_STATES.RENDERING;
      this.rendered = true;
      this.state = ApplicationV2.RENDER_STATES.RENDERED;
      this.renderPromise = Promise.resolve(this);
      return this.renderPromise;
    }
    async close(options = {}) {
      await this.renderPromise;
      this.rendered = false;
      this.state = ApplicationV2.RENDER_STATES.CLOSING;
      await this._preClose(options);
      this.state = ApplicationV2.RENDER_STATES.CLOSED;
      this.lastCloseOptions = options;
    }
    bringToFront() { frontCalls++; }
    async _preClose() {}
    async _prepareContext() { return {}; }
  }
  const game = {
    user: { isGM: true },
    settings: { settings: new Map() },
    modules: new Map([[RUTZ_MODULE_ID, { active: true, version: SUPPORTED_RUTZ_VERSION }]])
  };
  let claimedKeyHandler = null;
  let releasedKeyClaims = 0;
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
  let groundHitAt = () => ({ type: "token", id: "token-1" });
  const groundPickOptions = [];
  const view = {
    root: viewRoot,
    canvas: placementCanvas,
    _historyKey: "scene-1|level-1",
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
  game.modules.get(RUTZ_MODULE_ID).api = {
    view,
    claimKeys(handler) {
      claimedKeyHandler = handler;
      return () => {
        if (claimedKeyHandler === handler) claimedKeyHandler = null;
        releasedKeyClaims++;
      };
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
    assert.ok(app.constructor.PARTS.browser.scrollable.includes(""), "窄窗口布局根节点应参与滚动位置恢复");
    assert.equal(openPropBrowser(view), true);
    assert.equal(frontCalls, 1);
    assert.equal((await app._prepareContext({})).previewName, "青石井口");
    assert.equal(tileA.name, "青石井口（第二批）");
    const originalDraft = app.draft;
    const shapeControl = controls.shape;
    const enabledControl = controls.enabled;
    delete controls.shape;
    delete controls.enabled;
    assert.equal(app.readDraft(), originalDraft, "表单缺失时沿用内存中的程序化外观草稿");
    assert.equal(app.enabled, true, "表单缺失不能把已有启用状态重置为关闭");
    controls.shape = shapeControl;
    controls.enabled = enabledControl;
    controls.height.value = "1.75";
    const firstApply = app.apply();
    await firstEntered;
    assert.equal(applyingButtonDisabled(applyButton), true);
    controls.height.value = "1.1";
    controls.enabled.checked = false;
    app.readDraft();
    await app.apply();
    assert.equal(updates.length, 1);
    app.choosePreset("builtin:tavern-table");
    assert.equal((await app._prepareContext({})).canReturnToProgrammaticDraft, true, "写入进行中改回表单值并切卡片仍应暂存");
    releaseFirst();
    await firstApply;
    assert.equal(updates[0].data[`flags.${MODULE_ID}`].height, 1.75, "异步应用仍写入启动时捕获的值");
    app.returnToProgrammaticDraft();
    assert.equal(app.selectedPresetKey, "", "应用期间返回到原选图块编辑状态");
    assert.equal((await app._prepareContext({})).appearance.height, 1.1, "应用期间的新表单值应能找回");
    assert.equal(app.enabled, false, "应用期间的新开关编辑继续保留");
    assert.equal(applyButton.disabled, false);
    assert.equal(applyButton.attributes.has("aria-busy"), false);
    const mainCloseOptions = {};
    await app._preClose(mainCloseOptions);
    assert.equal(mainCloseOptions.animate, undefined, "主面板应保留 Foundry 默认关闭动画");

    canvas.tiles.controlled = [];
    let previewData = null;
    canvas.tiles._createPreview = async (data) => { previewData = data; };
    canvas.scene.levels = [{ id: "level-1" }, { id: "level-2" }];
    canvas.level = { id: "level-1", elevation: { bottom: 0 } };
    canvas.dimensions = { size: 100, sceneX: 25, sceneY: 25 };
    controls.enabled.checked = true;
    assert.equal(openPropBrowser(view), true);
    await app.place();
    assert.equal(app.lastCloseOptions.animate, false, "启动摆放应跳过收缩动画");
    assert.equal(app.state, ApplicationV2.RENDER_STATES.CLOSED, "接管画布输入前应完成面板关闭");
    assert.equal(isPlacingProp(view), true);
    const escapeHandler = claimedKeyHandler;
    let escapePrevented = false;
    assert.equal(typeof escapeHandler, "function", "摆放会话通过 Rutz claimKeys 注册 Esc");
    assert.equal(escapeHandler({
      type: "keydown", key: "Escape", code: "Escape",
      preventDefault() { escapePrevented = true; }
    }), true, "Rutz 捕获器应独占消费摆放期间的 Esc");
    assert.equal(escapePrevented, true);
    assert.equal(isPlacingProp(view), false);
    assert.equal(claimedKeyHandler, null, "Esc 取消后注销按键声明");
    assert.equal(releasedKeyClaims, 1);
    assert.equal(windowListeners.has("pointerdown"), false);

    assert.equal(openPropBrowser(view), true);
    await app.place();
    const rightClick = {
      button: 2,
      target: placementCanvas,
      clientX: 40,
      clientY: 60,
      preventDefault() { this.prevented = true; },
      stopImmediatePropagation() { this.stopped = true; }
    };
    await windowListeners.get("pointerdown")(rightClick);
    assert.equal(rightClick.prevented, true);
    assert.equal(rightClick.stopped, true);
    assert.equal(windowListeners.has("pointerdown"), false, "右键取消后释放摆放监听");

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

    groundHitAt = (x, y) => {
      if (x === 40 && y === 60) return { type: "cell", col: 2, row: 3 };
      if (x === 41 && y === 60) return { type: "cell", col: 3, row: 3 };
      if (x === 90 && y === 100) return { type: "cell", col: 4, row: 5 };
      return { type: "token", id: "token-1" };
    };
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
    const ghostBounds = () => {
      const { x, y, width, height } = placementGhostTile(view);
      return [x, y, width, height];
    };
    let cameraFrame;
    window.requestAnimationFrame = callback => { cameraFrame = callback; return 1; };
    window.cancelAnimationFrame = () => { cameraFrame = null; };
    view.renderer._lastCam = { vp: [1, 0] };
    await windowListeners.get("pointermove")(pointerEvent("pointermove", 40, 60));
    assert.deepEqual(ghostBounds(), [350, 400, 300, 200]);
    const picks = groundPickOptions.length;
    cameraFrame();
    assert.equal(groundPickOptions.length, picks, "镜头静止时不重复拾取");
    const originalHit = groundHitAt;
    groundHitAt = () => ({ type: "cell", col: 4, row: 5 });
    view.renderer._lastCam = { vp: [1, 2] };
    cameraFrame();
    assert.deepEqual(ghostBounds(), [550, 600, 300, 200], "键盘平移后按原指针位置重新拾取");
    groundHitAt = originalHit;
    assert.equal(previewData, null);
    await windowListeners.get("pointerleave")(pointerEvent("pointerleave", 40, 60));
    assert.equal(cameraFrame, null);
    assert.equal(placementGhostTile(view), null);
    await windowListeners.get("pointerdown")(pointerEvent("pointerdown", 40, 60));
    groundHitAt = () => ({ type: "cell", col: 3, row: 5 });
    await windowListeners.get("pointermove")(pointerEvent("pointermove", 90, 100));
    assert.deepEqual(ghostBounds(), [350, 400, 300, 200]);
    groundHitAt = originalHit;
    view.renderer._lastCam = { vp: [1, 1] };
    cameraFrame();
    assert.deepEqual(ghostBounds(), [350, 400, 300, 200]);
    const rangeElement = domElements.filter((entry) => entry.className === "xjzl-prop-placement-range").at(-1);
    assert.equal(rangeElement.hidden, false);
    assert.match(rangeElement.style.clipPath, /^polygon\(/);
    await windowListeners.get("pointerup")(pointerEvent("pointerup", 90, 100));
    assert.equal(placementGhostTile(view), null);
    assert.equal(windowListeners.has("pointermove"), false);
    assert.equal(previewData.width, 300);
    assert.equal(previewData.height, 200);
    assert.equal(previewData.x, 350);
    assert.equal(previewData.y, 400);
    assert.deepEqual(previewData.levels, ["level-1"]);
    assert.ok(groundPickOptions.some(options => options.tokens === false && options.doors === false));
    const beforeClick = groundPickOptions.length;
    assert.equal(windowListeners.has("pointerdown"), false);

    controls.enabled.checked = true;
    assert.equal(openPropBrowser(view), true);
    await app.place();
    await windowListeners.get("pointerdown")(pointerEvent("pointerdown", 40, 60));
    await windowListeners.get("pointerup")(pointerEvent("pointerup", 41, 60));
    assert.equal(previewData.width, 300);
    assert.equal(previewData.height, 200);
    assert.equal(previewData.texture.fit, "contain");
    assert.equal(previewData.texture.scaleX, 1);
    assert.equal(previewData.flags[RUTZ_MODULE_ID].show, "3d");
    assert.equal(previewData.flags[RUTZ_MODULE_ID].tileMode, MANAGED_RUTZ_TILE_MODE);
    assert.equal(previewData.flags[MODULE_ID]._managedRutzDisplay.managedValue, "3d");
    assert.equal(previewData.x, 350);
    assert.equal(previewData.y, 400);
    assert.equal(groundPickOptions.length, beforeClick + 1);

    assert.equal(openPropBrowser(view), true);
    game.modules.get(RUTZ_MODULE_ID).api.surfaceSpot = () => ({ x:123, y:284, liftFt:7.5 });
    const floor = previewData.elevation;
    await app.place();
    await windowListeners.get("pointermove")(pointerEvent("pointermove", 40, 60));
    assert.deepEqual(ghostBounds(), [123, 284, 300, 200]);
    assert.equal(placementGhostTile(view).elevation, floor + 7.5);
    claimedKeyHandler({ type: "keydown", key: "Shift", shiftKey: true });
    assert.deepEqual(ghostBounds(), [350, 400, 300, 200]);
    claimedKeyHandler({ type: "keyup", key: "Shift", shiftKey: false });
    assert.deepEqual(ghostBounds(), [123, 284, 300, 200]);
    await windowListeners.get("pointerdown")(pointerEvent("pointerdown", 40, 60));
    await windowListeners.get("pointerup")(pointerEvent("pointerup",40,60));
    assert.deepEqual([previewData.x,previewData.y,previewData.elevation],[123,284,floor+7.5]);
    assert.equal(openPropBrowser(view), true);
    await app.place();
    await windowListeners.get("pointerdown")({ ...pointerEvent("pointerdown",40,60), shiftKey:true });
    await windowListeners.get("pointerup")(pointerEvent("pointerup",40,60));
    assert.deepEqual([previewData.x,previewData.y,previewData.elevation],[350,400,floor]);
    delete game.modules.get(RUTZ_MODULE_ID).api.surfaceSpot;
    assert.equal(openPropBrowser(view), true);
    const browserContext = await app._prepareContext({});
    assert.equal(browserContext.groups.length, 8);
    assert.equal(browserContext.showAll, true);
    assert.deepEqual(browserContext.variants.map(({ id }) => id), BUILTIN_GROUPS.flatMap(group => group.presets));
    app.chooseGroup("buildings");
    assert.deepEqual((await app._prepareContext({})).variants.map(({ id }) => id), [
      "plaster-house", "timber-house", "thatched-house", "vermillion-manor", "jade-pavilion", "courtyard-gate", "memorial-paifang", "garden-pavilion", "riverside-inn", "moon-bridge",
      "city-gate", "mountain-gate", "herb-shop", "smithy", "escort-hall", "timber-stairs"
    ]);
    const selectedBeforeGroup = app.selectedPresetKey;
    const draftShapeBeforeGroup = app.draft.shape;
    app.chooseGroup("furniture");
    assert.ok((await app._prepareContext({})).variants.some(({ id }) => id === "banquet-table"));
    assert.equal(app.selectedPresetKey, selectedBeforeGroup, "分类筛选不应选中具体预设或替换当前图块草稿");
    assert.equal(app.draft.shape, draftShapeBeforeGroup);
    app.choosePreset("builtin:wooden-long-table");
    const table = await app._prepareContext({});
    assert.equal(table.placementFootprint, "原生 GLB · 实体 2.24 × 1.12 格");
    assert.equal(table.isNativeModelPreset, true);
    assert.equal(table.previewName, "回纹长桌");
    app.choosePreset("builtin:sealed-wine-jar");
    const jar = await app._prepareContext({});
    assert.equal(jar.appearance.shape, "sealed-jar");
    assert.equal(jar.appearance.height, 0.81);
    assert.match(jar.appearance.topTexture, /sealed-wine-jar-top\.png$/);
    assert.ok(jar.isSealedJar, "封泥酒坛应切换到自己的程序化示意");
    app.choosePreset("builtin:stone-lantern");
    const lantern = await app._prepareContext({});
    assert.equal(lantern.appearance.shape, "stone-lantern");
    assert.equal(lantern.appearance.height, 1.05);
    assert.match(lantern.appearance.topTexture, /stone-lantern-top\.png$/);
    assert.ok(lantern.isStoneLantern, "青石灯笼应切换到自己的程序化示意");
    assert.deepEqual(lantern.variants.map(({ id }) => id), [
      "ironbound-crate", "stone-well", "wooden-training-dummy", "carved-stone-coffin", "sealed-wine-jar", "stone-lantern", "seated-skeleton", "iron-cage", "lacquer-chest", "treasure-hoard"
    ]);
    assert.ok(lantern.variants.every(({ topView }) => topView), "摆件款式选择应展示缩略图");

    const lanternKey = app.selectedPresetKey;
    app.chooseGroup("rocks");
    assert.equal(app.selectedPresetKey, lanternKey, "切换分类只筛选卡片，不应改变预览款式");
    const lanternInRocks = await app._prepareContext({});
    assert.equal(lanternInRocks.previewName, "青石灯笼");
    assert.deepEqual(lanternInRocks.rockSizes, [], "尺寸菜单应跟随右侧当前预设，不跟随目录分类");
    app.choosePreset("builtin:mountain-boulder");
    const boulder = await app._prepareContext({});
    assert.equal(boulder.rockSizes.length, 3, "选中岩石预设时显示尺寸菜单");
    app.chooseGroup("all");
    assert.equal((await app._prepareContext({})).rockSizes.length, 3, "全部分类中仍保留当前岩石的尺寸菜单");
    app.chooseGroup("rocks");
    controls.height.value = "0.8";
    controls.topColor.value = "#867865";
    app.chooseRockSize("small");
    const small = await app._prepareContext({});
    assert.equal(small.placementFootprint, "1 × 1 格");
    assert.equal(small.appearance.height, 0.45);
    assert.equal(small.appearance.topColor, "#867865");
    app.choosePreset("builtin:weathered-rock-cluster");
    const cluster = await app._prepareContext({});
    assert.equal(cluster.placementFootprint, "1 × 1 格");
    assert.equal(cluster.appearance.height, 0.44);
    app.choosePreset("builtin:mountain-boulder");
    controls.shape = { value: "mountain-boulder" };
    app.chooseRockSize("large");
    app.chooseGroup("furniture");
    assert.equal((await app._prepareContext({})).previewName, "山道巨石", "分类切换保留正在查看的预设");
    app.chooseGroup("rocks");
    const large = await app._prepareContext({});
    assert.equal(large.placementFootprint, "3 × 2 格");
    assert.equal(large.previewName, "山道巨石");
    assert.equal(large.appearance.height, 1.35);
    controls.shape = { value: large.appearance.shape };
    controls.modelAspectRatio = { value: large.appearance.modelAspectRatio };
    controls.footprintScale = { value: large.appearance.footprintScale };
    controls.height.value = String(large.appearance.height);
    await app.place();
    await windowListeners.get("pointerdown")(pointerEvent("pointerdown", 40, 60));
    await windowListeners.get("pointerup")(pointerEvent("pointerup", 40, 60));
    assert.deepEqual([previewData.width, previewData.height], [300, 200]);
    assert.equal(previewData.flags[MODULE_ID].shape, "mountain-boulder");
    assert.equal(previewData.flags[MODULE_ID].height, 1.35);

    app.chooseGroup("buildings");
    const buildings = await app._prepareContext({});
    assert.equal(buildings.previewName, "山道巨石", "选择分类不会替换右侧预览");
    assert.equal(buildings.placementFootprint, "3 × 2 格");
    assert.deepEqual(buildings.variants.map(({ id }) => id), [
      "plaster-house", "timber-house", "thatched-house", "vermillion-manor", "jade-pavilion", "courtyard-gate", "memorial-paifang", "garden-pavilion", "riverside-inn", "moon-bridge",
      "city-gate", "mountain-gate", "herb-shop", "smithy", "escort-hall", "timber-stairs"
    ]);
    assert.match(buildings.groups.find(({ selected }) => selected).image, /plaster-house-facade\.png$/);
    for (const [id, size] of [["timber-house", [300, 200]], ["vermillion-manor", [300, 200]], ["jade-pavilion", [200, 200]]]) {
      app.choosePreset(`builtin:${id}`);
      const house = await app._prepareContext({});
      assert.equal(house.isHouse, true);
      assert.ok(house.previewHouse.endsWith(`/${id}-model.png`));
      for (const field of ["shape", "modelAspectRatio", "footprintScale", "height", "topTexture", "sideTexture"]) {
        controls[field] = { value: String(house.appearance[field]) };
      }
      app.draft = { ...app.draft, topColor: "#7c624b", sideColor: "#443a33" };
      delete controls.topColor;
      delete controls.sideColor;
      await app.place();
      await windowListeners.get("pointerdown")(pointerEvent("pointerdown", 40, 60));
      await windowListeners.get("pointerup")(pointerEvent("pointerup", 40, 60));
      assert.deepEqual([previewData.width, previewData.height], size);
      assert.equal(previewData.flags[MODULE_ID].shape, id);
      assert.equal(previewData.flags[MODULE_ID].topColor, "#7c624b");
      assert.equal(previewData.flags[MODULE_ID].sideColor, "#443a33");
      assert.ok(previewData.flags[MODULE_ID].sideTexture.endsWith(`/${id}-walls.png`));
      assert.equal(previewData.texture.src, house.previewTopView);
      assert.equal(previewData.texture.fit, "contain");
      assert.deepEqual(previewData.levels, ["level-1"]);
    }
    let nativeGhost = null;
    game.modules.get(RUTZ_MODULE_ID).api.setGhostModel = model => { nativeGhost = model; };
    for (const [id, size] of [
      ["sealed-wine-jar", [72, 72]], ["stone-lantern", [74, 74]],
      ["courtyard-gate", [680, 220]], ["memorial-paifang", [630, 160]],
      ["garden-pavilion", [180, 180]], ["banquet-table", [240, 240]], ["seated-skeleton", [98, 66]],
      ["riverside-inn", [500, 360]],
      ["moon-bridge", [600, 200]],
      ["landscape-screen", [180, 36]],
      ["weapon-rack", [135, 45]],
      ["awning-boat", [400, 140]],
      ["canopy-carriage", [330, 112]],
      ["city-gate", [800, 300]],
      ["mountain-gate", [540, 240]],
      ["herb-shop", [400, 300]],
      ["smithy", [400, 300]],
      ["escort-hall", [560, 340]],
      ["timber-stairs", [300, 150]],
      ["iron-cage", [160, 140]],
      ["silk-bed", [200, 130]],
      ["tavern-table", [240, 220]],
      ["tea-court", [260, 260]],
      ["drum-stool", [54, 54]],
      ["shop-counter", [280, 92]],
      ["scroll-shelf", [225, 62]],
      ["lacquer-chest", [112, 72]],
      ["treasure-hoard", [112, 94]]
    ]) {
      controls.enabled.checked = false;
      app.enabled = false;
      app.choosePreset(`builtin:${id}`);
      const gate = await app._prepareContext({});
      assert.equal(gate.isNativeModelPreset, true);
      assert.equal(gate.hasProceduralAppearance, id === "sealed-wine-jar" || id === "stone-lantern");
      assert.equal(gate.nativeModelOnly, !gate.hasProceduralAppearance);
      assert.equal(gate.enabled, false, "GLB 摆放不依赖程序化道具开关");
      if (id === "sealed-wine-jar") {
        assert.equal(gate.appearance.shape, "sealed-jar");
        assert.equal(gate.isSealedJar, true);
      } else if (id === "stone-lantern") {
        assert.equal(gate.appearance.shape, "stone-lantern");
        assert.equal(gate.isStoneLantern, true);
      } else {
        assert.equal(gate.isHouse, false);
        assert.equal(gate.appearance.shape, "jade-pavilion", "切换到固定 GLB 时应保留原有程序化草稿");
        assert.ok(gate.previewModel.endsWith(`/${id}-model.png`));
        assert.match(gate.groups.find(({ selected }) => selected).image, new RegExp(`${id}-model\\.png$`));
      }
      game.modules.get(RUTZ_MODULE_ID).api.surfaceSpot = () => ({ x:123, y:284, liftFt:7.5 });
      await app.place();
      await windowListeners.get("pointermove")(pointerEvent("pointermove", 40, 60));
      assert.deepEqual([nativeGhost.x, nativeGhost.y, nativeGhost.lift], [123, 284, 7.5]);
      view.renderer.opts = { models: "off" };
      await windowListeners.get("pointerdown")(pointerEvent("pointerdown", 40, 60));
      assert.equal(typeof cameraFrame, "function");
      const range = domElements.findLast(entry => entry.className === "xjzl-prop-placement-range");
      assert.equal(range.hidden, false, "关闭模型显示后仍保留 GLB 范围框");
      const drag = id === "moon-bridge";
      if (drag) {
        const left = range.style.left;
        await windowListeners.get("pointermove")(pointerEvent("pointermove", 90, 100));
        assert.equal(range.style.left, left);
        const beforePan = nativeGhost.x;
        groundHitAt = () => ({ type: "cell", col: 5, row: 5 });
        view.renderer._lastCam = { vp: [1, 3] };
        cameraFrame();
        assert.equal(nativeGhost.x, beforePan);
      }
      delete view.renderer.opts;
      const ghost = nativeGhost;
      assert.deepEqual([ghost.w, ghost.h], size);
      assert.equal(ghost.lift, 0);
      await windowListeners.get("pointerup")(pointerEvent("pointerup", drag ? 90 : 40, drag ? 100 : 60));
      groundHitAt = originalHit;
      assert.equal(cameraFrame, null);
      assert.equal(nativeGhost, null);
      assert.deepEqual([ghost.x, ghost.y, ghost.src], [previewData.x, previewData.y, previewData.flags[RUTZ_MODULE_ID].model]);
      assert.deepEqual([previewData.width, previewData.height], size);
      assert.equal(previewData.flags[MODULE_ID], undefined, "GLB 摆放不写程序化外观 flags");
      assert.ok(previewData.flags[RUTZ_MODULE_ID].model.endsWith(`/${id}.glb`));
      assert.equal(previewData.texture.src, gate.previewTopView);
      controls.enabled.checked = true;
      app.enabled = true;
    }
    await app.place();
    await windowListeners.get("pointermove")(pointerEvent("pointermove", 40, 60));
    assert.ok(nativeGhost);
    claimedKeyHandler({ type: "keydown", key: "Escape", preventDefault() {} });
    assert.equal(nativeGhost, null);
    assert.equal(windowListeners.has("pointermove"), false);
    await app.place();
    await windowListeners.get("pointermove")(pointerEvent("pointermove", 40, 60));
    assert.ok(nativeGhost);
    canvas.level.id = "level-2";
    cameraFrame();
    assert.equal(nativeGhost, null);
    assert.equal(isPlacingProp(view), false);
    canvas.level.id = "level-1";
    app.choosePreset("builtin:stone-well");
    const wellAppearance = BUILTIN_PRESETS.find(({ id }) => id === "stone-well").appearance;
    for (const field of ["shape", "modelAspectRatio", "footprintScale", "height", "bevel", "topColor", "sideColor", "topTexture", "sideTexture"]) {
      if (controls[field]) controls[field].value = String(wellAppearance[field]);
    }
    controls.enabled.checked = false;
    app.choosePreset("builtin:tavern-table");
    assert.equal((await app._prepareContext({})).canReturnToProgrammaticDraft, true, "只切换启用开关也应暂存草稿");
    app.returnToProgrammaticDraft();
    assert.equal((await app._prepareContext({})).enabled, false);

    app.choosePreset("builtin:stone-well");
    app.draft = { ...BUILTIN_PRESETS.find(({ id }) => id === "stone-well").appearance, height: 1.75 };
    controls.enabled.checked = false;
    for (const field of ["shape", "modelAspectRatio", "footprintScale", "height", "bevel", "topColor", "sideColor", "topTexture", "sideTexture"]) {
      if (controls[field]) controls[field].value = String(app.draft[field]);
    }
    app.choosePreset("builtin:tavern-table");
    assert.equal((await app._prepareContext({})).canReturnToProgrammaticDraft, true);
    app.returnToProgrammaticDraft();
    const returnedDraft = await app._prepareContext({});
    assert.equal(app.selectedPresetKey, "builtin:stone-well");
    assert.equal(returnedDraft.appearance.height, 1.75);
    assert.equal(returnedDraft.enabled, false, "返回草稿应恢复关闭的程序化外观开关");
    app.choosePreset("builtin:tea-court");
    assert.equal((await app._prepareContext({})).canReturnToProgrammaticDraft, true, "首次返回后未保存草稿仍可再次找回");
    app.returnToProgrammaticDraft();
    assert.equal((await app._prepareContext({})).appearance.height, 1.75);

    const crate = BUILTIN_PRESETS.find(({ id }) => id === "ironbound-crate");
    app.choosePreset("builtin:ironbound-crate");
    app.draft = { ...crate.appearance, height: 1.8 };
    for (const field of ["shape", "modelAspectRatio", "footprintScale", "height", "bevel", "topColor", "sideColor", "topTexture", "sideTexture"]) {
      if (controls[field]) controls[field].value = String(app.draft[field]);
    }
    controls.enabled.checked = true;
    app.choosePreset("builtin:tavern-table");
    assert.equal((await app._prepareContext({})).canReturnToProgrammaticDraft, true, "默认箱体形状也应保存有改动的外观草稿");
    app.returnToProgrammaticDraft();
    assert.equal((await app._prepareContext({})).appearance.height, 1.8);
    app.choosePreset("builtin:tea-court");
    assert.equal((await app._prepareContext({})).canReturnToProgrammaticDraft, true, "包铁木箱草稿返回一次后仍可再次找回");
    app.returnToProgrammaticDraft();

    app.refreshTargets(view, [tileA]);
    app.draft = { ...app.draft, height: 1.4 };
    for (const field of ["shape", "modelAspectRatio", "footprintScale", "height", "bevel", "topColor", "sideColor", "topTexture", "sideTexture"]) {
      if (controls[field]) controls[field].value = String(app.draft[field]);
    }
    app.choosePreset("builtin:tavern-table");
    assert.equal((await app._prepareContext({})).canReturnToProgrammaticDraft, true, "直接编辑已选图块时也应保存草稿");
    app.returnToProgrammaticDraft();
    const selectedTileDraft = await app._prepareContext({});
    assert.equal(app.selectedPresetKey, "", "返回已选图块的编辑状态");
    assert.equal(selectedTileDraft.appearance.height, 1.4);
    app.choosePreset("builtin:tea-court");
    assert.equal((await app._prepareContext({})).canReturnToProgrammaticDraft, true, "已选图块草稿返回一次后仍可再次找回");
    app.returnToProgrammaticDraft();

    tileA.flags[MODULE_ID]._managedRutzDisplay = { managedValue: "3d" };
    tileA.flags[RUTZ_MODULE_ID] = { show: "2d" };
    app.refreshTargets(view, [tileA]);
    for (const field of ["shape", "modelAspectRatio", "footprintScale", "height", "bevel", "topColor", "sideColor", "topTexture", "sideTexture"]) {
      if (controls[field]) controls[field].value = String(app.draft[field]);
    }
    controls.reapplyRutz.checked = true;
    app.choosePreset("builtin:tavern-table");
    assert.equal((await app._prepareContext({})).canReturnToProgrammaticDraft, true, "只切换重新接管开关也应暂存草稿");
    app.returnToProgrammaticDraft();
    assert.equal(app.reapplyRutz, true);
    app.choosePreset("builtin:tea-court");
    assert.equal((await app._prepareContext({})).canReturnToProgrammaticDraft, true, "重新接管开关状态返回后仍可再次找回");
    app.returnToProgrammaticDraft();

    let resolveSaveDialog;
    let savedWorldPresets = [];
    game.settings.settings.set(`${MODULE_ID}.customPresets`, {});
    game.settings.get = () => savedWorldPresets;
    game.settings.set = async (_moduleId, _key, value) => { savedWorldPresets = value; };
    foundry.applications.api.DialogV2 = {
      input: () => new Promise((resolve) => { resolveSaveDialog = resolve; })
    };
    foundry.utils = { randomID: () => "saved-draft" };
    app.refreshTargets(view, []);
    app.choosePreset("builtin:stone-well");
    const saveAppearance = BUILTIN_PRESETS.find(({ id }) => id === "stone-well").appearance;
    for (const field of ["shape", "modelAspectRatio", "footprintScale", "height", "bevel", "topColor", "sideColor", "topTexture", "sideTexture"]) {
      if (controls[field]) controls[field].value = String(field === "height" ? 1.75 : saveAppearance[field]);
    }
    const savingPreset = app.savePreset();
    controls.height.value = "0.9";
    resolveSaveDialog({ name: "异步编辑草稿" });
    await savingPreset;
    assert.equal(savedWorldPresets[0].appearance.height, 1.75, "世界预设保存操作开始时的外观快照");
    assert.equal(app.draft.height, 0.9, "保存期间产生的编辑继续显示");
    controls.height.value = "0.78";
    app.choosePreset("builtin:tavern-table");
    assert.equal((await app._prepareContext({})).canReturnToProgrammaticDraft, true, "保存后改回旧值仍应出现草稿返回入口");
    app.returnToProgrammaticDraft();
    assert.equal(app.draft.height, 0.78);

    app.choosePreset("builtin:stone-well");
    for (const field of ["shape", "modelAspectRatio", "footprintScale", "height", "bevel", "topColor", "sideColor", "topTexture", "sideTexture"]) {
      if (controls[field]) controls[field].value = String(field === "height" ? 1.6 : saveAppearance[field]);
    }
    foundry.utils.randomID = () => "saved-draft-2";
    const savingBeforeCardSwitch = app.savePreset();
    app.choosePreset("builtin:stone-lantern");
    const lanternAppearance = BUILTIN_PRESETS.find(({ id }) => id === "stone-lantern").appearance;
    for (const field of ["shape", "modelAspectRatio", "footprintScale", "height", "bevel", "topColor", "sideColor", "topTexture", "sideTexture"]) {
      if (controls[field]) controls[field].value = String(lanternAppearance[field]);
    }
    resolveSaveDialog({ name: "切卡前保存" });
    await savingBeforeCardSwitch;
    assert.equal(savedWorldPresets.find(({ name }) => name === "切卡前保存").appearance.height, 1.6);
    assert.equal(app.selectedPresetKey, "builtin:stone-lantern", "保存完成不能把当前卡片改成刚保存的预设");
    assert.equal((await app._prepareContext({})).appearance.shape, "stone-lantern", "保存完成应保留当前卡片外观");

    const jarPreset = BUILTIN_PRESETS.find(({ id }) => id === "sealed-wine-jar");
    tileA.flags[MODULE_ID] = { ...jarPreset.appearance, enabled: true, height: 1.25 };
    app.refreshTargets(view, [tileA]);
    app.choosePreset("builtin:sealed-wine-jar");
    for (const field of ["shape", "modelAspectRatio", "footprintScale", "height", "bevel", "topColor", "sideColor", "topTexture", "sideTexture"]) {
      if (controls[field]) controls[field].value = String(jarPreset.appearance[field]);
    }
    controls.height.value = "1.25";
    app.choosePreset("builtin:tavern-table");
    assert.equal((await app._prepareContext({})).canReturnToProgrammaticDraft, true, "酒坛预设的轮廓编辑值改回图块旧值后仍应暂存");
    app.returnToProgrammaticDraft();
    assert.equal((await app._prepareContext({})).appearance.height, 1.25);

    app.refreshTargets(view, [previewData]);
    const native = await app._prepareContext({});
    assert.equal(native.isNativeModelPreset, true);
    assert.equal(native.hasProceduralAppearance, false);
    assert.equal(native.nativeModelOnly, true);
    assert.equal(native.canApply, false);
    assert.match(native.previewModel, /treasure-hoard-model\.png$/);
    app.refreshTargets(view, []);
    app.choosePreset("builtin:stone-well");
    assert.equal((await app._prepareContext({})).isNativeModelPreset, false);
    controls.enabled.checked = false;
    app.enabled = false;
    await app.place();
    assert.equal(windowListeners.has("pointerdown"), false, "程序化预设关闭开关时仍应拦截摆放");
    cancelPropPlacement(view);

    const mainBrowser = app;
    app.chooseGroup("all");
    app.choosePreset("builtin:stone-lantern");
    assert.equal(app, mainBrowser, "直接在同一个窗口切换款式");
    const all = await app._prepareContext({});
    assert.equal(all.variants.length, BUILTIN_PRESETS.length);
    assert.equal(all.variants.filter(item => item.selected).length, 1);
    assert.equal(all.previewName, "青石灯笼");
    assert.equal(all.canPlace, true);
    const cards = all.variants.map(({ name }) => ({ textContent: name }));
    const grid = { scrollTop: 160 }, count = {}, empty = {};
    const originalRoot = app.element;
    app.element = {
      querySelectorAll: () => cards,
      querySelector: selector => ({
        ".xjzl-prop-picker-grid": grid,
        ".xjzl-prop-result-count": count,
        ".xjzl-prop-no-results": empty
      })[selector]
    };
    app.filterCatalog("  城门  ");
    assert.equal(grid.scrollTop, 0);
    assert.deepEqual(cards.filter(card => !card.hidden).map(card => card.textContent), ["雁关城门"]);
    assert.equal(count.textContent, "1");
    app.filterCatalog("不存在的模型");
    assert.equal(empty.hidden, false);
    app.filterCatalog("");
    assert.equal(empty.hidden, true);
    assert.equal(count.textContent, String(BUILTIN_PRESETS.length));
    assert.equal(app.selectedPresetKey, "builtin:stone-lantern", "搜索不覆盖当前草稿");
    app.element = originalRoot;
    app.chooseGroup("decor");
    assert.equal((await app._prepareContext({})).previewName, "青石灯笼");
    await app.close();
    assert.equal(app.state, ApplicationV2.RENDER_STATES.CLOSED);
    assert.equal(app.lastCloseOptions.animate, undefined, "目录主窗口应保留默认关闭动画");
  });

  assert.deepEqual(updates.map(({ id }) => id), ["tile-a", "tile-b"]);
  assert.ok(updates.every(({ data }) => data[`flags.${MODULE_ID}`]?.enabled === true));
});

function applyingButtonDisabled(button) {
  return button.disabled && button.attributes.get("aria-busy") === "true";
}

test("模型与粒子叠放保留尺寸和图块配置，标高叠加在当前楼层上", () => {
  for (const id of ["stone-well","wooden-square-table","sealed-wine-jar","fx-smoke"]) {
    const preset = BUILTIN_PRESETS.find(p => p.id === id);
    const args = {preset, appearance:preset.appearance, center:{x:200,y:300}, gridSize:100,
      bounds:defaultPlacementBounds({col:1,row:2},preset), level:{id:"L",elevation:{bottom:15}},
      scene:{levels:[{},{}]}};
    const ground = buildPresetTileCreateData(args);
    assert.equal(ground.elevation,15);
    const stacked = buildPresetTileCreateData({...args,surface:{x:107,y:322,liftFt:6.5}});
    assert.deepEqual(stacked,{...ground,x:107,y:322,elevation:21.5});
  }
});
