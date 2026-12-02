import assert from "node:assert/strict";
import test from "node:test";
import { visionMode } from "../scripts/diorama-view-state.mjs";

function withFoundryGlobals(values, callback) {
  const keys = Object.keys(values);
  const previous = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(values)) globalThis[key] = value;
  try {
    callback();
  } finally {
    for (const key of keys) {
      const descriptor = previous.get(key);
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
}

test("Token 视野关闭时，非全知 GM 不等待视野贴图并以无遮罩模式绘制", () => {
  withFoundryGlobals({
    canvas: { visibility: { tokenVision: false } },
    game: { user: { isGM: true }, settings: { settings: new Map() }, modules: new Map() },
    ui: { controls: { controls: [] } }
  }, () => {
    assert.deepEqual(visionMode({ opts: { visionStyle: "explored" }, visPaused: false, _visActive: () => false }), {
      active: false,
      waitForSource: false
    });
  });
});

test("Token 视野开启且视野贴图有效时，继续启用视野采样", () => {
  withFoundryGlobals({ canvas: { visibility: { tokenVision: true } } }, () => {
    assert.deepEqual(visionMode({ opts: { visionStyle: "explored" }, visPaused: false, _visActive: () => true }), {
      active: true,
      waitForSource: false
    });
  });
});

test("Token 视野开启且存在视野源、贴图尚未就绪时，普通玩家仍等待", () => {
  withFoundryGlobals({
    canvas: {
      visibility: { tokenVision: true },
      effects: { visionSources: [{ active: true, los: { points: [0, 0, 1, 0, 1, 1] } }] }
    },
    game: { user: { isGM: false }, settings: { settings: new Map() }, modules: new Map() },
    ui: { controls: { controls: [] } }
  }, () => {
    assert.deepEqual(visionMode({ opts: { visionStyle: "explored" }, visPaused: false, _visActive: () => false }), {
      active: false,
      waitForSource: true
    });
  });
});

test("Token 视野开启但没有有效视野源时，普通玩家仍等待以保护迷雾区域", () => {
  withFoundryGlobals({
    canvas: { visibility: { tokenVision: true }, effects: { visionSources: [] } },
    game: { user: { isGM: false }, settings: { settings: new Map() }, modules: new Map() },
    ui: { controls: { controls: [] } }
  }, () => {
    assert.deepEqual(visionMode({ opts: { visionStyle: "explored" }, visPaused: false, _visActive: () => false }), {
      active: false,
      waitForSource: true
    });
  });
});

test("Token 视野开启但 GM 没有有效视野源时，按 Foundry 原生全可见绘制", () => {
  withFoundryGlobals({
    canvas: { visibility: { tokenVision: true }, effects: { visionSources: [] } },
    game: { user: { isGM: true }, settings: { settings: new Map() }, modules: new Map() },
    ui: { controls: { controls: [] } }
  }, () => {
    assert.deepEqual(visionMode({ opts: { visionStyle: "explored" }, visPaused: false, _visActive: () => false }), {
      active: false,
      waitForSource: false
    });
  });
});

test("GM 有有效视野源但 Rutz 贴图尚未就绪时，仍等待贴图", () => {
  withFoundryGlobals({
    canvas: {
      visibility: { tokenVision: true },
      effects: { visionSources: [{ active: true, los: { points: [0, 0, 1, 0, 1, 1] } }] }
    },
    game: { user: { isGM: true }, settings: { settings: new Map() }, modules: new Map() },
    ui: { controls: { controls: [] } }
  }, () => {
    assert.deepEqual(visionMode({ opts: { visionStyle: "explored" }, visPaused: false, _visActive: () => false }), {
      active: false,
      waitForSource: true
    });
  });
});
