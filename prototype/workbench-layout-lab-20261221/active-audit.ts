function auditPopup(kind:'quick'|'card') {
  const menu=document.querySelector<HTMLElement>(kind==='card'?'.card-popup':'.canvas-snapshot-menu')!;
  const anchor=document.querySelector<HTMLElement>(kind==='card'?'.card-actions [aria-expanded="true"]':'.canvas-quick-tools [aria-expanded="true"]')!;
  const canvas=document.querySelector('.canvas')!.getBoundingClientRect();
  const m=menu.getBoundingClientRect();
  const visible=(el:Element)=>el.checkVisibility({visibilityProperty:true,opacityProperty:true});
  const overlap=(r:DOMRect)=>Math.min(m.right,r.right)-Math.max(m.left,r.left)>.51&&Math.min(m.bottom,r.bottom)-Math.max(m.top,r.top)>.51;
  const nine=(el:Element)=>{
    const b=el.getBoundingClientRect();
    return [b.left+4,b.left+b.width/2,b.right-4].flatMap(x=>[b.top+4,b.top+b.height/2,b.bottom-4]
      .map(y=>el.contains(document.elementFromPoint(x,y)))).filter(Boolean).length;
  };
  const blockers=[...document.querySelectorAll('.project-nav,.chat-divider,.board-resizer,.topbar,.react-flow__node.selected .thought-card,.connector-entry[data-direct-entry],.canvas-quick-tools,.card-actions,.chat-context-tools,.canvas-zoom-tools,.save-state,.canvas-tool-lock,.react-flow__attribution')]
    .filter(t=>!menu.contains(t)&&visible(t)&&overlap(t.getBoundingClientRect())).map(t=>t.getAttribute('class'));
  const buttons=[...menu.querySelectorAll('button')].filter(visible).map(t=>({label:t.getAttribute('aria-label')||t.textContent,nine:nine(t),disabled:t.disabled}));
  const outside=m.left<canvas.left-.51||m.right>canvas.right+.51||m.top<canvas.top-.51||m.bottom>canvas.bottom+.51;
  return {box:m.toJSON(),canvas:canvas.toJSON(),outside,blockers,anchor:anchor?nine(anchor):0,buttons,visible:visible(menu),
    owner:document.querySelector('[data-lab-current]')?.closest<HTMLElement>('.react-flow__node')?.dataset.id,
    selected:document.querySelector<HTMLElement>('.react-flow__node.selected')?.dataset.id,
    ok:!!anchor&&nine(anchor)===9&&!outside&&!blockers.length&&visible(menu)&&buttons.length>0&&buttons.every(b=>b.nine===9)};
}
