import { useLayoutEffect, useState, type RefObject } from 'react';
import type { CanvasObjectRef } from '../../backend/src/mapping/card-reference';
import type { Project } from '../../backend/src/mapping/contracts';
import type { ExternalShares } from '../../backend/src/mapping/external-shares';
import type { AccessService } from '../../backend/src/services/access';
import { requestWorkspaceApproval } from './api';
import './workspace-external-access.css';

type Session = ReturnType<AccessService['externalForProject']>[number];
type Result = ReturnType<ExternalShares['select']>;
type Props = { project: Project; targets: CanvasObjectRef[]; disabled: boolean; dialog: RefObject<HTMLDialogElement | null> };

const labels: Record<CanvasObjectRef['kind'], string> = {
  card: '卡片', connector: '连线', group: '组合', frame: '分区', text: '独立文字',
  shape: '形状', stroke: '笔迹', image: '图片', video: '视频',
};

export function WorkspaceSelectionShare({ project, targets, disabled, dialog }: Props) {
  const [selection, setSelection] = useState<CanvasObjectRef[]>();
  return <>
    <button type="button" aria-haspopup="dialog" disabled={disabled || !targets.length}
      onMouseDown={event => event.preventDefault()} onClick={() => setSelection(targets)}>分享选区给外部 Agent</button>
    {selection && <SelectionDialog project={project} targets={selection} dialog={dialog} close={() => setSelection(undefined)} />}
  </>;
}

function SelectionDialog({ project, targets, dialog, close }: Omit<Props, 'disabled'> & { close: () => void }) {
  const base = '/api/mapping/projects/' + encodeURIComponent(project.id);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionId, setSessionId] = useState('');
  const [includeAdjacentConnectors, setIncludeAdjacentConnectors] = useState(false);
  const [preview, setPreview] = useState<Extract<Result, { action: 'preview' }>>();
  const [shared, setShared] = useState<Extract<Result, { action: 'share' }>>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useLayoutEffect(() => {
    const element = dialog.current;
    const load = new AbortController();
    element?.showModal();
    void requestWorkspaceApproval<Session[]>(base + '/external-access', 'GET', undefined, load.signal)
      .then(rows => {
        if (load.signal.aborted) return;
        setSessions(rows.filter(row => row.effective?.actions.some(action => action === 'card.read' || action === 'canvas.read')));
      }, cause => { if (!load.signal.aborted) setError(cause.message); })
      .finally(() => { if (!load.signal.aborted) setBusy(false); });
    return () => { load.abort(); element?.close(); };
  }, [base, dialog]);

  async function submit() {
    if (!sessionId || busy || shared) return;
    setBusy(true);
    setError('');
    try {
      const input = { sessionId, targets, includeAdjacentConnectors };
      const result = await requestWorkspaceApproval<Result>(base + '/external-shares', 'POST', preview
        ? { ...input, action: 'share', revision: preview.revision }
        : { ...input, action: 'preview' });
      if (result.action === 'preview') setPreview(result);
      else setShared(result);
    } catch (cause) {
      setPreview(undefined);
      setError(cause instanceof Error ? cause.message : '暂时无法分享选区。');
    } finally {
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className="workspace-backup workspace-external-access" aria-labelledby="selection-share-title"
    onCancel={event => { event.preventDefault(); if (!busy) close(); }} onKeyDown={event => event.stopPropagation()}>
    <header>
      <h2 id="selection-share-title">分享选区给外部 Agent</h2>
      <button type="button" autoFocus disabled={busy} onClick={close}>关闭</button>
    </header>
    <p className="workspace-backup-version">当前项目 · {project.name}</p>
    {error && <p role="alert">{error}</p>}
    {shared ? <section>
      <p role="status">{notice || `已分享 ${shared.memberCount} 个保存对象 · 修订 ${shared.revision}`}</p>
      <label>分享编号<input readOnly value={shared.shareId} onFocus={event => event.currentTarget.select()} /></label>
      <button type="button" onClick={() => void navigator.clipboard.writeText(shared.shareId)
        .then(() => setNotice('已复制分享编号'), () => setError('复制分享编号失败，请手动选取。'))}>复制分享编号</button>
    </section> : <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      {!busy && !sessions.length && <p>请先在「外部 Agent 授权」批准可读取当前项目的会话。</p>}
      {sessions.length > 0 && <>
        <label>接收会话
          <select value={sessionId} required disabled={busy} onChange={event => {
            setSessionId(event.target.value);
            setIncludeAdjacentConnectors(false);
            setPreview(undefined);
          }}>
            <option value="">请选择</option>
            {sessions.map(row => <option key={row.id} value={row.id}>{row.label} · {row.id}</option>)}
          </select>
        </label>
        {sessions.find(row => row.id === sessionId)?.effective?.actions.includes('canvas.read') && <label>
          <input type="checkbox" checked={includeAdjacentConnectors} disabled={busy} onChange={event => {
            setIncludeAdjacentConnectors(event.target.checked);
            setPreview(undefined);
          }} />包括获准卡片的一跳连线
        </label>}
        {preview ? <>
          <p>将分享以下 {preview.members.length} 个已保存对象 · 修订 {preview.revision}</p>
          {preview.restricted && <p>有对象超出会话范围或已不可用。</p>}
          <ul className="external-access-options" aria-label="将分享的已保存对象">
            {preview.members.map(row => <li key={row.reference}>{labels[row.kind]} · {row.label || row.id}</li>)}
          </ul>
        </> : <p>分区与组合按已保存的成员展开。之后的草稿和新增成员留在工作台。</p>}
        <button type="submit" disabled={!sessionId || busy}>{preview ? '确认分享' : '核对分享范围'}</button>
      </>}
    </form>}
  </dialog>;
}
