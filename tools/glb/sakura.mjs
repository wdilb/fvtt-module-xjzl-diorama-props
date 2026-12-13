const { cos, sin, PI } = Math;
const tau = 2 * PI;
function randomStream(seed) {
  return () => (seed = seed * 16807 % 2147483647) / 2147483647;
}

/** 将细枝、叶片或五瓣花绘入透明图集。贴片左缘是枝条的生长起点。 */
function atlas(green = false) {
  const size = 384, width = size*4, height = size*2;
  const pixels = new Uint8Array(width*height*4);
  const random = randomStream(791);
  for (let y=0; y<size; y++) for (let x=0; x<size; x++) {
    const k = .81+random()*.18+.13*sin(x*.4+sin(y*.043))+.08*sin(x*.13);
    pixels.set([95*k,63*k,57*k,255],(y*width+x)*4);
  }
  for (let m=1; m<=3; m++) {
    function dab(x,y,a,b,angle,color) {
      const c = cos(angle), s = sin(angle), r = Math.max(a,b);
      for (let j=Math.max(5,Math.floor(y-r)); j<Math.min(size-5,y+r); j++) {
        for (let i=Math.max(5,Math.floor(x-r)); i<Math.min(size-5,x+r); i++) {
          const u = ((i-x)*c+(j-y)*s)/a, v = ((j-y)*c-(i-x)*s)/b;
          if (u*u+v*v <= 1) pixels.set(color,(j*width+m*size+i)*4);
        }
      }
    }
    const buds = [];
    for (let i=0; i<14; i++) {
      const t=i/14, x=13+287*t, y=192+14*sin(t*5+m);
      const dx=85+random()*47-t*72, dy=(i%2?1:-1)*(48+random()*92)*(1-t*.28);
      dab(x+13,y,18,2.7-t*1.8,.23*cos(t*5+m),[88,56,49,255]);
      dab(x+dx/2,y+dy/2,Math.hypot(dx,dy)*.51,1.7,Math.atan2(dy,dx),[116,71,64,255]);
      for (let j=0; j<12; j++) {
        const h=random();
        const px=x+dx*h+random()*44-22, py=y+dy*h+random()*43-22;
        if (j<3) dab(px,py,15,4,random()*PI,[132,112,71,255]);
        buds.push([px,py,9+random()*13,random()]);
      }
    }
    for (const [x,y,r,v] of buds.sort((a,b)=>a[3]-b[3])) {
      if (green) {
        const light = (m-2)*12+v*66;
        const angle = (y>192 ? 1 : -1)*(.25+random()*1.2);
        const leaf = [38+light*1.29,99+light,65+light*.22,255];
        dab(x,y,r*1.5,r*.64,angle,leaf);
        dab(x-2,y-3,r*1.28,r*.36,angle,[leaf[0]+18,leaf[1]+13,leaf[2],255]);
        dab(x,y,r*1.48,1,angle,[leaf[0]+37,leaf[1]+24,leaf[2]+11,255]);
        continue;
      }
      const hue=(m-2)*12+v*45;
      for (let j=0; j<5; j++) {
        const a=j*tau/5+v*7, light=hue+cos(a)*9;
        dab(x+cos(a)*r*.53,y+sin(a)*r*.53,r*.58,r*.43,a,
          [Math.min(255,215+light),129+light*1.72,155+light*1.4,255]);
      }
      dab(x,y,r*.26,r*.26,0,[190,74,101,255]);
      dab(x-1,y-1,r*.12,r*.12,0,[255,217,153,255]);
    }
  }
  return {width,height,pixels};
}

/** 主干与侧枝用渐细的不规则截面连续放样，粗枝之间留出透光的空隙。 */
function build(b, green = false) {
  const random = randomStream(251);
  const polar = ([x,y,z],a,r,h)=>[x+cos(a)*r,y+h,z+sin(a)*r];
  function limb(points, radii, sides=7) {
    // 圆滑主干转折，逐级收细，末端保留自然分叉。
    if (sides >= 7 && points.length >= 4) {
      const smooth = values => values.flatMap((v,i) => {
        if (!i || i === values.length-1) return [v];
        return [i-1,i+1].map(j => v.map((x,k) => .76*x+.24*values[j][k]));
      });
      points = smooth(points);
      radii = smooth(radii.map(r=>[r])).flat();
    }
    const rings = points.map((p,i)=>{
      const prev=points[Math.max(0,i-1)], next=points[Math.min(points.length-1,i+1)];
      const axis=next.map((v,k)=>v-prev[k]);
      const [x,y,z]=axis.map(v=>v/Math.hypot(...axis));
      const l=Math.hypot(x,y) || 1;
      return Array.from({length:sides},(_,j)=>{
        const a=tau*j/sides, r=radii[i]*(1+.11*sin(a*3+i*.54));
        return [p[0]+r*(cos(a)*y-sin(a)*x*z)/l,p[1]-r*(cos(a)*x+sin(a)*y*z)/l,p[2]+r*sin(a)*l];
      });
    });
    for(let i=1;i<rings.length;i++) for(let j=0;j<sides;j++){
      const k=(j+1)%sides, a=rings[i-1], c=rings[i];
      const n=a[j].map((v,d)=>v+a[k][d]-2*points[i-1][d]);
      b.quad(0,a[j],a[k],c[k],c[j],n);
    }
  }
  function spray(start,a,len,slope,roll,material) {
    const tip=polar(start,a,len,slope);
    const edge=(p,s)=>polar(p,a+PI/2,cos(roll)*len*.4*s,sin(roll)*len*.4*s);
    const points=[edge(start,-1),edge(tip,-1),edge(tip,1),edge(start,1)];
    for (const sign of [-1,1]) b.quad(material,...points,[0,sign,0]);
  }
  const trunk=green ? [[0,.008,0],[.01,.17,-.02],[.06,.65,-.06],[.04,1.01,-.03],
    [-.08,1.33,.02],[-.04,1.68,.08],[.07,2.04,.02],[.03,2.37,-.06]] : [[0,.008,0],[-.055,.17,.035],[-.19,.52,.06],[-.165,.79,.02],
    [.08,1.13,-.05],[.18,1.45,-.12],[.09,1.81,-.11],[-.09,2.18,-.05]];
  limb(trunk,[.21,.153,.119,.114,.087,.067,.044,.012],12);
  for(let i=0;i<8;i++) {
    const a=i*2.4;
    limb([trunk[1],polar(trunk[0],a,.18,.062),polar(trunk[0],a,.29+random()*.22,0)],[.094,.056,.004]);
  }
  // 低枝横展，顶枝较短；同一枝梢上的花序以不同倾角展开。
  const forks = green ? [[3,.18,.82,1.04],[3,3.5,.8,.84],[4,1.9,.84,.84],[4,5.24,.94,.75],
    [5,2.8,.75,.74],[5,1,.69,.7],[6,4.25,.55,.58],[6,.07,.57,.43],[7,2,.26,.3]] : [[3,3.32,1.04,.62],[3,.24,1.06,.48],[4,4.82,.85,.57],
    [4,1.63,.76,.53],[4,2.51,.86,.76],[5,5.65,.78,.48],[5,.85,.69,.61],
    [6,3.9,.62,.46],[6,2.68,.52,.4],[6,.01,.57,.54],[7,1.4,.23,.17]];
  for(const [fork,a,r,h] of forks) {
    const p=trunk[fork], elbow=polar(p,a+.22,r*.37,h*.63);
    const mid=polar(p,a-.08,r*.75,h*.78), tip=polar(p,a,r,h);
    limb([p,elbow,mid,tip],[.068-fork*.004,.036,.021,.008]);
    for(let i=0;i<6;i++){
      const origin=[elbow,mid,tip][i>>1], dir=a+(i%2?1:-1)*(.4+random()*1.06);
      const end=polar(origin,dir,.16+random()*.21,.07+random()*.21);
      const twig=polar(origin,dir+.21,.11,.08);
      limb([origin,twig,end],[.018,.011,.003],5);
      if (!green && i >= 4 && fork < 6) {
        const bow = polar(end,dir,.19,-.07);
        const droop = polar(bow,dir,.08,-.18);
        limb([end,bow,droop],[.009,.006,.002],5);
        spray(bow,dir,.28,-.32,.7,2);
        spray(droop,dir+.5,.23,-.30,-.6,3);
      }
      for(let j=0;j<6;j++){
        const angle=dir+(j-2.5)*.6;
        spray(j<2?twig:end,angle,(green ? .46 : .32)+random()*.34,random()*.31-(green ? .14 : .16),
          (random()-.5)*2.25,1+Math.floor(random()*3));
      }
    }
  }
  // 树冠下部偏暗，花梢留亮；透明片不参与实体网格的离线遮蔽计算。
  for (const part of b.parts) {
    part.colors = part.positions.map((_,i)=>{
      const y = part.positions[i-i%3+1];
      const brightness = green && part.material ? .65+.35*Math.min(1,Math.max(0,(y-1.45)/1.4)) : part.material === 0 ? .86+.14*Math.min(1,y) : .72+.28*Math.min(1,Math.max(0,y-1.35));
      return brightness**2.2;
    });
  }
}

/** 花枝使用透明裁切，分区只按木质与花色划分。 */
export const sakura = {
  id:"sakura", build, atlas, names:["古木","樱花","樱花","樱花"],
  mask:"樱花", eyeDirection:[.28,.38,-1]
};

/** 香樟共用渐细树枝与透空叶片的绘制方式，采用直立主干、上扬侧枝。 */
export const camphor = {
  id:"camphor", build:b=>build(b,true), atlas:()=>atlas(true), names:["古木","青叶","青叶","青叶"],
  mask:"青叶", eyeDirection:[.38,.38,-1]
};
