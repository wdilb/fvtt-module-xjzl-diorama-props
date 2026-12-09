import { collectDioramaWorldFireDraws, restoreDioramaOverlayFire } from "./diorama-fxmaster-compat.mjs";
import { isRutz3Compatible, placementMapIsReady, visionMode } from "./diorama-view-state.mjs";

const passByRenderer = new WeakMap();
const warned = new Set();

function warnOnce(key, message, error = null) {
  if (warned.has(key)) return;
  warned.add(key);
  if (error) console.warn(`xjzl-diorama-props | ${message}`, error);
  else console.warn(`xjzl-diorama-props | ${message}`);
}

function snapshotDrawState(gl) {
  const activeTexture = gl.getParameter(gl.ACTIVE_TEXTURE);
  gl.activeTexture(gl.TEXTURE0);
  const texture0 = gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.activeTexture(activeTexture);
  return {
    program: gl.getParameter(gl.CURRENT_PROGRAM),
    vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
    arrayBuffer: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
    activeTexture,
    texture0,
    blend: gl.isEnabled(gl.BLEND),
    depthTest: gl.isEnabled(gl.DEPTH_TEST),
    cullFace: gl.isEnabled(gl.CULL_FACE),
    depthFunc: gl.getParameter(gl.DEPTH_FUNC),
    depthMask: gl.getParameter(gl.DEPTH_WRITEMASK),
    blendSrcRgb: gl.getParameter(gl.BLEND_SRC_RGB),
    blendDstRgb: gl.getParameter(gl.BLEND_DST_RGB),
    blendSrcAlpha: gl.getParameter(gl.BLEND_SRC_ALPHA),
    blendDstAlpha: gl.getParameter(gl.BLEND_DST_ALPHA),
    blendEquationRgb: gl.getParameter(gl.BLEND_EQUATION_RGB),
    blendEquationAlpha: gl.getParameter(gl.BLEND_EQUATION_ALPHA),
    unpackPremultiplyAlpha: gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL)
  };
}

function restoreDrawState(gl, saved) {
  gl.useProgram(saved.program);
  gl.bindVertexArray(saved.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, saved.arrayBuffer);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, saved.texture0);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, saved.unpackPremultiplyAlpha);
  gl.activeTexture(saved.activeTexture);
  gl.blendFuncSeparate(saved.blendSrcRgb, saved.blendDstRgb, saved.blendSrcAlpha, saved.blendDstAlpha);
  gl.blendEquationSeparate(saved.blendEquationRgb, saved.blendEquationAlpha);
  gl.depthFunc(saved.depthFunc);
  gl.depthMask(saved.depthMask);
  if (saved.blend) gl.enable(gl.BLEND); else gl.disable(gl.BLEND);
  if (saved.depthTest) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST);
  if (saved.cullFace) gl.enable(gl.CULL_FACE); else gl.disable(gl.CULL_FACE);
}

function restoreFireFallback(view, records = null) {
  try {
    restoreDioramaOverlayFire(view, records);
  } catch (error) {
    warnOnce("fire-fallback", "恢复 FXMaster 贴地火焰覆盖层失败。", error);
  }
}

/** 在当前 Rutz 3.0 主画面深度目标绘制火焰；失败时恢复对应 FXMaster PIXI 记录。 */
export function drawDioramaWorldFire(renderer, cam, view, flat, deferred = false) {
  let draws;
  try {
    draws = collectDioramaWorldFireDraws(view, renderer, cam, flat, deferred);
  } catch (error) {
    restoreFireFallback(view);
    warnOnce("world-fire-collect", "采集贴地火焰失败，已回退至 FXMaster 覆盖层。", error);
    return { status: "fallback", count: 0, fallbackRecords: null };
  }
  if (!draws.length) return { status: deferred ? "deferred" : "empty", count: 0, fallbackRecords: new Set() };

  return drawDioramaWorldFireRecords(renderer, cam, view, draws);
}

/** 按 FXMaster 火焰记录绘制 Rutz 深度四边形，便于独立验证无道具场景。 */
export function drawDioramaWorldFireRecords(renderer, cam, view, draws) {
  if (!Array.isArray(draws) || draws.length === 0) return { status: "empty", count: 0, fallbackRecords: new Set() };
  const gl = renderer?.gl;
  const pFx = renderer?.pFx;
  const quadVao = renderer?.quadVao;
  let saved = null;
  let drawn = 0;
  try {
    const targetReady = gl && renderer?.rt?.fbo
      && gl.getParameter?.(gl.FRAMEBUFFER_BINDING) === renderer.rt.fbo;
    const resourcesReady = pFx?.p && quadVao && cam?.vp
      && typeof renderer?._fxTexFor === "function"
      && typeof renderer?._fxBlend === "function"
      && typeof renderer?.visAt === "function";
    if (!targetReady || !resourcesReady) {
      restoreFireFallback(view);
      warnOnce("world-fire-interface", "Rutz 3.0 火焰深度入口或绘制资源不可用，已回退至 FXMaster 覆盖层。");
      return { status: "fallback", count: 0, fallbackRecords: new Set(draws.map(({ owner }) => owner)) };
    }

    // 空记录在上方退出；只有确实进入绘制时才查询和保存 WebGL 状态。
    saved = snapshotDrawState(gl);
    gl.activeTexture(gl.TEXTURE0);
    const atlases = new Map();
    const failedRecords = new Set();
    let uploadError = null;
    for (const { source, owner } of draws) {
      if (!atlases.has(source)) {
        try {
          atlases.set(source, renderer._fxTexFor(source, false));
        } catch (error) {
          atlases.set(source, null);
          uploadError ??= error;
        }
      }
      if (!atlases.get(source)?.tex) failedRecords.add(owner);
    }
    if (failedRecords.size) {
      restoreFireFallback(view, failedRecords);
      warnOnce("world-fire-texture", "个别火焰图集上传失败，该效果已回退至 FXMaster 覆盖层。", uploadError);
    }

    const fireDraws = draws.filter(({ owner }) => !failedRecords.has(owner) && owner?.worldFire);
    gl.useProgram(pFx.p);
    gl.bindVertexArray(quadVao);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    renderer._fxBlend(false);
    const u = pFx.u;
    gl.uniformMatrix4fv(u.u_vp, false, cam.vp);
    gl.uniform1i(u.u_fx, 0);
    let boundTexture;
    for (const { source, owner, p0, ax, ay, uv, tint, alpha } of fireDraws) {
      if (!owner.worldFire) continue;
      const tex = atlases.get(source).tex;
      if (tex !== boundTexture) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        boundTexture = tex;
      }
      gl.uniform3fv(u.u_p0, p0);
      gl.uniform3fv(u.u_ax, ax);
      gl.uniform3fv(u.u_ay, ay);
      gl.uniform4fv(u.u_uv, uv);
      gl.uniform4f(u.u_tint, tint[0], tint[1], tint[2], alpha);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      drawn++;
      renderer._animFrame = renderer.frameNo;
    }
    return { status: "drawn", count: drawn, fallbackRecords: failedRecords };
  } catch (error) {
    restoreFireFallback(view);
    warnOnce("world-fire-draw", "火焰深度绘制失败，已回退至 FXMaster 覆盖层。", error);
    return { status: "fallback", count: drawn, fallbackRecords: new Set(draws.map(({ owner }) => owner)) };
  } finally {
    if (saved) {
      try {
        restoreDrawState(gl, saved);
      } catch (error) {
        restoreFireFallback(view);
        warnOnce("world-fire-state", "火焰绘制后的 WebGL 状态还原失败，已回退至 FXMaster 覆盖层。", error);
      }
    }
  }
}

/** 按 Rutz 3.0 的 `_drawAreas` 顺序独立接入贴地火焰，不依赖原创道具渲染器。 */
export function installDioramaRenderPass(renderer, view, isActive = () => true) {
  if (!renderer || !view || !isRutz3Compatible() || typeof renderer._drawAreas !== "function") return false;
  const existing = passByRenderer.get(renderer);
  if (existing) {
    existing.view = view;
    existing.isActive = isActive;
    if (renderer._drawAreas === existing.wrapper) {
      existing.active = true;
      existing.detached = false;
      return true;
    }
    if (renderer._drawAreas === existing.original) {
      renderer._drawAreas = existing.wrapper;
      existing.active = true;
      existing.detached = false;
      return true;
    }
    if (!existing.detached) {
      // 第三方包装仍可能在调用链外层；恢复本模组内层即可，不能替换外层方法。
      existing.active = true;
      return true;
    }
    // 暂停期间若第三方接管了该方法，保留它的实现并沿用 FXMaster 的 PIXI 路径。
    existing.active = false;
    return false;
  }

  const state = {
    renderer,
    view,
    isActive,
    active: true,
    original: renderer._drawAreas,
    descriptor: Object.getOwnPropertyDescriptor(renderer, "_drawAreas"),
    wrapper: null,
    detached: false
  };
  state.wrapper = function xjzlDioramaFireDrawAreas(...args) {
    const [list, cam, upper, env] = args;
    let canDraw = false;
    let flat = false;
    let deferred = false;
    try {
      canDraw = state.active && this === state.view.renderer && state.isActive()
        && globalThis.canvas?.ready !== false
        && placementMapIsReady(state.view, globalThis.canvas?.scene?.id, globalThis.canvas?.level?.id ?? null, globalThis.canvas?.scene);
      flat = this.flatTokens === true;
      if (canDraw) {
        const vision = visionMode(this);
        deferred = Boolean(state.view.paused || vision.waitForSource || (vision.active && !this.visTex));
      }
    } catch (error) {
      warnOnce("world-fire-state-check", "检查贴地火焰渲染状态失败，当前帧沿用 Rutz 原生路径。", error);
      canDraw = false;
    }

    if (canDraw && upper === true && !flat) {
      try { drawDioramaWorldFire(this, cam, state.view, false, deferred); }
      catch (error) { restoreFireFallback(state.view); warnOnce("world-fire-pass", "贴地火焰渲染入口失败。", error); }
    }
    const result = state.original.apply(this, args);
    if (canDraw && upper === false && flat) {
      try { drawDioramaWorldFire(this, cam, state.view, true, deferred); }
      catch (error) { restoreFireFallback(state.view); warnOnce("world-fire-pass", "贴地火焰渲染入口失败。", error); }
    }
    return result;
  };
  renderer._drawAreas = state.wrapper;
  passByRenderer.set(renderer, state);
  return true;
}

/** 暂停或切换视图时停用火焰入口，并在仍拥有实例属性时恢复原描述符。 */
export function deactivateDioramaRenderPass(renderer) {
  const state = passByRenderer.get(renderer);
  if (!state) return false;
  state.active = false;
  if (renderer._drawAreas === state.wrapper) {
    if (state.descriptor) Object.defineProperty(renderer, "_drawAreas", state.descriptor);
    else delete renderer._drawAreas;
    state.detached = true;
  }
  return true;
}
