/* Forkwise local document, search and explicit AI candidate panels. */
(() => {
'use strict';
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)], esc=s=>window.FW.escape(String(s??'')), clone=o=>JSON.parse(JSON.stringify(o));
const searchEngines={opencc:'idle',jieba:'idle'};let searchLoadStarted=false;
let blockSelection=[], foldState={}, imageTarget=null, findState=null;
let editorId=null, editorProject=null, expanded=false, before=null, timer=null, composing=false, savedRange=null, search=null, returnFocus=null, insertTarget=null, dragBlock=null;
const fw=()=>window.FW, project=()=>fw().project(), card=id=>project().nodes.find(n=>n.id===id&&n.type==='card');
const icon=(n,f)=>fw().icon?fw().icon(n):f;
const tag=id=>project().tags.find(t=>t.id===id);
// Notion-inspired color families; these soft hex values are local UI tokens.
const tagPalette=[
  ['默认','#f1f0ec'],['灰色','#e3e2df'],['棕色','#eee0da'],
  ['橙色','#f8dfc4'],['黄色','#f4e9b9'],['绿色','#dce8dd'],
  ['蓝色','#d9e7f1'],['紫色','#e8dff0'],['粉色','#f1dfe8'],['红色','#f3dcd8']
];
let tagColorId=null;
const tagColorName=color=>tagPalette.find(([,value])=>value===String(color).toLowerCase())?.[0]||'原有颜色';
function closeTagColors(restoreFocus=false){
  const id=tagColorId;tagColorId=null;
  $$('.fp-tag-palette').forEach(el=>el.remove());
  $$('[data-tag-color]').forEach(el=>el.setAttribute('aria-expanded','false'));
  if(restoreFocus)$$('[data-tag-color]').find(el=>el.dataset.tagColor===id)?.focus();
}
function refreshTagColors(){
  $$('[data-tag-color]').forEach(el=>{const t=tag(el.dataset.tagColor);if(!t)return;el.style.setProperty('--tag',t.color);el.setAttribute('aria-label',`${t.name}颜色：${tagColorName(t.color)}`);});
  const host=$('.fp-tag-palette'),t=tag(tagColorId);if(!host||!t)return;
  $$('[data-tag-swatch]',host).forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.tagSwatch===String(t.color).toLowerCase())));
  $('.fp-tag-color-status',host).textContent=`当前：${tagColorName(t.color)} · 点击即保存`;
  const legacy=$('.fp-tag-legacy',host);if(legacy)legacy.hidden=tagColorName(t.color)!=='原有颜色';
}
function openTagColors(id){
  if(tagColorId===id){closeTagColors(true);return}
  closeTagColors();const t=tag(id);if(!t)return;tagColorId=id;
  const trigger=$$('[data-tag-color]').find(el=>el.dataset.tagColor===id),panel=document.createElement('div');
  panel.className='fp-tag-palette';panel.id='fp-tag-colors';panel.setAttribute('role','group');panel.setAttribute('aria-label',`${t.name}标签颜色`);
  panel.innerHTML=`<div class="fp-between"><strong>标签颜色</strong><button type="button" class="fp-subtle" data-close-tag-colors aria-label="关闭标签颜色">关闭</button></div><div class="fp-tag-swatches">${tagPalette.map(([name,color])=>`<button type="button" data-tag-swatch="${color}" style="--swatch:${color}" title="${name}" aria-label="${name}" aria-pressed="false"></button>`).join('')}</div><p class="fp-tag-color-status" role="status"></p>${tagColorName(t.color)==='原有颜色'?`<div class="fp-tag-legacy"><span style="--tag:${esc(t.color)}"></span>原有颜色已保留</div>`:''}`;
  trigger.closest('.fp-tag-edit').after(panel);trigger.setAttribute('aria-expanded','true');refreshTagColors();
  $('[data-close-tag-colors]',panel).onclick=()=>closeTagColors(true);
  const buttons=$$('[data-tag-swatch]',panel);
  buttons.forEach(button=>{button.onclick=()=>{const current=tag(id),color=button.dataset.tagSwatch;if(!current)return closeTagColors();if(String(current.color).toLowerCase()!==color){fw().transact('标签颜色',()=>current.color=color);$('#fp-card-tags').innerHTML=(card(editorId)?.tags||[]).map(tagHTML).join('');}refreshTagColors();};button.onkeydown=e=>{const i=buttons.indexOf(button),offset={ArrowRight:1,ArrowLeft:-1,ArrowDown:5,ArrowUp:-5}[e.key];if(offset!==undefined||e.key==='Home'||e.key==='End'){e.preventDefault();buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:(i+offset+buttons.length)%buttons.length].focus();}};});
  (buttons.find(el=>el.getAttribute('aria-pressed')==='true')||buttons[0]).focus();
}
function tagNames(){let names={};try{names=JSON.parse(localStorage.getItem('fw-tag-names:'+project().id)||'{}');project().tags.forEach(t=>names[t.id]=t.name);localStorage.setItem('fw-tag-names:'+project().id,JSON.stringify(names))}catch{}return names}
const tagLabel=id=>tag(id)?.name||((tagNames()[id]||'标签')+' · 已删除');
const tagHTML=id=>{const t=tag(id);return `<span class="fp-tag" style="--tag:${esc(t?.color||'#888')}">${esc(tagLabel(id))}</span>`};
const plain=n=>{if(!n.bodyHtml)return n.body||'';const d=document.createElement('div');d.innerHTML=n.bodyHtml;$$('script,style',d).forEach(e=>e.remove());return documentIndex(d).text};
function sanitize(html){const d=document.createElement('div');d.innerHTML=html;$$('img[src]',d).forEach(img=>{if(/^https?:/i.test(img.getAttribute('src'))){const a=document.createElement('a');a.href=img.getAttribute('src');a.textContent=img.alt?'图片链接：'+img.alt:'远程图片链接';img.replaceWith(a)}});$$('script,style,iframe,object,embed,form,input,button,svg,link,meta',d).forEach(e=>e.remove());$$('*',d).forEach(el=>{[...el.attributes].forEach(a=>{if(!['href','src','alt','title','width','colspan','rowspan','data-block-id','data-language','data-wrap','data-todo','data-checked','data-tone'].includes(a.name))el.removeAttribute(a.name)});if(el.hasAttribute('href')&&!/^(https?:|mailto:|#)/i.test(el.getAttribute('href')))el.removeAttribute('href');if(el.hasAttribute('src')&&!/^data:image\/(png|jpeg|webp|gif);base64,/i.test(el.getAttribute('src')))el.removeAttribute('src')});return d.innerHTML}
function saveStatus(text){const e=$('#fp-save');if(e)e.textContent=text}
function flush(){clearTimeout(timer);if(before){const b=before;before=null;fw().commit('编辑卡片正文',b)}try{const ok=fw().save?.();saveStatus(ok===false||fw().getSaveStatus?.().ok===false?'保存失败 · 点击重试':'已保存到本机')}catch(e){saveStatus('保存失败 · 点击重试')}}
function update(field,value){const n=card(editorId);if(!n)return;if(!before)before=clone(project());n[field]=value;if(field==='bodyHtml')n.body=plain(n);n.updatedAt=Date.now();saveStatus('正在保存…');try{fw().save?.()}catch(e){saveStatus('保存失败 · 点击重试')}fw().render();clearTimeout(timer);if(!composing)timer=setTimeout(flush,1000)}
function openEditor(id){if(!card(id))return;closeTagColors();blockSelection=[];findState=null;insertTarget=null;imageTarget=null;savedRange=null;window.FWCanvas?.finishEdit?.();flush();editorId=id;editorProject=project().id;renderEditor();}
function closeEditor(){closeTagColors();window.CSS?.highlights?.delete('fp-current-hit');window.CSS?.highlights?.delete('fp-other-hits');flush();editorId=null;blockSelection=[];findState=null;imageTarget=null;insertTarget=null;$('#editorHost').innerHTML='';$('#editorHost').hidden=true;document.body.classList.remove('fp-editor-open','fp-editor-expanded');document.documentElement.style.setProperty('--editor-width','0px')}
function revealCanvas(){if(!editorId)return;if(window.matchMedia('(max-width:963px)').matches){closeEditor();return}if(expanded){document.documentElement.style.setProperty('--editor-width',$('.fp-editor').style.width||'440px');$('#fp-expand').click()}}
function followSelection(){if(!editorId)return;const ids=[...(fw().state.selected||[])];if(ids.length===1&&card(ids[0])&&ids[0]!==editorId)openEditor(ids[0])}
function renderEditor(){const host=$('#editorHost');host.hidden=false;const n=card(editorId);document.body.classList.add('fp-editor-open');document.body.classList.toggle('fp-editor-expanded',expanded);let width=440;try{width=Number(localStorage.getItem('fw-editor-width:'+project().id))||440}catch{}document.documentElement.style.setProperty('--editor-width',expanded?'100%':width+'px');host.innerHTML=`<aside class="fp-editor ${expanded?'expanded':''}" aria-label="卡片写字板" style="width:${width}px"><div class="fp-resize" title="拖动调整写字板宽度"></div><header class="fp-editor-head"><span class="fp-overline">${icon('file-text','▤')} 写字板</span><div><button id="fp-save" class="fp-save" title="重新保存">已保存到本机</button><button id="fp-expand" class="fp-icon" title="${expanded?'还原':'展开'}写字板">${icon(expanded?'minimize-2':'maximize-2','⤢')}</button><button id="fp-close" class="fp-icon" aria-label="关闭写字板">${icon('x','×')}</button></div></header>${n?`<div class="fp-doc-scroll"><article class="fp-document"><p class="fp-eyebrow">自由记录，让想法继续生长</p><textarea id="fp-title" rows="1" placeholder="未命名卡片" aria-label="卡片标题">${esc(n.title)}</textarea><div class="fp-tagrow"><div id="fp-card-tags">${(n.tags||[]).map(tagHTML).join('')}</div><button class="fp-subtle" id="fp-edit-tags">＋ 标签</button></div><div id="fp-tag-manager"></div><div class="fp-document-rule"></div><div class="fp-block-area"><div class="fp-block-tools"><button id="fp-block-menu" class="fp-icon" title="插入内容块">＋</button><button id="fp-block-drag" draggable="true" class="fp-icon" title="拖动当前内容块，放到另一块前">⠿</button></div><div id="fp-body" class="fp-body" contenteditable="true" role="textbox" aria-multiline="true" aria-label="卡片正文" data-placeholder="写下想法，或输入 / 插入内容…">${n.bodyHtml?sanitize(n.bodyHtml):(n.body||'').split('\n').map(p=>`<p>${esc(p)||'<br>'}</p>`).join('')}</div></div><div id="fp-insert"></div><footer class="fp-doc-footer">${icon('lock-keyhole','♧')} 画布与卡片已保存在此浏览器 · 不会自动发送给 AI</footer></article></div><div id="fp-format" class="fp-format" hidden><button data-cmd="bold" aria-label="加粗"><b>B</b></button><button data-cmd="italic" aria-label="斜体"><i>I</i></button><button data-cmd="underline" aria-label="下划线"><u>U</u></button><button data-cmd="strikeThrough" aria-label="删除线"><s>S</s></button><button data-cmd="inlineCode" aria-label="行内代码">&lt;/&gt;</button><button data-cmd="highlight" aria-label="浅色高亮">▨</button><button data-cmd="tone" aria-label="强调文字颜色">A</button><button data-cmd="link" aria-label="添加链接">${icon('link','↗')}</button></div>`:`<div class="fp-deleted"><h2>这张卡片已删除</h2><p>可以使用画布撤销恢复刚刚删除的卡片</p></div>`}</aside>`;
$('#fp-close').onclick=closeEditor;$('#fp-expand').onclick=()=>{expanded=!expanded;host.firstElementChild.classList.toggle('expanded',expanded);document.body.classList.toggle('fp-editor-expanded',expanded);$('#fp-expand').title=expanded?'还原写字板':'展开写字板';$('#fp-expand').innerHTML=icon(expanded?'minimize-2':'maximize-2','⤢')};$('#fp-save').onclick=flush;
$('.fp-resize').onpointerdown=e=>{e.preventDefault();const start=e.clientX,w=host.firstElementChild.getBoundingClientRect().width;const move=e=>{const v=Math.max(360,Math.min(800,window.innerWidth-480,w+start-e.clientX));host.firstElementChild.style.width=v+'px';document.documentElement.style.setProperty('--editor-width',v+'px')};const end=()=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',end);try{localStorage.setItem('fw-editor-width:'+project().id,parseInt(host.firstElementChild.style.width))}catch{}};document.addEventListener('pointermove',move);document.addEventListener('pointerup',end)};
if(!n)return;const title=$('#fp-title'),body=$('#fp-body');title.oninput=()=>{title.style.height='auto';title.style.height=title.scrollHeight+'px';update('title',title.value)};title.style.height=title.scrollHeight+'px';title.onblur=flush;body.oninput=()=>{update('bodyHtml',serializeBody(body));markdown(body)};body.oncompositionstart=()=>{composing=true;clearTimeout(timer)};body.oncompositionend=()=>{composing=false;update('bodyHtml',serializeBody(body))};body.onblur=()=>{if(!composing)flush()};body.onkeydown=e=>{e.stopPropagation();if(e.isComposing)return;if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();const caret=captureCaret(body),scroll=$('.fp-doc-scroll')?.scrollTop||0;flush();body.blur();e.shiftKey?fw().redo?.():fw().undo?.();restoreCaret($('#fp-body'),caret);if($('.fp-doc-scroll'))$('.fp-doc-scroll').scrollTop=scroll;return}if((e.metaKey||e.ctrlKey)&&e.key==='k'){e.preventDefault();rememberRange();format('link')}if(e.key==='Escape'){e.preventDefault();$('#fp-insert').innerHTML='';$('#fp-format').hidden=true;body.blur()}if(e.key==='/'&&!(window.getSelection()?.anchorNode?.textContent||'').trim()){rememberRange();setTimeout(()=>showInsert(),0)}};
body.onpaste=e=>{e.preventDefault();const html=e.clipboardData.getData('text/html'),text=e.clipboardData.getData('text/plain');document.execCommand(html?'insertHTML':'insertText',false,html?sanitize(html):text);update('bodyHtml',serializeBody(body))};
body.onmouseup=rememberRange;body.onkeyup=rememberRange;body.onclick=e=>{const a=e.target.closest('a');if(a){e.preventDefault();fw().toast('链接：'+a.getAttribute('href'))}const img=e.target.closest('img');if(img){selectImage(img)}};
body.onpointermove=e=>{let b=e.target;while(b.parentElement&&b.parentElement!==body)b=b.parentElement;if(b.parentElement===body){insertTarget=b;const tools=$('.fp-block-tools');tools.style.top=(b.offsetTop-body.offsetTop)+'px'}};
$('#fp-block-drag').ondragstart=e=>{dragBlock=insertTarget||body.firstElementChild;e.dataTransfer.setData('text/plain','forkwise-block');flush()};body.ondragover=e=>{if(dragBlock)e.preventDefault()};body.ondrop=e=>{if(!dragBlock)return;e.preventDefault();let target=e.target;while(target.parentElement&&target.parentElement!==body)target=target.parentElement;if(target.parentElement===body&&target!==dragBlock){if(!before)before=clone(project());body.insertBefore(dragBlock,target);update('bodyHtml',serializeBody(body));flush()}dragBlock=null};
$('#fp-block-menu').onmousedown=e=>e.preventDefault();$('#fp-block-menu').onclick=()=>{rememberRange();showInsert()};$$('#fp-format button').forEach(b=>{b.onmousedown=e=>e.preventDefault();b.onclick=()=>format(b.dataset.cmd)});$('#fp-edit-tags').onclick=tagManager;enhanceEditor(body);
}
function rememberRange(){const s=window.getSelection();if(s?.rangeCount&&$('#fp-body')?.contains(s.anchorNode)){savedRange=s.getRangeAt(0).cloneRange();const f=$('#fp-format');f.hidden=s.isCollapsed;if(!s.isCollapsed){const r=savedRange.getBoundingClientRect();f.style.top=Math.max(70,r.top-44)+'px';f.style.left=Math.max(12,Math.min(innerWidth-310,r.left))+'px'}}}
function restoreRange(){const s=window.getSelection();if(savedRange&&savedRange.startContainer.isConnected){s.removeAllRanges();s.addRange(savedRange)}else $('#fp-body')?.focus()}
function format(cmd,value){flush();restoreRange();if(['inlineCode','highlight','tone'].includes(cmd)){const selection=getSelection();if(!selection?.rangeCount||selection.isCollapsed)return;const r=selection.getRangeAt(0),el=document.createElement(cmd==='inlineCode'?'code':cmd==='highlight'?'mark':'span');if(cmd==='tone')el.dataset.tone='ochre';el.append(r.extractContents());r.insertNode(el);update('bodyHtml',serializeBody($('#fp-body')));flush();return}if(cmd==='link'){const url=prompt('链接地址（https://）');if(!url)return;if(!/^https?:\/\//i.test(url)){fw().toast('请输入 http 或 https 地址');return}cmd='createLink';value=url}document.execCommand(cmd,false,value);update('bodyHtml',serializeBody($('#fp-body')));flush();rememberRange()}
function markdown(body){if(composing)return;const s=window.getSelection();if(!s?.anchorNode)return;let el=s.anchorNode.nodeType===3?s.anchorNode.parentElement:s.anchorNode;if(!body.contains(el)||el.closest('pre'))return;const t=el.textContent;if(/^(#{1,3}|-|\*|1\.|>) $/.test(t)){const type=t.startsWith('#')?'h'+t.trim().length:t.startsWith('>')?'blockquote':null;el.innerHTML='<br>';if(type)document.execCommand('formatBlock',false,type);else document.execCommand(t.startsWith('1')?'insertOrderedList':'insertUnorderedList');update('bodyHtml',serializeBody(body))}}
function showInsert(){const entries=[['段落','p'],['一级标题','h1'],['二级标题','h2'],['三级标题','h3'],['项目列表','ul'],['编号列表','ol'],['待办列表','todo'],['引用','blockquote'],['代码','pre'],['分隔线','hr'],['表格','table'],['本地图片','image']];$('#fp-insert').innerHTML=`<div class="fp-insert-menu"><input id="fp-insert-filter" placeholder="查找内容块…" aria-label="查找内容块"><div>${entries.map(([label,type])=>`<button data-insert="${type}">${label}</button>`).join('')}</div></div>`;$('#fp-insert-filter').oninput=e=>$$('[data-insert]').forEach(b=>b.hidden=!b.textContent.includes(e.target.value));$$('[data-insert]').forEach(b=>{b.onmousedown=e=>e.preventDefault();b.onclick=()=>insert(b.dataset.insert)});bindBlockMenu(true)}
function insert(type){const body=$('#fp-body');if(!body)return;$('#fp-insert').innerHTML='';if(type==='image'){pickImage();return}structural(()=>{let target=insertTarget?.isConnected?insertTarget:blockOf(savedRange?.startContainer)||body.lastElementChild;while(target?.parentElement&&target.parentElement!==body)target=target.parentElement;const next=document.createElement(['ul','ol','todo'].includes(type)?type==='ol'?'ol':'ul':type);if(['ul','ol','todo'].includes(type)){const li=document.createElement('li');li.innerHTML='<br>';if(type==='todo')li.dataset.todo='true';next.append(li)}else if(type==='table')next.innerHTML='<tbody><tr><td>内容</td><td>内容</td></tr><tr><td><br></td><td><br></td></tr></tbody>';else if(type!=='hr')next.innerHTML='<br>';if(target?.matches('p')&&['','/'].includes(target.textContent.trim()))target.replaceWith(next);else if(target)target.after(next);else body.append(next);if(type==='table'||type==='hr'){const p=document.createElement('p');p.innerHTML='<br>';next.after(p);focusBlock(type==='table'?$('td',next):p,false)}else focusBlock(next.matches('ul,ol')?next.firstElementChild:next,false);insertTarget=next})}
// Editor chrome lives outside the editable DOM; serialization excludes transient state.
function captureCaret(body){const sel=getSelection();if(!sel?.rangeCount||!body?.contains(sel.anchorNode))return null;const b=blockOf(sel.anchorNode)||body,r=document.createRange();r.selectNodeContents(b);r.setEnd(sel.anchorNode,sel.anchorOffset);return{id:b.dataset.blockId,offset:r.toString().length}}
function restoreCaret(body,caret){if(!body)return;body.focus();if(!caret){focusBlock(body.lastElementChild);return}const b=$$('[data-block-id]',body).find(e=>e.dataset.blockId===caret.id)||body.lastElementChild||body;let offset=caret.offset;const walk=document.createTreeWalker(b,NodeFilter.SHOW_TEXT);let node,last;while(node=walk.nextNode()){last=node;if(offset<=node.length){const r=document.createRange();r.setStart(node,offset);r.collapse(true);const sel=getSelection();sel.removeAllRanges();sel.addRange(r);rememberRange();return}offset-=node.length}if(last){const r=document.createRange();r.setStart(last,last.length);r.collapse(true);const sel=getSelection();sel.removeAllRanges();sel.addRange(r);rememberRange()}else focusBlock(b)}
function dismissBlockMenu(){const host=$('#fp-insert'),id=insertTarget?.dataset.blockId;if(host)host.innerHTML='';markSelection([]);const handle=$$('.fp-block-handle').find(e=>e.dataset.blockId===id);(handle||$('#fp-block-menu'))?.focus()}
function bindBlockMenu(filter){const host=$('#fp-insert');host.onkeydown=e=>{e.stopPropagation();if(e.isComposing)return;const buttons=$$('button:not([disabled])',host).filter(b=>!b.hidden&&!b.closest('details:not([open])')),i=buttons.indexOf(document.activeElement);if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:i<0?(e.key==='ArrowUp'?buttons.length-1:0):(i+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;buttons[next]?.focus()}if(e.key==='Enter'&&document.activeElement?.matches('input')){e.preventDefault();buttons[0]?.click()}if(e.key==='Escape'){e.preventDefault();dismissBlockMenu()}};(filter?$('#fp-insert-filter'):host.querySelector('button'))?.focus()}
function serializeBody(body){const d=body.cloneNode(true);$$('[data-fp-ui]',d).forEach(e=>e.remove());$$('mark[data-hit]',d).forEach(e=>e.replaceWith(...e.childNodes));$$('*',d).forEach(e=>{e.removeAttribute('hidden');e.removeAttribute('contenteditable');e.removeAttribute('class');e.removeAttribute('style')});return d.innerHTML}
function blockOf(node){const body=$('#fp-body');let e=node?.nodeType===3?node.parentElement:node;if(!e||!body?.contains(e)||e===body)return null;const li=e.closest('li');if(li)return li;while(e.parentElement&&e.parentElement!==body)e=e.parentElement;return e.parentElement===body?e:null}
function allBlocks(){return $$('#fp-body > :not(ul):not(ol),#fp-body li')}
function ensureBlocks(){const body=$('#fp-body');if(!body)return;for(const node of [...body.childNodes])if(node.nodeType===3){const p=document.createElement('p');node.replaceWith(p);p.append(node)}if(!body.children.length)body.innerHTML='<p><br></p>';const seen=new Set();$$('p,h1,h2,h3,li,blockquote,pre,figure,table,hr',body).forEach(e=>{if(!e.dataset.blockId||seen.has(e.dataset.blockId))e.dataset.blockId='b'+fw().uid();seen.add(e.dataset.blockId)});applyFolds();}
function sectionBlocks(b){const out=[b],level=Number(b.tagName.slice(1));if(!/^H[1-3]$/.test(b.tagName))return out;let n=b.nextElementSibling;while(n&&(!/^H[1-3]$/.test(n.tagName)||Number(n.tagName.slice(1))>level)){out.push(n);n=n.nextElementSibling}return out}
function applyFolds(){const body=$('#fp-body');if(!body)return;$$('[hidden]',body).forEach(e=>e.hidden=false);$$('.fp-folded',body).forEach(e=>e.classList.remove('fp-folded'));$$('[data-block-id]',body).forEach(b=>{if(!foldState[b.dataset.blockId])return;b.classList.add('fp-folded');if(b.matches('li'))[...b.children].filter(e=>e.matches('ul,ol')).forEach(e=>e.hidden=true);else if(b.matches('h1,h2,h3'))sectionBlocks(b).slice(1).forEach(e=>e.hidden=true)});refreshBlockRail()}
function saveFolds(){try{localStorage.setItem('fw-fold:'+project().id+':'+editorId,JSON.stringify(foldState))}catch{fw().toast('折叠偏好未能保存')}}
function foldBlock(b){flush();foldState[b.dataset.blockId]=!foldState[b.dataset.blockId];saveFolds();applyFolds()}
function structural(fn){flush();const body=$('#fp-body'),old=serializeBody(body);fn();$$('ul:empty,ol:empty',body).forEach(e=>e.remove());ensureBlocks();const next=serializeBody(body);if(old!==next){update('bodyHtml',next);flush()}refreshBlockRail()}
function focusBlock(b,end=true){if(!b?.isConnected)return;const r=document.createRange();r.selectNodeContents(b);r.collapse(!end);const sel=getSelection();sel.removeAllRanges();sel.addRange(r);$('#fp-body').focus();rememberRange()}
function markSelection(list){blockSelection=list.filter(e=>e.isConnected&&!list.some(x=>x!==e&&x.contains(e)));$$('.fp-block-selected',$('#fp-body')).forEach(e=>e.classList.remove('fp-block-selected'));blockSelection.forEach(e=>e.classList.add('fp-block-selected'))}
function refreshBlockRail(){const body=$('#fp-body'),rail=$('#fp-block-rail');if(!body||!rail)return;const focused=document.activeElement,focusId=rail.contains(focused)?(focused.dataset.blockId||focused.parentElement?.querySelector('.fp-block-handle')?.dataset.blockId):null,focusFold=focused?.classList.contains('fp-fold-toggle');rail.innerHTML='';for(const b of allBlocks()){if(b.hidden||b.closest('[hidden]'))continue;const item=document.createElement('div');item.className='fp-rail-item';item.style.top=(b.getBoundingClientRect().top-body.getBoundingClientRect().top)+'px';const handle=document.createElement('button');handle.type='button';handle.dataset.blockId=b.dataset.blockId;handle.className='fp-block-handle';handle.textContent='⠿';handle.title='选择内容块；拖动调整顺序';handle.setAttribute('aria-label','选择'+(b.textContent.trim().slice(0,20)||'内容块'));handle.onmousedown=e=>e.preventDefault();handle.onclick=e=>{insertTarget=b;if(e.shiftKey&&blockSelection.length){const a=allBlocks(),i=a.indexOf(blockSelection[0]),j=a.indexOf(b);markSelection(a.slice(Math.min(i,j),Math.max(i,j)+1))}else markSelection([b]);showBlockMenu(b)};handle.draggable=true;handle.ondragstart=e=>{if(!blockSelection.includes(b))markSelection([b]);dragBlock=b;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain','forkwise-block');flush()};handle.ondragend=()=>{dragBlock=null;$$('.fp-drop-before').forEach(e=>e.classList.remove('fp-drop-before'))};item.append(handle);const children=b.matches('li')?$$(':scope > ul,:scope > ol',b):b.matches('h1,h2,h3')?sectionBlocks(b).slice(1):[];if(children.length){const fold=document.createElement('button');fold.type='button';fold.className='fp-fold-toggle';fold.textContent=foldState[b.dataset.blockId]?'▸':'▾';fold.title=foldState[b.dataset.blockId]?'展开内容':'折叠内容';fold.setAttribute('aria-expanded',String(!foldState[b.dataset.blockId]));fold.onmousedown=e=>e.preventDefault();fold.onclick=()=>foldBlock(b);item.append(fold)}rail.append(item)}if(focusId){const handle=$$('.fp-block-handle',rail).find(e=>e.dataset.blockId===focusId),target=focusFold?handle?.parentElement.querySelector('.fp-fold-toggle')||handle:handle;(target||$('#fp-block-menu'))?.focus({preventScroll:true})}}
function indentBlock(b,out=false){if(!b?.matches('li'))return;if(out){const list=b.parentElement,parent=list.parentElement;if(parent.matches('li')){parent.after(b);if(!list.children.length)list.remove()}else convertBlock(b,'p')}else{const parent=b.previousElementSibling;if(!parent)return;let list=[...parent.children].find(e=>e.tagName===b.parentElement.tagName);if(!list){list=document.createElement(b.parentElement.tagName);parent.append(list)}list.append(b);delete foldState[parent.dataset.blockId]}}
function convertBlock(b,type){const listType=['ul','ol','todo'].includes(type),nested=b.matches('li')&&b.parentElement.parentElement.matches('li');if(nested&&!listType){fw().toast('请先减少缩进到顶层');return}const children=b.matches('li')?[...b.children].filter(e=>e.matches('ul,ol')):[];const inline=document.createDocumentFragment();[...b.childNodes].filter(e=>!children.includes(e)).forEach(e=>inline.append(e.cloneNode(true)));let next=document.createElement(listType?'li':type);next.dataset.blockId=b.dataset.blockId;if(type==='pre')next.textContent=inline.textContent;else next.append(inline);if(type==='todo')next.dataset.todo='true';if(listType){children.forEach(c=>next.append(c));if(b.matches('li')){const parent=b.parentElement;if(parent.tagName.toLowerCase()===(type==='ol'?'ol':'ul'))b.replaceWith(next);else{const newList=document.createElement(type==='ol'?'ol':'ul');if(nested){parent.parentElement.append(newList);newList.append(next);b.remove()}else splitListAt(b,newList,next)}}else{const list=document.createElement(type==='ol'?'ol':'ul');b.replaceWith(list);list.append(next)}}else if(b.matches('li')){splitListAt(b,next);for(const child of children){next.after(child);next=child}}else b.replaceWith(next);delete foldState[b.dataset.blockId];markSelection([]);focusBlock(next)}
function splitListAt(b,replacement,newItem){const list=b.parentElement,after=list.cloneNode(false);after.removeAttribute('data-block-id');let next=b.nextElementSibling;while(next){const sibling=next.nextElementSibling;after.append(next);next=sibling}list.after(replacement);if(newItem)replacement.append(newItem);if(after.children.length)replacement.after(after);b.remove();if(!list.children.length)list.remove()}
function selectionCount(){return blockSelection.reduce((n,b)=>n+(b.matches('ul,ol')?0:1)+$$('li',b).length,0)}
function showBlockMenu(b){insertTarget=b;const host=$('#fp-insert'),list=b.matches('li'),head=b.matches('h1,h2,h3'),count=selectionCount(),childCount=$$('li',b).length;const actions=[['duplicate','创建副本'],['copy','复制所选块'],['up','上移'],['down','下移'],...(list?[['indent','增加缩进'],['outdent','减少缩进']]:[]),...(head?[['section','选择本节']]:[]),['after','在下方插入段落'],['delete',count>1?`删除所选 ${count} 块`:head?'仅删除标题（保留正文）':childCount?`删除此项及 ${childCount} 个子项`:'删除此块']];host.innerHTML=`<div class="fp-insert-menu fp-structure-menu"><p>已选择 ${count} 块${blockSelection.some(e=>foldState[e.dataset.blockId])?' · 包含折叠内容':''}</p>${actions.map(([a,t])=>`<button data-block-action="${a}">${t}</button>`).join('')}${blockSelection.length===1&&b.matches('p,div,h1,h2,h3,li,blockquote,pre')?`<details><summary>转为${childCount?' · 子列表保留在下方':''}</summary>${[['p','段落'],['h1','一级标题'],['h2','二级标题'],['h3','三级标题'],['ul','项目列表'],['ol','编号列表'],['todo','待办列表'],['blockquote','引用'],['pre','代码（保留文字，去除格式）']].map(([t,l])=>`<button data-convert="${t}">${l}</button>`).join('')}</details>`:''}${b.matches('table')?'<div class="fp-menu-divider">表格</div>'+[['row','在当前行下方加一行'],['column','在当前列右侧加一列'],['delrow','删除当前行'],['delcolumn','删除当前列'],['header','切换首行表头']].map(([a,t])=>`<button data-table="${a}">${t}</button>`).join(''):''}${b.matches('pre')?'<div class="fp-menu-divider">代码</div><label>语言 <select id="fp-code-language">'+['text','javascript','typescript','python','css','html','json','sql','bash'].map(v=>`<option ${b.dataset.language===v?'selected':''}>${v}</option>`).join('')+'</select></label><button id="fp-code-copy">复制代码</button><button id="fp-code-wrap">切换自动换行</button>':''}</div>`;$$('button',host).forEach(e=>e.onmousedown=x=>x.preventDefault());$$('[data-convert]',host).forEach(e=>e.onclick=()=>{structural(()=>convertBlock(b,e.dataset.convert));host.innerHTML=''});$$('[data-block-action]',host).forEach(e=>e.onclick=()=>blockAction(e.dataset.blockAction,b));$$('[data-table]',host).forEach(e=>e.onclick=()=>{structural(()=>tableAction(b,e.dataset.table));host.innerHTML=''});if(b.matches('pre')){$('#fp-code-language').onchange=e=>structural(()=>b.dataset.language=e.target.value);$('#fp-code-wrap').onclick=()=>{structural(()=>b.dataset.wrap=b.dataset.wrap==='off'?'on':'off');b.style.whiteSpace=b.dataset.wrap==='off'?'pre':'pre-wrap'};$('#fp-code-copy').onclick=()=>navigator.clipboard.writeText(b.textContent).then(()=>fw().toast('代码已复制')).catch(()=>fw().toast('剪贴板不可用，原文保留'))}bindBlockMenu(false)}
async function blockAction(action,b){const list=blockSelection.length?[...blockSelection]:[b],host=$('#fp-insert');if(action==='section'){delete foldState[b.dataset.blockId];applyFolds();markSelection(sectionBlocks(b));showBlockMenu(b);return}if(action==='copy'){const html=list.map(e=>e.matches('li')?`<${e.parentElement.tagName.toLowerCase()}>${e.outerHTML}</${e.parentElement.tagName.toLowerCase()}>`:e.outerHTML).join('');try{await navigator.clipboard.write([new ClipboardItem({'text/html':new Blob([sanitize(html)],{type:'text/html'}),'text/plain':new Blob([list.map(e=>e.textContent).join('\n')],{type:'text/plain'})})]);fw().toast('所选内容已复制')}catch{fw().toast('剪贴板不可用，原文保留')}return}structural(()=>{if(action==='delete'){list.forEach(e=>e.remove());markSelection([])}else if(action==='duplicate'){const copies=list.map(e=>{const copy=e.cloneNode(true);[copy,...$$('[data-block-id]',copy)].forEach(n=>{n.removeAttribute('data-block-id');n.removeAttribute('hidden');n.classList.remove('fp-block-selected')});return copy});list.at(-1).after(...copies);markSelection(copies)}else if(action==='up'){const prev=list[0].previousElementSibling;if(prev&&!list.includes(prev))prev.before(...list)}else if(action==='down'){const next=list.at(-1).nextElementSibling;if(next&&!list.includes(next))next.after(...list)}else if(action==='indent'||action==='outdent')list.forEach(e=>indentBlock(e,action==='outdent'));else if(action==='after'){const p=document.createElement('p');p.innerHTML='<br>';const anchor=b.matches('li')?b.closest('#fp-body > ul,#fp-body > ol'):b;anchor.after(p);focusBlock(p)}});host.innerHTML=''}
let tableCell=null;
function tableAction(table,action){const rows=[...table.rows],cell=tableCell&&table.contains(tableCell)?tableCell:rows[0]?.cells[0],r=cell?.parentElement,ci=cell?.cellIndex||0;if(action==='row'){const row=table.insertRow((r?.rowIndex??rows.length-1)+1);for(let i=0;i<(rows[0]?.cells.length||2);i++)row.insertCell().innerHTML='<br>'}if(action==='column')rows.forEach(row=>row.insertCell(Math.min(ci+1,row.cells.length)).innerHTML='<br>');if(action==='delrow'){if(rows.length<=1){fw().toast('表格至少保留一行');return}r?.remove()}if(action==='delcolumn'){if(rows[0]?.cells.length<=1){fw().toast('表格至少保留一列');return}rows.forEach(row=>row.cells[ci]?.remove())}if(action==='header')for(const c of [...rows[0].cells]){const n=document.createElement(c.tagName==='TH'?'td':'th');n.innerHTML=c.innerHTML;c.replaceWith(n)}}
function selectImage(img){imageTarget=img;let bar=$('#fp-image-tools');if(!bar){bar=document.createElement('div');bar.id='fp-image-tools';bar.className='fp-image-tools';$('.fp-block-area').append(bar)}bar.innerHTML='<span>图片</span><button data-image="view">查看大图</button><button data-image="fit">自动适应</button><button data-image="caption">图注</button><button data-image="alt">替代文字</button><button data-image="replace">替换</button><button data-image="delete">删除</button><button class="fp-image-grip" aria-label="拖动调整图片宽度" title="左右拖动，等比调宽">↔</button>';bar.style.setProperty('--image-edge',Math.max(0,img.getBoundingClientRect().width-15)+'px');bar.style.top=(img.getBoundingClientRect().bottom-$('#fp-body').getBoundingClientRect().top)+'px';$$('[data-image]',bar).forEach(e=>{e.onmousedown=x=>x.preventDefault();e.onclick=()=>{if(!img.isConnected)return;const a=e.dataset.image;if(a==='view')viewImage(img);if(a==='fit')structural(()=>img.removeAttribute('width'));if(a==='delete')structural(()=>(img.closest('figure')||img).remove());if(a==='alt'){const text=prompt('图片替代文字',img.alt||'');if(text!==null)structural(()=>img.alt=text)}if(a==='caption')structural(()=>{let figure=img.closest('figure');if(!figure){figure=document.createElement('figure');img.replaceWith(figure);figure.append(img)}let cap=$('figcaption',figure);if(!cap){cap=document.createElement('figcaption');cap.innerHTML='<br>';figure.append(cap)}focusBlock(cap)});if(a==='replace')pickImage(img);if(a!=='view'&&img.isConnected)selectImage(img)}});$('.fp-image-grip',bar).onpointerdown=e=>{e.preventDefault();e.stopPropagation();flush();const x=e.clientX,w=img.getBoundingClientRect().width,old=img.getAttribute('width');const move=e=>{img.setAttribute('width',Math.max(60,Math.round(w+e.clientX-x)));bar.style.setProperty('--image-edge',Math.max(0,img.getBoundingClientRect().width-15)+'px');bar.style.top=(img.getBoundingClientRect().bottom-$('#fp-body').getBoundingClientRect().top)+'px'};const end=e=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',end);document.removeEventListener('pointercancel',cancel);if(img.getAttribute('width')!==old){update('bodyHtml',serializeBody($('#fp-body')));flush()}refreshBlockRail()};const cancel=()=>{if(old===null)img.removeAttribute('width');else img.setAttribute('width',old);document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',end);document.removeEventListener('pointercancel',cancel)};document.addEventListener('pointermove',move);document.addEventListener('pointerup',end);document.addEventListener('pointercancel',cancel)}}
function viewImage(img){const overlay=document.createElement('div'),previous=document.activeElement;overlay.className='fp-image-viewer';overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label','图片查看器');overlay.innerHTML='<div class="fp-view-toolbar"><button data-view="fit">适应窗口</button><button data-view="actual">100%</button><button data-view="minus">−</button><span>100%</span><button data-view="plus">＋</button><button data-view="close" aria-label="关闭大图">关闭 ×</button></div><div class="fp-view-stage"><img draggable="false"></div>';const photo=$('img',overlay);photo.src=img.src;photo.alt=img.alt;document.body.append(overlay);let scale=1,x=0,y=0;const draw=()=>{photo.style.transform=`translate(${x}px,${y}px) scale(${scale})`;$('span',overlay).textContent=Math.round(scale*100)+'%'};const fit=()=>{scale=Math.min(1,(innerWidth-80)/(photo.naturalWidth||img.width),(innerHeight-140)/(photo.naturalHeight||img.height));x=y=0;draw()};photo.onload=fit;const close=()=>{overlay.remove();previous?.focus?.()};$$('[data-view]',overlay).forEach(b=>b.onclick=()=>{const a=b.dataset.view;if(a==='close')close();if(a==='fit')fit();if(a==='actual'){scale=1;x=y=0}if(a==='plus')scale=Math.min(8,scale*1.25);if(a==='minus')scale=Math.max(.1,scale/1.25);draw()});overlay.onkeydown=e=>{e.stopPropagation();if(e.key==='Escape')close();if(e.key==='Tab'){const a=$$('button',overlay),i=a.indexOf(document.activeElement);e.preventDefault();a[(i+(e.shiftKey?-1:1)+a.length)%a.length].focus()}};const stage=$('.fp-view-stage',overlay);stage.onwheel=e=>{e.preventDefault();scale=Math.max(.1,Math.min(8,scale*(e.deltaY<0?1.1:1/1.1)));draw()};stage.onpointerdown=e=>{const sx=e.clientX,sy=e.clientY,ox=x,oy=y;stage.setPointerCapture(e.pointerId);stage.onpointermove=e=>{x=ox+e.clientX-sx;y=oy+e.clientY-sy;draw()};stage.onpointerup=()=>stage.onpointermove=null};$('[data-view="close"]',overlay).focus();if(photo.complete)fit()}
function pickImage(replace=null){const input=document.createElement('input');input.type='file';input.accept='image/png,image/jpeg,image/webp,image/gif';input.onchange=()=>{if(input.files[0])insertImageFile(input.files[0],replace)};input.click()}
function insertImageFile(file,replace=null){if(!/^image\/(png|jpeg|webp|gif)$/.test(file.type)){fw().toast(`${file.name}：暂不支持此格式，原内容保留`);return}if(file.size>4*1024*1024){fw().toast('图片上限 4 MB，请使用较小图片');return}const id=editorId,target=insertTarget,reader=new FileReader(),token=fw().uid();if(replace)replace.dataset.pendingImage=token;saveStatus('正在读取图片…');reader.onerror=()=>saveStatus('图片读取失败 · 原内容保留');reader.onload=()=>{if(editorId!==id||!card(id)||replace&&(!replace.isConnected||replace.dataset.pendingImage!==token)){fw().toast('图片目标已变化，请重新选择文件');return}const probe=new Image();probe.onerror=()=>saveStatus('图片解码失败 · 原内容保留');probe.onload=()=>{if(editorId!==id||replace&&(!replace.isConnected||replace.dataset.pendingImage!==token))return;structural(()=>{if(replace){replace.src=reader.result;delete replace.dataset.pendingImage}else{const figure=document.createElement('figure'),img=document.createElement('img');img.src=reader.result;img.alt=file.name;figure.append(img);if(target?.isConnected){let anchor=target;while(anchor.parentElement!==$('#fp-body')&&anchor.parentElement)anchor=anchor.parentElement;anchor.after(figure)}else $('#fp-body').append(figure);const p=document.createElement('p');p.innerHTML='<br>';figure.after(p);selectImage(img)}})};probe.src=reader.result};reader.readAsDataURL(file)}
function drawEditorFind(){let bar=$('#fp-editor-find');if(!findState){bar?.remove();return}const body=$('#fp-body');if(!bar){bar=document.createElement('div');bar.id='fp-editor-find';bar.className='fp-editor-find';$('.fp-editor-head').after(bar)}const shadow=body.cloneNode(true);const count=richMatches(shadow,findState.terms);findState.hit=Math.max(0,Math.min(findState.hit,count-1));bar.innerHTML=`<span>本篇查找 · ${count?findState.hit+1:0} / ${count}</span><button data-find="prev" ${findState.hit===0?'disabled':''}>↑</button><button data-find="next" ${findState.hit>=count-1?'disabled':''}>↓</button><button data-find="close">关闭</button>`;$$('[data-find]',bar).forEach(b=>b.onclick=()=>{if(b.dataset.find==='close'){findState=null;bar.remove();window.CSS?.highlights?.delete('fp-current-hit');window.CSS?.highlights?.delete('fp-other-hits');applyFolds();return}findState.hit+=b.dataset.find==='prev'?-1:1;drawEditorFind()});const {text,nodes}=documentIndex(body),hits=ranges(text,findState.terms),target=hits[findState.hit];if(window.CSS?.highlights&&window.Highlight){const domRanges=hits.map(([start,end])=>{const first=nodes.find(n=>n.end>start&&n.start<=start),last=nodes.find(n=>n.end>=end&&n.start<end);if(!first||!last)return null;const r=document.createRange();r.setStart(first.node,start-first.start);r.setEnd(last.node,end-last.start);return r}).filter(Boolean);CSS.highlights.set('fp-other-hits',new Highlight(...domRanges));if(domRanges[findState.hit])CSS.highlights.set('fp-current-hit',new Highlight(domRanges[findState.hit]))}if(target){for(const item of nodes){if(item.end>target[0]&&item.start<=target[0]){const block=blockOf(item.node);if(block){$$('[hidden]',body).forEach(e=>{if(e.contains(block)||e===block)e.hidden=false});let parent=block;while(parent&&parent!==body){if(parent.hidden)parent.hidden=false;parent=parent.parentElement}const range=document.createRange();range.setStart(item.node,Math.max(0,target[0]-item.start));range.setEnd(item.node,Math.min(item.node.length,target[1]-item.start));const sel=getSelection();sel.removeAllRanges();sel.addRange(range);requestAnimationFrame(()=>block.scrollIntoView({block:'center'}))}break}}}}

function enhanceEditor(body){try{foldState=JSON.parse(localStorage.getItem('fw-fold:'+project().id+':'+editorId)||'{}')}catch{foldState={}}const rail=document.createElement('div');rail.id='fp-block-rail';rail.className='fp-block-rail';$('.fp-block-area').append(rail);ensureBlocks();const initial=card(editorId);if(initial){initial.bodyHtml=serializeBody(body);initial.body=plain(initial);fw().save?.()}let lastInputBlock=null,lastInputType=null;body.addEventListener('beforeinput',e=>{const current=blockOf(getSelection()?.anchorNode);if(!composing&&before&&(current!==lastInputBlock||e.inputType!==lastInputType))flush();lastInputBlock=current;lastInputType=e.inputType});body.addEventListener('input',()=>{if(!composing){ensureBlocks();const clean=serializeBody(body);if(card(editorId)?.bodyHtml!==clean)update('bodyHtml',clean);$('#fp-image-tools')?.remove()}});body.addEventListener('compositionend',()=>{ensureBlocks();const clean=serializeBody(body);if(card(editorId)?.bodyHtml!==clean)update('bodyHtml',clean);flush()});body.addEventListener('mousedown',e=>{if(before&&!composing)flush();if(!e.shiftKey)markSelection([])});body.addEventListener('click',e=>{tableCell=e.target.closest('td,th');const li=e.target.closest('li[data-todo]');if(li&&e.clientX<li.getBoundingClientRect().left+17){structural(()=>li.dataset.checked=li.dataset.checked==='true'?'false':'true')}const b=blockOf(e.target);if(b)insertTarget=b});body.addEventListener('dblclick',e=>{if(e.target.matches('img'))viewImage(e.target)});body.addEventListener('pointerdown',e=>{const cell=e.target.closest('td,th');if(!cell||e.clientX<cell.getBoundingClientRect().right-7)return;e.preventDefault();e.stopPropagation();flush();const table=cell.closest('table'),column=cell.cellIndex,cells=[...table.rows].map(r=>r.cells[column]).filter(Boolean),old=cells.map(c=>c.getAttribute('width')),x=e.clientX,width=cell.getBoundingClientRect().width;const move=e=>cells.forEach(c=>c.setAttribute('width',Math.max(70,Math.round(width+e.clientX-x))));const clean=()=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',end);document.removeEventListener('pointercancel',cancel)};const end=()=>{clean();update('bodyHtml',serializeBody(body));flush()};const cancel=()=>{clean();cells.forEach((c,i)=>old[i]===null?c.removeAttribute('width'):c.setAttribute('width',old[i]))};document.addEventListener('pointermove',move);document.addEventListener('pointerup',end);document.addEventListener('pointercancel',cancel)});body.addEventListener('keydown',blockKeys,true);body.onpointermove=e=>{const b=blockOf(e.target);if(b){insertTarget=b;const t=$('.fp-block-tools');t.style.top=(b.getBoundingClientRect().top-body.getBoundingClientRect().top)+'px'}};$('#fp-block-drag').onclick=e=>{const b=insertTarget||body.firstElementChild;if(b){markSelection([b]);showBlockMenu(b)}};body.ondragover=e=>{if(dragBlock||e.dataTransfer.types.includes('Files')){e.preventDefault();const b=blockOf(e.target);$$('.fp-drop-before').forEach(e=>e.classList.remove('fp-drop-before'));if(b&&b!==dragBlock&&!dragBlock?.contains(b)){b.classList.add('fp-drop-before');insertTarget=b}const scroll=$('.fp-doc-scroll'),r=scroll.getBoundingClientRect();if(e.clientY<r.top+40)scroll.scrollTop-=16;if(e.clientY>r.bottom-40)scroll.scrollTop+=16}};body.ondrop=e=>{e.preventDefault();$$('.fp-drop-before').forEach(e=>e.classList.remove('fp-drop-before'));if(e.dataTransfer.files.length){for(const f of e.dataTransfer.files)insertImageFile(f);return}const target=blockOf(e.target);if(!dragBlock||!target||dragBlock===target||dragBlock.contains(target)){dragBlock=null;return}const list=blockSelection.length?blockSelection:[dragBlock];if(list.some(b=>b===target||b.contains(target))){dragBlock=null;return}if(list.some(b=>b.tagName==='LI')!==target.matches('li')){fw().toast('请在同类内容块之间移动；列表层级请用缩进');dragBlock=null;return}structural(()=>target.before(...list));dragBlock=null};const paste=body.onpaste;body.onpaste=e=>{const image=[...e.clipboardData.items].find(i=>i.type.startsWith('image/'));if(image){e.preventDefault();flush();insertImageFile(image.getAsFile());return}flush();paste(e);ensureBlocks();flush()};const add=$('#fp-block-menu');add.onclick=()=>{rememberRange();showInsert()};if(typeof ResizeObserver==='function')new ResizeObserver(()=>{if(body.isConnected)refreshBlockRail()}).observe(body)}
function blockKeys(e){if(e.isComposing||composing)return;const body=$('#fp-body'),sel=getSelection(),b=blockOf(sel.anchorNode);if(!b)return;const cell=(sel.anchorNode?.nodeType===1?sel.anchorNode:sel.anchorNode?.parentElement)?.closest('td,th');if(e.key==='Escape'){markSelection([]);$('#fp-insert').innerHTML='';$('#fp-image-tools')?.remove()}if(e.key==='Enter'&&cell){e.preventDefault();e.stopImmediatePropagation();document.execCommand('insertLineBreak');update('bodyHtml',serializeBody(body));return}if(e.key==='Tab'&&cell){e.preventDefault();e.stopImmediatePropagation();const table=cell.closest('table'),cells=$$('td,th',table),i=cells.indexOf(cell)+(e.shiftKey?-1:1);if(i===cells.length){structural(()=>{tableCell=cell;tableAction(table,'row')});focusBlock($$('td,th',table)[i],false)}else if(cells[i])focusBlock(cells[i],false);return}if(e.key==='Tab'&&b.matches('li')){e.preventDefault();e.stopImmediatePropagation();structural(()=>indentBlock(b,e.shiftKey));focusBlock(b);return}if(b.matches('pre')){if(e.key==='Tab'){e.preventDefault();document.execCommand('insertText',false,'  ');update('bodyHtml',serializeBody(body))}if(e.key==='Enter'){e.preventDefault();e.stopImmediatePropagation();if(e.ctrlKey||e.metaKey){markSelection([b]);blockAction('after',b)}else{document.execCommand('insertText',false,'\n');update('bodyHtml',serializeBody(body))}}return}if(e.key==='Enter'&&!e.shiftKey&&!cell&&sel.isCollapsed&&b.matches('h1,h2,h3,blockquote,li')){e.preventDefault();e.stopImmediatePropagation();structural(()=>{const children=b.matches('li')?[...b.children].filter(e=>e.matches('ul,ol')):[];const text=b.cloneNode(true);$$('ul,ol',text).forEach(e=>e.remove());if(b.matches('li')&&!text.textContent.trim()&&!children.length){indentBlock(b,true);return}const r=sel.getRangeAt(0).cloneRange(),tail=document.createRange();tail.selectNodeContents(b);tail.setStart(r.endContainer,r.endOffset);const fragment=tail.extractContents();const next=document.createElement(b.matches('li')?'li':'p');if(b.dataset.todo)next.dataset.todo='true';next.append(fragment);$$('ul,ol',next).forEach(e=>b.append(e));if(!next.textContent&&!next.children.length)next.innerHTML='<br>';b.after(next);focusBlock(next,false)});return}if(e.key==='Backspace'&&sel.isCollapsed){const r=sel.getRangeAt(0).cloneRange();r.selectNodeContents(b);r.setEnd(sel.anchorNode,sel.anchorOffset);if(!r.toString().length&&b.matches('li,h1,h2,h3,blockquote')){e.preventDefault();e.stopImmediatePropagation();structural(()=>b.matches('li')?indentBlock(b,true):convertBlock(b,'p'))}}}
function drawSearchEngineStatus(){const host=$('#fp-engine-status');if(!host)return;const names={opencc:'简繁匹配',jieba:'中文分词'};host.innerHTML=Object.entries(searchEngines).map(([key,state])=>`${names[key]}${state==='ready'?'已就绪':state==='failed'?'不可用':state==='idle'?'待加载':'加载中'}`).join(' · ');host.classList.toggle('degraded',Object.values(searchEngines).includes('failed'));if(Object.values(searchEngines).includes('failed')){host.insertAdjacentHTML('beforeend','<span>当前按可用能力查询，结果可能不完整</span><button id="fp-retry-engines">重试加载</button>');$('#fp-retry-engines').onclick=()=>loadSearchLibraries(true)}}
function loadSearchLibraries(retry=false){if(searchLoadStarted&&!retry)return;searchLoadStarted=true;const update=(key,state)=>{searchEngines[key]=state;drawSearchEngineStatus();if(search?.open){runSearch();if(search.pop==='info'){search.pop=null;searchPopover('info')}}};if(!retry||searchEngines.opencc==='failed'){update('opencc','loading');const script=document.createElement('script');script.src='vendor/opencc-t2cn.js';script.onload=()=>{try{window.FWTraditionalToSimple=window.OpenCC.Converter({from:'tw',to:'cn'});update('opencc','ready')}catch{update('opencc','failed')}};script.onerror=()=>{update('opencc','failed')};document.head.append(script)}if(!retry||searchEngines.jieba==='failed'){update('jieba','loading');import('./vendor/jieba/jieba_rs_wasm.js'+(retry?'?retry='+Date.now():'')).then(async mod=>{await mod.default({module_or_path:new URL('./vendor/jieba/jieba_rs_wasm_bg.wasm',document.baseURI)});['比特币','资金费率','多头','空头','平仓','建仓','减仓','持仓','库存','渠道库存','企业库存','现金流','自由现金流','资产负债表','市盈率','市净率','供应链','需求侧','供给侧','盈利预期','风险溢价'].forEach(word=>mod.add_word(word,100000,'n'));window.FWJieba=mod;update('jieba','ready')}).catch(()=>{update('jieba','failed')})}}

function tagManager(){flush();const host=$('#fp-tag-manager');if(host.innerHTML){closeTagColors();host.innerHTML='';return}drawTags()}
function drawTags(){closeTagColors();tagNames();const host=$('#fp-tag-manager');const n=card(editorId);if(!host||!n)return;host.innerHTML=`<section class="fp-tag-manager"><div class="fp-between"><strong>项目标签</strong><button id="fp-tags-done" class="fp-subtle">完成</button></div><p>同一标签在项目内共用名称和颜色</p>${project().tags.map((t,i)=>`<div class="fp-tag-edit"><input type="checkbox" aria-label="添加 ${esc(t.name)} 到卡片" data-tag-toggle="${t.id}" ${(n.tags||[]).includes(t.id)?'checked':''}><button type="button" class="fp-tag-color-trigger" aria-label="${esc(t.name)}颜色：${tagColorName(t.color)}" aria-expanded="false" aria-controls="fp-tag-colors" data-tag-color="${t.id}" style="--tag:${esc(t.color)}" title="选择标签颜色"><span aria-hidden="true"></span></button><input class="fp-tag-name" aria-label="标签名称" data-tag-name="${t.id}" value="${esc(t.name)}"><button data-tag-up="${t.id}" title="上移" ${!(n.tags||[]).includes(t.id)||(n.tags||[]).indexOf(t.id)===0?'disabled':''}>↑</button><button data-tag-delete="${t.id}" title="删除项目标签">×</button></div>`).join('')}<form id="fp-tag-create"><input name="name" placeholder="新标签名称" aria-label="新标签名称" required maxlength="40"><button>创建</button></form></section>`;$('#fp-tags-done').onclick=()=>{closeTagColors();host.innerHTML='';$('#fp-edit-tags').focus()};host.onkeydown=e=>{e.stopPropagation();if(e.key==='Escape'){e.preventDefault();e.stopPropagation();if(tagColorId)closeTagColors(true);else{$('#fp-tags-done').click()}}};const act=(label,fn)=>{fw().transact(label,fn);$('#fp-card-tags').innerHTML=(card(editorId)?.tags||[]).map(tagHTML).join('');drawTags()};$$('[data-tag-toggle]',host).forEach(el=>el.onchange=()=>act('修改卡片标签',()=>{n.tags=n.tags||[];n.tags=el.checked?[...new Set([...n.tags,el.dataset.tagToggle])]:n.tags.filter(id=>id!==el.dataset.tagToggle)}));$$('[data-tag-color]',host).forEach(el=>el.onclick=()=>openTagColors(el.dataset.tagColor));$$('[data-tag-name]',host).forEach(el=>el.onchange=()=>{const v=el.value.trim();if(!v||project().tags.some(t=>t.id!==el.dataset.tagName&&t.name.toLocaleLowerCase()===v.toLocaleLowerCase())){fw().toast('标签名称不能为空或重复');drawTags();return}act('重命名标签',()=>tag(el.dataset.tagName).name=v)});$$('[data-tag-up]',host).forEach(el=>el.onclick=()=>act('调整标签顺序',()=>{const a=n.tags||[],i=a.indexOf(el.dataset.tagUp);if(i>0)[a[i-1],a[i]]=[a[i],a[i-1]]}));$$('[data-tag-delete]',host).forEach(el=>el.onclick=()=>{const id=el.dataset.tagDelete,count=project().nodes.filter(n=>(n.tags||[]).includes(id)).length;if(confirm(`删除「${tag(id).name}」？将从 ${count} 张卡片移除，可撤销。`))act('删除项目标签',()=>{project().tags=project().tags.filter(t=>t.id!==id);project().nodes.forEach(n=>n.tags=(n.tags||[]).filter(t=>t!==id))})});$('#fp-tag-create').onsubmit=e=>{e.preventDefault();const name=e.target.elements.namedItem('name').value.trim();if(!name)return;const existing=project().tags.find(t=>t.name.toLocaleLowerCase()===name.toLocaleLowerCase());if(existing){act('使用已有标签',()=>n.tags=[...new Set([...(n.tags||[]),existing.id])]);return}act('创建项目标签',()=>{const id=fw().uid();project().tags.push({id,name,color:tagPalette[0][1]});n.tags=[...(n.tags||[]),id]})}}
// Search is deliberately local and only reads title/body of current-project cards.
const fold=s=>{let v=String(s||'').normalize('NFKC').toLocaleLowerCase();return window.FWTraditionalToSimple?window.FWTraditionalToSimple(v):v};
function units(q){const matches=q.match(/"[^"]*(?:"|$)|“[^”]*(?:”|$)|[^\s"“]+/g)||[];const segmenter=typeof Intl.Segmenter==='function'?new Intl.Segmenter('zh',{granularity:'word'}):null;return matches.flatMap(m=>{if(/^["“]/.test(m))return [fold(m.replace(/^["“]|["”]$/g,''))].filter(Boolean);if(!q.match(/\s/)&&segmenter&&/[\u3400-\u9fff]/.test(m))return window.FWJieba?window.FWJieba.cut(fold(m),true).filter(p=>p.trim()):[...segmenter.segment(fold(m))].filter(p=>p.isWordLike).map(p=>p.segment);return [fold(m)]}).filter(Boolean)}
function loadSearch(){tagNames();let v={q:'',tags:[],history:[]};try{Object.assign(v,JSON.parse(localStorage.getItem('fw-search:'+project().id)||'{}'))}catch{}return {...v,projectId:project().id,preview:null,results:[],pending:false,pop:null,hit:0,historyDeleted:null}}
function persistSearch(){if(!search)return;try{localStorage.setItem('fw-search:'+search.projectId,JSON.stringify({q:search.q,tags:search.tags,history:search.history}));search.saveError=false}catch{search.saveError=true;fw().toast('未能保存搜索记录 · 本次条件仍保留')}}
function historyKey(h){const tokens=h.q.match(/"[^"]*(?:"|$)|“[^”]*(?:”|$)|[^\s"“]+/g)||[];return tokens.map(t=>fold(t).replace(/^“/,'"').replace(/”$/,'"')).join(' ')+'|'+[...h.tags].sort().join(',')}
function recordSearch(force=false){if(!search||(!units(search.q).length&&!search.tags.length))return;const h={q:search.q,tags:[...search.tags],at:Date.now()};if(!force&&search.historyDeleted===historyKey(h))return;search.history=[h,...search.history.filter(x=>historyKey(x)!==historyKey(h))].slice(0,20);persistSearch()}
function openSearch(){flush();if(search?.open){$('#fp-query').focus();return}if(!search||search.projectId!==project().id)search=loadSearch();search.open=true;returnFocus=document.activeElement;const host=$('#modalHost');host.hidden=false;host.innerHTML=`<div class="fp-backdrop"><section class="fp-search" role="dialog" aria-modal="true" aria-label="搜索当前项目卡片"><header class="fp-search-top"><div class="fp-between"><span class="fp-overline">${icon('search','⌕')} 搜索此项目</span><button class="fp-icon" id="fp-search-close" aria-label="关闭搜索">${icon('x','×')}</button></div><div class="fp-search-input"><input id="fp-query" value="${esc(search.q)}" placeholder="寻找一个想法…" aria-label="搜索标题和正文" autocomplete="off"><button id="fp-clear-query" title="清空关键词">×</button><kbd>ESC</kbd></div><div class="fp-search-filters"><button id="fp-filter-tags" class="fp-control">${icon('tag','#')} 满足全部标签 <span id="fp-filter-count"></span></button><div id="fp-selected-tags"></div><button class="fp-control" id="fp-history">${icon('history','◷')} 历史</button><button class="fp-subtle" id="fp-clear-all">清空条件</button></div><div id="fp-engine-status" class="fp-engine-status" role="status"></div><div id="fp-search-pop"></div></header><div class="fp-search-content"><section class="fp-results"><div class="fp-results-meta"><span id="fp-result-count" role="status"></span><button id="fp-match-info" class="fp-subtle">匹配说明</button></div><div id="fp-result-list" role="listbox" aria-label="搜索结果"></div></section><section class="fp-preview"><button id="fp-preview-back" class="fp-subtle">← 返回结果</button><div id="fp-preview-content"></div><footer><span id="fp-preview-nav"></span><button id="fp-open-result" class="fp-primary">在画布中打开 ${icon('arrow-up-right','↗')}</button></footer></section></div><div class="fp-search-foot">只搜索当前项目的卡片 · 标题与完整正文 <span>↑↓ 切换预览　↵ 明确打开</span></div></section></div>`;
$('#fp-search-close').onclick=()=>closeSearch();$('.fp-backdrop').onmousedown=e=>{if(e.target===e.currentTarget)closeSearch()};$('#fp-query').oninput=e=>{search.q=e.target.value;search.pending=true;$('#fp-open-result').disabled=true;$('#fp-result-count').textContent='正在搜索…';clearTimeout(search.debounce);if(!e.isComposing)search.debounce=setTimeout(runSearch,200);persistSearch()};$('#fp-query').oncompositionend=()=>{clearTimeout(search.debounce);search.debounce=setTimeout(runSearch,200)};$('#fp-query').onkeydown=e=>{if(e.isComposing)return;if(e.key==='ArrowDown'){e.preventDefault();$('#fp-result-list button')?.focus()}else if(e.key==='Enter'){e.preventDefault();if(search.pending)runSearch();else openResult()}};
$('#fp-clear-query').onclick=()=>{search.q='';$('#fp-query').value='';runSearch()};$('#fp-clear-all').onclick=()=>{search.q='';search.tags=[];$('#fp-query').value='';runSearch()};$('#fp-filter-tags').onclick=()=>searchPopover('tags');$('#fp-history').onclick=()=>searchPopover('history');$('#fp-match-info').onclick=()=>searchPopover('info');$('#fp-preview-back').onclick=()=>$('.fp-search').classList.remove('show-preview');$('#fp-open-result').onclick=openResult;
$('.fp-search').onkeydown=e=>{e.stopPropagation();if(e.isComposing)return;if(e.key==='Escape'){e.preventDefault();if(search.pop){search.pop=null;$('#fp-search-pop').innerHTML=''}else closeSearch()}if(e.key==='Tab'){const focusable=$$('button:not([disabled]),input,[tabindex="0"]',$('.fp-search')).filter(el=>el.offsetParent!==null);const first=focusable[0],last=focusable.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}};drawSearchEngineStatus();if(!searchLoadStarted)loadSearchLibraries();runSearch();$('#fp-query').focus();$('#fp-query').setSelectionRange(search.q.length,search.q.length)
}
function closeSearch(){if(!search?.open)return;search.scroll=$('#fp-preview-content')?.scrollTop||0;clearTimeout(search.debounce);recordSearch();search.open=false;$('#modalHost').innerHTML='';$('#modalHost').hidden=true;returnFocus?.focus?.()}
function runSearch(){if(!search?.open)return;clearTimeout(search.debounce);search.pending=false;const changed=search.lastQuery!==search.q;search.scroll=changed?0:($('#fp-preview-content')?.scrollTop||search.scroll||0);if(changed)search.hit=0;search.lastQuery=search.q;const u=units(search.q),invalid=search.tags.some(id=>!tag(id));search.results=invalid?[]:project().nodes.filter(n=>n.type==='card'&&search.tags.every(id=>(n.tags||[]).includes(id))&&u.every(q=>fold(n.title).includes(q)||fold(plain(n)).includes(q))).sort((a,b)=>{const rank=n=>u.length&&u.every(q=>fold(n.title).includes(q))?0:u.some(q=>fold(n.title).includes(q))?1:2;return rank(a)-rank(b)||(b.updatedAt||0)-(a.updatedAt||0)||a.id.localeCompare(b.id)});if(!search.results.some(n=>n.id===search.preview)){search.preview=search.results[0]?.id||null;search.hit=0;search.scroll=0}$('#fp-filter-count').textContent=search.tags.length?`(${search.tags.length})`:'';$('#fp-selected-tags').innerHTML=search.tags.map(id=>`<button class="fp-tag" data-remove-filter="${id}">${esc(tagLabel(id))} ×</button>`).join('');$$('[data-remove-filter]').forEach(el=>el.onclick=()=>{search.tags=search.tags.filter(id=>id!==el.dataset.removeFilter);runSearch()});$('#fp-match-info').hidden=!u.length;$('#fp-result-count').textContent=invalid?'存在已删除标签，请先移除':`${search.results.length} 张卡片`;$('#fp-result-list').innerHTML=search.results.length?search.results.map(n=>{const rich=document.createElement('div');rich.innerHTML=sanitize(n.bodyHtml||'');const images=$$('img',rich);const b=plain(n),positions=u.map(q=>fold(b).indexOf(q)).filter(i=>i>=0),start=positions.length?Math.max(0,Math.min(...positions)-25):0;return `<button class="fp-result ${n.id===search.preview?'active':''}" data-result="${n.id}" role="option" aria-selected="${n.id===search.preview}"><div class="fp-result-title">${highlight(n.title||'未命名卡片',u)}</div><div class="fp-result-excerpt"><p>${start?'…':''}${highlight(b.slice(start,start+130),u)}${b.length>start+130?'…':''}${!b.trim()&&images.length?images.length+' 张图片':''}</p>${images[0]?`<img src="${esc(images[0].src)}" alt="正文图片预览">`:''}</div><div>${(n.tags||[]).map(tagHTML).join('')}</div></button>`}).join(''):`<div class="fp-empty"><span>${icon('search','⌕')}</span><h3>${invalid?'标签已失效':'没有找到卡片'}</h3><p>${invalid?'移除已删除标签后重新搜索':'试试修改关键词，或清空部分标签条件'}</p>${invalid?'<button id="fp-remove-invalid" class="fp-control">移除失效标签</button>':''}</div>`;if($('#fp-remove-invalid'))$('#fp-remove-invalid').onclick=()=>{search.tags=search.tags.filter(id=>tag(id));runSearch()};$$('[data-result]').forEach(el=>{el.onclick=()=>{search.preview=el.dataset.result;search.hit=0;search.scroll=0;drawPreview();$$('[data-result]').forEach(b=>{b.classList.toggle('active',b===el);b.setAttribute('aria-selected',b===el)});$('.fp-search').classList.add('show-preview')};el.onkeydown=e=>{if(e.isComposing)return;let i=search.results.findIndex(n=>n.id===el.dataset.result);if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();i=Math.max(0,Math.min(search.results.length-1,i+(e.key==='ArrowDown'?1:-1)));search.preview=search.results[i].id;search.hit=0;search.scroll=0;drawPreview();$$('[data-result]').forEach(b=>b.classList.toggle('active',b.dataset.result===search.preview));$(`[data-result="${search.preview}"]`).focus()}else if(e.key==='Enter'){e.preventDefault();search.preview=el.dataset.result;openResult()}}});drawPreview();persistSearch()}
function ranges(text,u){const f=fold(text),map=[];let at=0;for(const char of text){const normalized=fold(char);for(let i=0;i<normalized.length;i++)map.push([at,at+char.length]);at+=char.length}const out=[];for(const term of u){let i=0;while(term&&(i=f.indexOf(term,i))!==-1){out.push([map[i]?.[0]??i,map[i+term.length-1]?.[1]??i+term.length]);i+=Math.max(1,term.length)}}out.sort((a,b)=>a[0]-b[0]);const merged=[];for(const r of out){if(merged.length&&r[0]<merged.at(-1)[1])merged.at(-1)[1]=Math.max(merged.at(-1)[1],r[1]);else merged.push(r)}return merged}
function documentIndex(root){let text='',nodes=[];const visit=e=>{if(e.nodeType===3){nodes.push({node:e,start:text.length,end:text.length+e.textContent.length});text+=e.textContent;return}if(e.nodeType!==1||e.matches('script,style,[data-fp-ui]'))return;if(e.tagName==='BR'){text+='\n';return}for(const child of e.childNodes)visit(child);if(e!==root&&e.matches('p,div,h1,h2,h3,li,tr,td,th,blockquote,pre,figcaption'))text+='\n'};visit(root);return{text,nodes}}
function highlight(text,u,navigate=false){const matches=ranges(text,u);let end=0,out='';matches.forEach(([a,b],i)=>{out+=esc(text.slice(end,a))+`<mark ${navigate?`data-hit="${i}" class="${i===search.hit?'current':''}"`:''}>`+esc(text.slice(a,b))+'</mark>';end=b});return out+esc(text.slice(end))}
function richMatches(root,u){const {text,nodes}=documentIndex(root),hits=ranges(text,u);for(const item of nodes){const local=hits.map((h,i)=>[Math.max(h[0],item.start)-item.start,Math.min(h[1],item.end)-item.start,i]).filter(h=>h[1]>h[0]);if(!local.length)continue;let out=document.createDocumentFragment(),at=0;for(const [a,b,i]of local){out.append(document.createTextNode(item.node.textContent.slice(at,a)));const mark=document.createElement('mark');mark.dataset.hit=i;mark.textContent=item.node.textContent.slice(a,b);out.append(mark);at=b}out.append(document.createTextNode(item.node.textContent.slice(at)));item.node.replaceWith(out)}return hits.length}
function drawPreview(){const n=card(search.preview),container=$('#fp-preview-content');$('#fp-open-result').disabled=!n||search.pending;if(!n){container.innerHTML='<div class="fp-empty"><h3>让想法浮现</h3><p>在左侧输入关键词或选择标签</p></div>';$('#fp-preview-nav').innerHTML='';return}const u=units(search.q);container.innerHTML=`<p class="fp-eyebrow">卡片预览 · 不改变画布</p><h2>${highlight(n.title||'未命名卡片',u)}</h2><div class="fp-preview-tags">${(n.tags||[]).map(tagHTML).join('')}</div><div class="fp-preview-body fp-body">${n.bodyHtml?sanitize(n.bodyHtml):esc(n.body||'').replace(/\n/g,'<br>')}</div>`;const count=richMatches($('.fp-preview-body'),u);search.hit=Math.min(search.hit,Math.max(0,count-1));$$('[data-hit]',container).forEach(e=>e.classList.toggle('current',Number(e.dataset.hit)===search.hit));$('#fp-preview-nav').innerHTML=count?`<button id="fp-hit-prev" class="fp-icon" title="上一个命中" ${search.hit===0?'disabled':''}>↑</button><span>${search.hit+1} / ${count}</span><button id="fp-hit-next" class="fp-icon" title="下一个命中" ${search.hit===count-1?'disabled':''}>↓</button>`:'正文预览';const locate=()=>{const hit=$(`[data-hit="${search.hit}"]`,container);if(hit)container.scrollTop+=hit.getBoundingClientRect().top-container.getBoundingClientRect().top-container.clientHeight*.35};const move=d=>{search.hit+=d;search.scroll=0;drawPreview()};if(count){$('#fp-hit-prev').onclick=()=>move(-1);$('#fp-hit-next').onclick=()=>move(1)}if(search.scroll)container.scrollTop=search.scroll;else if(count)requestAnimationFrame(locate);else container.scrollTop=0;container.onscroll=()=>{search.scroll=container.scrollTop};$$('img',container).forEach(img=>img.ondblclick=()=>viewImage(img));$$('a',container).forEach(a=>a.onclick=e=>{e.preventDefault();if(/^https?:|mailto:/i.test(a.href))window.open(a.href,'_blank','noopener,noreferrer')})}
function openResult(){if(search.pending){runSearch();return}const n=card(search.preview);if(!n){runSearch();return}recordSearch(true);const id=n.id,terms=units(search.q),hit=search.hit,wasOpen=!!editorId;closeSearch();fw().select([id]);fw().centerOn?.(id);followSelection();fw().render();if(wasOpen){if(editorId!==id)openEditor(id);findState={terms,hit};drawEditorFind()}}
function searchPopover(type){if(search.pop===type){search.pop=null;$('#fp-search-pop').innerHTML='';return}search.pop=type;const host=$('#fp-search-pop');if(type==='tags'){host.innerHTML=`<div class="fp-search-pop"><input id="fp-tag-filter" placeholder="查找已有标签" aria-label="查找已有标签"><div id="fp-tag-options">${project().tags.map(t=>`<label data-option-name="${esc(t.name)}"><input type="checkbox" value="${t.id}" ${search.tags.includes(t.id)?'checked':''}>${tagHTML(t.id)}</label>`).join('')||'<p>没有匹配的标签</p>'}</div><button id="fp-pop-done">完成</button></div>`;$('#fp-tag-filter').oninput=e=>$$('[data-option-name]').forEach(l=>l.hidden=!fold(l.dataset.optionName).includes(fold(e.target.value)));$$('#fp-tag-options input').forEach(el=>el.onchange=()=>{search.tags=el.checked?[...search.tags,el.value]:search.tags.filter(id=>id!==el.value);runSearch()});$('#fp-pop-done').onclick=()=>{host.innerHTML='';search.pop=null}}
else if(type==='info'){host.innerHTML=`<div class="fp-search-pop"><strong>同时包含：${units(search.q).map(esc).join('、')}</strong><p>支持双引号连续文字、英文大小写与全半角。</p><p>不区分英文大小写${searchEngines.opencc==='ready'?'和简繁体':''}；引号中的内容按连续文字匹配。</p><p>${searchEngines.jieba==='ready'?'中文分词已就绪':searchEngines.jieba==='failed'?'中文专业分词不可用，暂用浏览器规则，结果可能不同':'中文分词正在加载，当前暂用浏览器规则'}。${searchEngines.opencc==='ready'?'简繁匹配已就绪':searchEngines.opencc==='failed'?'简繁匹配不可用，目前按原字形匹配':'简繁匹配正在加载，目前按原字形匹配'}。</p>${/["“][^"”]*$/.test(search.q)?'<p>可补全右引号</p>':''}</div>`}
else {host.innerHTML=`<div class="fp-search-pop fp-history-pop"><div class="fp-between"><strong>最近搜索</strong><button id="fp-clear-history" class="fp-subtle">清空历史</button></div>${search.history.map((h,i)=>`<div class="fp-history-item"><button data-history="${i}"><strong>${esc(h.q)||'仅标签'}</strong><div>${h.tags.map(tagHTML).join('')}</div></button><button data-delete-history="${i}" aria-label="删除搜索历史">×</button></div>`).join('')||'<p>还没有搜索记录</p>'}<div id="fp-history-undo"></div></div>`;const remove=i=>{const old=clone(search.history);search.historyDeleted=historyKey({q:search.q,tags:search.tags});search.history=i===null?[]:search.history.filter((h,j)=>j!==i);persistSearch();search.pop=null;searchPopover('history');$('#fp-history-undo').innerHTML='<span>历史已移除</span><button id="fp-undo-history">撤销</button>';$('#fp-undo-history').onclick=()=>{search.history=old;search.historyDeleted=null;persistSearch();search.pop=null;searchPopover('history')}};$('#fp-clear-history').onclick=()=>remove(null);$$('[data-delete-history]').forEach(el=>el.onclick=()=>remove(Number(el.dataset.deleteHistory)));$$('[data-history]').forEach(el=>el.onclick=()=>{const h=search.history[Number(el.dataset.history)];search.q=h.q;search.tags=[...h.tags];$('#fp-query').value=h.q;host.innerHTML='';search.pop=null;runSearch()})}}
function openAI(id){flush();const n=card(id);if(!n)return;returnFocus=document.activeElement;const host=$('#modalHost');host.hidden=false;host.innerHTML=`<div class="fp-backdrop"><section class="fp-ai" role="dialog" aria-modal="true" aria-label="AI 整理示例"><header class="fp-between"><span class="fp-overline">${icon('sparkles','✧')} 按需 AI</span><button id="fp-ai-close" class="fp-icon" aria-label="关闭 AI">×</button></header><h2>给想法一个新的角度</h2><p class="fp-ai-note">本地模拟示例 · 未连接模型 · 不联网查证</p><div class="fp-ai-source"><span>当前卡片</span><strong>${esc(n.title||'未命名卡片')}</strong></div><p>先预览候选，只有你明确添加后才会成为新卡片。</p><div class="fp-ai-actions"><button data-ai="summary">整理为要点</button><button data-ai="questions">列出待思考问题</button></div><div id="fp-ai-candidate"></div><footer>不覆盖原文，不自动连线，不代表事实已核实</footer></section></div>`;const close=()=>{host.innerHTML='';host.hidden=true;returnFocus?.focus?.()};$('#fp-ai-close').onclick=close;$('.fp-backdrop').onmousedown=e=>{if(e.target===e.currentTarget)close()};$('.fp-ai').onkeydown=e=>{e.stopPropagation();if(e.key==='Escape')close();if(e.key==='Tab'){const a=$$('button:not([disabled])',$('.fp-ai'));if(e.shiftKey&&document.activeElement===a[0]){e.preventDefault();a.at(-1).focus()}else if(!e.shiftKey&&document.activeElement===a.at(-1)){e.preventDefault();a[0].focus()}}};$$('[data-ai]').forEach(b=>b.onclick=()=>{const text=b.dataset.ai==='summary'?plain(n).split(/[。！？\n]/).filter(s=>s.trim()).slice(0,5).map(s=>'• '+s.trim()).join('\n')||'• 先补充这张卡片的内容，再整理要点。':`• 「${n.title||'这个想法'}」的关键依据是什么？\n• 还有哪些信息需要补充？\n• 哪些不同角度值得继续探索？`;$('#fp-ai-candidate').innerHTML=`<div class="fp-candidate"><span class="fp-eyebrow">本地模拟候选 · 待你审阅</span><h3>${b.dataset.ai==='summary'?'内容要点':'继续思考'}</h3><div>${esc(text).replace(/\n/g,'<br>')}</div><button id="fp-add-candidate" class="fp-primary">＋ 添加为新卡片</button></div>`;$('#fp-add-candidate').onclick=()=>{if(!card(id)){fw().toast('原卡片已删除，请重新选择');return}fw().transact('添加模拟候选卡片',()=>project().nodes.push({id:fw().uid(),type:'card',x:n.x+n.w+48,y:n.y+40,w:n.w,h:n.h,title:b.dataset.ai==='summary'?'内容要点（模拟候选）':'继续思考（模拟候选）',body:text,tags:[],color:n.color,updatedAt:Date.now(),origin:{kind:'ai',adopted:false,sourceCardId:id,at:new Date().toISOString()}}));fw().toast('候选已添加为新卡片，原文保留');close()}});$('#fp-ai-close').focus()}
function render(){refreshTagColors();if(editorId&&editorProject!==project().id){closeEditor();if(search?.open)closeSearch();search=null;return}if(editorId){const body=$('#fp-body'),n=card(editorId);if((!n&&body)||(n&&!body))renderEditor();else if(n&&body&&!before&&!body.contains(document.activeElement)&&document.activeElement!==$('#fp-title')){if(serializeBody(body)!==(n.bodyHtml||'')){blockSelection=[];imageTarget=null;$('#fp-image-tools')?.remove();body.innerHTML=n.bodyHtml?sanitize(n.bodyHtml):(n.body||'').split('\n').map(p=>`<p>${esc(p)||'<br>'}</p>`).join('');ensureBlocks()}$('#fp-title').value=n.title||'';$('#fp-card-tags').innerHTML=(n.tags||[]).map(tagHTML).join('')}followSelection()}}
function mount(){window.addEventListener('keydown',e=>{if(e.isComposing||!editorId)return;if(e.key==='Escape'&&e.target.closest('#fp-tag-manager')){e.preventDefault();e.stopImmediatePropagation();if(tagColorId)closeTagColors(true);else $('#fp-tags-done')?.click();return}if(e.key==='Escape'&&$('#fp-insert')?.children.length){e.preventDefault();e.stopImmediatePropagation();dismissBlockMenu();return}if(e.target.closest('#editorHost')&&!e.target.closest('#fp-body')&&e.key==='Escape'){e.stopPropagation();markSelection([])}},true);window.addEventListener('fwsavestate',()=>{if(fw().getSaveStatus?.().ok===false)saveStatus('保存失败 · 点击重试')});document.addEventListener('pointerdown',e=>{if(tagColorId&&!e.target.closest('.fp-tag-palette,[data-tag-color]'))closeTagColors();if(search?.open&&search.pop&&!e.target.closest('#fp-search-pop,#fp-filter-tags,#fp-history,#fp-match-info')){search.pop=null;const p=$('#fp-search-pop');if(p)p.innerHTML=''}});document.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'&&!e.target.closest('[contenteditable],input,textarea')){e.preventDefault();openSearch()}});window.addEventListener('beforeunload',()=>{flush();if(search?.open)recordSearch()})}
window.FWPanels={searchEngineStatus:()=>({...searchEngines}),mount,openEditor,followSelection,closeEditor,revealCanvas,openSearch,closeSearch,openAI,render,flush,plain};
})();

/* Local-only, high-fidelity Agent conversation prototype. No network or project writes. */
(() => {
'use strict';
const q=(selector,root=document)=>root.querySelector(selector);
const qa=(selector,root=document)=>[...root.querySelectorAll(selector)];
const esc=value=>window.FW?.escape?window.FW.escape(String(value??'')):String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const icon=name=>window.FW?.icon?window.FW.icon(name):'';
const clone=value=>JSON.parse(JSON.stringify(value));
const clampWidth=value=>Math.max(360,Math.min(420,Math.round(value)));
const source=(id,title,version)=>({id,title,version,kind:'card'});
const chip=(id,title,deleted=false,kind='card')=>({id,title,deleted,kind});
// 可加入对话的画布对象类型（一个对象一个标签）；连线、独立文字、形状、视频暂不支持。
const chipKinds={
  card:{icon:'card',label:'卡片'},
  image:{icon:'image',label:'图片'},
  pdf:{icon:'file',label:'PDF'},
  frame:{icon:'frame',label:'分区'},
  group:{icon:'copy',label:'组合'}
};
const attachableTypes=Object.keys(chipKinds);
const unsupportedChipLabels={shape:'形状',text:'独立文字',video:'视频',stroke:'笔迹'};
const chipIcon=kind=>(chipKinds[kind]||chipKinds.card).icon;
const slashCommands=[
  {id:'多空',name:'/多空',description:'多空对照：分别列出多方与空方最强论据，各带证据锚点，结尾指出哪条证据能改变结论',template:'对当前问题做多空对照：多方与空方各给最强论据和证据锚点，最后说明哪条新证据会改变结论。',reply:'多方最强论据是外部客户已完成设计导入，且先进制程验证为后续晶圆采购提供入口。\n\n空方最强论据是当前披露仍停留在工程批或 NRE，尚不能证明稳定量产收入。\n\n能改变结论的新证据是同一客户给出明确量产节点、采购量，并在后续财报中出现对应外部晶圆收入。'},
  {id:'证伪',name:'/证伪',description:'证伪清单：把结论拆成可证伪命题，逐条写出推翻条件与材料缺口',template:'把当前结论拆成可证伪命题：逐条列出若出现什么证据则推翻，以及现有材料还缺什么。',reply:'命题一：外部订单可转为量产收入；若客户长期停留在工程批且没有采购承诺，这一推断即被推翻。\n\n命题二：先进制程验证足以支持收入预测；若良率或交期未通过客户验收，收入仍不应进入基准情景。\n\n当前材料缺口包括客户身份、量产节点、采购数量和收入确认期间，需逐项补证。'},
  {id:'财报',name:'/财报',description:'财报拆解：区分业务期间、统计口径、收入结构与一次性项，分开事实与推断',template:'拆解这份财报材料：业务期间与口径、收入结构、一次性项目分别核对；事实与推断分开标注。',reply:'业务期间与口径：先区分本季度披露、合同签署时点与实际收入确认期间。\n\n收入结构：外部晶圆、代工服务与其他业务分别记录，不能把 NRE 或预付款直接等同量产收入。\n\n一次性项目单独列示；事实仅引用已披露数字，量产放量与后续利润率改善属于待验证推断。'}
];
const slashSources=()=>[source('card-1','先把“大问题”拆开','v3'),source('card-2','把进展与预期分开','v2')];
function slashReply(conversation,text){
  const command=slashCommands.find(item=>text.startsWith(item.template.slice(0,14)));if(!command)return null;
  return {text:conversation.projectId==='demo-intc'?command.reply:'已按该命令整理当前项目的问题框架；请通过 @ 加入本项目卡片后再核对具体证据。',sources:conversation.projectId==='demo-intc'?slashSources():[]};
}
const chipKindLabel=kind=>(chipKinds[kind]||chipKinds.card).label;
let host=null,entry=null,workspace=null,activeOverlay=null,menu=null,menuAnchor=null,narrowReturnButton=null,narrowReturn=null,resetSnapshot=null;
let inertRecords=[],requestReturn=null,feedback=null,noticePopover=null,conversationSearch=null;
// 会话列表视图：面板主区在「对话」和「会话列表」之间切换，不另开一列。
let listView=false,listQuery='',listMenu=null,listStatusFilter=new Set(),listTime='all';
const streams=new Map();
let draftEditor=null,mentionPicker=null,editorOwner=null,explicitMention=null,quoteButton=null,quoteSelection=null,slashPicker=null,slashState=null;
const draftParts=conversation=>conversation.draftParts??[conversation.draft];
const draftReferences=conversation=>draftParts(conversation).filter(part=>typeof part!=='string'&&part.kind!=='quote');
const draftHistory=conversation=>conversation.draftHistory??={undo:[],redo:[]};
const draftText=parts=>parts.map(part=>typeof part==='string'?part:part.kind==='quote'?'〔'+part.title+'：“'+part.text+'”〕':'〔'+part.title+'〕').join('');
const draftCoordinates=parts=>parts.map(part=>typeof part==='string'?part:'\uFFFC').join('');
function storeDraft(conversation,parts,selection){
  conversation.draftParts=parts;
  conversation.draft=draftText(parts);
  conversation.draftSelection=selection;
}
function closeSlashPicker(){slashPicker?.remove();slashPicker=null;slashState=null}
function slashTrigger(){
  if(!draftEditor||editorOwner!==current())return null;const selection=draftEditor.selection,coordinates=draftCoordinates(draftParts(current())),before=coordinates.slice(0,selection.start),match=before.match(/(?:^|\s)\/([^\s/]*)$/);if(!match)return null;
  const start=selection.start-match[0].length+(match[0].startsWith('/')?0:1),query=match[1],commands=slashCommands.filter(command=>command.id.startsWith(query));return commands.length?{start,end:selection.end,query,commands}:null;
}
function drawSlashPicker(){
  if(!slashState||!slashPicker)return;slashState.active=Math.min(slashState.active,slashState.commands.length-1);slashPicker.innerHTML=slashState.commands.map((command,index)=>`<button type="button" data-slash-command="${command.id}" aria-selected="${index===slashState.active}"><strong>${command.name}</strong><span>${esc(command.description)}</span></button>`).join('');qa('[data-slash-command]',slashPicker).forEach(button=>button.addEventListener('click',()=>chooseSlashCommand(button.dataset.slashCommand)));
}
function updateSlashPicker(){
  const trigger=slashTrigger();if(!trigger){closeSlashPicker();return}slashState={...trigger,active:slashState?Math.min(slashState.active,trigger.commands.length-1):0};
  if(!slashPicker){slashPicker=document.createElement('div');slashPicker.id='agent-slash-picker';slashPicker.className='agent-slash-picker';slashPicker.setAttribute('role','listbox');slashPicker.setAttribute('aria-label','斜杠命令');q('.agent-panel',host).append(slashPicker);const composer=q('#agent-composer',host).getBoundingClientRect();slashPicker.style.left=composer.left+12+'px';slashPicker.style.right=Math.max(8,innerWidth-composer.right+12)+'px';slashPicker.style.bottom=Math.max(8,innerHeight-composer.top+8)+'px';slashPicker.addEventListener('pointerdown',event=>event.preventDefault())}drawSlashPicker();
}
function chooseSlashCommand(id){
  const command=slashCommands.find(item=>item.id===id),trigger=slashState;if(!command||!trigger)return;draftEditor?.replace(trigger.start,trigger.end,[command.template]);closeSlashPicker();draftEditor?.focus();
}
function unmountDraft(){
  mentionPicker?.destroy();draftEditor?.destroy();
  mentionPicker=null;draftEditor=null;editorOwner=null;explicitMention=null;
}
function referenceFor(node,projectId){
  return {id:node.id,projectId,title:node.title||'未命名对象',kind:node.type};
}
function turnMaterials(conversation){
  const references=draftReferences(conversation),fixed=conversation.fixed;
  const available=new Map(),missing=new Map();
  for(const item of [...references,...fixed]){
    const node=nodeById(item.id);
    if(node&&(!item.projectId||item.projectId===conversation.projectId))available.set(item.id,referenceFor(node,conversation.projectId));
  }
  for(const item of references)if(!available.has(item.id))missing.set(item.id,item.title);
  return {references,fixed,materials:[...available.values()],missing};
}
function materialHint(conversation){
  if(!conversation.draft.trim())return {hint:''};
  const {references,fixed,materials}=turnMaterials(conversation);
  if(!references.length&&!fixed.length)return {hint:''};
  const ids=[...references,...fixed].map(item=>item.id);
  const deduped=new Set(ids).size<ids.length?' · 已去重':'';
  return {
    tone:'materials',
    hint:`本次发送将使用 ${materials.length} 份材料`,
    detail:`句中引用 ${references.length} 处 · 固定 ${fixed.length} 项${deduped}`
  };
}
function refreshComposerHint(conversation){
  const status=host&&q('#agent-turn-status',host);
  if(!status||!conversation)return;
  const {hint,detail,tone}=composerState(conversation);
  status.textContent=hint;
  status.parentElement.dataset.tone=tone;
  q('#agent-material-detail',host).textContent=detail;
}
function mentionOptions(conversation,query){
  if(current()!==conversation||conversation.projectId!==window.FW.project().id)return [];
  const nodes=window.FW.project().nodes.filter(node=>attachableTypes.includes(node.type));
  const byId=new Map(nodes.map(node=>[node.id,node])), options=[];
  const indistinguishable=new Map();
  const search=query.trim().toLocaleLowerCase();
  for(const [group,items] of [['本对话固定',conversation.fixed],['本句已引用',draftReferences(conversation)],['当前项目',nodes]]){
    for(const {id} of items){
      const node=byId.get(id);if(!node)continue;
      byId.delete(id);
      const ref=referenceFor(node,conversation.projectId);
      const summary=(node.body||'').replace(/\s+/g,' ').trim();
      if(![ref.title,summary].some(value=>value.toLocaleLowerCase().includes(search)))continue;
      const preview=chipKindLabel(ref.kind)+' · '+(summary.slice(0,100)||id);
      const option={...ref,group,summary:preview};
      const key=JSON.stringify([ref.title,preview]);
      const first=indistinguishable.get(key);
      if(first){
        first.summary=first.id+' · '+preview;
        option.summary=id+' · '+preview;
      }else indistinguishable.set(key,option);
      options.push(option);
    }
  }
  return options;
}
function queryAtCaret(conversation){
  if(!draftEditor||editorOwner!==conversation||draftEditor.composing)return null;
  const {start,end}=draftEditor.selection();
  const text=draftCoordinates(draftParts(conversation));
  if(explicitMention){
    const anchor=explicitMention,query=text.slice(anchor.start,end);
    if(start===anchor.start&&end===anchor.end&&text===anchor.text)return {start,end,query:''};
    if(start===end&&end>=anchor.start&&text.slice(end)===anchor.suffix&&text.startsWith(anchor.prefix)&&!/[\s@\uFFFC]/u.test(query)){
      return {start:anchor.start,end,query};
    }
    explicitMention=null;
  }
  if(start!==end)return null;
  const prefix=text.slice(0,end);
  const match=prefix.match(/@([^@\s\uFFFC]*)$/u);
  if(!match||/[\w.]/.test(prefix.charAt(match.index-1)))return null;
  return {start:match.index,end,query:match[1]};
}

function fixtures(){
  const projectId='demo-intc';
  const parts=['外部代工订单能否转成量产收入？请对照', {id:'card-1',projectId,title:'先把“大问题”拆开',kind:'card'}, '和', {id:'card-2',projectId,title:'把进展与预期分开',kind:'card'}, '，先给出判断条件，再核对还缺哪些证据。'];
  return [
    {id:'finance',lastActiveAt:Date.now()-2*60*1000,label:'INTC｜外部代工订单能否转成量产收入',threadId:'thread-demo-0ffd2edd-4d6f-9a31-8f12',draft:'',model:'Luna',plan:false,busy:false,scroll:0,initialBottom:true,followStream:true,initialMessageId:'finance-user-1',named:true,
      fixed:[chip('card-4','我的工作笔记')],
      receipts:[{label:'回答回执',requestId:'req-demo-0ffd2edd',turnId:'turn-demo-0001',model:'Luna'}],
      messages:[
        {id:'finance-user-0',role:'user',text:'先帮我看一眼这次财报，哪些地方最容易混淆。',turnIndex:0},
        {id:'finance-ai-0',role:'assistant',model:'Luna',status:'已完成',completedAt:'10:38',text:'先分别记录已披露的数字、管理层的解释，以及还需要核对的问题。',turnIndex:0},
        {id:'finance-receipt-0',role:'receipt',turnId:'finance-ai-0',turnIndex:0,outcome:'已批准',label:'已批准 · 演示',command:'read_canvas_cards(["card-1", "card-2"])'},
        {id:'finance-user-1',role:'user',text:draftText(parts),parts,turnIndex:1,fixedSnapshot:[{...chip('card-4','我的工作笔记'),projectId}]},
        {id:'finance-ai-1',role:'assistant',model:'Luna',status:'已完成',completedAt:'10:42',text:'结论：外部订单有机会转成量产收入，但目前只能列为“有条件验证”，不能直接纳入基准预测。\n\n量产成立需同时满足三项条件：客户完成设计导入并给出量产节点；18A / 14A 的良率与交期通过验证；合作从工程批或 NRE 转为带采购量的晶圆承诺。\n\nQ1 基线尚不足以证明外部量产收入规模。下一步还需核对订单口径：它究竟是意向、预付款、NRE，还是不可取消的量产采购承诺。',sources:[source('card-1','先把“大问题”拆开','v3'),source('card-2','把进展与预期分开','v2'),source('card-3','下一次阅读，带着这些问题','v1')],expanded:false,turnIndex:1},
        {id:'finance-artifact-1',role:'artifact',cardId:'artifact-checklist-v1',title:'外部代工量产条件｜检查清单 v1',status:'可编辑成果',body:'1. 订单：客户与采购量明确，且不只是一笔 NRE 或预付款。\n2. 验证：制程良率、交期和量产节点已通过客户确认。\n3. 收入：财报口径开始确认外部晶圆收入，并能与交付节奏对应。'}
      ]},
    {id:'valuation',lastActiveAt:Date.now()-25*60*1000,label:'INTC｜最新披露核对',threadId:'thread-demo-7ac21f09-81b3-4d52-a90e',draft:'继续核对项目里的最新披露；需要运行命令时先问我。',model:'Terra',plan:true,busy:false,scroll:0,initialBottom:true,followStream:true,named:true,
      fixed:[chip('missing-valuation','旧估值卡',true)],
      receipts:[],
      messages:[
        {id:'valuation-user-1',role:'user',text:'继续核对项目里的最新披露；需要运行命令时先问我。',turnIndex:0},
        {id:'valuation-ai-1',role:'assistant',model:'Terra',status:'等待批准',text:'我会先核对项目研究摘录，再把已披露事实与仍待验证的假设分开。',turnIndex:0},
        {id:'valuation-request-1',role:'request',turnId:'valuation-ai-1',turnIndex:0,model:'Terra',token:'request-demo-7ac21f09',title:'需要批准',description:'Codex 请求搜索项目内的 INTC 研究摘录，以核对最新外部代工披露。命令只读取文件，不会修改画布。',reason:'目标：当前项目 · INTC',command:'rg -n "external|foundry|18A|NRE|量产" "./INTC 研究/"',decisions:['accept','reject','cancel']},
        {id:'valuation-request-2',role:'request',turnId:'valuation-approval-2',turnIndex:0,model:'Terra',token:'request-demo-7ac21f09-followup',title:'需要批准',description:'补充核对已保存的访谈摘录，确认量产节点与采购承诺是否来自同一客户。',reason:'目标：当前项目 · INTC',command:'rg -n "客户|量产节点|采购承诺" "./INTC 研究/访谈/"',decisions:['accept','reject','cancel'],queued:true},
        {id:'valuation-note-1',role:'note',turnIndex:0,text:'命令尚未执行；批准、拒绝与取消会留下不同的回合回执。'}
      ]},
    {id:'external-demo',lastActiveAt:Date.now()-26*60*60*1000,label:'外部会话｜Foundry 交叉验证',threadId:'thread-demo-external-foundry',draft:'',model:'Luna',plan:false,busy:false,scroll:0,initialBottom:true,followStream:true,named:true,external:true,
      fixed:[{...chip('card-1','先把“大问题”拆开'),projectId},{...chip('card-2','把进展与预期分开'),projectId}],receipts:[],
      messages:[
        {id:'external-user-1',role:'user',text:'请交叉验证 Foundry 外部订单口径，重点看工程服务与量产采购的区别。'},
        {id:'external-ai-1',role:'assistant',model:'Luna',status:'已完成',completedAt:'周一 11:08',text:'交叉验证时，我会把“客户表达合作意愿”与“不可取消的采购承诺”分开。前者只支持跟踪，后者才可进入量产收入假设。\n\n当前外部会话不会自动获得见岔画布材料；每次发送前都会列出实际外传内容并请你确认。'}
      ]}
  ];
}
// 随手记项目的演示对话：只用来证明「对话归属随项目」，不含 INTC 卡片引用。
function scratchFixtures(){
  return [
    {id:'scratch-notes',lastActiveAt:Date.now()-9*24*60*60*1000,label:'研究随手记',threadId:'thread-demo-scratch-3c9f1a',draft:'',model:'Luna',plan:false,busy:false,scroll:0,initialBottom:true,followStream:true,named:true,
      fixed:[],receipts:[],
      messages:[
        {id:'scratch-user-1',role:'user',text:'这段对话属于「随手记」。切换项目后，草稿、句中引用和固定项都跟着回来。'},
        {id:'scratch-ai-1',role:'assistant',model:'Luna',status:'已完成',completedAt:'昨天 16:20',text:'已记住这个边界：对话跟随所属项目，不跟随当前画布。这里没有引用任何其他项目的卡片。'}
      ]}
  ];
}
const projectLabel=projectId=>window.FW?.data?.projects?.find(project=>project.id===projectId)?.name||'无项目';
// 每段演示对话在创建时写入 projectId + projectName 快照，标签与跳转都读这个快照。
function fixturesFor(projectId){
  const conversations=projectId==='demo-intc'?fixtures():projectId==='scratch'?scratchFixtures():[];
  conversations.forEach(conversation=>{conversation.projectId=projectId;conversation.projectName=projectLabel(projectId)});
  return conversations;
}
const projectStates=new Map(),externalConversations=new Map();
function freshState(projectId){
  const conversations=fixturesFor(projectId);
  return {projectId,newCounter:0,open:false,full:false,narrowMain:false,width:400,selected:conversations[0]?.id||null,conversations};
}
let state=freshState(window.FW?.project?.()?.id);
projectStates.set(state.projectId,state);
const current=()=>state.conversations.find(conversation=>conversation.id===state.selected&&conversation.projectId===state.projectId)||null;
function canvasChanged(){
  const project=window.FW.project(),switched=state.projectId!==project.id;
  if(switched){
    if(host)saveScroll();
    closeOverlay(false);closeMenu(false);narrowReturn=null;requestReturn=null;
    const previous=state;if(feedback)feedback.textContent='';
    state=projectStates.get(project.id)||freshState(project.id);
    projectStates.set(project.id,state);
    Object.assign(state,{open:previous.open,full:previous.full,width:previous.width,narrowMain:previous.narrowMain});
    const toastHost=q('#toast');if(toastHost?.querySelector('[data-agent-jump]'))toastHost.hidden=true;
  }
  const conversation=current();
  for(const owner of state.conversations)if(owner.projectId===project.id)for(const item of owner.messages)if(item.role==='artifact'){
    const node=project.nodes.find(node=>node.id===item.cardId);if(node&&node.title!==item.title){item.title=node.title;if(host){const title=q(`[data-message-id="${item.id}"] .agent-artifact-title`,host);if(title)title.textContent=node.title}}
  }
  let changed=false;
  for(const owner of state.conversations)for(const item of owner.fixed){
    const node=project.nodes.find(node=>node.id===item.id);
    const title=node?(node.title||'未命名对象'):item.title;
    if(title!==item.title||!!item.deleted!==!node){Object.assign(item,{title,deleted:!node});if(owner===conversation)changed=true}
  }
  refreshIndicators();
  if(!host)return;
  if(switched){if(state.open)render();else{unmountDraft();host.replaceChildren()}updateJumpEntry();return}
  // 快照只跟随「对话自己的项目」更新（项目改名时同步），绝不借用当前画布的项目名。
  for(const owner of state.conversations)if(owner.projectId===project.id)owner.projectName=project.name;
  const scopeLabel=conversationScopeName();
  const scope=q('.agent-scope',host);if(scope&&scope.textContent!==scopeLabel){scope.textContent=scopeLabel;scope.title='对话所属项目：'+scopeLabel+' · 对话演示仅本次页面保留 · 刷新后重置'}
  scope?.toggleAttribute('data-same-project',conversation?.projectId===project.id);
  if(changed)refreshContext(conversation);
  else if(!host.hidden)refreshComposerHint(conversation);
  updateJumpEntry();
}
function refreshContext(conversation,removedIndex){
  const groups=q('.agent-context-groups',host);
  if(groups){
    const expanded=q('details',groups)?.open;
    const active=document.activeElement,restoreFocus=groups.contains(active)||removedIndex!==undefined;
    const buttons=removedIndex===undefined&&active?.matches('.agent-chip-open')?'.agent-chip-open':'.agent-chip-remove';
    const index=removedIndex??qa(buttons,groups).indexOf(active);
    const scrollTop=groups.scrollTop;
    groups.innerHTML=contextGroup(conversation.fixed);
    const details=q('details',groups);
    if(details)details.open=!!expanded;
    groups.scrollTop=scrollTop;
    if(restoreFocus){
      const targets=qa(buttons,groups);
      const next=targets[Math.min(index,targets.length-1)]||q('summary',groups)||q('#agent-draft',host);
      next?.focus();
    }
  }
  refreshComposerHint(conversation);updateNewContent();refreshStatusBar(conversation);
}
function target(){return {projectId:state.projectId,conversation:current()}}
function conversationScopeName(){return current()?.projectName||projectLabel(state.projectId)}
function nodeById(id){return window.FW.project().nodes.find(node=>node.id===id)}
// 归属守卫：对话所属项目与当前画布项目不同时，一律不允许加入。
function canAttach(ids,projectId=state.projectId,snapshot=null){
  const panelProjectId=snapshot?.projectId??state.projectId;
  const conversation=snapshot?.conversation??current();
  const canvasProjectId=window.FW.project().id,ownerProjectId=conversation?.projectId||panelProjectId;
  if(panelProjectId!==canvasProjectId||ownerProjectId!==canvasProjectId){
    return {allowed:false,reason:`这段对话属于「${projectLabel(ownerProjectId)}」，切回该项目后可加入`,conversation};
  }
  return {allowed:true,reason:'',conversation};
}
function attach(kind,projectId,ids,target){
  const canvasProjectId=window.FW.project().id;
  if(projectId!==canvasProjectId||state.projectId!==projectId){
    window.FW.toast(`卡片属于「${projectLabel(projectId)}」，无法加入「${projectLabel(state.projectId)}」的对话`);return;
  }
  const verdict=canAttach(ids,projectId,target);
  if(!verdict.allowed){window.FW.toast(verdict.reason);return}
  if(target&&target.conversation!==current()){toast('目标对话已改变，请重新选择操作');return}
  const requested=[...new Set(ids||[])],selected=[...(window.FW.state.selected||[])];
  if(!requested.length||!requested.every(id=>selected.includes(id))){toast('选区已改变，请重新选择当前项目的对象');return}
  const supported=[],unsupported=new Map();
  for(const id of requested){
    const node=nodeById(id);
    if(node&&attachableTypes.includes(node.type)){supported.push(node);continue}
    const type=node?unsupportedChipLabels[node.type]:window.FW.project().edges.some(edge=>edge.id===id)?'连线':null;
    const name=type||'对象';
    unsupported.set(name,(unsupported.get(name)||0)+1);
  }
  const unsupportedMessage=unsupported.size?[...unsupported].map(([name,count])=>`${count} 个${name}`).join('、')+'暂不支持加入提问':'';
  const existing=current();
  if(!supported.length){toast(unsupportedMessage);return}
  const conversation=existing||addConversation();
  let added=0,duplicate=0,preservedSelection=false;
  if(kind==='fixed'){
    for(const node of supported){
      if(conversation.fixed.some(item=>item.id===node.id)){duplicate++;continue}
      conversation.fixed.push(referenceFor(node,projectId));
      added++;
    }
  }else{
    const refs=supported.map(node=>referenceFor(node,projectId));
    const parts=draftParts(conversation),text=draftCoordinates(parts);
    const range=conversation.draftSelection||{start:text.length,end:text.length};
    const position=range.start;
    preservedSelection=range.start!==range.end;
    if(editorOwner===conversation){
      draftEditor.replace(position,position,refs,{focus:false});
    }else{
      const history=draftHistory(conversation);
      history.undo.push({parts,selection:range});history.redo.length=0;
      const caret=position+refs.length;
      storeDraft(conversation,window.FWDraft.splice(parts,position,position,refs),{start:caret,end:caret});
    }
    added=refs.length;
  }
  if(state.open&&!existing)render();
  else if(state.open)refreshContext(conversation);
  else window.FWObjects?.refresh?.();
  updateJumpEntry();
  const jump=()=>{
    if(projectId!==window.FW.project().id||conversation!==current()){toast('目标对话已改变，请重新选择操作');return}
    state.narrowMain=false;
    if(state.open){applyLayout();restoreTranscript()}else openAgent(false);
    draftEditor?.focus();
  };
  const messages=[],single=requested.length===1;
  if(kind==='pending'){
    const title=Array.from(supported[0].title||'未命名对象');
    const preview=title.length>18?title.slice(0,18).join('')+'…':title.join('');
    const objects=single?`〔${preview}〕`:` ${added} 个引用`;
    messages.push(`已插入${objects}到光标处`);
    if(preservedSelection)messages.push('已保留原文');
  }else{
    if(added)messages.push(single?`《${supported[0].title||'未命名对象'}》已固定到本对话`:`已固定到本对话 · 新增 ${added} 个`);
    else if(!single)messages.push('新增 0 个');
    if(duplicate)messages.push((single?'':`${duplicate} 个`)+'已在本对话固定中');
  }
  if(unsupportedMessage)messages.push(unsupportedMessage);
  window.FW.toast(messages.join(' · '),{label:'去输入区',run:jump});
}
function addToTurn(ids,projectId=state.projectId,snapshot=target()){attach('pending',projectId,[...(ids||[])],snapshot)}
function pinToConversation(ids,projectId=state.projectId,snapshot=target()){attach('fixed',projectId,[...(ids||[])],snapshot)}
function focusComposer(){
  state.narrowMain=false;
  if(!state.open)openAgent(false);
  else{applyLayout();restoreTranscript()}
  draftEditor?.focus();
}
function agentState(){
  const conversation=current();
  return {
    open:state.open,
    projectId:state.projectId,
    projectName:conversationScopeName(),
    conversation:conversation?{id:conversation.id,projectId:conversation.projectId,projectName:conversation.projectName,draft:conversation.draft,model:conversation.model,plan:conversation.plan,busy:!!conversation.busy,waiting:!!pendingRequest(conversation)}:null,
    pending:conversation?draftReferences(conversation).map(item=>({...item})):[],
    fixed:conversation?conversation.fixed.map(item=>({...item})):[]
  };
}
window.FWAgent={canvasChanged,target,attach,canAttach,addToTurn,pinToConversation,focusComposer,refreshIndicators,projectStatus,markProjectRead,state:agentState};
const narrow=()=>window.matchMedia('(max-width:963px)').matches;
function toast(message){window.FW?.toast?.(message)}
function autoSize(textarea){if(!textarea)return;textarea.style.height='auto';textarea.style.height=textarea.scrollHeight+'px'}
function saveScroll(){const transcript=q('#agent-transcript',host),conversation=current();if(!host.hidden&&transcript&&conversation){conversation.scroll=transcript.scrollTop;conversation.followStream=transcript.scrollHeight-transcript.scrollTop-transcript.clientHeight<=48}}

function chipHTML(item,index){
  const deleted=item.deleted?' · 不可用':'',type=item.kind||'card';
  const label=chipKindLabel(type)+'「'+esc(item.title)+'」';
  const locate=index===undefined?'':`<button type="button" class="agent-chip-locate" data-agent-locate="${esc(item.id)}" data-agent-title="${esc(item.title)}" aria-label="定位${label}">${icon('target')}</button>`;
  const remove=index===undefined?'':`<button type="button" class="agent-chip-remove" data-agent-remove-chip="fixed" data-chip-index="${index}" title="取消固定" aria-label="取消固定${label}">×</button>`;
  return `<span class="agent-chip ${item.deleted?'agent-chip-deleted':''}" data-chip-kind="${esc(type)}"><span class="agent-chip-icon" aria-hidden="true">${icon(chipIcon(type))}</span><button type="button" class="agent-chip-open" data-agent-open="${esc(item.id)}" data-agent-project="${esc(item.projectId)}" data-agent-title="${esc(item.title)}" aria-label="打开${label}${deleted}">${esc(item.title)}${deleted}</button>${locate}${remove}</span>`;
}
function linkedCardHTML(item,locate=true){
  const title=esc(item.title),id=esc(item.id);
  return `<div class="agent-source-row"><button type="button" class="agent-source-open" data-agent-open="${id}" data-agent-title="${title}" aria-label="打开正文：${title}"><span class="agent-source-title">${title}</span><small class="agent-source-version">${esc(item.version||'')}</small><span class="agent-source-action">打开正文</span></button>${locate?`<button type="button" class="agent-source-locate" data-agent-locate="${id}" data-agent-title="${title}" aria-label="定位画布：${title}">定位画布</button>`:''}</div>`;
}
function sourcesHTML(message){
  const sources=message.sources||[],visible=message.expanded?sources:sources.slice(0,2);
  const inline=message.expanded?'':visible.map((item,index)=>`<button type="button" class="agent-source-open agent-source-number" data-agent-open="${esc(item.id)}" data-agent-title="${esc(item.title)}" aria-label="打开来源 ${index+1}：${esc(item.title)}">[${index+1}]</button>`).join('');
  return `<section class="agent-sources" aria-label="本回答引用的来源">${message.expanded?'':`<div class="agent-source-inline"><span>来源</span>${inline}</div>`}${message.expanded?`<div class="agent-source-details">${sources.map(item=>linkedCardHTML(item)).join('')}</div>`:''}${sources.length>2||message.expanded?`<button type="button" class="agent-expand-sources" data-agent-expand-sources="${esc(message.id)}" aria-expanded="${String(!!message.expanded)}">${message.expanded?'收起来源':`展开其余 ${sources.length-2} 项`}</button>`:''}</section>`;
}
const pendingRequest=conversation=>conversation?.messages.find(message=>message.role==='request');
function notificationItems(){
  const items=[];for(const [projectId,projectState] of projectStates)for(const conversation of projectState.conversations){
    const pending=pendingRequest(conversation);if(pending)items.push({id:projectId+':'+conversation.id+':'+pending.id,projectId,conversationId:conversation.id,messageId:pending.id,project:conversation.projectName,conversation:conversation.label,status:'待批准',time:'刚刚'});
    else if(conversation.failure)items.push({id:projectId+':'+conversation.id+':failure',projectId,conversationId:conversation.id,messageId:conversation.messages.filter(m=>m.failure).at(-1)?.id,project:conversation.projectName,conversation:conversation.label,status:'失败',time:'刚刚'});
    else if(conversation.unreadComplete)items.push({id:projectId+':'+conversation.id+':complete',projectId,conversationId:conversation.id,messageId:conversation.messages.filter(m=>m.role==='assistant').at(-1)?.id,project:conversation.projectName,conversation:conversation.label,status:'已完成',time:'刚刚'});
  }return items;
}
function refreshIndicators(){
  refreshListView();
  const items=notificationItems(),badge=q('#agentNotifyBadge'),button=q('#agentNotify');if(badge){badge.hidden=!items.length;badge.textContent=String(items.length)}if(button)button.setAttribute('aria-label',`查看待处理通知${items.length?'，'+items.length+' 项':''}`);
  window.FWApp?.refreshProjectStatus?.();
}
// 项目级状态汇总：待审批数、失败、生成中、未读成果。标签条与项目切换器共用一个口径。
function projectStatus(){
  const out={};
  for(const project of window.FW.data.projects)if(!projectStates.has(project.id))projectStates.set(project.id,freshState(project.id));
  for(const [id,projectState] of projectStates){
    const row=out[id]||(out[id]={approval:0,failure:false,generating:false,unread:false});
    for(const conversation of projectState.conversations){
      if(conversation.messages.some(message=>message.role==='request'))row.approval+=1;
      if(conversation.failure)row.failure=true;
      if(conversation.busy)row.generating=true;
      if(conversation.unreadComplete)row.unread=true;
    }
  }
  return out;
}
function markProjectRead(projectId){
  let changed=false;
  for(const conversation of state.conversations){
    if(conversation.projectId===projectId&&conversation.unreadComplete){conversation.unreadComplete=false;changed=true}
  }
  if(changed)refreshIndicators();
}
function closeNotifications(){if(noticePopover)noticePopover.hidden=true;q('#agentNotify')?.setAttribute('aria-expanded','false')}
function openNotifications(){
  if(!noticePopover)return;if(!noticePopover.hidden){closeNotifications();return}const items=notificationItems();noticePopover.innerHTML=items.length?items.map(item=>`<div class="agent-notice-item" data-notice-id="${esc(item.id)}"><span><strong>${esc(item.project)} · ${esc(item.conversation)}</strong><small>${esc(item.status)} · ${esc(item.time)}</small></span><button type="button" data-notice-view="${esc(item.id)}">查看</button></div>`).join(''):'<div class="agent-notice-empty">暂无待处理</div>';noticePopover.hidden=false;q('#agentNotify').setAttribute('aria-expanded','true');
  const anchor=q('#agentNotify').getBoundingClientRect();noticePopover.style.left=Math.max(8,Math.min(anchor.left,innerWidth-360))+'px';noticePopover.style.top=anchor.bottom+8+'px';
  qa('[data-notice-view]',noticePopover).forEach(button=>button.addEventListener('click',()=>viewNotification(items.find(item=>item.id===button.dataset.noticeView))));
}
function viewNotification(item){
  if(!item)return;listView=false;closeNotifications();if(item.projectId!==state.projectId){const tab=q(`#projects [data-project="${item.projectId}"]`);tab?.click()}
  state.selected=item.conversationId;state.open=true;const conversation=current();if(conversation){conversation.unreadComplete=false;conversation.noticeRead=true}render();requestAnimationFrame(()=>{const target=q(`[data-message-id="${item.messageId}"]`,host);target?.scrollIntoView?.({block:'start'});target?.focus({preventScroll:true})});refreshIndicators();
}
function sessionStatus(conversation){
  const primary=conversation.failure?'失败':pendingRequest(conversation)?'待批准':conversation.busy?'生成中':conversation.unreadComplete?'已完成（未读）':'';
  return [primary,conversation.draft.trim()?'草稿':''].filter(Boolean).join(' · ');
}
// 会话活动时刻：分组排序与相对时间都读它；演示数据在创建时写入，真实活动时刷新。
const touch=conversation=>{if(conversation)conversation.lastActiveAt=Date.now()};
const pad2=value=>String(value).padStart(2,'0');
function relativeTime(ts){
  if(typeof ts!=='number'||!Number.isFinite(ts))return '未记录';
  const now=new Date(),at=new Date(ts),diff=now.getTime()-ts;
  if(diff<60*1000)return '刚刚';
  if(diff<60*60*1000)return Math.floor(diff/60000)+' 分钟前';
  const clock=pad2(at.getHours())+':'+pad2(at.getMinutes());
  if(ts>=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime())return '今天 '+clock;
  if(ts>=new Date(now.getFullYear(),now.getMonth(),now.getDate()-1).getTime())return '昨天 '+clock;
  const date=pad2(at.getMonth()+1)+'-'+pad2(at.getDate());
  return at.getFullYear()===now.getFullYear()?date:at.getFullYear()+'-'+date;
}
function fullTime(ts){
  if(typeof ts!=='number'||!Number.isFinite(ts))return '未记录';
  const at=new Date(ts);
  return at.getFullYear()+'-'+pad2(at.getMonth()+1)+'-'+pad2(at.getDate())+' '+pad2(at.getHours())+':'+pad2(at.getMinutes());
}
// 行内状态标记允许并列：待审批、生成中、失败、外部、有草稿各自独立。
function conversationFlags(conversation){
  const flags=[],requests=conversation.messages.filter(message=>message.role==='request').length;
  if(requests)flags.push({kind:'pending',text:'待审批 '+requests});
  if(conversation.busy)flags.push({kind:'generating',text:'生成中'});
  if(conversation.failure)flags.push({kind:'failed',text:'失败'});
  if(conversation.external)flags.push({kind:'external',text:'外部'});
  if(conversation.draft.trim())flags.push({kind:'draft',text:'有草稿'});
  return flags;
}
// 按项目归类；组间按组内最新活动降序，组内保持创建顺序。
function groupConversations(list){
  const groups=new Map();
  for(const conversation of list){
    const key=conversation.projectId||'none';
    if(!groups.has(key))groups.set(key,{projectId:key,projectName:conversation.projectName||'无项目',items:[],latest:0});
    const group=groups.get(key);
    group.items.push(conversation);
    group.latest=Math.max(group.latest,conversation.lastActiveAt||0);
  }
  return [...groups.values()].sort((a,b)=>b.latest-a.latest);
}
function sessionRowHTML(conversation,selected){
  const flags=conversationFlags(conversation);
  return `<button type="button" role="option" aria-selected="${selected}" data-agent-session="${esc(conversation.id)}" class="agent-session-option ${selected?'current':''}"><span><strong>${esc(conversation.label)}</strong>${flags.map(flag=>`<small class="agent-session-tag ${flag.kind}">${esc(flag.text)}</small>`).join('')}</span><small title="${esc(fullTime(conversation.lastActiveAt))}">${esc(relativeTime(conversation.lastActiveAt))}</small></button>`;
}
// 会话列表视图：搜索、筛选、按项目分组都在面板主区里完成。
const LIST_STATUS=[['pending','待审批'],['generating','生成中'],['failed','失败'],['external','外部'],['draft','有草稿']];
const LIST_TIMES=[['all','全部时间'],['today','今天'],['yesterday','昨天'],['week','近 7 天']];
// 未打开过的项目在这里补出演示会话，所以列表能看到全部项目。
function allConversations(){
  for(const project of window.FW.data.projects)if(!projectStates.has(project.id))projectStates.set(project.id,freshState(project.id));
  const list=[];for(const projectState of projectStates.values())list.push(...projectState.conversations);
  return list;
}
function withinListTime(ts,key){
  if(key==='all')return true;
  if(typeof ts!=='number'||!Number.isFinite(ts))return false;
  const now=new Date(),today=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime(),day=24*60*60*1000;
  if(key==='today')return ts>=today;
  if(key==='yesterday')return ts>=today-day&&ts<today;
  return ts>=today-6*day;
}
function listConversations(){
  const query=listQuery.trim().toLowerCase();
  return allConversations().filter(conversation=>{
    if(query&&!conversation.label.toLowerCase().includes(query)&&!(conversation.projectName||'').toLowerCase().includes(query))return false;
    if(!withinListTime(conversation.lastActiveAt,listTime))return false;
    if(listStatusFilter.size&&!conversationFlags(conversation).some(flag=>listStatusFilter.has(flag.kind)))return false;
    return true;
  });
}
function listViewHTML(){
  return `<div class="agent-list-view" id="agent-list-view" hidden><div class="agent-list-search"><input id="agent-list-query" type="search" placeholder="搜索会话标题或项目" aria-label="搜索会话标题或项目" autocomplete="off"><button type="button" data-list-clear aria-label="清空搜索" hidden>×</button></div><div class="agent-list-filters"><button type="button" data-list-filter="status" aria-expanded="false">状态</button><button type="button" data-list-filter="time" aria-expanded="false">时间</button><button type="button" data-list-reset hidden>重置筛选</button></div><div class="agent-list-menu" hidden></div><div class="agent-list-rows" role="listbox" aria-label="全部会话"></div></div>`;
}
function bindListView(){
  const view=q('#agent-list-view',host);if(!view)return;
  const query=q('#agent-list-query',view),menu=q('.agent-list-menu',view),rows=q('.agent-list-rows',view);
  query.addEventListener('input',()=>{listQuery=query.value;renderListView()});
  q('[data-list-clear]',view).addEventListener('click',()=>{listQuery='';query.value='';renderListView();query.focus()});
  q('[data-list-reset]',view).addEventListener('click',()=>{listStatusFilter.clear();listTime='all';renderListView()});
  qa('[data-list-filter]',view).forEach(button=>button.addEventListener('click',()=>{listMenu=listMenu===button.dataset.listFilter?null:button.dataset.listFilter;renderListView()}));
  menu.addEventListener('click',event=>{
    const option=event.target.closest('[data-list-option]');if(!option)return;
    const [group,value]=option.dataset.listOption.split(':');
    if(group==='status'){if(listStatusFilter.has(value))listStatusFilter.delete(value);else listStatusFilter.add(value)}
    else listTime=value;
    renderListView();
  });
  rows.addEventListener('click',event=>{const row=event.target.closest('[data-agent-session]');if(row)openListConversation(row.dataset.agentSession)});
  view.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    if(event.key==='Escape'){
      event.preventDefault();event.stopPropagation();
      if(listMenu){listMenu=null;renderListView()}else setListView(false);
      return;
    }
    const options=qa('[data-agent-session]',view);
    if(!options.length||!['ArrowDown','ArrowUp'].includes(event.key))return;
    event.preventDefault();
    const index=options.indexOf(document.activeElement);
    options[index<0?0:(index+(event.key==='ArrowDown'?1:-1)+options.length)%options.length]?.focus();
  });
}
function syncListChrome(){
  const view=q('#agent-list-view',host);if(!view)return;
  q('[data-list-clear]',view).hidden=!listQuery;
  const status=q('[data-list-filter="status"]',view),time=q('[data-list-filter="time"]',view);
  status.textContent=listStatusFilter.size?'状态 · '+listStatusFilter.size:'状态';
  status.setAttribute('aria-expanded',String(listMenu==='status'));
  status.dataset.active=String(listStatusFilter.size>0);
  time.textContent=listTime==='all'?'时间':'时间 · '+LIST_TIMES.find(item=>item[0]===listTime)[1];
  time.setAttribute('aria-expanded',String(listMenu==='time'));
  time.dataset.active=String(listTime!=='all');
  q('[data-list-reset]',view).hidden=!(listStatusFilter.size||listTime!=='all');
}
function renderListMenu(){
  const view=q('#agent-list-view',host);if(!view)return;
  const menu=q('.agent-list-menu',view);
  menu.hidden=!listMenu;
  if(!listMenu){menu.innerHTML='';menu.dataset.listMenu='';return}
  if(menu.dataset.listMenu!==listMenu){
    menu.dataset.listMenu=listMenu;
    menu.innerHTML=(listMenu==='status'?LIST_STATUS:LIST_TIMES).map(([value,label])=>`<button type="button" data-list-option="${listMenu}:${value}" aria-pressed="false">${esc(label)}</button>`).join('');
  }
  qa('[data-list-option]',menu).forEach(button=>{
    const [group,value]=button.dataset.listOption.split(':');
    button.setAttribute('aria-pressed',String(group==='status'?listStatusFilter.has(value):listTime===value));
  });
}
function renderListRows(){
  const view=q('#agent-list-view',host);if(!view)return;
  const rows=q('.agent-list-rows',view),groups=groupConversations(listConversations());
  const active=document.activeElement,focused=view.contains(active)?active.dataset.agentSession:null,scrollTop=rows.scrollTop;
  rows.innerHTML=groups.length?groups.map(group=>`<div class="agent-session-group" role="group" aria-label="${esc(group.projectName)}"><div class="agent-session-group-head">${esc(group.projectName)}</div>${group.items.map(conversation=>sessionRowHTML(conversation,conversation===current())).join('')}</div>`).join(''):'<p class="agent-list-empty">没有符合条件的会话</p>';
  rows.scrollTop=scrollTop;
  if(focused)qa('[data-agent-session]',rows).find(row=>row.dataset.agentSession===focused)?.focus({preventScroll:true});
}
function renderListView(){syncListChrome();renderListMenu();renderListRows()}
function refreshListView(){if(host&&listView)renderListView()}
function syncListView(){
  if(!host)return;
  q('#agent-list-toggle',host)?.setAttribute('aria-pressed',String(listView));
  const view=q('#agent-list-view',host);if(!view)return;
  view.hidden=!listView;
  for(const selector of ['.agent-context-groups','#agent-transcript','#agent-composer'])q(selector,host)?.toggleAttribute('inert',listView);
  if(listView)renderListView();
}
function setListView(open){
  listView=open;if(!open)listMenu=null;
  syncListView();
  if(!open){q('#agent-list-toggle',host)?.focus({preventScroll:true});return}
  const view=q('#agent-list-view',host);
  if(view)(qa('[data-agent-session]',view).find(row=>row.getAttribute('aria-selected')==='true')||q('#agent-list-query',view))?.focus({preventScroll:true});
}
function openListConversation(id){
  const conversation=allConversations().find(item=>item.id===id);if(!conversation)return;
  listView=false;
  if(conversation.projectId!==state.projectId){
    const tab=q(`#projects [data-project="${conversation.projectId}"]`);if(!tab)return;
    tab.click();
  }
  if(state.selected!==conversation.id)selectConversation(conversation.id,false);else render();
  q('#agent-list-toggle',host)?.focus({preventScroll:true});
}
function announce(conversation,status){
  if(feedback&&conversation.projectId===state.projectId)feedback.textContent=conversation.label+'，'+status;
}
function approvalTarget(){
  return pendingRequest(current())?current():state.conversations.find(conversation=>pendingRequest(conversation));
}
// 审批卡跟着「发起它的那一轮」走：渲染在该轮最后一条消息之后、下一轮之前。
function requestForTurn(conversation,message){
  return conversation.messages.find(item=>item.role==='request'&&(item.turnId===message.id||item.messageId===message.id));
}
function messagesHTML(conversation){
  const messages=conversation.messages,orphans=[];
  let html='';
  for(const message of messages){
    if(message.role==='request'){
      const owner=messages.find(item=>item.id===message.turnId||item.id===message.messageId);
      if(!owner)orphans.push(message);
      continue;
    }
    html+=messageHTML(message);
    const request=requestForTurn(conversation,message);
    if(request)html+=requestHTML(request);
  }
  return html+orphans.map(requestHTML).join('');
}
function noteHTML(message){
  return `<p class="agent-note" data-message-id="${esc(message.id)}" data-turn-index="${esc(String(message.turnIndex??''))}">${esc(message.text)}</p>`;
}
function receiptHTML(message){
  return `<section class="agent-request agent-receipt processed ${message.rejected?'agent-receipt-rejected':''}" data-message-id="${esc(message.id)}" data-turn-index="${esc(String(message.turnIndex??''))}" aria-label="审批处理结果"><header class="agent-request-heading"><span class="agent-request-icon" aria-hidden="true">${message.rejected?'×':'✓'}</span><h3>${esc(message.outcome||'已处理')}</h3><span class="agent-request-state">${esc(message.label||'已处理 · 演示')}</span></header>${message.command?`<div class="agent-command">${esc(message.command)}</div>`:''}${message.rejected?'<p>命令未执行；本次决定已保留在消息记录中。</p>':''}</section>`;
}
function renderMessagePart(part){
  if(typeof part==='string')return esc(part);
  if(part.kind==='quote')return `<button type="button" class="agent-inline-ref agent-quote-ref" data-agent-quote="${esc(part.messageId)}" title="${esc(part.text)}" aria-label="定位 Luna 回答：${esc(part.text)}"><span>Luna 回答｜${esc(part.text.slice(0,26))}</span></button>`;
  return `<button type="button" class="agent-inline-ref" data-agent-open="${esc(part.id)}" data-agent-project="${esc(part.projectId)}" data-agent-title="${esc(part.title)}" aria-label="定位${esc(part.title)}"><span>${esc(part.title)}</span></button>`;
}
function artifactHTML(message){
  const currentNode=nodeById(message.cardId),title=currentNode?.title||message.title;
  return `<section class="agent-artifact" data-message-id="${esc(message.id)}"><div class="agent-artifact-head"><span class="agent-artifact-icon" aria-hidden="true">▤</span><div><strong class="agent-artifact-title">${esc(title)}</strong><small>${esc(message.status||'可编辑成果')}</small></div></div><div class="agent-artifact-actions"><button type="button" class="agent-artifact-open" data-artifact-action="open" data-artifact-id="${esc(message.id)}">在写字板打开</button><details><summary data-artifact-menu aria-label="更多成果操作">更多</summary><div><button type="button" data-artifact-action="place" data-artifact-id="${esc(message.id)}">放到画布</button><button type="button" data-artifact-action="ask" data-artifact-id="${esc(message.id)}">加入提问</button></div></details></div></section>`;
}
function formatMessageText(text){
  return escapeParagraphs(String(text||''));
}
function escapeParagraphs(text){
  return text.split('\n\n').map((part,index)=>`${index?'\n\n':''}<p>${esc(part).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>')}</p>`).join('');
}
function failureHTML(message){
  if(!message.failure)return '';
  return `<section class="agent-error" aria-label="回答失败与恢复"><h3>本轮回答未能完成</h3><p>${esc(message.failure)} 已生成的部分正文仍保留。</p><div><button type="button" data-agent-retry="${esc(message.id)}">重试</button><button type="button" data-agent-restore="${esc(message.id)}">恢复为草稿</button></div></section>`;
}
// 每条 AI 回答的操作条：复制 / 引用到提问 / 重试 / 转成卡片 / 标记为我的论证。
// 「引用到提问」的 class 与 data 属性被浏览器测试依赖，必须原样保留。
function messageActionsHTML(message){
  const conversation=current();
  // 流式未结束时不能落卡：正文还会继续增长，提前固化会把半截文本永久写进画布。
  const ready=!message.streaming;
  const retry=ready&&!message.failure&&message.snapshot&&conversation&&!conversation.busy;
  const id=esc(message.id);
  return `<div class="agent-message-actions"><button type="button" class="agent-action" data-agent-copy="${id}">复制</button><button type="button" class="agent-quote-touch" data-agent-quote-pick="${id}">引用到提问</button>${retry?`<button type="button" class="agent-action" data-agent-retry="${id}">重试</button>`:''}${ready?`<button type="button" class="agent-action" data-agent-make-card="${id}">转成卡片</button><button type="button" class="agent-action" data-agent-adopt="${id}">标记为我的论证</button>`:''}</div>`;
}
function copyMessage(id){
  const message=current()?.messages.find(item=>item.id===id);if(!message)return;
  const text=String(message.text||'');
  const fallback=()=>{
    const area=document.createElement('textarea');area.value=text;area.setAttribute('readonly','');
    area.style.position='fixed';area.style.top='-1000px';document.body.append(area);area.select();
    try{document.execCommand('copy')}catch{}
    area.remove();toast('已复制回答');
  };
  if(navigator.clipboard?.writeText)navigator.clipboard.writeText(text).then(()=>toast('已复制回答'),fallback);
  else fallback();
}
// AI 回答落地画布：同一个 message 只对应一张卡，重复点击只更新 origin，不新增节点。
function cardFromMessage(message,adopted){
  const conversation=current();if(!conversation||!message)return;
  // 防 DOM 陈旧时的竞态：按钮已渲染但这一轮还在流式，正文不完整不能落卡。
  if(message.streaming){toast('等这一轮生成完再保存');return}
  const origin={kind:adopted?'self':'ai',adopted:!!adopted,conversationId:conversation.id,messageId:message.id,model:message.model||conversation.model,at:new Date().toISOString()};
  const existing=window.FW.project().nodes.find(node=>node.origin?.messageId===message.id);
  if(existing){
    window.FW.transact(adopted?'标记为我的论证':'更新画布卡片',project=>{
      const node=project.nodes.find(item=>item.origin?.messageId===message.id);
      if(node)node.origin=origin;
    });
    toast(adopted?'已记为你的论证':'画布卡片已更新');
    return existing;
  }
  const center=window.FWCanvas?.center?.()||{x:900,y:700};
  const text=String(message.text||'');
  // 标题取首句（按中文句末标点切一刀）。只有标题完整时正文才去掉这句：
  // 标题被截断带「…」时读者理解为预览，正文保留全文，避免首句后半段在卡片上消失。
  const firstLine=text.split(/\n/)[0].trim();
  const first=firstLine.split(/(?<=[。！？!?；;])/)[0]||firstLine;
  const clipped=first.length>24;
  const title=(clipped?first.slice(0,24)+'…':first).trim()||'未命名卡片';
  let body=text;
  if(!clipped){
    const head=text.trim();
    if(head.startsWith(first)){
      const rest=head.slice(first.length).replace(/^[。！？!?；;：:，,\s]+/,'');
      if(rest.length>=10)body=rest;
    }
  }
  if(!body.trim())body=text;
  let created;
  window.FW.transact(adopted?'保存为我的论证':'把回答放到画布',project=>{
    created={id:'card-'+Date.now().toString(36),type:'card',x:center.x-143,y:center.y-115,w:286,h:230,title,body,tags:[],color:'#fffdf8',origin};
    project.nodes.push(created);
  });
  window.FW.toast(adopted?'已记为你的论证':'已放到画布',{label:'撤销',run:()=>window.FW.undo?.()});
  return created;
}
function messageHTML(message){
  if(message.role==='request')return '';
  if(message.role==='artifact')return artifactHTML(message);
  if(message.role==='note')return noteHTML(message);
  if(message.role==='receipt')return receiptHTML(message);
  if(message.role==='tool')return `<details class="agent-tool" data-message-id="${esc(message.id)}"><summary><span class="agent-tool-status" aria-hidden="true">${message.running?'◌':'✓'}</span><strong>${esc(message.summary||'读取项目材料')}</strong><span>${esc(message.detail||'展开参数与输出')}</span></summary><p>${esc(message.text)}</p></details>`;
  const user=message.role==='user';
  if(user)return `<article class="agent-message agent-message-user" data-message-id="${esc(message.id)}" tabindex="-1"><p class="agent-message-text">${message.parts?message.parts.map(renderMessagePart).join(''):esc(message.text)}</p>${message.fixedSnapshot?.length?contextGroup(message.fixedSnapshot,true):''}<div class="agent-user-actions"><button type="button" data-agent-branch="${esc(message.id)}">从这里分叉</button>${current()?.branchedFrom&&current()?.branchMessageId===message.id?`<button type="button" data-branch-regenerate="${esc(message.id)}">重新生成</button>`:''}</div></article>`;
  const divider=message.streaming||(!message.interrupted&&['等待批准','处理中','本轮已结束','本地模拟说明'].includes(message.status))?'':`<div class="agent-turn-divider ${message.interrupted?'interrupted':''}"><span>${message.interrupted?'已中断 · 保留当前内容':message.status==='失败'?'生成失败 · 保留当前内容':'已完成 · '+esc(message.completedAt||'10:44')}</span></div>`;
  return `<article class="agent-message agent-message-ai ${message.streaming?'agent-message-streaming':''}" data-message-id="${esc(message.id)}" tabindex="-1"><div class="agent-message-head"><span class="agent-model-mark" aria-hidden="true">✧</span><strong>${esc(message.model||'Luna')}</strong></div><div class="agent-message-text">${formatMessageText(message.text)}</div>${message.sources?.length?sourcesHTML(message):''}${messageActionsHTML(message)}${divider}${failureHTML(message)}</article>`;
}
function requestHTML(request){
  if(!request)return '';const locked=!!(request.queued||request.submitting),disabled=locked?'disabled':'';
  return `<section class="agent-request ${request.queued?'queued':''}" tabindex="-1" data-message-id="${esc(request.id)}" data-turn-index="${esc(String(request.turnIndex??''))}" aria-label="命令审批"><header class="agent-request-heading"><span class="agent-request-icon" aria-hidden="true">◇</span><h3 tabindex="-1">${esc(request.title)}</h3><span class="agent-request-state">${request.submitting?'正在提交…':request.queued?'排队中':'等待处理'}</span></header><p>${esc(request.description)}</p><p class="agent-request-target">${esc(request.reason)}${request.queued?' · 处理上一项后可操作':''}</p><div class="agent-command">${esc(request.command||'read_project_context()')}</div><div class="agent-request-actions">${request.decisions.includes('accept')?`<button type="button" class="agent-approve" data-agent-decision="accept" ${disabled}>批准</button>`:''}${request.decisions.includes('reject')?`<button type="button" class="agent-reject" data-agent-decision="reject" ${disabled}>拒绝</button>`:''}${request.decisions.includes('cancel')?`<button type="button" data-agent-decision="cancel" ${disabled}>取消</button>`:''}</div></section>`;
}
function contextGroup(items,historical=false){
  if(!items.length)return '';
  const deleted=items.filter(item=>item.deleted).length;
  const summary=historical?`本轮固定 ${items.length} 项`:`已固定 ${items.length} 项`+(deleted?` · <span class="agent-fixed-deleted-count">${deleted} 项不可用</span>`:'');
  return `<details class="${historical?'agent-turn-fixed':'agent-fixed'}"><summary ${historical?'':'title="本对话每轮携带"'}>${historical?'':'<span class="agent-fixed-label">固定材料</span>'}<span>${summary}</span></summary>${historical?'':'<div class="agent-fixed-scope">本对话每轮携带 · 移除只影响下一轮</div>'}<div class="agent-chip-list">${items.map((item,index)=>chipHTML(item,historical?undefined:index)).join('')}</div></details>`;
}
function composerState(conversation){
  const waiting=!!pendingRequest(conversation),busy=!!conversation.busy;
  const canSend=!waiting&&!busy&&!!conversation.draft.trim(),interrupting=waiting||busy;
  let feedback;
  if(waiting)feedback={tone:'waiting',hint:'等待你批准 · 批准后自动继续'};
  else if(conversation.interrupting)feedback={tone:'busy',hint:'正在中断'};
  else if(busy)feedback={tone:'busy',hint:`${conversation.model} 正在生成`};
  else if(conversation.simulateFailureNext)feedback={hint:'下次发送将演示回答失败'};
  else feedback=materialHint(conversation);
  return {waiting,canSend,interrupting,tone:'',detail:'',...feedback};
}
function exportHTML(conversation){
  const ex=conversation?.export;if(!ex)return '';
  const {materials}=turnMaterials(conversation);
  return `<section class="agent-export" aria-labelledby="agent-export-title"><h3 id="agent-export-title">确认向外部会话发送材料</h3><p>将发送 ${materials.length} 份材料到「${esc(conversation.label)}」。请确认这些信息可以离开当前项目。</p><div class="agent-export-materials">${materials.map(item=>`<span>${esc(item.title)}</span>`).join('')}</div><label><input id="agent-export-auth" type="checkbox" ${ex.authorized?'checked':''}>我确认向「${esc(conversation.label)}」外传上述 ${materials.length} 份材料，仅限本次发送。</label><div><button type="button" data-agent-export="cancel">取消</button><button type="button" data-agent-export="reject">拒绝外传</button><button type="button" class="agent-approve" data-agent-export="confirm" ${ex.authorized?'':'disabled'}>确认并发送</button></div></section>`;
}
function refreshExport(conversation){
  const mount=q('#agent-export-mount',host);if(mount)mount.innerHTML=exportHTML(conversation);
}
function queueHTML(conversation){
  const queued=conversation?.queued;if(!queued)return '';const preview=queued.text.slice(0,80)+(queued.text.length>80?'…':'');
  return `<section id="agent-queue" aria-label="下一条消息"><span><small>下一条消息</small><strong>${esc(preview)}</strong></span><button type="button" data-queue-action="edit">编辑</button><button type="button" data-queue-action="cancel">取消</button></section>`;
}
// 底部状态栏只读演示：原型不读真实仓库与 token 计量，分支与上下文都按演示数据呈现。
const DEMO_BRANCHES={'demo-intc':'codex/local-delivery','scratch':'scratch/notes'};
const CONTEXT_BUDGET=2400;
function contextUsage(conversation){
  if(!conversation)return 0;
  const used=conversation.messages.reduce((sum,item)=>sum+(item.text?.length||0),0)+conversation.draft.length+conversation.fixed.reduce((sum,item)=>sum+(item.title?.length||0),0);
  return Math.max(0,Math.min(100,Math.round(used/CONTEXT_BUDGET*100)));
}
function statusBarHTML(conversation){
  if(!conversation)return '';
  const percent=contextUsage(conversation),branch=DEMO_BRANCHES[conversation.projectId]||'main';
  return `<div class="agent-status-bar"><div class="agent-status-group"><span class="agent-status-item" title="工作区 · 演示路径 /Users/demo/Documents/见岔/${esc(conversation.projectId)}">${icon('folder')}<span class="agent-status-text">${esc(conversation.projectName)}</span></span><span class="agent-status-item" title="分支 · 演示数据，原型不读取真实仓库">${icon('branch')}<span class="agent-status-text">${esc(branch)}</span></span></div><span class="agent-status-item agent-context" title="上下文已用 ${percent}% · 按本对话字符数估算的演示预算 ${CONTEXT_BUDGET} 字，非真实 token 计量"><span class="agent-context-bar" role="img" aria-label="上下文已用 ${percent}%"><span class="agent-context-fill" style="width:${percent}%"></span></span><span class="agent-context-value">${percent}%</span></span></div>`;
}
function refreshStatusBar(conversation){
  const bar=q('.agent-status-bar',host);if(bar&&conversation)bar.outerHTML=statusBarHTML(conversation);
}
function composerHTML(conversation){
  if(!conversation)return '';
  const {canSend,interrupting,waiting,hint,detail,tone}=composerState(conversation),locked=interrupting;
  return `<form class="agent-composer" id="agent-composer"><div class="agent-composer-inner">${queueHTML(conversation)}<div id="agent-export-mount">${exportHTML(conversation)}</div><div class="agent-composer-hint" ${!interrupting&&!conversation.failure&&!conversation.simulateFailureNext&&!hint?'hidden':''}><span class="agent-hint-text" data-tone="${tone}"><span class="agent-status-dot" aria-hidden="true"></span><span id="agent-turn-status">${esc(hint)}</span><span id="agent-material-detail">${esc(detail)}</span></span><span class="agent-word-count" id="agent-word-count" aria-hidden="true">${conversation.busy?'0 字':''}</span><span id="agent-send-shortcut" hidden>Enter 发送</span></div><div class="agent-compose-box"><div id="agent-draft" class="agent-draft" aria-label="消息输入" role="textbox" aria-multiline="true" contenteditable="true" data-placeholder="向 ${esc(conversation.model)} 提问，@ 引用画布卡片…"></div><div class="agent-compose-tools"><button type="button" id="agent-model" class="agent-model" aria-label="选择模型，当前 ${esc(conversation.model)} · 下一轮生效" title="模型 · 下一轮生效" aria-haspopup="menu" aria-expanded="false" ${locked?'disabled':''}>✧ <span>${esc(conversation.model)}</span>⌄</button><button type="button" id="agent-plan" class="agent-plan" role="switch" aria-label="计划模式" title="计划模式 · 下一轮生效" aria-checked="${String(conversation.plan)}" ${locked?'disabled':''}>▤ <span>计划</span><span class="agent-switch" aria-hidden="true"></span></button><button type="button" id="agent-mention-trigger" class="agent-mention-trigger" title="引用画布卡片" aria-label="引用画布卡片" aria-haspopup="listbox">@</button><button id="agent-interrupt" class="agent-interrupt" type="button" hidden disabled>中断本轮</button><button id="agent-primary" class="agent-primary ${interrupting?'is-stop':''}" type="submit" aria-label="${conversation.interrupting?'正在中断':interrupting?'停止生成':'发送消息'}" ${conversation.interrupting?'disabled':interrupting||canSend?'':'disabled'}>${interrupting?'<span class="agent-stop-square" aria-hidden="true"></span>':'<span aria-hidden="true">↑</span>'}</button></div></div>${statusBarHTML(conversation)}</div></form>`;
}
// 并排容得下 440px 写字板 + 340px 画布时才算「放得下」（面板自己占掉 state.width）。
const EDITOR_WIDTH=440,CANVAS_MIN=340;
function fitsSideBySide(){
  if(narrow())return false;
  return window.innerWidth-(state.open?state.width:0)>=EDITOR_WIDTH+CANVAS_MIN;
}
// 部分移动浏览器只在软键盘出现时收缩 visualViewport，布局视口仍保持原高。
function sizeToVisibleViewport(){
  const viewport=window.visualViewport;
  if(!viewport||viewport.scale!==1||!state.open||host.hidden||viewport.height>=window.innerHeight){
    host.style.removeProperty('max-height');return;
  }
  const bottom=viewport.offsetTop+viewport.height;
  host.style.maxHeight=Math.max(0,Math.floor(bottom-workspace.getBoundingClientRect().top))+'px';
}
function applyLayout(){
  if(!host)return;
  const returningWide=state.narrowMain&&fitsSideBySide();
  if(returningWide)state.narrowMain=false;
  const narrowMain=state.open&&state.narrowMain,visible=state.open&&!narrowMain,fullVisible=state.open&&state.full&&!narrowMain;
  host.hidden=!visible;host.inert=narrowMain;
  host.style.setProperty('--agent-width',state.width+'px');
  document.documentElement.style.setProperty('--agent-demo-width',state.width+'px');
  entry?.setAttribute('aria-expanded',String(visible));
  document.body.classList.toggle('agent-demo-open',state.open);
  document.body.classList.toggle('agent-narrow-main',narrowMain);
  document.body.classList.toggle('agent-demo-full',fullVisible);
  workspace?.classList.toggle('agent-full',fullVisible);
  window.FWCanvas?.prepareAgentView?.();
  if(narrowReturnButton){
    const fromSource=state.open&&narrowReturn?.conversation===current()&&narrowReturn?.fromSource;
    narrowReturnButton.classList.toggle('agent-source-return',!!fromSource);
    narrowReturnButton.textContent=fromSource?'← 返回回答':'← 返回对话';
    narrowReturnButton.hidden=!narrowMain&&!fromSource;
  }
  updateJumpEntry();
  if(returningWide)restoreTranscript();
  q('.agent-panel',host)?.classList.toggle('agent-is-full',state.full);
  // 视口变化后重新量一次输入框，避免沿用宽屏的高度把 composer 撑出预算。
  sizeToVisibleViewport();
  if(visible)autoSize(q('#agent-draft',host));
  const expand=q('#agent-expand',host);
  if(expand){expand.setAttribute('aria-label',state.full?'还原对话面板':'对话占满应用内容区');expand.setAttribute('aria-pressed',String(state.full));expand.title=state.full?'还原':'占满';expand.innerHTML=icon(state.full?'minimize-2':'maximize-2')}
}
function conversationOptions(){
  if(!state.conversations.length)return '<option>暂无演示对话</option>';
  return state.conversations.map(conversation=>{
    const status=sessionStatus(conversation);
    return `<option value="${esc(conversation.id)}" ${conversation.id===state.selected?'selected':''}>${esc(conversation.label)}${status?' · '+status:''}</option>`;
  }).join('');
}
function positionMenu(anchor,width=218){
  if(!menu||!anchor)return;const rect=anchor.getBoundingClientRect?.()||anchor;menu.style.width=width+'px';menu.style.left=Math.max(8,Math.min(rect.right-menu.offsetWidth,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(rect.bottom+4,innerHeight-menu.offsetHeight-8))+'px';
}
function positionModelMenu(anchor){
  if(!menu||!anchor)return;const rect=anchor.getBoundingClientRect(),panel=q('.agent-panel',host).getBoundingClientRect();menu.style.width='168px';
  const left=Math.max(panel.left+8,Math.min(rect.left,panel.right-menu.offsetWidth-8));let top=rect.top-menu.offsetHeight-8;
  if(top<panel.top+8)top=rect.bottom+8;menu.style.left=left+'px';menu.style.top=Math.max(8,Math.min(top,innerHeight-menu.offsetHeight-8))+'px';
}
function openModelMenu(){
  const conversation=current(),trigger=q('#agent-model',host);if(!conversation||conversation.busy||pendingRequest(conversation)||!trigger)return;
  closeMenu(false);menuAnchor=trigger;menu=document.createElement('div');menu.className='agent-menu agent-model-menu';menu.setAttribute('role','menu');menu.setAttribute('aria-label','选择下一轮模型');
  menu.innerHTML=['Luna','Terra'].map(model=>`<button type="button" role="menuitemradio" aria-checked="${conversation.model===model}" data-agent-model="${model}">✧ <span>${model}</span>${conversation.model===model?'<span aria-hidden="true">✓</span>':''}</button>`).join('');
  q('.agent-panel',host).append(menu);trigger.setAttribute('aria-expanded','true');positionModelMenu(trigger);
  const buttons=qa('[data-agent-model]',menu);buttons.forEach(button=>button.addEventListener('click',()=>{conversation.model=button.dataset.agentModel;closeMenu(false);render();q('#agent-model',host)?.focus();toast(`下一轮使用 ${conversation.model}`)}));
  menu.addEventListener('keydown',event=>{event.stopPropagation();const index=buttons.indexOf(document.activeElement);if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();buttons[(index+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus()}if(event.key==='Escape'){event.preventDefault();closeMenu(true)}});
  (buttons.find(button=>button.getAttribute('aria-checked')==='true')||buttons[0])?.focus();
}
function emptyConversationTitle(conversation){
  return draftReferences(conversation).length?'卡片已放入草稿，补充问题后发送':'开始一段新对话';
}
function render(){
  if(!host)return;
  closeMenu(false);closeConversationSearch();closeSlashPicker();unmountDraft();canvasChanged();
  const conversation=current(),projectName=conversationScopeName();
  const backgroundPending=state.conversations.filter(item=>item!==conversation&&pendingRequest(item)).length;
  host.innerHTML=`<div class="agent-shell"><section class="agent-panel ${state.full?'agent-is-full':''}" aria-label="Agent 对话演示"><div class="agent-resize" id="agent-resize" role="separator" tabindex="0" aria-label="调整对话面板宽度" aria-orientation="vertical" aria-valuemin="360" aria-valuemax="420" aria-valuenow="${state.width}"></div><header class="agent-header"><button type="button" id="agent-list-toggle" class="agent-icon-button" aria-label="会话列表" aria-pressed="false" title="会话列表">${icon('sidebar')}</button><div class="agent-heading"><div class="agent-conversation-title"><span class="agent-title-line">${conversation?.renaming?`<input class="agent-title-input" id="agent-rename-input" value="${esc(conversation.label)}" maxlength="60" aria-label="对话标题">`:`<span class="agent-title">${esc(conversation?.label||'新对话')}</span><button type="button" class="agent-title-edit" id="agent-rename" aria-label="重命名对话" title="重命名">${icon('edit')}</button>`}</span><span class="agent-scope" ${conversation?.projectId===window.FW.project().id?'data-same-project':''} title="对话所属项目：${esc(projectName)} · 对话演示仅本次页面保留 · 刷新后重置">${esc(projectName)}</span></div><button type="button" id="agent-review-request" class="agent-approval-badge" ${backgroundPending?'':'hidden'}>${backgroundPending?backgroundPending+' 待审批':''}</button></div><div class="agent-header-actions"><button type="button" id="agent-new" class="agent-icon-button" aria-label="新建对话" title="新建对话">${icon('plus')}</button><button type="button" id="agent-more" class="agent-icon-button" aria-label="更多对话操作" aria-haspopup="menu" aria-expanded="false" title="更多">${icon('more')}</button><button type="button" id="agent-expand" class="agent-icon-button" aria-label="${state.full?'还原对话面板':'对话占满应用内容区'}" aria-pressed="${String(state.full)}" title="${state.full?'还原':'全宽'}">${icon(state.full?'minimize-2':'maximize-2')}</button><button type="button" id="agent-collapse" class="agent-icon-button" aria-label="关闭对话面板" title="关闭">${icon('close')}</button><button type="button" id="agent-narrow-back" class="agent-icon-button agent-narrow-back" aria-label="返回主区">← 主区</button></div></header><select id="agent-conversations" class="agent-conversation-select" aria-label="演示对话数据索引" hidden tabindex="-1">${conversationOptions()}</select><div class="agent-context-groups">${conversation?contextGroup(conversation.fixed):''}</div><div class="agent-transcript" id="agent-transcript" role="log" aria-label="对话消息" aria-live="polite" aria-relevant="additions"><div class="agent-messages-inner">${conversation?(messagesHTML(conversation)||`<div class="agent-empty"><h3 id="agent-first-message">${esc(emptyConversationTitle(conversation))}</h3><p>输入问题，或用 @ 引用当前项目的真实画布卡片。</p><button type="button" id="agent-empty-new" hidden>新建对话</button></div>`):`<div class="agent-empty"><h3>开始一段新对话</h3><p>在当前项目下创建空白会话。</p><button type="button" id="agent-empty-new">新建对话</button></div>`}</div></div>${composerHTML(conversation)}${listViewHTML()}</section></div>`;
  applyLayout();window.FWObjects?.refresh?.();bindPanel();refreshConversationOptions();restoreTranscript();updateJumpEntry();syncListView();
}
function restoreTranscript(){
  if(host.hidden)return;
  const transcript=q('#agent-transcript',host),conversation=current();
  autoSize(q('#agent-draft',host));
  if(transcript&&conversation){
    const firstQuestion=conversation.initialMessageId&&q('[data-message-id="'+conversation.initialMessageId+'"]',transcript);
    if(firstQuestion){
      transcript.scrollTop+=firstQuestion.getBoundingClientRect().top-transcript.getBoundingClientRect().top-12;
      delete conversation.initialMessageId;
    }else transcript.scrollTop=conversation.initialBottom?transcript.scrollHeight:conversation.scroll;
    conversation.initialBottom=false;
    conversation.scroll=transcript.scrollTop;
    conversation.followStream=transcript.scrollHeight-transcript.scrollTop-transcript.clientHeight<=48;
    if(conversation.followStream){
      conversation.newContent=false;
      if(conversation.unreadComplete){conversation.unreadComplete=false;refreshConversationOptions()}
    }
  }
  updateNewContent();
}
function refreshConversationOptions(){
  const select=q('#agent-conversations',host);
  if(select)select.innerHTML=conversationOptions();
  const target=approvalTarget(),button=q('#agent-review-request',host);
  if(button){
    button.hidden=!target;
    if(target){
      button.textContent=target===current()?'待审批':'1 待审批';
      button.setAttribute('aria-label','查看「'+target.label+'」的待批准请求');
    }
  }
  refreshIndicators();
}
// 面板收起时的持久入口：不依赖 toast 存续，随时能回到输入区。
function updateJumpEntry(){
  const button=document.getElementById('agentJump');
  if(!button)return;
  const conversation=current(),count=conversation?turnMaterials(conversation).materials.length:0;
  const short=window.matchMedia('(max-width:480px)').matches;
  button.hidden=state.open||!conversation||(!count&&!conversation.draft.trim()&&!conversation.fixed.length);
  button.textContent=short?`去输入 · ${count}`:`去输入区 · ${count}`;
  button.title=state.open?'对话面板已展开':'打开对话演示输入区';
  button.setAttribute('aria-label',`打开对话演示输入区，本轮可用材料 ${count} 项`);
}
function updateBusyUI(){
  const conversation=current();if(!conversation)return;
  const primary=q('#agent-primary',host),interruptButton=q('#agent-interrupt',host);
  const {canSend,interrupting,waiting,hint}=composerState(conversation);
  if(primary){
    primary.disabled=!!conversation.interrupting||(!interrupting&&!canSend);primary.classList.toggle('is-stop',interrupting);primary.setAttribute('aria-label',conversation.interrupting?'正在中断':interrupting?'停止生成':'发送消息');
    primary.innerHTML=interrupting?'<span class="agent-stop-square" aria-hidden="true"></span>':'<span aria-hidden="true">↑</span>';
    primary.title=interrupting?'停止并保留当前内容':'';
  }
  if(interruptButton){interruptButton.hidden=true;interruptButton.disabled=true}
  const model=q('#agent-model',host),plan=q('#agent-plan',host);if(model)model.disabled=interrupting;if(plan)plan.disabled=interrupting;
  refreshComposerHint(conversation);const hintRow=q('.agent-composer-hint',host);if(hintRow)hintRow.hidden=!hint&&!interrupting;
  const count=q('#agent-word-count',host);if(count&&(!conversation.busy||waiting))count.textContent='';
  const shortcut=q('#agent-send-shortcut',host);if(shortcut)shortcut.hidden=true;
  refreshConversationOptions();updateJumpEntry();refreshStatusBar(conversation);
}
function updateNewContent(){
  const button=q('#agent-new-content',host),conversation=current();if(!button)return;
  button.hidden=!conversation?.newContent;
  button.style.bottom=((q('#agent-composer',host)?.offsetHeight||0)+12)+'px';
}
function bindPanel(){
  const conversation=current();
  q('#agent-list-toggle',host)?.addEventListener('click',()=>setListView(!listView));
  bindListView();
  q('#agent-conversations',host)?.addEventListener('change',event=>selectConversation(event.target.value));
  q('#agent-review-request',host)?.addEventListener('click',()=>{
    const target=approvalTarget(),origin=current();
    if(!target)return;
    if(listView){listView=false;syncListView()}
    if(target!==origin){
      if(origin&&editorOwner===origin)origin.draftSelection=draftEditor?.selection();
      selectConversation(target.id,false);
      requestReturn={origin,request:pendingRequest(target)};
    }
    const card=q('.agent-request',host);
    card?.focus({preventScroll:true});card?.scrollIntoView?.({block:'start'});
    announce(target,'待批准，请查看请求后选择批准或拒绝');
  });
  q('#agent-new',host)?.addEventListener('click',createConversation);
  q('#agent-rename',host)?.addEventListener('click',()=>{
    const active=current();if(!active)return;
    active.renaming=true;render();
    const input=q('#agent-rename-input',host);input?.focus();input?.select();
  });
  const renameInput=q('#agent-rename-input',host);
  if(renameInput){
    renameInput.addEventListener('keydown',event=>{
      if(event.isComposing)return;
      if(event.key==='Enter'){event.preventDefault();event.stopPropagation();commitRename(current(),renameInput.value,true);return}
      if(event.key==='Escape'){
        event.preventDefault();event.stopPropagation();
        const active=current();
        if(active){active.renaming=false;render();q('#agent-rename',host)?.focus({preventScroll:true})}
      }
    });
    renameInput.addEventListener('blur',()=>commitRename(current(),renameInput.value,false));
  }
  q('#agent-empty-new',host)?.addEventListener('click',createConversation);
  q('#agent-expand',host)?.addEventListener('click',()=>{state.full=!state.full;applyLayout()});
  q('#agent-more',host)?.addEventListener('click',()=>menu?closeMenu(true):openMenu());
  q('#agent-narrow-back',host)?.addEventListener('click',()=>{narrowReturn=null;showNarrowMain()});
  q('#agent-collapse',host)?.addEventListener('click',collapsePanel);
  q('#agent-local-info',host)?.addEventListener('click',openSimulationInfo);
  q('#agent-composer',host)?.addEventListener('submit',event=>{event.preventDefault();sendCurrent()});
  q('#agent-primary',host)?.addEventListener('click',event=>{
    const active=current();if(!active||!composerState(active).interrupting)return;
    event.preventDefault();if(pendingRequest(active))decide('cancel');else if(active.busy)interrupt(active.id);
  });
  q('#agent-interrupt',host)?.addEventListener('click',()=>{
    const active=current();
    if(active?.busy&&!pendingRequest(active))interrupt(active.id);
  });
  const draft=q('#agent-draft',host);
  if(draft&&conversation){
    editorOwner=conversation;
    draftEditor=window.FWDraft.mount(draft,{
      parts:draftParts(conversation),selection:conversation.draftSelection,history:draftHistory(conversation),
      onChange(parts,selection){
        const hadDraft=!!conversation.draft.trim();
        storeDraft(conversation,parts,selection);
        if(conversation.export){conversation.export.parts=parts;conversation.export.authorized=false;refreshExport(conversation);}
        if(hadDraft!==!!conversation.draft.trim())refreshConversationOptions();
        autoSize(draft);
        const primary=q('#agent-primary',host);
        if(primary){const compose=composerState(conversation);primary.disabled=!!conversation.interrupting||(!compose.interrupting&&!compose.canSend);}
        updateSlashPicker();
        const empty=q('#agent-first-message',host);
        if(empty)empty.textContent=emptyConversationTitle(conversation);
        refreshComposerHint(conversation);updateJumpEntry();updateNewContent();refreshStatusBar(conversation);
      },
      onSelection(selection){conversation.draftSelection=selection},
      onQuery(){mentionPicker?.update(false)}
    });
    closeSlashPicker();
    mentionPicker=window.FWMentionPicker.mount(draft,{
      getQuery:()=>queryAtCaret(conversation),
      getOptions:query=>mentionOptions(conversation,query),
      onDismiss(){explicitMention=null},
      onPick(option,range){
        const node=nodeById(option.id);
        if(!node||option.projectId!==window.FW.project().id||current()!==conversation)return;
        explicitMention=null;
        draftEditor.replace(range.start,range.end,[referenceFor(node,conversation.projectId)]);
      }
    });
    q('#agent-mention-trigger',host).addEventListener('click',()=>{
      draftEditor.focus();
      const {start,end}=draftEditor.selection(),text=draftCoordinates(draftParts(conversation));
      explicitMention={start,end,text,prefix:text.slice(0,start),suffix:text.slice(end)};
      mentionPicker.update();
    });
    draft.addEventListener('keydown',event=>{
      if(event.isComposing||event.keyCode===229||draftEditor?.composing){if(slashPicker&&event.key==='Enter')event.preventDefault();return;}
      if(slashPicker){
        if(event.key==='Escape'){event.preventDefault();closeSlashPicker();return}
        if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();slashState.active=(slashState.active+(event.key==='ArrowDown'?1:-1)+slashState.commands.length)%slashState.commands.length;drawSlashPicker();return}
        if(event.key==='Enter'){event.preventDefault();chooseSlashCommand(slashState.commands[slashState.active].id);return}
      }
      if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();if(composerState(conversation).interrupting)queueCurrent();else sendCurrent()}
    });
  }
  q('#agent-model',host)?.addEventListener('click',openModelMenu);
  q('#agent-plan',host)?.addEventListener('click',()=>{if(!conversation||composerState(conversation).interrupting)return;conversation.plan=!conversation.plan;const button=q('#agent-plan',host);button.setAttribute('aria-checked',String(conversation.plan));if(conversation.plan)toast('先输出计划，经你确认后再执行')});
  qa('[data-agent-decision]',host).forEach(button=>button.addEventListener('click',()=>decide(button.dataset.agentDecision)));
  const transcript=q('#agent-transcript',host);
  const newContent=document.createElement('button');newContent.type='button';newContent.id='agent-new-content';newContent.className='agent-new-content';newContent.textContent='有新内容 ↓';newContent.hidden=true;newContent.setAttribute('aria-label','滚动到最新回答');q('.agent-panel',host)?.append(newContent);
  newContent.addEventListener('click',()=>{const active=current();if(!active||!transcript)return;active.newContent=false;active.unreadComplete=false;refreshConversationOptions();active.followStream=true;transcript.scrollTop=transcript.scrollHeight;active.scroll=transcript.scrollTop;updateNewContent();q('.agent-messages-inner .agent-message:last-of-type',host)?.focus()});
  transcript?.addEventListener('scroll',()=>{if(!host.hidden&&transcript.isConnected&&conversation){conversation.scroll=transcript.scrollTop;conversation.followStream=transcript.scrollHeight-transcript.scrollTop-transcript.clientHeight<=48;if(conversation.followStream){conversation.newContent=false;if(conversation.unreadComplete){conversation.unreadComplete=false;refreshConversationOptions()}}updateNewContent()}},{passive:true});
  const resize=q('#agent-resize',host);
  if(resize){
    resize.addEventListener('pointerdown',event=>{
      if(state.full||narrow())return;
      event.preventDefault();resize.focus();resize.setPointerCapture(event.pointerId);
      const startX=event.clientX,startWidth=state.width;
      const move=moveEvent=>setWidth(startWidth+startX-moveEvent.clientX);
      const end=()=>{resize.removeEventListener('pointermove',move);resize.removeEventListener('pointerup',end);resize.removeEventListener('pointercancel',end)};
      resize.addEventListener('pointermove',move);resize.addEventListener('pointerup',end);resize.addEventListener('pointercancel',end);
    });
    resize.addEventListener('keydown',event=>{
      if(event.isComposing)return;
      let next=null;
      if(event.key==='ArrowLeft')next=state.width+10;
      if(event.key==='ArrowRight')next=state.width-10;
      if(event.key==='Home')next=360;
      if(event.key==='End')next=420;
      if(next!==null){event.preventDefault();setWidth(next)}
    });
  }
}
function setWidth(value){state.width=clampWidth(value);host.style.setProperty('--agent-width',state.width+'px');document.documentElement.style.setProperty('--agent-demo-width',state.width+'px');q('#agent-resize',host)?.setAttribute('aria-valuenow',String(state.width))}
function selectConversation(id,focusSelect=true){
  if(!state.conversations.some(conversation=>conversation.id===id))return;
  listView=false;
  requestReturn=null;saveScroll();state.conversations.forEach(conversation=>{if(conversation.export)conversation.export.authorized=false});state.selected=id;const conversation=current();
  if(narrowReturn?.conversation!==conversation)narrowReturn=null;
  const priorStatus=sessionStatus(conversation);
  conversation.unreadComplete=false;render();
  if(focusSelect){q('#agent-list-toggle',host)?.focus();announce(conversation,priorStatus||'已打开')}
}
function addConversation(){
  requestReturn=null;const previous=current(),newCounter=++state.newCounter;
  const id='new-demo-'+newCounter;
  state.conversations.push({id,lastActiveAt:Date.now(),projectId:state.projectId,projectName:projectLabel(state.projectId),label:`新对话 ${newCounter}`,threadId:`thread-demo-${state.projectId}-new-${newCounter}`,draft:'',model:previous?.model||'Luna',plan:previous?.plan||false,busy:false,scroll:0,initialBottom:true,followStream:true,named:false,fixed:[],receipts:[],messages:[]});
  state.selected=id;return current();
}
function createConversation(){
  listView=false;saveScroll();addConversation();render();q('#agent-draft',host)?.focus();toast('已新建空白本地演示对话');
}
function removeChip(kind,index){
  const conversation=current();
  if(kind!=='fixed'||!conversation?.fixed[index])return;
  const [removed]=conversation.fixed.splice(index,1);if(conversation.export)conversation.export.authorized=false;
  refreshContext(conversation,index);refreshExport(conversation);
  const undoToken=conversation.fixedUndo=Symbol('fixed-undo');
  window.FW.toast(`已移除固定材料「${removed.title}」 · 5 秒内可撤销`,{label:'撤销',run:()=>{if(conversation.fixedUndo!==undoToken)return;conversation.fixed.splice(Math.min(index,conversation.fixed.length),0,removed);conversation.fixedUndo=null;refreshContext(conversation);refreshExport(conversation);toast('已恢复固定材料，仅影响下一轮')}});
  setTimeout(()=>{if(conversation.fixedUndo===undoToken){conversation.fixedUndo=null;const host=q('#toast');if(host?.textContent.includes('5 秒内可撤销'))host.hidden=true}},5000);
}
function queueCurrent(){
  const conversation=current();if(!conversation||!composerState(conversation).interrupting)return;const parts=draftParts(conversation),text=draftText(parts);if(!text.trim())return;
  const replaced=!!conversation.queued,fixedSnapshot=conversation.fixed.map(item=>({...item,projectId:conversation.projectId})),{materials,missing}=turnMaterials(conversation);
  conversation.queued={parts:clone(parts),text,fixedSnapshot,materials:clone(materials),missing:[...missing.entries()],model:conversation.model,plan:conversation.plan};storeDraft(conversation,[],{start:0,end:0});delete conversation.draftHistory;render();draftEditor?.focus();toast(replaced?'已更新下一条消息':'已加入下一条消息队列');
}
function releaseQueued(conversation){
  const queued=conversation?.queued;if(!queued||conversation.busy||pendingRequest(conversation))return;
  conversation.queued=null;if(current()===conversation)sendCurrent(false,queued);else{
    // 非当前项目/会话仍在后台沿原会话发送，绝不借用当前输入框。
    sendCurrent(false,queued,conversation);
  }
}
function sendCurrent(authorized=false,queued=null,owner=current()){
  const conversation=owner;
  if(!conversation||(!queued&&conversation.projectId!==window.FW.project().id))return;
  if(pendingRequest(conversation)){toast('先处理待批准请求');return}
  if(conversation.busy){toast('本轮仍在生成；下一条仅保留为草稿，没有排队');return}
  const parts=queued?clone(queued.parts):draftParts(conversation),text=queued?queued.text:draftText(parts);
  if(!text.trim())return;
  canvasChanged();
  const fixedSnapshot=queued?clone(queued.fixedSnapshot):conversation.fixed.map(item=>({...item,projectId:conversation.projectId}));
  const turn=queued?{materials:clone(queued.materials),missing:new Map(queued.missing)}:turnMaterials(conversation),{materials,missing}=turn;
  if(conversation.external&&materials.length&&!authorized){conversation.export={parts,authorized:false};refreshExport(conversation);q('#agent-export-auth',host)?.focus();announce(conversation,'发送前需要确认材料外传');return}
  if(authorized&&!conversation.export?.authorized)return;
  conversation.export=null;
  if(!conversation.named){const label=text.replace(/\s+/g,' ').trim();conversation.label=label.slice(0,20)+(label.length>20?'…':'');conversation.named=true}
  conversation.messages.push({id:`${conversation.id}-user-${Date.now()}`,role:'user',text,parts,questionParts:clone(parts),fixedSnapshot,materials,status:'已接收'});
  touch(conversation);
  const names=materials.map(item=>item.title).join('、')||'无';
  const missingNote=missing.size?'缺少'+[...missing.values()].map(title=>'《'+title+'》').join('、')+'，无法根据缺失的材料核对。\n\n':'';
  const commandReply=slashReply(conversation,text);
  const reply=commandReply?.text||`${missingNote}已接收你的问题：“${text}”\n\n本轮材料：${names}。模型为 ${queued?.model||conversation.model}，计划模式${(queued?.plan??conversation.plan)?'已开启':'未开启'}。`;
  const snapshot={parts:clone(parts),fixedSnapshot:clone(fixedSnapshot),materials:clone(materials),model:queued?.model||conversation.model,plan:queued?.plan??conversation.plan,reply,sources:clone(commandReply?.sources||[])};
  conversation.lastSnapshot=snapshot;
  conversation.messages.push({id:`${conversation.id}-ai-${Date.now()}`,role:'assistant',model:snapshot.model,text:'',streaming:true,sources:clone(snapshot.sources||[]),expanded:false,snapshot});
  if(!queued)storeDraft(conversation,[],{start:0,end:0});
  delete conversation.draftHistory;delete conversation.failure;conversation.unreadComplete=false;conversation.busy=true;conversation.followStream=true;conversation.newContent=false;conversation.initialBottom=true;
  if(current()===conversation)render();startStream(conversation,reply);if(current()===conversation)draftEditor?.focus();
}
function startStream(conversation,fullText){
  const message=conversation.messages.at(-1),simulateFailure=conversation.simulateFailureNext;
  conversation.simulateFailureNext=false;conversation.busy=true;message.model=message.model||conversation.model;
  let index=0;
  const timer=setInterval(()=>{
    if(simulateFailure&&index>=15){finishStream(conversation,false,'模拟连接中断，回答未能完成。');return}
    index=Math.min(fullText.length,index+5);message.text=fullText.slice(0,index);
    if(state.open&&current()===conversation){
      const article=q(`[data-message-id="${message.id}"]`,host),text=q('.agent-message-text',article||document.createElement('div'));
      if(text)text.textContent=message.text;
      const count=q('#agent-word-count',host);if(count)count.textContent=message.text.length.toLocaleString('zh-CN')+' 字';
      refreshStatusBar(conversation);
      const transcript=q('#agent-transcript',host),temporarilyHidden=state.narrowMain||host.hidden;
      if(transcript&&conversation.followStream&&!temporarilyHidden){transcript.scrollTop=transcript.scrollHeight;conversation.scroll=transcript.scrollTop;conversation.newContent=false}
      else{conversation.newContent=true;updateNewContent()}
    }else conversation.newContent=true;
    if(index>=fullText.length)finishStream(conversation,false);
  },55);
  streams.set(conversation,{timer,message,model:conversation.model});updateBusyUI();announce(conversation,'正在生成回答');
}
function finishStream(conversation,interrupted,failure=''){
  const stream=streams.get(conversation);if(!stream)return;
  clearInterval(stream.timer);streams.delete(conversation);conversation.busy=false;conversation.interrupting=false;touch(conversation);stream.message.streaming=false;stream.message.interrupted=interrupted;stream.message.completedAt=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date());
  let restored=false;
  if(failure){
    conversation.failure=failure;stream.message.status='失败';stream.message.failure=failure;
    const snapshot=stream.message.snapshot;
    if(snapshot&&!conversation.draft.trim()){storeDraft(conversation,clone(snapshot.parts),{start:0,end:0});conversation.draftSelection={start:draftCoordinates(snapshot.parts).length,end:draftCoordinates(snapshot.parts).length};restored=true}
  }
  conversation.unreadComplete=!interrupted&&!failure&&(!state.open||host.hidden||current()!==conversation||!conversation.followStream);
  // 中断只更新回合终态线，保留已生成正文，不混入系统说明。
  conversation.receipts.push({label:failure?'失败回执 · '+failure:interrupted?'中断回执':'回答回执',requestId:`req-demo-${Date.now()}`,turnId:`turn-demo-${conversation.id}-${conversation.receipts.length+2}`,model:stream.model});
  if(state.open&&current()===conversation){
    if(restored)render();
    else{
      const article=q(`[data-message-id="${stream.message.id}"]`,host);if(article)article.outerHTML=messageHTML(stream.message);
      const transcript=q('#agent-transcript',host);if(transcript&&conversation.followStream)transcript.scrollTop=transcript.scrollHeight;
    }
    updateBusyUI();
    if(failure)q(`[data-message-id="${stream.message.id}"] .agent-error`,host)?.scrollIntoView?.({block:'end'});
  }else if(conversation.projectId===state.projectId)refreshConversationOptions();
  announce(conversation,failure?'回答失败，'+failure:interrupted?'已中断本轮':'回答已完成');
  refreshListView();
  releaseQueued(conversation);
}
function interrupt(id){const conversation=current();if(conversation?.id!==id||!streams.has(conversation)||conversation.interrupting)return;conversation.interrupting=true;updateBusyUI();setTimeout(()=>{conversation.interrupting=false;finishStream(conversation,true)},300)}
function retryFailure(messageId){
  const conversation=current(),failed=conversation?.messages.find(item=>item.id===messageId),snapshot=failed?.snapshot;if(!conversation||!snapshot||conversation.busy)return;
  if(conversation.draft===draftText(snapshot.parts))storeDraft(conversation,[],{start:0,end:0});
  delete conversation.failure;conversation.followStream=true;conversation.newContent=false;conversation.busy=true;touch(conversation);
  conversation.messages.push({id:`${failed.id}-retry-${Date.now()}`,role:'assistant',model:snapshot.model,text:'',streaming:true,sources:clone(snapshot.sources||[]),expanded:false,snapshot});
  render();startStream(conversation,snapshot.reply);draftEditor?.focus();
}
function restoreFailure(messageId){
  const conversation=current(),failed=conversation?.messages.find(item=>item.id===messageId),snapshot=failed?.snapshot;if(!conversation||!snapshot)return;
  const end=draftCoordinates(snapshot.parts).length;storeDraft(conversation,clone(snapshot.parts),{start:end,end});delete conversation.draftHistory;render();draftEditor?.focus();announce(conversation,'失败消息已恢复为草稿');
}
function stopAllStreams(markInterrupted){
  for(const [conversation,stream] of streams){
    clearInterval(stream.timer);conversation.busy=false;stream.message.streaming=false;
    if(markInterrupted){stream.message.interrupted=true;stream.message.text+='\n\n演示面板已隐藏，本地模拟流已停止。'}
  }
  streams.clear();
}
function decide(decision){
  const conversation=current(),request=pendingRequest(conversation);if(!request?.decisions.includes(decision)||request.queued||request.submitting)return;
  request.submitting=true;render();announce(conversation,'正在提交审批决定');
  setTimeout(()=>confirmDecision(conversation,request,decision),300);
}
function confirmDecision(conversation,request,decision){
  if(!conversation.messages.includes(request)||!request.submitting)return;request.submitting=false;touch(conversation);
  const accepted=decision==='accept',rejected=decision==='reject',outcome=accepted?'已批准':rejected?'已拒绝':'已取消';
  const index=conversation.messages.indexOf(request);
  conversation.messages[index]={id:request.id,role:'receipt',turnId:request.turnId,turnIndex:request.turnIndex,outcome,rejected:!accepted,label:`${outcome} · 演示`,command:request.command};
  const original=conversation.messages.find(message=>message.id===request.turnId);
  if(original)original.status=accepted||rejected?'处理中':'本轮已结束';
  if(decision==='cancel'&&original)original.interrupted=true;
  let streamReply='';
  if(accepted){
    const tool={id:`${request.id}-tool`,role:'tool',summary:'搜索项目摘录',detail:'正在搜索…',running:true,text:`$ ${request.command}`};conversation.messages.push(tool);
    streamReply='项目摘录仍把外部客户贡献描述为分阶段验证，而非已确认量产收入。因此基准情景暂不调整；只有出现明确客户、量产时间和采购量三项证据后，再上调收入假设。';
    setTimeout(()=>{tool.running=false;tool.detail='找到 4 处相关披露';tool.text=`$ ${request.command}\n\nINTC 研究/外部客户.md:18: 外部客户仍处于分阶段验证\nINTC 研究/代工跟踪.md:42: NRE 不等于量产采购\nINTC 研究/财报口径.md:27: 外部晶圆收入尚待核对\nINTC 研究/访谈摘录.md:63: 量产时间与采购量尚未明确`;if(state.open&&current()===conversation){const node=q(`[data-message-id="${tool.id}"]`,host);if(node){q('.agent-tool-status',node).textContent='✓';q('summary span:last-child',node).textContent=tool.detail;q('p',node).textContent=tool.text}}},300);
  }else if(rejected)streamReply='已跳过命令执行。仅依据现有两张卡片，证据仍不足以确认量产收入；我会把“订单口径与量产节点”保留为待核实项。';
  if(streamReply)conversation.messages.push({id:`${request.id}-answer`,role:'assistant',model:request.model,text:'',streaming:true,sources:accepted?[source('card-1','先把“大问题”拆开','v3')]:[],expanded:false});
  conversation.receipts.push({label:`审批回执 · ${outcome}`,requestId:request.token,turnId:request.turnId,model:request.model});
  const next=conversation.messages.find(item=>item.role==='request');if(next)next.queued=false;
  const origin=requestReturn?.request===request?requestReturn.origin:null;requestReturn=null;
  if(origin&&state.conversations.includes(origin))selectConversation(origin.id,false);else{saveScroll();render()}
  if(streamReply)startStream(conversation,streamReply);else{updateBusyUI();releaseQueued(conversation)}
  if(!origin&&next)q(`[data-message-id="${next.id}"] h3`,host)?.focus({preventScroll:true});else draftEditor?.focus();
  announce(conversation,'请求'+outcome+(origin?'，已返回「'+origin.label+'」的草稿':'，已返回输入区'));
}
function hideQuoteSelection(){quoteSelection=null;if(quoteButton)quoteButton.hidden=true}
function updateQuoteSelection(){
  const selection=window.getSelection();if(!selection?.rangeCount||selection.isCollapsed){hideQuoteSelection();return}
  const range=selection.getRangeAt(0),text=selection.toString().trim(),article=range.commonAncestorContainer.nodeType===1?range.commonAncestorContainer.closest?.('.agent-message-ai'):range.commonAncestorContainer.parentElement?.closest('.agent-message-ai');
  if(!text||!article||!article.querySelector('.agent-message-text')?.contains(range.commonAncestorContainer)){hideQuoteSelection();return}
  const rect=range.getBoundingClientRect?.();if(!rect){hideQuoteSelection();return}quoteSelection={messageId:article.dataset.messageId,text};quoteButton.hidden=false;quoteButton.style.left=Math.max(8,Math.min(rect.left,innerWidth-140))+'px';quoteButton.style.top=Math.min(innerHeight-40,rect.bottom+8)+'px';
}
function addQuoteToDraft(messageId,text){
  const conversation=current();if(!conversation||!text)return;const part={kind:'quote',id:'quote-'+Date.now(),messageId,text,title:'Luna 回答',projectId:conversation.projectId},end=draftCoordinates(draftParts(conversation)).length;
  draftEditor?.replace(end,end,[part]);hideQuoteSelection();window.getSelection()?.removeAllRanges();draftEditor?.focus();
}
function locateQuote(messageId){
  const article=q(`[data-message-id="${messageId}"]`,host);if(!article)return;article.scrollIntoView?.({block:'center'});article.classList.add('agent-quote-highlight');article.focus({preventScroll:true});setTimeout(()=>article.classList.remove('agent-quote-highlight'),1200);
}
function ensureArtifactNode(message){
  const existing=nodeById(message.cardId)||window.FW.project().nodes.find(node=>node.origin?.messageId===message.id);
  if(existing)return existing;
  const conversation=current();
  const origin={kind:'ai',adopted:false,conversationId:conversation?.id,messageId:message.id,model:conversation?.model,at:new Date().toISOString()};
  const center=window.FWCanvas?.center?.()||{x:900,y:700};let created;
  window.FW.transact('保存对话成果到画布',project=>{created={id:message.cardId,type:'card',x:center.x-160,y:center.y-120,w:320,h:260,title:message.title,body:message.body,bodyHtml:message.body.split('\n').map(line=>`<p>${esc(line)}</p>`).join(''),tags:[],color:'#fffdf8',autoSize:true,origin};project.nodes.push(created)});
  return nodeById(message.cardId);
}
function handleArtifact(action,id){
  const conversation=current(),message=conversation?.messages.find(item=>item.id===id&&item.role==='artifact');if(!message)return;const node=ensureArtifactNode(message);if(!node)return;
  if(action==='open'){window.FW.openEditor(node.id);return}
  if(action==='place'){window.FW.centerOn?.(node.id);toast(`已放到画布「${node.title}」`);return}
  if(action==='ask'){
    if(draftReferences(conversation).some(item=>item.id===node.id)){toast('已引用此成果卡');draftEditor?.focus();return}
    const end=draftCoordinates(draftParts(conversation)).length;draftEditor?.replace(end,end,[referenceFor(node,conversation.projectId)]);draftEditor?.focus();toast('成果卡已加入提问');
  }
}
function openLinkedCard(id,title,locate,trigger){
  const conversation=current();
  if(!conversation||conversation.projectId!==window.FW.project().id||(trigger.dataset.agentProject&&trigger.dataset.agentProject!==conversation.projectId)||!host.contains(trigger)){toast(`来源属于「${conversation?.projectName||'其他项目'}」，请在所属项目里打开`);return}
  const node=window.FW?.project?.()?.nodes?.find(item=>item.id===id);
  if(!node){toast(trigger.matches('.agent-inline-ref')?'这张卡已删除':`演示项「${title}」没有对应原型对象；未读取任何真实材料`);return}
  const fromSource=!!trigger.closest('.agent-sources'),switchView=narrow()||!fitsSideBySide();
  if(switchView||fromSource){
    const transcript=q('#agent-transcript',host);
    narrowReturn={trigger,conversation,fromSource,scroll:transcript.scrollTop,full:state.full,
      messageId:trigger.closest('[data-message-id]')?.dataset.messageId,id,locate};
  }
  if(switchView)showNarrowMain();
  else{state.full=false;applyLayout()}
  if(locate||node.type!=='card'){
    window.FWPanels?.revealCanvas?.();window.FW?.centerOn?.(id);
    const target=qa('[data-node]',q('#canvas')).find(el=>el.dataset.node===id);
    if(target){
      target.tabIndex=-1;target.focus({preventScroll:true});
      target.classList.add('agent-target-highlight');
      setTimeout(()=>target.classList.remove('agent-target-highlight'),1100);
    }
    toast(`已定位「${node.title}」`);
  }else{
    window.FW?.select?.([id]);window.FW?.openEditor?.(id);q('#fp-title')?.focus();
    if(fromSource&&!switchView)q('#fp-close')?.addEventListener('click',()=>{if(narrowReturn?.trigger===trigger)returnToAgent()},{once:true});
  }
}

function conversationSearchText(message){
  const parts=(message.parts||message.questionParts||[]).filter(part=>typeof part!=='string').map(part=>`${part.title||''} ${part.text||''}`).join(' ');
  return [message.text,message.summary,message.title,message.body,message.command,message.label,parts].filter(Boolean).join('\n');
}
function closeConversationSearch(){q('.agent-search-layer',host)?.remove();conversationSearch=null}
function locateConversationMatch(id){
  const target=q(`[data-message-id="${id}"]`,host);if(!target)return;qa('.agent-search-highlight',host).forEach(el=>el.classList.remove('agent-search-highlight'));target.classList.add('agent-search-highlight');target.tabIndex=-1;target.scrollIntoView({block:'center'});target.focus({preventScroll:true});setTimeout(()=>target.classList.remove('agent-search-highlight'),1200);
}
function drawConversationSearchResults(){
  if(!conversationSearch)return;const {layer,conversation,query}=conversationSearch,qy=query.trim().toLocaleLowerCase();let total=0;
  conversationSearch.matches=qy?conversation.messages.filter(message=>{const text=conversationSearchText(message),lower=text.toLocaleLowerCase();let count=0,from=0;while(from<lower.length){const at=lower.indexOf(qy,from);if(at<0)break;count++;from=at+qy.length}message.__searchCount=count;total+=count;return count>0}):[];
  conversationSearch.active=Math.min(conversationSearch.active,Math.max(0,conversationSearch.matches.length-1));q('#agent-search-count',layer).textContent=qy?String(total):'0';
  const list=q('.agent-search-results',layer);list.innerHTML=conversationSearch.matches.map((message,index)=>{const text=conversationSearchText(message),at=text.toLocaleLowerCase().indexOf(qy),start=Math.max(0,at-16),snippet=(start?'…':'')+text.slice(start,at+qy.length+28)+(at+qy.length+28<text.length?'…':'');return `<button type="button" data-search-match="${esc(message.id)}" aria-selected="${index===conversationSearch.active}"><span>${esc(message.role==='user'?'你':message.role==='tool'?'工具':message.model||'Luna')}</span>${esc(snippet)}<small>${message.__searchCount} 处</small></button>`}).join('');
  qa('[data-search-match]',list).forEach(button=>button.addEventListener('click',()=>locateConversationMatch(button.dataset.searchMatch)));
}
function openConversationSearch(){
  const conversation=current();if(!conversation)return;closeConversationSearch();const layer=document.createElement('section');layer.className='agent-search-layer';layer.setAttribute('aria-label','搜索本对话');layer.innerHTML=`<div class="agent-search-bar"><input id="agent-search-input" type="search" placeholder="搜索本对话" aria-label="搜索本对话"><span id="agent-search-count">0</span><button type="button" data-search-close aria-label="关闭对话搜索">×</button></div><div class="agent-search-results"></div><p>↑↓ 选择 · Enter 定位 · Esc 关闭</p>`;q('.agent-panel',host).append(layer);conversationSearch={conversation,layer,query:'',matches:[],active:0};const input=q('#agent-search-input',layer);input.focus();input.addEventListener('input',()=>{conversationSearch.query=input.value;conversationSearch.active=0;drawConversationSearchResults()});input.addEventListener('keydown',event=>{event.stopPropagation();if(event.key==='Escape'){event.preventDefault();closeConversationSearch();draftEditor?.focus()}else if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();const length=conversationSearch.matches.length;if(length)conversationSearch.active=(conversationSearch.active+(event.key==='ArrowDown'?1:-1)+length)%length;drawConversationSearchResults()}else if(event.key==='Enter'){event.preventDefault();const match=conversationSearch.matches[conversationSearch.active];if(match)locateConversationMatch(match.id)}});q('[data-search-close]',layer).addEventListener('click',()=>{closeConversationSearch();draftEditor?.focus()});
}
function closeMenu(restoreFocus=false){
  if(!menu)return;const anchor=menuAnchor;menu.remove();menu=null;menuAnchor=null;q('#agent-more',host)?.setAttribute('aria-expanded','false');q('#agent-model',host)?.setAttribute('aria-expanded','false');if(restoreFocus&&anchor?.isConnected)anchor.focus();
}
function commitRename(conversation,value,refocus){
  if(!conversation?.renaming)return;
  const next=String(value??'').trim();
  if(next)conversation.label=next.slice(0,60);
  conversation.named=true;conversation.renaming=false;
  render();
  if(refocus)q('#agent-rename',host)?.focus({preventScroll:true});
}
function exportConversation(conversation){
  if(!conversation)return;
  const lines=[`# ${conversation.label}`,'',`> 项目：${conversation.projectName} · 模型：${conversation.model} · 导出：${new Date().toISOString()}`,'> 本地原型导出的演示对话，回答为本地模拟内容，未经查证。',''];
  const push=value=>{lines.push(value??'')};
  let turn=0;
  for(const message of conversation.messages){
    if(message.role==='user'){turn+=1;push(`## 我 · 第 ${turn} 轮`);push(message.text);push('')}
    else if(message.role==='assistant'){
      push(`## ${message.model||conversation.model}`);push(message.text);push('');
      if(message.sources?.length){push('来源：');message.sources.forEach((item,index)=>push(`- [${index+1}] ${item.title}${item.version?' · '+item.version:''}`));push('')}
      if(message.failure){push(`> 失败：${message.failure}`);push('')}
    }
    else if(message.role==='request'){push(`> 审批：${message.title} · ${message.queued?'排队中':'等待处理'}`);push('')}
    else if(message.role==='receipt'){push(`> 审批：${message.outcome||message.label}${message.command?' · '+message.command:''}`);push('')}
    else if(message.role==='tool'){push(`> 工具：${message.summary||''} · ${message.detail||''}`);push('')}
    else if(message.role==='note'){push(`> ${message.text}`);push('')}
    else if(message.role==='artifact'){push(`## 成果：${message.title}`);push(message.body||'');push('')}
  }
  const blob=new Blob([lines.join('\n')],{type:'text/markdown;charset=utf-8'});
  const url=URL.createObjectURL(blob),link=document.createElement('a');
  link.href=url;link.download=`${conversation.label}.md`;
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),0);
  toast(`已导出「${conversation.label}」`);
}
function openMenu(){
  closeMenu(false);const conversation=current(),panel=q('.agent-panel',host);if(!panel)return;
  menuAnchor=q('#agent-more',host);menu=document.createElement('div');menu.className='agent-menu';menu.setAttribute('role','menu');menu.setAttribute('aria-label','更多对话操作');
  const items=[
    ['refresh','刷新本地演示',false,'不发起网络请求'],
    ['rename','重命名对话',!conversation||conversation.busy,'修改这个会话的标题'],
    ['export','导出本会话（Markdown）',!conversation,'包含消息、审批、工具结果、成果正文'],
    ['search-conversation','搜索本对话',!conversation,'搜索当前会话的消息与引用'],
    ['external','打开外部会话',false,'只读演示列表'],
    ['simulation-info','本地模拟范围',false,'查看演示边界'],
    ['reset-demo','重置演示数据',false,'确认后可撤销本次重置'],
    ['terminal','终端续聊',!conversation||conversation.busy,conversation?.busy?'生成中不可终端续聊；不支持 GUI/CLI 并发':'打开说明，不生成命令'],
    ...(conversation&&!conversation.busy&&!pendingRequest(conversation)?[['simulate-failure',conversation.simulateFailureNext?'取消下一轮失败模拟':'模拟下一轮失败',false,'下次发送时演示连接中断']]:[]),
    ['details','会话与授权详情',!conversation,'当前没有演示会话'],
    ['-','',false,''],
    ['remove','从见岔列表移除',!conversation||conversation.busy,conversation?.busy?'生成中不可移除，请先中断或等待完成':'只移除本地演示入口']
  ];
  menu.innerHTML=items.map(([action,label,disabled,title])=>action==='-'?'<hr role="separator">':`<button type="button" role="menuitem" data-agent-menu="${action}" class="${action==='remove'?'agent-danger':''}" title="${esc(title)}" ${disabled?'disabled':''}>${action==='remove'?icon('trash'):icon(action==='refresh'?'undo':action==='rename'?'edit':action==='export'||action==='details'||action==='terminal'?'file':action==='external'?'line':'more')}<span>${label}</span></button>`).join('');
  panel.append(menu);q('#agent-more',host)?.setAttribute('aria-expanded','true');
  const anchor=q('#agent-more',host).getBoundingClientRect();menu.style.left=Math.max(8,Math.min(anchor.right-menu.offsetWidth,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(anchor.bottom+4,innerHeight-menu.offsetHeight-8))+'px';
  const buttons=qa('button:not(:disabled)',menu);
  menu.addEventListener('keydown',event=>{
    if(event.isComposing)return;event.stopPropagation();
    const index=buttons.indexOf(document.activeElement);
    if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;buttons[next]?.focus()}
    if(event.key==='Escape'){event.preventDefault();closeMenu(true)}
  });
  qa('[data-agent-menu]',menu).forEach(button=>button.addEventListener('click',()=>{
    const action=button.dataset.agentMenu;closeMenu(action==='refresh');
    if(action==='refresh'){render();q('#agent-more',host)?.focus();toast('已刷新本地演示视图 · 未发起网络请求')}
    if(action==='search-conversation')openConversationSearch();
    if(action==='rename'){const active=current();if(!active)return;active.renaming=true;render();const input=q('#agent-rename-input',host);input?.focus();input?.select()}
    if(action==='export')exportConversation(conversation);
    if(action==='simulate-failure'){
      conversation.simulateFailureNext=!conversation.simulateFailureNext;
      updateBusyUI();draftEditor?.focus();
      announce(conversation,conversation.simulateFailureNext?'下次发送将演示回答失败':'已取消失败模拟');
    }
    if(action==='external')openExternal();
    if(action==='simulation-info')openSimulationInfo();
    if(action==='reset-demo')openReset();
    if(action==='terminal')openTerminal();
    if(action==='details')openDetails();
    if(action==='remove')openRemove();
  }));
  buttons[0]?.focus();
}
function setBackgroundInert(enabled){
  if(enabled){inertRecords=[];const elements=[q('.agent-shell',host),q('.app-header'),q('#canvas'),q('#editorHost'),q('.bottom-left'),q('#toolDock'),q('.zoom-tools'),q('.object-bar')].filter(Boolean);elements.forEach(element=>{inertRecords.push([element,element.inert]);element.inert=true})}
  else{inertRecords.forEach(([element,value])=>{if(element.isConnected)element.inert=value});inertRecords=[]}
}
function beginOverlay(kind,content,modal=false){
  closeMenu(false);if(activeOverlay)closeOverlay(false);
  const returnFocus=(kind==='simulation-info'?q('#agent-local-info',host):q('#agent-more',host))||entry;
  const backdrop=document.createElement('div');backdrop.className=modal?'agent-modal-backdrop':'agent-overlay-backdrop';backdrop.dataset.agentOverlay=kind;
  backdrop.innerHTML=content;host.append(backdrop);setBackgroundInert(true);activeOverlay={element:backdrop,returnFocus};
  backdrop.addEventListener('keydown',event=>{
    event.stopPropagation();if(event.isComposing)return;
    if(event.key==='Escape'){event.preventDefault();closeOverlay(true);return}
    if(event.key==='Tab'){
      const focusable=qa('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[tabindex="0"]',backdrop).filter(element=>element.getClientRects().length);
      const first=focusable[0],last=focusable.at(-1),index=focusable.indexOf(document.activeElement);
      if(focusable.length&&((event.shiftKey&&index<=0)||(!event.shiftKey&&index===focusable.length-1))){event.preventDefault();(event.shiftKey?last:first).focus()}
    }
  });
  qa('[data-agent-close-overlay]',backdrop).forEach(button=>button.addEventListener('click',()=>closeOverlay(true)));
  (q('[data-agent-initial-focus]',backdrop)||q('button:not(:disabled),input:not(:disabled)',backdrop))?.focus();
  return backdrop;
}
function closeOverlay(restoreFocus=true){
  if(!activeOverlay)return;const old=activeOverlay;activeOverlay=null;old.element.remove();setBackgroundInert(false);if(restoreFocus&&old.returnFocus?.isConnected)old.returnFocus.focus();
}
function openDetails(){
  const conversation=current();if(!conversation)return;
  const receipts=conversation.receipts.length?conversation.receipts.map(receipt=>`<div class="agent-detail-list"><dt>类型</dt><dd>${esc(receipt.label)} · 演示数据</dd><dt>请求 ID</dt><dd><code>${esc(receipt.requestId)}</code> · 演示数据</dd><dt>回合 ID</dt><dd><code>${esc(receipt.turnId)}</code> · 演示数据</dd><dt>模型</dt><dd>${esc(receipt.model)} · 演示数据</dd></div>`).join('<hr>'):'<p>暂无回执 · 演示数据</p>';
  const overlay=beginOverlay('details',`<section class="agent-drawer" role="dialog" aria-modal="true" aria-labelledby="agent-details-title"><header class="agent-overlay-head"><h2 id="agent-details-title">会话与授权详情</h2><button type="button" class="agent-icon-button" data-agent-close-overlay aria-label="关闭详情">×</button></header><div class="agent-drawer-scroll"><section class="agent-detail-section"><h3>运行信息</h3><dl class="agent-detail-list"><dt>引擎</dt><dd>Codex · 未连接</dd><dt>当前模型</dt><dd>${esc(conversation.model)} · 演示数据</dd><dt>原生会话 ID</dt><dd><code>${esc(conversation.threadId)}</code> · 演示数据</dd><dt>运行状态</dt><dd>${esc(conversation.failure?'失败 · '+conversation.failure:pendingRequest(conversation)?'待批准':conversation.busy?'生成中':'空闲')} · 本地模拟</dd></dl></section><section class="agent-detail-section"><h3>工作信息</h3><dl class="agent-detail-list"><dt>项目作用域</dt><dd>${esc(window.FW.data.projects.find(project=>project.id===conversation.projectId)?.name||conversation.projectName||'无项目')}</dd><dt>工作路径</dt><dd><code>/Users/demo/Documents/见岔/${esc(conversation.projectId)}</code> · 演示数据</dd><dt>材料权限</dt><dd>未读取、未上传、未授权外传</dd><dt>固定项 / 句中引用</dt><dd>${conversation.fixed.length} 项 / ${draftReferences(conversation).length} 处</dd></dl></section><section class="agent-detail-section"><h3>请求回执</h3><p>以下 ID、路径与回执全部为演示数据，不代表真实请求。</p>${receipts}</section></div></section>`);
  q('[data-agent-close-overlay]',overlay)?.setAttribute('data-agent-initial-focus','');
}
function openExternal(){
  const projectId=state.projectId;
  const options=[['external-a','外部研究笔记'],['external-b','外部估值比较']].map(([id,label])=>{
    const owner=externalConversations.get(id)?.projectId,disabled=owner&&owner!==projectId;
    const ownerName=window.FW.data.projects.find(project=>project.id===owner)?.name||'其他项目';
    const hint=disabled?`属于「${ownerName}」，不能在当前项目打开` :'可添加到当前项目';
    return `<label class="agent-external-option"><input type="radio" name="agent-external" value="${id}" ${disabled?'disabled':'data-agent-initial-focus'}><span>${label}<small>${esc(hint)}</small></span></label>`;
  }).join('');
  const overlay=beginOverlay('external',`<section class="agent-modal" role="dialog" aria-modal="true" aria-labelledby="agent-external-title"><header class="agent-overlay-head"><h2 id="agent-external-title">打开外部会话 · 只读演示</h2><button type="button" class="agent-icon-button" data-agent-close-overlay aria-label="关闭外部会话">×</button></header><div class="agent-modal-body"><p>以下两项是写死的演示数据，未扫描终端或读取原生会话。默认不选择。</p><div class="agent-external-options">${options}</div></div><div class="agent-modal-actions"><button type="button" data-agent-close-overlay>取消</button><button type="button" id="agent-external-confirm" class="agent-primary" disabled>添加演示入口</button></div></section>`,true);
  const confirm=q('#agent-external-confirm',overlay);qa('input[name="agent-external"]',overlay).forEach(input=>input.addEventListener('change',()=>{confirm.disabled=false}));
  confirm.addEventListener('click',()=>{
    const selected=q('input[name="agent-external"]:checked',overlay)?.value;
    if(!selected||!overlay.isConnected||state.projectId!==projectId)return;
    const existing=externalConversations.get(selected);
    if(existing&&existing.projectId!==projectId)return;
    closeOverlay(false);
    const id=selected==='external-a'?'external-demo-a':'external-demo-b';
    const conversation=existing||{id,lastActiveAt:Date.now(),projectId,projectName:projectLabel(projectId),label:selected==='external-a'?'外部研究笔记':'外部估值比较',threadId:`thread-demo-${selected}-readonly`,draft:'',model:'Luna',plan:false,busy:false,scroll:0,initialBottom:true,followStream:true,named:true,external:true,fixed:[],receipts:[],messages:[{id:id+'-notice',role:'assistant',model:'Luna',status:'已完成',completedAt:'刚刚',text:'这是确认后添加的写死演示入口，不代表已经接入真实外部会话。'}]};
    externalConversations.set(selected,conversation);
    if(!state.conversations.includes(conversation))state.conversations.push(conversation);
    state.selected=id;render();q('#agent-draft',host)?.focus();toast('已添加写死的本地演示入口 · 未接入真实外部会话');
  });
}
function openTerminal(){
  beginOverlay('terminal',`<section class="agent-modal" role="dialog" aria-modal="true" aria-labelledby="agent-terminal-title"><header class="agent-overlay-head"><h2 id="agent-terminal-title">终端续聊 · 本地模拟</h2><button type="button" class="agent-icon-button" data-agent-close-overlay aria-label="关闭终端续聊">×</button></header><div class="agent-modal-body"><p>未生成任何命令，也不会连接终端。此原型不支持真实终端续聊或 GUI / CLI 并发。</p><p>取消或按 Esc 不会产生副作用。</p></div><div class="agent-modal-actions"><button type="button" data-agent-close-overlay data-agent-initial-focus>关闭</button></div></section>`,true);
}
function openSimulationInfo(){
  beginOverlay('simulation-info',`<section class="agent-modal" role="dialog" aria-modal="true" aria-labelledby="agent-info-title"><header class="agent-overlay-head"><h2 id="agent-info-title">本地模拟范围</h2><button type="button" class="agent-icon-button" data-agent-close-overlay aria-label="关闭模拟说明">×</button></header><div class="agent-modal-body"><p>对话演示仅本次页面保留 · 刷新后重置。</p><p>回答、工具审批、回执与终端入口均为模拟；未连接 Codex，不发起网络请求，不读取或上传项目材料。</p><p>卡片链接只复用原型内已有正文与画布定位，不会自动新增卡片或连线。</p></div><div class="agent-modal-actions"><button type="button" data-agent-close-overlay data-agent-initial-focus>知道了</button></div></section>`,true);
}
function openBranch(messageId){
  const sourceConversation=current(),message=sourceConversation?.messages.find(item=>item.id===messageId&&item.role==='user');if(!message)return;
  const overlay=beginOverlay('branch',`<section class="agent-modal" role="dialog" aria-modal="true" aria-labelledby="agent-branch-title"><header class="agent-overlay-head"><h2 id="agent-branch-title">从这里分叉？</h2><button type="button" class="agent-icon-button" data-agent-close-overlay aria-label="关闭分叉确认">×</button></header><div class="agent-modal-body"><p>复制这条提问及当时的材料快照到新会话，原会话与成果保持不变。</p><p>新会话可重新生成；之后的草稿和固定材料互不影响。</p></div><div class="agent-modal-actions"><button type="button" data-agent-close-overlay data-agent-initial-focus>取消</button><button type="button" id="agent-branch-confirm">创建分叉</button></div></section>`,true);
  q('#agent-branch-confirm',overlay).addEventListener('click',()=>createBranch(sourceConversation,message));
}
function createBranch(sourceConversation,message){
  closeOverlay(false);const id='new-demo-'+ ++state.newCounter,copied=clone(message),conversation={id,lastActiveAt:Date.now(),projectId:sourceConversation.projectId,projectName:sourceConversation.projectName,label:sourceConversation.label+' · 分叉',threadId:'thread-demo-'+sourceConversation.projectId+'-branch-'+state.newCounter,draft:'',model:sourceConversation.model,plan:sourceConversation.plan,busy:false,scroll:0,initialBottom:true,followStream:true,named:true,fixed:clone(message.fixedSnapshot||sourceConversation.fixed),receipts:[],messages:[copied],branchedFrom:sourceConversation.id,branchMessageId: copied.id};
  state.conversations.push(conversation);state.selected=id;render();draftEditor?.focus();toast('已创建分叉 · 原会话保持不变');
}
function regenerateBranch(){
  const conversation=current();if(!conversation?.branchedFrom||conversation.busy)return;const user=conversation.messages.find(item=>item.id===conversation.branchMessageId);if(!user)return;const command=slashReply(conversation,user.text),names=(user.materials||[]).map(item=>item.title).join('、')||'无',reply=command?.text||`已重新生成这条分叉提问：“${user.text}”\n\n本轮材料：${names}。模型为 ${conversation.model}，计划模式${conversation.plan?'已开启':'未开启'}。`;
  const snapshot={parts:clone(user.parts||[user.text]),fixedSnapshot:clone(user.fixedSnapshot||conversation.fixed),materials:clone(user.materials||[]),model:conversation.model,plan:conversation.plan,reply,sources:clone(command?.sources||[])};conversation.busy=true;conversation.followStream=true;conversation.messages.push({id:`${conversation.id}-regenerate-${Date.now()}`,role:'assistant',model:conversation.model,text:'',streaming:true,sources:clone(snapshot.sources),expanded:false,snapshot});render();startStream(conversation,reply);draftEditor?.focus();
}
function openReset(){
  const drafts=state.conversations.filter(item=>item.draft.trim()).length,newCount=state.conversations.filter(item=>item.named===false).length,fixedCount=state.conversations.reduce((sum,item)=>sum+item.fixed.length,0);
  const overlay=beginOverlay('reset',`<section class="agent-modal" role="dialog" aria-modal="true" aria-labelledby="agent-reset-title"><header class="agent-overlay-head"><h2 id="agent-reset-title">重置演示数据？</h2><button type="button" class="agent-icon-button" data-agent-close-overlay aria-label="关闭重置确认">×</button></header><div class="agent-modal-body"><p>这会恢复当前项目的初始演示对话，并清除本轮页面中的：</p><p>· ${drafts} 份未发送草稿<br>· ${newCount} 个新会话<br>· 固定项变更（当前共 ${fixedCount} 项）</p><p>重置前会保存快照；本次页面会话内可「撤销重置」。不会删除真实项目卡片。</p></div><div class="agent-modal-actions"><button type="button" data-agent-close-overlay data-agent-initial-focus>保留当前内容</button><button type="button" id="agent-reset-confirm" class="agent-modal-danger">确认重置</button></div></section>`,true);
  q('#agent-reset-confirm',overlay).addEventListener('click',()=>{
    if(!overlay.isConnected)return;
    resetSnapshot={state:clone(state),external:[...externalConversations.entries()].filter(([,item])=>item.projectId===state.projectId).map(([id,item])=>[id,clone(item)])};
    for(const conversation of state.conversations){const stream=streams.get(conversation);if(stream){clearInterval(stream.timer);streams.delete(conversation)}}
    closeOverlay(false);const previous=resetSnapshot.state;state=freshState(previous.projectId);Object.assign(state,{open:true,full:previous.full,width:previous.width});projectStates.set(state.projectId,state);render();
    window.FW.toast('演示数据已重置 · 原始画布卡片未删除',{label:'撤销重置',run:()=>{
      if(!resetSnapshot)return;state=clone(resetSnapshot.state);projectStates.set(state.projectId,state);for(const [id,item] of resetSnapshot.external)externalConversations.set(id,clone(item));resetSnapshot=null;state.open=true;render();q('#agent-draft',host)?.focus();toast('已撤销重置，草稿与演示会话已恢复');
    }});
  });
}
function openRemove(){
  const conversation=current();if(!conversation)return;if(conversation.busy){toast('生成中不可移除，请先中断或等待完成');return}
  const overlay=beginOverlay('remove',`<section class="agent-modal" role="dialog" aria-modal="true" aria-labelledby="agent-remove-title"><header class="agent-overlay-head"><h2 id="agent-remove-title">从见岔列表移除？</h2><button type="button" class="agent-icon-button" data-agent-close-overlay aria-label="关闭移除确认">×</button></header><div class="agent-modal-body"><p>只移除「${esc(conversation.label)}」的本地演示入口，不删除原生会话，也不执行真实操作。</p><p>取消或按 Esc 不会改变当前列表。</p></div><div class="agent-modal-actions"><button type="button" data-agent-close-overlay data-agent-initial-focus>取消</button><button type="button" id="agent-remove-confirm" class="agent-modal-danger">确认移除</button></div></section>`,true);
  q('#agent-remove-confirm',overlay).addEventListener('click',()=>{
    if(!overlay.isConnected||conversation!==current())return;closeOverlay(false);const index=state.conversations.findIndex(item=>item.id===conversation.id);state.conversations=state.conversations.filter(item=>item.id!==conversation.id);state.selected=state.conversations[Math.min(index,state.conversations.length-1)]?.id||null;render();(state.conversations.length?q('#agent-list-toggle',host):q('#agent-new',host))?.focus();toast('已从本地演示列表移除 · 未删除任何原生会话');
  });
}
function showNarrowMain(){
  if(!state.open)return;saveScroll();mentionPicker?.close();closeMenu(false);state.narrowMain=true;applyLayout();q('#canvas')?.focus();
}
// 收起面板：留在画布上继续工作，「去输入区」入口仍在头部（不依赖 toast）。
function collapsePanel(){
  if(!state.open)return;
  saveScroll();closeOverlay(false);closeMenu(false);narrowReturn=null;
  mentionPicker?.close();state.open=false;state.narrowMain=false;applyLayout();
  updateJumpEntry();
  entry?.focus({preventScroll:true});
}
function returnToAgent(){
  if(!state.open)return;
  const origin=narrowReturn;narrowReturn=null;
  state.narrowMain=false;
  if(origin?.conversation===current()){
    state.full=origin.full;origin.conversation.scroll=origin.scroll;
    origin.conversation.initialBottom=false;
  }
  applyLayout();restoreTranscript();
  let trigger=origin?.trigger;
  if(!trigger?.isConnected&&origin?.fromSource&&origin.conversation===current()){
    const message=qa('[data-message-id]',host).find(el=>el.dataset.messageId===origin.messageId);
    const attribute=origin.locate?'agentLocate':'agentOpen';
    trigger=message&&qa('.agent-source-row button',message).find(el=>el.dataset[attribute]===origin.id);
  }
  (trigger?.isConnected?trigger:q('#agent-list-toggle',host))?.focus({preventScroll:true});
}
function openAgent(reset){
  window.FW?.closePopover?.();
  if(reset){
    for(const conversation of state.conversations){const stream=streams.get(conversation);if(stream){clearInterval(stream.timer);streams.delete(conversation)}}
    for(const [id,conversation] of externalConversations)if(conversation.projectId===state.projectId)externalConversations.delete(id);
    closeOverlay(false);closeMenu(false);narrowReturn=null;state=freshState(window.FW.project().id);projectStates.set(state.projectId,state);
  }
  state.open=true;
  applyLayout();render();window.FWOnboarding?.dismiss?.();
  const pending=approvalTarget();if(pending)announce(pending,'有待批准请求');
}
function init(){
  host=document.getElementById('agentHost');entry=document.getElementById('agentDemo');workspace=document.getElementById('workspace');
  if(!host||!entry)return;
  feedback=document.createElement('span');feedback.id='agent-feedback';feedback.className='agent-sr-only';
  feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');feedback.setAttribute('aria-atomic','true');
  host.after(feedback);
  quoteButton=document.createElement('button');quoteButton.type='button';quoteButton.id='agent-quote-selection';quoteButton.className='agent-quote-selection';quoteButton.textContent='引用到提问';quoteButton.hidden=true;document.body.append(quoteButton);quoteButton.addEventListener('pointerdown',event=>event.preventDefault());quoteButton.addEventListener('click',()=>{if(quoteSelection)addQuoteToDraft(quoteSelection.messageId,quoteSelection.text)});document.addEventListener('selectionchange',updateQuoteSelection);host.addEventListener('mouseup',()=>setTimeout(updateQuoteSelection,0));
  noticePopover=document.createElement('div');noticePopover.id='agentNoticePopover';noticePopover.className='agent-notice-popover';noticePopover.hidden=true;document.body.append(noticePopover);q('#agentNotify')?.addEventListener('click',openNotifications);document.addEventListener('pointerdown',event=>{if(!noticePopover.hidden&&!noticePopover.contains(event.target)&&!event.target.closest('#agentNotify'))closeNotifications()});document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!noticePopover.hidden){closeNotifications();q('#agentNotify')?.focus()}});
  narrowReturnButton=document.createElement('button');narrowReturnButton.type='button';narrowReturnButton.id='agent-narrow-return';narrowReturnButton.className='agent-narrow-return';narrowReturnButton.textContent='← 返回对话';narrowReturnButton.setAttribute('aria-controls','agentHost');narrowReturnButton.hidden=true;narrowReturnButton.addEventListener('click',returnToAgent);entry?.insertAdjacentElement('afterend',narrowReturnButton);
  entry.addEventListener('click',()=>{if(state.open)focusComposer();else openAgent(false)});
  document.getElementById('agentJump')?.addEventListener('click',focusComposer);
  // Escape 放行给全局（通知浮层等 document 级监听需要它）；其余按键仍不冒泡，避免误触画布快捷键。
  host.addEventListener('keydown',event=>{if(event.key!=='Escape')event.stopPropagation();if(event.key==='Escape'&&!activeOverlay&&!menu&&current()?.export){event.preventDefault();current().export=null;refreshExport(current());draftEditor?.focus();toast('已取消本次发送，草稿已保留')}});
  host.addEventListener('change',event=>{if(event.target.id==='agent-export-auth'){const conversation=current();if(conversation?.export){conversation.export.authorized=event.target.checked;const confirm=q('[data-agent-export="confirm"]',host);if(confirm)confirm.disabled=!event.target.checked}}});
  host.addEventListener('click',event=>{
    const branch=event.target.closest('[data-agent-branch]');if(branch){openBranch(branch.dataset.agentBranch);return}
    const regenerate=event.target.closest('[data-branch-regenerate]');if(regenerate){regenerateBranch();return}
    const queueAction=event.target.closest('[data-queue-action]');if(queueAction){const conversation=current(),queued=conversation?.queued;if(!queued)return;if(queueAction.dataset.queueAction==='edit'){const end=draftCoordinates(queued.parts).length;storeDraft(conversation,clone(queued.parts),{start:end,end});conversation.queued=null;render();draftEditor?.focus()}else{conversation.queued=null;render();draftEditor?.focus();toast('已取消下一条消息')}return}
    const quote=event.target.closest('[data-agent-quote]');if(quote){locateQuote(quote.dataset.agentQuote);return}
    const pickQuote=event.target.closest('[data-agent-quote-pick]');if(pickQuote){const message=current()?.messages.find(item=>item.id===pickQuote.dataset.agentQuotePick);if(message)addQuoteToDraft(message.id,message.text);return}
    const artifact=event.target.closest('[data-artifact-action]');if(artifact){handleArtifact(artifact.dataset.artifactAction,artifact.dataset.artifactId);return}
    const copy=event.target.closest('[data-agent-copy]');if(copy){copyMessage(copy.dataset.agentCopy);return}
    const makeCard=event.target.closest('[data-agent-make-card]');if(makeCard){const message=current()?.messages.find(item=>item.id===makeCard.dataset.agentMakeCard);if(message)cardFromMessage(message,false);return}
    const adopt=event.target.closest('[data-agent-adopt]');if(adopt){const message=current()?.messages.find(item=>item.id===adopt.dataset.agentAdopt);if(message)cardFromMessage(message,true);return}
    const retry=event.target.closest('[data-agent-retry]');if(retry){retryFailure(retry.dataset.agentRetry);return}
    const restore=event.target.closest('[data-agent-restore]');if(restore){restoreFailure(restore.dataset.agentRestore);return}
    const exportAction=event.target.closest('[data-agent-export]');if(exportAction){const conversation=current(),action=exportAction.dataset.agentExport;if(!conversation?.export)return;if(action==='confirm'){sendCurrent(true)}else{conversation.export=null;refreshExport(conversation);draftEditor?.focus();toast(action==='reject'?'已拒绝外传，本次未发送；草稿已保留':'已取消本次发送，草稿已保留')}return}
    const open=event.target.closest('[data-agent-open]');if(open){openLinkedCard(open.dataset.agentOpen,open.dataset.agentTitle,!!open.closest('.agent-message-user'),open);return}
    const locate=event.target.closest('[data-agent-locate]');if(locate){openLinkedCard(locate.dataset.agentLocate,locate.dataset.agentTitle,true,locate);return}
    const remove=event.target.closest('[data-agent-remove-chip]');if(remove){removeChip(remove.dataset.agentRemoveChip,Number(remove.dataset.chipIndex));return}
    const expand=event.target.closest('[data-agent-expand-sources]');
    if(expand){const conversation=current(),message=conversation?.messages.find(item=>item.id===expand.dataset.agentExpandSources);if(!message)return;message.expanded=!message.expanded;const old=expand.closest('.agent-sources');if(old){old.outerHTML=sourcesHTML(message);q(`[data-agent-expand-sources="${message.id}"]`,host)?.focus()}}
  });
  document.addEventListener('pointerdown',event=>{if(menu&&!menu.contains(event.target)&&!event.target.closest('#agent-more,#agent-model'))closeMenu(true)});
  window.addEventListener('resize',applyLayout);
  window.visualViewport?.addEventListener('resize',sizeToVisibleViewport);
  window.visualViewport?.addEventListener('scroll',sizeToVisibleViewport);
  window.addEventListener('pagehide',()=>stopAllStreams(false));
  if(new URLSearchParams(location.search).get('agent-demo')==='1')openAgent(true);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();

