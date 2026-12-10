import { useLayoutEffect, useRef, useState } from 'react';
import type { AccessService } from '../../backend/src/services/access';
import type { ExternalAction, ExternalScope } from '../../backend/src/mapping/external-access-contracts';
import type { Card, Project } from '../../backend/src/mapping/contracts';
import './workspace-external-access.css';

type Session = ReturnType<AccessService['externalForProject']>[number];
type Decision = Parameters<AccessService['manageExternal']>[3];
const actionNames: Record<ExternalAction, string> = {
  'card.read': '查阅卡片',
  'card.title': '改标题',
  'body.patch': '修改指定正文区间',
  'canvas.layout': '整理布局与结构',
  'candidate.add': '添加 AI 候选',
  'pdf.segment': '读取指定 PDF 页段',
  'export.png': '导出 PNG',
  'export.markdown': '导出 Markdown',
};
const stateNames: Record<Session['state'], string> = {
  pending: '待审批', active: '有效', expired: '已到期', cancelled: '已取消', revoked: '已撤销',
};
const confirmedActions = new Set<ExternalAction>(['card.title', 'canvas.layout', 'candidate.add']);

type Props = { project: Project; cards: Card[]; selection: readonly string[]; disabled: boolean };

function requestError(cause: unknown) {
  return cause instanceof Error ? cause.message : '暂时无法打开外部会话授权。';
}

export function WorkspaceExternalAccess({ disabled, ...props }: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <button type="button" ref={trigger} data-workspace-external-access aria-haspopup="dialog" disabled={disabled}
      onClick={() => setOpen(true)}>外部 Agent 授权</button>
    {open && <ExternalAccessDialog {...props} close={() => {
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    }} />}
  </>;
}

function ExternalAccessDialog({ project, cards, selection, close }: Omit<Props, 'disabled'> & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const endpoint = `/api/mapping/projects/${encodeURIComponent(project.id)}/external-access`;
  const [sessions, setSessions] = useState<Session[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [label, setLabel] = useState('');
  const [minutes, setMinutes] = useState(60);
  const [issued, setIssued] = useState<{ token: string; session: Session }>();
  const [review, setReview] = useState<string>();

  async function request<T>(method = 'GET', payload?: unknown, signal?: AbortSignal): Promise<T> {
    const response = await fetch(endpoint, {
      method, credentials: 'same-origin', ...(signal ? { signal } : {}),
      ...(payload ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {}),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message ?? '外部会话授权暂时不可用。');
    return result as T;
  }

  useLayoutEffect(() => {
    const element = dialog.current;
    const load = new AbortController();
    element?.showModal();
    void request<Session[]>('GET', undefined, load.signal).then(setSessions, cause => {
      if (!load.signal.aborted) setError(requestError(cause));
    }).finally(() => { if (!load.signal.aborted) setBusy(false); });
    return () => { load.abort(); element?.close(); };
  }, [endpoint]);

  async function update(run: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try { await run(); }
    catch (cause) { setError(requestError(cause)); }
    finally { setBusy(false); }
  }

  function decide(sessionId: string, decision: Decision) {
    return update(async () => {
      const next = await request<Session>('PUT', { sessionId, decision });
      setSessions(current => current.map(session => session.id === next.id ? next : session));
      if (issued?.session.id === sessionId && decision.action !== 'approve') setIssued(undefined);
      setReview(undefined);
      setMessage(stateNames[next.state]);
    });
  }

  const cardName = (id: string) => cards.find(card => card.id === id)?.title || id;
  const selectedCardIds = cards.filter(card => selection.includes(card.item.id)).map(card => card.id);
  return <dialog ref={dialog} className="workspace-backup workspace-external-access" aria-labelledby="external-access-title"
    onCancel={event => { event.preventDefault(); close(); }}>
    <header>
      <h2 id="external-access-title">外部 Agent 授权</h2>
      <button type="button" autoFocus onClick={close}>关闭</button>
    </header>
    <p className="workspace-backup-version">当前项目 · {project.name}</p>
    <p>撤销或到期会停止后续访问。Agent 已取得的内容仍由对方保留。</p>
    {error && <p role="alert">{error}</p>}
    <p role="status">{message || (busy ? '正在读取授权状态…' : '')}</p>
    <section aria-labelledby="external-access-new">
      <h3 id="external-access-new">新建会话</h3>
      <form onSubmit={event => {
        event.preventDefault();
        void update(async () => {
          const next = await request<{ token: string; session: Session }>('POST', { label: label.trim(), lifetimeMinutes: minutes });
          setIssued(next);
          setSessions(current => [next.session, ...current]);
          setLabel('');
        });
      }}>
        <label>Agent 名称<input maxLength={100} value={label} onChange={event => setLabel(event.target.value)} required /></label>
        <label>从创建起有效的分钟数<input type="number" min={1} max={1440} required value={Number.isNaN(minutes) ? '' : minutes}
          onChange={event => setMinutes(event.target.valueAsNumber)} /></label>
        <button type="submit" disabled={busy || !label.trim()}>生成待授权凭据</button>
      </form>
      {issued && <div className="workspace-backup-result">
        <p>将凭据交给 {issued.session.label}。审批前，它只能查询本会话和提交申请。凭据只显示一次。</p>
        <label>待授权凭据<input readOnly value={issued.token} onFocus={event => event.currentTarget.select()} /></label>
        <button type="button" onClick={() => void navigator.clipboard.writeText(issued.token)
          .then(() => setMessage('已复制凭据'), cause => setError(requestError(cause)))}>复制凭据</button>
      </div>}
    </section>
    <section aria-labelledby="external-access-sessions">
      <div className="external-access-section-title">
        <h3 id="external-access-sessions">本项目会话</h3>
        <button type="button" disabled={busy} onClick={() => void update(async () => {
          setSessions(await request<Session[]>());
          setReview(undefined);
        })}>刷新</button>
      </div>
      {!busy && !sessions.length && <p>本项目还没有外部会话。</p>}
      {sessions.map(session => <article key={session.id}>
        <h4>{session.label} <small>{stateNames[session.state]}</small></h4>
        <p className="workspace-backup-version"><time dateTime={session.expiresAt}>
          {new Date(session.expiresAt).toLocaleString('zh-CN', { hour12: false })}
        </time> 到期</p>
        {session.approved && <p>
          {session.approved.objects.kind === 'project' ? '整个项目' : session.approved.objects.cardIds.map(cardName).join('、')}
          {' · '}{session.approved.actions.map(action => actionNames[action]).join('、')}
        </p>}
        {session.state === 'pending' && <div className="workspace-backup-actions">
          <button type="button" disabled={busy} onClick={() => setReview(session.id)}>审阅授权</button>
          <button type="button" disabled={busy} onClick={() => void decide(session.id, { action: 'cancel' })}>取消申请</button>
        </div>}
        {session.state === 'active' &&
          <button type="button" disabled={busy} onClick={() => void decide(session.id, { action: 'revoke' })}>撤销授权</button>}
        {session.state === 'pending' && review === session.id &&
          <ReviewScope session={session} cards={cards} selectedCardIds={selectedCardIds} busy={busy}
            approve={scope => void decide(session.id, { action: 'approve', scope })} />}
      </article>)}
    </section>
  </dialog>;
}

function ReviewScope({ session, cards, selectedCardIds, busy, approve }: {
  session: Session; cards: Card[]; selectedCardIds: string[]; busy: boolean; approve: (scope: ExternalScope) => void;
}) {
  const [kind, setKind] = useState(session.requested?.objects.kind ?? 'cards');
  const [cardIds, setCardIds] = useState(session.requested?.objects.kind === 'cards'
    ? session.requested.objects.cardIds.filter(id => cards.some(card => card.id === id)) : selectedCardIds);
  const [actions, setActions] = useState<ExternalAction[]>(session.requested?.actions ?? ['card.read']);
  const requestedBody = session.requested?.body?.filter(target => kind === 'project' || cardIds.includes(target.cardId)) ?? [];
  const requestedPdf = session.requested?.pdf ?? [];
  const effectiveActions = actions.filter(action => (action !== 'body.patch' || requestedBody.length) &&
    (action !== 'pdf.segment' || requestedPdf.length));
  const valid = effectiveActions.length > 0 && (kind === 'project' || cardIds.length > 0 && cardIds.length <= 200);
  return <form className="external-access-review" onSubmit={event => {
    event.preventDefault();
    if (valid) approve({
      objects: kind === 'project' ? { kind } : { kind, cardIds },
      actions: effectiveActions,
      ...(effectiveActions.includes('body.patch') ? { body: requestedBody } : {}),
      ...(effectiveActions.includes('pdf.segment') ? { pdf: requestedPdf } : {}),
    });
  }}>
    <h4>授予 {session.label} 的范围</h4>
    <p>{session.requested ? '以下已填入 Agent 申请的范围，可按任务收窄。' : 'Agent 尚未提交申请。你可以直接选择查阅和其他操作。'}</p>
    <fieldset disabled={busy}>
      <legend>对象范围</legend>
      <label><input type="radio" name="external-scope" checked={kind === 'cards'} onChange={() => setKind('cards')} />指定卡片</label>
      <label><input type="radio" name="external-scope" checked={kind === 'project'} onChange={() => setKind('project')} />整个项目</label>
      {kind === 'cards' && <div className="external-access-options">
        {!cards.length && <p>项目当前没有已保存的卡片。</p>}
        {cards.map(card => <label key={card.id}>
          <input type="checkbox" checked={cardIds.includes(card.id)} onChange={event => setCardIds(event.target.checked
            ? [...cardIds, card.id] : cardIds.filter(id => id !== card.id))} />
          <span>{card.title || '无标题卡片'} <small>{card.id}</small></span>
        </label>)}
      </div>}
    </fieldset>
    <fieldset disabled={busy}>
      <legend>允许的操作</legend>
      {(Object.keys(actionNames) as ExternalAction[]).map(action => {
        const disabled = action === 'body.patch' && !requestedBody.length || action === 'pdf.segment' && !requestedPdf.length;
        return <label key={action}>
          <input type="checkbox" checked={!disabled && actions.includes(action)} disabled={disabled}
            onChange={event => setActions(event.target.checked ? [...actions, action] : actions.filter(value => value !== action))} />
          <span>{actionNames[action]}{confirmedActions.has(action) && <small>执行时需本人确认</small>}
            {disabled && <small>需 Agent 提供具体范围</small>}</span>
        </label>;
      })}
      {effectiveActions.includes('body.patch') && <ul>
        {requestedBody.map((target, index) => {
          const card = cards.find(card => card.id === target.cardId);
          const text = card?.body.versionId === target.bodyVersionId
            ? card.body.blocks.find(block => block.id === target.blockId)?.text : undefined;
          return <li key={index}>{card?.title || target.cardId}，字符 {target.range.start}–{target.range.end}
            {text !== undefined ? <blockquote>{text.slice(target.range.start, target.range.end) || '插入点'}</blockquote>
              : '，正文版本已变化'}</li>;
        })}
      </ul>}
      {effectiveActions.includes('pdf.segment') && <ul>
        {requestedPdf.map((target, index) => {
          const name = cards.flatMap(card => card.attachments?.items ?? []).find(item => item.assetId === target.assetId)?.name;
          return <li key={index}>{name ?? target.assetId}，第 {target.firstPage}–{target.lastPage} 页
            <small>版本 {target.version}</small></li>;
        })}
      </ul>}
    </fieldset>
    <button type="submit" disabled={busy || !valid}>批准授权</button>
  </form>;
}
