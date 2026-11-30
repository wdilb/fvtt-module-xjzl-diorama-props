import assert from "node:assert/strict";
import test from "node:test";
import { collectPlacements, installDioramaAdapter, intersectPlacementRay, placementContainsPoint } from "../scripts/diorama-adapter.mjs";
import {
  checkRutzCompatibility,
  disableTile,
  enableTile,
  MODULE_ID,
  RUTZ_MODULE_ID,
  SUPPORTED_RUTZ_VERSION
} from "../scripts/props-data.mjs";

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
      [RUTZ_MODULE_ID]: { show: "2d" }
    }
  };
  const scene = {
    id: "scene-1",
    levels: [{ id: "level-1" }, { id: "level-2" }],
    tiles: [tile],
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

test("无下限楼层回退到 0，且箱体高度按网格距离换算", () => {
  const { globals, renderer, view } = makePlacementContext();
  withGlobals(globals, () => {
    const [placement] = collectPlacements(renderer, view);
    assert.ok(placement);
    assert.equal(placement.height, 1);
    assert.equal(placement.baseY, 1);
    assert.ok(Number.isFinite(placement.baseY));
  });
});

test("有效 viewTiles=all 优先于旧 hideTiles=true", () => {
  const { globals, renderer, view } = makePlacementContext({ viewTiles: "all", hideTiles: true });
  withGlobals(globals, () => assert.equal(collectPlacements(renderer, view).length, 1));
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
  view.cfg = { tiles: { marks: () => [{ pts: [[1, 1], [2, 1], [2, 2], [1, 2], [1, 1]] }] } };
  withGlobals(globals, () => {
    const [placement] = collectPlacements(renderer, view);
    assert.ok(placement);
    assert.equal(placement.x, 1.5);
    assert.equal(placement.z, 1.5);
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

test("启用和停用立体外观时记录并恢复原始 Rutz 显示值", async () => {
  const updates = [];
  const tile = {
    documentName: "Tile",
    flags: { [RUTZ_MODULE_ID]: { show: "both" } },
    async update(data) { updates.push(data); }
  };
  const game = { modules: new Map([[RUTZ_MODULE_ID, { active: true, version: SUPPORTED_RUTZ_VERSION }]]) };
  await withGlobalsAsync({ game }, async () => {
    await enableTile(tile, { height: 1.25 });
    assert.equal(updates[0][`flags.${RUTZ_MODULE_ID}.show`], "2d");
    assert.deepEqual(updates[0][`flags.${MODULE_ID}`]._managedRutzDisplay, {
      wasSet: true,
      value: "both",
      managedValue: "2d"
    });

    tile.flags[MODULE_ID] = updates[0][`flags.${MODULE_ID}`];
    tile.flags[RUTZ_MODULE_ID].show = "2d";
    await disableTile(tile);
    assert.equal(updates[1][`flags.${RUTZ_MODULE_ID}.show`], "both");
    assert.equal(updates[1][`flags.-=${MODULE_ID}`], null);
  });
});

test("停用时不覆盖 GM 后续修改的 Rutz 显示值", async () => {
  const updates = [];
  const tile = {
    documentName: "Tile",
    flags: {
      [MODULE_ID]: { enabled: true, _managedRutzDisplay: { wasSet: true, value: "both", managedValue: "2d" } },
      [RUTZ_MODULE_ID]: { show: "3d" }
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
      message: `立体箱体仅兼容 rutz-diorama ${SUPPORTED_RUTZ_VERSION}，当前版本为 2.8.2。`
    });
    await assert.rejects(enableTile(tile), /2\.8\.1.*2\.8\.2.*原图块设置未修改/);

    const warnings = [];
    const originalWarn = console.warn;
    console.warn = (...args) => warnings.push(args);
    try {
      assert.equal(installDioramaAdapter({ renderer: {} }), false);
    } finally {
      console.warn = originalWarn;
    }
    assert.match(String(warnings[0]?.[0]), /2\.8\.1.*2\.8\.2/);
  });
  assert.equal(updateCalls, 0);
  assert.deepEqual(tile.flags, originalFlags);
  assert.match(notices[0], /2\.8\.1.*2\.8\.2.*原图块设置未修改/);
});
