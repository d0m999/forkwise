// 独立于定位器，以实际渲染矩形观察无指针命中的浮层。
export function watchLayers(){
 const rows:unknown[]=[];
 const visible=(el:Element)=>el.checkVisibility({opacityProperty:true,visibilityProperty:true}) &&
   el.getBoundingClientRect().width>0 && el.getBoundingClientRect().height>0;
 const nodes=(s:string)=>[...document.querySelectorAll<HTMLElement>(s)].filter(visible);
 function capture(){
  const notices=nodes('.history-notice');
  const title=nodes('.thought-card .title-button')[0];
  if(notices.length&&title?.textContent?.includes('第二行')){
   const range=new Range();range.selectNodeContents(title);
   const lines=[...range.getClientRects()].filter(b=>b.width&&b.height);
   const panels=[...notices,...nodes('.canvas-tool-hint')];
   const blocks=['.project-nav','.topbar','.chat-divider','.canvas-tool-dock','.canvas-quick-tools','.canvas-zoom-tools',
    '.card-actions','.chat-context-tools','.connector-style-panel','.save-state','.react-flow__attribution','.card-resize',
    '.move-handle','.body-button','.connector-entry','.card-visible-tags','.card-attachments','.canvas-tool-lock','.canvas-tool-feedback']
    .flatMap(key=>nodes(key).map(el=>({key,box:el.getBoundingClientRect()})));
   const pane=document.querySelector('.canvas')!.getBoundingClientRect();
   const layers=panels.map((el,i)=>{
    const b=el.getBoundingClientRect();
    const intersect=(r:DOMRect)=>Math.min(r.right,b.right)>Math.max(r.left,b.left)&&Math.min(r.bottom,b.bottom)>Math.max(r.top,b.top);
    const conflicts=[...blocks.filter(o=>intersect(o.box)).map(o=>o.key),
     ...lines.flatMap((l,n)=>intersect(l)?['line'+n]:[]),
     ...panels.slice(i+1).filter(o=>intersect(o.getBoundingClientRect())).map(o=>'other-layer')];
    if(b.left<pane.left||b.top<pane.top||b.right>pane.right||b.bottom>pane.bottom)conflicts.push('outside');
    if(el.scrollWidth>el.clientWidth||el.scrollHeight>el.clientHeight)conflicts.push('clipped');
    if(getComputedStyle(el).pointerEvents!=='none')conflicts.push('interactive');
    return {kind:i?'hint':'notice',text:el.innerText,box:b.toJSON(),decision:el.dataset.labPlacement,debug:el.dataset.labNoFit,conflicts};
   });
   rows.push({lines:lines.map(l=>l.toJSON()),layers,frame:performance.now()});
  }
  id=requestAnimationFrame(capture);
 }
 let id=requestAnimationFrame(capture);
 (window as any).endLayers=()=>{cancelAnimationFrame(id);return rows};
}
