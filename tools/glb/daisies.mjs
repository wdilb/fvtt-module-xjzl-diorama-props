const {sin,cos,PI} = Math;
const offset = ([x,y,z],a,r,h) => [x+r*cos(a),y+h,z+r*sin(a)];

/** 多个错落的小草丛共用窄叶与弯茎，花瓣两面可见。 */
function build(b) {
  let seed = 77;
  const random = () => (seed = seed*16807%2147483647)/2147483647;
  for (let i=0;i<12;i++) {
    const a=i*2.4, r=Math.sqrt(i/12)*.29;
    const root=[r*cos(a),0,r*sin(a)*.7];
    for (let j=0;j<10;j++) {
      const angle=a+j*2.4, reach=.07+.15*random(), height=.1+.18*random();
      const base=offset(root,angle,.02*random(),0);
      const mid=offset(base,angle,.38*reach,height*.76);
      const tip=offset(base,angle+.13,reach,height*(1.33-2.4*reach));
      const edge=(p,w)=>offset(p,angle+PI/2,w,0);
      const m=random()>.5?0:1;
      for (const sign of [-1,1]) {
        const n=[0,sign,0];
        b.quad(m,edge(base,-.008),edge(base,.008),edge(mid,.016),edge(mid,-.016),n);
        b.triangle(m,[edge(mid,-.016),edge(mid,.016),tip],n);
      }
    }
    const h=.43-r*.45+random()*.12;
    const center=offset(root,a,.055,h);
    b.tube(0,[root,offset(root,a+.7,.02,h*.62),center],.005,4,false);
    const radius=.045+random()*.035, tilt=.08+random()*.35;
    const point=(angle,d,y)=>offset(center,angle,d,y-Math.cos(angle-a)*tilt*d);
    for (let j=0;j<9;j++) {
      const angle=j*PI*2/9+a, length=radius*(.88+random()*.2);
      const p=point(angle,.006,0), q=point(angle-.32,length*.68,.004);
      const t=point(angle-.14,length,.009), u=point(angle+.14,length,.009);
      const v=point(angle+.32,length*.68,.004);
      for (const sign of [-1,1]) {
        b.triangle(2,[p,q,v],[0,sign,0]);
        b.quad(2,q,t,u,v,[0,sign,0]);
      }
      b.triangle(3,[point(angle,radius*.32,.003),point(angle+PI*2/9,radius*.32,.003),
        point(0,0,.017)],[0,1,0]);
    }
  }
}

/** 草叶深浅共用调色区，花瓣和花芯可单独改色。 */
export const daisies = {
  id:"daisies", build, names:["草叶","草叶","花瓣","花蕊"], tileSize:64, occlusion:true,
  eyeDirection:[.34,.62,-1],
  color(m,u,v) {
    const k=.73+.27*(1-v)+.12*sin(PI*u);
    return [[58,124,55],[134,166,57],[255,250,226],[255,168,21]][m].map(c=>c*(m<2?k:1));
  }
};
