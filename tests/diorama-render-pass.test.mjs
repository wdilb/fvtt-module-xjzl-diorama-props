import assert from "node:assert/strict";
import test from "node:test";
import { deactivateDioramaRenderPass, drawDioramaWorldFireRecords, installDioramaRenderPass } from "../scripts/diorama/diorama-render-pass.mjs";

function makeGl({ failDraw = false } = {}) {
  let state = {
    program: { id: "program-before" },
    vao: { id: "vao-before" },
    arrayBuffer: { id: "buffer-before" },
    activeTexture: 1003,
    textures: new Map([[1000, { id: "texture0-before" }], [1003, { id: "texture3-before" }]]),
    framebuffer: null,
    enabled: new Set([17]),
    depthFunc: 31,
    depthMask: true,
    blendFunc: [41, 42, 43, 44],
    blendEquation: [51, 52],
    premultiply: false
  };
  const constants = {
    ACTIVE_TEXTURE: 1, TEXTURE_BINDING_2D: 2, CURRENT_PROGRAM: 3, VERTEX_ARRAY_BINDING: 4,
    ARRAY_BUFFER_BINDING: 5, FRAMEBUFFER_BINDING: 6, BLEND: 7, DEPTH_TEST: 8, CULL_FACE: 17,
    DEPTH_FUNC: 9, DEPTH_WRITEMASK: 10, BLEND_SRC_RGB: 11, BLEND_DST_RGB: 12,
    BLEND_SRC_ALPHA: 13, BLEND_DST_ALPHA: 14, BLEND_EQUATION_RGB: 15, BLEND_EQUATION_ALPHA: 16,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 18, TEXTURE0: 1000, TEXTURE_2D: 19, ARRAY_BUFFER: 20,
    TRIANGLES: 21, ONE: 22, ONE_MINUS_SRC_ALPHA: 23, FUNC_ADD: 24
  };
  const gl = {
    ...constants,
    getParameter(key) {
      if (key === this.ACTIVE_TEXTURE) return state.activeTexture;
      if (key === this.TEXTURE_BINDING_2D) return state.textures.get(state.activeTexture) ?? null;
      if (key === this.CURRENT_PROGRAM) return state.program;
      if (key === this.VERTEX_ARRAY_BINDING) return state.vao;
      if (key === this.ARRAY_BUFFER_BINDING) return state.arrayBuffer;
      if (key === this.FRAMEBUFFER_BINDING) return state.framebuffer;
      if (key === this.DEPTH_FUNC) return state.depthFunc;
      if (key === this.DEPTH_WRITEMASK) return state.depthMask;
      if (key === this.BLEND_SRC_RGB) return state.blendFunc[0];
      if (key === this.BLEND_DST_RGB) return state.blendFunc[1];
      if (key === this.BLEND_SRC_ALPHA) return state.blendFunc[2];
      if (key === this.BLEND_DST_ALPHA) return state.blendFunc[3];
      if (key === this.BLEND_EQUATION_RGB) return state.blendEquation[0];
      if (key === this.BLEND_EQUATION_ALPHA) return state.blendEquation[1];
      if (key === this.UNPACK_PREMULTIPLY_ALPHA_WEBGL) return state.premultiply;
      throw new Error(`Unknown GL parameter ${key}`);
    },
    isEnabled(key) { return state.enabled.has(key); },
    useProgram(value) { state.program = value; },
    bindVertexArray(value) { state.vao = value; },
    bindBuffer(_target, value) { state.arrayBuffer = value; },
    activeTexture(value) { state.activeTexture = value; },
    bindTexture(_target, value) { state.textures.set(state.activeTexture, value); },
    pixelStorei(_key, value) { state.premultiply = value; },
    enable(key) { state.enabled.add(key); },
    disable(key) { state.enabled.delete(key); },
    blendFuncSeparate(...values) { state.blendFunc = values; },
    blendEquationSeparate(...values) { state.blendEquation = values; },
    depthFunc(value) { state.depthFunc = value; },
    depthMask(value) { state.depthMask = value; },
    uniformMatrix4fv() {}, uniform1i() {}, uniform3fv() {}, uniform4fv() {}, uniform4f() {},
    drawArrays() {
      assert.equal(state.framebuffer, framebuffer, "绘制沿用 Rutz 当前 rt.fbo");
      assert.equal(state.enabled.has(this.DEPTH_TEST), true, "火焰使用场景深度测试");
      assert.equal(state.depthMask, false, "火焰不得写入场景深度");
      assert.equal(state.enabled.has(this.CULL_FACE), false);
      if (failDraw) throw new Error("mock GPU failure");
    }
  };
  const framebuffer = { id: "rutz-main-fbo" };
  state.framebuffer = framebuffer;
  const snapshot = () => ({
    program: state.program,
    vao: state.vao,
    arrayBuffer: state.arrayBuffer,
    activeTexture: state.activeTexture,
    texture0: state.textures.get(1000),
    texture3: state.textures.get(1003),
    blend: state.enabled.has(gl.BLEND),
    depthTest: state.enabled.has(gl.DEPTH_TEST),
    cullFace: state.enabled.has(gl.CULL_FACE),
    depthFunc: state.depthFunc,
    depthMask: state.depthMask,
    blendFunc: [...state.blendFunc],
    blendEquation: [...state.blendEquation],
    premultiply: state.premultiply
  });
  return { gl, framebuffer, snapshot };
}

function makeFireRecord(owner) {
  return {
    source: { id: "atlas" }, owner,
    p0: [0, 0, 0], ax: [1, 0, 0], ay: [0, 1, 0], uv: [0, 0, 1, 1], tint: [1, 0.7, 0.4], alpha: 0.8
  };
}

test("无道具时 FXMaster 火焰走 rt.fbo 深度绘制，GL 失败后恢复覆盖层记录", () => {
  const { gl, framebuffer, snapshot } = makeGl();
  const renderer = {
    gl,
    rt: { fbo: framebuffer },
    pFx: { p: { id: "fx-program" }, u: { u_vp: 1, u_fx: 2, u_p0: 3, u_ax: 4, u_ay: 5, u_uv: 6, u_tint: 7 } },
    quadVao: { id: "rutz-quad" },
    frameNo: 19,
    _fxTexFor() {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.bindTexture(gl.TEXTURE_2D, { id: "uploaded-fire" });
      return { tex: { id: "uploaded-fire" } };
    },
    _fxBlend() {
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    },
    visAt: () => 1
  };
  const view = {};
  const cam = { vp: new Float32Array(16) };
  const owner = { worldFire: true };
  const expectedState = snapshot();
  const previousWarn = console.warn;
  console.warn = () => {};
  try {
    const drawn = drawDioramaWorldFireRecords(renderer, cam, view, [makeFireRecord(owner)]);
    assert.equal(drawn.status, "drawn");
    assert.equal(drawn.count, 1);
    assert.deepEqual(drawn.fallbackRecords, new Set());
    assert.equal(renderer._animFrame, 19, "只有真实绘制时才更新 Rutz 动画帧标记");
    assert.deepEqual(snapshot(), expectedState, "program、VAO、buffer、纹理、混合、深度和 pixelStore 都应还原");
  } finally {
    console.warn = previousWarn;
  }

  const brokenGl = makeGl({ failDraw: true });
  const brokenRenderer = {
    ...renderer,
    gl: brokenGl.gl,
    rt: { fbo: brokenGl.framebuffer },
    _fxTexFor() { return { tex: { id: "uploaded-fire" } }; }
  };
  const brokenState = brokenGl.snapshot();
  console.warn = () => {};
  try {
    const fallback = drawDioramaWorldFireRecords(brokenRenderer, cam, view, [makeFireRecord(owner)]);
    assert.equal(fallback.status, "fallback");
    assert.ok(fallback.fallbackRecords.has(owner), "深度绘制失败时该 FXMaster 记录应回到 PIXI");
    assert.deepEqual(brokenGl.snapshot(), brokenState, "抛错路径也应恢复实际修改过的 WebGL 状态");
  } finally {
    console.warn = previousWarn;
  }
});

test("贴地火焰包装原样透传 _drawAreas 参数、this 和返回值，暂停后安全释放", () => {
  const calls = [];
  const view = { renderer: null, _historyKey: "scene|" };
  const renderer = {
    flatTokens: true,
    _drawAreas(...args) {
      calls.push({ receiver: this, args });
      return "native-result";
    }
  };
  view.renderer = renderer;
  const previousGame = globalThis.game;
  const previousCanvas = globalThis.canvas;
  globalThis.game = { modules: { get: id => id === "rutz-diorama" ? { active: true, version: "3.0.0" } : null } };
  globalThis.canvas = { ready: true, scene: { id: "scene" } };
  try {
    assert.equal(installDioramaRenderPass(renderer, view, () => true), true);
    const args = [["area"], { vp: new Float32Array(16) }, false, { sunCol: [1, 1, 1] }, "extra"];
    assert.equal(renderer._drawAreas(...args), "native-result");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].receiver, renderer);
    assert.deepEqual(calls[0].args, args);
    const installed = renderer._drawAreas;
    assert.equal(deactivateDioramaRenderPass(renderer), true);
    assert.equal(renderer._drawAreas !== installed, true, "仍由本模组持有的包装应恢复原生方法");
    assert.equal(installDioramaRenderPass(renderer, view, () => true), true);
    assert.equal(renderer._drawAreas, installed, "同一 Renderer 恢复时应重用原实例包装");
    assert.equal(deactivateDioramaRenderPass(renderer), true);
  } finally {
    if (previousGame === undefined) delete globalThis.game; else globalThis.game = previousGame;
    if (previousCanvas === undefined) delete globalThis.canvas; else globalThis.canvas = previousCanvas;
  }
});

test("恢复贴地火焰入口时保留暂停期间由第三方替换的 _drawAreas", () => {
  const view = { renderer: null, _historyKey: "scene|" };
  const renderer = {
    _drawAreas() { return "native-result"; }
  };
  view.renderer = renderer;
  const previousGame = globalThis.game;
  const previousCanvas = globalThis.canvas;
  globalThis.game = { modules: { get: id => id === "rutz-diorama" ? { active: true, version: "3.0.0" } : null } };
  globalThis.canvas = { ready: true, scene: { id: "scene" } };
  try {
    assert.equal(installDioramaRenderPass(renderer, view, () => true), true);
    assert.equal(deactivateDioramaRenderPass(renderer), true);

    const thirdParty = function thirdPartyDrawAreas() { return "third-party-result"; };
    renderer._drawAreas = thirdParty;
    assert.equal(installDioramaRenderPass(renderer, view, () => true), false);
    assert.equal(renderer._drawAreas, thirdParty, "恢复时不得覆盖第三方的新方法");
    assert.equal(renderer._drawAreas(), "third-party-result");
  } finally {
    if (previousGame === undefined) delete globalThis.game; else globalThis.game = previousGame;
    if (previousCanvas === undefined) delete globalThis.canvas; else globalThis.canvas = previousCanvas;
  }
});

test("第三方外层包装保留本模组火焰调用链并在恢复后重新启用", () => {
  let activeChecks = 0;
  let nativeCalls = 0;
  let thirdPartyCalls = 0;
  const view = { renderer: null, _historyKey: "stale|" };
  const renderer = {
    _drawAreas() { nativeCalls++; return "native-result"; }
  };
  view.renderer = renderer;
  const previousGame = globalThis.game;
  const previousCanvas = globalThis.canvas;
  globalThis.game = { modules: { get: id => id === "rutz-diorama" ? { active: true, version: "3.0.0" } : null } };
  globalThis.canvas = { ready: true, scene: { id: "scene" } };
  try {
    assert.equal(installDioramaRenderPass(renderer, view, () => { activeChecks++; return true; }), true);
    const fireWrapper = renderer._drawAreas;
    const thirdParty = function thirdPartyDrawAreas(...args) {
      thirdPartyCalls++;
      return fireWrapper.apply(this, args);
    };
    renderer._drawAreas = thirdParty;

    assert.equal(deactivateDioramaRenderPass(renderer), true);
    assert.equal(renderer._drawAreas, thirdParty, "卸载内层包装时应保留第三方外层方法");
    assert.equal(renderer._drawAreas(), "native-result");
    assert.equal(activeChecks, 0, "暂停期间内层包装保持停用");

    assert.equal(installDioramaRenderPass(renderer, view, () => { activeChecks++; return true; }), true);
    assert.equal(renderer._drawAreas, thirdParty, "恢复时只重启仍在调用链中的内层包装");
    assert.equal(renderer._drawAreas(), "native-result");
    assert.equal(activeChecks, 1, "恢复后第三方外层再次转调启用中的内层包装");
    assert.equal(thirdPartyCalls, 2);
    assert.equal(nativeCalls, 2);
  } finally {
    if (previousGame === undefined) delete globalThis.game; else globalThis.game = previousGame;
    if (previousCanvas === undefined) delete globalThis.canvas; else globalThis.canvas = previousCanvas;
  }
});
