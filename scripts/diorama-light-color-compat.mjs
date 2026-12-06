import { isRutz3Compatible } from "./diorama-view-state.mjs";

const states = new WeakMap();
const FULL_COLOR_TINT = 1;

/**
 * 提高 Rutz 3.0 地形着色器的场景光源染色权重。
 * 补丁仅作用于当前 WebGL 上下文的光色混合 uniform，关闭或卸载视图时恢复原方法。
 */
export function installDioramaLightColorCompat(renderer, enabled = true) {
  if (!renderer?.gl || !isRutz3Compatible()) return false;
  const prior = states.get(renderer);
  if (!enabled) return restoreDioramaLightColorCompat(renderer);
  if (prior) return true;

  const gl = renderer.gl;
  const original = gl.uniform1f;
  if (typeof original !== "function") return false;
  const descriptor = Object.getOwnPropertyDescriptor(gl, "uniform1f");
  const state = { gl, original, descriptor, wrapper: null };
  state.wrapper = function xjzlDioramaLightColorUniform(location, value) {
    if (location && (location === renderer.pTerrain?.u?.u_lmTint || location === renderer.pTerrainCut?.u?.u_lmTint)) {
      value = FULL_COLOR_TINT;
    }
    return original.call(this, location, value);
  };
  try {
    gl.uniform1f = state.wrapper;
  } catch (error) {
    console.warn("xjzl-diorama-props | 安装光源颜色兼容失败，沿用 Rutz 原有渲染。", error);
    return false;
  }
  if (gl.uniform1f !== state.wrapper) {
    console.warn("xjzl-diorama-props | WebGL uniform1f 不可包装，沿用 Rutz 原有渲染。");
    return false;
  }
  states.set(renderer, state);
  return true;
}

/** 恢复安装光色兼容时保存的 WebGL 方法描述符。 */
export function restoreDioramaLightColorCompat(renderer) {
  const state = states.get(renderer);
  if (!state) return false;
  states.delete(renderer);
  if (state.gl.uniform1f !== state.wrapper) return false;
  if (state.descriptor) Object.defineProperty(state.gl, "uniform1f", state.descriptor);
  else delete state.gl.uniform1f;
  return true;
}
