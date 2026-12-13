const { PI, sin, cos } = Math;
const tau = PI*2;
const move = ([x,y,z],a,r,h) => [x+r*cos(a),y+h,z+r*sin(a)];
const origin = [0,0,0];

/** 细叶和花瓣双面可见，薄片只做一次折弯，控制成片使用时的面数。 */
function grow(b,id) {
  let seed = 137;
  const rand = () => (seed=seed*16807%2147483647)/2147483647;
  function sheet(m,points) {
    for (const sign of [-1,1]) {
      const n = [0,sign,0];
      if (points.length===3) b.triangle(m,points,n);
      else b.quad(m,...points,n);
    }
  }
  function blade(p,a,r,h,w,m) {
    const edge=(q,d)=>move(q,a+PI/2,d*w,0);
    const mid=move(p,a,.42*r,h*.78);
    const l=edge(mid,-1), u=edge(mid,1);
    sheet(m,[edge(p,-.36),edge(p,.36),u,l]);
    sheet(m,[l,u,move(p,a+.09,r,h)]);
  }
  // 沿花轴长出小花或花芯，减少远景下不可见的细面。
  function spike(p,a,r,h,w,m,sides=5) {
    const end=move(p,a,r,h);
    const rim=Array.from({length:sides},(_,i)=>move(move(p,a,r*.4,h*.4),i*tau/sides,w,0));
    for (let j=0;j<sides;j++) {
      const normal=[cos((j+.5)*tau/sides),0,sin((j+.5)*tau/sides)];
      for (const tip of [p,end]) b.triangle(m,[rim[j],rim[(j+1)%sides],tip],normal);
    }
  }
  if (id==="fern") {
    for (let i=0;i<11;i++) {
      const a=i*2.4, length=.55-.027*i, height=.22+.027*i;
      const stem=t=>move(origin,a,length*t,height*(1.9*t-(1.42-i*.085)*t*t));
      b.tube(0,Array.from({length:6},(_,j)=>stem(j/5)),.005,3,false);
      for (let j=1;j<=10;j++) {
        const t=.12+j*.08, p=stem(t);
        const len=length*(.08+.21*sin(t*PI));
        for (const side of [-1,1]) {
          const dir=a+side*(1.26-.58*t);
          const mid=move(p,dir,len*.44,.017);
          sheet((i+j)%3===0?0:1,[p,move(mid,dir+PI/2,.016,0),
            move(p,dir,len,.032-.055*t),move(mid,dir-PI/2,.016,0)]);
        }
      }
      blade(stem(.9),a,.095,.018,.02,1);
    }
    return;
  }
  const grass=id==="meadow-grass", violet=id==="lavender", tail=id==="foxtail";
  const clumps=grass?21:violet?12:tail?10:8;
  for(let i=0;i<clumps;i++) {
    const a=i*2.4, r=Math.sqrt(i/clumps)*(grass ? .39 : .28);
    const root=move(origin,a,r,0);
    const height=(grass ? .14 : .24)+rand()*.12-r*.18;
    for(let j=0;j<(tail?15:9);j++) {
      const dir=j*2.4+a;
      blade(move(root,dir,.033*rand(),0),dir,.045+.17*rand(),height*(.38+rand()*.7),
        (grass ? .009 : .012)+.01*rand(),rand()>.46?1:0);
    }
    if (grass) continue;
    const h=.49+.16*rand()-.46*r, slope=.08+rand()*.07;
    const stem=t=>move(root,a,slope*t*t,h*t);
    const tip=stem(1);
    b.tube(0,[root,stem(.52),tip],.005,4,false);
    if (violet || tail) {
      for (let k=0;k<4;k++) blade(stem(.3+.12*k),a+2.4*k,tail ? .13 : .066,.082,.011,1);
      if (tail) {
        const reach=.12+.08*rand();
        const head=t=>move(tip,a,t*reach,.18*t-.115*t*t);
        // 截面垂直于穗轴，弯曲到水平时仍保留厚度。
        let prev;
        for (const [t,w] of [[0,.006],[.12,.022],[.39,.026],[.69,.022],[.92,.014],[1,.003]]) {
          const tilt=Math.atan2(.18-.23*t,reach);
          const ring=Array.from({length:6},(_,k)=>{
            const u=k*tau/6;
            const p=move(head(t),a,-w*sin(u)*sin(tilt),w*sin(u)*cos(tilt));
            return move(p,a+PI/2,w*cos(u),0);
          });
          if (prev) for (let k=0;k<6;k++) {
            const next=(k+1)%6;
            const n=ring[k].map((v,i)=>v+ring[next][i]-2*head(t)[i]);
            b.quad(t>.8||k===1?3:2,prev[k],prev[next],ring[next],ring[k],n);
          }
          prev=ring;
        }
      } else {
        const axis=t=>move(tip,a,t*.064,t*.19);
        b.tube(2,[tip,axis(1)],.012,3,false);
        for(let j=0;j<14;j++) {
          const t=j/14;
          spike(axis(t),a+j*2.4,.037-.019*t,.048,.022-.009*t,j%3===0||j>10?3:2,3);
        }
      }
      continue;
    }
    // 虞美人的薄瓣围成浅杯，内圈压暗，中心露出深色花蕊。
    const radius=.074+.037*rand();
    const petal=(angle,r,y)=>move(tip,angle,radius*r,radius*(y-.34*r*cos(angle-a)));
    for(let j=0;j<6;j++) {
      const dir=a+j*tau/6;
      const left=petal(dir-.54,.64,.17), right=petal(dir+.54,.64,.17);
      const outer=(d,r)=>petal(dir+d,r,.54+.15*rand());
      sheet(2,[tip,left,right]);
      const mid=outer(0,1.07);
      sheet(j%2?2:3,[left,outer(-.53,.93),mid,right]);
      sheet(j%2?2:3,[right,mid,outer(.53,.94)]);
    }
    spike(tip,a,0,.044,.028,4);
  }
}

/** 深浅叶片共用调色区，保持花色和叶色可独立编辑。 */
function plant(id,leaves,flowers=[],center=null) {
  const palette=[...leaves,...flowers];
  const names=["草叶","草叶"];
  if (flowers.length) names.push(...flowers.map(()=>center?"花瓣":"花穗"));
  if (center) { palette.push(center); names.push("花蕊"); }
  return {id,names,build:b=>grow(b,id),tileSize:64,occlusion:true,eyeDirection:[.36,.56,-1],
    color(m,u,v) {
      const light=m<2 ? .83+.19*(1-v)+.12*sin(u*PI):.91+.12*sin(u*PI);
      return palette[m].map(c=>c*light);
    }};
}

export const wildPlants = [
  plant("meadow-grass",[[73,136,51],[149,186,65]]),
  plant("foxtail",[[82,125,47],[155,172,61]],[[224,178,68],[255,224,119]]),
  plant("fern",[[36,119,67],[88,164,71]]),
  plant("poppies",[[62,118,53],[129,167,60]],[[208,27,32],[255,72,42]],[48,25,38]),
  plant("lavender",[[64,115,97],[111,160,122]],[[118,73,192],[193,151,251]])
];
