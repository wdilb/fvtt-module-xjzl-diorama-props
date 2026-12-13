import {
  WOOD, RED, GOLD, JADE, LIGHT, DARK, OAK, TRIM, steps, sides, lathe, oval, loft
} from "./scene-prop-meshes.mjs";

const { PI, sin, cos, abs, exp } = Math;
const tau = 2 * PI;

/** 木纹沿板长展开，织物用双道金边和连续菱花纹。 */
function finish(m, u, v) {
  const base = [
    [85, 39, 27], [157, 30, 25], [235, 177, 84], [58, 147, 137],
    [250, 231, 190], [31, 45, 62], [159, 88, 43], [24, 77, 83]
  ][m];
  const edge = Math.min(u, 1-u, v, 1-v);
  if (m === TRIM) {
    const d = abs((u*5)%1-.5) + abs((v*3)%1-.5);
    if (abs(edge-.045)<.012 || abs(edge-.085)<.006 || abs(d-.37)<.033 || d<.08) return [231,178,88];
  }
  const grain = v*140 + 3*sin(7*u+8*v) + sin(39*v+u*6);
  const shade = m === WOOD || m === OAK ? 7*sin(grain)+4*cos(grain*2.4)+3*cos(grain*.28)
    : m === GOLD ? 19*cos(v*5+u*2) : 4*sin(u*16);
  return base.map(c => c+shade-25*exp(-edge*60));
}

function disc(b,m,x,y,z,r,h,n=20) {
  lathe(b,m,x,z,[[y-h/2,r],[y+h/2,r]],n);
}

function ring(b,m,x,y,z,r,w,n=24) {
  b.tube(m, steps(n,t => [x+r*cos(t*tau),y,z+r*sin(t*tau)]),w,6,false);
}

/** 酒桌和长凳共用束腰、牙板和收脚，凳腿向外微撇。 */
function trestle(b,z,w,d,h,bench) {
  const x = w/2-.16, a = d/2-.078;
  const count = bench ? 2 : 5;
  b.box(WOOD,0,h-.075,z,w-.045,.064,d-.025);
  for (let i=0;i<count;i++) b.box(OAK,0,h-.026,z+d*((i+.5)/count-.5),w,.052,d/count-.005);
  for (const s of sides) {
    b.box(WOOD,0,h-.15,z+s*a,2*x,.117,.062);
    b.box(OAK,0,h-.185,z+s*a,2*x,.014,.069);
    b.box(WOOD,s*x,h-.15,z,.078,.12,2*a);
    b.box(OAK,s*x,.152,z,.062,.06,2*a);
    for (const t of sides) {
      const foot = s*(x+.05);
      b.beam(WOOD,[foot,.014,z+t*a],[s*x,h-.072,z+t*a],.092,.092);
      b.box(GOLD,foot,.038,z+t*a,.099,.041,.099);
      b.beam(OAK,[s*x,h-.305,z+t*a],[s*(x-.22),h-.16,z+t*a],.053,.069);
    }
  }
  b.box(WOOD,0,.157,z,2*x+.176,.063,.064);
}

function cup(b,x,y,z,m,r) {
  lathe(b,m,x,z,[[y,.47*r],[y+.022,.49*r],[y+.44*r,.86*r],[y+.75*r,r]],14);
  ring(b,LIGHT,x,y+.75*r,z,r,.006,14);
  disc(b,WOOD,x,y+.75*r+.001,z,r*.85,.004,14);
}

/** 客栈拼板桌配成对长凳、封酒坛、酒碗和一碟下酒菜。 */
function tavern(b) {
  trestle(b,0,2.4,1.16,.82,false);
  for (const s of sides) trestle(b,s*.905,1.97,.354,.453,true);
  b.box(TRIM,0,.824,0,.51,.008,1.172);
  for (const s of sides) {
    b.box(TRIM,0,.695,s*.585,.51,.272,.014);
    for (let i=-6;i<=6;i++) b.box(GOLD,i*.039,.531,s*.585,.012,.061,.013);
    for (const t of sides) {
      cup(b,.647*s,.821,.303*t,JADE,.119);
      for (const j of sides) b.box(WOOD,.648*s,.829,.303*t+j*.02+s*t*.167,.313,.015,.013);
    }
  }
  lathe(b,DARK,-.87,.017,[[.821,.112],[.871,.153],[1.022,.173],[1.118,.123],[1.138,.084],[1.181,.089]]);
  lathe(b,RED,-.87,.017,[[1.116,.157],[1.152,.107],[1.206,.112],[1.222,.065]],10);
  ring(b,GOLD,-.87,1.159,.017,.111,.009,16);
  b.box(RED,-.87,1.006,-.152,.129,.133,.012);
  for (const h of [.976,1.008,1.039]) b.box(GOLD,-.87,h,-.16,.072,.009,.007);
  b.box(GOLD,-.87,1.006,-.162,.012,.079,.006);
  lathe(b,LIGHT,0,0,[[.829,.139],[.86,.21],[.883,.243]],24);
  ring(b,JADE,0,.884,0,.228,.008);
  for (let i=0;i<9;i++) oval(b,i%3 ? OAK : RED,.143*cos(i*tau/9),.901,.143*sin(i*tau/9),.056,.03,.051,7);
  oval(b,JADE,0,.912,0,.087,.046,.082,9);
}

/** 鼓凳以弧形木条围出透空鼓腹，坐面压入双层铜圈。 */
function drum(b,x=0,z=0) {
  for (const y of [.047,.391]) {
    lathe(b,WOOD,x,z,[[y-.035,.213],[y-.016,.245],[y+.016,.245],[y+.035,.219]],20);
    ring(b,GOLD,x,y,z,.245,.006,16);
  }
  for (let i=0;i<8;i++) {
    const a = tau*i/8;
    const p = (r,h) => [x+r*cos(a),h,z+r*sin(a)];
    b.tube(WOOD,[p(.195,.065),p(.236,.145),p(.251,.223),p(.236,.301),p(.195,.38)],.024,6);
    if (!(i%2)) disc(b,WOOD,...p(.19,.015),.038,.03,8);
    b.tube(GOLD,[p(.25,.203),p(.25,.243)],.03,6);
  }
  // 坐面按水平坐标连续采样，侧边单独包覆，避免扇形三角面在中心挤压花纹。
  const seat = {
    quad: b.quad,
    triangle(m, points, normal) {
      const uv = points.map(([u,,v]) => [.5+(u-x)/.45,.5+(v-z)/.45]);
      b.triangle(m,points,normal,uv);
    }
  };
  lathe(seat,TRIM,x,z,[[.422,.217],[.453,.22],[.479,.195]],20);
  ring(b,GOLD,x,.479,z,.17,.005,16);
  disc(b,GOLD,x,.481,z,.025,.006,10);
}

/** 石心圆桌与四只鼓凳组成一块，桌上保留茶盘、提梁壶和四盏茶。 */
function tea(b) {
  for (let i=0;i<4;i++) {
    const a = i*PI/2, x = cos(a), z = sin(a);
    drum(b,1.028*x,1.028*z);
    const p = (r,y) => [x*r,y,z*r];
    b.tube(WOOD,[p(.51,.043),p(.45,.132),p(.423,.381),p(.512,.644),p(.49,.792)],.061,9);
    disc(b,GOLD,...p(.509,.028),.069,.043,10);
    cup(b,.43*x,.854,.43*z,JADE,.076);
  }
  ring(b,WOOD,0,.174,0,.448,.038);
  lathe(b,WOOD,0,0,[[.653,.506],[.716,.614],[.765,.598],[.791,.708],[.842,.71],[.856,.686]],40);
  for (const [y,r] of [[.725,.612],[.81,.71],[.855,.653]]) ring(b,GOLD,0,y,0,r,.008,40);
  disc(b,LIGHT,0,.853,0,.618,.008,40);
  ring(b,GOLD,0,.86,0,.563,.005,40);
  b.box(OAK,0,.874,0,.5,.034,.308);
  for (let i=-4;i<=4;i++) b.box(DARK,i*.051,.895,0,.036,.012,.269);
  lathe(b,JADE,0,0,[[.903,.087],[.951,.133],[1.022,.133],[1.054,.092],[1.073,.099],[1.09,.033]],18);
  disc(b,GOLD,0,1.103,0,.025,.027);
  loft(b,JADE,[[.103,.963,0,.043],[.153,.994,0,.031],[.21,1.062,0,.023]],10);
  b.tube(DARK,steps(10,t=>[.146*cos(t*PI),1.022+.148*sin(t*PI),0]),.012,7);
}

function volume(b,x,y,z,w,d,m) {
  b.box(LIGHT,x,y+.032,z,w-.012,.048,d-.01);
  for (const h of [.004,.06]) b.box(m,x,y+h,z,w,.008,d);
  b.box(m,x-w*.48,y+.032,z,w*.05,.063,d);
  b.box(LIGHT,x-w*.23,y+.065,z,w*.17,.003,d*.63);
}

function vase(b,x,y,z) {
  lathe(b,JADE,x,z,[[y,.101],[y+.045,.122],[y+.162,.148],[y+.246,.113],
    [y+.309,.059],[y+.38,.055],[y+.399,.076]],18);
  for (const [h,r] of [[.058,.128],[.157,.148],[.392,.072]]) ring(b,GOLD,x,y+h,z,r,.005,18);
  disc(b,DARK,x,y+.40,z,.055,.004);
}

/** 柜台背后留出取物空间，前面用三块镶板，台面布置算盘与账簿。 */
function counter(b) {
  b.box(WOOD,0,.522,-.349,2.65,.866,.097);
  for (const s of sides) {
    b.box(WOOD,1.262*s,.494,0,.113,.934,.789);
    b.box(OAK,0,.561+s*.327,0,2.46,.052,.738);
  }
  for (const h of [.078,.908]) {
    b.box(WOOD,0,h,0,2.716,.131,.857);
    b.box(GOLD,0,h+.031,0,2.727,.014,.863);
  }
  b.box(OAK,0,.994,0,2.8,.087,.92);
  for (let i=-1;i<=1;i++) {
    const x = i*.858;
    b.box(RED,x,.506,-.405,.798,.645,.049);
    b.box(TRIM,x,.506,-.431,.716,.543,.009);
    for (const s of sides) {
      b.box(GOLD,x+s*.359,.506,-.44,.013,.558,.013);
      b.box(GOLD,x,.506+s*.276,-.44,.73,.012,.013);
    }
    b.tube(WOOD,[[x,.507,-.435],[x,.507,-.462]],.153,24);
    b.tube(GOLD,steps(20,t=>[x+.136*cos(t*tau),.507+.136*sin(t*tau),-.465]),.009,6,false);
    for (const s of sides) {
      b.box(GOLD,x+.048*s,.507,-.47,.014,.106,.013);
      b.box(GOLD,x,.507+.048*s,-.47,.107,.014,.013);
    }
  }
  vase(b,-1.083,1.038,.064);
  for (let i=0;i<3;i++) volume(b,.839+i*.027,1.038+i*.066,.027,.472,.556,i===1 ? RED : DARK);
  b.box(DARK,-.112,1.052,-.044,.883,.028,.46);
  for (const z of [-.268,.04,.18]) b.box(WOOD,-.112,1.089,z,.883,.052,.034);
  for (let i=0;i<11;i++) {
    const x = -.482+i*.074;
    b.tube(GOLD,[[x,1.084,-.26],[x,1.084,.18]],.006,5);
    for (let j=0;j<6;j++) {
      const z = j===5 ? .112 : -.223+j*.046+(j>=i%5 ? .042 : 0);
      b.tube(i%3 ? OAK : RED,[[x,1.085,z-.017],[x,1.085,z+.017]],.031,7);
    }
  }
}

function shelf(b) {
  b.box(WOOD,0,1.104,.245,2.088,1.905,.06);
  for (const s of sides) {
    b.box(WOOD,s*1.011,1.034,0,.093,2.068,.54);
    b.box(GOLD,s*1.011,.095,0,.102,.049,.55);
  }
  for (const y of [.156,.564,1.06,1.552,2.048]) b.box(OAK,0,y,0,2.083,.055,.541);
  b.box(WOOD,0,2.103,0,2.25,.089,.619);
  b.box(GOLD,0,2.089,0,2.257,.013,.623);
  for (const s of sides) {
    b.box(RED,s*.478,.36,-.016,.932,.326,.493);
    b.box(TRIM,s*.478,.36,-.27,.842,.254,.018);
    b.tube(GOLD,[[s*.478,.36,-.278],[s*.478,.36,-.316]],.039,12);
  }
  for (let row=0;row<3;row++) {
    const y = [.592,1.088,1.58][row], divider = row===1 ? .279 : -.292;
    b.box(WOOD,divider,y+.225,0,.043,.464,.509);
    const start = row===1 ? -.941 : -.238;
    for (let i=0;i<2;i++) {
      const x = start+.283+i*.587;
      for (let j=0;j<4+(row+i)%3;j++) volume(b,x+.017*sin(j*6+i),y+j*.066,-.045,.512-j*.013,.393,[DARK,JADE,RED,DARK][(row+i+j)%4]);
    }
    if (row!==1) {
      vase(b,-.638,y,-.04);
      continue;
    }
    for (let j=0;j<3;j++) for (let i=0;i<4-j;i++) {
      const x = .419+i*.133+j*.066, h = y+.068+j*.113;
      b.tube(LIGHT,[[x,h,-.234],[x,h,.17]],.066,12);
      b.tube(WOOD,[[x,h,-.269],[x,h,-.227]],.022,8);
      b.tube(RED,[[x,h,-.087],[x,h,-.052]],.069,12);
    }
  }
}

/** 两款共用箱体，以后缘为铰轴旋转整套箱盖，内外纹饰跟随盖板。 */
/** 记录箱盖和内藏物的顶点区间，供现有两款 GLB 独立驱动部件。 */
export function chest(b,open,record = () => {}) {
  const moving = (m, draw) => {
    const start = b.parts[m].positions.length / 3;
    draw();
    record("lid", m, start, b.parts[m].positions.length / 3);
  };
  const angle = open ? 1.77 : 0;
  const hinge = ([x,y,z]) => [x,.498+y*cos(angle)-z*sin(angle),.328+y*sin(angle)+z*cos(angle)];
  const lid = {
    box(m,x,y,z,w,h,d) {
      const p = (a,c,e) => hinge([x+a*w/2,y+c*h/2,z+e*d/2]);
      const face = (points,normal) => moving(m,()=>b.quad(m,...points,normal));
      for (const s of sides) {
        face([p(s,-1,-1),p(s,-1,1),p(s,1,1),p(s,1,-1)],[s,0,0]);
        face([p(-1,s,-1),p(1,s,-1),p(1,s,1),p(-1,s,1)],[0,s*cos(angle),s*sin(angle)]);
        face([p(-1,-1,s),p(-1,1,s),p(1,1,s),p(1,-1,s)],[0,-s*sin(angle),s*cos(angle)]);
      }
    },
    tube(m,path,...args) { moving(m,()=>b.tube(m,path.map(hinge),...args)); }
  };
  b.box(WOOD,0,.099,0,1.064,.121,.653);
  lid.box(RED,0,.073,-.328,1.061,.146,.653);
  lid.box(WOOD,0,.155,-.328,.994,.05,.573);
  lid.box(TRIM,0,.188,-.328,.913,.023,.506);
  lid.box(TRIM,0,-.003,-.328,.938,.009,.531);
  for (const s of sides) {
    b.box(RED,0,.31,s*.298,1.057,.368,.059);
    b.box(RED,s*.497,.31,0,.064,.368,.579);
    b.box(TRIM,0,.301,s*.329,.759,.203,.009);
    b.tube(GOLD,steps(16,t=>[s*.56,.283+.084*sin(t*tau),.107*cos(t*tau)]),.013,6,false);
    b.tube(DARK,[[s*.525,.36,0],[s*.568,.36,0]],.038);
    for (const t of sides) {
      b.box(WOOD,s*.442,.046,t*.249,.142,.092,.121);
      b.box(GOLD,s*.476,.313,t*.289,.124,.384,.091);
      lid.box(GOLD,s*.476,.083,t*.289-.328,.124,.158,.091);
      for (const h of [.194,.309,.423]) b.tube(DARK,[[s*.477,h,t*.334],[s*.477,h,t*.344]],.017,8);
      for (const h of [.208,.414]) b.box(GOLD,s*.305,h,t*.338,.191,.021,.014);
      b.box(GOLD,s*.389,.313,t*.338,.021,.218,.014);
      lid.box(GOLD,s*.312,.206,-.328+t*.239,.301,.016,.023);
      lid.box(GOLD,s*.445,.206,-.328+t*.14,.024,.016,.204);
    }
    for (const h of [.138,.467]) {
      b.box(DARK,0,h,s*.327,1.078,.061,.026);
      b.box(DARK,s*.529,h,0,.026,.061,.654);
      b.box(GOLD,0,h,s*.342,1.086,.012,.012);
      b.box(GOLD,s*.543,h,0,.012,.012,.685);
    }
    lid.box(GOLD,0,.035,-.328+s*.33,1.073,.028,.016);
    lid.box(GOLD,s*.533,.035,-.328,.017,.028,.659);
  }
  for (const y of [-.014,.207]) {
    ring(lid,GOLD,0,y,-.328,.188,.011);
    ring(lid,GOLD,0,y,-.328,.143,.006);
    // 沿花瓣内外缘铺一层金箔，尖角处避免圆管自交。
    const petal = (a,w) => {
      const r = .092+.032*cos(8*a)+w;
      return hinge([r*cos(a),y,-.328+r*sin(a)]);
    };
    const side = Math.sign(y);
    for (let i=0;i<64;i++) {
      const a = i*tau/64, c = (i+1)*tau/64;
      moving(GOLD,()=>b.quad(GOLD,petal(a,-.009),petal(a,.009),petal(c,.009),petal(c,-.009),
        [0,side*cos(angle),side*sin(angle)]));
    }
    lid.box(JADE,0,y,-.328,.084,.027,.084);
  }
  for (const [m,z,r] of [[DARK,-.356,.133],[GOLD,-.364,.109],[WOOD,-.372,.087],[JADE,-.38,.051]]) {
    b.tube(m,[[0,.337,z+.019],[0,.337,z]],r,20);
  }
  lid.box(GOLD,0,.084,-.666,.121,.151,.027);
  if (!open) {
    moving(GOLD,()=>b.box(GOLD,0,.472,-.365,.085,.178,.029));
    b.box(DARK,0,.343,-.394,.014,.053,.008);
    return;
  }
  const starts = b.parts.map(p=>p.positions.length/3);
  b.box(RED,0,.434,0,.94,.082,.538);
  // 元宝以两端上翘的椭圆舟身托起中央金锭。
  for (let j=0;j<3;j++) for (let i=0;i<4;i++) {
    const x = -.332+i*.217+.017*sin(j*9+i), z = -.172+j*.168;
    const h = .479+.03*sin(i+j)+.052*j;
    loft(b,GOLD,[[x,h-.064,z,.072,.051],[x,h+.025,z,.101,.067]],10);
    oval(b,GOLD,x,h+.029,z,.051,.046,.045,8);
    for (const s of sides) b.beam(GOLD,[x+.067*s,h+.003,z],[x+.106*s,h+.062,z],.032,.084);
  }
  for (let i=0;i<17;i++) {
    const t = i/16;
    oval(b,LIGHT,.182+.223*sin(t*PI),.598+.051*cos(t*2*PI),.194-t*.448,.021,.021,.021,6);
  }
  ring(b,JADE,-.173,.622,.069,.082,.021,16);
  b.parts.forEach((p,m)=>record("loot",m,starts[m],p.positions.length/3));
}

/** 室内陈设共用离线阴影与图集，调色名按各预设实际使用的色位登记。 */
export const interiors = [
  { id:"tavern-table", build:tavern, names:["木架","封布","铜饰","青瓷","白瓷","陶坛","榆木","桌旗"], eyeDirection:[.52,.84,-1] },
  { id:"tea-court", build:tea, names:["紫檀",null,"铜饰","青瓷","玉石","乌木","茶盘","锦面"], eyeDirection:[.66,.85,-1] },
  { id:"drum-stool", build:drum, names:["紫檀",null,"铜饰",null,null,null,null,"锦面"] },
  { id:"shop-counter", build:counter, names:["木框","朱漆","铜饰","青瓷","账页","墨色","榆木","锦纹"], eyeDirection:[.47,.75,-1] },
  { id:"scroll-shelf", build:shelf, names:["木框","朱漆","铜饰","青瓷","纸页","书衣","榆木","锦纹"] },
  ...["lacquer-chest","treasure-hoard"].map((id,i)=>({
    id, build:b=>chest(b,Boolean(i)), names:["紫檀","朱漆","铜饰","碧玉","珍珠","玄铁",null,"锦纹"], eyeDirection:[.49,.66,-1]
  }))
].map(spec=>({ occlusion:true, tileSize:128, color:finish, eyeDirection:[.43,.47,-1], ...spec }));
