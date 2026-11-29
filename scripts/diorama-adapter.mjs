import { buildBeveledBox } from "./box-geometry.mjs";
import { checkRutzCompatibility, MODULE_ID, RUTZ_MODULE_ID, readAppearance } from "./props-data.mjs";

const VERTEX_STRIDE = 7 * Float32Array.BYTES_PER_ELEMENT;
const rendererStates = new WeakMap();
const startupWarnings = new Set();

const VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location=0) in vec3 a_position;
layout(location=1) in vec4 a_color;
uniform mat4 u_vp;
out vec4 v_color;
out vec2 v_map;
void main() {
  v_color = a_color;
  v_map = a_position.xz;
  gl_Position = u_vp * vec4(a_position, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec4 v_color;
in vec2 v_map;
uniform sampler2D u_vision;
uniform vec2 u_mapSize;
uniform float u_visionOn;
out vec4 outColor;
void main() {
  if (u_visionOn > 0.5 && texture(u_vision, v_map / u_mapSize).r < 0.25) discard;
  outColor = v_color;
}`;

function warnOnce(key, message, error = null) {
  if (startupWarnings.has(key)) return;
  startupWarnings.add(key);
  console.warn(`${MODULE_ID} | ${message}`, error ?? "");
}

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("无法创建 WebGL shader。");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) || "未知 shader 编译错误";
    gl.deleteShader(shader);
    throw new Error(message);
  }
  return shader;
}

function createProgram(gl) {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  let fragment;
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vertex);
    throw new Error("无法创建 WebGL program。");
  }
  try {
    fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || "未知 program 链接错误");
    }
    return program;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  } finally {
    gl.deleteShader(vertex);
    if (fragment) gl.deleteShader(fragment);
  }
}

function snapshotSetupState(gl) {
  return {
    vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
    arrayBuffer: gl.getParameter(gl.ARRAY_BUFFER_BINDING)
  };
}

function createResources(renderer) {
  const gl = renderer.gl;
  const program = createProgram(gl);
  let vao = null;
  let buffer = null;
  try {
    const previous = snapshotSetupState(gl);
    try {
      vao = gl.createVertexArray();
      buffer = gl.createBuffer();
      if (!vao || !buffer) throw new Error("无法创建箱体顶点资源。");
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VERTEX_STRIDE, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, VERTEX_STRIDE, 3 * Float32Array.BYTES_PER_ELEMENT);
    } finally {
      gl.bindVertexArray(previous.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, previous.arrayBuffer);
    }
    return {
      program,
      vao,
      buffer,
      uniforms: {
        vp: gl.getUniformLocation(program, "u_vp"),
        vision: gl.getUniformLocation(program, "u_vision"),
        mapSize: gl.getUniformLocation(program, "u_mapSize"),
        visionOn: gl.getUniformLocation(program, "u_visionOn")
      }
    };
  } catch (error) {
    if (vao) gl.deleteVertexArray(vao);
    if (buffer) gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
    throw error;
  }
}

function documentLevels(scene) {
  const levels = scene?.levels;
  if (!levels) return [];
  if (Array.isArray(levels.contents)) return levels.contents;
  if (Array.isArray(levels)) return levels;
  if (typeof levels.values === "function") return [...levels.values()];
  return [];
}

function viewedLevelId(scene) {
  return documentLevels(scene).length > 1 ? canvas.level?.id ?? null : null;
}

function tileIsOnViewedLevel(tile, levelId) {
  if (!levelId) return true;
  const levels = tile.levels;
  const count = levels?.size ?? levels?.length ?? 0;
  if (!count) return true;
  return typeof levels.has === "function" ? levels.has(levelId) : Array.from(levels).includes(levelId);
}

function rutzSeesAll() {
  if (!game.user?.isGM) return false;
  const rutzSettings = game.settings?.settings;
  if (rutzSettings?.has?.(`${RUTZ_MODULE_ID}.gmSeeAll`) && game.settings.get(RUTZ_MODULE_ID, "gmSeeAll")) return true;

  const controls = ui.controls?.controls;
  const groups = Array.isArray(controls) ? controls : Object.values(controls ?? {});
  for (const group of groups) {
    const tools = Array.isArray(group?.tools) ? group.tools : Object.values(group?.tools ?? {});
    if (tools.some((tool) => tool?.toggle && /gm.?vision/i.test(`${tool.name ?? ""} ${tool.title ?? ""}`) && tool.active)) return true;
  }

  const gmVisionSetting = "gm-vision.active";
  if (game.modules?.get?.("gm-vision")?.active && rutzSettings?.has?.(gmVisionSetting)) {
    return Boolean(game.settings.get("gm-vision", "active"));
  }
  return false;
}

/** 与 Rutz sightmap 使用相同条件，判断当前是否存在可绘制的 Token 视野源。 */
function hasVisionSource() {
  const sources = canvas?.effects?.visionSources;
  const list = typeof sources?.values === "function" ? [...sources.values()] : Array.isArray(sources) ? sources : [];
  return list.some((source) => {
    const shape = source?.los ?? source?.shape;
    const points = Array.isArray(shape) ? shape : shape?.points;
    return source?.active !== false && points?.length >= 6;
  });
}

function currentSceneTiles(scene) {
  const source = scene?.tiles;
  if (Array.isArray(source?.contents)) return source.contents;
  if (Array.isArray(source)) return source;
  if (typeof source?.values === "function") return [...source.values()];
  return [];
}

function tileCenter(tile) {
  const width = Number(tile.width), height = Number(tile.height);
  const anchorX = Number(tile.anchorX ?? tile.texture?.anchorX ?? 0.5);
  const anchorY = Number(tile.anchorY ?? tile.texture?.anchorY ?? 0.5);
  const angle = Number(tile.rotation ?? 0) * Math.PI / 180;
  const dx = (0.5 - anchorX) * width;
  const dy = (0.5 - anchorY) * height;
  return {
    x: Number(tile.x) + dx * Math.cos(angle) - dy * Math.sin(angle),
    y: Number(tile.y) + dx * Math.sin(angle) + dy * Math.cos(angle)
  };
}

/** 收集当前视图中应绘制的箱体，并将图块尺寸和标高换算为 Rutz 渲染单位。 */
export function collectPlacements(renderer, view) {
  const scene = canvas?.scene;
  const dimensions = canvas?.dimensions;
  if (!scene || !dimensions?.size || !renderer?.topAt) return [];
  const levelId = viewedLevelId(scene);
  const expectedHistory = `${scene.id}|${levelId ?? ""}`;
  if (view._historyKey !== expectedHistory) return [];

  const square = canvas.grid?.isSquare ?? canvas.scene.grid?.type === CONST.GRID_TYPES.SQUARE;
  if (!square) return [];
  const rutzSceneFlags = scene.flags?.[RUTZ_MODULE_ID] ?? {};
  const configuredTileRule = rutzSceneFlags.viewTiles;
  // 仅当新字段缺失或无效时，才沿用 Rutz 的旧 hideTiles 规则。
  const tileRule = ["all", "set", "none"].includes(configuredTileRule)
    ? configuredTileRule
    : rutzSceneFlags.hideTiles ? "none" : "all";
  if (tileRule === "none") return [];

  const size = Number(dimensions.size);
  const gridDistance = Number(scene.grid?.distance || dimensions.distance || 5);
  const originX = Math.floor(Number(dimensions.sceneX) / size + 1e-6) * size;
  const originY = Math.floor(Number(dimensions.sceneY) / size + 1e-6) * size;
  if (!(Number.isFinite(originX) && Number.isFinite(originY) && Number.isFinite(gridDistance) && gridDistance > 0 && Number(renderer.cols) > 0 && Number(renderer.rows) > 0)) return [];
  // V14 未设楼层下限时使用 -Infinity；与 Rutz 的 levelFloorFt 一样回退到 0。
  const levelBottom = Number(canvas.level?.elevation?.bottom);
  const currentFloor = levelId && Number.isFinite(levelBottom) ? levelBottom : 0;
  const heightStep = Number(renderer.opts?.heightStep);
  const feetPerLevel = Number(renderer.opts?.ftPerLevel) || 5;
  const placements = [];

  for (const tile of currentSceneTiles(scene)) {
    const appearance = readAppearance(tile);
    if (!appearance) continue;
    if (tile.flags?.[RUTZ_MODULE_ID]?.show !== "2d") {
      warnOnce(`tile-mode:${tile.id}`, `图块「${tile.name ?? tile.id}」的 Rutz 显示模式已改变，立体样机暂不绘制；重新调用 api.enableTile(tile) 可重新应用。`);
      continue;
    }
    if (tile.hidden && !game.user?.isGM) continue;
    const alpha = Number(tile.alpha ?? 1);
    if (!Number.isFinite(alpha) || alpha <= 0.02 || !tileIsOnViewedLevel(tile, levelId)) continue;
    if (canvas.tiles?.get?.(tile.id)?.visible === false) continue;

    const widthPx = Number(tile.width), depthPx = Number(tile.height);
    const width = Math.abs(widthPx) / size, depth = Math.abs(depthPx) / size;
    if (!(Number.isFinite(width) && Number.isFinite(depth) && width > 0 && depth > 0 && Number.isFinite(heightStep) && heightStep > 0)) continue;
    const center = tileCenter(tile);
    const x = (center.x - originX) / size;
    const z = (center.y - originY) / size;
    const ground = renderer.topAt(x, z);
    if (!Number.isFinite(ground) || x < 0 || z < 0 || x >= renderer.cols || z >= renderer.rows) continue;

    const elevation = Number(tile.elevation ?? 0);
    const rotation = Number(tile.rotation ?? 0);
    if (!Number.isFinite(elevation) || !Number.isFinite(rotation)) continue;
    const elevationDelta = (elevation - currentFloor) / feetPerLevel * heightStep;
    placements.push({
      id: tile.id,
      x,
      z,
      width,
      depth,
      rotation,
      // 外观高度以场景格表示，先换成距离单位，再按 Rutz 的每层高度映射到渲染单位。
      height: appearance.height * gridDistance * heightStep / feetPerLevel,
      baseY: ground + elevationDelta,
      alpha: Math.min(1, Math.max(0, alpha)),
      appearance
    });
  }
  return placements;
}

function snapshotDrawState(gl) {
  const activeTexture = gl.getParameter(gl.ACTIVE_TEXTURE);
  gl.activeTexture(gl.TEXTURE6);
  const texture6 = gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.activeTexture(activeTexture);
  return {
    program: gl.getParameter(gl.CURRENT_PROGRAM),
    vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
    arrayBuffer: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
    activeTexture,
    texture6,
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
    blendEquationAlpha: gl.getParameter(gl.BLEND_EQUATION_ALPHA)
  };
}

function restoreDrawState(gl, saved) {
  gl.useProgram(saved.program);
  gl.bindVertexArray(saved.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, saved.arrayBuffer);
  gl.activeTexture(gl.TEXTURE6);
  gl.bindTexture(gl.TEXTURE_2D, saved.texture6);
  gl.activeTexture(saved.activeTexture);
  gl.blendFuncSeparate(saved.blendSrcRgb, saved.blendDstRgb, saved.blendSrcAlpha, saved.blendDstAlpha);
  gl.blendEquationSeparate(saved.blendEquationRgb, saved.blendEquationAlpha);
  gl.depthFunc(saved.depthFunc);
  gl.depthMask(saved.depthMask);
  if (saved.blend) gl.enable(gl.BLEND); else gl.disable(gl.BLEND);
  if (saved.depthTest) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST);
  if (saved.cullFace) gl.enable(gl.CULL_FACE); else gl.disable(gl.CULL_FACE);
}

/** 决定是否采样 Rutz 视野图；玩家在图未就绪时等待，GM 无有效视野源时遵循原生全可见。 */
export function visionMode(renderer) {
  if (globalThis.canvas?.visibility?.tokenVision === false) return { active: false, waitForSource: false };
  if (renderer.opts?.visionStyle === "off" || renderer.visPaused) return { active: false, waitForSource: false };
  const active = typeof renderer._visActive === "function" ? renderer._visActive() : Boolean(renderer.visOn && !renderer.visPaused);
  if (active) return { active: true, waitForSource: false };
  const seesAll = rutzSeesAll();
  const gmWithoutVisionSource = game.user?.isGM && !hasVisionSource();
  return { active: false, waitForSource: !(seesAll || gmWithoutVisionSource) };
}

function drawPlacements(state, renderer, cam, view) {
  const gl = renderer.gl;
  const framebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING);
  if (!renderer.rt?.fbo || framebuffer !== renderer.rt.fbo || !cam?.vp) return;
  if (view.paused) return;

  const vision = visionMode(renderer);
  if (vision.waitForSource) return;
  if (vision.active && !renderer.visTex) {
    warnOnce("vision-texture", "Rutz 视野纹理尚不可用，暂不绘制立体道具。");
    return;
  }

  const placements = collectPlacements(renderer, view);
  if (!placements.length) return;
  let vertexCount = 0;
  const meshes = placements.map((placement) => {
    const mesh = buildBeveledBox(placement);
    vertexCount += mesh.length / 7;
    return mesh;
  });
  if (!vertexCount) return;
  const vertices = new Float32Array(vertexCount * 7);
  let offset = 0;
  for (const mesh of meshes) { vertices.set(mesh, offset); offset += mesh.length; }

  let saved = null;
  try {
    saved = snapshotDrawState(gl);
    gl.bindVertexArray(state.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, state.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
    gl.useProgram(state.program);
    gl.uniformMatrix4fv(state.uniforms.vp, false, cam.vp);
    gl.uniform2f(state.uniforms.mapSize, renderer.cols, renderer.rows);
    gl.uniform1f(state.uniforms.visionOn, vision.active ? 1 : 0);
    gl.uniform1i(state.uniforms.vision, 6);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, vision.active ? renderer.visTex : null);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendEquationSeparate(gl.FUNC_ADD, gl.FUNC_ADD);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLES, 0, vertexCount);
  } finally {
    if (saved) restoreDrawState(gl, saved);
  }
}

function restoreOwnMethod(object, name, descriptor) {
  if (descriptor) Object.defineProperty(object, name, descriptor);
  else delete object[name];
}

function releaseRenderer(renderer, state) {
  if (state.released) return;
  state.released = true;
  state.active = false;
  const gl = renderer.gl;
  if (!gl?.isContextLost?.()) {
    if (state.program) gl.deleteProgram(state.program);
    if (state.buffer) gl.deleteBuffer(state.buffer);
    if (state.vao) gl.deleteVertexArray(state.vao);
  }
  if (renderer._drawAreas === state.drawWrapper) restoreOwnMethod(renderer, "_drawAreas", state.originalDrawDescriptor);
  if (renderer.destroy === state.destroyWrapper) restoreOwnMethod(renderer, "destroy", state.originalDestroyDescriptor);
  rendererStates.delete(renderer);
}

/** 仅在已验证的 Rutz 版本上包装实例绘制入口；其他版本继续使用原生 Diorama。 */
export function installDioramaAdapter(view) {
  const module = game.modules?.get?.(RUTZ_MODULE_ID);
  const compatibility = checkRutzCompatibility(module);
  if (!compatibility.compatible) {
    warnOnce("rutz-version", `${compatibility.message} 当前样机绘制已停用，Rutz 将继续原生绘制。`);
    return false;
  }
  const renderer = view?.renderer;
  if (!renderer || rendererStates.has(renderer)) return Boolean(renderer);
  if (typeof renderer._drawAreas !== "function" || typeof renderer.topAt !== "function" || typeof renderer.destroy !== "function" || !renderer.gl || !renderer.canvas) {
    warnOnce("rutz-interface", "Rutz 私有绘制接口与 2.8.1 基线不符，样机绘制已停用。");
    return false;
  }

  let resources;
  try {
    resources = createResources(renderer);
  } catch (error) {
    warnOnce("resource-create", "箱体绘制资源初始化失败，Diorama 将继续使用原生渲染。", error);
    return false;
  }

  const state = {
    ...resources,
    active: true,
    originalDraw: renderer._drawAreas,
    originalDrawDescriptor: Object.getOwnPropertyDescriptor(renderer, "_drawAreas"),
    originalDestroy: renderer.destroy,
    originalDestroyDescriptor: Object.getOwnPropertyDescriptor(renderer, "destroy")
  };
  const drawWrapper = function xjzlDioramaPropsDrawAreas(list, cam, upper, env, ...rest) {
    if (state.active && upper === false) {
      try {
        drawPlacements(state, this, cam, view);
      } catch (error) {
        state.active = false;
        warnOnce("draw-failure", "箱体绘制发生错误，已停用样机扩展，Rutz 将继续运行。", error);
      }
    }
    return state.originalDraw.call(this, list, cam, upper, env, ...rest);
  };
  const destroyWrapper = function xjzlDioramaPropsDestroy(...args) {
    releaseRenderer(this, state);
    return state.originalDestroy?.apply(this, args);
  };
  state.drawWrapper = drawWrapper;
  state.destroyWrapper = destroyWrapper;
  renderer._drawAreas = drawWrapper;
  if (typeof state.originalDestroy === "function") renderer.destroy = destroyWrapper;
  rendererStates.set(renderer, state);
  return true;
}

/** 通知 Rutz 的空闲帧循环：Tile 几何或显示属性已更新。 */
export function requestDioramaFrame(sceneId) {
  const view = game.modules?.get?.(RUTZ_MODULE_ID)?.api?.view;
  if (!view?.renderer || canvas?.scene?.id !== sceneId) return;
  if (Number.isFinite(view.renderer.version)) view.renderer.version++;
}
