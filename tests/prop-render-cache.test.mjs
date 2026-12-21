import assert from "node:assert/strict";
import test from "node:test";
import { installDioramaAdapter, placementVisibleForPicking } from "../scripts/props/diorama-adapter.mjs";
import { MODULE_ID, RUTZ_MODULE_ID, IRONBOUND_CRATE_SIDE_TEXTURE } from "../scripts/props/props-data.mjs";

function tile(id, x, topTexture = `modules/${MODULE_ID}/resource/materials/ironbound-crate-top.png`) {
  return {
    id,
    documentName: "Tile",
    x,
    y: 200,
    width: 200,
    height: 200,
    rotation: 0,
    elevation: 0,
    alpha: 1,
    flags: {
      [MODULE_ID]: {
        version: 1,
        enabled: true,
        shape: "beveled-box",
        height: 0.78,
        footprintScale: 0.92,
        topTexture,
        sideTexture: IRONBOUND_CRATE_SIDE_TEXTURE
      }
    }
  };
}

function withGlobals(values, callback) {
  const descriptors = new Map(Object.keys(values).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(values)) globalThis[key] = value;
  try {
    return callback();
  } finally {
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
}

function squareMark(cx, cz) {
  return { pts: [[cx - 1, cz - 1], [cx + 1, cz - 1], [cx + 1, cz + 1], [cx - 1, cz + 1]] };
}

test("静态材质只上传脏批次，房屋拾取复用当前变换的网格", () => {
  const first = tile("crate-1", 200);
  const sameMaterial = tile("crate-2", 450);
  const otherMaterial = tile("crate-3", 700, "modules/test/alternate-top.png");
  const tiles = [first, sameMaterial, otherMaterial];
  tiles.get = (id) => tiles.find((entry) => entry.id === id);
  const scene = {
    id: "scene-1",
    levels: [{ id: "level-1" }, { id: "level-2" }],
    tiles,
    grid: { distance: 5 },
    flags: { [RUTZ_MODULE_ID]: { viewTiles: "all" } }
  };
  const shadowFbo = {}, mainFbo = {};
  let framebuffer = shadowFbo;
  let currentBuffer = null, currentVao = null, nextHandle = 1;
  const uploads = [];
  const gl = new Proxy({
    createProgram: () => ({}),
    createShader: () => ({}),
    createVertexArray: () => ({ id: nextHandle++ }),
    createBuffer: () => ({ id: nextHandle++ }),
    getProgramParameter: () => true,
    getShaderParameter: () => true,
    getParameter: (name) => {
      if (name === "FRAMEBUFFER_BINDING") return framebuffer;
      if (name === "ARRAY_BUFFER_BINDING") return currentBuffer;
      if (name === "VERTEX_ARRAY_BINDING") return currentVao;
      return null;
    },
    bindBuffer: (_target, buffer) => { currentBuffer = buffer; },
    bindVertexArray: (vao) => { currentVao = vao; },
    bufferData: (_target, data, usage) => uploads.push({ buffer: currentBuffer, usage, bytes: data.byteLength }),
    drawArrays() {}
  }, {
    get(target, key) { return target[key] ?? (/^[A-Z0-9_]+$/.test(key) ? key : () => {}); }
  });
  const light = { vp: new Float32Array(16) };
  const renderer = {
    gl,
    canvas: {},
    cols: 10,
    rows: 10,
    opts: { heightStep: 0.5, ftPerLevel: 5, shadows: true },
    cam: { pitch: 34, yaw: 0 },
    shadowFbo,
    shadowTex: {},
    shadowVersion: 0,
    rt: { fbo: mainFbo },
    topAt: () => 0,
    _light: () => light,
    _drawStandees() {},
    _standeeLayout: () => [],
    _drawAreas() {},
    destroy() {},
    pick: () => null,
    _ray: () => null,
    _pickCell: () => null
  };
  const view = { _historyKey: "scene-1|level-1", renderer };
  const controlled = [];
  const globals = {
    canvas: {
      scene,
      level: { id: "level-1", elevation: { bottom: 0 } },
      dimensions: { size: 100, sceneX: 0, sceneY: 0, distance: 5 },
      grid: { isSquare: true },
      tiles: { controlled, get: () => ({ visible: true }) },
      visibility: { tokenVision: false }
    },
    game: {
      user: { isGM: true },
      modules: new Map([[RUTZ_MODULE_ID, { active: true, version: "3.0.1", api: { view } }]])
    },
    Image: class { set src(value) { this.source = value; } }
  };
  const staticUploads = () => uploads.filter(({ usage }) => usage === gl.STATIC_DRAW);
  const dynamicUploads = () => uploads.filter(({ usage }) => usage === gl.DYNAMIC_DRAW);
  const renderBothPasses = () => {
    renderer._drawStandees([], {}, light, true);
    framebuffer = mainFbo;
    renderer._drawAreas([], { vp: light.vp }, false, {});
    framebuffer = shadowFbo;
  };

  withGlobals(globals, () => {
    assert.equal(installDioramaAdapter(view), true);
    renderer._light();
    assert.equal(staticUploads().length, 0, "准备帧快照时不上传 GPU 缓冲");
    renderBothPasses();
    assert.equal(staticUploads().length, 2, "初次绘制为两个静态材质批次各上传一次");

    renderer.cam.yaw += 10;
    renderer._light();
    renderBothPasses();
    assert.equal(staticUploads().length, 2, "只转动镜头时静态模型缓冲零上传");

    first.x += 100;
    renderer._light();
    renderBothPasses();
    assert.equal(staticUploads().length, 3, "修改一个木箱只上传它所属的材质批次一次");

    controlled.push({ document: first });
    let mark = squareMark(4, 3);
    view.cfg = { tiles: { marks: () => [mark] } };
    renderer._light();
    const dynamicBeforePreview = dynamicUploads().length;
    renderer._drawStandees([], {}, light, true);
    assert.equal(staticUploads().length, 4, "进入拖动时静态批次只交接一次");
    assert.equal(dynamicUploads().length, dynamicBeforePreview + 1, "拖动模型写入独立预览缓冲");
    const previewBuffer = dynamicUploads().at(-1).buffer;
    framebuffer = mainFbo;
    renderer._drawAreas([], { vp: light.vp }, false, {});
    framebuffer = shadowFbo;

    mark = squareMark(4.5, 3);
    renderer._light();
    const previewUploadsBeforeMove = dynamicUploads().filter(({ buffer }) => buffer === previewBuffer).length;
    renderer._drawStandees([], {}, light, true);
    assert.equal(staticUploads().length, 4, "拖动过程中静态模型缓冲保持不变");
    assert.equal(dynamicUploads().filter(({ buffer }) => buffer === previewBuffer).length, previewUploadsBeforeMove + 1,
      "拖动过程中只更新预览模型缓冲");
    framebuffer = mainFbo;
    renderer._drawAreas([], { vp: light.vp }, false, {});
    framebuffer = shadowFbo;

    controlled.length = 0;
    view.cfg.tiles.marks = () => [];
    renderer._light();
    renderBothPasses();
    assert.equal(staticUploads().length, 5, "结束拖动时最终静态批次只交接一次");

    first.flags[MODULE_ID].shape = "plaster-house";
    first.flags[MODULE_ID].height = 2;
    view._tileOn = true;
    const pickHouseAt = (x, z, expectedBuilds) => {
      renderer._ray = () => ({ o: [x, 5, z], d: [0, -1, 0] });
      let meshBuilds = 0;
      const float32Array = new Proxy(Float32Array, {
        construct(target, args) {
          // 网格生成把顶点数组转换为 Float32Array。
          if (Array.isArray(args[0])) meshBuilds++;
          return Reflect.construct(target, args);
        }
      });
      withGlobals({ Float32Array: float32Array }, () => {
        assert.equal(renderer.pick(0, 0)?.id, `tile:${first.id}`);
      });
      assert.equal(meshBuilds, expectedBuilds);
    };

    renderer._light();
    pickHouseAt(3, 2, 0);
    pickHouseAt(3, 2, 0);
    first.x = 150;
    pickHouseAt(1.5, 2, 1); // 渲染尚未刷新，拾取不能使用移动前的静态网格。
    controlled.push({ document: first });
    view.cfg.tiles.marks = () => [squareMark(4, 5)];
    renderer._light();
    pickHouseAt(4, 5, 0);
    view.cfg.tiles.marks = () => [squareMark(6, 5)];
    pickHouseAt(6, 5, 1); // 预览位置再次变化时沿用当前拾取变换。
    renderer.destroy();
  });
});

test("道具拾取沿用 Rutz 模型图块的视野与记忆阈值", () => {
  const placement = { x: 2, z: 3 };
  const visibility = { active: true, waitForSource: false };
  const renderer = {
    _visActive: () => true,
    visAt: (x, z) => x === 1.7 && z === 2.7 ? 0.35 : 0,
    memAt: () => 0
  };
  assert.equal(placementVisibleForPicking(renderer, placement, visibility), true, "偏移采样达到可见阈值即可拾取");
  renderer.visAt = () => 0;
  renderer.memAt = () => 0.4;
  assert.equal(placementVisibleForPicking(renderer, placement, visibility), true, "达到记忆阈值的实体仍可拾取");
  renderer.memAt = () => 0.39;
  assert.equal(placementVisibleForPicking(renderer, placement, visibility), false, "雾下且未探索的实体不可拾取");
  assert.equal(placementVisibleForPicking(renderer, placement, { active: false, waitForSource: false }), true,
    "Rutz 关闭视野过滤时保留拾取");
  assert.equal(placementVisibleForPicking(renderer, placement, { active: false, waitForSource: true }), false,
    "视野源未就绪时暂缓拾取");
});
