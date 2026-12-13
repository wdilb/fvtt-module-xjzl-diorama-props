import { WOOD, RED, GOLD, JADE, OAK, TRIM, sides, steps, lathe, oval } from "./scene-prop-meshes.mjs";

const { sin, cos, PI, abs, hypot, atan2 } = Math;
const tau = 2 * PI;

/** 面心沿横向走木纹，方桌四隅和团花共用一张嵌线图。 */
function finish(m,u,v,id) {
  const x = abs(u-.5), z = abs(v-.5), r = hypot(x,z), a = atan2(x,z);
  const edge = .5-Math.max(x,z);
  const grain = 125*v + 5*sin(7*u+v*9) + 2*sin(25*v-3*u) + .5*cos(33*u+21*v);
  let shade = 6*sin(grain)+3*cos(grain*2.6)+6*sin(grain*.31)-22*Math.exp(-edge*50);
  if (m === GOLD) shade = 16*cos(v*5+u*3);
  if (m === JADE) shade = 9*sin(29*u+sin(55*v)*2)+6*cos(47*v-37*u);
  if (m === TRIM) {
    const crossing = sin(36*PI*u)*sin(36*PI*v);
    shade = 14*cos(72*PI*u)+12*cos(72*PI*v)+19*crossing;
  }
  // 桌心两端用回纹压角，长边只留细线。
  if (m === OAK && id==="wooden-long-table") {
    const p = (.46-x)*2, q = .44-z;
    if (abs(p)<.011 || abs(q)<.006 || (p>0 && q>0 && (
      (abs(p-.12)<.012 && q<.24) || (abs(q-.24)<.009 && p<.12) ||
      (abs(q-.115)<.009 && p<.235) || (abs(p-.235)<.012 && q<.115)
    ))) return [230,162,73];
  }
  if (m === OAK && id==="wooden-square-table") {
    const lobe = .117+.031*cos(a*8);
    const corner = hypot(.47-x,.47-z);
    if (abs(edge-.03)<.005 || abs(edge-.046)<.002 ||
        (Math.min(x,z)>.295 && (abs(corner-.14)<.006 || abs(corner-.105)<.004)) ||
        abs(r-.177)<.005 || abs(r-.163)<.002 || abs(r-lobe)<.005 || r<.028) return [231,178,97];
    if (r<lobe || (Math.min(x,z)>.34 && corner<.1 && edge>.05)) return [103+shade,43+shade,24+shade];
  }
  return [[84,36,24],[158,39,23],[219,158,73],[42,98,87],[0,0,0],[0,0,0],[173,93,45],[212,161,91]][m].map(c=>c+shade);
}

function hoop(b,m,y,r,w,n=32) {
  b.tube(m,steps(n,t=>[r*cos(t*tau),y,r*sin(t*tau)]),w,6,false);
}

/** 攒边面框下压两道线脚。凳面用藤编或分板，长桌用朱漆束腰，长边留出坐席。 */
function joinery(b,kind) {
  const square = kind==="square", longTable = kind==="long", bench = kind==="bench", stool = kind==="stool";
  const tall = square || longTable;
  const [w,d,h] = square ? [1.46,1.46,.82] : longTable ? [2.24,1.12,.82] : stool ? [.54,.54,.48] : [1.68,.46,.48];
  const rail = tall ? .083 : .048, thick = tall ? .071 : .049;
  const frame = bench ? RED : WOOD;
  const x = w/2-(tall ? .145 : stool ? .07 : .17), z = d/2-(tall ? .137:.073);
  b.box(WOOD,0,h-thick-.025,0,w-.046,.05,d-.046);
  b.box(GOLD,0,h-thick-.004,0,w-.014,.012,d-.014);
  for (const s of sides) {
    b.box(frame,0,h-thick/2,s*(d-rail)/2,w,thick,rail);
    b.box(frame,s*(w-rail)/2,h-thick/2,0,rail,thick,d-2*rail);
  }
  const boards = tall || stool ? 1 : 3;
  for (let i=0;i<boards;i++) {
    const span = (d-2*rail)/boards;
    b.box(stool?TRIM:OAK,0,h-thick/2-.002,span*(i-(boards-1)/2),w-2*rail-.004,thick,span-.004);
  }
  const leg = tall ? .101:.062;
  for (const s of sides) {
    for (const t of sides) {
      const foot = s*(x+(bench ? .072 : 0));
      b.beam(WOOD,[foot,.035,t*z],[s*x,h-.085,t*z],leg,leg);
      b.box(WOOD,foot,.033,t*z,leg*1.27,.066,leg*1.27);
      b.box(GOLD,foot,.071,t*z,leg*1.18,.018,leg*1.18);
      b.box(frame,s*x,h-.158,t*z,leg*1.14,.088,leg*1.14);
      if (square || stool) {
        // 牙条两端下卷，留出中段膝部空间。
        for (const swap of [false,true]) {
          const point = (u,v)=>[s*(x-(swap?0:u)*leg),h-v*leg,t*(z-(swap?u:0)*leg)];
          b.tube(WOOD,[[0,3.65],[.64,3.57],[.98,3.22],[1.13,2.74],[1.7,2.32],[2.46,2.16]].map(p=>point(...p)),leg*.36,8);
        }
      } else if (bench) {
        b.beam(frame,[s*(x+.052),h-.34,t*z],[s*(x-.24),h-.14,t*z],.055,.055);
        b.box(GOLD,s*x,h-.157,t*(z+leg*.58),.033,.034,.009);
      }
    }
    const y = h-(tall ? .176:.136);
    b.box(frame,0,y,s*z,x*2,tall ? .123:.07,leg*.78);
    b.box(WOOD,s*x,y,0,leg*.78,tall ? .123:.07,2*z);
    b.box(GOLD,0,y-(tall ? .045:.024),s*z,x*2-leg,.01,leg*.85);
    b.box(WOOD,s*(x+(bench ? .052 : 0)),.137,0,leg*.76,.052,z*2);
    if (square || stool) b.box(WOOD,0,.135,s*z,x*2,.04,leg*.6);
    if (tall) {
      // 牙板上嵌一枚菱花，左右用折线向两侧展开。
      const front = s*(z+leg*.4);
      for (const t of sides) {
        b.beam(GOLD,[0,y+.04,front],[t*.067,y,front],.012,.009);
        b.beam(GOLD,[0,y-.04,front],[t*.067,y,front],.012,.009);
        b.box(GOLD,t*.123,y,front,.12,.012,.009);
        b.box(GOLD,t*.181,y+.013,front,.012,.035,.009);
        b.box(GOLD,t*.245,y+.027,front,.14,.01,.009);
      }
    }
    if (longTable) {
      b.box(RED,0,h-.135,s*z,2*x-leg,.025,leg*.91);
      for (const t of sides) {
        b.beam(WOOD,[s*x,h-.37,t*z],[s*(x-.23),h-.21,t*z],.055,.068);
        b.box(GOLD,s*x,h-.16,t*(z+leg*.58),.033,.033,.008);
      }
    }
  }
  if (bench) b.box(WOOD,0,.16,0,x*2+.18,.058,.06);
}

/** 环形草束逐圈降低，边缘用两道金线收口。 */
function cushion(b) {
  lathe(b,TRIM,0,0,[[0,.28],[.012,.332],[.039,.366],[.081,.374],[.112,.358],[.141,.303],[.15,.19],[.151,.045]],48);
  lathe(b,RED,0,0,[[.036,.364],[.049,.377],[.085,.379],[.1,.369],[.108,.355]],48);
  for (const [y,r] of [[.047,.375],[.093,.374],[.134,.318]]) hoop(b,GOLD,y,r,.005,36);
  for (let i=1;i<=11;i++) {
    const r = i*.03;
    hoop(b,TRIM,.148-.027*(r/.33)**4,r,.016,28);
  }
  for (let i=0;i<8;i++) {
    const a = tau*i/8;
    b.tube(RED,steps(16,t=>{
      const r = .081+.052*cos(t*tau), offset = .025*sin(t*tau);
      return [r*cos(a)-offset*sin(a),.165,r*sin(a)+offset*cos(a)];
    }),.005,5,false);
  }
  oval(b,GOLD,0,.16,0,.032,.013,.032);
}

/** 三足炉盖以弯肋围出透空火窗，内层保留暗色炉膛。 */
function censer(b) {
  lathe(b,JADE,0,0,[[.092,.103],[.105,.147],[.139,.191],[.192,.227],[.25,.239],[.3,.228],[.342,.193],[.36,.172],[.397,.18]],36);
  lathe(b,WOOD,0,0,[[.374,.173],[.398,.21],[.414,.21],[.421,.181]],36);
  for (const [y,r,w] of [[.111,.156,.009],[.203,.23,.006],[.295,.231,.006],[.355,.178,.01],[.41,.208,.008],[.49,.127,.007]]) hoop(b,GOLD,y,r,w,36);
  for (let i=0;i<3;i++) {
    const a = tau*i/3+PI/2;
    const x = cos(a), z = sin(a);
    b.tube(WOOD,[[.181,.023],[.164,.066],[.17,.116],[.203,.164]].map(([r,y])=>[r*x,y,r*z]),.032,10);
    oval(b,GOLD,.18*x,.02,.18*z,.038,.02,.038,10);
    oval(b,GOLD,.193*x,.149,.193*z,.041,.041,.041,10);
  }
  for (const s of sides) {
    const ear = [[.225,.251],[.281,.269],[.323,.322],[.325,.39],[.308,.436],[.27,.45],[.237,.434],[.23,.41],[.243,.389],[.266,.385]];
    b.tube(WOOD,ear.map(([x,y])=>[s*x,y,0]),.018,10);
    b.tube(GOLD,[[s*.197,.333,0],[s*.249,.335,0],[s*.32,.39,0]],.013,8);
    oval(b,GOLD,s*.266,.385,0,.024,.024,.024,10);
  }
  for (let i=0;i<16;i++) {
    const a = tau*i/16;
    b.tube(JADE,steps(6,t=>{
      const r = .184-.142*t, angle = a+.29*t;
      return [r*cos(angle),.414+.111*sin(1.47*t),r*sin(angle)];
    }),.016,8);
    b.tube(GOLD,steps(8,t=>{
      const angle = a+tau*t/16, r = .239-.005*cos(t*tau)**2;
      return [r*cos(angle),.25+.031*cos(t*tau),r*sin(angle)];
    }),.005,6,false);
  }
  lathe(b,WOOD,0,0,[[.503,.074],[.523,.082],[.537,.044],[.558,.032]],24);
  oval(b,GOLD,0,.573,0,.047,.042,.047,16);
  lathe(b,JADE,0,0,[[.589,.039],[.609,.022],[.632,.004]],16);
}

/** 桌凳和清供的材质顺序对应图集色位，未使用的色位不会写入 GLB。 */
export const furniture = [
  {id:"wooden-square-table",build:b=>joinery(b,"square"),names:["紫檀",null,"铜嵌",null,null,null,"桌心"]},
  {id:"wooden-long-table",build:b=>joinery(b,"long"),names:["紫檀","朱漆","铜嵌",null,null,null,"桌心"]},
  {id:"wooden-stool",build:b=>joinery(b,"stool"),names:["紫檀",null,"铜嵌",null,null,null,null,"藤编"]},
  {id:"wooden-long-bench",build:b=>joinery(b,"bench"),names:["紫檀","朱漆","铜嵌",null,null,null,"榆木"]},
  {id:"rush-cushion",build:cushion,names:[null,"绛绸","金线",null,null,null,null,"蒲草"],eyeDirection:[.4,.85,-1]},
  {id:"bronze-censer",build:censer,names:["古铜",null,"鎏金","青铜"],eyeDirection:[.3,.42,-1]}
].map(spec=>({occlusion:true,tileSize:256,color:(m,u,v)=>finish(m,u,v,spec.id),eyeDirection:[.52,.56,-1],...spec}));
