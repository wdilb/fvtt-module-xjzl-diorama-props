import { buildBeveledBox } from "./box-geometry.mjs";
import { checkRutzCompatibility, MODULE_ID, RUTZ_MODULE_ID, readAppearance } from "./props-data.mjs";
import { openPropBrowser } from "./prop-browser.mjs";

const VERTEX_STRIDE = 11 * Float32Array.BYTES_PER_ELEMENT;
const rendererStates = new WeakMap();
const startupWarnings = new Set();
let tileApiPickState = null;

const VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location=0) in vec3 a_position;
layout(location=1) in vec4 a_color;
layout(location=2) in vec2 a_uv;
layout(location=3) in float a_surface;
layout(location=4) in float a_shade;
uniform mat4 u_vp;
out vec4 v_color;
out vec2 v_map;
out vec2 v_uv;
out float v_surface;
out float v_shade;
void main() {
  v_color = a_color;
  v_map = a_position.xz;
  v_uv = a_uv;
  v_surface = a_surface;
  v_shade = a_shade;
  gl_Position = u_vp * vec4(a_position, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec4 v_color;
in vec2 v_map;
in vec2 v_uv;
in float v_surface;
in float v_shade;
uniform sampler2D u_vision;
uniform sampler2D u_topTexture;
uniform sampler2D u_sideTexture;
uniform vec2 u_mapSize;
uniform float u_visionOn;
uniform float u_topTextureOn;
uniform float u_sideTextureOn;
out vec4 outColor;
void main() {
  if (u_visionOn > 0.5 && texture(u_vision, v_map / u_mapSize).r < 0.25) discard;
  vec4 color = v_color;
  if (v_surface < 0.5 && u_topTextureOn > 0.5) {
    vec4 material = texture(u_topTexture, v_uv);
    color = vec4(material.rgb, material.a * v_color.a);
  } else if (v_surface > 0.5 && u_sideTextureOn > 0.5) {
    vec4 material = texture(u_sideTexture, v_uv);
    color = vec4(material.rgb * v_shade, material.a * v_color.a);
  }
  if (color.a < 0.02) discard;
  outColor = color;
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
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, VERTEX_STRIDE, 7 * Float32Array.BYTES_PER_ELEMENT);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 1, gl.FLOAT, false, VERTEX_STRIDE, 9 * Float32Array.BYTES_PER_ELEMENT);
      gl.enableVertexAttribArray(4);
      gl.vertexAttribPointer(4, 1, gl.FLOAT, false, VERTEX_STRIDE, 10 * Float32Array.BYTES_PER_ELEMENT);
    } finally {
      gl.bindVertexArray(previous.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, previous.arrayBuffer);
    }
    return {
      renderer,
      program,
      vao,
      buffer,
      textures: new Map(),
      uniforms: {
        vp: gl.getUniformLocation(program, "u_vp"),
        vision: gl.getUniformLocation(program, "u_vision"),
        topTexture: gl.getUniformLocation(program, "u_topTexture"),
        sideTexture: gl.getUniformLocation(program, "u_sideTexture"),
        mapSize: gl.getUniformLocation(program, "u_mapSize"),
        visionOn: gl.getUniformLocation(program, "u_visionOn"),
        topTextureOn: gl.getUniformLocation(program, "u_topTextureOn"),
        sideTextureOn: gl.getUniformLocation(program, "u_sideTextureOn")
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

/** 读取 Rutz 正在拖动/缩放时用于选框的临时角点，保持箱体与手柄同步。 */
function transientTileTransforms(view) {
  const selected = (canvas?.tiles?.controlled ?? []).map((placeable) => placeable?.document ? placeable : null).filter(Boolean);
  const tileApi = view?.cfg?.tiles;
  if (!selected.length || typeof tileApi?.marks !== "function") return new Map();
  let marks;
  try {
    marks = tileApi.marks();
  } catch (error) {
    warnOnce("tile-preview-marks", "无法读取 Rutz 图块临时变换，立体图块将沿用已提交位置。", error);
    return new Map();
  }
  if (!Array.isArray(marks)) return new Map();

  const transforms = new Map();
  // Rutz 2.8.1 的 marks() 与 pickedTiles() 使用相同的 controlled 顺序，标记本身不包含 Tile ID。
  for (let index = 0; index < Math.min(selected.length, marks.length); index++) {
    const points = marks[index]?.pts?.slice(0, 4);
    if (!Array.isArray(points) || points.length !== 4 || points.some((point) => !Number.isFinite(point?.[0]) || !Number.isFinite(point?.[1]))) continue;
    // marks() 已按 Rutz gridFrame 的对齐原点换算成格坐标；不可再叠加背景偏移。
    const normalized = points;
    const center = normalized.reduce((sum, point) => [sum[0] + point[0] / 4, sum[1] + point[1] / 4], [0, 0]);
    const width = Math.hypot(normalized[1][0] - normalized[0][0], normalized[1][1] - normalized[0][1]);
    const depth = Math.hypot(normalized[2][0] - normalized[1][0], normalized[2][1] - normalized[1][1]);
    if (!(width > 0 && depth > 0)) continue;
    transforms.set(selected[index].document.id, {
      x: center[0],
      z: center[1],
      width,
      depth,
      rotation: Math.atan2(normalized[1][1] - normalized[0][1], normalized[1][0] - normalized[0][0]) * 180 / Math.PI
    });
  }
  return transforms;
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
  const previewTransforms = transientTileTransforms(view);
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
      warnOnce(`tile-mode:${tile.id}`, `图块「${tile.name ?? tile.id}」的 Rutz 显示模式已改变，立体道具暂不绘制；可在战术视图的立体道具面板中重新应用外观。`);
      continue;
    }
    if (tile.hidden && !game.user?.isGM) continue;
    const alpha = Number(tile.alpha ?? 1);
    if (!Number.isFinite(alpha) || alpha <= 0.02 || !tileIsOnViewedLevel(tile, levelId)) continue;
    if (canvas.tiles?.get?.(tile.id)?.visible === false) continue;

    const preview = previewTransforms.get(tile.id);
    const widthPx = Number(tile.width), depthPx = Number(tile.height);
    const width = preview?.width ?? Math.abs(widthPx) / size;
    const depth = preview?.depth ?? Math.abs(depthPx) / size;
    if (!(Number.isFinite(width) && Number.isFinite(depth) && width > 0 && depth > 0 && Number.isFinite(heightStep) && heightStep > 0)) continue;
    const center = preview ?? tileCenter(tile);
    const x = preview ? preview.x : (center.x - originX) / size;
    const z = preview ? preview.z : (center.y - originY) / size;
    const ground = renderer.topAt(x, z);
    if (!Number.isFinite(ground) || x < 0 || z < 0 || x >= renderer.cols || z >= renderer.rows) continue;

    const elevation = Number(tile.elevation ?? 0);
    const rotation = Number(preview?.rotation ?? tile.rotation ?? 0);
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

/** 与 DioramaRenderer 的旋转箱体空间相交，返回相机射线进入箱体的距离。 */
export function intersectPlacementRay(origin, direction, placement) {
  const angle = Number(placement.rotation ?? 0) * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const localOrigin = [
    (origin[0] - placement.x) * cos + (origin[2] - placement.z) * sin,
    origin[1],
    -(origin[0] - placement.x) * sin + (origin[2] - placement.z) * cos
  ];
  const localDirection = [
    direction[0] * cos + direction[2] * sin,
    direction[1],
    -direction[0] * sin + direction[2] * cos
  ];
  const halfWidth = placement.width / 2, halfDepth = placement.depth / 2;
  const lower = [-halfWidth, placement.baseY, -halfDepth];
  const upper = [halfWidth, placement.baseY + placement.height, halfDepth];
  let near = 0, far = Infinity;
  for (let axis = 0; axis < 3; axis++) {
    const velocity = localDirection[axis], position = localOrigin[axis];
    if (Math.abs(velocity) < 1e-9) {
      if (position < lower[axis] || position > upper[axis]) return Infinity;
      continue;
    }
    let a = (lower[axis] - position) / velocity;
    let b = (upper[axis] - position) / velocity;
    if (a > b) [a, b] = [b, a];
    near = Math.max(near, a);
    far = Math.min(far, b);
    if (near > far) return Infinity;
  }
  return far >= 0 ? near : Infinity;
}

function currentRutzView() {
  return game.modules?.get?.(RUTZ_MODULE_ID)?.api?.view ?? null;
}

function stackOrder(tile) {
  return [Number(tile?.elevation ?? 0), Number(tile?.sort ?? 0)];
}

function stackAtLeast(left, right) {
  const a = stackOrder(left), b = stackOrder(right);
  return a[0] > b[0] || (a[0] === b[0] && a[1] >= b[1]);
}

export function placementContainsPoint(placement, x, z) {
  const angle = Number(placement.rotation ?? 0) * Math.PI / 180;
  const dx = x - placement.x, dz = z - placement.z;
  const localX = dx * Math.cos(angle) + dz * Math.sin(angle);
  const localZ = -dx * Math.sin(angle) + dz * Math.cos(angle);
  return Math.abs(localX) <= placement.width / 2 && Math.abs(localZ) <= placement.depth / 2;
}

function placementIdAtCell(view, x, z, originalAt) {
  const renderer = view?.renderer, dimensions = canvas?.dimensions;
  if (!renderer || !dimensions?.size || !Number.isFinite(x) || !Number.isFinite(z)) return originalAt.call(view.cfg.tiles, x, z);
  const nativeId = originalAt.call(view.cfg.tiles, x, z);
  const tileMap = new Map(currentSceneTiles(canvas.scene).map((tile) => [tile.id, tile]));
  const originX = Math.floor(Number(dimensions.sceneX) / dimensions.size + 1e-6) * dimensions.size;
  const originY = Math.floor(Number(dimensions.sceneY) / dimensions.size + 1e-6) * dimensions.size;
  const px = originX + x * dimensions.size, py = originY + z * dimensions.size;
  const candidates = collectPlacements(renderer, view)
    .filter((placement) => placementContainsPoint(placement, (px - originX) / dimensions.size, (py - originY) / dimensions.size))
    .sort((a, b) => {
      const left = stackOrder(tileMap.get(a.id)), right = stackOrder(tileMap.get(b.id));
      return (right[0] - left[0]) || (right[1] - left[1]);
    });
  const top = candidates[0];
  if (!top || (nativeId && !stackAtLeast(tileMap.get(top.id), tileMap.get(nativeId)))) return nativeId;
  return top.id;
}

function placementScreenCenterAsCell(renderer, placement) {
  const groundY = renderer.topAt(placement.x, placement.z);
  const target = renderer.project([placement.x, placement.baseY + placement.height / 2, placement.z]);
  const base = renderer.project([placement.x, groundY, placement.z]);
  const xAxis = renderer.project([placement.x + 1, groundY, placement.z]);
  const zAxis = renderer.project([placement.x, groundY, placement.z + 1]);
  if (!target || !base || !xAxis || !zAxis) return null;
  const ax = xAxis.x - base.x, az = zAxis.x - base.x;
  const bx = xAxis.y - base.y, bz = zAxis.y - base.y;
  const determinant = ax * bz - az * bx;
  if (Math.abs(determinant) < 1e-8) return null;
  const sx = target.x - base.x, sy = target.y - base.y;
  return {
    x: placement.x + (sx * bz - az * sy) / determinant,
    z: placement.z + (ax * sy - sx * bx) / determinant
  };
}

function installTileApiPicker(view) {
  const api = view?.cfg?.tiles;
  if (!api || typeof api.at !== "function" || typeof api.pickBox !== "function") return false;
  if (tileApiPickState?.api === api) return true;
  if (tileApiPickState) restoreTileApiPicker();

  const state = {
    api,
    at: api.at,
    atDescriptor: Object.getOwnPropertyDescriptor(api, "at"),
    pickBox: api.pickBox,
    pickBoxDescriptor: Object.getOwnPropertyDescriptor(api, "pickBox")
  };
  state.atWrapper = function xjzlDioramaPropAt(x, z) {
    const activeView = currentRutzView();
    if (activeView?.cfg?.tiles === this) return placementIdAtCell(activeView, x, z, state.at);
    return state.at.call(this, x, z);
  };
  state.pickBoxWrapper = function xjzlDioramaPropPickBox(inside, add = false) {
    const result = state.pickBox.call(this, inside, add);
    const activeView = currentRutzView();
    if (activeView?.cfg?.tiles !== this) return result;
    for (const placement of collectPlacements(activeView.renderer, activeView)) {
      const point = placementScreenCenterAsCell(activeView.renderer, placement);
      if (point && inside(point.x, point.z) && !activeView.cfg.tiles.isPicked?.(placement.id)) {
        activeView.cfg.tiles.select(placement.id, true);
      }
    }
    return result;
  };
  api.at = state.atWrapper;
  api.pickBox = state.pickBoxWrapper;
  tileApiPickState = state;
  return true;
}

/** 恢复 Rutz 的图块拾取 API，供场景卸载与模块停用时清理。 */
export function restoreTileApiPicker() {
  const state = tileApiPickState;
  if (!state) return;
  if (state.api.at === state.atWrapper) restoreOwnMethod(state.api, "at", state.atDescriptor);
  if (state.api.pickBox === state.pickBoxWrapper) restoreOwnMethod(state.api, "pickBox", state.pickBoxDescriptor);
  tileApiPickState = null;
}

function installRayPicker(view, state) {
  const renderer = view.renderer;
  if (typeof renderer.pick !== "function" || typeof renderer._ray !== "function" || typeof renderer._pickCell !== "function") {
    warnOnce("rutz-pick-interface", "Rutz 2.8.1 图块拾取接口不完整，立体道具绘制可用，但立体命中接入已停用。", null);
    return false;
  }
  state.originalPick = renderer.pick;
  state.originalPickDescriptor = Object.getOwnPropertyDescriptor(renderer, "pick");
  state.pickWrapper = function xjzlDioramaPropsPick(px, py, options = {}, ...rest) {
    const nativeHit = state.originalPick.call(this, px, py, options, ...rest);
    if (!state.active || !view._tileOn || options.tokens === false || options.walls || ![null, "cell"].includes(nativeHit?.type ?? null)) return nativeHit;
    try {
      const ray = this._ray(px, py);
      if (!ray) return nativeHit;
      const { o, d } = ray;
      const inv = d.map((axis) => 1 / axis);
      const terrain = this._pickCell(o, d, inv);
      const placements = collectPlacements(this, view);
      let nearest = null;
      for (const placement of placements) {
        const distance = intersectPlacementRay(o, d, placement);
        if (!Number.isFinite(distance) || (Number.isFinite(terrain?.t) && distance > terrain.t + 1e-4)) continue;
        if (!nearest || distance < nearest.distance) nearest = { placement, distance };
      }
      if (!nearest) return nativeHit;
      const token = { id: `tile:${nearest.placement.id}`, prop: true, pickable: true };
      return { type: "token", id: token.id, token };
    } catch (error) {
      warnOnce("rutz-pick-failure", "立体道具射线拾取失败，保留 Rutz 原生拾取结果。", error);
      return nativeHit;
    }
  };
  renderer.pick = state.pickWrapper;
  return true;
}

function installToolbarButton(view) {
  if (view._xjzlPropButton?.isConnected || !view.body || typeof view._ibtn !== "function" || !game.user?.isGM) return;
  const button = view._ibtn(view.body, "shapeRect", "立体道具", () => openPropBrowser(view), "xjzl-props-toolbar-button");
  button.setAttribute("aria-label", "立体道具预设与外观");
  button.dataset.xjzlDioramaProps = "open-browser";
  view._xjzlPropButton = button;
}

function snapshotDrawState(gl) {
  const activeTexture = gl.getParameter(gl.ACTIVE_TEXTURE);
  gl.activeTexture(gl.TEXTURE6);
  const texture6 = gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.activeTexture(gl.TEXTURE7);
  const texture7 = gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.activeTexture(gl.TEXTURE8);
  const texture8 = gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.activeTexture(activeTexture);
  return {
    program: gl.getParameter(gl.CURRENT_PROGRAM),
    vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
    arrayBuffer: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
    activeTexture,
    texture6,
    texture7,
    texture8,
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
  gl.activeTexture(gl.TEXTURE7);
  gl.bindTexture(gl.TEXTURE_2D, saved.texture7);
  gl.activeTexture(gl.TEXTURE8);
  gl.bindTexture(gl.TEXTURE_2D, saved.texture8);
  gl.activeTexture(saved.activeTexture);
  gl.blendFuncSeparate(saved.blendSrcRgb, saved.blendDstRgb, saved.blendSrcAlpha, saved.blendDstAlpha);
  gl.blendEquationSeparate(saved.blendEquationRgb, saved.blendEquationAlpha);
  gl.depthFunc(saved.depthFunc);
  gl.depthMask(saved.depthMask);
  if (saved.blend) gl.enable(gl.BLEND); else gl.disable(gl.BLEND);
  if (saved.depthTest) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST);
  if (saved.cullFace) gl.enable(gl.CULL_FACE); else gl.disable(gl.CULL_FACE);
}

function retainMaterialTextures(state, placements) {
  const required = new Set();
  for (const placement of placements) {
    if (placement.appearance.topTexture) required.add(placement.appearance.topTexture);
    if (placement.appearance.sideTexture) required.add(placement.appearance.sideTexture);
  }
  for (const [path, record] of state.textures) {
    if (required.has(path)) continue;
    if (record.texture && !state.renderer.gl.isContextLost?.()) state.renderer.gl.deleteTexture(record.texture);
    state.textures.delete(path);
  }
}

/** 按需把可访问的 Foundry 图片资源上传到当前 Rutz WebGL 上下文。 */
function materialTexture(state, path, sceneId) {
  if (!path) return null;
  const cached = state.textures.get(path);
  if (cached) return cached.texture;

  const record = { texture: null, loading: true, failed: false };
  state.textures.set(path, record);
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.onload = () => {
    record.loading = false;
    if (state.released || state.textures.get(path) !== record || state.renderer.gl.isContextLost?.()) return;
    const gl = state.renderer.gl;
    const active = gl.getParameter(gl.ACTIVE_TEXTURE);
    gl.activeTexture(gl.TEXTURE7);
    const binding = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const flip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
    const premultiply = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
    const unpackBuffer = gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING);
    let texture;
    try {
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      if (!(width > 0 && height > 0) || width > maxTextureSize || height > maxTextureSize) {
        throw new Error(`贴图尺寸无效或超过 GPU 限制：${width}×${height}，上限 ${maxTextureSize}。`);
      }
      // Electron/Chromium 可解码无 width/height 的 SVG Image，但直接 texImage2D 会报 bad image data。
      // 先用 2D Canvas 光栅化，避免把未完成的 WebGL 纹理标为可用并绘成黑面。
      const source = document.createElement("canvas");
      source.width = width;
      source.height = height;
      const context = source.getContext("2d");
      if (!context) throw new Error("无法创建临时材质 Canvas。");
      context.drawImage(image, 0, 0, width, height);
      texture = gl.createTexture();
      if (!texture) throw new Error("无法创建材质贴图。");
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      const uploadError = gl.getError();
      if (uploadError !== gl.NO_ERROR) {
        throw new Error(`WebGL 材质上传失败（0x${uploadError.toString(16)}）。`);
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      record.texture = texture;
    } catch (error) {
      if (texture) gl.deleteTexture(texture);
      record.failed = true;
      warnOnce(`material:${path}`, `贴图「${path}」上传失败，将使用图块分色回退。`, error);
    } finally {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
      gl.bindTexture(gl.TEXTURE_2D, binding);
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, unpackBuffer);
      gl.activeTexture(active);
    }
    requestDioramaFrame(sceneId);
  };
  image.onerror = () => {
    record.loading = false;
    if (state.released || state.textures.get(path) !== record) return;
    record.failed = true;
    warnOnce(`material:${path}`, `贴图「${path}」不可用，将使用图块分色回退。`);
    requestDioramaFrame(sceneId);
  };
  image.src = path;
  return null;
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
  retainMaterialTextures(state, placements);
  if (!placements.length) return;
  const batches = new Map();
  for (const placement of placements) {
    const topPath = placement.appearance.topTexture;
    const sidePath = placement.appearance.sideTexture;
    const key = `${topPath}\u0000${sidePath}`;
    let batch = batches.get(key);
    if (!batch) {
      batch = { topPath, sidePath, meshes: [], vertexCount: 0 };
      batches.set(key, batch);
    }
    const mesh = buildBeveledBox(placement);
    batch.vertexCount += mesh.length / 11;
    batch.meshes.push(mesh);
  }
  for (const batch of batches.values()) {
    if (!batch.vertexCount) continue;
    batch.vertices = new Float32Array(batch.vertexCount * 11);
    let offset = 0;
    for (const mesh of batch.meshes) { batch.vertices.set(mesh, offset); offset += mesh.length; }
    batch.topTexture = materialTexture(state, batch.topPath, canvas.scene?.id);
    batch.sideTexture = materialTexture(state, batch.sidePath, canvas.scene?.id);
  }

  let saved = null;
  try {
    saved = snapshotDrawState(gl);
    gl.bindVertexArray(state.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, state.buffer);
    gl.useProgram(state.program);
    gl.uniformMatrix4fv(state.uniforms.vp, false, cam.vp);
    gl.uniform2f(state.uniforms.mapSize, renderer.cols, renderer.rows);
    gl.uniform1f(state.uniforms.visionOn, vision.active ? 1 : 0);
    gl.uniform1i(state.uniforms.vision, 6);
    gl.uniform1i(state.uniforms.topTexture, 7);
    gl.uniform1i(state.uniforms.sideTexture, 8);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, vision.active ? renderer.visTex : null);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendEquationSeparate(gl.FUNC_ADD, gl.FUNC_ADD);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const batch of batches.values()) {
      if (!batch.vertexCount) continue;
      gl.bufferData(gl.ARRAY_BUFFER, batch.vertices, gl.DYNAMIC_DRAW);
      gl.activeTexture(gl.TEXTURE7);
      gl.bindTexture(gl.TEXTURE_2D, batch.topTexture);
      gl.activeTexture(gl.TEXTURE8);
      gl.bindTexture(gl.TEXTURE_2D, batch.sideTexture);
      gl.uniform1f(state.uniforms.topTextureOn, batch.topTexture ? 1 : 0);
      gl.uniform1f(state.uniforms.sideTextureOn, batch.sideTexture ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, batch.vertexCount);
    }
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
    for (const record of state.textures.values()) {
      if (record.texture) gl.deleteTexture(record.texture);
    }
  }
  state.textures.clear();
  if (renderer._drawAreas === state.drawWrapper) restoreOwnMethod(renderer, "_drawAreas", state.originalDrawDescriptor);
  if (renderer.pick === state.pickWrapper) restoreOwnMethod(renderer, "pick", state.originalPickDescriptor);
  if (renderer.destroy === state.destroyWrapper) restoreOwnMethod(renderer, "destroy", state.originalDestroyDescriptor);
  rendererStates.delete(renderer);
}

/** 仅在已验证的 Rutz 版本上包装实例绘制入口；其他版本继续使用原生 Diorama。 */
export function installDioramaAdapter(view) {
  const module = game.modules?.get?.(RUTZ_MODULE_ID);
  const compatibility = checkRutzCompatibility(module);
  if (!compatibility.compatible) {
    warnOnce("rutz-version", `${compatibility.message} 当前立体道具绘制已停用，Rutz 将继续原生绘制。`);
    return false;
  }
  const renderer = view?.renderer;
  if (!renderer) return false;
  if (rendererStates.has(renderer)) {
    installTileApiPicker(view);
    installToolbarButton(view);
    return true;
  }
  if (typeof renderer._drawAreas !== "function" || typeof renderer.topAt !== "function" || typeof renderer.destroy !== "function" || !renderer.gl || !renderer.canvas) {
    warnOnce("rutz-interface", "Rutz 私有绘制接口与 2.8.1 基线不符，立体道具绘制已停用。");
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
    originalPick: null,
    originalPickDescriptor: null,
    originalDestroy: renderer.destroy,
    originalDestroyDescriptor: Object.getOwnPropertyDescriptor(renderer, "destroy")
  };
  const drawWrapper = function xjzlDioramaPropsDrawAreas(list, cam, upper, env, ...rest) {
    if (state.active && upper === false) {
      try {
        drawPlacements(state, this, cam, view);
      } catch (error) {
        state.active = false;
        warnOnce("draw-failure", "立体道具绘制发生错误，已停用扩展，Rutz 将继续运行。", error);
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
  installRayPicker(view, state);
  if (typeof state.originalDestroy === "function") renderer.destroy = destroyWrapper;
  rendererStates.set(renderer, state);
  installTileApiPicker(view);
  installToolbarButton(view);
  return true;
}

/** 通知 Rutz 的空闲帧循环：Tile 几何或显示属性已更新。 */
export function requestDioramaFrame(sceneId) {
  const view = game.modules?.get?.(RUTZ_MODULE_ID)?.api?.view;
  if (!view?.renderer || canvas?.scene?.id !== sceneId) return;
  if (Number.isFinite(view.renderer.version)) view.renderer.version++;
}
