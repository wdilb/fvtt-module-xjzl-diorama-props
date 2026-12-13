import { MODULE_ID, RUTZ_MODULE_ID } from "./props-data.mjs";

const root = "modules/" + MODULE_ID + "/resource/presets/";
/** 粒子类别、基础色及默认覆盖区域。 */
export const EFFECTS = Object.freeze({
  petals: { name:"樱花飘落", color:"#ffb6cf", count:22, height:2.3 },
  leaves: { name:"落叶纷飞", color:"#e6ac54", count:15, height:2.3 },
  butterflies: { name:"蝴蝶飞舞", color:"#67dfff", count:6, height:.95 },
  fireflies: { name:"萤火虫", color:"#daff76", count:17, height:1.2 },
  smoke: { name:"香炉青烟", color:"#dce4f0", count:25, height:1.5 },
  sparks: { name:"炉火飞星", color:"#ffac49", count:24, height:1.2 },
  mist: { name:"贴地薄雾", color:"#c6dde5", count:24, height:.35 }
});
const clamp = (n,min,max,fallback) => Number.isFinite(Number(n)) ? Math.max(min,Math.min(max,Number(n))) : fallback;
const kinds = Object.keys(EFFECTS);

/** 独立发射器使用专属标记图，旧场景的普通 Tile 不受影响。 */
export function emitterKind(tile) {
  const path = tile?.texture?.src;
  if (!path?.startsWith(root+"fx-")) return null;
  return kinds.find(k => path === root+"fx-"+k+".png") ?? null;
}

/** 铁匠铺的烟囱属于原生 GLB，独立地面发射器不吸附到附近的建筑。 */
export function hasChimney(tile) {
  const native = tile?.flags?.[RUTZ_MODULE_ID];
  return native?.tileMode === "model" && native.model === root+"smithy.glb";
}

/** 烟囱口顶面中心来自 smithy.glb 木构顶面的包围盒。按 Rutz 的宽深比和几何平均高度变换。 */
export function chimneyAnchor(anchor) {
  const { width, depth, rotation } = anchor;
  const dx = -.891775 * width / 4, dz = .153515 * depth / 3;
  const angle = rotation * Math.PI / 180;
  const c = Math.cos(angle), s = Math.sin(angle);
  return {
    ...anchor,
    x: anchor.x + dx*c - dz*s,
    z: anchor.z + dx*s + dz*c,
    baseY: anchor.baseY + .004 + 2.8*Math.sqrt(width*depth/12),
    width: width*.13, depth: depth*.187
  };
}

/** 两款樱花树默认落瓣，显式关闭优先。高度为零表示跟随树高或类别默认值。 */
export function effectOptions(tile, shape) {
  const fx = tile.flags?.[MODULE_ID]?.fx;
  const native = tile.flags?.[RUTZ_MODULE_ID];
  const cherry = shape === "cherry-blossom-tree" || (native?.tileMode === "model" && native.model === root+"sakura.glb");
  const kind = fx?.kind ?? emitterKind(tile) ?? (cherry ? "petals" : "off");
  if (!kinds.includes(kind)) return null;
  const spec = EFFECTS[kind];
  const color = /^#[0-9a-f]{6}$/i.test(fx?.color) ? fx.color : spec.color;
  return { kind, color, chimney: kind === "smoke" && hasChimney(tile) && fx?.origin !== "base",
    density:clamp(fx?.density,10,250,100), speed:clamp(fx?.speed,.1,4,1),
    wind:clamp(fx?.wind,-3,3,1), height:clamp(fx?.height,0,20,0), offset:clamp(fx?.offset,0,20,0), cherry };
}

/** 在图块局部椭圆内采样，时间由客户端提供，同一图块改变密度时保留已有粒子的轨迹。 */
export function sampleParticles(source, seconds, quality, emit) {
  const { x,z,width,depth,baseY,rotation,alpha,fx } = source;
  const { kind, density, speed, wind, offset } = fx;
  const burst = kind === "burst";
  const spec = burst ? EFFECTS.sparks : EFFECTS[kind];
  const height = fx.height || (fx.cherry ? source.height*.84 : spec.height);
  const count = Math.ceil(spec.count*density*.01*quality);
  const a = rotation*Math.PI/180, ca = Math.cos(a), sa = Math.sin(a);
  const color = parseInt(fx.color.slice(1),16);
  const rgb = [color>>16,(color>>8)&255,color&255].map(v=>v/255);
  let seed = 1;
  for (const c of source.id) seed = (seed*31+c.charCodeAt(0))%2147483647;
  const random = () => (seed=seed*16807%2147483647)/2147483647;
  for(let i=0; i<count; i++) {
    const phase = random(), angle = random()*Math.PI*2, r = Math.sqrt(random());
    const time = seconds*speed*(.8+random()*.4);
    const t = burst ? Math.min(1,seconds) : (phase+time*(kind === "sparks" ? .65 : .21))%1;
    const sway = Math.sin(phase*31+t*7);
    let dx = Math.cos(angle)*r*width*.48, dz = Math.sin(angle)*r*depth*.48;
    let y = t*height, size = .08, turn = 0, aspect = 1, surface = 11;
    let opacity = alpha * Math.min(1,t*7,(1-t)*5);
    if (kind==="petals" || kind==="leaves") {
      surface = kind==="petals" ? 9 : 10;
      y = (1-t)*height*(.74+.26*random());
      turn = phase*31+t*10;
      aspect = .27+.68*Math.abs(Math.cos(turn));
      dx += wind*(t*.37+sway*.13);
      dz += Math.cos(turn)*.07;
      size = (.066+.045*random())*(surface===10 ? 1.5 : 1);
    } else if (kind==="butterflies") {
      // 连续绕飞并在花间上下起伏。振翅独立计时，避免高速移动时翅膀闪烁。
      surface = 13;
      const path = angle+time*1.27+.52*Math.sin(time*1.9+phase*19);
      const drift = .085*wind*Math.sin(time*.81+angle);
      dx = width*((.13+.24*r)*Math.cos(path)+drift*.46);
      dz = depth*((.15+.22*r)*Math.sin(path)+.08*Math.sin(path*2+angle));
      const rise = .5+.5*Math.sin(time*1.43+phase*28);
      y = height*(.32+.54*rise+.06*Math.sin(time*5.1+angle));
      size = .17+.055*random();
      turn = .68*Math.sin(path)+.19*Math.sin(time*4+angle);
      aspect = 1.24;
      opacity = alpha;
      const spread = .28+.72*(.5+.5*Math.sin(seconds*(24+random()*9)+phase*41+rise*2));
      emit(x+dx*ca-dz*sa,baseY+offset+y,z+dx*sa+dz*ca,rgb,opacity,size,aspect,turn,surface,spread);
      continue;
    } else if (kind==="fireflies") {
      y = (.15+.68*random()+sway*.13)*height;
      dx += .14*sway*wind;
      dz += .13*Math.cos(time+phase*13);
      size = .16+.08*Math.sin(time*3+angle);
      opacity *= .7+.3*Math.sin(time*4+angle);
    } else if (kind==="smoke" || kind==="mist") {
      const mist = kind==="mist";
      surface = 12;
      dx = dx*(mist?1:.09)+wind*(t*.21+sway*.067);
      dz *= mist ? 1 : .09;
      size = mist ? Math.max(.7,depth*.65) : .13+t*.58;
      aspect = mist ? 2.1 : .81;
      opacity *= mist ? .16 : .32*(1-t);
    } else if (burst) {
      dx *= t*1.8;
      dz *= t*1.8;
      y = height*t*(1.8+random()-1.75*t);
      size = .2*(1-.65*t);
    } else {
      dx = dx*.55+wind*(t*.21+sway*.06);
      dz *= .55;
      size = .11*(1-.67*t);
      aspect = .57;
    }
    emit(x+dx*ca-dz*sa,baseY+offset+y,z+dx*sa+dz*ca,rgb,opacity,size,aspect,turn,surface);
  }
}

/** 用包围球保守裁剪离屏特效与循环部件，近裁面相交时继续绘制。 */
export function inView(vp,x,y,z,radius) {
  if (!vp) return true;
  const w = x*vp[3]+y*vp[7]+z*vp[11]+vp[15];
  const margin = Math.hypot(vp[3],vp[7],vp[11]);
  for (let i=0; i<3; i++) {
    const distance = Math.abs(x*vp[i]+y*vp[i+4]+z*vp[i+8]+vp[i+12]);
    if (distance > w+radius*(Math.hypot(vp[i],vp[i+4],vp[i+8])+margin)) return false;
  }
  return true;
}

const corners = [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]];
/** 所有发射器共用限额缓冲区；可选的帧状态记录视野内仍需动画的发射器。 */
export function particleVertices(sources, cam, seconds, quality, buffer, frame = null) {
  if (frame) frame.activeEmitter = false;
  const { right, up, vp } = cam;
  let at = 0;
  function emit(x,y,z,rgb,alpha,size,aspect,angle,surface,spread=1) {
    if (at+66>buffer.length || alpha<.02) return;
    const c = Math.cos(angle), s = Math.sin(angle);
    for(const [u,v] of corners) {
      const dx = (u-.5)*size*aspect, dy = (v-.5)*size;
      const h = dx*c-dy*s, k = dx*s+dy*c;
      buffer[at++] = x+h*right[0]+k*up[0];
      buffer[at++] = y+h*right[1]+k*up[1];
      buffer[at++] = z+h*right[2]+k*up[2];
      buffer[at++] = rgb[0]; buffer[at++] = rgb[1]; buffer[at++] = rgb[2];
      buffer[at++] = alpha; buffer[at++] = u; buffer[at++] = v;
      buffer[at++] = surface; buffer[at++] = spread;
    }
  }
  if (!(quality > 0)) return buffer.subarray(0,0);
  for(const source of sources) {
    if (at>=buffer.length) break;
    const { x,z,baseY:y } = source;
    const radius = source.width+source.depth+source.fx.offset+(source.fx.height || source.height || 3)+2;
    if (!inView(vp,x,y,z,radius)) continue;
    // 低密度时可能整帧都在淡入淡出，不能用本帧顶点数决定是否继续刷新。
    if (frame) frame.activeEmitter = true;
    sampleParticles(source,source.age ?? seconds,quality,emit);
  }
  return buffer.subarray(0,at);
}
