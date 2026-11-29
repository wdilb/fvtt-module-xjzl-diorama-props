import assert from "node:assert/strict";
import test from "node:test";
import { collectPlacements, installDioramaAdapter } from "../scripts/diorama-adapter.mjs";
import {
  checkRutzCompatibility,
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
      message: `箱体样机仅兼容 rutz-diorama ${SUPPORTED_RUTZ_VERSION}，当前版本为 2.8.2。`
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
