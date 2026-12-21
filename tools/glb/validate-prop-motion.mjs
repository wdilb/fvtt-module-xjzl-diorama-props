import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { DEFAULT_RUTZ_CORE } from "./rutz-glb-validation.mjs";
import { collectPlacements } from "../../scripts/props/diorama-adapter.mjs";
import { PROP_RIGS } from "../../scripts/props/prop-rigs.mjs";
import { installPropMotion, poseModel } from "../../scripts/props/prop-motion.mjs";
import { MODULE_ID, RUTZ_MODULE_ID } from "../../scripts/props/props-data.mjs";

// 使用本机原生解析、合批和拾取几何，只用内存模拟 GPU 缓冲区。
const { DioramaRenderer, parseGlb } = await import(pathToFileURL(process.argv[2] ?? DEFAULT_RUTZ_CORE));
const tiles = new Map();
globalThis.canvas = { scene:{ tiles }, visibility:{tokenVision:false} };
globalThis.game = { user:{isGM:true}, settings:{get:()=>false} };
let now = 0;
globalThis.performance = {now:()=>now};
globalThis.matchMedia = ()=>({matches:false});
for (const [id,rig] of Object.entries(PROP_RIGS)) {
  const bytes = await readFile(new URL("../../resource/presets/"+id+".glb",import.meta.url));
  const file = { ...parseGlb(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)), ready:true };
  const src = "modules/"+MODULE_ID+"/resource/presets/"+id+".glb";
  const models = ["fixed","moving"].map((key,i)=>({id:key,src,x:5+i*3,z:4,w:1.2,h:1.3,rot:35,free:true}));
  const target = rig.lantern ? "lit" : rig.wheel ? "stopped" : rig.open ? "closed" : "open";
  for(const {id} of models) tiles.set(id,{id,flags:{[RUTZ_MODULE_ID]:{tileMode:"model",model:src},[MODULE_ID]:{}}});
  const original = file.parts.map(p=>p.pos.slice());
  assert.deepEqual(Object.fromEntries(file.parts.map(p=>[p.name,p.pos.length/3])),rig.counts);
  const posed = poseModel(file,rig,.7);
  assert.ok(posed.parts.some((p,i)=>p.pos.some((v,k)=>v!==original[i][k]) || p.col!==file.parts[i].col));
  assert.ok(posed.parts.every(p=>p.pos.every(Number.isFinite) && p.nrm.every(Number.isFinite)));
  if (rig.open) {
    const pearl = poseModel(file,rig,1,true).parts.find(p=>p.name==="珍珠");
    assert.ok(pearl.pos.every((v,i)=>i%3===1 || v===0));
  }
  let gpu;
  const renderer = Object.assign(Object.create(DioramaRenderer.prototype), {
    models, modelMesh:{ vbo:{} }, stats:{}, opts:{heightStep:.5}, shadowVersion:0,
    _modelFile:()=>file, _uploadMesh:(_mesh,data)=>{gpu=data.slice();},
    gl:{getParameter:()=>null,bindBuffer(){},bufferSubData(_target,offset,data){gpu.set(data,offset/4);}}
  });
  const state = {active:true};
  const native = renderer._syncGeo;
  installPropMotion(renderer,state);
  renderer._modelsDirty = true;
  renderer._syncGeo();
  const initial = gpu.slice();
  const pick = renderer._pickGeo.pos.slice();
  if (rig.wheel) {
    now += 200;
    renderer._syncGeo();
    assert.ok(gpu.some((v,k)=>v!==initial[k]));
    initial.set(gpu);
    tiles.get("fixed").flags[MODULE_ID].motion = "stopped";
  }
  tiles.get("moving").flags[MODULE_ID].motion = target;
  renderer._syncGeo();
  now += 310;
  renderer._syncGeo();
  const halfway = gpu.slice();
  now += 320;
  renderer._syncGeo();
  assert.deepEqual(gpu.subarray(0,gpu.length/2),initial.subarray(0,gpu.length/2));
  if (!rig.wheel) {
    assert.ok(halfway.some((v,k)=>v!==initial[k]));
    assert.ok(halfway.some((v,k)=>v!==gpu[k]));
    if (!rig.lantern) assert.ok(renderer._pickGeo.pos.some((v,k)=>v!==pick[k]));
  }
  assert.ok(gpu.every(Number.isFinite));
  assert.equal(state.movingProp,false);
  const first = gpu.slice();
  renderer._modelsDirty = true;
  renderer._syncGeo();
  assert.deepEqual(gpu,first);
  assert.deepEqual(file.parts.map(p=>p.pos),original);
  state.restoreMotion();
  assert.equal(renderer._syncGeo,native);
  console.log(id+" 实例隔离、合批刷新、拾取与卸载通过");
}

// 用同一模型的两个实例验证烟囱口复用正确的合批区间，并跟随原生高度手柄与自由倾斜。
const bytes = await readFile(new URL("../../resource/presets/smithy.glb", import.meta.url));
const file = { ...parseGlb(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)), ready: true };
const src = "modules/" + MODULE_ID + "/resource/presets/smithy.glb";
const model = { id: "smithy", src, x: 6, z: 9, w: 4, h: 3, rot: 0, tall: 1.5 };
const renderer = Object.assign(Object.create(DioramaRenderer.prototype), {
  models: [{ ...model, id: "other", x: 2 }, model], stats: {}, opts: { heightStep: 0.5 },
  _modelFiles: new Map([[src, file]]), _uploadMesh() {}, cols: 20, rows: 20, topAt: () => 1
});
const tile = { id: model.id, x: 400, y: 750, width: 400, height: 300, flags: {
  [RUTZ_MODULE_ID]: { tileMode: "model", model: src, show: "3d" }, [MODULE_ID]: { fx: { kind: "smoke" } }
} };
Object.assign(canvas, { scene: { id: "forge", tiles: [tile] }, dimensions: { size: 100, sceneX: 0, sceneY: 0 }, grid: { isSquare: true } });
function smokeOrigin() {
  renderer._buildModels();
  const effects = [];
  collectPlacements(renderer, { _historyKey: "forge|" }, effects);
  return effects[0];
}
const upright = smokeOrigin();
assert.ok(Math.abs(upright.baseY - 5.204) < 1e-5);
assert.ok(Math.abs(upright.x - 5.108225) < 1e-5);
model.tilt = [30, 15];
const tilted = smokeOrigin();
assert.ok(Math.abs(tilted.z - upright.z) > 0.1);
const [bottom, top] = renderer.modelSpan(model.id);
assert.ok(tilted.baseY > bottom && tilted.baseY < top);
console.log("铁匠铺烟囱高度、自由倾斜和实例定位通过");
