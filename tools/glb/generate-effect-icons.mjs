import { writeFile } from "node:fs/promises";
import { EFFECTS, sampleParticles } from "../../scripts/props/prop-particles.mjs";
import { encodePropPng } from "./prop-asset-preview.mjs";

// 用运行时轨迹生成发射器的透明编辑标记与目录缩略图。
for (const [kind,spec] of Object.entries(EFFECTS)) {
  if (process.argv[2] && kind !== process.argv[2]) continue;
  const n = 512, pixels = new Uint8Array(n*n*4);
  const source = { id:kind, width:1.8,depth:1.3,rotation:0,x:0,z:0,baseY:0,alpha:1,
    fx:{kind,...spec,speed:1,offset:0,wind:.45,density:100} };
  const draw = (x,y,z,rgb,alpha,size,aspect,angle,surface)=>{
    const cx = surface===13 ? x : 224+x*173, cy = surface===13 ? y : 256-(y/spec.height-.5)*335+z*92;
    const r = size*(surface===12?126:222);
    for(let j=Math.max(0,Math.floor(cy-r*2));j<Math.min(n,cy+r*2);j++){
      for(let i=Math.max(0,Math.floor(cx-r*2));i<Math.min(n,cx+r*2);i++){
        const u = ((i-cx)*Math.cos(angle)+(j-cy)*Math.sin(angle))/(r*aspect);
        const v = ((i-cx)*Math.sin(angle)-(j-cy)*Math.cos(angle))/r;
        const d = Math.hypot(u,v);
        let a = Math.max(0,1-d)**2;
        if(surface<11) a = d<.85-.21*Math.abs(u)-.29*Math.exp(-u*u*40)*Math.max(0,v) ? 1 : 0;
        const idx = (j*n+i)*4;
        if (surface===13) {
          const w=Math.abs(u);
          const wing=Math.min(Math.hypot((w-.47)/.47,(v-.32-(w-.47)*.78)/.40),
            Math.hypot((w-.34)/.34,(v+.35+(w-.34)*.44)/.41));
          const body=Math.min(Math.hypot(u/.066,v/.49),Math.hypot((w-.35*(v-.34))/.019,(v-.55)/.22));
          if (Math.min(wing,body)>1) continue;
          const spot=Math.min(Math.hypot(w-.73,v-.63),Math.hypot(w-.49,v+.57))<.065;
          const tint=.36*Math.max(0,v)+.17*w;
          pixels.set(spot?[255,250,220,255]:body<1||wing>.79?[19,20,42,255]:
            [103+152*tint,223+32*tint,255,255],idx);
          continue;
        }
        const weight = Math.min(1,a*alpha*(surface===12?3:1.6));
        if(!weight) continue;
        for(let k=0;k<3;k++) pixels[idx+k] = Math.min(255,rgb[k]*255*(1.17-.35*d));
        pixels[idx+3] += Math.round((255-pixels[idx+3])*weight);
      }
    }
  };
  if (kind==="butterflies") {
    draw(203,285,0,null,1,.72,1.22,.32,13);
    draw(383,112,0,null,1,.39,1.22,-.42,13);
    draw(406,403,0,null,1,.27,1.22,-.23,13);
  } else sampleParticles(source,2,1.5,draw);
  await writeFile(new URL("../../resource/presets/fx-"+kind+".png",import.meta.url),encodePropPng(n,n,pixels));
}
