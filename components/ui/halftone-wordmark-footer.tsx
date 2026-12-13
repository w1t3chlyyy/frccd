"use client";
import * as React from "react";

export interface HalftonePalette { background: string; ink: string; warm: string }
export type HalftonePreset = "night" | "paper" | "ember" | "cobalt";
export interface FooterLink { label: string; href?: string }
export interface FooterColumn { title: string; links: FooterLink[] }
export interface HalftoneWordmarkFooterProps {
  wordmark?: string; label?: string; meta?: string; columns?: FooterColumn[];
  backToTop?: boolean; preset?: HalftonePreset; palette?: Partial<HalftonePalette>;
  dotGap?: number; radius?: number; crop?: number; grain?: number; interactive?: boolean;
  fontFamily?: string; fontWeight?: number; monoFamily?: string; height?: string; className?: string;
}
const PRESETS: Record<HalftonePreset, HalftonePalette> = {
  night: {background:'#0c0c0b', ink:'#e9e4da', warm:'#e9762b'},
  paper: {background:'#efebe3', ink:'#17150f', warm:'#c2361c'},
  ember: {background:'#160a06', ink:'#f2c48c', warm:'#ff5a1f'},
  cobalt: {background:'#0d1b4d', ink:'#dfe7ff', warm:'#ffcd3c'},
};
const SANS = '"Jost", "Inter", "Helvetica Neue", Arial, sans-serif';
const MONO = '"Montserrat", Arial, sans-serif';
export function hwfHex(hex: string) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((hex || '').trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map(c => c+c).join('') : m[1];
  return [parseInt(h.slice(0,2),16),parseInt(h.slice(2,4),16),parseInt(h.slice(4,6),16)];
}
export function hwfRadius(coverage:number,gap:number) { return Math.sqrt(Math.max(0,Math.min(1,coverage)))*gap*.56; }
export function hwfFitSize(measured:number,width:number) { return measured > 0 ? width/measured*100 : 0; }
export function hwfWarmth(x:number,y:number,hx:number,hy:number,span:number) { return span > 0 ? Math.min(1,Math.hypot(x-hx,y-hy)/span) : 0; }
export function hwfStep(x:number,y:number,vx:number,vy:number,hx:number,hy:number,px:number,py:number,r:number) {
  const dx=x-px,dy=y-py,d2=dx*dx+dy*dy;
  if(r>0 && d2<r*r){const d=Math.sqrt(d2)+.001,f=(1-d/r)*2.6;vx+=dx/d*f;vy+=dy/d*f;}
  vx=(vx+(hx-x)*.05)*.84;vy=(vy+(hy-y)*.05)*.84;
  return [x+vx,y+vy,vx,vy];
}
const CSS = `
.hwf-root{position:relative;display:flex;flex-direction:column;width:100%;overflow:hidden;isolation:isolate;background:var(--hwf-bg);color:var(--hwf-ink);-webkit-font-smoothing:antialiased}
.hwf-top{width:100%;max-width:1408px;margin:0 auto;box-sizing:border-box;display:grid;grid-template-columns:minmax(240px,1.5fr) repeat(3,minmax(0,1fr));gap:32px;padding:clamp(32px,4vw,56px) clamp(20px,3.4vw,44px) 0;font-family:var(--hwf-mono);font-size:12px;line-height:1.8}
.hwf-brand strong{display:block;font-family:var(--hwf-word);font-weight:700;font-size:clamp(20px,2vw,26px);line-height:1.2;letter-spacing:-.03em}
.hwf-brand span{display:block;max-width:285px;margin-top:12px;opacity:.65;line-height:1.7}
.hwf-col h3{margin:0 0 12px;font-family:var(--hwf-mono);font-size:10px;font-weight:600;line-height:1.6;letter-spacing:.15em;text-transform:uppercase;opacity:.55}
.hwf-col ul{list-style:none;margin:0;padding:0}.hwf-col li+li{margin-top:6px}
.hwf-col a,.hwf-up{color:inherit;text-decoration:none;background:none;border:0;padding:0;font:inherit;cursor:pointer;transition:color .2s ease}
.hwf-col a:hover,.hwf-up:hover{color:var(--hwf-warm)}.hwf-col a:focus-visible,.hwf-up:focus-visible{outline:2px solid var(--hwf-warm);outline-offset:4px}
.hwf-rule{width:calc(100% - 2 * clamp(20px,3.4vw,44px));max-width:1320px;margin:clamp(26px,3vw,40px) auto 0;padding-top:14px;border-top:1px solid currentColor;display:flex;justify-content:space-between;align-items:center;gap:16px;font-family:var(--hwf-mono);font-size:10px;letter-spacing:.12em;text-transform:uppercase}
.hwf-rule span{opacity:.6}.hwf-art{position:relative;width:100%;height:clamp(120px,28vw,430px);min-height:120px;flex:1 0 auto;margin-top:12px;overflow:hidden}
.hwf-art canvas{position:absolute;inset:0;width:100%;height:100%;display:block;max-width:none}.hwf-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media(max-width:720px){.hwf-top{grid-template-columns:repeat(2,minmax(0,1fr));gap:26px 20px}.hwf-brand{grid-column:1/-1}.hwf-rule{font-size:9px}}
@media(prefers-reduced-motion:reduce){.hwf-col a,.hwf-up{transition:none}}
`;
export default function HalftoneWordmarkFooter({wordmark='fracs',label='Fracs',meta='',columns=[],backToTop=true,preset='night',palette,dotGap=6,radius=80,crop=.2,grain=.5,interactive=true,fontFamily=SANS,fontWeight=800,monoFamily=MONO,height,className=''}:HalftoneWordmarkFooterProps){
  const colors={...PRESETS[preset],...palette};
  const stageRef=React.useRef<HTMLDivElement>(null),canvasRef=React.useRef<HTMLCanvasElement>(null);
  React.useEffect(()=>{
    const stage=stageRef.current,canvas=canvasRef.current;if(!stage||!canvas)return;
    const ctx=canvas.getContext('2d');if(!ctx)return;
    const media=window.matchMedia('(prefers-reduced-motion: reduce)');
    const ink=hwfHex(colors.ink)||[233,228,218],warm=hwfHex(colors.warm)||[233,118,43];
    let w=1,h=1,dpr=1,raf=0,visible=true,alive=true,px=-1e5,py=-1e5;
    let ring={x:0,y:0,t:-1},dots=new Float32Array(0),tile:HTMLCanvasElement|null=null;
    const layout=()=>{
      const rect=stage.getBoundingClientRect();w=Math.max(1,Math.round(rect.width));h=Math.max(1,Math.round(rect.height));
      dpr=Math.min(window.devicePixelRatio||1,2);canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
      const mask=document.createElement('canvas');mask.width=w;mask.height=h;
      const m=mask.getContext('2d',{willReadFrequently:true});if(!m)return;
      m.font=`${fontWeight} 100px ${fontFamily}`;const word=wordmark||' ',fit=hwfFitSize(m.measureText(word).width,w*1.02);
      m.font=`${fontWeight} ${fit}px ${fontFamily}`;const box=m.measureText(word),cap=box.actualBoundingBoxAscent||fit*.72;
      m.fillStyle='#000';m.textBaseline='alphabetic';m.fillText(word,(w-box.width)/2,h+cap*Math.max(0,Math.min(.6,crop)));
      const img=m.getImageData(0,0,w,h).data,gap=Math.max(3,dotGap),tmp:number[]=[];
      for(let gy=0;gy<Math.ceil(h/gap);gy++)for(let gx=0;gx<Math.ceil(w/gap);gx++){
        let sum=0;for(let sy=0;sy<3;sy++)for(let sx=0;sx<3;sx++){
          const x=Math.min(w-1,Math.floor(gx*gap+(sx+.5)*gap/3)),y=Math.min(h-1,Math.floor(gy*gap+(sy+.5)*gap/3));sum+=img[(y*w+x)*4+3];
        }
        const cov=sum/(9*255);if(cov<.06)continue;const hx=gx*gap+gap/2,hy=gy*gap+gap/2;tmp.push(hx,hy,0,0,hx,hy,hwfRadius(cov,gap));
      }
      dots=new Float32Array(tmp);tile=document.createElement('canvas');tile.width=tile.height=256;const g=tile.getContext('2d');
      if(g){const id=g.createImageData(256,256);for(let i=0;i<id.data.length;i+=4){const v=Math.random()*255;id.data[i]=id.data[i+1]=id.data[i+2]=v;id.data[i+3]=Math.random()<.5?0:255;}g.putImageData(id,0,0);}
    };
    const draw=(now:number)=>{
      ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);const age=ring.t<0?Infinity:now-ring.t,ringR=age*.9;let moving=false;
      for(let j=0;j<dots.length;j+=7){
        let x=dots[j],y=dots[j+1],vx=dots[j+2],vy=dots[j+3];const hx=dots[j+4],hy=dots[j+5];
        if(!media.matches){
          if(age<900){const dx=hx-ring.x,dy=hy-ring.y,d=Math.hypot(dx,dy)+.001,band=1-Math.min(1,Math.abs(d-ringR)/26);if(band>0){const f=band*3.2*(1-age/900);vx+=dx/d*f;vy+=dy/d*f;}}
          [x,y,vx,vy]=hwfStep(x,y,vx,vy,hx,hy,px,py,interactive?Math.max(0,radius):0);
          if(Math.abs(vx)+Math.abs(vy)>.02||Math.abs(x-hx)+Math.abs(y-hy)>.05)moving=true;else{x=hx;y=hy;vx=vy=0;}
          dots[j]=x;dots[j+1]=y;dots[j+2]=vx;dots[j+3]=vy;
        }else{x=hx;y=hy;dots[j]=hx;dots[j+1]=hy;dots[j+2]=dots[j+3]=0;}
        const k=hwfWarmth(x,y,hx,hy,28);ctx.fillStyle=k>.02?`rgb(${Math.round(ink[0]+(warm[0]-ink[0])*k)},${Math.round(ink[1]+(warm[1]-ink[1])*k)},${Math.round(ink[2]+(warm[2]-ink[2])*k)})`:colors.ink;
        ctx.beginPath();ctx.arc(x,y,dots[j+6],0,Math.PI*2);ctx.fill();
      }
      if(tile&&grain>0){ctx.globalAlpha=Math.min(1,grain)*.09;ctx.globalCompositeOperation='overlay';const pattern=ctx.createPattern(tile,'repeat');if(pattern){ctx.fillStyle=pattern;ctx.fillRect(0,0,w,h);}ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';}
      return !media.matches&&(moving||age<900);
    };
    const loop=(now:number)=>{raf=0;if(visible&&draw(now))raf=requestAnimationFrame(loop);};
    const wake=()=>{if(!raf&&visible)raf=requestAnimationFrame(loop);};
    const local=(e:PointerEvent)=>{const b=stage.getBoundingClientRect();return [e.clientX-b.left,e.clientY-b.top];};
    const move=(e:PointerEvent)=>{if(!interactive||media.matches)return;[px,py]=local(e);wake();};
    const leave=()=>{px=py=-1e5;wake();};
    const down=(e:PointerEvent)=>{if(!interactive||media.matches)return;const [x,y]=local(e);ring={x,y,t:performance.now()};wake();};
    const motion=()=>{px=py=-1e5;ring.t=-1;wake();};
    layout();wake();stage.addEventListener('pointermove',move);stage.addEventListener('pointerleave',leave);stage.addEventListener('pointerdown',down);media.addEventListener('change',motion);
    const ro=new ResizeObserver(()=>{layout();wake();});ro.observe(stage);
    const io=new IntersectionObserver(entries=>{visible=entries[0]?.isIntersecting??true;if(visible)wake();else{cancelAnimationFrame(raf);raf=0;}});io.observe(stage);
    document.fonts?.ready.then(()=>{if(alive){layout();wake();}});
    return()=>{alive=false;cancelAnimationFrame(raf);ro.disconnect();io.disconnect();media.removeEventListener('change',motion);stage.removeEventListener('pointermove',move);stage.removeEventListener('pointerleave',leave);stage.removeEventListener('pointerdown',down);};
  },[wordmark,dotGap,crop,grain,fontFamily,fontWeight,colors.ink,colors.warm,radius,interactive]);
  return <footer className={`hwf-root ${className}`} style={{minHeight:height,'--hwf-bg':colors.background,'--hwf-ink':colors.ink,'--hwf-warm':colors.warm,'--hwf-word':fontFamily,'--hwf-mono':monoFamily} as React.CSSProperties}>
    <style>{CSS}</style><div className="hwf-top"><div className="hwf-brand"><strong>{label}</strong><span>{meta}</span></div>
    {columns.map(col=><nav className="hwf-col" key={col.title} aria-label={col.title}><h3>{col.title}</h3><ul>{col.links.map(link=><li key={link.label}>{link.href?<a href={link.href}>{link.label}</a>:<span>{link.label}</span>}</li>)}</ul></nav>)}</div>
    <div className="hwf-rule"><span>© {new Date().getFullYear()} {label}</span>{backToTop&&<button type="button" className="hwf-up" onClick={()=>window.scrollTo({top:0,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})}>Наверх ↑</button>}</div>
    <div className="hwf-art" ref={stageRef}><canvas ref={canvasRef} aria-hidden="true"/><span className="hwf-sr">{wordmark}</span></div>
  </footer>;
}
