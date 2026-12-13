import { interactionAt, installPropInteraction, syncEmitterMarkers } from "../scripts/props/prop-interaction.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { MODULE_ID, RUTZ_MODULE_ID, disableTile } from "../scripts/props/props-data.mjs";
import { attachChimneySmoke, BUILTIN_PRESETS, buildPresetTileCreateData } from "../scripts/props/prop-browser.mjs";
import { chimneyAnchor, EFFECTS, effectOptions, particleVertices } from "../scripts/props/prop-particles.mjs";
import { propActions, propState, setPropState, poseModel } from "../scripts/props/prop-motion.mjs";
import { PROP_RIGS } from "../scripts/props/prop-rigs.mjs";
import { collectPlacements, filterManagedPropStandees } from "../scripts/props/diorama-adapter.mjs";

function tile(id) {
  if (id === "cherry-blossom-tree") return {
    id, documentName:"Tile", flags:{[MODULE_ID]:{version:1, enabled:true, shape:id}}
  };
  const preset = BUILTIN_PRESETS.find(p => p.id === id);
  return { id, documentName:"Tile", ...buildPresetTileCreateData({
    preset, appearance:preset.appearance, center:{x:200,y:200}, gridSize:100, bounds:{width:3,height:2}
  }) };
}

test("旧程序化樱花和新 GLB 樱花各自默认落瓣，关闭可覆盖默认效果",()=>{
  for (const id of ["cherry-blossom-tree","sakura"]) {
    const t = tile(id);
    const shape = t.flags[MODULE_ID]?.shape;
    assert.equal(effectOptions(t,shape).kind,"petals");
    (t.flags[MODULE_ID] ??= {}).fx = {kind:"off"};
    assert.equal(effectOptions(t,shape),null);
  }
});

test("各类粒子按固定种子重放，密度可减半，远处裁剪且不超出缓冲区",()=>{
  const camera = {right:[1,0,0],up:[0,1,0],vp:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]};
  for (const kind of Object.keys(EFFECTS)) {
    const doc = tile("fx-"+kind);
    assert.equal(doc.width,300);
    assert.equal(doc.height,200);
    const fx = effectOptions(doc);
    assert.equal(fx.kind,kind);
    const source = {id:doc.id,x:0,z:0,width:3,depth:2,baseY:1,rotation:30,alpha:1,fx};
    const sample = (seconds,quality=1,size=66*100)=>particleVertices([source],camera,seconds,quality,new Float32Array(size));
    const full = sample(1);
    assert.ok(full.length>0 && full.every(Number.isFinite));
    assert.deepEqual(full,sample(1));
    assert.notDeepEqual(full,sample(2));
    assert.ok(sample(1,.5).length<full.length);
    assert.equal(sample(1,1,66).length,66);
    assert.equal(sample(1,0).length,0);
    source.x = 200;
    assert.equal(sample(1).length,0);
  }
});

test("发射器只在编辑时显示标记，尊重玩家视野、隐藏、楼层与仅 3D 显示",()=>{
  const doc = tile("fx-mist");
  const scene = {id:"scene",tiles:new Map([[doc.id,doc]]),levels:[{id:"a"},{id:"b"}]};
  const layout = [{t:{id:"tile:"+doc.id}}];
  assert.deepEqual(filterManagedPropStandees(layout,scene),[]);
  assert.deepEqual(filterManagedPropStandees(layout,scene,false),layout);
  globalThis.game = { user:{isGM:false} };
  globalThis.canvas = {scene,grid:{isSquare:true},level:{id:"a"},dimensions:{size:100,sceneX:0,sceneY:0},
    tiles:{get:()=>({visible:false})}};
  const renderer = {cols:10,rows:10,topAt:()=>0,opts:{heightStep:1},visOn:true,visAt:()=>1};
  function count() {
    const sources = [];
    assert.deepEqual(collectPlacements(renderer,{_historyKey:"scene|a"},sources),[]);
    return sources.length;
  }
  try {
    assert.equal(count(),1);
    doc.flags[MODULE_ID] = {fx:{kind:"off"}};
    const markers = [];
    collectPlacements(renderer,{_historyKey:"scene|a"},null,null,markers);
    assert.deepEqual(markers.map(m=>[m.id,m.x,m.z]),[[doc.id,2,2]]);
    assert.equal(count(),0);
    delete doc.flags[MODULE_ID];
    renderer.visAt = ()=>0;
    assert.equal(count(),0);
    renderer.visAt = ()=>1;
    doc.hidden = true;
    assert.equal(count(),0);
    doc.hidden = false;
    doc.levels = ["b"];
    assert.equal(count(),0);
    doc.levels = ["a"];
    doc.flags[RUTZ_MODULE_ID].show = "2d";
    assert.equal(count(),0);
  } finally {
    delete globalThis.game;
    delete globalThis.canvas;
  }
});

test("状态宏只允许 GM 写入有效终态，不切换 GLB 或修改场景规则",async()=>{
  globalThis.game = {user:{isGM:false}};
  try {
    for (const [id,initial,next] of [
      ["lacquer-chest","closed","open"], ["treasure-hoard","open","closed"],
      ["courtyard-gate","closed","open"], ["stone-lantern","off","lit"], ["waterwheel","running","stopped"]
    ]) {
      const doc = tile(id);
      const updates = [];
      doc.update = async data=>updates.push(data);
      assert.equal(propState(doc),initial);
      assert.equal(propActions(doc).find(a=>a.current).id,initial);
      game.user.isGM = false;
      await assert.rejects(setPropState(doc),/GM/);
      game.user.isGM = true;
      await assert.rejects(setPropState(doc,"bad"),/不支持/);
      await setPropState(doc);
      assert.deepEqual(updates,[{["flags."+MODULE_ID+".motion"]:next}]);
      if (id==="treasure-hoard") assert.equal(await setPropState(doc,"empty"),"empty");
      else await assert.rejects(setPropState(doc,"empty"));
    }
  } finally { delete globalThis.game; }
});

test("箱盖绕固定转轴抬起，共享顶点与非活动部件保持原样",()=>{
  const rig = PROP_RIGS["lacquer-chest"];
  const part = {name:"朱漆",pos:new Float32Array(72),nrm:new Float32Array(72)};
  part.pos.set([0,rig.y,rig.z,0,rig.y,rig.z-.5]);
  const body = {name:"玄铁"};
  const file = {parts:[part,body]};
  const posed = poseModel(file,rig,1);
  assert.ok(posed.parts[0].pos.slice(0,3).every((v,i)=>Math.abs(v-part.pos[i])<1e-7));
  assert.ok(posed.parts[0].pos[4] > rig.y+.45);
  assert.equal(posed.parts[1],body);
  assert.ok(part.pos[4]<rig.y+.01);
});

test("停用程序化外观保留独立粒子设置",async()=>{
  const doc = tile("cherry-blossom-tree");
  doc.flags[MODULE_ID].fx = {kind:"smoke"};
  doc.update = async changes=>changes;
  const changes = await disableTile(doc);
  assert.equal(changes["flags."+MODULE_ID+".-=enabled"],null);
  assert.ok(!Object.keys(changes).some(k=>k.endsWith("fx") || k==="flags.-="+MODULE_ID));
});

test("普通模式直接指向模型，优先保留角色、门、测距与拖动操作",()=>{
  const doc = tile("lacquer-chest");
  globalThis.game = { user:{isGM:true} };
  globalThis.canvas = { scene:{tiles:new Map([[doc.id,doc]])}, visibility:{tokenVision:false} };
  const view = { renderer:{pickModel:()=>({id:doc.id}),pick:()=>({type:"cell"})} };
  try {
    assert.equal(interactionAt(view,0,0).action.id,"open");
    Object.assign(canvas.scene,{id:"scene",levels:[{id:"lower"},{id:"upper"}]});
    canvas.level={id:"upper"};
    view._historyKey="scene|lower";
    assert.equal(interactionAt(view,0,0),null);
    view._historyKey="scene|upper";
    assert.equal(interactionAt(view,0,0).action.id,"open");
    for (const mode of ["_tokDrag","_tileOn","_ruler","editing","_pickOn","_lightOn","_tplOn","_inkOn","paused"]) {
      assert.equal(interactionAt({...view,[mode]:true},0,0),null);
    }
    for (const type of ["door","wall","token"]) {
      view.renderer.pick = ()=>({type});
      assert.equal(interactionAt(view,0,0),null);
    }
    const wall={id:"w",ax:0,az:5,ux:1,uz:0,len:4,y1:5};
    Object.assign(view.renderer,{
      _wallBoxes:[wall], _ray:()=>({o:[2,4,0],d:[0,-.6,.8]}),
      pick:()=>({type:"wall",id:wall.id}),
      pickModel:()=>({id:doc.id,x:2,y:1,z:4})
    });
    assert.equal(interactionAt(view,0,0).action.id,"open","后方墙不挡宝箱");
    wall.az=2;
    assert.equal(interactionAt(view,0,0),null,"前方墙阻止穿墙交互");
    view.renderer.pick = ()=>null;
    doc.hidden = true;
    assert.equal(interactionAt(view,0,0),null);
    doc.hidden = false;
    game.user.isGM = false;
    assert.equal(interactionAt(view,0,0),null);
  } finally {
    delete globalThis.game;
    delete globalThis.canvas;
  }
});

test("F 只切换指针下的模型，卸载后释放键盘监听和星标",async()=>{
  const doc = tile("stone-lantern");
  const writes = [];
  doc.update = async changes=>writes.push(changes);
  const screen = new EventTarget();
  const nodes = new Set();
  globalThis.window = new EventTarget();
  globalThis.document = {
    elementFromPoint:()=>screen,
    createElement:()=>({style:{},remove(){nodes.delete(this);}})
  };
  globalThis.game = {user:{isGM:true}};
  globalThis.canvas = { scene:{tiles:new Map([[doc.id,doc]])}, visibility:{tokenVision:false} };
  screen.getBoundingClientRect = ()=>({left:5,top:10,width:800});
  const view = {
    canvas:screen,root:{isConnected:true,append:n=>nodes.add(n)},
    renderer:{pickModel:(x,y)=>x===55 && y===90 ? {id:doc.id} : null, pick:()=>null,project:()=>({x:3,y:4})}
  };
  const state = {view,renderer:view.renderer};
  let claim;
  game.modules = new Map([[RUTZ_MODULE_ID,{api:{claimKeys(fn) {
    claim = fn;
    return ()=>{ claim = null; };
  }}}]]);
  // 原生捕获阶段只接受同步 true，未接管时会由翻转朝向等默认动作消费。
  window.addEventListener("keydown",event=>{
    if (claim?.(event) === true) event.preventDefault();
    event.stopImmediatePropagation();
  },true);
  const stop = installPropInteraction(view);
  const point = ()=>screen.dispatchEvent(Object.assign(new Event("pointermove"),{clientX:60,clientY:100}));
  const press = ()=>window.dispatchEvent(Object.assign(new Event("keydown",{cancelable:true}),{code:"KeyF"}));
  try {
    point();
    assert.equal(claim({type:"keydown",code:"KeyF",shiftKey:true}),false);
    assert.equal(press(),false);
    screen.dispatchEvent(new Event("pointerleave"));
    assert.equal(claim({type:"keydown",code:"KeyF",repeat:true}),true);
    assert.equal(claim({type:"keyup",code:"KeyF"}),true);
    assert.equal(claim({type:"keydown",code:"KeyF",repeat:true}),false);
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(writes,[{["flags."+MODULE_ID+".motion"]:"lit"}]);
    syncEmitterMarkers(state,[{id:"pin",baseY:0,x:1,z:2}]);
    assert.equal(nodes.size,2);
    syncEmitterMarkers(state,[]);
    stop();
    assert.equal(nodes.size,0);
    assert.equal(claim,null);
    point();
    assert.equal(press(),true);
    assert.equal(writes.length,1);
  } finally {
    stop();
    delete globalThis.game;
    delete globalThis.canvas;
    delete globalThis.document;
    delete globalThis.window;
  }
});

test("铁匠铺烟囱口跟随转向和缩放，保留其他类型的特效",async()=>{
  globalThis.game = {user:{isGM:true}};
  try {
    const doc = tile("smithy");
    const updates = [];
    doc.update = async changes=>updates.push(changes);
    assert.equal(await attachChimneySmoke(doc),true);
    assert.equal(updates[0]["flags."+MODULE_ID+".fx.origin"],"chimney");
    doc.flags[MODULE_ID] = {fx:{kind:"smoke"}};
    assert.ok(effectOptions(doc).chimney);
    const anchor = {x:6,z:9,baseY:1,width:4,depth:3,rotation:0};
    const p = chimneyAnchor(anchor);
    assert.ok(Math.abs(p.x-5.108225)<1e-6 && Math.abs(p.z-9.153515)<1e-6);
    assert.ok(Math.abs(p.baseY-3.804)<1e-6);
    const turned = chimneyAnchor({...anchor,width:8,depth:6,rotation:90});
    assert.ok(Math.abs(turned.x-5.69297)<1e-6 && Math.abs(turned.z-7.21645)<1e-6);
    assert.ok(Math.abs(turned.baseY-6.604)<1e-6);
    doc.flags[MODULE_ID].fx.origin = "base";
    assert.equal(effectOptions(doc).chimney,false);
    doc.flags[MODULE_ID].fx.kind = "sparks";
    assert.equal(await attachChimneySmoke(doc),false);
    assert.equal(updates.length,1);
  } finally { delete globalThis.game; }
});

test("表面独立发射器采用场景像素和当前楼层以上的相对标高",()=>{
  const data = buildPresetTileCreateData({
    preset:BUILTIN_PRESETS.find(p=>p.id==="fx-smoke"),center:{x:100,y:100},gridSize:100,
    level:{id:"upper",elevation:{bottom:15}},scene:{levels:[{},{}]},bounds:{width:2,height:2},
    surface:{x:186.1,y:263.8,liftFt:4.25}
  });
  assert.deepEqual([data.x,data.y,data.elevation],[186,264,19.25]);
  assert.equal(effectOptions(data).chimney,false);
});

test("蝴蝶连续绕飞并独立振翅，粒子减半保留相同个体的轨迹", () => {
  const fx=effectOptions(tile("fx-butterflies"));
  const source={id:"garden",x:1,z:2,width:2,depth:2,baseY:3,rotation:0,alpha:.8,fx};
  const camera={right:[1,0,0],up:[0,1,0]};
  const sample=(t,q=1)=>particleVertices([source],camera,t,q,new Float32Array(66*12));
  const first=sample(0);
  assert.equal(first.length,6*66);
  assert.deepEqual(sample(0,.5),first.slice(0,3*66));
  const spread=[];
  for(let i=0;i<120;i++) {
    const frame=sample(i/30);
    assert.equal(frame.length,first.length);
    for(let at=0;at<frame.length;at+=66) {
      const y=(frame[at+1]+frame[at+23])/2;
      assert.ok(y>3 && y<3+EFFECTS.butterflies.height);
      assert.equal(frame[at+9],13);
      assert.equal(frame[at+10],frame[at+65]);
    }
    spread.push(frame[10]);
  }
  assert.ok(Math.min(...spread)<.32 && Math.max(...spread)>.95);
  fx.offset=2;
  assert.ok(Math.abs(sample(0)[1]-first[1]-2)<1e-5);
});

test("低密度粒子淡出空帧仍续播，离屏或关闭质量后停止",()=>{
  const camera={right:[1,0,0],up:[0,1,0],vp:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]};
  const fx={...effectOptions(tile("fx-leaves")),density:10};
  const source={id:"a",x:0,z:0,width:1,depth:1,baseY:0,rotation:0,alpha:1,fx};
  const frame={}, buffer=new Float32Array(66);
  const sample=(t,q=.5)=>particleVertices([source],camera,t,q,buffer,frame);
  assert.equal(sample(0).length,0);
  assert.equal(frame.activeEmitter,true);
  assert.equal(sample(1).length,66);
  source.x=200;
  assert.equal(sample(2).length,0);
  assert.equal(frame.activeEmitter,false);
  source.x=0;
  sample(3,0);
  assert.equal(frame.activeEmitter,false);
});
