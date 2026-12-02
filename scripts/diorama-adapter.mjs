import {
  buildPropContactShadow,
  buildPropGeometry,
  fitPlacementToModel,
  getHouseRoofExtents,
  MOUNTAIN_BOULDER_SUPPORT_POINTS,
  rockClusterParts
} from "./prop-geometry.mjs";
import { checkRutzCompatibility, isHouseShape, isTreeShape, MODULE_ID, RUTZ_MODULE_ID, readAppearance } from "./props-data.mjs";
import { openPropBrowser } from "./prop-browser.mjs";
import { collectDioramaWorldFireDraws, restoreDioramaOverlayFire } from "./diorama-fxmaster-compat.mjs";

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
let tileApiPickState = null;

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
  float opacity = 1.0;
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
  } else if (a_surface > 8.5) {
    float t = fract(u_windPhase * 0.19 + a_shade);
    float twist = t * 12.0 + a_shade * 6.28;
    float orbit = sin(t * 7.0 + a_shade * 13.0);
    vec2 local = (a_uv - 0.5) * (0.060 + a_shade * 0.028);
    vec3 right = vec3(cos(twist), 0.0, sin(twist));
    vec3 up = vec3(-right.z * 0.52, 0.82, right.x * 0.52);
    position += right * local.x + up * local.y;
    position += vec3(t * 0.24 + orbit * 0.065, -(a_surface - 9.0) * t, t * 0.10 + cos(twist) * 0.034);
    opacity = smoothstep(0.0, 0.13, t) * (1.0 - smoothstep(0.83, 1.0, t))
      * min(1.0, u_windStrength * 160.0);
  }
  v_color = vec4(a_color.rgb, a_color.a * opacity);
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
  bool petal = v_surface > 8.5;
  bool canopy = (v_surface > 2.5 && v_surface < 4.5) || (v_surface > 5.5 && !petal);
  if (u_visionOn > 0.5 && texture(u_vision, v_map / u_mapSize).r < 0.25) discard;
  if (u_shadowPass > 0.5 && (petal || v_color.a < 0.6)) discard;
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
  } else if (u_topTextureOn > 0.5 && v_surface > 2.5 && !petal) {
    vec4 material = texture(u_topTexture, v_uv);
    if (canopy && material.a < 0.43) discard;
    color = vec4(material.rgb * v_shade, material.a * v_color.a);
  }
  if (color.a < 0.02) discard;
  if (u_shadowPass > 0.5 && color.a < 0.4) discard;
  if (u_shadowOn > 0.5) color.rgb *= shadowLight();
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
      if (!vao || !buffer) throw new Error("无法创建立体道具顶点资源。");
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

function controlledCanopyOpenings(renderer, placements) {
  const trees = placements.filter(({ appearance }) => isTreeShape(appearance.shape)).map(fitPlacementToModel);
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

/** 收集当前视图中应绘制的立体道具，并将图块尺寸和标高换算为 Rutz 渲染单位。 */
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

  for (const tile of currentSceneTiles(scene)) {
    const appearance = readAppearance(tile);
    if (!appearance) continue;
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
    const placement = {
      id: tile.id,
      x,
      z,
      width,
      depth,
      rotation,
      // 实体高度与横纵格宽共用 Rutz 空间单位；heightStep 只缩放楼层和地形标高。
      height: appearance.height,
      groundY: ground,
      baseY: ground + elevationDelta,
      alpha: Math.min(1, Math.max(0, alpha)),
      appearance
    };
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
    return !readAppearance(tile);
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

/** 包围盒命中后再测试屋顶与墙面，陡斜视下可穿过屋坡外的空区。 */
function intersectHouseMesh(origin, direction, mesh) {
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
    if (distance >= 0) nearest = Math.min(nearest, distance);
  }
  return nearest;
}

/** 与道具按模型比例适配后的旋转范围相交，返回相机射线进入实体的距离。 */
export function intersectPlacementRay(origin, direction, placement) {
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
  if (placement.appearance?.shape === "sealed-jar") {
    return intersectVerticalCylinder(localOrigin, localDirection, Math.min(halfWidth, halfDepth), placement.baseY, placement.baseY + placement.height);
  }
  const lower = [-halfWidth, placement.baseY, -halfDepth];
  const upper = [halfWidth, placement.baseY + placement.height, halfDepth];
  if (placement.appearance?.shape === "weathered-rock-cluster") {
    const parts = rockClusterParts(fitted);
    lower[1] = Math.min(...parts.map((part) => part.baseY + Math.min(0, ...part.terrainOffsets)));
    upper[1] = Math.max(...parts.map((part) => part.baseY + part.height));
  }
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
  if (far < 0) return Infinity;
  return isHouseShape(placement.appearance?.shape) ? intersectHouseMesh(origin, direction, buildPropGeometry(placement)) : near;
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

/** 酒坛实体未命中时跳过它，按 Rutz 原生图块顺序继续查找下层 Tile。 */
function nativeTileBelowMissedProps(x, z, placements) {
  const scene = canvas?.scene, dimensions = canvas?.dimensions;
  if (!scene || !dimensions?.size) return null;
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
    if (!tile.texture?.src || (tile.hidden && !game.user?.isGM) || !(Number(tile.alpha ?? 1) > 0.02)) return false;
    const mode = tile.flags?.[RUTZ_MODULE_ID]?.tileMode;
    const configuredShow = tile.flags?.[RUTZ_MODULE_ID]?.show;
    const show = ["2d", "3d", "both"].includes(configuredShow)
      ? configuredShow
      : sceneRule === "set" ? (["flat", "upright", "panel"].includes(mode) ? "both" : "2d") : "both";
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
    if (placement && readAppearance(tile) && !placementContainsPoint(placement, x, z)) continue;
    return tile.id;
  }
  return null;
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
  if (nativePlacement && readAppearance(tileMap.get(nativeId)) && !placementContainsPoint(nativePlacement, x, z)) {
    nativeId = nativeTileBelowMissedProps(x, z, placements);
  }
  const candidates = placements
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
  const icon = document.createElement("i");
  icon.className = "fa-solid fa-boxes-stacked";
  icon.setAttribute("aria-hidden", "true");
  button.replaceChildren(icon);
  button.setAttribute("aria-label", "立体道具预设与外观");
  button.dataset.xjzlDioramaProps = "open-browser";
  view._xjzlPropButton = button;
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

function preparePropFrame(renderer, view) {
  const vision = visionMode(renderer);
  const deferred = Boolean(view.paused || vision.waitForSource || (vision.active && !renderer.visTex));
  const pitch = Number(renderer.cam?.pitch);
  const placements = deferred ? [] : collectPlacements(renderer, view);
  const windStrength = Number.isFinite(pitch) && pitch < 80
    ? 0.033 * Math.max(0, Math.min(1, (80 - pitch) / 46))
    : 0;
  return {
    vision,
    deferred,
    placements,
    canopyOpenings: pitch >= 80 ? controlledCanopyOpenings(renderer, placements) : null,
    batches: null,
    windPhase: (globalThis.performance?.now?.() ?? Date.now()) * 0.00094,
    windStrength
  };
}

function stopWindFrame(state) {
  if (state.windTimer === null || state.windTimer === undefined) return;
  clearTimeout(state.windTimer);
  state.windTimer = null;
}

function scheduleWindFrame(state, sceneId) {
  if (state.windTimer !== null && state.windTimer !== undefined) return;
  state.windTimer = setTimeout(() => {
    state.windTimer = null;
    if (!state.active || state.released || state.view?.paused || canvas?.scene?.id !== sceneId
      || Number(state.renderer.cam?.pitch) >= 80) return;
    requestDioramaFrame(sceneId);
  }, 50);
}

/** 同一帧的主画面与投影共用批次，并按图块变换和外观缓存不变的模型网格。 */
function propBatches(state, frame) {
  if (frame.batches) return frame.batches;
  const { placements } = frame;
  retainMaterialTextures(state, placements);
  const batches = new Map();
  const activeIds = new Set();
  for (const placement of placements) {
    activeIds.add(placement.id);
    const topPath = placement.appearance.topTexture;
    const sidePath = placement.appearance.sideTexture;
    const key = `${topPath}\u0000${sidePath}`;
    let batch = batches.get(key);
    if (!batch) {
      batch = {
        topTexture: materialTexture(state, topPath, canvas.scene?.id),
        sideTexture: materialTexture(state, sidePath, canvas.scene?.id),
        meshes: [], vertexCount: 0
      };
      batches.set(key, batch);
    }
    const signature = JSON.stringify([
      placement.x, placement.z, placement.width, placement.depth, placement.height,
      placement.baseY, placement.rotation, placement.alpha,
      placement.appearance.shape, placement.appearance.bevel, placement.appearance.footprintScale,
      placement.appearance.modelAspectRatio, placement.appearance.topColor, placement.appearance.sideColor,
      placement.terrainOffsets, topPath, sidePath
    ]);
    let cached = state.meshes.get(placement.id);
    if (!cached || cached.signature !== signature) {
      cached = { signature, vertices: buildPropGeometry(placement) };
      state.meshes.set(placement.id, cached);
    }
    const mesh = cached.vertices;
    batch.vertexCount += mesh.length / 11;
    batch.meshes.push(mesh);
  }
  for (const id of state.meshes.keys()) if (!activeIds.has(id)) state.meshes.delete(id);
  for (const batch of batches.values()) {
    if (!batch.vertexCount) continue;
    batch.vertices = new Float32Array(batch.vertexCount * 11);
    let offset = 0;
    for (const mesh of batch.meshes) { batch.vertices.set(mesh, offset); offset += mesh.length; }
  }
  frame.batches = batches;
  return batches;
}

function drawPropPass(state, renderer, vp, frame, { depthOnly = false, receiveShadow = false } = {}) {
  const gl = renderer.gl;
  const target = depthOnly ? renderer.shadowFbo : renderer.rt?.fbo;
  if (frame.deferred || !target || gl.getParameter(gl.FRAMEBUFFER_BINDING) !== target || !vp) return;
  const batches = propBatches(state, frame);
  if (!batches.size) return;
  const { vision } = frame;
  let saved = null;
  try {
    saved = snapshotDrawState(gl);
    gl.bindVertexArray(state.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, state.buffer);
    gl.useProgram(state.program);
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
      drawContactShadows(state, frame.placements, receiveShadow);
    }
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

function drawContactShadows(state, placements, receiveShadow) {
  const { renderer: { gl }, uniforms } = state;
  const strength = receiveShadow ? 0.65 : 1;
  // 接触阴影贴着地形绘制，沿用迷雾和深度测试，但不能挡住稍后绘制的桌脚、角色等物件。
  gl.depthMask(false);
  gl.uniform1f(uniforms.shadowOn, 0);
  gl.uniform1f(uniforms.topTextureOn, 0);
  gl.uniform1f(uniforms.sideTextureOn, 0);
  gl.activeTexture(gl.TEXTURE7);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.activeTexture(gl.TEXTURE8);
  gl.bindTexture(gl.TEXTURE_2D, null);
  for (const placement of placements) {
    const shadow = buildPropContactShadow({ ...placement, alpha: placement.alpha * strength }, placement.groundY);
    if (!shadow?.length) continue;
    gl.bufferData(gl.ARRAY_BUFFER, shadow, gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, shadow.length / 11);
  }
  gl.depthMask(true);
  gl.uniform1f(uniforms.shadowOn, receiveShadow ? 1 : 0);
}

/** 在主画面绘制接触阴影和道具，斜视时采样本帧的 Rutz 投影图。 */
function drawPlacements(state, renderer, cam, view) {
  const frame = state.frame ?? preparePropFrame(renderer, view);
  const animatingTree = !frame.deferred && frame.windStrength > 0
    && frame.placements.some((placement) => isTreeShape(placement.appearance.shape));
  if (animatingTree) scheduleWindFrame(state, canvas?.scene?.id);
  else stopWindFrame(state);
  const receiveShadow = Boolean(frame.light?.vp && renderer.opts?.shadows && renderer.cam?.pitch < 80 && renderer.shadowTex);
  drawPropPass(state, renderer, cam?.vp, frame, { receiveShadow });
}

/** 用 Rutz 的特效着色器绘制火焰，沿用当前场景深度而不写入新的深度。 */
function drawWorldFire(renderer, cam, view, flat, deferred) {
  const { gl, pFx, quadVao } = renderer;
  if (!pFx?.p || !quadVao || !cam?.vp || typeof renderer._fxTexFor !== "function"
    || typeof renderer._fxBlend !== "function" || typeof renderer.visAt !== "function") return;

  let saved = null;
  try {
    const draws = collectDioramaWorldFireDraws(view, renderer, cam, flat, deferred);
    if (!draws.length) return;
    saved = snapshotDrawState(gl, [0]);
    gl.activeTexture(gl.TEXTURE0);
    const atlases = new Map();
    const failedRecords = new Set();
    let uploadFailed = false;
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
      if (!atlases.get(source)?.tex) {
        uploadFailed = true;
        failedRecords.add(owner);
      }
    }
    if (failedRecords.size) restoreDioramaOverlayFire(view, failedRecords);
    if (uploadFailed) warnOnce("world-fire-texture", "个别火焰图集上传失败，该效果本帧回退至 FXMaster 覆盖层。", uploadError);
    const fireDraws = draws.filter(({ owner }) => owner?.worldFire);
    if (!fireDraws.length) return;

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
      // 与 Rutz 的动画纹理共用空闲场景刷新节奏，有实际绘制时才保持动画。
      renderer._animFrame = renderer.frameNo;
    }
  } catch (error) {
    restoreDioramaOverlayFire(view);
    warnOnce("world-fire-draw", "火焰深度绘制失败，已回退 FXMaster 覆盖层。", error);
  } finally {
    if (saved) restoreDrawState(gl, saved);
  }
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

/** 经 Rutz 2.8.1 的光源与深度入口共享原生投影图，接口有误时保留普通道具绘制。 */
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
  stopWindFrame(state);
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
  state.meshes.clear();
  if (renderer._drawAreas === state.drawWrapper) restoreOwnMethod(renderer, "_drawAreas", state.originalDrawDescriptor);
  if (state.standeeLayoutWrapper && renderer._standeeLayout === state.standeeLayoutWrapper) restoreOwnMethod(renderer, "_standeeLayout", state.standeeLayoutDescriptor);
  if (state.lightWrapper && renderer._light === state.lightWrapper) restoreOwnMethod(renderer, "_light", state.lightDescriptor);
  if (state.standeesWrapper && renderer._drawStandees === state.standeesWrapper) restoreOwnMethod(renderer, "_drawStandees", state.standeesDescriptor);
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
  if (typeof renderer._drawAreas !== "function" || typeof renderer._standeeLayout !== "function" || typeof renderer.topAt !== "function" || typeof renderer.destroy !== "function" || !renderer.gl || !renderer.canvas) {
    warnOnce("rutz-interface", "Rutz 私有绘制接口与 2.8.1 基线不符，立体道具绘制已停用。");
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
    windTimer: null,
    materialRevision: 0,
    meshes: new Map(),
    shadowSignature: "",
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
        state.frame = null;
        warnOnce("draw-failure", "立体道具绘制发生错误，已停用扩展，Rutz 将继续运行。", error);
        requestDioramaFrame(canvas?.scene?.id);
      }
    }
    // 斜视时读取立牌深度，俯视时在角色图标之前把火焰贴地绘制。
    const flat = this.cam?.pitch >= 80;
    if (upper && !flat) drawWorldFire(this, cam, view, false, state.frame?.deferred);
    const result = state.originalDraw.call(this, list, cam, upper, env, ...rest);
    if (!upper && flat) drawWorldFire(this, cam, view, true, state.frame?.deferred);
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
  installShadowHooks(renderer, state, view);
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
