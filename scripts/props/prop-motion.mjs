import { inView } from "./prop-particles.mjs";
import { visionMode } from "../diorama/diorama-view-state.mjs";
import { MODULE_ID, RUTZ_MODULE_ID } from "./props-data.mjs";
import { PROP_RIGS } from "./prop-rigs.mjs";

const root = "modules/" + MODULE_ID + "/resource/presets/";
const rigs = new Map(Object.entries(PROP_RIGS).map(([id, rig]) => [root + id + ".glb", rig]));
const duration = 620;

const switches = [["closed","关闭"],["open","打开"]];
function options(rig) {
  if (rig.wheel) return [["stopped","停止"],["running","转动"]];
  if (rig.lantern) return [["off","熄灭"],["lit","点亮"]];
  return rig.open ? [...switches,["empty","已搜刮"]] : switches;
}

function tileRig(tile) {
  const native = tile?.flags?.[RUTZ_MODULE_ID];
  return native?.tileMode === "model" && rigs.get(native.model);
}

/** 只识别已校准的原生模型，旧图块以文件初始姿态为准。 */
export function propState(tile) {
  const rig = tileRig(tile);
  if (!rig) return null;
  const value = tile.flags[MODULE_ID]?.motion;
  const states = options(rig);
  return states.some(([key])=>key===value) ? value : states[rig.open || rig.wheel ? 1 : 0][0];
}

/** 图块配置和立体道具面板共享同一组操作。 */
export function propActions(tile) {
  const current = propState(tile);
  return current ? options(tileRig(tile)).map(([id,name])=>({id,name,current:id===current})) : [];
}

/** GM 宏入口。只写入最终表现状态，物品与规则由系统管理。 */
export async function setPropState(target, value) {
  const tile = typeof target === "string" ? canvas.scene.tiles.get(target) : target?.document ?? target;
  const current = propState(tile);
  if (!game.user.isGM || !current || !tile.update) throw new Error("请由 GM 选择可交互道具。");
  const states = options(tileRig(tile));
  const next = value ?? states[current === states[0][0] ? 1 : 0][0];
  if (!states.some(([key])=>key===next)) throw new Error("该道具不支持指定状态。");
  if (current !== next) await tile.update({ ["flags." + MODULE_ID + ".motion"]: next });
  return next;
}

/** 绕局部转轴旋转顶点，法线用逆转置补偿导出时的非等比缩放。 */
function rotate(pos,nrm,spans,a,b,x,y,angle,k=1) {
  const c = Math.cos(angle), s = Math.sin(angle);
  for (let j=0; j<spans.length; j+=2) {
    for (let i=spans[j]*3; i<spans[j+1]*3; i+=3) {
      const u = pos[i+a]-x, v = pos[i+b]-y;
      pos[i+a] = x + u*c - v*s*k;
      pos[i+b] = y + u*s/k + v*c;
      const nu = nrm[i+a], nv = nrm[i+b];
      nrm[i+a] = nu*c - nv*s/k;
      nrm[i+b] = nu*s*k + nv*c;
    }
  }
}

/** 对指定实例的活动部件求姿态，不修改共享模型、纹理及其他实例。 */
export function poseModel(file, rig, amount, empty=false) {
  const parts = file.parts.map(part => {
    const name = part.name;
    if (rig.lantern && name === "青石灯笼暖色窗面") {
      const col = part.col.map((value,i)=>value*(.38+amount*[2.6,1.85,1.3][i%3]));
      return { ...part, col };
    }
    const lid = rig.lid?.[name], loot = rig.loot?.[name];
    const left = rig.left?.[name], right = rig.right?.[name];
    const wheel = rig.wheel && (name === "轮辐" || name === "水斗");
    if (!lid && !loot && !left && !right && !wheel) return part;
    const pos = part.pos.slice(), nrm = part.nrm.slice();
    if (lid) rotate(pos,nrm,lid,1,2,rig.y,rig.z,(amount-Number(rig.open))*1.77,rig.ratio);
    if (left) rotate(pos,nrm,left,0,2,-rig.x,0,amount*1.4,rig.ratio);
    if (right) rotate(pos,nrm,right,0,2,rig.x,0,-amount*1.4,rig.ratio);
    if (wheel) rotate(pos,nrm,[0,pos.length/3],0,1,0,rig.y,amount);
    // 闭合时将超出箱沿的财宝沉入箱内，空箱则收进底板。
    if (loot && (empty || amount < 1)) {
      for (let i=loot[0]*3; i<loot[1]*3; i+=3) {
        if (empty) pos[i] = pos[i+2] = 0;
        pos[i+1] = empty ? .1 : pos[i+1] - .28*(1-amount);
      }
    }
    return { ...part, pos, nrm };
  });
  return { ...file, parts };
}

// Rutz 3.0 的模型顶点布局。仅刷新目标实例在合批 VBO 和拾取缓存中的区间。
function uploadPose(renderer, model, file, rig, pose, pick, start) {
  const local = Object.create(renderer);
  local._modelFile = () => poseModel(file, rig, pose.amount, pose.target === "empty");
  const { data } = local._modelGeo([model]);
  const stride = 18;
  if (data.length !== pose.count * stride || start + pose.count > pick.pos.length / 3) {
    throw new Error("Rutz 模型顶点布局不匹配。");
  }
  const { gl } = renderer;
  const previous = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
  try {
    gl.bindBuffer(gl.ARRAY_BUFFER, renderer.modelMesh.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, start * stride * 4, data);
  } finally {
    gl.bindBuffer(gl.ARRAY_BUFFER, previous);
  }
  const bounds = pick.models.find(m => m.id === model.id);
  if (bounds) {
    bounds.lo.fill(Infinity);
    bounds.hi.fill(-Infinity);
    for (let i=0; i<pose.count; i++) for (let axis=0; axis<3; axis++) {
      const value = data[i*stride+axis];
      pick.pos[(start+i)*3+axis] = value;
      bounds.lo[axis] = Math.min(bounds.lo[axis], value);
      bounds.hi[axis] = Math.max(bounds.hi[axis], value);
    }
  }
  if (!rig.wheel || pose.target === "stopped") renderer.shadowVersion++;
}

/** 原生几何同步后更新活动实例。重新进入场景直接显示终态，快速反转从当前角度继续。 */
export function installPropMotion(renderer, state) {
  if (!renderer.modelMesh?.vbo || !renderer.gl?.bufferSubData ||
      !["_syncGeo","_modelGeo","_modelFile"].every(key => typeof renderer[key] === "function")) return;
  const original = renderer._syncGeo;
  const descriptor = Object.getOwnPropertyDescriptor(renderer, "_syncGeo");
  const poses = state.propPoses = new Map();
  let lastPick, instances = [], failed = false;
  function update() {
    const pick = renderer._pickGeo;
    if (!pick?.models || !pick.pos) return;
    const rebuilt = lastPick !== pick;
    if (rebuilt) {
      lastPick = pick;
      instances = [];
      let start = 0;
      for (const model of renderer.models) {
        const file = renderer._modelFile(model.src);
        if (!file?.ready) continue;
        const rig = rigs.get(model.src);
        const count = file.parts.reduce((sum,p)=>sum+p.pos.length/3,0);
        if (rig && file.parts.length === Object.keys(rig.counts).length && file.parts.every(p => rig.counts[p.name] === p.pos.length/3)) {
          instances.push({model, file, rig, start, count});
        }
        start += count;
      }
      for (const id of poses.keys()) if (!instances.some(({model})=>model.id===id)) poses.delete(id);
    }
    state.movingProp = false;
    const now = performance.now();
    if (!instances.length) return;
    const vision = visionMode(renderer);
    const reduced = state.reducedMotion?.matches;
    for (const { model, file, rig, start, count } of instances) {
      const tile = canvas.scene?.tiles?.get(model.id);
      const target = propState(tile);
      if (!target || tile.flags[RUTZ_MODULE_ID].model !== model.src) continue;
      const end = Number(["open","empty","lit"].includes(target));
      const visible = !state.view?.paused && renderer.opts?.models !== "off" && !tile.hidden
        && (!vision.active || renderer.visAt?.(model.x,model.z) >= .35) && !vision.waitForSource;
      let pose = poses.get(model.id);
      if (pose?.tile !== tile || pose.rig !== rig) {
        pose = { tile, rig, count, target, amount:end, from:end, time:-Infinity };
        poses.set(model.id,pose);
      }
      const changed = pose.target !== target;
      if (changed) {
        Object.assign(pose,{ from:pose.amount, target, time:now });
        if (visible && (rig.lid || rig.gate) && target !== "empty" && game.settings.get(MODULE_ID,"propAudio")) {
          const action = target === "open" ? "open" : "close";
          const src = "sounds/doors/wood/"+action+(rig.gate ? "-heavy" : "")+".ogg";
          const warn = error => console.warn(MODULE_ID+" | 机关音效播放失败。",error);
          try { Promise.resolve(foundry.audio.AudioHelper.play({src, volume:.32},false)).catch(warn); }
          catch (error) { warn(error); }
        }
      }
      if (rig.wheel) {
        const radius = 3*Math.max(model.w,model.h);
        const base = pick.pos[start*3+1];
        const running = visible && !reduced && target === "running"
          && inView(renderer._lastCam?.vp,model.x,base,model.z,radius);
        state.movingProp ||= running;
        if (!rebuilt && !changed && (!running || now-pose.time<50)) continue;
        if (running && !changed && Number.isFinite(pose.time)) pose.amount += Math.min(150, now-pose.time)*.00052;
        pose.time = now;
        uploadPose(renderer,model,file,rig,pose,pick,start);
        continue;
      }
      if (!rebuilt && !changed && pose.amount === end) continue;
      // 未操作过的旧灯笼保持原始窗色。
      if (rig.lantern && !tile.flags[MODULE_ID]?.motion && !changed && rebuilt) continue;
      const t = reduced || !visible
        ? 1 : Math.min(1,(now-pose.time)/duration);
      pose.amount = pose.from + (end-pose.from)*t*t*(3-2*t);
      state.movingProp ||= t < 1;
      if (rebuilt && !rig.lantern && pose.amount === Number(Boolean(rig.open)) && target !== "empty") continue;
      uploadPose(renderer,model,file,rig,pose,pick,start);
    }
  }
  function sync(...args) {
    const result = original.apply(this,args);
    if (!failed && state.active) {
      try { update(); }
      catch (error) {
        failed = true;
        state.movingProp = false;
        poses.clear();
        renderer._modelsDirty = true;
        console.warn(MODULE_ID + " | 道具动画不可用，恢复原生模型。",error);
      }
    }
    return result;
  }
  renderer._syncGeo = sync;
  state.restoreMotion = () => {
    if (renderer._syncGeo !== sync) return;
    if (descriptor) Object.defineProperty(renderer,"_syncGeo",descriptor);
    else delete renderer._syncGeo;
    renderer._modelsDirty = true;
    poses.clear();
  };
}
