import { recoveryPrefix as workspaceRecoveryPrefix } from './workspace-recovery';
import { chatFeedback, useChatText } from './chat-language';
import { useMessages } from './workspace-language';
import { useTooltips } from './workspace-appearance';
import { useLayoutEffect, useState, type RefObject } from 'react';
import type { CanvasObjectRef } from '../../backend/src/mapping/card-reference';
import type { Project } from '../../backend/src/mapping/contracts';
import { ShareConfirmationAttempt } from '../../backend/src/mapping/external-share-contracts';
import type { ExternalShares } from '../../backend/src/mapping/external-shares';
import type { AccessService } from '../../backend/src/services/access';
import { MappingError, requestWorkspaceApproval } from './api';
import './workspace-external-access.css';

type Session = ReturnType<AccessService['externalForProject']>[number];
type Result = ReturnType<ExternalShares['select']>['body'];
type Props = { project: Project; targets: CanvasObjectRef[]; disabled: boolean; dialog: RefObject<HTMLDialogElement | null> };
const terminalShareErrors = new Set(['SHARE_REVISION_CHANGED', 'IDEMPOTENCY_MISMATCH', 'NOT_FOUND',
  'EXTERNAL_ACCESS_INACTIVE', 'EMPTY_SHARED_SELECTION', 'SHARED_SELECTION_TOO_LARGE', 'SNAPSHOT_CAPACITY']);

const labels: Record<CanvasObjectRef['kind'], string> = {
  card: '卡片', connector: '连线', group: '组合', frame: '分区', text: '独立文字',
  shape: '形状', stroke: '笔迹', image: '图片', video: '视频',
};

export function WorkspaceSelectionShare({ project, targets, disabled, dialog }: Props) {
  const t = useMessages();
  const tooltips = useTooltips();
  const [selection, setSelection] = useState<CanvasObjectRef[]>();
  const journalKey = workspaceRecoveryPrefix + 'forkwise.pendingShare:' + project.id;
  const [pending, setPending] = useState<ShareConfirmationAttempt | undefined>(() => {
    try { return ShareConfirmationAttempt.safeParse(JSON.parse(sessionStorage.getItem(journalKey) ?? 'null')).data; }
    catch { return undefined; }
  });
  function retainPending(attempt: ShareConfirmationAttempt | undefined) {
    setPending(attempt);
    try {
      if (attempt) sessionStorage.setItem(journalKey, JSON.stringify(attempt));
      else sessionStorage.removeItem(journalKey);
    } catch { /* The live dialog still retains the fixed confirmation. */ }
  }
  const reason = disabled ? t.beforeShare : !targets.length && !pending ? t.selectToShare : undefined;
  return <>
    <button type="button" className="topbar-share" data-project-action aria-label={t.share} aria-haspopup="dialog" disabled={disabled || !targets.length && !pending}
      aria-description={reason} title={tooltips ? reason ?? t.share : undefined}
      onMouseDown={event => event.preventDefault()} onClick={() => setSelection(pending?.input.targets ?? targets)}><span className="topbar-full-label">{t.share}</span><span className="topbar-short-label">{t.shareShort}</span></button>
    {selection && <SelectionDialog project={project} targets={selection} dialog={dialog} close={() => setSelection(undefined)}
      pending={pending} retainPending={retainPending} />}
  </>;
}

function SelectionDialog({ project, targets, dialog, close, pending, retainPending }: Omit<Props, 'disabled'> & {
  close: () => void; pending: ShareConfirmationAttempt | undefined; retainPending: (attempt: ShareConfirmationAttempt | undefined) => void;
}) {
  const ui = useChatText();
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
    if ((!sessionId && !pending) || busy || shared) return;
    const input = { sessionId, targets, includeAdjacentConnectors };
    const attempt = pending ?? (preview && { key: crypto.randomUUID(), input: {
      ...input, action: 'share' as const, revision: preview.revision,
    } });
    setBusy(true);
    setError('');
    try {
      if (attempt && !pending) retainPending(attempt);
      const result = await requestWorkspaceApproval<Result>(base + '/external-shares', 'POST',
        attempt?.input ?? { ...input, action: 'preview' }, undefined, attempt?.key);
      if (result.action === 'preview') setPreview(result);
      else {
        retainPending(undefined);
        setShared(result);
      }
    } catch (cause) {
      if (cause instanceof MappingError && terminalShareErrors.has(cause.code)) {
        retainPending(undefined);
        setPreview(undefined);
      }
      setError(cause instanceof MappingError ? cause.message : attempt ? '未收到分享结果，请重试确认。' : '暂时无法核对分享范围。');
    } finally {
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className="workspace-backup workspace-external-access" aria-labelledby="selection-share-title"
    onCancel={event => { event.preventDefault(); if (!busy) close(); }} onKeyDown={event => event.stopPropagation()}>
    <header>
      <h2 id="selection-share-title">{ui("分享选区给外部 Agent")}</h2>
      <button type="button" autoFocus disabled={busy} onClick={close}>{ui("关闭")}</button>
    </header>
    <p className="workspace-backup-version">{ui("当前项目 ·")} {project.name}</p>
    {error && <p role="alert">{chatFeedback(error, ui)}</p>}
    {shared ? <section>
      <p role="status">{ui(notice) || ui("已分享 {0} 个保存对象 · 修订 {1}", shared.memberCount, shared.revision)}</p>
      {shared.snapshot === null && <p>{ui("初始快照已失效，可凭分享编号在原范围开启最新保存版本。")}</p>}
      <label>{ui("分享编号")}<input readOnly value={shared.shareId} onFocus={event => event.currentTarget.select()} /></label>
      <button type="button" onClick={() => void navigator.clipboard.writeText(shared.shareId)
        .then(() => setNotice('已复制分享编号'), () => setError('复制分享编号失败，请手动选取。'))}>{ui("复制分享编号")}</button>
    </section> : pending ? <section>
      <p>{ui("上次确认分享的结果待核对。重试会沿用此前确认的会话和范围。")}</p>
      <button type="button" disabled={busy} onClick={() => void submit()}>{ui("重试确认分享")}</button>
    </section> : <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      {!busy && !sessions.length && <p>{ui("请先在「外部 Agent 授权」批准可读取当前项目的会话。")}</p>}
      {sessions.length > 0 && <>
        <label>{ui("接收会话")} <select value={sessionId} required disabled={busy} onChange={event => {
            setSessionId(event.target.value);
            setIncludeAdjacentConnectors(false);
            setPreview(undefined);
          }}>
            <option value="">{ui("请选择")}</option>
            {sessions.map(row => <option key={row.id} value={row.id}>{row.label} · {row.id}</option>)}
          </select>
        </label>
        {sessions.find(row => row.id === sessionId)?.effective?.actions.includes('canvas.read') && <label>
          <input type="checkbox" checked={includeAdjacentConnectors} disabled={busy} onChange={event => {
            setIncludeAdjacentConnectors(event.target.checked);
            setPreview(undefined);
          }} />{ui("包括获准卡片的一跳连线")} </label>}
        {preview ? <>
          <p>{ui("将分享以下")} {preview.members.length} {ui("个已保存对象 · 修订")} {preview.revision}</p>
          {preview.restricted && <p>{ui("有对象超出会话范围或已不可用。")}</p>}
          <ul className="external-access-options" aria-label={ui("将分享的已保存对象")}>
            {preview.members.map(row => <li key={row.reference}><span>{ui(labels[row.kind])} · {row.label || row.id}</span>
              {row.label && row.label !== row.id && <small> · {row.id}</small>}</li>)}
          </ul>
        </> : <p>{ui("分区与组合按已保存的成员展开。之后的草稿和新增成员留在工作台。")}</p>}
        <button type="submit" disabled={!sessionId || busy}>{preview ? ui("确认分享") : ui("核对分享范围")}</button>
      </>}
    </form>}
  </dialog>;
}
