'use strict';
(()=>{
const $=id=>document.getElementById(id),clone=x=>JSON.parse(JSON.stringify(x)),KEY='forkwise.open-canvas.20261011.v1';
const icons={settings:'<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2" fill="currentColor"/><circle cx="16" cy="12" r="2" fill="currentColor"/><circle cx="10" cy="18" r="2" fill="currentColor"/>',plus:'<path d="M12 5v14M5 12h14"/>',search:'<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',sidebar:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',folder:'<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',branch:'<path d="M6 3v12"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',select:'<path d="m4 3 7.07 17 2.51-6.42L20 11.07 4 3z"/>',pan:'<path d="M18 11V7a2 2 0 0 0-4 0v4M14 10V5a2 2 0 0 0-4 0v6M10 10.5V7a2 2 0 0 0-4 0v9a6 6 0 0 0 6 6h2a6 6 0 0 0 6-6v-3a2 2 0 0 0-4 0"/>',card:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18m-12 5h6m-6 3h4"/>',text:'<path d="M4 7V4h16v3M9 20h6M12 4v16"/>',shape:'<rect x="4" y="4" width="16" height="16" rx="2"/>',line:'<path d="M4 20 20 4m-9 0h9v9"/>',pen:'<path d="m16 3 5 5L8 21H3v-5L16 3Zm-2 2 5 5"/>',image:'<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',frame:'<path d="M4 2v20M20 2v20M2 4h20M2 20h20"/>',undo:'<path d="M3 10h11a7 7 0 0 1 0 14M3 10l6-6M3 10l6 6" transform="translate(0,-3)"/>',redo:'<path d="M21 10H10a7 7 0 0 0 0 14M21 10l-6-6M21 10l-6 6" transform="translate(0,-3)"/>',minus:'<path d="M5 12h14"/>',help:'<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3m.08 4h.01"/>',download:'<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',edit:'<path d="m16 3 5 5L8 21H3v-5L16 3Zm-2 2 5 5"/>',trash:'<path d="M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6M14 10v6"/>',close:'<path d="m6 6 12 12M6 18 18 6"/>',check:'<path d="m20 6-11 11-5-5"/>',file:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6"/>',circle:'<circle cx="12" cy="12" r="9"/>',diamond:'<path d="m12 2 10 10-10 10L2 12 12 2Z"/>',triangle:'<path d="M12 3 2 21h20L12 3Z"/>',highlighter:'<path d="m9 11-6 6v3h9l3-3M22 12l-4 4L8 6l4-4 10 10ZM3 20h7"/>',sparkles:'<path d="m12 3 2.7 6.3L21 12l-6.3 2.7L12 21l-2.7-6.3L3 12l6.3-2.7L12 3Z"/>',chevronDown:'<path d="m6 9 6 6 6-6"/>',arrowLeft:'<path d="M19 12H5m7-7-7 7 7 7"/>',arrowRight:'<path d="M5 12h14m-7-7 7 7-7 7"/>',tag:'<path d="M20 13 13 20a2 2 0 0 1-3 0L2 12V2h10l8 8a2 2 0 0 1 0 3Z"/><circle cx="7" cy="7" r="1"/>',expand:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',bold:'<path d="M6 12h8a4 4 0 0 1 0 8H6V4h7a4 4 0 0 1 0 8"/>',copy:'<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'};
const aliases={'file-text':'file','x':'close','maximize-2':'expand','minimize-2':'expand','panel-right-close':'close','arrow-up-right':'line','history':'undo','chevron-down':'chevronDown','chevron-left':'arrowLeft','chevron-right':'arrowRight','lock-keyhole':'file','link':'line'};const icon=name=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[aliases[name]||name]||icons.more}</svg>`;
const uid=()=>crypto.randomUUID(),escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function seed(){return {version:1,current:'demo-intc',projects:[{id:'demo-intc',name:'INTC · 重新认识转型',nodes:[
{id:'frame-1',type:'frame',x:50,y:172,w:730,h:470,title:'01  拆开问题，先看清楚',color:'#e4e9e1'},
{id:'card-1',type:'card',x:78,y:220,w:300,h:178,title:'先把“大问题”拆开',body:'业务改善、制造进展与估值，是三个不同的问题。\n\n不要急着得出结论。把已知、未知，以及需要继续阅读的内容，分别放在画布上。',bodyHtml:'<p>业务改善、制造进展与估值，是三个不同的问题。</p><p>不要急着得出结论。把已知、未知，以及需要继续阅读的内容，分别放在画布上。</p><h2>这次想弄清楚什么？</h2><ul><li>哪些信息描述进展，哪些只是预期？</li><li>什么变化会让我重新考虑自己的看法？</li><li>还缺哪些材料？</li></ul><p>此画布全部为交互演示内容，不包含真实投资结论。</p>',tags:['tag-1'],color:'#fff0de',parentId:'frame-1'},
{id:'card-2',type:'card',x:437,y:258,w:300,h:192,title:'把进展与预期分开',body:'读一份材料时，先记录它实际说了什么。\n\n“已经发生”与“未来可能”，值得分开写。也留一点空白，记录尚未回答的问题。',tags:['tag-2','tag-3'],color:'#eaf0e9',parentId:'frame-1'},
{id:'card-3',type:'card',x:121,y:458,w:315,h:149,title:'下一次阅读，带着这些问题',body:'需求从哪里来？\n哪些里程碑可以被实际观察？\n投入与产出之间有多长时间差？',tags:['tag-3'],color:'#ffffff',parentId:'frame-1'},
{id:'note-1',type:'text',x:840,y:180,w:280,h:70,html:'给不同的可能性<br><b>都留一个位置。</b>',title:'给不同的可能性\n都留一个位置。',fontSize:24,color:'#623C2A'},
{id:'card-4',type:'card',x:858,y:317,w:290,h:187,title:'我的工作笔记',body:'把想到的先写下来。\n\n普通连线只代表我赋予它的联系，不需要先选一种推理角色。',tags:['tag-4'],color:'#f4eee6'},
{id:'shape-1',type:'shape',shape:'ellipse',x:893,y:566,w:201,h:77,title:'保持问题开放',color:'#fff0de'}],edges:[{id:'line-1',from:'card-1',to:'card-2',start:{x:378,y:310},end:{x:437,y:345},style:'straight',label:'继续拆解'},{id:'line-2',from:'card-2',to:'card-4',start:{x:737,y:353},end:{x:858,y:410},style:'curve',label:'记录自己的想法'}],tags:[{id:'tag-1',name:'研究问题',color:'#ece9df'},{id:'tag-2',name:'阅读笔记',color:'#e5eddf'},{id:'tag-3',name:'待补充',color:'#f8e7d3'},{id:'tag-4',name:'我的想法',color:'#e6eaf0'}]}, {id:'scratch',name:'随手记',nodes:[],edges:[],tags:[]}]};}
const isolated=new URLSearchParams(location.search).has('isolated')||new URLSearchParams(location.search).has('video-demo')||new URLSearchParams(location.search).has('agent-demo');let data,loadError=false,unreadableRaw=null;try{const raw=isolated?null:localStorage.getItem(KEY);data=raw?JSON.parse(raw):seed();if(!Array.isArray(data.projects)||!data.projects.length)throw Error()}catch{try{unreadableRaw=localStorage.getItem(KEY)}catch{}data=seed();loadError=true}
const histories={},state={selected:[],tool:'select',viewport:{x:0,y:0,zoom:1},snap:true},views={};
function project(){return data.projects.find(p=>p.id===data.current)||data.projects[0]}
function history(){return histories[project().id]??=( {past:[],future:[]})}
let savingProblem='', lastSaveToast=0;
function saveBanner(message) {
  savingProblem=message;
  const banner=$('saveBanner');if(!banner)return;
  banner.hidden=!message;banner.querySelector('[data-save-message]').textContent=message;
  $('saveStatus').dataset.error=String(!!message);
  document.dispatchEvent(new CustomEvent('fwsavestate',{detail:{ok:!message,message}}));
}
function save() {
  if(isolated){$('saveStatus').textContent='隔离演示 · 仅本次会话';return true;}
  if(loadError){saveBanner('原存档无法读取，当前编辑未覆盖它。请先下载备份。');$('saveStatus').textContent='存档受保护';return false;}
  try { localStorage.setItem(KEY,JSON.stringify(data));$('saveStatus').textContent='画布已保存在此浏览器';saveBanner('');return true; }
  catch(error){$('saveStatus').textContent='未能保存';saveBanner('修改仍在当前页面，尚未写入浏览器。可重试或导出备份。');if(Date.now()-lastSaveToast>10000){lastSaveToast=Date.now();toast('保存未完成，请不要关闭页面');}return false;}
}
function commit(label,before){if(JSON.stringify(before)===JSON.stringify(project())){render();return}const h=history();h.past.push({label,before:clone(before),after:clone(project())});if(h.past.length>80)h.past.shift();h.future=[];save();render()}
function transact(label,fn){window.FWPanels?.flush?.();const before=clone(project());fn(project());commit(label,before)}
function restore(p){const i=data.projects.findIndex(x=>x.id===p.id);data.projects[i]=clone(p);state.selected=state.selected.filter(id=>p.nodes.some(n=>n.id===id)||p.edges.some(n=>n.id===id));save();render()}
function undo(){closePopover();FWCanvas?.finishEdit?.();FWPanels?.flush?.();const h=history(),entry=h.past.pop();if(!entry)return;h.future.push(entry);restore(entry.before);toast('已撤销：'+entry.label)}
function redo(){closePopover();FWCanvas?.finishEdit?.();FWPanels?.flush?.();const h=history(),entry=h.future.pop();if(!entry)return;h.past.push(entry);restore(entry.after);toast('已重做：'+entry.label)}
function select(ids){if(JSON.stringify(ids)!==JSON.stringify(state.selected))state.suppressRaise=false;state.selected=[...ids];render();FWPanels?.followSelection?.()}
function updateZoomReadout(){
  const button=$('zoomValue');
  const percent=Math.round(state.viewport.zoom*100)+'%';
  button.textContent=percent;
  button.setAttribute('aria-label',`当前 ${percent}，恢复至 100%`);
}
/* 项目标签层：MRU 顺序、状态点、移出标签条、项目切换器、回收站。 */
const TRASH_DAYS=30;
function projUi(){
  const ui=data.ui||(data.ui={});
  if(!Array.isArray(ui.order))ui.order=data.projects.map(p=>p.id);
  ui.order=ui.order.filter(id=>data.projects.some(p=>p.id===id));
  for(const item of data.projects)if(!ui.order.includes(item.id))ui.order.push(item.id);
  if(ui.orderMode!=='manual')ui.orderMode='mru';
  if(!Array.isArray(ui.hidden))ui.hidden=[];
  ui.hidden=ui.hidden.filter(id=>data.projects.some(p=>p.id===id));
  if(!ui.lastUsed||typeof ui.lastUsed!=='object')ui.lastUsed={};
  if(!Array.isArray(data.trash))data.trash=[];
  const cutoff=Date.now()-TRASH_DAYS*864e5;
  for(let i=data.trash.length-1;i>=0;i--){const entry=data.trash[i],at=Date.parse(entry&&entry.deletedAt);if(!Number.isFinite(at)||at<cutoff)data.trash.splice(i,1)}
  return ui;
}
const projStatus=()=>(window.FWAgent&&window.FWAgent.projectStatus)?window.FWAgent.projectStatus():{};
function projRank(id){const status=projStatus()[id];if(!status)return 0;if(status.approval)return 1;if(status.failure)return 2;if(status.generating)return 3;if(status.unread)return 4;return 0}
function statusMark(id){
  const status=projStatus()[id]||{},rank=projRank(id);
  if(rank===1)return `<span class="agent-project-badge" aria-label="${status.approval} 项待审批">${status.approval}</span>`;
  if(rank===2)return '<span class="ptab-dot ptab-dot-failed" aria-label="有会话失败"></span>';
  if(rank===3)return '<span class="ptab-dot ptab-dot-busy" aria-label="生成中"></span>';
  if(rank===4)return '<span class="ptab-dot ptab-dot-done" aria-label="有新成果"></span>';
  return '';
}
function visibleTabIds(){const ui=projUi();return ui.order.filter(id=>!ui.hidden.includes(id))}
function projectKey(){const ui=projUi();return JSON.stringify([data.current,ui.order,ui.hidden,ui.orderMode,projStatus()])}
let tabsResizeBound=false;
function singleChip(id){
  const target=data.projects.find(item=>item.id===id),ui=projUi();
  const chip=document.createElement('button');
  chip.type='button';chip.className='ptab-single';chip.dataset.project=id;
  chip.setAttribute('aria-haspopup','dialog');chip.setAttribute('aria-expanded','false');
  chip.setAttribute('aria-label','切换项目：'+(target?target.name:''));
  chip.innerHTML=`<span class="ptab-name">${escape(target?target.name:'')}</span>${statusMark(id)}${ui.hidden.length?`<span class="ptab-count">+${ui.hidden.length}</span>`:''}<span class="ptab-caret" aria-hidden="true">▾</span>`;
  chip.onclick=()=>openSwitcher(chip);
  return chip;
}
function tabSlot(id,currentId){
  const target=data.projects.find(item=>item.id===id),slot=document.createElement('div');
  slot.className='ptab-slot';slot.dataset.projectId=id;
  const tab=document.createElement('button');
  tab.type='button';tab.dataset.project=id;tab.className=id===currentId?'active':'';
  tab.setAttribute('aria-label','切换到 '+target.name);
  tab.innerHTML=`${statusMark(id)}<span class="ptab-name">${escape(target.name)}</span>`;
  tab.onclick=()=>switchProject(id);
  const close=document.createElement('button');
  close.type='button';close.className='ptab-close';close.tabIndex=-1;
  close.setAttribute('aria-label','把 '+target.name+' 移出标签条');
  close.textContent='×';
  close.onclick=event=>{event.stopPropagation();hideTab(id)};
  slot.append(tab,close);
  bindTabDrag(slot,id);
  return slot;
}
function renderProjectTabs(currentId){
  const host=$('projects'),ids=visibleTabIds(),focusId=document.activeElement&&document.activeElement.dataset?document.activeElement.dataset.project:null;
  host.replaceChildren();
  if(innerWidth<=520||ids.length<=1){host.append(singleChip(ids[0]||currentId));return}
  const slots=ids.map(id=>tabSlot(id,currentId));
  for(const slot of slots)host.append(slot);
  const overflow=document.createElement('button');
  overflow.type='button';overflow.className='ptab-overflow';overflow.hidden=true;
  overflow.onclick=()=>openSwitcher(overflow);
  host.append(overflow);
  let dropped=0;
  for(const slot of [...slots].reverse()){
    if(host.scrollWidth<=host.clientWidth+1)break;
    if(slot.dataset.projectId===currentId||slot.hidden)continue;
    slot.hidden=true;dropped+=1;
  }
  if(dropped){overflow.hidden=false;overflow.textContent='» '+dropped;overflow.setAttribute('aria-label','还有 '+dropped+' 个项目，打开项目切换器')}
  if(focusId&&!document.activeElement.dataset.project){const again=host.querySelector(`[data-project="${focusId}"]`);if(again)again.focus({preventScroll:true})}
  if(!tabsResizeBound){tabsResizeBound=true;let frame=0;window.addEventListener('resize',()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>renderProjectTabs(data.current))})}
}
function bindTabDrag(slot,id){
  slot.addEventListener('pointerdown',event=>{
    if(event.button!==0||event.target.closest('.ptab-close'))return;
    const startX=event.clientX;
    let active=false;
    const slots=()=>[...$('projects').querySelectorAll('.ptab-slot')].filter(item=>!item.hidden);
    const clear=()=>slots().forEach(item=>item.classList.remove('drop-before','drop-after'));
    const move=ev=>{
      if(!active){if(Math.abs(ev.clientX-startX)<5)return;active=true;slot.classList.add('is-dragging')}
      ev.preventDefault();
      clear();
      const others=slots().filter(item=>item!==slot);
      let target=null,before=true;
      for(const other of others){
        const box=other.getBoundingClientRect();
        if(ev.clientX<box.left+box.width/2){target=other;before=true;break}
        target=other;before=false;
      }
      if(target)target.classList.add(before?'drop-before':'drop-after');
    };
    const finish=()=>{
      document.removeEventListener('pointermove',move,true);
      document.removeEventListener('pointerup',finish,true);
      document.removeEventListener('pointercancel',finish,true);
      slot.classList.remove('is-dragging');
      if(!active)return;
      const marked=slots().find(item=>item.classList.contains('drop-before')||item.classList.contains('drop-after'));
      const after=!!marked&&marked.classList.contains('drop-after');
      clear();
      const guard=ev=>{ev.stopPropagation();ev.preventDefault()};
      slot.addEventListener('click',guard,{capture:true,once:true});
      if(!marked||marked.dataset.projectId===id)return;
      const ui=projUi(),order=visibleTabIds().filter(item=>item!==id),at=order.indexOf(marked.dataset.projectId);
      order.splice(after?at+1:at,0,id);
      ui.order=[...order,...ui.order.filter(item=>!order.includes(item))];
      ui.orderMode='manual';
      renderedProjects='';save();render();
      toast('已固定为手动排序');
    };
    document.addEventListener('pointermove',move,true);
    document.addEventListener('pointerup',finish,true);
    document.addEventListener('pointercancel',finish,true);
  });
}
function hideTab(id){
  const ui=projUi(),target=data.projects.find(item=>item.id===id);
  if(!target)return;
  if(visibleTabIds().length<=1){toast('至少保留一个标签');return}
  if(id===data.current){const next=visibleTabIds().find(item=>item!==id);if(next)switchProject(next)}
  projUi().hidden.push(id);
  renderedProjects='';save();render();
  toast('已移出标签条 · 项目仍在切换器',{label:'撤销',run:()=>pinTab(id)});
}
function pinTab(id){const ui=projUi();ui.hidden=ui.hidden.filter(item=>item!==id);renderedProjects='';save();render()}
function trashProject(id){
  const target=data.projects.find(item=>item.id===id);
  if(!target)return;
  dialog({title:'移到回收站？',text:`「${target.name}」会移入回收站，30 天后清除；期间可随时恢复。`,confirm:'移到回收站',onConfirm:()=>{
    const ui=projUi();
    data.trash.push({project:clone(target),deletedAt:new Date().toISOString()});
    data.projects=data.projects.filter(item=>item.id!==id);
    ui.order=ui.order.filter(item=>item!==id);ui.hidden=ui.hidden.filter(item=>item!==id);delete ui.lastUsed[id];
    if(!data.projects.length){
      const fresh={id:uid(),name:'未命名项目',nodes:[],edges:[],tags:[]};
      data.projects.push(fresh);const order=projUi().order;if(!order.includes(fresh.id))order.push(fresh.id);
      data.current=fresh.id;state.selected=[];state.viewport={x:0,y:0,zoom:1};
    }else if(id===data.current){
      data.current=visibleTabIds()[0]||data.projects[0].id;
      state.selected=[];state.viewport=views[data.current]||{x:0,y:0,zoom:1};
    }
    renderedProjects='';save();render();
    toast('已移到回收站 · 30 天内可恢复',{label:'恢复',run:()=>restoreTrash(data.trash.length-1)});
  }});
}
function restoreTrash(index){
  const entry=data.trash&&data.trash[index];
  if(!entry)return;
  data.trash.splice(index,1);
  const restored=clone(entry.project);
  if(data.projects.some(item=>item.id===restored.id))restored.id=uid();
  data.projects.push(restored);
  const ui=projUi();
  const rest=ui.order.filter(item=>item!==restored.id);ui.order=ui.orderMode==='manual'?[...rest,restored.id]:[restored.id,...rest];
  ui.hidden=ui.hidden.filter(item=>item!==restored.id);
  data.current=restored.id;state.selected=[];state.viewport={x:0,y:0,zoom:1};
  renderedProjects='';save();render();toast('已恢复「'+restored.name+'」');
}
function purgeTrash(index){
  const entry=data.trash&&data.trash[index];
  if(!entry)return;
  dialog({title:'永久删除？',text:`「${entry.project.name}」将无法恢复。`,confirm:'永久删除',onConfirm:()=>{data.trash.splice(index,1);save();openSwitcher($('projects').querySelector('.ptab-single,.ptab-overflow'));}});
}
function swRow(id,actions,always){
  const target=data.projects.find(item=>item.id===id),status=projStatus()[id]||{},cards=target.nodes.filter(node=>node.type==='card').length;
  return `<div class="fw-switcher-row${id===data.current?' is-current':''}" role="option" tabindex="0" aria-selected="${id===data.current}" data-pick="${escape(id)}">
    ${statusMark(id)}
    <span class="fw-switcher-name">${escape(target.name)}</span>
    <span class="fw-switcher-meta">${cards} 张卡</span>
    <span class="fw-switcher-actions${always?' is-always':''}">${actions||''}</span>
  </div>`;
}
function openSwitcher(anchor){
  closePopover();popoverAnchor=anchor;
  if(anchor&&anchor.hasAttribute('aria-expanded'))anchor.setAttribute('aria-expanded','true');
  const el=document.createElement('div');
  el.className='popover fw-switcher';
  el.setAttribute('role','dialog');el.setAttribute('aria-label','项目切换器');
  el.innerHTML='<div class="fw-switcher-search"><input type="search" placeholder="搜索项目名…" aria-label="搜索项目" autocomplete="off" spellcheck="false"></div><div class="fw-switcher-body" role="listbox" aria-label="项目列表"></div><div class="fw-switcher-foot"><button type="button" data-switcher-new>'+icon('plus')+'<span>新建项目</span></button><button type="button" data-switcher-close>关闭</button><kbd>⌘⇧P</kbd></div>';
  $('popoverHost').append(el);
  if(innerWidth<=520)el.classList.add('is-sheet');
  else{
    const box=anchor?anchor.getBoundingClientRect():{left:12,bottom:76};
    el.style.left=Math.max(12,Math.min(box.left,innerWidth-434))+'px';
    el.style.top=Math.max(76,box.bottom+8)+'px';
  }
  const input=el.querySelector('input'),body=el.querySelector('.fw-switcher-body');
  const pick=id=>{
    closePopover();
    const ui=projUi();ui.hidden=ui.hidden.filter(item=>item!==id);
    if(id===data.current){renderedProjects='';save();render();return}
    switchProject(id);
  };
  const paint=()=>{
    const query=input.value.trim().toLowerCase(),ui=projUi();
    const named=id=>{const target=data.projects.find(item=>item.id===id);return target?target.name:''};
    const hit=id=>!query||named(id).toLowerCase().includes(query);
    const visible=visibleTabIds().filter(hit),status=projStatus();
    const pending=visible.filter(id=>{const state=status[id];return state&&(state.approval||state.failure||state.generating)});
    const rest=visible.filter(id=>!pending.includes(id));
    const hidden=ui.hidden.filter(hit);
    const trash=(data.trash||[]).map((entry,index)=>({entry,index})).filter(item=>!query||item.entry.project.name.toLowerCase().includes(query));
    let html='';
    const rowActions=id=>`<button type="button" data-rename="${escape(id)}" aria-label="重命名">${icon('edit')}</button><button type="button" data-hide="${escape(id)}" aria-label="移出标签条">${icon('close')}</button><button type="button" data-trash="${escape(id)}" aria-label="移到回收站">${icon('trash')}</button>`;
    if(pending.length)html+='<div class="fw-switcher-group">待处理</div>'+pending.map(id=>swRow(id,rowActions(id))).join('');
    if(rest.length)html+='<div class="fw-switcher-group">最近使用</div>'+rest.map(id=>swRow(id,rowActions(id))).join('');
    if(hidden.length)html+='<div class="fw-switcher-group">已移出标签条</div>'+hidden.map(id=>swRow(id,`<button type="button" data-pin="${escape(id)}" aria-label="钉回标签条">${icon('plus')}</button><button type="button" data-trash="${escape(id)}" aria-label="移到回收站">${icon('trash')}</button>`,true)).join('');
    if(trash.length)html+='<div class="fw-switcher-group">回收站 · 30 天后清除</div>'+trash.map(item=>`<div class="fw-switcher-row is-muted" role="option" tabindex="0" aria-selected="false" data-restore="${item.index}"><span class="fw-switcher-name">${escape(item.entry.project.name)}</span><span class="fw-switcher-meta">剩余 ${Math.max(0,TRASH_DAYS-Math.floor((Date.now()-Date.parse(item.entry.deletedAt))/864e5))} 天</span><span class="fw-switcher-actions"><button type="button" data-restore="${item.index}">恢复</button><button type="button" data-purge="${item.index}" aria-label="永久删除">${icon('trash')}</button></span></div>`).join('');
    if(!html)html='<div class="fw-switcher-empty">没有匹配的项目</div>';
    body.innerHTML=html;
  };
  const rows=()=>[...body.querySelectorAll('.fw-switcher-row')];
  paint();
  input.oninput=paint;
  input.onkeydown=event=>{
    if(event.isComposing)return;
    if(event.key==='Escape'){event.preventDefault();closePopover(true);return}
    if(event.key==='ArrowDown'){event.preventDefault();rows()[0]?.focus();return}
    if(event.key==='Enter'){const first=rows()[0];if(first&&first.dataset.pick)pick(first.dataset.pick);return}
  };
  body.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(button){
      event.stopPropagation();
      if(button.dataset.rename!==undefined){const target=data.projects.find(item=>item.id===button.dataset.rename);dialog({title:'重命名项目',input:'项目名称',value:target.name,onConfirm:name=>{transact('重命名项目',item=>item.name=name);closePopover();openSwitcher(anchor)}});return}
      if(button.dataset.hide!==undefined){hideTab(button.dataset.hide);pinAnchor(anchor);return}
      if(button.dataset.pin!==undefined){pinTab(button.dataset.pin);openSwitcher(anchor);return}
      if(button.dataset.trash!==undefined){trashProject(button.dataset.trash);closePopover();return}
      if(button.dataset.restore!==undefined){restoreTrash(+button.dataset.restore);openSwitcher(anchor);return}
      if(button.dataset.purge!==undefined){purgeTrash(+button.dataset.purge);return}
      return;
    }
    const row=event.target.closest('[data-pick],[data-restore]');
    if(!row)return;
    if(row.dataset.pick)pick(row.dataset.pick);
    else restoreTrash(+row.dataset.restore);
  });
  body.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    const list=rows(),index=list.indexOf(document.activeElement);
    if(event.key==='Escape'){event.preventDefault();closePopover(true);return}
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();const next=list[(index+(event.key==='ArrowDown'?1:-1)+list.length)%list.length];next?.focus();return}
    if(event.key==='Enter'||event.key===' '){
      event.preventDefault();
      const row=document.activeElement;
      if(!row||!row.dataset)return;
      if(row.dataset.pick)pick(row.dataset.pick);
      else if(row.dataset.restore!==undefined)restoreTrash(+row.dataset.restore);
    }
  });
  el.querySelector('[data-switcher-close]').onclick=()=>closePopover(true);
  el.querySelector('[data-switcher-new]').onclick=()=>{closePopover();$('newProject').click()};
  (innerWidth<=520?el.querySelector('[data-switcher-close]'):input).focus();
}
function pinAnchor(anchor){if(anchor&&anchor.isConnected)openSwitcher(anchor)}
function refreshProjectStatus(){const key=projectKey();if(key===renderedProjects)return;renderedProjects=key;renderProjectTabs(data.current)}
let renderedProjects='';function render(){const p=project();$('projectHeading').textContent=p.name;const tabsKey=projectKey();if(tabsKey!==renderedProjects){renderedProjects=tabsKey;renderProjectTabs(p.id);window.FWAgent?.refreshIndicators?.();}$('undo').disabled=!history().past.length;$('redo').disabled=!history().future.length;updateZoomReadout();document.querySelectorAll('[data-tool]').forEach(b=>{b.classList.toggle('active',b.dataset.tool===state.tool);b.setAttribute('aria-pressed',String(b.dataset.tool===state.tool))});$('shapeMenu').classList.toggle('active',state.tool==='shape');$('penMenu').classList.toggle('active',['pen','highlighter','draw'].includes(state.tool));$('emptyHint').hidden=p.nodes.length>0;$('canvasStatus').textContent=state.selected.length?`${state.selected.length} 个对象已选中`:`${p.nodes.filter(n=>n.type==='card').length} 张卡片 · ${p.edges.length} 条连线`;window.FWAgent?.canvasChanged();window.FWCanvas?.render();window.FWPanels?.render?.()}
function switchProject(id){if(id===data.current)return;FWPanels?.flush?.();FWCanvas?.finishEdit?.();FWCanvas?.finishCrop?.(false);views[data.current]=clone(state.viewport);FWPanels?.closeEditor?.();FWPanels?.closeSearch?.();const ui=projUi();ui.lastUsed[id]=Date.now();if(ui.orderMode!=='manual'&&ui.order[0]!==id)ui.order=[id,...ui.order.filter(x=>x!==id)];data.current=id;state.selected=[];state.viewport=views[id]||{x:0,y:0,zoom:1};state.tool='select';closePopover();save();window.FWAgent?.markProjectRead?.(id);render()}
let toastTimer;function toast(text,action){
  const host=$('toast');host.textContent=text;host.hidden=false;clearTimeout(toastTimer);
  if(action){const jump=document.createElement('button');jump.type='button';jump.dataset.agentJump='';jump.textContent=action.label;jump.onclick=()=>{host.hidden=true;action.run()};host.append(' ',jump)}
  toastTimer=setTimeout(()=>{if(!host.contains(document.activeElement))host.hidden=true},action?10000:4200);
}
let popoverAnchor=null;
function closePopover(restoreFocus=false){const returnTo=popoverAnchor||document.querySelector('#objectBar [data-action=style]');$('popoverHost').innerHTML='';if(restoreFocus&&returnTo?.isConnected)returnTo.focus();popoverAnchor?.hasAttribute('aria-expanded')&&popoverAnchor.setAttribute('aria-expanded','false');popoverAnchor=null;}
function popover(anchor,items){
  closePopover();popoverAnchor=anchor;
  if(anchor.hasAttribute('aria-expanded'))anchor.setAttribute('aria-expanded','true');
  const el=document.createElement('div');el.className='popover';el.setAttribute('role','menu');
  el.innerHTML=items.map((item,i)=>item==='-'?'<hr role="separator">':`<button role="menuitem" data-i="${i}" ${item.disabled?'disabled':''} ${item.title?`title="${escape(item.title)}"`:''} class="${item.danger?'danger':''}">${icon(item.icon||'more')}<span>${escape(item.label)}</span></button>`).join('');
  $('popoverHost').append(el);const r=anchor.getBoundingClientRect();el.style.left=Math.max(12,Math.min(r.left,innerWidth-el.offsetWidth-14))+'px';el.style.top=Math.max(76,Math.min(innerHeight-el.offsetHeight-14,r.top>innerHeight/2?r.top-el.offsetHeight-10:r.bottom+8))+'px';
  el.querySelectorAll('button').forEach(button=>button.onclick=()=>{closePopover(true);items[+button.dataset.i].action();});
  el.addEventListener('keydown',event=>{if(event.isComposing)return;const buttons=[...el.querySelectorAll('button:not(:disabled)')],index=buttons.indexOf(document.activeElement);if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;buttons[next]?.focus();}});
  el.querySelector('button:not(:disabled)')?.focus();
}
function dialog({title,text,input='',value='',confirm='确定',onConfirm}){const previous=document.activeElement;const backdrop=document.createElement('div');backdrop.className='fw-dialog-backdrop';backdrop.innerHTML=`<section class="fw-dialog" role="dialog" aria-modal="true" aria-label="${escape(title)}"><h2>${escape(title)}</h2>${text?`<p>${escape(text)}</p>`:''}${input?`<label>${escape(input)}<input value="${escape(value)}" maxlength="100"></label>`:''}<div class="dialog-actions"><button data-cancel>取消</button><button class="primary" data-confirm>${escape(confirm)}</button></div></section>`;document.body.append(backdrop);function close(){backdrop.remove();previous?.focus()}backdrop.querySelector('[data-cancel]').onclick=close;backdrop.querySelector('[data-confirm]').onclick=()=>{const val=backdrop.querySelector('input')?.value.trim();if(input&&!val){backdrop.querySelector('input').focus();return}close();onConfirm?.(val)};backdrop.onkeydown=e=>{if(e.isComposing)return;if(e.key==='Escape'){e.stopPropagation();close()}if(e.key==='Enter'&&e.target.matches('input'))backdrop.querySelector('[data-confirm]').click();if(e.key==='Tab'){const a=[...backdrop.querySelectorAll('button,input')];let i=a.indexOf(document.activeElement);if((e.shiftKey&&i===0)||(!e.shiftKey&&i===a.length-1)){e.preventDefault();a[e.shiftKey?a.length-1:0].focus()}}};(backdrop.querySelector('input')||backdrop.querySelector('[data-cancel]')).focus()}
function exportFile(type){FWPanels?.flush?.();const p=project();const content=type==='json'?JSON.stringify({version:1,exportedAt:new Date().toISOString(),project:p},null,2):`# ${p.name}\n\n> 本地交互原型导出。示例内容未经查证。\n\n`+p.nodes.filter(n=>n.type==='card').map(n=>`## ${n.title||'未命名卡片'}\n\n${n.body||''}\n\n标签：${(n.tags||[]).map(id=>p.tags.find(t=>t.id===id)?.name).filter(Boolean).join('、')}\n`).join('\n')+'\n## 连线\n\n'+p.edges.map(e=>`- ${p.nodes.find(n=>n.id===e.from)?.title||'自由端'} → ${p.nodes.find(n=>n.id===e.to)?.title||'自由端'}${e.label?'：'+e.label:''}`).join('\n');const blob=new Blob([content],{type:type==='json'?'application/json':'text/markdown;charset=utf-8'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`${p.name}.${type==='json'?'json':'md'}`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);toast('已导出当前项目 '+type.toUpperCase())}
function help(){const back=document.createElement('div');back.className='fw-dialog-backdrop';back.innerHTML=`<section class="fw-dialog" role="dialog" aria-modal="true" aria-label="使用说明"><h2>给思考留一点空间</h2><p>这是独立的本地原型。内容保存在此浏览器；AI 仅演示交互，不会联网查证。溯源暂未加入。</p><div class="keygrid"><span>框选 / 加入选择</span><kbd>空白拖动 / Shift</kbd><span>移动画布</span><kbd>空格拖动 / 移动工具</kbd><span>编辑卡片正文</span><kbd>双击卡片</kbd><span>复制副本</span><kbd>Ctrl / ⌘ D</kbd><span>撤销 / 重做</span><kbd>Ctrl / ⌘ Z / Shift Z</kbd><span>搜索当前项目卡片</span><kbd>Ctrl / ⌘ K</kbd><span>删除 / 取消选择</span><kbd>Delete / Esc</kbd></div><p>图片可直接粘贴或导入。项目菜单提供 Markdown 与完整 JSON 导出，便于保留本次试用。</p><div class="dialog-actions"><button data-help-close>关闭说明</button><button class="primary" data-start-tour>重新查看引导</button></div></section>`;document.body.append(back);const close=()=>{back.remove();$('help').focus()};back.querySelector('[data-help-close]').onclick=close;back.querySelector('[data-start-tour]').onclick=()=>{back.remove();window.FWOnboarding?.start()};back.onkeydown=e=>{if(e.key==='Escape')close()};back.querySelector('button').focus()}
function setTool(tool,opts){FWCanvas.finishEdit?.();state.tool=tool;FWCanvas.setTool(tool,opts);render()}
function boot(){setupInteractionGuards();
  $('skipComposer').onclick=event=>{event.preventDefault();window.FWAgent.focusComposer()};
  const map={newProject:'plus',projectMenu:'more',undo:'undo',redo:'redo',shapeMenu:'shape',penMenu:'pen',imageUpload:'image',zoomOut:'minus',zoomIn:'plus',help:'help',viewSettings:'settings'};Object.entries(map).forEach(([id,name])=>$(id).innerHTML=icon(name));$('search').innerHTML=icon('search')+'<span>搜索卡片</span><kbd>⌘ K</kbd>';document.querySelectorAll('[data-tool]').forEach(b=>{b.innerHTML=icon(b.dataset.tool)+(b.dataset.tool==='card'?'<span>新建卡</span>':'');b.onclick=()=>setTool(b.dataset.tool)});FWCanvas.mount($('canvasEngine'));FWPanels.mount();$('search').onclick=()=>FWPanels.openSearch();$('newProject').onclick=()=>dialog({title:'新建项目',input:'项目名称',confirm:'创建',onConfirm:name=>{FWPanels.flush?.();const id=uid();data.projects.push({id,name,nodes:[],edges:[],tags:[]});const ui=projUi(),rest=ui.order.filter(x=>x!==id);ui.order=ui.orderMode==='manual'?[...rest,id]:[id,...rest];ui.hidden=ui.hidden.filter(x=>x!==id);switchProject(id)}});$('home').onclick=()=>$('projectMenu').click();$('projectMenu').onclick=()=>popover($('projectMenu'),[
  {label:window.FWAgent?.state().open?'重置对话演示':'打开对话演示',icon:'expand',action:()=>{
    $('agentDemo').click();
    window.FWAgent.focusComposer();
  }},
  {label:'打开视频演示',icon:'expand',action:()=>$('videoDemo').click()},
  '-',
  {label:'重命名项目',icon:'edit',action:()=>dialog({title:'重命名项目',input:'项目名称',value:project().name,onConfirm:name=>transact('重命名项目',p=>p.name=name)})},{label:'导出 Markdown',icon:'file',action:()=>exportFile('md')},{label:'导出完整 JSON',icon:'download',action:()=>exportFile('json')},'-',{label:'全部项目…',icon:'folder',action:()=>openSwitcher($('projectMenu'))},{label:'移出标签条',icon:'close',disabled:visibleTabIds().length<=1,action:()=>hideTab(data.current)},{label:projUi().orderMode==='manual'?'恢复自动排序':'按最近使用排序',icon:'history',action:()=>{const ui=projUi();ui.orderMode='mru';ui.order=[...data.projects].sort((a,b)=>(ui.lastUsed[b.id]||0)-(ui.lastUsed[a.id]||0)).map(p=>p.id);renderedProjects='';save();render();toast('已改为按最近使用排序')}},'-',{label:'移到回收站',icon:'trash',danger:true,action:()=>trashProject(data.current)}]);$('shapeMenu').onclick=()=>popover($('shapeMenu'),[{label:'矩形',icon:'shape',action:()=>setTool('shape',{shape:'rectangle'})},{label:'圆角矩形',icon:'shape',action:()=>setTool('shape',{shape:'rounded'})},{label:'椭圆',icon:'circle',action:()=>setTool('shape',{shape:'ellipse'})},{label:'菱形',icon:'diamond',action:()=>setTool('shape',{shape:'diamond'})},{label:'三角形',icon:'triangle',action:()=>setTool('shape',{shape:'triangle'})}]);$('penMenu').onclick=()=>popover($('penMenu'),[{label:'画笔',icon:'pen',action:()=>setTool('pen')},{label:'荧光笔',icon:'highlighter',action:()=>setTool('highlighter')}]);$('imageUpload').onclick=()=>$('imageInput').click();$('imageInput').onchange=e=>{const f=e.target.files[0];if(f)FWCanvas.addImage(f);e.target.value=''};$('undo').onclick=undo;$('redo').onclick=redo;$('zoomOut').onclick=()=>FWCanvas.zoom(1/1.1);$('zoomIn').onclick=()=>FWCanvas.zoom(1.1);$('zoomValue').onclick=()=>FWCanvas.zoom(1/state.viewport.zoom);$('help').onclick=help;$('viewSettings').onclick=()=>popover($('viewSettings'),[{label:'对齐吸附：'+(state.snap?'开启':'关闭'),icon:'settings',action:()=>{state.snap=!state.snap;toast(state.snap?'对齐吸附已开启 · 拖动时按 Alt 临时关闭':'对齐吸附已关闭');render();}},{label:'适应画布（全部对象）',icon:'expand',action:()=>FWCanvas.fit()}]);document.addEventListener('pointerdown',e=>{if(!$('popoverHost').contains(e.target)&&!e.target.closest('#shapeMenu,#penMenu,#projectMenu'))closePopover()});document.addEventListener('keydown',e=>{if(e.isComposing)return;const edit=e.target.closest('input,textarea,[contenteditable="true"]');if(e.key==='Escape'&&!edit){closePopover()}if(e.target.closest('.fw-dialog-backdrop,#modalHost,.popover')||$('modalHost').children.length||document.querySelector('.fw-dialog-backdrop')||FWCanvas.isCropping?.())return;if(edit)return;const mod=e.ctrlKey||e.metaKey;if(mod&&e.key.toLowerCase()==='k'){e.preventDefault();FWPanels.openSearch()}if(mod&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?redo():undo()}if(mod&&e.key.toLowerCase()==='y'){e.preventDefault();redo()}if(mod&&e.key.toLowerCase()==='d'){e.preventDefault();FWCanvas.duplicate()}if(mod&&/^[1-9]$/.test(e.key)){e.preventDefault();const ids=visibleTabIds();if(!ids.length)return;const index=e.key==='9'?ids.length-1:Math.min(Number(e.key)-1,ids.length-1);if(ids[index])switchProject(ids[index]);return}if(mod&&e.shiftKey&&(e.code==='BracketLeft'||e.code==='BracketRight')){e.preventDefault();const ids=visibleTabIds();if(!ids.length)return;const at=ids.indexOf(data.current),next=ids[(at+(e.code==='BracketRight'?1:-1)+ids.length)%ids.length];if(next)switchProject(next);return}if(mod&&e.shiftKey&&e.code==='KeyP'){e.preventDefault();openSwitcher($('projects').querySelector('.ptab-single,.ptab-overflow')||$('projectMenu'));return}if(e.key==='Delete'&&document.activeElement&&document.activeElement.dataset&&document.activeElement.dataset.project){e.preventDefault();hideTab(document.activeElement.dataset.project);return}if(!mod&&!e.altKey&&!e.shiftKey&&e.key.length===1){const shortcuts={v:'select',h:'pan',n:'card',t:'text',l:'line',f:'frame'};if(shortcuts[e.key.toLowerCase()])setTool(shortcuts[e.key.toLowerCase()])}});window.addEventListener('beforeunload',()=>{FWCanvas.finishEdit?.();FWCanvas.finishCrop?.(false);FWPanels.flush?.();save()});window.FWApp={refreshProjectStatus,openSwitcher};render();if(isolated)$('saveStatus').textContent='隔离演示 · 仅本次会话';if(loadError)saveBanner('原存档无法读取，当前编辑未覆盖它。请先下载备份。')}
function setupInteractionGuards(){
  const banner=document.createElement('section');banner.id='saveBanner';banner.hidden=true;banner.setAttribute('role','alert');banner.innerHTML='<span data-save-message></span><button data-retry>重试保存</button><button data-export>导出备份</button>';$('workspace').append(banner);
  banner.querySelector('[data-retry]').onclick=()=>{if(loadError){toast('原存档仍受保护，请先导出；本次编辑可导出为独立项目');return;}save();};
  banner.querySelector('[data-export]').onclick=()=>{if(loadError&&unreadableRaw){const a=document.createElement('a'),url=URL.createObjectURL(new Blob([unreadableRaw],{type:'application/json'}));a.href=url;a.download='forkwise-unreadable-archive.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}else exportFile('json');};
  document.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    const openPopover=$('popoverHost').firstElementChild;
    if(openPopover&&event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();closePopover(true);return;}
    if(event.key==='Tab'){
      const overlays=[...document.querySelectorAll('.fw-dialog-backdrop,#modalHost [role=dialog]')];const overlay=overlays.at(-1);
      if(overlay){const focusable=[...overlay.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea,select,a[href],[tabindex="0"]')].filter(el=>el.getClientRects().length);const index=focusable.indexOf(document.activeElement);if(focusable.length&&((event.shiftKey&&index<=0)||(!event.shiftKey&&index===focusable.length-1))){event.preventDefault();focusable[event.shiftKey?focusable.length-1:0].focus();}}
    }
  },true);
  const hint=document.createElement('div');hint.id='toolHint';hint.hidden=true;hint.setAttribute('role','status');$('canvas').append(hint);let hintTool='';document.addEventListener('fwcanvasrender',()=>{updateZoomReadout();if(hintTool===state.tool)return;hintTool=state.tool;const labels={card:'点击画布放置卡片',text:'点击画布开始输入',shape:'点击画布放置形状',frame:'拖动框出一个分区',line:'从对象或空白处拖动连线',pen:'拖动画笔，自由记录',highlighter:'拖动荧光笔，标出重点',attach:'点击卡片或连线，附着所选批注',pan:'拖动画布，松开空格恢复选择'};hint.hidden=!labels[state.tool];hint.innerHTML=labels[state.tool]?'<span>'+labels[state.tool]+'</span><button>Esc 取消</button>':'';hint.querySelector('button')?.addEventListener('click',()=>setTool('select'));});
  document.querySelector('#emptyHint').innerHTML='<div class="empty-mark"><img src="assets/logo-mark.svg" alt=""></div><h2>从一个想法开始</h2><p>先放一张卡，再慢慢找到它们之间的联系</p><button id="emptyCreate">'+icon('plus')+'新建卡片</button><small>也可以直接粘贴文字或图片</small>';
  $('emptyCreate').onclick=()=>setTool('card');
}
window.FW={state,project,transact,commit,render,select,openEditor:id=>FWPanels.openEditor(id),toast,uid,escape,icon,save,undo,redo,boot,centerOn:id=>FWCanvas.centerOn(id),dialog,popover,closePopover,setTool,exportFile,getSaveStatus:()=>({ok:!savingProblem,message:savingProblem}),get data(){return data},get history(){return history()}};
})();
