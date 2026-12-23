import type {Page, CDPSession} from '@playwright/test';
import {appendFileSync,writeFileSync} from 'node:fs';
import {expect} from './writing-board-fixture';

// Independent observer. Keep the first item's identity through hidden/deselected states.
function watchStability(){
  const w=window as any, frames:any[]=[],faults:any[]=[];
  let id:string|undefined, action='',started=0,token=0;
  const clock=()=>performance.timeOrigin+performance.now();
  const visible=(e:Element|null|undefined)=>e&&!e.closest('[hidden],[inert]')&&
    e.checkVisibility({opacityProperty:true,visibilityProperty:true})&&e.getBoundingClientRect().width>0;
  const box=(s:string)=>{
    const el=document.querySelector(s);
    if(!el||!visible(el))return null;
    const b=el.getBoundingClientRect();
    return [b.left,b.top,b.right,b.bottom] as const;
  };
  window.addEventListener('error',e=>faults.push({at:clock(),action,message:e.message}));
  function tick(){
    token=requestAnimationFrame(tick);
    if(!action)return;
    const canvas=box('.canvas'),nav=box('.project-nav');
    const nodes=[...document.querySelectorAll<HTMLElement>('.react-flow__node[data-id]')];
    id??=nodes.find(e=>e.querySelector('.thought-card'))?.dataset.id;
    const node=nodes.find(e=>e.dataset.id===id);
    const selected=nodes.filter(e=>e.classList.contains('selected')).map(e=>e.dataset.id);
    const t=node?.querySelector<HTMLElement>('.card-title,.title-button');
    const edit=t instanceof HTMLTextAreaElement;
    const state=!canvas?'hidden':!t?'missing':visible(t)?'visible':'unpainted';
    const misses:string[]=[],blocked:unknown[]=[];
    let title:number[]|null=null;
    if(state==='visible'&&t&&canvas){
      const b=t.getBoundingClientRect(),css=getComputedStyle(t);
      const left=b.left+parseFloat(css.paddingLeft),right=b.right-parseFloat(css.paddingRight);
      const top=b.top+parseFloat(css.paddingTop),bottom=b.bottom-parseFloat(css.paddingBottom);
      title=[left,top,right,bottom];
      if(left<canvas[0]||top<canvas[1]||right>canvas[2]||bottom>canvas[3])misses.push('clipped');
      for(const x of [left+2,(left+right)/2,right-2])for(const y of [top+2,(top+bottom)/2,bottom-2]){
        const hit=document.elementFromPoint(x,y);
        if(!t.contains(hit))blocked.push({x,y,tag:hit?.tagName,label:hit?.getAttribute('aria-label'),
          cls:hit?.getAttribute('class'),parent:hit?.parentElement?.className,rect:hit?.getBoundingClientRect().toJSON()});
        if(!t.contains(hit))misses.push(hit?.closest('.project-nav,.card-actions,.chat-context-tools,.canvas-tool-dock,.canvas-quick-tools,.chat-divider,.board-resizer')?.className||hit?.tagName||'outside');
      }
    }
    const el=document.querySelector<HTMLElement>('.canvas-tool-feedback');
    let feedback;
    if(action==='create'&&el&&visible(el)&&el.textContent?.trim()){
      const range=new Range();range.selectNodeContents(el);
      const rect=el.getBoundingClientRect();
      const lines=[...range.getClientRects()].filter(r=>r.width>0&&r.height>0);
      feedback={text:el.textContent,rect:rect.toJSON(),lines:lines.map(r=>r.toJSON()),
        outside:!!canvas&&(rect.left<canvas[0]||rect.right>canvas[2]||rect.bottom>canvas[3]),
        clipped:el.scrollWidth>el.clientWidth||el.scrollHeight>el.clientHeight||
          lines.some(r=>r.top<rect.top-1||r.bottom>rect.bottom+1||r.left<rect.left-1||r.right>rect.right+1),
        overlap:!!title&&lines.some(r=>r.left<title![2]!&&r.right>title![0]!&&r.top<title![3]!&&r.bottom>title![1]!)};
    }
    frames.push({at:clock(),feedback,size:[innerWidth,innerHeight],id,state,title,misses,blocked,edit,focused:document.activeElement===t,
      text:edit?t.value:t?.textContent,selected,nav,canvas,tools:box('.canvas-tool-dock'),bar:box('.card-actions'),
      flow:w.__viewportLab?.getViewport(),stats:{...w.layoutStats},pending:w.layoutPending??null});
  }
  w.startStability=(name:string)=>{
    if(action)throw Error('overlapping measurements');
    frames.length=0;action=name;started=clock();
    return {started,stats:{...w.layoutStats}};
  };
  w.endStability=()=>{
    const data={action,started,ended:clock(),frames:frames.splice(0),faults:faults.splice(0),stats:{...w.layoutStats}};
    action='';return data;
  };
  w.stopStability=()=>cancelAnimationFrame(token);
  token=requestAnimationFrame(tick);
}

export async function stability(page:Page,cdp:CDPSession,out:string,film:boolean){
  const save=(v:unknown)=>appendFileSync(out+'.stability.jsonl',JSON.stringify(v)+'\n');
  const metrics=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics
    .filter(m=>['LayoutCount','RecalcStyleCount','LayoutDuration','RecalcStyleDuration','TaskDuration'].includes(m.name))
    .map(m=>[m.name,m.value])) as Record<string,number>;
  await cdp.send('Performance.enable');
  await page.evaluate(watchStability);
  let start:any,active='',index=0;
  const images:any[]=[];
  if(film){
    cdp.on('Page.screencastFrame',e=>{
      void cdp.send('Page.screencastFrameAck',{sessionId:e.sessionId}).catch(()=>{});
      if(!active)return;
      const path=out+'-cast-'+ ++index+'.png';
      writeFileSync(path,Buffer.from(e.data,'base64'));
      images.push({path:path.split('/').at(-1),at:(e.metadata.timestamp??0)*1000,
        width:e.metadata.deviceWidth,height:e.metadata.deviceHeight,receivedDuring:active});
    });
    await cdp.send('Page.startScreencast',{format:'png',everyNthFrame:1});
  }
  return {
    async start(name:string){
      const before=await metrics();
      active=name;
      start={...await page.evaluate(s=>(window as any).startStability(s),name),before};
    },
    async end(){
      if(!active)return;
      const data=await page.evaluate(()=>(window as any).endStability());
      const after=await metrics();
      const delta=(a:Record<string,number>,b:Record<string,number>)=>Object.fromEntries(Object.keys(b).map(k=>[k,b[k]!-a[k]!]));
      const frames=data.frames as any[],last=frames.at(-1);
      const signature=(f:any)=>JSON.stringify([f.state,f.title,f.nav,f.canvas,f.tools,f.bar,f.flow,f.selected,f.text,f.focused]);
      const same=(f:any)=>signature(f)===signature(last);
      const run=frames.length-1-frames.findLastIndex(f=>!same(f));
      const tail=frames.slice(-5);
      const switches=frames.filter((f,i)=>i>0&&signature(f)!==signature(frames[i-1])).length;
      const writesQuiet=tail.every(f=>f.stats.writes===data.stats.writes);
      const row={...data,delta:delta(start.stats,data.stats),metrics:delta(start.before,after),run,switches,writesQuiet,
        missFrames:frames.filter(f=>f.misses.length).length,
        backslide:frames.slice(frames.findIndex(same)).some(f=>!same(f))};
      save(row);
      const name=active;active='';
      expect.soft(frames.length,name+' samples').toBeGreaterThanOrEqual(5);
      expect.soft(data.faults,name+' page errors').toEqual([]);
      expect.soft(Number.isFinite(row.metrics.LayoutCount)).toBe(true);
      expect.soft(Number.isFinite(row.delta.writes)).toBe(true);
      if(name==='create'){
        const defects=frames.filter(f=>f.feedback&&(f.feedback.outside||f.feedback.clipped||f.feedback.overlap));
        expect.soft(defects.slice(0,1).map(f=>f.feedback),'placement text').toEqual([]);
      }
      if(!['switch','drag','hidden'].includes(name)){
        expect.soft(run,name+' stable geometry').toBeGreaterThanOrEqual(5);
        expect.soft(writesQuiet,name+' idle writes').toBe(true);
        expect.soft(tail.every(f=>f.state==='visible'&&f.id&&!f.misses.length),name+' target').toBe(true);
      }
      return row;
    },
    async stop(){
      if(film)await cdp.send('Page.stopScreencast');
      const faults=await page.evaluate(()=>(window as any).endStability().faults);
      save({action:'film',images,faults});
      expect.soft(faults).toEqual([]);
      await page.evaluate(()=>(window as any).stopStability());
      await cdp.send('Performance.disable');
    }
  };
}
