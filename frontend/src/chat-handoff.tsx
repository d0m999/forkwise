import { useRef, useState } from 'react';
import type { HandoffMaterial } from '../../backend/src/agent-chat/handoff';
import { formatCardReference, parseCardReference, parsePdfReference } from '../../backend/src/mapping/card-reference';

export function HandoffPicker({text,projects,submit}:{
  text:string;projects:{id:string;name:string}[];submit:(target:string,paragraph:number,requestId:string)=>Promise<void>;
}) {
  const [open,setOpen] = useState(false), [target,setTarget] = useState(''), [paragraph,setParagraph] = useState(1);
  const [busy,setBusy] = useState(false), [error,setError] = useState('');
  const retry = useRef<{target:string;paragraph:number;requestId:string}>(undefined);
  if (!open) return <button type="button" onClick={()=>setOpen(true)}>交接到其他项目</button>;
  const paragraphs = text.split(/\u2029|\r?\n(?:[\t ]*\r?\n)+/u).map(value=>value.trim()).filter(Boolean);
  async function transfer() {
    setBusy(true); setError('');
    const attempt = retry.current;
    if (!attempt || attempt.target !== target || attempt.paragraph !== paragraph)
      retry.current = {target,paragraph,requestId:crypto.randomUUID()};
    try { await submit(target,paragraph,retry.current!.requestId); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  return <fieldset disabled={busy}><legend>交接说明</legend>
    <label>结论段落<select value={paragraph} onChange={event=>setParagraph(Number(event.target.value))}>
      {paragraphs.map((_,i)=><option key={i} value={i+1}>第 {i+1} 段</option>)}
    </select></label>
    <p>{paragraphs[paragraph-1]}</p>
    <label>目标项目<select value={target} onChange={event=>setTarget(event.target.value)}>
      <option value="">选择项目</option>{projects.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
    </select></label>
    <button type="button" disabled={!target || !paragraphs[paragraph-1]} onClick={()=>void transfer()}>在目标项目继续讨论</button>
    <button type="button" onClick={()=>setOpen(false)}>取消</button>
    {error && <span role="alert">{error}</span>}
  </fieldset>;
}

export type HandoffView = {sourceProjectId:string;text:string;grants:HandoffMaterial[]};

export function ReceivedHandoff({handoff,change,insert,insertDisabled}:{
  handoff:HandoffView;change:(item:HandoffMaterial,allow:boolean)=>Promise<void>;insert:(reference:string)=>void;insertDisabled:boolean;
}) {
  const [kind,setKind] = useState<HandoffMaterial['kind']>('card'), [input,setInput] = useState('');
  const [error,setError] = useState(''), [busy,setBusy] = useState(false);
  async function update(item:HandoffMaterial,allow:boolean) {
    setError(''); setBusy(true);
    try {
      let id = item.id.trim();
      if (item.kind === 'card' && id.startsWith('forkwise:')) {
        const parsed = parseCardReference(id);
        if (parsed.projectId !== handoff.sourceProjectId) throw new Error('该引用不属于交接说明的原项目。');
        id = parsed.cardId;
      }
      if (item.kind === 'pdf' && id.startsWith('forkwise:')) {
        const parsed = parsePdfReference(id);
        if (parsed.projectId !== handoff.sourceProjectId) throw new Error('该引用不属于交接说明的原项目。');
        id = parsed.assetId;
      }
      await change({kind:item.kind,id},allow);
      setInput('');
    } catch (failure) { setError((failure as Error).message); } finally {setBusy(false);}
  }
  return <section aria-label="收到的交接说明"><strong>交接说明</strong><p style={{whiteSpace:'pre-wrap'}}>{handoff.text}</p>
    <details><summary>授权读取原项目材料</summary>
      <fieldset disabled={busy}><legend>仅授权给本对话</legend>
        <label>材料类型<select value={kind} onChange={e=>setKind(e.target.value as HandoffMaterial['kind'])}>
          <option value="card">卡片</option><option value="pdf">PDF 原件</option></select></label>
        <label>{kind === 'card' ? '原卡片引用或身份' : '原 PDF 引用或身份'}<input value={input} onChange={e=>setInput(e.target.value)} /></label>
        <button type="button" disabled={!input.trim()} onClick={()=>void update({kind,id:input},true)}>授权此项材料</button>
        {handoff.grants.map(row=><div key={row.kind+':'+row.id}><span>{row.kind === 'card' ? '卡片' : 'PDF'} · {row.id}</span>
          <button type="button" disabled={insertDisabled} onClick={()=>insert(row.kind === 'card' ? formatCardReference(handoff.sourceProjectId,row.id) :
            JSON.stringify({projectId:handoff.sourceProjectId,assetId:row.id}))}>将引用放入消息</button>
          <button type="button" onClick={()=>void update(row,false)}>撤销授权</button></div>)}
      </fieldset>
      {error && <span role="alert">{error}</span>}
    </details>
  </section>;
}
