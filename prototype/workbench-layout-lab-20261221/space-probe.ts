// Independent observer. Never uses allocator coordinates to decide whether a surface is covered.
export function startSpaceProbe() {
  const w=window as any;
  const frames:any[]=[];
  function measure(detail=false){
    const all=(s:string)=>Array.from(document.querySelectorAll<HTMLElement>(s)).filter(el=>{
      if(el.closest('[hidden],[inert]')||!el.checkVisibility({opacityProperty:true,visibilityProperty:true}))return false;
      const r=el.getBoundingClientRect();return r.width>0&&r.height>0;
    });
    const one=(s:string)=>all(s)[0];
    const nav=one('.project-nav'),modal=nav?.hasAttribute('aria-modal');
    const rect=(s:string)=>one(s)?.getBoundingClientRect();
    const board=rect('.body-editor'),chat=rect('.agent-chat'),canvas=rect('.canvas');
    const n=nav?.getBoundingClientRect();
    const rails=all('.chat-divider,.board-resizer');
    const railHits=rails.map(el=>{
      const b=el.getBoundingClientRect();
      const misses=[];
      for (const x of [b.left+1,b.left+b.width/2,b.right-1]) for(const y of [b.top+3,b.top+b.height*.25,b.top+b.height*.5,b.top+b.height*.75,b.bottom-3]){
        const hit=document.elementFromPoint(x,y);
        if(!el.contains(hit))misses.push([x,y,hit?.getAttribute('class')]);
      }
      return {name:el.className,box:b.toJSON(),misses};
    });
    const issues:string[]=[],collisions:unknown[]=[];
    const blocked=['.workspace-projects','.main-views','.workspace-search','.workspace-controls','.workspace-actions',
      '.topbar button','.chat-divider','.board-resizer','.canvas-quick-tools','.canvas-tool-dock','.canvas-zoom-tools',
      '.connector-style-panel','.card-actions','.chat-context-tools','.canvas-history-tools','.canvas-tool-lock','.workspace-empty button'];
    if(!canvas && board)blocked.push('.board-toolbar','.board-scroll','.board-list');
    if(!canvas && !board && chat)blocked.push('.agent-chat-header','.agent-chat-transcript','.agent-chat-compose');
    if(n&&!modal){
      if(n.left<0||n.bottom>innerHeight||n.top<0||n.right>innerWidth)issues.push('window');
      if(canvas && n.right>canvas.right)issues.push('canvas-right');
      if(board && canvas && n.right>board.left)issues.push('board');
      if(chat && (canvas||board) && n.right>chat.left)issues.push('chat');
      for(const sel of blocked)for(const el of all(sel)){
        const r=el.getBoundingClientRect();
        const dx=Math.min(r.right,n.right)-Math.max(r.left,n.left);
        const dy=Math.min(r.bottom,n.bottom)-Math.max(r.top,n.top);
        if(dx>0&&dy>0){
          issues.push(sel);
          collisions.push([sel,dx,dy,r.toJSON()]);
        }
      }
    }
    const children=detail&&nav?all('.project-nav button').map(el=>{
      const b=el.getBoundingClientRect(),list=el.closest('.project-nav-list')?.getBoundingClientRect();
      const inside=(r:DOMRect)=>b.left>=r.left-.01&&b.right<=r.right+.01&&b.top>=r.top-.01&&b.bottom<=r.bottom+.01;
      const visible=!!n&&inside(n)&&(!list||inside(list));
      const hits=[4,b.width/2,b.width-4].flatMap(x=>[4,b.height/2,b.height-4].map(y=>el.contains(document.elementFromPoint(b.left+x,b.top+y)))).filter(Boolean).length;
      return {label:el.getAttribute('aria-label')||el.innerText,project:!!list,visible,hits,box:b.toJSON(),
        font:getComputedStyle(el).fontSize,overflow:el.scrollWidth-el.clientWidth,focused:el===document.activeElement};
    }):[];
    const packed=(b?:DOMRect)=>b?[b.left,b.top,b.right,b.bottom]:null;
    return {time:performance.now(),size:[innerWidth,innerHeight],canvas:packed(canvas),board:packed(board),chat:packed(chat),nav:packed(n),
      pinned:!!one('.nav-heading [aria-pressed=true]'),modal,allocation:nav?.dataset.labSpace,conflict:nav?.dataset.labConflict,host:nav?.dataset.labHost,
      issues:[...new Set(issues)],collisions,railHits,children,navScroll:nav?[nav.scrollTop,nav.scrollHeight,nav.clientHeight,nav.scrollWidth,nav.clientWidth]:null,
      boardScroll:packed(rect('.board-scroll')),transcript:packed(rect('.agent-chat-transcript')),
      list:packed(rect('.project-nav-list')),panel:packed(rect('.connector-style-panel')),bar:packed(rect('.topbar')),
      focus:document.activeElement?.className};
  }
  w.spaceNow=()=>measure(true);
  w.spaceFrames=()=>frames.splice(0);
  function tick(){frames.push(measure());requestAnimationFrame(tick)}
  requestAnimationFrame(tick);
}

export function invalidFrames(frames:any[]){
  return frames.filter(f=>f.issues.length || f.allocation==='no-fit'||f.railHits.some((h:any)=>h.misses.length))
    .map(f=>[f.time,f.issues,f.conflict,f.railHits.flatMap((h:any)=>h.misses)]);
}
