const palette = [[80,48,38],[159,95,54],[187,130,74],[65,69,68],[132,128,115]];
/** 水车以轮轴为原点沿 Z 转动，支架和石基使用独立材质，保留固定的拾取基准。 */
function build(b) {
  const point = (i,r,z) => [r*Math.cos(i*Math.PI/12),1.24+r*Math.sin(i*Math.PI/12),z];
  for (const side of [-1,1]) {
    const z = side*.45;
    b.box(4,0,.08,z,1.54,.16,.22);
    for (const s of [-1,1]) b.beam(0,[s*.64,.15,z],[0,1.31,z],.13,.16);
    b.box(0,0,1.26,z,.45,.12,.19);
    b.tube(3,[[0,1.24,z],[0,1.24,side*.59]],.106,12);
    for(let i=0;i<24;i++){
      b.beam(1,point(i,.96,side*.26),point(i+1,.96,side*.26),.088,.073);
      if (i%2===0) b.beam(1,point(i,.08,side*.26),point(i,.96,side*.26),.061,.066);
      if (side===1) b.beam(2,point(i,.95,0),point(i+.24,1.12,0),.036,.63);
    }
  }
  b.tube(1,[[0,1.24,-.42],[0,1.24,.42]],.14,16);
}

/** 按材质划分转轮和静止部件。 */
export const waterwheel = {
  id:"waterwheel",build,occlusion:true,tileSize:128,eyeDirection:[.6,.36,-1],
  names:["木架","轮辐","水斗","轮轴","石座"],
  color:(m,u,v)=>palette[m].map(c=>c*(1+.08*Math.sin(38*v+Math.sin(u*11))))
};
