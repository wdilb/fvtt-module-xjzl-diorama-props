import { interactionAt } from "../scripts/props/prop-interaction.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { pickPlacementHit, pickPropSurface, collectPlacements, filterManagedPropStandees, installDioramaAdapter, installNativeTileConfigRoute, intersectPlacementRay, placementContainsPoint, requestCurrentDioramaFrame, requestDioramaFrame, restoreTileApiPicker } from "../scripts/props/diorama-adapter.mjs";
import {
  checkRutzCompatibility,
  disableTile,
  enableTile,
  MANAGED_RUTZ_TILE_MODE,
  MODULE_ID,
  RUTZ_MODULE_ID,
  SUPPORTED_RUTZ_VERSION
} from "../scripts/props/props-data.mjs";

function withGlobals(values, callback) {
  const keys = Object.keys(values);
  const previous = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(values)) globalThis[key] = value;
  try {
    return callback();
  } finally {
    for (const key of keys) {
      const descriptor = previous.get(key);
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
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

function makePlacementContext(sceneFlags = { viewTiles: "all" }) {
  const tile = {
    id: "tile-1",
    documentName: "Tile",
    x: 200,
    y: 200,
    width: 100,
    height: 100,
    rotation: 0,
    elevation: 10,
    alpha: 1,
    flags: {
      [MODULE_ID]: { version: 1, enabled: true, height: 1 },
      [RUTZ_MODULE_ID]: { show: "3d", tileMode: MANAGED_RUTZ_TILE_MODE }
    }
  };
  const scene = {
    id: "scene-1",
    levels: [{ id: "level-1" }, { id: "level-2" }],
      tiles: Object.assign([tile], { get(id) { return this.find((entry) => entry.id === id); } }),
    grid: { distance: 10 },
    flags: { [RUTZ_MODULE_ID]: sceneFlags }
  };
  const globals = {
    canvas: {
      scene,
      level: { id: "level-1", elevation: { bottom: -Infinity } },
      dimensions: { size: 100, sceneX: 0, sceneY: 0, distance: 5 },
      grid: { isSquare: true },
      tiles: { get: () => ({ visible: true }) }
    },
    game: { user: { isGM: true } }
  };
  const renderer = {
    cols: 10,
    rows: 10,
    opts: { heightStep: 0.5, ftPerLevel: 5 },
    topAt: () => 0
  };
  const view = { _historyKey: "scene-1|level-1" };
  return { globals, renderer, scene, tile, view };
}

test("无下限楼层回退到 0，箱体高度沿用 Rutz 空间单位", () => {
  const { globals, renderer, view } = makePlacementContext();
  globals.canvas.scene.grid.distance = 5;
  globals.canvas.scene.tiles[0].flags[MODULE_ID].height = 2;
  withGlobals(globals, () => {
    const [placement] = collectPlacements(renderer, view);
    assert.ok(placement);
    assert.equal(placement.height, 2);
    assert.equal(placement.baseY, 1);
    assert.ok(Number.isFinite(placement.baseY));
  });
});

test("摆放虚影复用实体的地形和标高计算，只进入绘制用的动态批次", () => {
  const { globals, renderer, view, tile, scene } = makePlacementContext();
  const ghost = { ...tile, id: "#placement", alpha: 0.55, width: 250, height: 120 };
  renderer.topAt = () => 2;
  withGlobals(globals, () => {
    const [, preview] = collectPlacements(renderer, view, null, null, null, ghost);
    assert.equal(preview.ghost, true);
    assert.equal(preview.preview, true);
    assert.deepEqual([preview.x, preview.z, preview.baseY, preview.width, preview.depth], [2, 2, 3, 2.5, 1.2]);
    assert.deepEqual(collectPlacements(renderer, view).map(p => p.id), [tile.id]);
    assert.equal(scene.tiles.length, 1);
  });
});

test("有效 viewTiles=all 优先于旧 hideTiles=true", () => {
  const { globals, renderer, view } = makePlacementContext({ viewTiles: "all", hideTiles: true });
  withGlobals(globals, () => assert.equal(collectPlacements(renderer, view).length, 1));
});

test("风化岩簇分别采样五块岩石的中心和底缘，保留图块标高", () => {
  const { globals, renderer, tile, view } = makePlacementContext();
  tile.flags[MODULE_ID].shape = "weathered-rock-cluster";
  tile.width = 200;
  renderer.topAt = (x) => x < 2 ? 0.5 : 0;
  withGlobals(globals, () => {
    const [placement] = collectPlacements(renderer, view);
    assert.equal(placement.baseY, 1);
    assert.equal(placement.terrainOffsets.length, 5);
    assert.deepEqual(new Set(placement.terrainOffsets.map(([center]) => center)), new Set([0.5, 0]));
    assert.ok(placement.terrainOffsets.every((samples) => samples.length === 11 && samples.every(Number.isFinite)));
  });
});

test("立体道具可在 Rutz 仅 3D 模式下绘制，也不依赖 2D 显示选择", () => {
  const { globals, renderer, view, tile } = makePlacementContext();
  withGlobals(globals, () => {
    assert.equal(collectPlacements(renderer, view).length, 1);
    tile.flags[RUTZ_MODULE_ID].show = "2d";
    assert.equal(collectPlacements(renderer, view).length, 1);
  });
});

test("只从 Rutz 立牌布局移除已启用的道具 Tile", () => {
  const prop = { id: "tile:prop-1", t: { id: "tile:prop-1" } };
  const normal = { id: "tile:normal-1", t: { id: "tile:normal-1" } };
  const token = { id: "actor-1", t: { id: "actor-1" } };
  const scene = {
    tiles: new Map([
      ["prop-1", { id: "prop-1", flags: { [MODULE_ID]: { version: 1, enabled: true } } }],
      ["normal-1", { id: "normal-1", flags: {} }]
    ])
  };
  const layout = [prop, normal, token];
  assert.deepEqual(filterManagedPropStandees(layout, scene), [normal, token]);
  assert.equal(filterManagedPropStandees(layout, scene, false), layout);
});

test("无效 viewTiles 才回退到旧 hideTiles 字段", () => {
  const { globals, renderer, view } = makePlacementContext({ viewTiles: "invalid", hideTiles: true });
  withGlobals(globals, () => assert.deepEqual(collectPlacements(renderer, view), []));
});

test("背景偏移时预览角点沿用 Rutz 对齐原点，不重复叠加偏移", () => {
  const { globals, renderer, view, tile } = makePlacementContext();
  globals.canvas.dimensions.sceneX = 25;
  globals.canvas.dimensions.sceneY = 25;
  globals.canvas.tiles.controlled = [{ document: tile }];
  view.cfg = { tiles: { marks: () => [{ pts: [[1.5, 1.5], [2.5, 1.5], [2.5, 2.5], [1.5, 2.5], [1.5, 1.5]] }] } };
  withGlobals(globals, () => {
    const [placement] = collectPlacements(renderer, view);
    assert.ok(placement);
    assert.equal(placement.x, 2);
    assert.equal(placement.z, 2);
    assert.equal(placement.preview, false, "静止选区继续使用静态批次");
  });
});

test("混选时每个立体选框只占一个变换，未加载模型仍用平面轮廓", () => {
  const { globals, renderer, view, tile } = makePlacementContext();
  globals.canvas.tiles.controlled = [{ document: { id: "glb" } }, { document: { id: "pending" } }, { document: tile }];
  const rect = [[0,0], [1,0], [1,1], [0,1], [0,0]];
  const face = y => rect.map(p => [...p, y]);
  const marks = [
    { pts: face(1) }, { pts: face(3) },
    ...rect.slice(0,4).map(p => ({ pts: [[...p,1], [...p,3]] })),
    { pts: rect }, { pts: rect.map(([x,z]) => [x+3,z+2]) }
  ];
  view.cfg = { tiles: { marks: () => marks } };
  withGlobals(globals, () => {
    const [p] = collectPlacements(renderer, view);
    assert.deepEqual([p.x, p.z, p.preview], [3.5, 2.5, true]);
    marks.pop();
    assert.equal(collectPlacements(renderer, view)[0].preview, false);
  });
});

test("原生模型粒子优先使用实际包围高度，未加载时按完整占地采样", () => {
  const { globals, renderer, view, tile } = makePlacementContext();
  tile.flags[MODULE_ID] = { fx: { kind: "smoke" } };
  tile.flags[RUTZ_MODULE_ID] = { tileMode: "model", model: "test.glb", show: "3d" };
  Object.assign(tile, { rotation: 35, elevation: 10 });
  withGlobals(globals, () => {
    const effects = [];
    renderer.models = [{ id: tile.id, src: "test.glb" }];
    renderer._pickGeo = { models: [{ id: tile.id }] };
    renderer.modelSpan = id => id === tile.id ? [3.25, 5] : null;
    collectPlacements(renderer, view, effects);
    assert.equal(effects[0].baseY, 3.25);
    renderer.models = [{ id: tile.id, src: "test.glb" }];
    renderer._pickGeo = { models: [] };
    collectPlacements(renderer, view, effects);
    assert.equal(effects[1].baseY, 1, "当前几何不存在时忽略 Rutz 保留的旧 modelSpan");
    renderer.modelSpan = () => null;
    renderer.standAt = (...args) => {
      assert.deepEqual(args.slice(2), [1,1,35]);
      return 0.75;
    };
    collectPlacements(renderer, view, effects);
    assert.equal(effects[2].baseY, 1.75);
  });
});

test("拖动中的选区才进入临时预览批次", () => {
  const { globals, renderer, view, tile } = makePlacementContext();
  globals.canvas.tiles.controlled = [{ document: tile }];
  view.cfg = { tiles: { marks: () => [{ pts: [[3, 2], [4, 2], [4, 3], [3, 3], [3, 2]] }] } };
  withGlobals(globals, () => {
    const [placement] = collectPlacements(renderer, view);
    assert.equal(placement.preview, true);
    assert.equal(placement.x, 3.5);
  });
});

test("立体箱体拾取按高度和旋转后的实体边界命中", () => {
  const placement = { x: 2, z: 3, width: 4, depth: 1, rotation: 90, baseY: 0, height: 1.5 };
  assert.equal(placementContainsPoint(placement, 2, 4.8), true);
  assert.equal(placementContainsPoint(placement, 3.2, 3), false);
  assert.equal(intersectPlacementRay([2, 0.7, 6], [0, 0, -1], placement), 1);
  assert.equal(intersectPlacementRay([2, 2, 3], [0, -1, 0], placement), 0.5);
  assert.equal(intersectPlacementRay([4, 0.7, 3], [0, 0, -1], placement), Infinity);
});

test("酒坛拾取按圆形实体轮廓命中，不包含格子角落", () => {
  const placement = {
    x: 2, z: 3, width: 1, depth: 1, rotation: 0, baseY: 0, height: 0.9,
    appearance: { shape: "sealed-jar", modelAspectRatio: 1, footprintScale: 0.8 }
  };
  assert.equal(placementContainsPoint(placement, 2.2, 3.2), true);
  assert.equal(placementContainsPoint(placement, 2.3, 3.3), false);
  assert.equal(intersectPlacementRay([2.3, 2, 3.3], [0, -1, 0], placement), Infinity);
  assert.ok(Math.abs(intersectPlacementRay([2, 2, 3], [0, -1, 0], placement) - 1.1) < 1e-9);
  assert.ok(Math.abs(intersectPlacementRay([3, 0.5, 3], [-1, 0, 0], placement) - 0.6) < 1e-9);
});

test("异步贴图完成后刷新当前仍持有渲染器的 Rutz 场景", () => {
  const renderer = { version: 4 };
  const view = { renderer };
  const game = { modules: new Map([[RUTZ_MODULE_ID, { active: true, version: SUPPORTED_RUTZ_VERSION, api: { view } }]]) };
  const state = { renderer, released: false };
  withGlobals({ game, canvas: { scene: { id: "scene-after-switch" } } }, () => {
    requestCurrentDioramaFrame(state);
    assert.equal(renderer.version, 5);

    state.released = true;
    requestCurrentDioramaFrame(state);
    assert.equal(renderer.version, 5, "销毁后的渲染器不再请求帧");
  });
});

test("旧房屋图块保留旋转并拾取实体墙面和屋顶，镜头变化不影响网格落点", () => {
  const { globals, renderer, tile, view } = makePlacementContext();
  Object.assign(tile, { x: 500, y: 500, width: 400, height: 300, rotation: 90, elevation: 0 });
  Object.assign(tile.flags[MODULE_ID], {
    shape: "illustrated-house", modelAspectRatio: 4 / 3, height: 2,
    sideTexture: `modules/${MODULE_ID}/resource/materials/plaster-house-facade.png`
  });
  renderer.cam = { pitch: 35, yaw: 13 };
  withGlobals(globals, () => {
    const [house] = collectPlacements(renderer, view);
    assert.equal(house.rotation, 90);
    assert.equal(house.appearance.shape, "plaster-house");
    assert.match(house.appearance.sideTexture, /plaster-house-walls\.png$/);
    assert.equal(tile.flags[MODULE_ID].shape, "illustrated-house");
    assert.equal(placementContainsPoint(house, house.x, house.z + house.width * 0.495), false,
      "地面拾取应排除白墙瓦房实际屋檐外的 Tile 角落");
    assert.equal(placementContainsPoint(house, house.x, house.z + house.width * 0.485), true);
    assert.equal(intersectPlacementRay([house.x, 4, house.z + house.width * 0.495], [0, -1, 0], house), Infinity);
    assert.ok(Math.abs(intersectPlacementRay([5, 0.6, 8], [0, 0, -1], house) - 1.28) < 1e-5);
    assert.equal(intersectPlacementRay([2, 0.6, 5], [1, 0, 0], house), 1.875);
    assert.equal(intersectPlacementRay([5, 4, 5], [0, -1, 0], house), 2);
    assert.equal(intersectPlacementRay([3.85, 1.94, 8], [0, 0, -1], house), Infinity);
    assert.equal(intersectPlacementRay([3.6, 4, 6.6], [0, -1, 0], house), Infinity);

    renderer.cam = { pitch: 89, yaw: 173 };
    assert.deepEqual(collectPlacements(renderer, view), [house]);

    tile.flags[MODULE_ID].topTexture = `modules/${MODULE_ID}/resource/presets/timber-house-top-view.png`;
    tile.flags[MODULE_ID].sideTexture = "worlds/example/custom-walls.png";
    const [custom] = collectPlacements(renderer, view);
    assert.equal(custom.appearance.shape, "timber-house");
    assert.equal(custom.appearance.sideTexture, "worlds/example/custom-walls.png");
  });
});

test("Rutz _tileAt 跳过酒坛空角及发射器透明区域，保留星标入口", () => {
  const { globals, renderer, tile, view } = makePlacementContext();
  tile.x = 250;
  tile.y = 250;
  tile.flags[MODULE_ID] = {
    version: 1,
    enabled: true,
    shape: "sealed-jar",
    modelAspectRatio: 1,
    footprintScale: 0.72,
    height: 0.9
  };
  tile.texture = { src: "worlds/test/sealed-jar.webp" };
  const carpet = {
    id: "carpet-1",
    documentName: "Tile",
    x: 250,
    y: 250,
    width: 100,
    height: 100,
    rotation: 0,
    elevation: 0,
    sort: 0,
    alpha: 1,
    texture: { src: "worlds/test/carpet.webp" },
    flags: { [RUTZ_MODULE_ID]: { show: "both" } }
  };
  const upperFloorModel = {
    id: "upper-model",
    documentName: "Tile",
    x: 250,
    y: 250,
    width: 100,
    height: 100,
    rotation: 0,
    elevation: 50,
    sort: 999,
    alpha: 1,
    levels: ["level-2"],
    texture: { src: "worlds/test/upper-model.glb" },
    flags: { [RUTZ_MODULE_ID]: { tileMode: "model", model: "worlds/test/upper-model.glb" } }
  };
  const currentFloorModel = {
    id: "current-model",
    documentName: "Tile",
    x: 250,
    y: 250,
    width: 100,
    height: 100,
    rotation: 0,
    elevation: 5,
    sort: 1,
    alpha: 0,
    levels: ["level-1"],
    texture: { src: "worlds/test/current-model.webp" },
    flags: { [RUTZ_MODULE_ID]: { tileMode: "model", model: "worlds/test/current-model.glb" } }
  };
  globals.canvas.scene.flags[RUTZ_MODULE_ID].viewTiles = "set";
  globals.canvas.scene.tiles.push(carpet, currentFloorModel, upperFloorModel);
  let cellHit = { col: 2, row: 2, fx: 0.98, fz: 0.98 };
  globals.document = { createElement:()=>({style:{}, remove(){}}) };
  view.root = {append(){}};
  renderer.project = ()=>({x:250,y:250});
  const groundTiles = [tile, carpet];
  const tileApi = {
    at(x, z) {
      const px = x * 100, py = z * 100;
      return groundTiles
        .filter((entry) => Math.abs(px - entry.x) <= entry.width / 2 && Math.abs(py - entry.y) <= entry.height / 2)
        .sort((left, right) => (right.elevation - left.elevation) || (right.sort - left.sort))[0]?.id ?? null;
    },
    pickBox() { return []; }
  };
  view.cfg = { tiles: tileApi };
  view._tileOn = true;
  let rayOrigin = [2.98, 3, 2.98];
  view._tileAt = function tileAt(x, y) {
    const hit = this.renderer.pick(x, y, { doors: false });
    if (hit?.type === "token" && String(hit.id).startsWith("tile:")) return String(hit.id).slice(5);
    const ground = this.renderer.pick(x, y, { tokens: false, doors: false });
    try {
      return ground?.type === "cell"
        ? this.cfg.tiles?.at?.(ground.col + (ground.fx ?? 0.5), ground.row + (ground.fz ?? 0.5)) ?? null
        : null;
    } catch {
      return null;
    }
  };
  const panelButtons = new Map();
  const panelStates = [];
  view.body = {};
  const rutzModule = {
    active: true,
    version: SUPPORTED_RUTZ_VERSION,
    api: {
      view,
      addPanelButton(button) { panelButtons.set(button.id, button); return true; },
      setPanelButtonOn(id, on) { panelStates.push([id, on]); },
      removePanelButton(id) { panelButtons.delete(id); }
    }
  };
  globals.game.modules = new Map([[RUTZ_MODULE_ID, rutzModule]]);
  globals.canvas.visibility = { tokenVision: false };
  const noop = () => {};
  const gl = new Proxy({
    createProgram: () => ({}),
    createShader: () => ({}),
    createVertexArray: () => ({}),
    createBuffer: () => ({}),
    getProgramParameter: () => true,
    getShaderParameter: () => true,
    getParameter: () => null
  }, {
    get(target, key) { return target[key] ?? (/^[A-Z0-9_]+$/.test(key) ? key : noop); }
  });
  Object.assign(renderer, {
    gl,
    canvas: {},
    _light: noop,
    _drawStandees: noop,
    _standeeLayout: () => [{ t: { id: "tile:tile-1" } }],
    _drawAreas: noop,
    destroy: noop,
    pick: () => ({ type: "cell", ...cellHit }),
    _ray: () => ({ o: rayOrigin, d: [0, -1, 0] }),
    _pickCell: () => ({ t: 10 })
  });
  view.renderer = renderer;

  withGlobals(globals, () => {
    assert.equal(installDioramaAdapter(view), true);
    const propPanelButton = panelButtons.get("xjzl-diorama-props");
    assert.equal(typeof propPanelButton?.onClick, "function", "道具入口通过 Rutz 公开面板 API 注册");
    assert.equal(typeof propPanelButton?.onClose, "function", "Rutz 切换工具时能关闭道具会话");
    propPanelButton.onClose();
    assert.deepEqual(panelStates.at(-1), ["xjzl-diorama-props", false]);
    assert.equal(view._tileAt(298, 298), carpet.id, "隐藏 GLB 不能盖过当前楼层地毯");
    const emitter = { ...carpet, id:"mist", elevation:20,
      texture:{src:"modules/"+MODULE_ID+"/resource/presets/fx-mist.png"} };
    globals.canvas.scene.tiles.push(emitter);
    groundTiles.push(emitter);
    renderer._drawAreas([],{},false,{});
    assert.equal(view._tileAt(250,250),emitter.id,"星标中心能选取发射器");
    assert.equal(view._tileAt(298,298),carpet.id,"星标外的发射器占地不挡地毯");
    carpet.alpha = 0;
    assert.equal(view._tileAt(298,298),null,"跳过发射器和未命中的酒坛后没有可选图块");
    carpet.alpha = 1;
    currentFloorModel.alpha = 1;
    assert.equal(view._tileAt(298, 298), currentFloorModel.id,
      "viewTiles=set 下未显式设置 show 的有效模型仍是 Rutz 可见候选");
    currentFloorModel.alpha = 0;
    cellHit = { col: 2, row: 2, fx: 0.5, fz: 0.5 };
    rayOrigin = [2.5, 3, 2.5];
    assert.equal(view._tileAt(262, 250), tile.id, "星标外保留酒坛选择");
    cellHit = { col: 4, row: 4, fx: 0.5, fz: 0.5 };
    rayOrigin = [4.5, 3, 4.5];
    assert.equal(view._tileAt(450, 450), null);
    renderer.destroy();
  });
});

test("启用立体外观设为仅 3D 与支持精细旋转的原生模式，停用时恢复接管前设置", async () => {
  const updates = [];
  const tile = {
    documentName: "Tile",
    flags: { [RUTZ_MODULE_ID]: { show: "both", tileMode: "flat" } },
    async update(data) { updates.push(data); }
  };
  const game = { modules: new Map([[RUTZ_MODULE_ID, { active: true, version: SUPPORTED_RUTZ_VERSION }]]) };
  await withGlobalsAsync({ game }, async () => {
    await enableTile(tile, { height: 1.25 });
    assert.equal(updates[0][`flags.${RUTZ_MODULE_ID}.show`], "3d");
    assert.equal(updates[0][`flags.${RUTZ_MODULE_ID}.tileMode`], MANAGED_RUTZ_TILE_MODE);
    assert.deepEqual(updates[0][`flags.${MODULE_ID}`]._managedRutzDisplay, {
      wasSet: true,
      value: "both",
      managedValue: "3d",
      tileModeWasSet: true,
      tileModeValue: "flat",
      managedTileMode: MANAGED_RUTZ_TILE_MODE
    });

    tile.flags[MODULE_ID] = updates[0][`flags.${MODULE_ID}`];
    tile.flags[RUTZ_MODULE_ID].show = "3d";
    tile.flags[RUTZ_MODULE_ID].tileMode = MANAGED_RUTZ_TILE_MODE;
    await disableTile(tile);
    assert.equal(updates[1][`flags.${RUTZ_MODULE_ID}.show`], "both");
    assert.equal(updates[1][`flags.${RUTZ_MODULE_ID}.tileMode`], "flat");
    assert.equal(updates[1][`flags.-=${MODULE_ID}`], null);
  });
});

test("停用时恢复 GM 接管前选择的 2D 与 upright 模式", async () => {
  const updates = [];
  const tile = {
    documentName: "Tile",
    flags: {
      [RUTZ_MODULE_ID]: { show: "2d", tileMode: "upright" }
    },
    async update(data) { updates.push(data); }
  };
  const game = { modules: new Map([[RUTZ_MODULE_ID, { active: true, version: SUPPORTED_RUTZ_VERSION }]]) };
  await withGlobalsAsync({ game }, async () => {
    await enableTile(tile, { height: 1 });
    tile.flags[MODULE_ID] = updates[0][`flags.${MODULE_ID}`];
    tile.flags[RUTZ_MODULE_ID] = { show: "3d", tileMode: MANAGED_RUTZ_TILE_MODE };
    await disableTile(tile);
  });
  assert.equal(updates[1][`flags.${RUTZ_MODULE_ID}.show`], "2d");
  assert.equal(updates[1][`flags.${RUTZ_MODULE_ID}.tileMode`], "upright");
});

test("停用时不覆盖 GM 后续修改的 Rutz 显示值", async () => {
  const updates = [];
  const tile = {
    documentName: "Tile",
    flags: {
      [MODULE_ID]: { enabled: true, _managedRutzDisplay: { wasSet: true, value: "both", managedValue: "3d" } },
      [RUTZ_MODULE_ID]: { show: "2d" }
    },
    async update(data) { updates.push(data); }
  };
  await disableTile(tile);
  assert.deepEqual(updates[0], { [`flags.-=${MODULE_ID}`]: null });
});

test("启用与渲染共用 Rutz 版本判断，版本不符时保留原图块", async () => {
  const originalFlags = {
    [RUTZ_MODULE_ID]: { show: "both" },
    [MODULE_ID]: { enabled: false, custom: "keep" }
  };
  let updateCalls = 0;
  const tile = {
    documentName: "Tile",
    flags: structuredClone(originalFlags),
    async update() { updateCalls++; }
  };
  const game = { modules: new Map([[RUTZ_MODULE_ID, { active: true, version: "2.8.2" }]]) };
  const notices = [];
  const ui = { notifications: { error: (message) => notices.push(message) } };
  await withGlobalsAsync({ game, ui }, async () => {
    assert.deepEqual(checkRutzCompatibility({ active: true, version: SUPPORTED_RUTZ_VERSION }), {
      compatible: true,
      message: ""
    });
    assert.deepEqual(checkRutzCompatibility(), {
      compatible: false,
      message: `立体道具仅兼容 rutz-diorama ${SUPPORTED_RUTZ_VERSION}，当前版本为 2.8.2。`
    });
    await assert.rejects(enableTile(tile), /3\.0\.1.*2\.8\.2.*原图块设置未修改/);

    const warnings = [];
    const originalWarn = console.warn;
    console.warn = (...args) => warnings.push(args);
    try {
      assert.equal(installDioramaAdapter({ renderer: {} }), false);
    } finally {
      console.warn = originalWarn;
    }
    assert.match(String(warnings[0]?.[0]), /3\.0\.1.*2\.8\.2/);
  });
  assert.equal(updateCalls, 0);
  assert.deepEqual(tile.flags, originalFlags);
  assert.match(notices[0], /3\.0\.1.*2\.8\.2.*原图块设置未修改/);
});

test("Rutz 右键配置打开原生 TileConfig，双击事件仍交给图块样式", async () => {
  const scene = { id: "scene-config", tiles: new Map() };
  const calls = [];
  const tile = {
    id: "tile-config",
    parent: scene,
    sheet: { render: (options) => { calls.push(["config", options]); return Promise.resolve("rendered"); } }
  };
  scene.tiles.set(tile.id, tile);
  const originalOpen = function open(id, event) { calls.push(["style", id, event]); return "quick-style"; };
  const api = { open: originalOpen };
  const view = { cfg: { tiles: api } };
  const moduleApi = { view };
  const game = { user: { isGM: true }, modules: new Map([[RUTZ_MODULE_ID, { api: moduleApi }]]) };
  await withGlobalsAsync({ game, canvas: { scene }, ui: { notifications: { error() {} } } }, async () => {
    assert.equal(installNativeTileConfigRoute(view), true);
    assert.equal(await api.open(tile.id), "rendered");
    const event = { type: "dblclick" };
    assert.equal(api.open(tile.id, event), "quick-style");
    const nextView = { cfg: { tiles: api } };
    moduleApi.view = nextView;
    assert.equal(installNativeTileConfigRoute(nextView), true, "复用 tile API 时更新到重新打开的 View");
    assert.equal(await api.open(tile.id), "rendered", "重新打开 View 后右键设置继续走原生 TileConfig");
    assert.equal(api.open(tile.id, event), "quick-style", "重新打开 View 后双击仍走快捷样式");
    assert.deepEqual(calls, [
      ["config", { force: true }],
      ["style", tile.id, event],
      ["config", { force: true }],
      ["style", tile.id, event]
    ]);
    restoreTileApiPicker();
    assert.equal(api.open, originalOpen, "解除适配器时恢复原来的快捷样式入口");
  });
});

test("升级到 3.0.1 后不向旧渲染器安装适配器", () => {
  assert.equal(checkRutzCompatibility({ active: true, version: "3.0.0" }).compatible, false);
  assert.equal(checkRutzCompatibility({ active: true, version: "3.0.1" }).compatible, true);
});

test("Rutz 2.8.1 不进入 3.0 道具路径，也不触发 Tile 刷帧", () => {
  let drawCalls = 0;
  const renderer = { version: 9, _drawAreas() { drawCalls++; } };
  const view = { renderer };
  const previousWarn = console.warn;
  console.warn = () => {};
  try {
    withGlobals({
      game: { modules: new Map([[RUTZ_MODULE_ID, { active: true, version: "2.8.1", api: { view } }]]) },
      canvas: { scene: { id: "scene-3" } }
    }, () => {
      assert.equal(installDioramaAdapter(view), false);
      requestDioramaFrame("scene-3");
      assert.equal(renderer.version, 9, "旧版 Rutz 下 Tile 变化不应触发道具刷帧");
      assert.equal(drawCalls, 0);
    });
  } finally {
    console.warn = previousWarn;
  }
});

test("移动或隐藏道具会刷新原生投影，适配器销毁时恢复原生入口", () => {
  const { globals, renderer, tile, view } = makePlacementContext();
  const rutzModule = { active: true, version: SUPPORTED_RUTZ_VERSION };
  globals.game.modules = new Map([[RUTZ_MODULE_ID, rutzModule]]);
  globals.canvas.visibility = { tokenVision: false };
  tile.elevation = 0;
  const light = { vp: new Float32Array(16) };
  const shadowFbo = {}, mainFbo = {};
  let framebuffer = shadowFbo;
  let failFramebufferLookup = false;
  const drawCalls = [];
  const noop = () => {};
  const lightSource = () => light;
  const standees = noop;
  const standeeLayout = () => [{ t: { id: "tile:tile-1" } }, { t: { id: "token-1" } }];
  const gl = new Proxy({
    createProgram: () => ({}),
    createShader: () => ({}),
    createVertexArray: () => ({}),
    createBuffer: () => ({}),
    getProgramParameter: () => true,
    getShaderParameter: () => true,
    getParameter: (name) => {
      if (failFramebufferLookup) throw new Error("injected draw failure");
      return name === "FRAMEBUFFER_BINDING" ? framebuffer : null;
    },
    drawArrays: () => drawCalls.push(framebuffer)
  }, {
    get(target, key) { return target[key] ?? (/^[A-Z0-9_]+$/.test(key) ? key : noop); }
  });
  Object.assign(renderer, {
    gl, canvas: {}, opts: { ...renderer.opts, shadows: true }, cam: { pitch: 34 },
    shadowFbo, shadowTex: {}, rt: { fbo: mainFbo }, shadowVersion: 0,
    version: 0,
    _light: lightSource, _drawStandees: standees, _standeeLayout: standeeLayout, _drawAreas: noop, destroy: noop,
    pick: noop, _ray: noop, _pickCell: noop
  });
  view.renderer = renderer;
  rutzModule.api = { view };
  withGlobals(globals, () => {
    assert.equal(installDioramaAdapter(view), true);
    assert.deepEqual(renderer._standeeLayout(), [{ t: { id: "token-1" } }]);
    assert.equal(renderer._light(), light);
    assert.equal(renderer.shadowVersion, 1);
    renderer._light();
    assert.equal(renderer.shadowVersion, 1);
    renderer._drawStandees([], {}, light, true);
    assert.deepEqual(drawCalls, [shadowFbo]);
    framebuffer = mainFbo;
    renderer._drawAreas([], { vp: light.vp }, false, {});
    assert.deepEqual(drawCalls, [shadowFbo, mainFbo, mainFbo]);
    tile.x += 100;
    renderer._light();
    assert.equal(renderer.shadowVersion, 2);
    tile.hidden = true;
    globals.game.user.isGM = false;
    renderer._light();
    assert.equal(renderer.shadowVersion, 3);
    framebuffer = shadowFbo;
    renderer._drawStandees([], {}, light, true);
    assert.equal(drawCalls.length, 3);
    // 只保留粒子，主画面下层不写颜色，立牌后仅绘制一遍。
    tile.hidden = false;
    const flags = tile.flags[MODULE_ID];
    tile.flags[MODULE_ID] = {fx:{kind:"butterflies"}};
    renderer._light();
    framebuffer = mainFbo;
    const cam = {vp:light.vp, right:[1,0,0], up:[0,1,0]};
    renderer._drawAreas([],cam,false,{});
    assert.equal(drawCalls.length,3);
    renderer._drawStandees([],cam,light,false);
    renderer._drawAreas([],cam,true,{});
    assert.deepEqual(drawCalls.slice(3),[mainFbo]);
    tile.flags[MODULE_ID] = flags;
    tile.hidden = true;
    renderer._light();
    assert.equal(failFramebufferLookup, false);
    failFramebufferLookup = true;
    const originalWarn = console.warn;
    const warnings = [];
    console.warn = (...args) => warnings.push(args);
    try {
      renderer._drawAreas([], { vp: light.vp }, false, {});
      assert.equal(warnings.length, 0, "无道具批次时跳过 WebGL 状态查询");
      tile.hidden = false;
      renderer._light();
      renderer._drawAreas([], { vp: light.vp }, false, {});
    } finally {
      console.warn = originalWarn;
    }
    assert.match(String(warnings[0]?.[0]), /立体道具绘制发生错误/);
    assert.deepEqual(renderer._standeeLayout(), [
      { t: { id: "tile:tile-1" } },
      { t: { id: "token-1" } }
    ]);
    assert.equal(renderer.version, 1);
    renderer.destroy();
    assert.equal(renderer._light, lightSource);
    assert.equal(renderer._drawStandees, standees);
    assert.equal(renderer._standeeLayout, standeeLayout);
  });
});

test("叠放选择最近的真实箱顶或 GLB 表面，侧壁与地形遮挡时拒绝穿透", () => {
  const { globals, tile, renderer, view } = makePlacementContext();
  tile.flags[MODULE_ID].shape = "beveled-box";
  Object.assign(view, { renderer, _xy: () => [10,20] });
  const preset = { glbAsset:{ dimensions:{width:1.5,depth:1.2} } };
  withGlobals(globals, () => {
    const [{ x,z }] = collectPlacements(renderer,view);
    renderer._ray = () => ({o:[x,6,z],d:[0,-1,0]});
    renderer.standAt = (cx,cz,w,h,rot) => {
      assert.deepEqual([cx,cz,w,h,rot],[x,z,1.5,1.2,0]);
      return .25;
    };
    renderer.pickModel = () => ({ x,y:.5,z,up:1 });
    const pick = (item={}) => pickPropSurface(view,{},item);
    assert.deepEqual(pick(), {x:x*100,y:z*100,liftFt:20});
    assert.equal(pick(preset).liftFt,17.5);
    renderer.pickModel = () => ({ x,y:3,z,up:1 });
    assert.equal(pick().liftFt,30);
    renderer.pickModel = () => ({ x,y:3,z,up:.2 });
    assert.equal(pick(),null);
    renderer._pickCell = () => ({t:1});
    assert.equal(pick(),null);
  });
});

test("程序化酒坛叠放命中盖顶，普通选择仍用圆柱近似",()=>{
  const {globals,view,renderer,tile}=makePlacementContext();
  tile.flags[MODULE_ID].shape="sealed-jar";
  Object.assign(view,{renderer,_xy:()=>[0,0]});
  withGlobals(globals,()=>{
    const [jar]=collectPlacements(renderer,view);
    const o=[jar.x,6,jar.z], d=[0,-1,0];
    renderer._ray=()=>({o,d});
    assert.equal(intersectPlacementRay(o,d,jar,()=>assert.fail("普通选择不应生成网格")),4);
    assert.deepEqual(pickPropSurface(view,{},{}),{x:200,y:200,liftFt:20});
  });
});

test("烟囱快捷附着可命中建筑侧面，地形在前时不选中铁匠铺",()=>{
  const {globals,renderer,view,scene}=makePlacementContext();
  scene.tiles.length=0;
  Object.assign(view,{renderer,_xy:()=>[0,0]});
  renderer._ray=()=>({o:[2,8,2],d:[0,-2,0]});
  renderer.pickModel=()=>({id:"smithy",x:2,y:2,z:2,up:0});
  withGlobals(globals,()=>{
    renderer._pickCell=()=>({t:4});
    assert.equal(pickPlacementHit(view,{}).id,"smithy");
    assert.equal(pickPropSurface(view,{},{}),null);
    renderer._pickCell=()=>({t:2});
    assert.equal(pickPlacementHit(view,{}),null);
  });
});

test("原生墙只遮挡后方模型，转向与降墙后按实际交点判断",()=>{
  const {globals,renderer,view,tile}=makePlacementContext();
  Object.assign(view,{renderer,_xy:()=>[0,0]});
  const wall={id:"wall",ax:1,az:4,ux:0,uz:-1,len:4,y1:5};
  renderer._wallBoxes=[wall];
  renderer._cut={y:.3};
  renderer._cutBox=()=>0;
  renderer._ray=()=>({o:[0,4,2],d:[1,-1,0]});
  renderer.pick=(_x,_y,opts)=>opts.walls ? {type:"wall",id:wall.id} : null;
  renderer.pickModel=()=>({id:"smithy",x:1.5,y:2.5,z:2,up:1});
  tile.flags[MODULE_ID].shape="beveled-box";
  withGlobals(globals,()=>{
    assert.equal(pickPlacementHit(view,{}),null);
    wall.ax=3;
    assert.equal(pickPlacementHit(view,{}).id,"smithy");
    renderer.pickModel=()=>null;
    assert.equal(pickPlacementHit(view,{}).id,tile.id);
    wall.ax=1;
    assert.equal(pickPropSurface(view,{},{}),null);
    renderer._cutBox=()=>1;
    assert.equal(pickPlacementHit(view,{}).id,tile.id);
  });
});

test("启用 Token 视野时原生 GLB 和程序化道具遵循同一探索记忆规则",()=>{
  const {globals,renderer,view,scene}=makePlacementContext();
  scene.tiles.length=0;
  globals.canvas.visibility={tokenVision:true};
  Object.assign(view,{renderer,_xy:()=>[0,0]});
  renderer._ray=()=>({o:[2,4,2],d:[0,-1,0]});
  renderer.pickModel=()=>({id:"smithy",x:2,y:2,z:2,up:1});
  renderer.visOn=true;
  renderer.visAt=()=>0;
  renderer.memAt=()=>0;
  withGlobals(globals,()=>{
    assert.equal(pickPlacementHit(view,{}),null);
    renderer.memAt=()=>.45;
    assert.equal(pickPlacementHit(view,{}).id,"smithy");
    renderer.memAt=()=>0;
    renderer.visAt=()=>1;
    assert.equal(pickPlacementHit(view,{}).id,"smithy");
  });
});

test("叠放与烟囱附着不能穿过关闭的门，打开后仍受后方墙体遮挡",()=>{
  const {globals,renderer,view,scene}=makePlacementContext();
  scene.tiles.length=0;
  Object.assign(view,{renderer,_xy:()=>[0,0]});
  const door={id:"door",ax:0,az:2,ux:1,uz:0,len:4,y0:0,y1:4,open:false};
  renderer._doorBoxes=[door];
  renderer._ray=()=>({o:[2,4,0],d:[0,-.6,.8]});
  renderer.pickModel=()=>({id:"smithy",x:2,y:1,z:4,up:1});
  withGlobals(globals,()=>{
    assert.equal(pickPlacementHit(view,{}),null);
    assert.equal(pickPropSurface(view,{},{}),null);
    door.open=true;
    assert.equal(pickPlacementHit(view,{}).id,"smithy");
    assert.equal(pickPropSurface(view,{},{}).liftFt,10);
    renderer._wallBoxes=[{...door,id:"wall",az:3}];
    renderer.pick=(_x,_y,opts)=>opts.doors ? {type:"door",id:"door"} : {type:"wall",id:"wall"};
    assert.equal(pickPlacementHit(view,{}),null);
    renderer.pick=()=>null;
    door.open=false;
    door.az=5;
    assert.equal(pickPlacementHit(view,{}).id,"smithy");
  });
});

test("F 交互和摆放按同一条射线选择最近模型，前方木箱遮挡后方宝箱",()=>{
  const {globals,renderer,view,scene,tile}=makePlacementContext();
  Object.assign(view,{renderer,_xy:()=>[0,0]});
  globals.canvas.visibility={tokenVision:false};
  const chest={id:"chest",flags:{[RUTZ_MODULE_ID]:{
    tileMode:"model",model:"modules/"+MODULE_ID+"/resource/presets/lacquer-chest.glb"
  }}};
  scene.tiles.push(chest);
  renderer._ray=()=>({o:[2,4,0],d:[0,-.6,.8]});
  renderer.pickModel=()=>({id:chest.id,x:2,y:1,z:4,up:1});
  renderer.pick=()=>({type:"cell"});
  withGlobals(globals,()=>{
    tile.y=300;
    assert.equal(pickPlacementHit(view,{}).id,tile.id);
    assert.equal(interactionAt(view,0,0),null);
    tile.y=500;
    tile.elevation=0;
    assert.equal(pickPlacementHit(view,{}).id,chest.id);
    assert.equal(interactionAt(view,0,0).tile,chest);
    for (const type of ["token","door"]) {
      renderer.pick=()=>({type});
      assert.equal(interactionAt(view,0,0),null);
    }
  });
});
