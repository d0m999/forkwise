// Read-only, registered after the coordinator. Include frames between checkpoints.
export function watchJoint(){
  const w=window as any, frames:any[]=[],events:any[]=[];
  w.jointEvents=events;
  window.addEventListener('lab-pane-received',e=>events.push((e as CustomEvent).detail));
  w.jointFrames=()=>frames.splice(0);
  function tick(){
    const visible=(s:string)=>[...document.querySelectorAll<HTMLElement>(s)].filter(e=>
      !e.closest('[inert],[hidden]')&&e.checkVisibility({opacityProperty:true,visibilityProperty:true})&&e.offsetWidth&&e.offsetHeight);
    const title=visible('.selected .card-title,.selected .title-button')[0];
    const edit=title instanceof HTMLTextAreaElement;
    const conflicts:string[]=[];
    const overlays=visible('.history-notice,.canvas-tool-hint');
    let lines:DOMRect[]=[];
    if(title){
      if(edit){
        const b=title.getBoundingClientRect(),c=getComputedStyle(title);
        const x=parseFloat(c.paddingLeft),y=parseFloat(c.paddingTop);
        lines=[new DOMRect(b.x+x,b.y+y,b.width-x-parseFloat(c.paddingRight),b.height-y-parseFloat(c.paddingBottom))];
      }else{
        const r=new Range();r.selectNodeContents(title);lines=[...r.getClientRects()].filter(b=>b.width&&b.height);
      }
      for(const el of [...visible('.topbar,.project-nav,.chat-divider,.board-resizer,.canvas-quick-tools,.canvas-tool-dock,.canvas-zoom-tools,.card-actions,.chat-context-tools,.save-state,.connector-style-panel'),...overlays]){
        const b=el.getBoundingClientRect();
        if(lines.some(a=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top))conflicts.push(el.className);
      }
      if(title.scrollHeight>title.clientHeight||title.scrollWidth>title.clientWidth)conflicts.push('overflow');
    }
    const railMisses:string[]=[];
    for(const el of visible('.chat-divider,.board-resizer')){
      const b=el.getBoundingClientRect();
      for(const x of [b.left+1,b.left+b.width/2,b.right-1])for(const y of [b.top+3,b.top+b.height*.25,b.top+b.height*.5,b.top+b.height*.75,b.bottom-3]){
        const hit=document.elementFromPoint(x,y);
        if(!el.contains(hit))railMisses.push([hit?.tagName,hit?.className,hit?.parentElement?.className,hit?.parentElement?.parentElement?.className].join('/'));
      }
    }
    const targets=visible('.board-title,.agent-chat-compose,.agent-chat-compose [role=textbox],.board-document [role=textbox]').map(e=>{
      const b=e.getBoundingClientRect();
      const hits=[4,b.width/2,b.width-4].flatMap(x=>[4,b.height/2,b.height-4].map(y=>e.contains(document.elementFromPoint(b.left+x,b.top+y)))).filter(Boolean).length;
      return {className:e.className,kind:e.matches('.board-title')?'heading':e.matches('.agent-chat-compose')?'compose':e.closest('.agent-chat-compose')?'draft':'body',
        hits,rect:[b.x,b.y,b.right,b.bottom],inside:b.top>=0&&b.left>=0&&b.bottom<=innerHeight&&b.right<=innerWidth};
    });
    frames.push({railMisses,targets,time:performance.now(),width:innerWidth,edit,selected:!!title,focus:document.activeElement===title,
      lines:lines.map(b=>[b.left,b.top,b.right,b.bottom]),conflicts,
      yield:!!document.querySelector('[data-lab-yield]'),
      layers:overlays.map(e=>[e.className,e.dataset.labPlacement]),flow:w.__viewportLab.getViewport()});
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}
