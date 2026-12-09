import assert from "node:assert/strict";
import test from "node:test";
import { syncDioramaVisionGuard, visionMode } from "../scripts/diorama/diorama-view-state.mjs";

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

function makeGuardView(visionStyle = "explored") {
  const classes = new Set();
  const root = {
    classList: {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name)
    }
  };
  return {
    root,
    setMap() {},
    renderer: {
      opts: { visionStyle },
      setVisionmap(map) {
        this.visOn = Boolean(map);
        return map;
      },
      render() {}
    },
    blocked: () => classes.has("xjzl-diorama-vision-blocked")
  };
}

test("玩家无有效视野源时遮挡，Rutz 更新有效遮罩后恢复显示", () => {
  const visionSources = new Map();
  const canvas = { scene: { id: "scene-a" }, visibility: { tokenVision: true }, effects: { visionSources } };
  withFoundryGlobals({ canvas, game: { user: { isGM: false } } }, () => {
    const view = makeGuardView();
    view._historyKey = "scene-a|";
    syncDioramaVisionGuard(view);
    assert.equal(view.blocked(), true);
    const setVisionmap = view.renderer.setVisionmap;
    const source = { active: true, los: { points: [0, 0, 1, 0, 1, 1] } };
    visionSources.set("token", source);
    syncDioramaVisionGuard(view);
    assert.equal(view.renderer.setVisionmap, setVisionmap);
    assert.equal(view.blocked(), true);
    const map = {};
    assert.equal(view.renderer.setVisionmap(map), map);
    view.renderer.render();
    assert.equal(view.blocked(), false);

    // 视野源短暂失活后保持遮挡，直到 Rutz 提供新的有效遮罩。
    source.active = false;
    syncDioramaVisionGuard(view);
    assert.equal(view.blocked(), true);
    source.active = true;
    syncDioramaVisionGuard(view);
    assert.equal(view.blocked(), true);
    view.renderer.setVisionmap(map);
    view.renderer.render();
    assert.equal(view.blocked(), false);

    source.active = false;
    syncDioramaVisionGuard(view);
    assert.equal(view.blocked(), true);
  });
});

test("关闭 Token 视野后立即解除遮挡", () => {
  const canvas = { scene: { id: "scene-a" }, visibility: { tokenVision: true }, effects: { visionSources: [] } };
  withFoundryGlobals({ canvas, game: { user: { isGM: false } } }, () => {
    const view = makeGuardView();
    view._historyKey = "scene-a|";
    syncDioramaVisionGuard(view);
    view.renderer.setVisionmap(null);
    assert.equal(view.blocked(), true);

    canvas.effects.visionSources.push({ shape: { points: [0, 0, 1, 0, 1, 1] } });
    view.renderer.setVisionmap({});
    view.renderer.render();
    assert.equal(view.blocked(), false);
    canvas.effects.visionSources.length = 0;
    syncDioramaVisionGuard(view);
    assert.equal(view.blocked(), true);

    canvas.visibility.tokenVision = false;
    syncDioramaVisionGuard(view);
    assert.equal(view.blocked(), false);
  });
});

test("切场景地图就绪前保持遮挡，关闭 Token 视野时不显示旧地图", () => {
  const canvas = {
    scene: { id: "scene-a" },
    visibility: { tokenVision: true },
    effects: { visionSources: [] }
  };
  withFoundryGlobals({ canvas, game: { user: { isGM: false } } }, () => {
    const view = makeGuardView("off");
    view.setMap = function setMap(image, cols, rows, uv, grid, presets, historyKey) {
      this._historyKey = historyKey;
      this.renderer.setVisionmap(null);
    };
    view._historyKey = "scene-a|";
    syncDioramaVisionGuard(view);
    view.renderer.setVisionmap(null);
    assert.equal(view.blocked(), true);

    canvas.scene = { id: "scene-b" };
    canvas.visibility.tokenVision = false;
    syncDioramaVisionGuard(view);
    assert.equal(view.blocked(), true);

    view.setMap({}, 10, 10, null, {}, {}, "scene-b|");
    assert.equal(view.blocked(), true);
    assert.equal(view._historyKey, "scene-b|");
    view.renderer.render();
    assert.equal(view.blocked(), false);

    canvas.scene = { id: "scene-a" };
    canvas.visibility.tokenVision = true;
    view._historyKey = "scene-a|";
    canvas.effects.visionSources.push({ los: { points: [0, 0, 1, 0, 1, 1] } });
    syncDioramaVisionGuard(view);
    assert.equal(view.blocked(), false);

    canvas.scene = { id: "scene-b" };
    canvas.visibility.tokenVision = false;
    view._historyKey = "scene-a|";
    syncDioramaVisionGuard(view);
    assert.equal(view.blocked(), true);
    view.setMap({}, 10, 10, null, {}, {}, "scene-b|");
    assert.equal(view.blocked(), true);
    view.renderer.render();
    assert.equal(view.blocked(), false);
  });
});

test("首次打开关闭 Token 视野的场景时等当前地图首帧再解除遮挡", () => {
  const canvas = {
    scene: { id: "scene-b" },
    visibility: { tokenVision: false },
    effects: { visionSources: [] }
  };
  withFoundryGlobals({ canvas, game: { user: { isGM: false } } }, () => {
    const view = makeGuardView();
    syncDioramaVisionGuard(view);
    assert.equal(view.blocked(), true);
    view._historyKey = "scene-b|";
    syncDioramaVisionGuard(view);
    assert.equal(view.blocked(), true);
    view.renderer.render();
    assert.equal(view.blocked(), false);
  });
});

test("恢复视野源后，旧遮罩绘制不解除遮挡，收到新遮罩后才恢复", () => {
  const source = { active: true, los: { points: [0, 0, 1, 0, 1, 1] } };
  const canvas = {
    scene: { id: "scene-a" },
    visibility: { tokenVision: true },
    effects: { visionSources: [source] }
  };
  withFoundryGlobals({ canvas, game: { user: { isGM: false } } }, () => {
    const view = makeGuardView();
    view._historyKey = "scene-a|";
    syncDioramaVisionGuard(view);
    view.renderer.setVisionmap({});
    view.renderer.render();
    assert.equal(view.blocked(), false);

    source.active = false;
    syncDioramaVisionGuard(view);
    assert.equal(view.blocked(), true);
    source.active = true;
    syncDioramaVisionGuard(view);
    view.renderer.render();
    assert.equal(view.blocked(), true);

    view.renderer.setVisionmap({});
    assert.equal(view.blocked(), true);
    view.renderer.render();
    assert.equal(view.blocked(), false);
  });
});

test("已显示时收到空遮罩立即重新遮挡，收到有效遮罩后恢复", () => {
  const canvas = {
    scene: { id: "scene-a" },
    visibility: { tokenVision: true },
    effects: { visionSources: [{ los: { points: [0, 0, 1, 0, 1, 1] } }] }
  };
  withFoundryGlobals({ canvas, game: { user: { isGM: false } } }, () => {
    const view = makeGuardView("explored");
    view._historyKey = "scene-a|";
    syncDioramaVisionGuard(view);
    view.renderer.setVisionmap({});
    view.renderer.render();
    assert.equal(view.blocked(), false);

    view.renderer.setVisionmap(null);
    assert.equal(view.blocked(), true);
    view.renderer.render();
    assert.equal(view.blocked(), true);

    view.renderer.setVisionmap({});
    view.renderer.render();
    assert.equal(view.blocked(), false);
  });
});

test("GM 没有视野源时保留 Rutz 遮罩逻辑", () => {
  const canvas = { visibility: { tokenVision: true }, effects: { visionSources: [] } };
  withFoundryGlobals({ canvas, game: { user: { isGM: true } } }, () => {
    const view = makeGuardView();
    const setVisionmap = view.renderer.setVisionmap;
    syncDioramaVisionGuard(view);
    assert.equal(view.renderer.setVisionmap, setVisionmap);
    view.renderer.setVisionmap(null);
    assert.equal(view.blocked(), false);
  });
});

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
