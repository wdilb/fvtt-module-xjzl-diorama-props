import { isRutz3Compatible } from "./diorama-view-state.mjs";

const states = new WeakMap();
const DEFAULT_OPTIONS = Object.freeze({ lightGain: 1.65, colorTint: 0.65 });

function inheritedDescriptor(object, property) {
  for (let prototype = Object.getPrototypeOf(object); prototype; prototype = Object.getPrototypeOf(prototype)) {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, property);
    if (descriptor) return descriptor;
  }
  return null;
}

/** 用 Canvas 的 lighten 混合减弱 Rutz 光照贴图中重叠光源的亮度叠加。 */
function installMaxColorComposite(context) {
  if (!context || Object.prototype.hasOwnProperty.call(context, "globalCompositeOperation")) return null;
  const descriptor = inheritedDescriptor(context, "globalCompositeOperation");
  if (typeof descriptor?.get !== "function" || typeof descriptor?.set !== "function") return null;
  try {
    const installedDescriptor = {
      configurable: true,
      enumerable: descriptor.enumerable,
      get() { return descriptor.get.call(this); },
      set(value) { descriptor.set.call(this, value === "lighter" ? "lighten" : value); }
    };
    Object.defineProperty(context, "globalCompositeOperation", {
      ...installedDescriptor
    });
    return { context, installedDescriptor };
  } catch (error) {
    console.warn("xjzl-diorama-props | 无法调整 Rutz 光照贴图的重叠合成，保留原有合成。", error);
    return null;
  }
}

function restoreMaxColorComposite(state) {
  if (!state) return;
  const current = Object.getOwnPropertyDescriptor(state.context, "globalCompositeOperation");
  if (current?.get !== state.installedDescriptor.get || current?.set !== state.installedDescriptor.set) return;
  delete state.context.globalCompositeOperation;
}

/**
 * 设置 Rutz 3.0 场景光照强度、染色权重，并校正光源重叠合成。
 * 补丁仅作用于当前渲染器及其专用光照贴图，关闭或卸载视图时恢复原方法。
 */
export function installDioramaLightColorCompat(renderer, enabled = true, options = {}) {
  if (!renderer?.gl || !isRutz3Compatible()) return false;
  const prior = states.get(renderer);
  if (!enabled) return restoreDioramaLightColorCompat(renderer);
  const lightGain = Number(options.lightGain);
  const colorTint = Number(options.colorTint);
  const resolvedOptions = {
    lightGain: Number.isFinite(lightGain) ? Math.max(0, lightGain) : DEFAULT_OPTIONS.lightGain,
    colorTint: Number.isFinite(colorTint) ? Math.max(0, Math.min(1, colorTint)) : DEFAULT_OPTIONS.colorTint
  };
  if (prior) {
    prior.options = resolvedOptions;
    return true;
  }

  const gl = renderer.gl;
  const original = gl.uniform1f;
  if (typeof original !== "function") return false;
  const descriptor = Object.getOwnPropertyDescriptor(gl, "uniform1f");
  const setLightmapOriginal = typeof renderer.setLightmap === "function" ? renderer.setLightmap : null;
  const setLightmapDescriptor = Object.getOwnPropertyDescriptor(renderer, "setLightmap");
  const state = {
    gl,
    original,
    descriptor,
    wrapper: null,
    options: resolvedOptions,
    setLightmapOriginal,
    setLightmapDescriptor,
    setLightmapWrapper: null,
    compositeStates: new Set()
  };
  state.wrapper = function xjzlDioramaLightColorUniform(location, value) {
    const terrainUniforms = renderer.pTerrain?.u;
    const cutUniforms = renderer.pTerrainCut?.u;
    if (location && (location === terrainUniforms?.u_lmTint || location === cutUniforms?.u_lmTint)) {
      value = state.options.colorTint;
    } else if (location && value > 0 && (location === terrainUniforms?.u_lmGain || location === cutUniforms?.u_lmGain)) {
      value = state.options.lightGain;
    }
    return original.call(this, location, value);
  };
  if (setLightmapOriginal) {
    state.setLightmapWrapper = function xjzlDioramaLightmap(cv, animCv) {
      const result = setLightmapOriginal.call(this, cv, animCv);
      if (cv && typeof cv.getContext === "function") {
        let context = null;
        try {
          context = cv.getContext("2d");
        } catch (error) {
          console.debug("xjzl-diorama-props | 读取 Rutz 光照贴图上下文失败。", error);
        }
        // Rutz 复用这张画布，混合模式从下次重绘光照贴图时生效。
        const compositeState = installMaxColorComposite(context);
        if (compositeState) state.compositeStates.add(compositeState);
      }
      return result;
    };
  }
  try {
    gl.uniform1f = state.wrapper;
    if (state.setLightmapWrapper) renderer.setLightmap = state.setLightmapWrapper;
  } catch (error) {
    console.warn("xjzl-diorama-props | 安装光源颜色兼容失败，沿用 Rutz 原有渲染。", error);
    if (gl.uniform1f === state.wrapper) {
      if (descriptor) Object.defineProperty(gl, "uniform1f", descriptor);
      else delete gl.uniform1f;
    }
    return false;
  }
  if (gl.uniform1f !== state.wrapper || (state.setLightmapWrapper && renderer.setLightmap !== state.setLightmapWrapper)) {
    console.warn("xjzl-diorama-props | WebGL uniform1f 不可包装，沿用 Rutz 原有渲染。");
    if (gl.uniform1f === state.wrapper) {
      if (descriptor) Object.defineProperty(gl, "uniform1f", descriptor);
      else delete gl.uniform1f;
    }
    if (state.setLightmapWrapper && renderer.setLightmap === state.setLightmapWrapper) {
      if (setLightmapDescriptor) Object.defineProperty(renderer, "setLightmap", setLightmapDescriptor);
      else delete renderer.setLightmap;
    }
    return false;
  }
  states.set(renderer, state);
  return true;
}

/** 解除渲染方法和贴图画布的包装，贴图像素随 Rutz 下次重绘更新。 */
export function restoreDioramaLightColorCompat(renderer) {
  const state = states.get(renderer);
  if (!state) return false;
  states.delete(renderer);
  let restored = false;
  if (state.gl.uniform1f === state.wrapper) {
    if (state.descriptor) Object.defineProperty(state.gl, "uniform1f", state.descriptor);
    else delete state.gl.uniform1f;
    restored = true;
  }
  if (state.setLightmapWrapper && renderer.setLightmap === state.setLightmapWrapper) {
    if (state.setLightmapDescriptor) Object.defineProperty(renderer, "setLightmap", state.setLightmapDescriptor);
    else delete renderer.setLightmap;
    restored = true;
  }
  for (const compositeState of state.compositeStates) restoreMaxColorComposite(compositeState);
  return restored;
}
