import { modelRayDistance, propRayLimit, rayBoxEntry } from "./prop-picking.mjs";
import { installPropInteraction, syncEmitterMarkers } from "./prop-interaction.mjs";
import { chimneyAnchor, effectOptions, emitterKind, particleVertices } from "./prop-particles.mjs";
import { installPropMotion, propState, setPropState } from "./prop-motion.mjs";
import {
  buildPropContactShadow,
  buildPropGeometry,
  fitPlacementToModel,
  getHouseRoofExtents,
  MOUNTAIN_BOULDER_SUPPORT_POINTS,
  rockClusterParts
} from "./prop-geometry.mjs";
import { checkRutzCompatibility, isHouseShape, isTreeShape, MODULE_ID, RUTZ_MODULE_ID, readAppearance } from "./props-data.mjs";
import { closePropBrowser, openPropBrowser, placementGhostTile, previewMenuModels, tileMenuPreview } from "./prop-browser.mjs";
import { visionMode } from "../diorama/diorama-view-state.mjs";

const VERTEX_STRIDE = 11 * Float32Array.BYTES_PER_ELEMENT;
const MAX_CANOPY_OPENINGS = 32;
const MODEL_PICK_EXTENTS = {
  "mountain-pine": [0.69, 0.55],
  "cherry-blossom-tree": [0.56, 0.48],
  "weeping-willow": [0.60, 0.58],
  "weathered-rock-cluster": [0.56, 0.52]
};
const rendererStates = new WeakMap();
const startupWarnings = new Set();
const PROP_PANEL_BUTTON_ID = "xjzl-diorama-props";
let tileApiPickState = null;
let tileApiOpenState = null;
let registeredPropPanelApi = null;

const VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location=0) in vec3 a_position;
layout(location=1) in vec4 a_color;
layout(location=2) in vec2 a_uv;
layout(location=3) in float a_surface;
layout(location=4) in float a_shade;
uniform mat4 u_vp;
uniform mat4 u_lightVp;
uniform float u_windPhase;
uniform float u_windStrength;
out vec4 v_color;
out vec2 v_map;
out vec2 v_uv;
out float v_surface;
out float v_shade;
out vec4 v_light;
void main() {
  vec3 position = a_position;
  if (a_surface > 2.5 && a_surface < 4.5) {
    float weight = clamp(a_surface - 3.0, 0.0, 1.0);
    float phase = u_windPhase + a_position.y * 2.1 + a_position.z * 1.25;
    position.x += sin(phase) * weight * u_windStrength * 0.45;
    position.y += sin(phase * 1.14 + 0.6) * weight * u_windStrength;
    position.z += cos(phase * 0.78) * weight * u_windStrength * 0.33;
  } else if (a_surface > 6.5 && a_surface < 8.5) {
    float weight = clamp(a_surface - 7.0, 0.0, 1.0);
    float phase = u_windPhase * 1.34 + a_position.x * 2.1 + a_position.z * 2.9;
    position.x += sin(phase + weight * 0.8) * weight * u_windStrength * 2.9;
    position.z += cos(phase * 0.81) * weight * u_windStrength * 2.1;
    position.y += sin(phase + 0.64) * weight * u_windStrength * 0.66;
  }
  v_color = a_color;
  v_map = position.xz;
  v_uv = a_uv;
  v_surface = a_surface;
  v_shade = a_shade;
  v_light = u_lightVp * vec4(position, 1.0);
  gl_Position = u_vp * vec4(position, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec4 v_color;
in vec2 v_map;
in vec2 v_uv;
in float v_surface;
in float v_shade;
in vec4 v_light;
uniform sampler2D u_vision;
uniform sampler2D u_topTexture;
uniform sampler2D u_sideTexture;
uniform highp sampler2D u_shadow;
uniform vec2 u_mapSize;
uniform float u_visionOn;
uniform float u_topTextureOn;
uniform float u_sideTextureOn;
uniform float u_shadowOn;
uniform float u_shadowPass;
uniform float u_ghost;
uniform int u_canopyOpeningCount;
uniform vec3 u_canopyOpenings[${MAX_CANOPY_OPENINGS}];
out vec4 outColor;

float shadowLight() {
  vec3 p = v_light.xyz / v_light.w * 0.5 + 0.5;
  if (any(lessThan(p, vec3(0.0))) || any(greaterThan(p, vec3(1.0)))) return 1.0;
  vec2 texel = 1.0 / vec2(textureSize(u_shadow, 0));
  float lit = 0.0;
  for (int x = -1; x <= 1; x += 2) for (int y = -1; y <= 1; y += 2) {
    float front = texture(u_shadow, p.xy + vec2(float(x), float(y)) * texel * 0.7).r;
    lit += step(p.z - 0.0015, front);
  }
  return mix(0.74, 1.0, lit * 0.25);
}

void main() {
  bool particle = v_surface > 8.5;
  bool canopy = (v_surface > 2.5 && v_surface < 4.5) || (v_surface > 5.5 && !particle);
  if (u_visionOn > 0.5 && texture(u_vision, v_map / u_mapSize).r < 0.25) discard;
  if (u_shadowPass > 0.5 && (particle || v_color.a < 0.6)) discard;
  // 同一屏幕像素的各层几何同步透空，避免屋顶、墙面和内部构件叠成实色。
  if (u_ghost > 0.5 && mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.0) < 1.0) discard;
  if (canopy) {
    for (int i = 0; i < u_canopyOpeningCount; i++) {
      vec3 opening = u_canopyOpenings[i];
      vec2 offset = v_map - opening.xy;
      if (dot(offset, offset) < opening.z * opening.z) discard;
    }
  }
  vec4 color = v_color;
  if (v_surface < 0.5 && u_topTextureOn > 0.5) {
    vec4 material = texture(u_topTexture, v_uv);
    color = vec4(material.rgb, material.a * v_color.a);
  } else if (u_sideTextureOn > 0.5 && v_surface > 0.5 && v_surface < 1.5) {
    vec4 material = texture(u_sideTexture, v_uv);
    color = vec4(material.rgb * v_shade, material.a * v_color.a);
  } else if (u_topTextureOn > 0.5 && v_surface > 2.5 && !particle) {
    vec4 material = texture(u_topTexture, v_uv);
    if (canopy && material.a < 0.43) discard;
    color = vec4(material.rgb * v_shade, material.a * v_color.a);
  }
  if (particle) {
    vec2 p = v_uv * 2.0 - 1.0;
    float d = length(p);
    if (v_surface < 10.5) {
      float notch = v_surface < 9.5 ? 0.29 * exp(-40.0*p.x*p.x) * max(0.0,p.y) : 0.0;
      color.a *= 1.0 - smoothstep(0.78, 0.88, d + abs(p.x)*0.21 + notch);
      color.rgb *= 1.16 - 0.32*d - 0.12*p.x;
    } else if (v_surface < 11.5) {
      color.a *= 0.75*exp(-4.5*d*d) + 0.25*(1.0-smoothstep(0.1,0.24,d));
      color.rgb = mix(color.rgb, vec3(1.0), 1.0-smoothstep(0.0,0.26,d));
    } else if (v_surface > 12.5) {
      // 在一张粒子面片内折叠两侧翅膀，躯干保持宽度，翅尖随收翼上抬。
      float x = abs(p.x)/max(v_shade,0.25);
      float y = p.y - x*(1.0-v_shade)*0.18;
      float fore = length(vec2((x-.47)/.47,(y-.32-(x-.47)*.78)/.40));
      float hind = length(vec2((x-.34)/.34,(y+.35+(x-.34)*.44)/.41));
      float wing = min(fore,hind);
      float body = length(p/vec2(.066,.49));
      float antenna = length(vec2((abs(p.x)-.35*(p.y-.34))/.019,(p.y-.55)/.22));
      float edge = min(wing,min(body,antenna));
      color.a *= 1.0-smoothstep(.95,1.04,edge);
      vec3 ink = vec3(.075,.078,.165);
      vec3 tint = mix(color.rgb,vec3(1.0),.36*max(y,0.0)+.17*x);
      float spots = min(length(vec2(x-.73,y-.63)),length(vec2(x-.49,y+.57)));
      color.rgb = mix(tint*(.68+.32*v_shade),ink,smoothstep(.73,.84,wing));
      color.rgb = mix(color.rgb,vec3(1.0,.98,.87),1.0-smoothstep(.045,.079,spots));
      if (min(body,antenna)<1.0) color.rgb = ink;
    } else {
      color.a *= 1.0-smoothstep(0.0,1.0,d);
    }
  }
  if (color.a < 0.02) discard;
  if (u_ghost > 0.5) color.a = min(1.0, color.a * 2.0);
  if (u_shadowPass > 0.5 && color.a < 0.4) discard;
  if (u_shadowOn > 0.5 && !particle) color.rgb *= shadowLight();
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

function createVertexResource(gl) {
  const previousVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
  const previousBuffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
  const vao = gl.createVertexArray();
  const buffer = gl.createBuffer();
  if (!vao || !buffer) {
    if (vao) gl.deleteVertexArray(vao);
    if (buffer) gl.deleteBuffer(buffer);
    throw new Error("无法创建立体道具顶点资源。");
  }
  try {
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
  } catch (error) {
    gl.deleteVertexArray(vao);
    gl.deleteBuffer(buffer);
    throw error;
  } finally {
    gl.bindVertexArray(previousVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, previousBuffer);
  }
  return { vao, buffer };
}

function releaseVertexResource(gl, resource) {
  if (!resource) return;
  if (resource.vao) gl.deleteVertexArray(resource.vao);
  if (resource.buffer) gl.deleteBuffer(resource.buffer);
}

function createResources(renderer) {
  const gl = renderer.gl;
  const program = createProgram(gl);
  try {
    return {
      renderer,
      program,
      textures: new Map(),
      uniforms: {
        vp: gl.getUniformLocation(program, "u_vp"),
        lightVp: gl.getUniformLocation(program, "u_lightVp"),
        windPhase: gl.getUniformLocation(program, "u_windPhase"),
        windStrength: gl.getUniformLocation(program, "u_windStrength"),
        canopyOpeningCount: gl.getUniformLocation(program, "u_canopyOpeningCount"),
        canopyOpenings: gl.getUniformLocation(program, "u_canopyOpenings[0]"),
        vision: gl.getUniformLocation(program, "u_vision"),
        shadow: gl.getUniformLocation(program, "u_shadow"),
        topTexture: gl.getUniformLocation(program, "u_topTexture"),
        sideTexture: gl.getUniformLocation(program, "u_sideTexture"),
        mapSize: gl.getUniformLocation(program, "u_mapSize"),
        visionOn: gl.getUniformLocation(program, "u_visionOn"),
        shadowOn: gl.getUniformLocation(program, "u_shadowOn"),
        shadowPass: gl.getUniformLocation(program, "u_shadowPass"),
        ghost: gl.getUniformLocation(program, "u_ghost"),
        topTextureOn: gl.getUniformLocation(program, "u_topTextureOn"),
        sideTextureOn: gl.getUniformLocation(program, "u_sideTextureOn")
      }
    };
  } catch (error) {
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

function controlledCanopyOpenings(renderer, placements) {
  const trees = placements.filter(({ ghost, appearance }) => !ghost && isTreeShape(appearance.shape)).map(fitPlacementToModel);
  if (!trees.length) return null;
  const openings = [];
  // Rutz 的记录含拖动时的显示位置。只给靠近树冠的受控角色上传开口。
  for (const { id, x, z, w, controlled } of renderer.tokens ?? []) {
    if (!controlled || id?.startsWith?.("tile:") || !Number.isFinite(x) || !Number.isFinite(z)) continue;
    const radius = Math.max(0.26, (Number(w) || 1) * 0.38);
    if (!trees.some((tree) => Math.hypot(tree.x - x, tree.z - z) < Math.max(tree.width, tree.depth) * 0.76 + radius)) continue;
    openings.push(x, z, radius);
    if (openings.length === MAX_CANOPY_OPENINGS * 3) break;
  }
  return openings.length ? new Float32Array(openings) : null;
}

function rockSupportOffsets(renderer, rock, ground) {
  const { x, z, width, depth, rotation } = rock;
  const angle = rotation * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return MOUNTAIN_BOULDER_SUPPORT_POINTS.map(([localX, localZ]) => {
    const dx = localX * width * cos - localZ * depth * sin;
    const dz = localX * width * sin + localZ * depth * cos;
    const sampled = renderer.topAt(x + dx, z + dz);
    return Number.isFinite(sampled) ? sampled - ground : 0;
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

  // marks() 按选中顺序返回轮廓。已加载的模型额外带顶面及四条立边，只有底面用于还原平面变换。
  const outlines = [];
  for (let i = 0; i < marks.length; i++) {
    const points = marks[i]?.pts;
    if (!Array.isArray(points) || (points.length !== 4 && points.length !== 5)) return new Map();
    outlines.push(points);
    if (points[0]?.length === 3) {
      if (marks[i+1]?.pts?.length !== 5 || marks[i+5]?.pts?.length !== 2) return new Map();
      i += 5;
    }
  }
  if (outlines.length !== selected.length) return new Map();

  const transforms = new Map();
  for (let index = 0; index < selected.length; index++) {
    const tile = selected[index].document;
    const normalized = outlines[index].slice(0, 4);
    if (normalized.some(point => !Number.isFinite(point?.[0]) || !Number.isFinite(point?.[1]))) continue;
    // marks() 已按 Rutz gridFrame 的对齐原点换算成格坐标；不可再叠加背景偏移。
    const centerPx = tileCenter(tile);
    const angle = Number(tile.rotation ?? 0) * Math.PI / 180;
    const halfWidth = Math.abs(Number(tile.width)) / 2;
    const halfHeight = Math.abs(Number(tile.height)) / 2;
    const gridSize = Number(canvas.dimensions.size);
    const originX = Math.floor(Number(canvas.dimensions.sceneX) / gridSize + 1e-6) * gridSize;
    const originY = Math.floor(Number(canvas.dimensions.sceneY) / gridSize + 1e-6) * gridSize;
    const committed = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
      const localX = sx * halfWidth, localY = sy * halfHeight;
      const px = centerPx.x + localX * Math.cos(angle) - localY * Math.sin(angle);
      const py = centerPx.y + localX * Math.sin(angle) + localY * Math.cos(angle);
      return [(px - originX) / gridSize, (py - originY) / gridSize];
    });
    if (normalized.every((point, pointIndex) => Math.hypot(point[0] - committed[pointIndex][0], point[1] - committed[pointIndex][1]) <= 1e-4)) continue;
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

const chimneyCorners = new WeakMap();

/** 从铁匠铺木构顶面找到烟囱口四角，复用原生拾取网格已完成的倾斜和拉伸变换。 */
function modelChimneyAnchor(renderer, tile, anchor) {
  const source = chimneyAnchor(anchor);
  const pick = renderer._pickGeo;
  const model = pick?.models?.find(m => m.id === tile.id);
  const part = renderer._modelFiles?.get(tile.flags[RUTZ_MODULE_ID].model)?.parts?.[0];
  const range = model?.parts?.[0];
  if (!part || part.name !== "木构" || !range || range[1] !== part.idx.length) return source;

  // 同一角点可能有多个法线和索引，只按位置取一次。缓存局部索引，实例合批重建后重新读取世界坐标。
  let corners = chimneyCorners.get(part);
  if (!corners) {
    const unique = new Map();
    let top = -Infinity;
    for (let i = 0; i < part.idx.length; i++) {
      const offset = part.idx[i] * 3;
      const y = part.pos[offset + 1];
      if (y < top) continue;
      if (y > top) unique.clear();
      top = y;
      unique.set([part.pos[offset], part.pos[offset + 2]].join(), i);
    }
    corners = [...unique.values()];
    chimneyCorners.set(part, corners);
  }
  if (corners.length !== 4) return source;
  let x = 0, y = 0, z = 0;
  for (const i of corners) {
    const offset = pick.idx[range[0] + i] * 3;
    x += pick.pos[offset];
    y += pick.pos[offset + 1];
    z += pick.pos[offset + 2];
  }
  if (!Number.isFinite(x+y+z)) return source;
  return { ...source, x: x/4, baseY: y/4, z: z/4 };
}

/** 按当前楼层收集道具和可选发射器。只有绘制阶段传入虚影，拾取路径只读取实体。 */
export function collectPlacements(renderer, view, effects = null, poses = null, markers = null, ghostTile = null) {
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
  const originX = Math.floor(Number(dimensions.sceneX) / size + 1e-6) * size;
  const originY = Math.floor(Number(dimensions.sceneY) / size + 1e-6) * size;
  if (!(Number.isFinite(originX) && Number.isFinite(originY) && Number(renderer.cols) > 0 && Number(renderer.rows) > 0)) return [];
  const previewTransforms = transientTileTransforms(view);
  // V14 未设楼层下限时使用 -Infinity；与 Rutz 的 levelFloorFt 一样回退到 0。
  const levelBottom = Number(canvas.level?.elevation?.bottom);
  const currentFloor = levelId && Number.isFinite(levelBottom) ? levelBottom : 0;
  const heightStep = Number(renderer.opts?.heightStep);
  const feetPerLevel = Number(renderer.opts?.ftPerLevel) || 5;
  const placements = [];
  const vision = (effects || markers) && visionMode(renderer);

  const tiles = currentSceneTiles(scene);
  for (const tile of ghostTile ? [...tiles, ghostTile] : tiles) {
    const appearance = readAppearance(tile);
    const native = tile.flags?.[RUTZ_MODULE_ID];
    const pose = poses?.get(tile.id);
    const age = effects && pose?.rig.lid && pose.target === "open" && pose.from < 1 ? (performance.now()-pose.time)/920 : Infinity;
    const fx = effects && tile !== ghostTile && effectOptions(tile, appearance?.shape);
    const visibleFx = effects && (fx || age < 1 || pose?.target === "lit") && native?.show !== "2d"
      && (tileRule !== "set" || native?.show || native?.tileMode);
    const marker = markers && emitterKind(tile) && native?.show !== "2d";
    if (!appearance && !visibleFx && !marker) continue;
    if (tile.hidden && !game.user?.isGM) continue;
    const alpha = Number(tile.alpha ?? 1);
    if (!Number.isFinite(alpha) || alpha <= 0.02 || !tileIsOnViewedLevel(tile, levelId)) continue;
    if (native?.show !== "3d" && canvas.tiles?.get?.(tile.id)?.visible === false) continue;

    const edit = tileMenuPreview(tile.id);
    if (edit?.hidden && native?.tileMode === "model") continue;
    const preview = previewTransforms.get(tile.id);
    const widthPx = Number(tile.width), depthPx = Number(tile.height);
    const width = preview?.width ?? edit?.width ?? Math.abs(widthPx) / size;
    const depth = preview?.depth ?? edit?.height ?? Math.abs(depthPx) / size;
    if (!(Number.isFinite(width) && Number.isFinite(depth) && width > 0 && depth > 0 && Number.isFinite(heightStep) && heightStep > 0)) continue;
    const center = preview ?? tileCenter(tile);
    const x = preview ? preview.x : (center.x - originX) / size;
    const z = preview ? preview.z : (center.y - originY) / size;
    const ground = renderer.topAt(x, z);
    if (!Number.isFinite(ground) || x < 0 || z < 0 || x >= renderer.cols || z >= renderer.rows) continue;

    const elevation = Number(tile.elevation ?? 0);
    const rotation = Number(preview?.rotation ?? edit?.rotation ?? tile.rotation ?? 0);
    if (!Number.isFinite(elevation) || !Number.isFinite(rotation)) continue;
    const elevationDelta = (elevation - currentFloor) / feetPerLevel * heightStep;
    const placement = {
      id: tile.id,
      x,
      z,
      width,
      depth,
      rotation,
      // 实体高度与横纵格宽共用 Rutz 空间单位；heightStep 只缩放楼层和地形标高。
      height: appearance?.height ?? (fx?.cherry ? 2.65*Math.sqrt(width*depth/(2.8*2.4)) : 0),
      groundY: ground,
      baseY: ground + elevationDelta,
      preview: Boolean(preview || edit) || tile === ghostTile,
      ghost: tile === ghostTile,
      alpha: Math.min(1, Math.max(0, alpha)),
      appearance
    };
    const visible = !vision?.waitForSource && (!vision?.active || renderer.visAt?.(x,z) >= .35);
    if (marker && visible) markers.push(placement);
    if (visibleFx && visible) {
      const anchor = { ...placement, alpha: placement.alpha * (tile.hidden ? .5 : 1) };
      if (!appearance && native?.tileMode === "model") {
        // 原生包围高度已包含倾斜、平台下沉和拖动变换。首帧尚未生成网格时按实际占地采样。
        const activeModel = renderer.models?.some(model => model.id === tile.id && model.src === native.model)
          && renderer._pickGeo?.models?.some(model => model.id === tile.id);
        const span = activeModel ? renderer.modelSpan?.(tile.id) : null;
        if (Number.isFinite(span?.[0]) && renderer.opts?.models !== "off") {
          anchor.baseY = span[0];
          if (fx?.cherry && span[1] > span[0]) anchor.height = span[1] - span[0];
        } else {
          const floor = native.freeHeight || native.walk > 0 ? (renderer.opts.floorLevel ?? 1)*heightStep
            : renderer.standAt?.(x, z, width, depth, rotation) ?? ground;
          anchor.baseY = floor + Math.max(0, elevationDelta);
        }
      }
      if (pose?.target === "lit" && renderer.opts?.models !== "off") effects.push({ ...anchor, fx:{
        kind:"sparks", height:.43*width, offset:.74*width, color:"#ffc966", density:36, wind:.2, speed:.35
      } });
      if (fx && (!fx.chimney || renderer.opts?.models !== "off")) {
        const source = fx.chimney ? modelChimneyAnchor(renderer, tile, anchor) : anchor;
        if (!fx.chimney || !vision?.active || renderer.visAt?.(source.x, source.z) >= .35) {
          effects.push({ ...source, fx });
        }
      }
      if (age < 1 && renderer.opts?.models !== "off") effects.push({ ...anchor, age, fx: {
        kind:"burst", height:.68, offset:width*.44, color:"#ffcf59", density:100, wind:0, speed:1
      } });
    }
    if (!appearance) continue;
    if (appearance.shape === "mountain-boulder") {
      placement.terrainOffsets = rockSupportOffsets(renderer, fitPlacementToModel(placement), ground);
    } else if (appearance.shape === "weathered-rock-cluster") {
      placement.terrainOffsets = rockClusterParts(fitPlacementToModel(placement)).map((rock) => {
        const heightAtCenter = renderer.topAt(rock.x, rock.z);
        const rockGround = Number.isFinite(heightAtCenter) ? heightAtCenter : ground;
        return [rockGround - ground, ...rockSupportOffsets(renderer, rock, rockGround)];
      });
    }
    placements.push(placement);
  }
  return placements;
}

/** 从 Rutz 的立牌布局中排除由本模组渲染实体模型的 Tile。 */
export function filterManagedPropStandees(layout, scene, enabled = true) {
  if (!enabled || !Array.isArray(layout)) return layout;
  const tiles = scene?.tiles;
  return layout.filter((entry) => {
    const id = entry?.t?.id;
    if (typeof id !== "string" || !id.startsWith("tile:")) return true;
    const tile = tiles?.get?.(id.slice("tile:".length));
    return !readAppearance(tile) && !emitterKind(tile);
  });
}

/** 与道具的模型范围相交，返回相机射线进入实体的距离。 */
function intersectVerticalCylinder(origin, direction, radius, bottom, top) {
  let near = 0, far = Infinity;
  if (Math.abs(direction[1]) < 1e-9) {
    if (origin[1] < bottom || origin[1] > top) return Infinity;
  } else {
    let a = (bottom - origin[1]) / direction[1];
    let b = (top - origin[1]) / direction[1];
    if (a > b) [a, b] = [b, a];
    near = Math.max(near, a);
    far = Math.min(far, b);
    if (near > far) return Infinity;
  }

  const horizontalSpeed = direction[0] ** 2 + direction[2] ** 2;
  const offset = origin[0] ** 2 + origin[2] ** 2 - radius ** 2;
  if (horizontalSpeed < 1e-9) {
    if (offset > 0) return Infinity;
  } else {
    const projection = 2 * (origin[0] * direction[0] + origin[2] * direction[2]);
    const discriminant = projection ** 2 - 4 * horizontalSpeed * offset;
    if (discriminant < 0) return Infinity;
    let a = (-projection - Math.sqrt(discriminant)) / (2 * horizontalSpeed);
    let b = (-projection + Math.sqrt(discriminant)) / (2 * horizontalSpeed);
    if (a > b) [a, b] = [b, a];
    near = Math.max(near, a);
    far = Math.min(far, b);
    if (near > far) return Infinity;
  }
  return far >= 0 ? near : Infinity;
}

/** 精确测试网格，叠放时额外记录面向相机一侧的法线高度分量。 */
function intersectPropMesh(origin, direction, mesh, hit) {
  const [dx, dy, dz] = direction;
  let nearest = Infinity;
  for (let i = 0; i < mesh.length; i += 33) {
    const ax = mesh[i], ay = mesh[i + 1], az = mesh[i + 2];
    const bx = mesh[i + 11] - ax, by = mesh[i + 12] - ay, bz = mesh[i + 13] - az;
    const cx = mesh[i + 22] - ax, cy = mesh[i + 23] - ay, cz = mesh[i + 24] - az;
    const px = dy * cz - dz * cy, py = dz * cx - dx * cz, pz = dx * cy - dy * cx;
    const determinant = bx * px + by * py + bz * pz;
    if (Math.abs(determinant) < 1e-9) continue;
    const tx = origin[0] - ax, ty = origin[1] - ay, tz = origin[2] - az;
    const u = (tx * px + ty * py + tz * pz) / determinant;
    if (u < -1e-7 || u > 1 + 1e-7) continue;
    const qx = ty * bz - tz * by, qy = tz * bx - tx * bz, qz = tx * by - ty * bx;
    const v = (dx * qx + dy * qy + dz * qz) / determinant;
    if (v < -1e-7 || u + v > 1 + 1e-7) continue;
    const distance = (cx * qx + cy * qy + cz * qz) / determinant;
    if (distance < 0 || distance >= nearest) continue;
    nearest = distance;
    if (hit) {
      const ny = bz*cx - bx*cz;
      hit.up = Math.sign(determinant)*ny / Math.hypot(by*cz-bz*cy, ny, bx*cy-by*cx);
    }
  }
  return nearest;
}

/** 返回相机射线进入道具的距离；房屋或传入 hit 时，在包围盒命中后测试精确网格。 */
export function intersectPlacementRay(origin, direction, placement, getMesh = buildPropGeometry, hit = null) {
  const fitted = fitPlacementToModel(placement);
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
  const shape = placement.appearance?.shape;
  const [xExtent, zExtent] = getHouseRoofExtents(shape) ?? MODEL_PICK_EXTENTS[shape] ?? [0.5, 0.5];
  const halfWidth = fitted.width * xExtent;
  const halfDepth = fitted.depth * zExtent;
  if (!hit && shape === "sealed-jar") {
    return intersectVerticalCylinder(localOrigin, localDirection, Math.min(halfWidth, halfDepth), placement.baseY, placement.baseY + placement.height);
  }
  const lower = [-halfWidth, placement.baseY, -halfDepth];
  const upper = [halfWidth, placement.baseY + placement.height, halfDepth];
  if (placement.appearance?.shape === "weathered-rock-cluster") {
    const parts = rockClusterParts(fitted);
    lower[1] = Math.min(...parts.map((part) => part.baseY + Math.min(0, ...part.terrainOffsets)));
    upper[1] = Math.max(...parts.map((part) => part.baseY + part.height));
  }
  const near = rayBoxEntry(localOrigin, localDirection, lower, upper);
  if (!Number.isFinite(near)) return Infinity;
  return hit || isHouseShape(shape) ? intersectPropMesh(origin, direction, getMesh(placement), hit) : near;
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

/** 跳过独立发射器与未命中的实体，按 Rutz 图块顺序查找下层 Tile。 */
function nativeTileBelowMissedProps(x, z, placements, renderer) {
  const scene = canvas?.scene, dimensions = canvas?.dimensions;
  if (!scene || !dimensions?.size) return null;
  const levelId = viewedLevelId(scene);
  const sceneFlags = scene.flags?.[RUTZ_MODULE_ID] ?? {};
  const sceneRule = ["all", "set", "none"].includes(sceneFlags.viewTiles)
    ? sceneFlags.viewTiles
    : sceneFlags.hideTiles ? "none" : "all";
  if (sceneRule === "none") return null;
  const originX = Math.floor(Number(dimensions.sceneX) / dimensions.size + 1e-6) * dimensions.size;
  const originY = Math.floor(Number(dimensions.sceneY) / dimensions.size + 1e-6) * dimensions.size;
  const px = originX + x * dimensions.size, py = originY + z * dimensions.size;
  const byId = new Map(placements.map((placement) => [placement.id, placement]));
  const tiles = currentSceneTiles(scene).filter((tile) => {
    if (emitterKind(tile) || !tileIsOnViewedLevel(tile, levelId)) return false;
    if (!tile.texture?.src || (tile.hidden && !game.user?.isGM) || !(Number(tile.alpha ?? 1) > 0.02)) return false;
    const mode = tile.flags?.[RUTZ_MODULE_ID]?.tileMode;
    const modelPath = String(tile.flags?.[RUTZ_MODULE_ID]?.model ?? "").trim();
    const hasConfiguredModel = mode === "model" && /\.glb(?:\?|#|$)/i.test(modelPath);
    const configuredShow = tile.flags?.[RUTZ_MODULE_ID]?.show;
    const show = ["2d", "3d", "both"].includes(configuredShow)
      ? configuredShow
      : sceneRule === "set" ? (["flat", "upright", "panel"].includes(mode) || hasConfiguredModel ? "both" : "2d") : "both";
    return show !== "2d" && (show === "3d" || canvas.tiles?.get?.(tile.id)?.visible !== false);
  }).sort((a, b) => {
    const left = stackOrder(a), right = stackOrder(b);
    return (right[0] - left[0]) || (right[1] - left[1]);
  });
  for (const tile of tiles) {
    const center = tileCenter(tile);
    const angle = -Number(tile.rotation ?? 0) * Math.PI / 180;
    const dx = px - center.x, dy = py - center.y;
    const localX = dx * Math.cos(angle) - dy * Math.sin(angle);
    const localY = dx * Math.sin(angle) + dy * Math.cos(angle);
    if (Math.abs(localX) > Math.abs(Number(tile.width)) / 2 || Math.abs(localY) > Math.abs(Number(tile.height)) / 2) continue;
    const placement = byId.get(tile.id);
    if (placement && readAppearance(tile)
      && (!placementVisibleForPicking(renderer, placement) || !placementContainsPoint(placement, x, z))) continue;
    return tile.id;
  }
  return null;
}

/** 按 Rutz 3.0 模型图块的视野与记忆阈值过滤自绘道具拾取。 */
export function placementVisibleForPicking(renderer, placement, visibility = visionMode(renderer)) {
  if (visibility.waitForSource) return false;
  if (!visibility.active || typeof renderer?.visAt !== "function") return true;
  const { x, z } = placement;
  const visible = Math.max(
    renderer.visAt(x, z),
    renderer.visAt(x - 0.3, z - 0.3),
    renderer.visAt(x + 0.3, z + 0.3)
  );
  return visible >= 0.35 || (typeof renderer.memAt === "function" && renderer.memAt(x, z) >= 0.4);
}

export function placementContainsPoint(placement, x, z) {
  const fitted = fitPlacementToModel(placement);
  const angle = Number(placement.rotation ?? 0) * Math.PI / 180;
  const dx = x - placement.x, dz = z - placement.z;
  const localX = dx * Math.cos(angle) + dz * Math.sin(angle);
  const localZ = -dx * Math.sin(angle) + dz * Math.cos(angle);
  if (placement.appearance?.shape === "sealed-jar") {
    return Math.hypot(localX, localZ) <= Math.min(fitted.width, fitted.depth) / 2;
  }
  const shape = placement.appearance?.shape;
  const [xExtent, zExtent] = getHouseRoofExtents(shape) ?? MODEL_PICK_EXTENTS[shape] ?? [0.5, 0.5];
  return Math.abs(localX) <= fitted.width * xExtent && Math.abs(localZ) <= fitted.depth * zExtent;
}

function placementIdAtCell(view, x, z, originalAt) {
  const renderer = view?.renderer, dimensions = canvas?.dimensions;
  if (!renderer || !dimensions?.size || !Number.isFinite(x) || !Number.isFinite(z)) return originalAt.call(view.cfg.tiles, x, z);
  let nativeId = originalAt.call(view.cfg.tiles, x, z);
  const tileMap = new Map(currentSceneTiles(canvas.scene).map((tile) => [tile.id, tile]));
  const originX = Math.floor(Number(dimensions.sceneX) / dimensions.size + 1e-6) * dimensions.size;
  const originY = Math.floor(Number(dimensions.sceneY) / dimensions.size + 1e-6) * dimensions.size;
  const px = originX + x * dimensions.size, py = originY + z * dimensions.size;
  const placements = collectPlacements(renderer, view);
  const nativePlacement = placements.find((placement) => placement.id === nativeId);
  // 发射器只从屏幕星标选取，不让透明矩形遮住下面的图块。
  if (emitterKind(tileMap.get(nativeId)) || (nativePlacement &&
      (!placementVisibleForPicking(renderer, nativePlacement) || !placementContainsPoint(nativePlacement, x, z)))) {
    nativeId = nativeTileBelowMissedProps(x, z, placements, renderer);
  }
  const candidates = placements
    .filter((placement) => placementVisibleForPicking(renderer, placement)
      && placementContainsPoint(placement, (px - originX) / dimensions.size, (py - originY) / dimensions.size))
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
  installNativeTileConfigRoute(view);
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
      if (!placementVisibleForPicking(activeView.renderer, placement)) continue;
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

/** 右键配置打开原生 TileConfig，Alt 双击切换可交互道具，其他操作交还 Rutz。 */
export function installNativeTileConfigRoute(view) {
  const api = view?.cfg?.tiles;
  if (!api || typeof api.open !== "function") return false;
  if (tileApiOpenState?.api === api) {
    tileApiOpenState.view = view;
    return true;
  }
  if (tileApiOpenState) restoreTileApiPicker();
  const state = {
    api,
    view,
    open: api.open,
    openDescriptor: Object.getOwnPropertyDescriptor(api, "open")
  };
  state.openWrapper = function xjzlNativeTileConfig(id, event, ...rest) {
    if (currentRutzView() !== state.view) return state.open.call(this, id, event, ...rest);
    if (event != null) {
      const target = canvas?.scene?.tiles?.get?.(id);
      if (!event.altKey || !game.user?.isGM || !propState(target)) return state.open.call(this, id, event, ...rest);
      return setPropState(target).catch(error => {
        console.warn(MODULE_ID + " | 切换道具状态失败。", error);
        ui.notifications.error("切换道具状态失败。");
      });
    }
    const scene = canvas?.scene;
    const tile = scene?.tiles?.get?.(id);
    if (!game?.user?.isGM || !scene || canvas.scene !== scene || tile?.parent?.id !== scene.id) return;
    const sheet = tile.sheet;
    if (typeof sheet?.render !== "function") {
      ui?.notifications?.error?.("无法打开该图块的原生设置窗口。");
      return;
    }
    const rendered = sheet.render({ force: true });
    if (rendered?.catch) rendered.catch((error) => console.warn(`${MODULE_ID} | 打开原生 TileConfig 失败。`, error));
    return rendered;
  };
  api.open = state.openWrapper;
  tileApiOpenState = state;
  return true;
}

/** 恢复 Rutz 的图块拾取 API，供场景卸载与模块停用时清理。 */
export function restoreTileApiPicker() {
  const openState = tileApiOpenState;
  if (openState) {
    if (openState.api.open === openState.openWrapper) restoreOwnMethod(openState.api, "open", openState.openDescriptor);
    tileApiOpenState = null;
  }
  const state = tileApiPickState;
  if (!state) return;
  if (state.api.at === state.atWrapper) restoreOwnMethod(state.api, "at", state.atDescriptor);
  if (state.api.pickBox === state.pickBoxWrapper) restoreOwnMethod(state.api, "pickBox", state.pickBoxDescriptor);
  tileApiPickState = null;
}

/** 叠放和烟囱附着共用最近的可见模型命中，地形在前时返回空。 */
export function pickPlacementHit(view, event) {
  const renderer = view.renderer;
  const point = view._xy?.(event);
  const ray = point && renderer._ray?.(...point);
  if (!ray) return null;
  const visibility = visionMode(renderer);
  if (visibility.waitForSource) return null;
  const front = renderer.pick?.(...point, {tokens:false, doors:false, walls:true});
  const model = renderer.opts.models !== "off" && renderer.pickModel?.(...point);
  const limit = propRayLimit(renderer,ray,front,true);
  return nearestPropHit(view, ray, model, visibility, limit);
}

/** 在遮挡距离内比较原生模型和程序化网格，复用调用方已取得的模型命中。 */
export function nearestPropHit(view, ray, model, visibility, limit) {
  const renderer = view.renderer;
  const { o, d } = ray;
  let nearest = limit + 1e-4;
  let closest = null;
  if (model && placementVisibleForPicking(renderer, model, visibility)) {
    const t = modelRayDistance(ray, model);
    if (t >= 0 && t < nearest) {
      nearest = t;
      closest = model;
    }
  }
  const state = rendererStates.get(renderer);
  for (const placement of collectPlacements(renderer, view)) {
    if (!placementVisibleForPicking(renderer, placement, visibility)) continue;
    const hit = {};
    const t = intersectPlacementRay(o, d, placement, state?.getPickMesh, hit);
    if (t < nearest) {
      nearest = t;
      closest = { id:placement.id, up:hit.up };
    }
  }
  if (!closest) return null;
  const [x,y,z] = o.map((v,i) => v + nearest*d[i]);
  return { id:closest.id, up:closest.up, x,y,z };
}

/** 叠放只接受朝上表面，将命中点换算成新图块的中心和楼层相对标高。 */
export function pickPropSurface(view, event, preset) {
  const hit = pickPlacementHit(view,event);
  if (!(hit?.up >= .7)) return null;
  const { x,y,z } = hit;
  const renderer = view.renderer;
  const { sceneX, sceneY, size } = canvas.dimensions;
  const pixel = (origin, value) => (Math.floor(origin / size + 1e-6) + value) * size;
  // 原生模型按占地采样地形，程序化道具和独立粒子按中心格采样。
  const dims = preset.glbAsset?.dimensions;
  const base = dims ? renderer.standAt?.(x, z, dims.width, dims.depth, 0) : renderer.topAt(x,z);
  const lift = (y-base) / renderer.opts.heightStep * (renderer.opts.ftPerLevel || 5);
  if (!Number.isFinite(lift) || lift < -.01) return null;
  return { x:pixel(sceneX,x), y:pixel(sceneY,z), liftFt:Math.max(0,Math.round(lift*100)/100) };
}

function installRayPicker(view, state) {
  const renderer = view.renderer;
  if (typeof renderer.pick !== "function" || typeof renderer._ray !== "function" || typeof renderer._pickCell !== "function") {
    warnOnce("rutz-pick-interface", "Rutz 3.0.1 图块拾取接口不完整，立体道具绘制可用，但立体命中接入已停用。", null);
    return false;
  }
  state.getPickMesh = (placement) => {
    const meshes = placement.preview ? state.previewMeshes : state.meshes;
    const cached = state.sceneId === canvas.scene?.id ? meshes.get(placement.id) : null;
    // 拾取可能先于修改后的首帧，签名匹配后才能使用渲染缓存。
    return cached && cached.signature === placementGeometrySignature(placement)
      ? cached.vertices
      : buildPropGeometry(placement);
  };
  state.originalPick = renderer.pick;
  state.originalPickDescriptor = Object.getOwnPropertyDescriptor(renderer, "pick");
  state.pickWrapper = function xjzlDioramaPropsPick(px, py, options = {}, ...rest) {
    if (state.active && view._tileOn && game.user?.isGM && options.tokens !== false && !options.walls) {
      const marker = state.emitterMarkers?.find(m => Math.hypot(m.x-px,m.y-py) <= 10);
      if (marker) {
        const token = { id: "tile:"+marker.id, prop:true, pickable:true };
        return { type:"token", id:token.id, token };
      }
    }
    const nativeHit = state.originalPick.call(this, px, py, options, ...rest);
    if (!state.active || !view._tileOn || options.tokens === false || options.walls || ![null, "cell"].includes(nativeHit?.type ?? null)) return nativeHit;
    try {
      const visibility = visionMode(this);
      if (visibility.waitForSource) return nativeHit;
      const ray = this._ray(px, py);
      if (!ray) return nativeHit;
      const { o, d } = ray;
      const inv = d.map((axis) => 1 / axis);
      const terrain = this._pickCell(o, d, inv);
      const placements = collectPlacements(this, view).filter((placement) => placementVisibleForPicking(this, placement, visibility));
      let nearest = null;
      for (const placement of placements) {
        const distance = intersectPlacementRay(o, d, placement, state.getPickMesh);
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
  const api = game.modules?.get?.(RUTZ_MODULE_ID)?.api;
  if (!view?.body || !game.user?.isGM || typeof api?.addPanelButton !== "function") return;
  if (registeredPropPanelApi === api) return;
  registeredPropPanelApi?.removePanelButton?.(PROP_PANEL_BUTTON_ID);
  const registered = api.addPanelButton({
    id: PROP_PANEL_BUTTON_ID,
    svg: "<path d=\"M3 4h18v16H3zM7 8h10M7 12h10M7 16h6\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>",
    label: "立体道具预设与外观",
    gmOnly: true,
    onClick: () => openPropBrowser(currentRutzView() ?? view),
    onClose: () => closePropBrowser()
  });
  if (registered) registeredPropPanelApi = api;
}

function snapshotDrawState(gl, textureUnits = [6, 7, 8, 9]) {
  const activeTexture = gl.getParameter(gl.ACTIVE_TEXTURE);
  const textures = textureUnits.map((unit) => {
    gl.activeTexture(gl[`TEXTURE${unit}`]);
    return gl.getParameter(gl.TEXTURE_BINDING_2D);
  });
  gl.activeTexture(activeTexture);
  return {
    program: gl.getParameter(gl.CURRENT_PROGRAM),
    vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
    arrayBuffer: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
    activeTexture,
    textureUnits,
    textures,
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
  saved.textureUnits.forEach((unit, i) => {
    gl.activeTexture(gl[`TEXTURE${unit}`]);
    gl.bindTexture(gl.TEXTURE_2D, saved.textures[i]);
  });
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
function materialTexture(state, path) {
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
      gl.generateMipmap(gl.TEXTURE_2D);
      const uploadError = gl.getError();
      if (uploadError !== gl.NO_ERROR) {
        throw new Error(`WebGL 材质上传失败（0x${uploadError.toString(16)}）。`);
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const aniso = state.renderer.anisoExt;
      if (aniso && state.renderer.maxAniso > 1) {
        gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(4, state.renderer.maxAniso));
      }
      record.texture = texture;
      state.materialRevision++;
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
    requestCurrentDioramaFrame(state);
  };
  image.onerror = () => {
    record.loading = false;
    if (state.released || state.textures.get(path) !== record) return;
    record.failed = true;
    warnOnce(`material:${path}`, `贴图「${path}」不可用，将使用图块分色回退。`);
    requestCurrentDioramaFrame(state);
  };
  image.src = path;
  return null;
}

/** 异步材质完成后按当前视图场景刷新，避免沿用加载开始时的旧场景 ID。 */
export function requestCurrentDioramaFrame(state) {
  const view = game.modules?.get?.(RUTZ_MODULE_ID)?.api?.view;
  const sceneId = canvas?.scene?.id;
  if (!sceneId || view?.renderer !== state.renderer || state.released) return;
  requestDioramaFrame(sceneId);
}

function preparePropFrame(renderer, view) {
  const vision = visionMode(renderer);
  const deferred = Boolean(view.paused || vision.waitForSource || (vision.active && !renderer.visTex));
  const pitch = Number(renderer.cam?.pitch);
  const state = rendererStates.get(renderer);
  const quality = state?.reducedMotion?.matches ? 0
    : Number(game.settings?.get?.(MODULE_ID, "particleQuality") ?? 1);
  const effects = [];
  const markers = view._tileOn && game.user?.isGM ? [] : null;
  const placements = deferred ? [] : collectPlacements(renderer, view, quality ? effects : null,
    quality ? state?.propPoses : null, markers, placementGhostTile(view));
  const windStrength = Number.isFinite(pitch) && pitch < 80
    ? 0.033 * Math.max(0, Math.min(1, (80 - pitch) / 46))
    : 0;
  return {
    vision,
    deferred,
    placements,
    effects, quality, markers,
    canopyOpenings: pitch >= 80 ? controlledCanopyOpenings(renderer, placements) : null,
    batches: null,
    windPhase: (globalThis.performance?.now?.() ?? Date.now()) * 0.00094,
    windStrength
  };
}

function stopAnimationFrame(state) {
  if (state.animationTimer === null || state.animationTimer === undefined) return;
  clearTimeout(state.animationTimer);
  state.animationTimer = null;
}

function scheduleAnimationFrame(state, sceneId) {
  if (state.animationTimer !== null && state.animationTimer !== undefined) return;
  state.animationTimer = setTimeout(() => {
    state.animationTimer = null;
    if (!state.active || state.released || state.view?.paused || canvas?.scene?.id !== sceneId) return;
    requestDioramaFrame(sceneId);
  }, 50);
}

function materialBatchKey(placement) {
  return `${placement.ghost ? "ghost" : ""}\u0000${placement.appearance.topTexture}\u0000${placement.appearance.sideTexture}`;
}

function placementGeometrySignature(placement) {
  const { appearance } = placement;
  return JSON.stringify([
    placement.x, placement.z, placement.width, placement.depth, placement.height,
    placement.baseY, placement.rotation, placement.alpha,
    appearance.shape, appearance.bevel, appearance.footprintScale,
    appearance.modelAspectRatio, appearance.topColor, appearance.sideColor,
    placement.terrainOffsets, appearance.topTexture, appearance.sideTexture
  ]);
}

function getPropBatch(state, batches, placement) {
  const key = materialBatchKey(placement);
  let batch = batches.get(key);
  if (!batch) {
    const topTexturePath = placement.appearance.topTexture;
    const sideTexturePath = placement.appearance.sideTexture;
    batch = {
      key,
      ghost: placement.ghost,
      topTexturePath,
      sideTexturePath,
      members: new Set(),
      resource: null,
      vertexCount: 0,
      vertices: null,
      dirty: true,
      uploadDirty: true
    };
    batches.set(key, batch);
  }
  materialTexture(state, batch.topTexturePath);
  materialTexture(state, batch.sideTexturePath);
  return batch;
}

function removeMeshFromBatch(meshes, batches, id) {
  const mesh = meshes.get(id);
  if (!mesh) return;
  const batch = batches.get(mesh.batchKey);
  if (batch) {
    batch.members.delete(id);
    batch.dirty = true;
  }
  meshes.delete(id);
}

function updateCachedMesh(state, meshes, batches, placement, sceneId) {
  const batchKey = materialBatchKey(placement);
  const signature = placementGeometrySignature(placement);
  const previous = meshes.get(placement.id);
  if (previous?.signature === signature && previous.batchKey === batchKey) return;
  if (previous) removeMeshFromBatch(meshes, batches, placement.id);
  const batch = getPropBatch(state, batches, placement, sceneId);
  meshes.set(placement.id, { signature, batchKey, vertices: buildPropGeometry(placement) });
  batch.members.add(placement.id);
  batch.dirty = true;
}

function rebuildPropBatch(batch, meshes) {
  if (!batch.dirty) return;
  let length = 0;
  for (const id of batch.members) length += meshes.get(id)?.vertices.length ?? 0;
  batch.vertices = new Float32Array(length);
  let offset = 0;
  for (const id of batch.members) {
    const vertices = meshes.get(id)?.vertices;
    if (!vertices) continue;
    batch.vertices.set(vertices, offset);
    offset += vertices.length;
  }
  batch.vertexCount = batch.vertices.length / 11;
  batch.dirty = false;
  batch.uploadDirty = true;
}

function pruneEmptyPropBatches(state, batches) {
  for (const [key, batch] of batches) {
    if (batch.members.size) continue;
    if (!state.renderer.gl.isContextLost?.()) releaseVertexResource(state.renderer.gl, batch.resource);
    batches.delete(key);
  }
}

/** 只重算变更 Tile 所在的材质批次；Rutz 拖动记录进入独立的临时缓存。 */
function syncPropBatches(state, frame) {
  if (frame.deferred) return;
  const sceneId = canvas?.scene?.id ?? null;
  if (state.sceneId !== sceneId) {
    for (const id of state.meshes.keys()) removeMeshFromBatch(state.meshes, state.staticBatches, id);
    for (const id of state.previewMeshes.keys()) removeMeshFromBatch(state.previewMeshes, state.previewBatches, id);
    state.shadowSignature = "";
    state.sceneId = sceneId;
    pruneEmptyPropBatches(state, state.staticBatches);
    pruneEmptyPropBatches(state, state.previewBatches);
  }

  const { placements } = frame;
  retainMaterialTextures(state, placements);
  const activeStatic = new Set();
  const activePreview = new Set();
  for (const placement of placements) {
    if (placement.preview) {
      activePreview.add(placement.id);
      updateCachedMesh(state, state.previewMeshes, state.previewBatches, placement, sceneId);
    } else {
      activeStatic.add(placement.id);
      updateCachedMesh(state, state.meshes, state.staticBatches, placement, sceneId);
    }
  }
  for (const id of state.meshes.keys()) if (!activeStatic.has(id)) removeMeshFromBatch(state.meshes, state.staticBatches, id);
  for (const id of state.previewMeshes.keys()) if (!activePreview.has(id)) removeMeshFromBatch(state.previewMeshes, state.previewBatches, id);
  pruneEmptyPropBatches(state, state.staticBatches);
  pruneEmptyPropBatches(state, state.previewBatches);
}

function uploadPropBatch(state, batch, meshes, usage) {
  rebuildPropBatch(batch, meshes);
  if (!batch.vertexCount) return false;
  const gl = state.renderer.gl;
  if (!batch.resource) batch.resource = createVertexResource(gl);
  if (batch.uploadDirty) {
    gl.bindVertexArray(batch.resource.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, batch.resource.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, batch.vertices, usage);
    // 重新合批时从各 Tile 的网格重建，上传完成后无需保留合并副本。
    batch.vertices = null;
    batch.uploadDirty = false;
  }
  return true;
}

function drawPropBatches(state) {
  const gl = state.renderer.gl;
  for (const [batches, meshes, usage] of [
    [state.staticBatches, state.meshes, gl.STATIC_DRAW],
    [state.previewBatches, state.previewMeshes, gl.DYNAMIC_DRAW]
  ]) {
    for (const batch of batches.values()) {
      if (!uploadPropBatch(state, batch, meshes, usage)) continue;
      gl.uniform1f(state.uniforms.ghost, batch.ghost ? 1 : 0);
      gl.bindVertexArray(batch.resource.vao);
      gl.activeTexture(gl.TEXTURE7);
      gl.bindTexture(gl.TEXTURE_2D, state.textures.get(batch.topTexturePath)?.texture ?? null);
      gl.activeTexture(gl.TEXTURE8);
      gl.bindTexture(gl.TEXTURE_2D, state.textures.get(batch.sideTexturePath)?.texture ?? null);
      gl.uniform1f(state.uniforms.topTextureOn, state.textures.get(batch.topTexturePath)?.texture ? 1 : 0);
      gl.uniform1f(state.uniforms.sideTextureOn, state.textures.get(batch.sideTexturePath)?.texture ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, batch.vertexCount);
    }
  }
}

function drawPropPass(state, renderer, vp, frame, { depthOnly = false, receiveShadow = false, particlesOnly = false } = {}) {
  if (particlesOnly ? !frame.particles?.length : !state.staticBatches.size && !state.previewBatches.size) return;
  const gl = renderer.gl;
  const target = depthOnly ? renderer.shadowFbo : renderer.rt?.fbo;
  if (frame.deferred || !target || gl.getParameter(gl.FRAMEBUFFER_BINDING) !== target || !vp) return;
  const { vision } = frame;
  let saved = null;
  try {
    saved = snapshotDrawState(gl);
    gl.useProgram(state.program);
    gl.uniform1f(state.uniforms.ghost, 0);
    gl.uniformMatrix4fv(state.uniforms.vp, false, vp);
    if (receiveShadow) gl.uniformMatrix4fv(state.uniforms.lightVp, false, frame.light.vp);
    gl.uniform1f(state.uniforms.windPhase, frame.windPhase ?? 0);
    // 投影图使用静态树冠，枝梢摆动可沿用投影缓存。
    gl.uniform1f(state.uniforms.windStrength, depthOnly ? 0 : frame.windStrength);
    const openings = depthOnly ? null : frame.canopyOpenings;
    gl.uniform1i(state.uniforms.canopyOpeningCount, openings ? openings.length / 3 : 0);
    if (openings) gl.uniform3fv(state.uniforms.canopyOpenings, openings);
    gl.uniform2f(state.uniforms.mapSize, renderer.cols, renderer.rows);
    gl.uniform1f(state.uniforms.visionOn, vision.active ? 1 : 0);
    gl.uniform1f(state.uniforms.shadowOn, receiveShadow ? 1 : 0);
    gl.uniform1f(state.uniforms.shadowPass, depthOnly ? 1 : 0);
    gl.uniform1i(state.uniforms.vision, 6);
    gl.uniform1i(state.uniforms.topTexture, 7);
    gl.uniform1i(state.uniforms.sideTexture, 8);
    gl.uniform1i(state.uniforms.shadow, 9);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, vision.active ? renderer.visTex : null);
    gl.activeTexture(gl.TEXTURE9);
    gl.bindTexture(gl.TEXTURE_2D, receiveShadow ? renderer.shadowTex : null);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.CULL_FACE);
    if (depthOnly) gl.disable(gl.BLEND);
    else {
      gl.enable(gl.BLEND);
      gl.blendEquationSeparate(gl.FUNC_ADD, gl.FUNC_ADD);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      if (!particlesOnly) drawContactShadows(state, frame.placements, receiveShadow);
    }
    if (!particlesOnly) drawPropBatches(state);
    else {
      state.particleResource ??= createVertexResource(gl);
      gl.depthMask(false);
      gl.bindVertexArray(state.particleResource.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, state.particleResource.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, frame.particles, gl.STREAM_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, frame.particles.length/11);
    }
  } finally {
    if (saved) restoreDrawState(gl, saved);
  }
}

function drawContactShadows(state, placements, receiveShadow) {
  const { renderer: { gl }, uniforms } = state;
  const strength = receiveShadow ? 0.65 : 1;
  // 接触阴影贴着地形绘制，沿用迷雾和深度测试，但不能挡住稍后绘制的桌脚、角色等物件。
  const shadows = [];
  let vertexCount = 0;
  for (const placement of placements) {
    if (placement.ghost) continue;
    const shadow = buildPropContactShadow({ ...placement, alpha: placement.alpha * strength }, placement.groundY);
    if (!shadow?.length) continue;
    shadows.push(shadow);
    vertexCount += shadow.length / 11;
  }
  if (!vertexCount) return;
  const vertices = new Float32Array(vertexCount * 11);
  let offset = 0;
  for (const shadow of shadows) { vertices.set(shadow, offset); offset += shadow.length; }
  state.contactShadowResource ??= createVertexResource(gl);
  gl.depthMask(false);
  gl.uniform1f(uniforms.shadowOn, 0);
  gl.uniform1f(uniforms.topTextureOn, 0);
  gl.uniform1f(uniforms.sideTextureOn, 0);
  gl.activeTexture(gl.TEXTURE7);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.activeTexture(gl.TEXTURE8);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.bindVertexArray(state.contactShadowResource.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, state.contactShadowResource.buffer);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
  gl.drawArrays(gl.TRIANGLES, 0, vertexCount);
  gl.depthMask(true);
  gl.uniform1f(uniforms.shadowOn, receiveShadow ? 1 : 0);
}

/** 在主画面绘制接触阴影和道具，斜视时采样本帧的 Rutz 投影图。 */
function drawPlacements(state, renderer, cam, view) {
  const frame = state.frame ?? preparePropFrame(renderer, view);
  if (!state.frame) syncPropBatches(state, frame);
  const animatingTree = !frame.deferred && frame.windStrength > 0
    && frame.placements.some((placement) => isTreeShape(placement.appearance.shape));
  if (frame.markers || state.emitterMarkers?.length) syncEmitterMarkers(state, frame.markers ?? []);
  if (frame.effects.length && cam?.right && cam?.up && cam.vp) {
    state.particleBuffer ??= new Float32Array(1024*66);
    frame.particles = particleVertices(frame.effects,cam,performance.now()/1000,frame.quality,state.particleBuffer,frame);
  }
  // 下层阶段只采样一次；Rutz 画完立牌和俯视角色后，再用同一帧深度测试粒子。
  state.particleFrame = frame.particles?.length ? frame : null;
  if (animatingTree || state.movingProp || frame.activeEmitter) scheduleAnimationFrame(state, canvas?.scene?.id);
  else stopAnimationFrame(state);
  const receiveShadow = Boolean(frame.light?.vp && renderer.opts?.shadows && renderer.cam?.pitch < 80 && renderer.shadowTex);
  drawPropPass(state, renderer, cam?.vp, frame, { receiveShadow });
}

/** 在 Rutz 判定阴影缓存之前同步道具变换；视野图的更新仍由 Rutz 自身使缓存失效。 */
function syncShadowCasters(renderer, state, placements) {
  const casters = placements.filter((placement) => placement.alpha >= 0.6);
  const signature = casters.length ? JSON.stringify([canvas.scene?.id, state.materialRevision, casters.map(({
    id, x, z, width, depth, height, baseY, rotation, alpha, appearance, terrainOffsets
  }) => [id, x, z, width, depth, height, baseY, rotation, alpha, appearance.shape,
    appearance.bevel, appearance.footprintScale, appearance.modelAspectRatio, appearance.topTexture, appearance.sideTexture, terrainOffsets])]) : "";
  if (signature !== state.shadowSignature) renderer.shadowVersion++;
  state.shadowSignature = signature;
}

/** 经 Rutz 3.0.1 的光源与深度入口共享原生投影图，接口有误时保留普通道具绘制。 */
function installShadowHooks(renderer, state, view) {
  if (typeof renderer._light !== "function" || typeof renderer._drawStandees !== "function"
    || !renderer.shadowFbo || !renderer.shadowTex || !Number.isFinite(renderer.shadowVersion)) return;
  const originalLight = renderer._light;
  const originalStandees = renderer._drawStandees;
  state.lightDescriptor = Object.getOwnPropertyDescriptor(renderer, "_light");
  state.standeesDescriptor = Object.getOwnPropertyDescriptor(renderer, "_drawStandees");
  state.lightWrapper = function xjzlDioramaPropLight(...args) {
    const light = originalLight.apply(this, args);
    if (state.shadowFailed) return light;
    try {
      state.frame = state.active ? { ...preparePropFrame(this, view), light } : null;
      if (state.frame) syncPropBatches(state, state.frame);
      syncShadowCasters(this, state, state.frame?.placements ?? []);
    } catch (error) {
      state.shadowFailed = true;
      state.frame = null;
      this.shadowVersion++;
      warnOnce("prop-shadow-prepare", "无法准备道具原生投影，已回退到接触阴影。", error);
    }
    return light;
  };
  state.standeesWrapper = function xjzlDioramaPropShadow(layout, cam, light, depthOnly, ...args) {
    const result = originalStandees.call(this, layout, cam, light, depthOnly, ...args);
    if (depthOnly && state.frame && !state.shadowFailed && state.active) {
      try {
        drawPropPass(state, this, light?.vp, state.frame, { depthOnly: true });
      } catch (error) {
        state.shadowFailed = true;
        state.frame = null;
        this.shadowVersion++;
        this.version++;
        warnOnce("prop-shadow-draw", "道具原生投影绘制失败，已回退到接触阴影。", error);
      }
    }
    return result;
  };
  renderer._light = state.lightWrapper;
  renderer._drawStandees = state.standeesWrapper;
}

/** 在 Rutz 计算遮挡、阴影与绘制布局前移除道具 Tile 的立牌记录。 */
function installPropStandeeFilter(renderer, state) {
  if (typeof renderer._standeeLayout !== "function") return false;
  const original = renderer._standeeLayout;
  state.standeeLayoutDescriptor = Object.getOwnPropertyDescriptor(renderer, "_standeeLayout");
  state.standeeLayoutWrapper = function xjzlDioramaPropStandeeLayout(...args) {
    return filterManagedPropStandees(original.apply(this, args), canvas?.scene, state.active);
  };
  renderer._standeeLayout = state.standeeLayoutWrapper;
  return true;
}

function restoreOwnMethod(object, name, descriptor) {
  if (descriptor) Object.defineProperty(object, name, descriptor);
  else delete object[name];
}

function releaseRenderer(renderer, state) {
  if (state.released) return;
  state.released = true;
  state.active = false;
  stopAnimationFrame(state);
  const gl = renderer.gl;
  if (!gl?.isContextLost?.()) {
    if (state.program) gl.deleteProgram(state.program);
    for (const batch of state.staticBatches.values()) releaseVertexResource(gl, batch.resource);
    for (const batch of state.previewBatches.values()) releaseVertexResource(gl, batch.resource);
    releaseVertexResource(gl, state.contactShadowResource);
    releaseVertexResource(gl, state.particleResource);
    for (const record of state.textures.values()) {
      if (record.texture) gl.deleteTexture(record.texture);
    }
  }
  state.textures.clear();
  state.meshes.clear();
  state.previewMeshes.clear();
  state.staticBatches.clear();
  state.previewBatches.clear();
  if (state.modelsWrapper && renderer.setModels === state.modelsWrapper) restoreOwnMethod(renderer, "setModels", state.modelsDescriptor);
  if (state.tokensWrapper && renderer.setTokens === state.tokensWrapper) restoreOwnMethod(renderer, "setTokens", state.tokensDescriptor);
  if (renderer._drawAreas === state.drawWrapper) restoreOwnMethod(renderer, "_drawAreas", state.originalDrawDescriptor);
  if (state.standeeLayoutWrapper && renderer._standeeLayout === state.standeeLayoutWrapper) restoreOwnMethod(renderer, "_standeeLayout", state.standeeLayoutDescriptor);
  if (state.lightWrapper && renderer._light === state.lightWrapper) restoreOwnMethod(renderer, "_light", state.lightDescriptor);
  if (state.standeesWrapper && renderer._drawStandees === state.standeesWrapper) restoreOwnMethod(renderer, "_drawStandees", state.standeesDescriptor);
  if (renderer.pick === state.pickWrapper) restoreOwnMethod(renderer, "pick", state.originalPickDescriptor);
  if (renderer.destroy === state.destroyWrapper) restoreOwnMethod(renderer, "destroy", state.originalDestroyDescriptor);
  state.reducedMotion?.removeEventListener?.("change", state.refreshMotion);
  state.restoreInteraction?.();
  syncEmitterMarkers(state, []);
  state.restoreMotion?.();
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
    const state = rendererStates.get(renderer);
    state.view = view;
    installTileApiPicker(view);
    installToolbarButton(view);
    return true;
  }
  if (typeof renderer._drawAreas !== "function" || typeof renderer._standeeLayout !== "function" || typeof renderer.topAt !== "function" || typeof renderer.destroy !== "function" || !renderer.gl || !renderer.canvas) {
    warnOnce("rutz-interface", "Rutz 3.0.1 私有绘制接口不完整，立体道具绘制已停用。");
    return false;
  }

  let resources;
  try {
    resources = createResources(renderer);
  } catch (error) {
    warnOnce("resource-create", "立体道具绘制资源初始化失败，Diorama 将继续使用原生渲染。", error);
    return false;
  }

  const state = {
    ...resources,
    view,
    active: true,
    reducedMotion: globalThis.matchMedia?.("(prefers-reduced-motion: reduce)"),
    animationTimer: null,
    materialRevision: 0,
    meshes: new Map(),
    previewMeshes: new Map(),
    staticBatches: new Map(),
    previewBatches: new Map(),
    contactShadowResource: null,
    sceneId: null,
    shadowSignature: "",
    originalDraw: renderer._drawAreas,
    originalDrawDescriptor: Object.getOwnPropertyDescriptor(renderer, "_drawAreas"),
    originalPick: null,
    originalPickDescriptor: null,
    originalDestroy: renderer.destroy,
    originalDestroyDescriptor: Object.getOwnPropertyDescriptor(renderer, "destroy")
  };
  const drawWrapper = function xjzlDioramaPropsDrawAreas(list, cam, upper, env, ...rest) {
    if (state.active) {
      try {
        if (upper === false) drawPlacements(state, this, cam, view);
        else if (upper === true && state.particleFrame) {
          drawPropPass(state, this, cam.vp, state.particleFrame, { particlesOnly: true });
          state.particleFrame = null;
        }
      } catch (error) {
        state.active = false;
        state.frame = null;
        warnOnce("draw-failure", "立体道具绘制发生错误，已停用扩展，Rutz 将继续运行。", error);
        requestDioramaFrame(canvas?.scene?.id);
      }
    }
    const result = state.originalDraw.call(this, list, cam, upper, env, ...rest);
    return result;
  };
  const destroyWrapper = function xjzlDioramaPropsDestroy(...args) {
    releaseRenderer(this, state);
    return state.originalDestroy?.apply(this, args);
  };
  state.drawWrapper = drawWrapper;
  state.destroyWrapper = destroyWrapper;
  renderer._drawAreas = drawWrapper;
  if (!installPropStandeeFilter(renderer, state)) {
    releaseRenderer(renderer, state);
    warnOnce("rutz-standee-interface", "Rutz 立牌布局接口不可用，立体道具绘制已停用，以免图块重复显示。");
    return false;
  }
  state.refreshMotion = () => requestCurrentDioramaFrame(state);
  state.reducedMotion?.addEventListener?.("change", state.refreshMotion);
  installPropMotion(renderer, state);
  state.restoreInteraction = installPropInteraction(view);
  installShadowHooks(renderer, state, view);
  installRayPicker(view, state);
  if (typeof state.originalDestroy === "function") renderer.destroy = destroyWrapper;
  // Rutz 每帧重新收集模型，倾角参与原生几何和阴影缓存的更新。
  const setModels = renderer.setModels;
  if (typeof setModels === "function") {
    // Rutz 先提交模型，再提交本帧立牌。切换摆放方式时只在对应绘制列表中出现一次。
    const boards = [];
    const setTokens = renderer.setTokens;
    if (typeof setTokens === "function") {
      state.tokensDescriptor = Object.getOwnPropertyDescriptor(renderer, "setTokens");
      state.tokensWrapper = function (tokens, ...rest) {
        return setTokens.call(this, boards.length ? tokens.concat(boards) : tokens, ...rest);
      };
      renderer.setTokens = state.tokensWrapper;
    }
    state.modelsDescriptor = Object.getOwnPropertyDescriptor(renderer, "setModels");
    state.modelsWrapper = function (models, ...rest) {
      boards.length = 0;
      return setModels.call(this, previewMenuModels(models, boards), ...rest);
    };
    renderer.setModels = state.modelsWrapper;
  }
  rendererStates.set(renderer, state);
  installTileApiPicker(view);
  installToolbarButton(view);
  return true;
}

/** 通知 Rutz 的空闲帧循环：Tile 几何或显示属性已更新。 */
export function requestDioramaFrame(sceneId) {
  if (!checkRutzCompatibility().compatible) return;
  const view = game.modules?.get?.(RUTZ_MODULE_ID)?.api?.view;
  if (!view?.renderer || canvas?.scene?.id !== sceneId) return;
  if (Number.isFinite(view.renderer.version)) view.renderer.version++;
}
