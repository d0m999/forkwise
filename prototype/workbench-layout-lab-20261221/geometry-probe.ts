/** Independent CSS-pixel samples. No app geometry helpers or DOM writes. */
function measureCard(node:HTMLElement,t:HTMLElement){
  const id=node.dataset.id, card=node.querySelector('.thought-card')!.getBoundingClientRect();
  const z=new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform).a;
  const css=getComputedStyle(t),box=t.getBoundingClientRect();
  const band={left:box.left+parseFloat(css.paddingLeft)*z,right:box.right-parseFloat(css.paddingRight)*z,
    top:box.top+parseFloat(css.paddingTop)*z,bottom:box.bottom-parseFloat(css.paddingBottom)*z};
  const describe=(el:Element|null)=>el?.closest('.project-nav,.card-actions,.canvas-tool-dock,.chat-context-tools,.canvas-quick-tools,.history-notice')?.className||el?.getAttribute('class')||el?.tagName||'outside';
  const center=(r:DOMRect)=>({x:r.left+r.width/2,y:r.top+r.height/2});
  const mid=center(card),p={x:(band.left+band.right)/2,y:band.bottom-2};
  const hit=document.elementFromPoint(p.x,p.y);
  const range=new Range();range.selectNodeContents(t);
  const text=t instanceof HTMLTextAreaElement?[]:[...range.getClientRects()].filter(r=>r.width&&r.height);
  const entries=[...document.querySelectorAll<HTMLElement>('.connector-entry[data-direct-entry=true]')].filter(e=>e.dataset.connectorItem===id).map(e=>{
    const r=e.getBoundingClientRect(),c=center(r),side=e.dataset.connectorSide!;
    const x=side==='left'?card.left-10*z:side==='right'?card.right+10*z:mid.x;
    const y=side==='top'?card.top-10*z:side==='bottom'?card.bottom+10*z:mid.y;
    const left=Math.max(r.left,band.left),top=Math.max(r.top,band.top),right=Math.min(r.right,band.right),bottom=Math.min(r.bottom,band.bottom);
    const at=document.elementFromPoint(c.x,c.y);
    return {side,c,box:[r.left,r.top,r.right,r.bottom],error:Math.max(Math.abs(c.x-x),Math.abs(c.y-y)),
      overlap:left<right&&top<bottom?{left,top,right,bottom,hit:describe(document.elementFromPoint((left+right)/2,(top+bottom)/2))}:null,
      textOverlap:text.some(b=>b.left<r.right&&b.right>r.left&&b.top<r.bottom&&b.bottom>r.top),
      blocked:e.contains(at)?null:describe(at)};
  });
  const handles=[...node.querySelectorAll<HTMLElement>('.card-resize')].map(e=>{
    const c=center(e.getBoundingClientRect()),at=document.elementFromPoint(c.x,c.y);
    return {dir:e.className,blocked:e.contains(at)?null:describe(at)};
  });
  return {id,z,card:[card.left,card.top,card.width,card.height],band,p,point:t.contains(hit)?null:describe(hit),
    disabled:t.matches(':disabled'),selected:node.matches('.selected'),edit:t.matches('textarea'),entries,handles};
}
