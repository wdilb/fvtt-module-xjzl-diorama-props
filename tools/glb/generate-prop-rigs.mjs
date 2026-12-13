import { readFile, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { createAtlasMesh, CHINESE_GATE_ASSETS, buildChineseGate } from "./generate-chinese-gate-glbs.mjs";
import { chest, interiors } from "./interior-meshes.mjs";
import { parseWithRutzGlb } from "./rutz-glb-validation.mjs";

// 生成时核对实际 GLB 的顶点顺序，运行时无需再下载一份模型。
const rigs = {};
for (const id of ["lacquer-chest","treasure-hoard"]) {
  const { names } = interiors.find(spec => spec.id === id);
  const mesh = createAtlasMesh();
  const open = id === "treasure-hoard";
  const { parts, box } = await parseWithRutzGlb(await readFile(new URL("../../resource/presets/"+id+".glb",import.meta.url)));
  const rig = { open, lid:{}, loot:{}, counts:{} };
  chest(mesh, open, (group,m,start,end) => {
    if (start === end) return;
    const spans = rig[group][names[m]] ??= [];
    if (spans.at(-1) === start) spans[spans.length-1] = end;
    else spans.push(start,end);
  });
  const bounds = [0,1,2].map(axis=>{
    const values = mesh.parts.flatMap(p=>p.positions.filter((_,i)=>i%3===axis));
    const min = Math.min(...values), max = Math.max(...values);
    return {min,scale:(box.max[axis]-box.min[axis])/(max-min)};
  });
  const fit = (v,i) => (v-bounds[i].min)*bounds[i].scale+box.min[i];
  for(const p of parts) {
    const raw = mesh.parts[names.indexOf(p.name)].positions;
    assert.equal(raw.length,p.pos.length);
    assert.ok(raw.every((v,i)=> Math.abs(fit(v,i%3)-p.pos[i])<1e-5));
    rig.counts[p.name]=raw.length/3;
  }
  rigs[id] = {...rig, y:fit(.498,1), z:fit(.328,2), ratio:bounds[1].scale/bounds[2].scale};
}
const gate = CHINESE_GATE_ASSETS.find(s => s.id === "courtyard-gate");
const gateRig = { gate:true, left:{}, right:{}, counts:{} };
const raw = createAtlasMesh();
gate.build(raw,(side,name,start,end)=>{
  if (end > start) ((side < 0 ? gateRig.left : gateRig.right)[name] ??= []).push(start,end);
});
const fitted = buildChineseGate(gate);
const {parts} = await parseWithRutzGlb(await readFile(new URL("../../resource/presets/courtyard-gate.glb",import.meta.url)));
for (const [i,part] of parts.entries()) {
  assert.equal(part.pos.length, fitted[i].positions.length);
  assert.ok(fitted[i].positions.every((v,k)=>Math.abs(part.pos[k]-v)<1e-5));
  gateRig.counts[part.name] = part.pos.length/3;
}
const scale = axis => fitted[0].positions[axis]/raw.parts[0].positions[axis];
gateRig.x = scale(0)*.96;
gateRig.ratio = scale(0)/scale(2);
assert.ok(Number.isFinite(gateRig.ratio));
rigs[gate.id] = gateRig;
for (const id of ["waterwheel","stone-lantern"]) {
  const {parts} = await parseWithRutzGlb(await readFile(new URL("../../resource/presets/"+id+".glb",import.meta.url)));
  const counts = Object.fromEntries(parts.map(p=>[p.name,p.pos.length/3]));
  const axle = parts.find(p=>p.name==="轮轴");
  if (axle) {
    const ys = axle.pos.filter((_,i)=>i%3===1);
    rigs[id] = { wheel:true, counts, y:(Math.min(...ys)+Math.max(...ys))/2 };
  } else rigs[id] = { lantern:true, counts };
}
await writeFile(new URL("../../scripts/props/prop-rigs.mjs",import.meta.url),
  "/** 由 tools/glb/generate-prop-rigs.mjs 从现有模型生成的转轴与顶点区间。 */\nexport const PROP_RIGS = "+JSON.stringify(rigs,null,2).replace(/\[[\d,\s]+\]/g, values => JSON.stringify(JSON.parse(values)))+";\n");
