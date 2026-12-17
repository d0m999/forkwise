import { chatFeedback, useChatText } from './chat-language';
import { useLayoutEffect, useState, type RefObject } from 'react';
import type { AccessService } from '../../backend/src/services/access';
import { EXPORT_READ_REQUIRED, exportReadMissing, type ExternalAction, type ExternalScope } from '../../backend/src/mapping/external-access-contracts';
import type { Card, Project } from '../../backend/src/mapping/contracts';
import { formatPdfReference } from '../../backend/src/mapping/card-reference';
import type { ExternalPdfTarget, PdfSegmentRange, PdfSegmentResult } from '../../backend/src/mapping/pdf-segment-contracts';
import type { PdfChip } from '../../backend/src/agent-chat/pdf-context';
import { validBodyPatchRange } from '../../backend/src/mapping/body-text';
import { api, requestWorkspaceApproval } from './api';
import { ExternalCardTitleOperations } from './workspace-external-card-title';
import { WorkspaceExternalLayout } from './workspace-external-layout';
import { WorkspaceExternalCandidates } from './workspace-external-candidates';
import './workspace-external-access.css';

type Session = ReturnType<AccessService['externalForProject']>[number];
type Decision = Parameters<AccessService['manageExternal']>[3];
const actionNames: Record<ExternalAction, string> = {
  'card.read': '查阅卡片',
  'canvas.read': '查阅本人分享的非卡片对象',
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

type Props = { project: Project; cards: Card[]; selection: readonly string[]; close: () => void;
  dialog: RefObject<HTMLDialogElement | null>;
  locate: (reference: string, valid: () => boolean) => Promise<void>;
  committed: () => Promise<void> };

function requestError(cause: unknown) {
  return cause instanceof Error ? cause.message : '暂时无法打开外部会话授权。';
}

export function WorkspaceExternalAccess({ project, cards, selection, dialog, locate, committed, close }: Props) {
  const ui = useChatText();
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
    return requestWorkspaceApproval<T>(endpoint, method, payload, signal);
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

  function requestClose() {
    dialog.current?.close();
    close();
  }

  const cardName = (id: string) => cards.find(card => card.id === id)?.title || id;
  const selectedCardIds = cards.filter(card => selection.includes(card.item.id)).map(card => card.id);
  return <dialog ref={dialog} className="workspace-backup workspace-external-access" aria-labelledby="external-access-title"
    onCancel={event => { event.preventDefault(); requestClose(); }}>
    <header>
      <h2 id="external-access-title">{ui("外部 Agent 授权")}</h2>
      <button type="button" autoFocus onClick={requestClose}>{ui("关闭")}</button>
    </header>
    <p className="workspace-backup-version">{ui("当前项目 ·")} {project.name}</p>
    <p>{ui("撤销或到期会停止后续访问。Agent 已取得的内容仍由对方保留。")}</p>
    {error && <p role="alert">{chatFeedback(error, ui)}</p>}
    <p role="status">{ui(message) || (busy ? ui("正在读取授权状态…") : '')}</p>
    <section aria-labelledby="external-access-new">
      <h3 id="external-access-new">{ui("新建会话")}</h3>
      <form onSubmit={event => {
        event.preventDefault();
        void update(async () => {
          const next = await request<{ token: string; session: Session }>('POST', { label: label.trim(), lifetimeMinutes: minutes });
          setIssued(next);
          setSessions(current => [next.session, ...current]);
          setLabel('');
        });
      }}>
        <label>{ui("Agent 名称")}<input maxLength={100} value={label} onChange={event => setLabel(event.target.value)} required /></label>
        <label>{ui("从创建起有效的分钟数")}<input type="number" min={1} max={1440} required value={Number.isNaN(minutes) ? '' : minutes}
          onChange={event => setMinutes(event.target.valueAsNumber)} /></label>
        <button type="submit" disabled={busy || !label.trim()}>{ui("生成待授权凭据")}</button>
      </form>
      {issued && <div className="workspace-backup-result">
        <p>{ui("将凭据交给")} {issued.session.label}{ui("。审批前，它只能查询本会话和提交申请。凭据只显示一次。")}</p>
        <label>{ui("待授权凭据")}<input readOnly value={issued.token} onFocus={event => event.currentTarget.select()} /></label>
        <button type="button" onClick={() => void navigator.clipboard.writeText(issued.token)
          .then(() => setMessage('已复制凭据'), cause => setError(requestError(cause)))}>{ui("复制凭据")}</button>
      </div>}
    </section>
    <section aria-labelledby="external-access-sessions">
      <div className="external-access-section-title">
        <h3 id="external-access-sessions">{ui("本项目会话")}</h3>
        <button type="button" disabled={busy} onClick={() => void update(async () => {
          setSessions(await request<Session[]>());
          setReview(undefined);
        })}>{ui("刷新")}</button>
      </div>
      {!busy && !sessions.length && <p>{ui("本项目还没有外部会话。")}</p>}
      {sessions.map(session => <article key={session.id}>
        <h4>{session.label} <small>{ui(stateNames[session.state])}</small></h4>
        <p className="workspace-backup-version"><time dateTime={session.expiresAt}>
          {new Date(session.expiresAt).toLocaleString('zh-CN', { hour12: false })}
        </time> {ui("到期")}</p>
        {session.approved && <>
          <p>{session.approved.objects.kind === 'project' ? ui("整个项目") : session.approved.objects.cardIds.map(cardName).join('、')}</p>
          <ul aria-label={ui("已批准的操作")}>
            {session.approved.actions.map(action => {
              const permission = session.effective?.confirmation.find(value => value.action === action);
              return <li key={action}>{ui(actionNames[action])}{permission && <small>
                {permission.available ? ui("已开放") : permission.blockedReason ?? ui("执行入口尚未开放")}
                {' · '}{permission.requirement === 'per_operation' ? ui("每次需本人确认") : ui("无需逐次确认")}
              </small>}</li>;
            })}
          </ul>
          {session.approved.body && <ul aria-label={ui("已批准的正文区间")}>
            {session.approved.body.map((target, index) => <li key={index}>
              {cardName(target.cardId)} {ui("· 正文块")} {target.blockId} {ui("· 字符 [")}{target.range.start}, {target.range.end})
            </li>)}
          </ul>}
          {session.approved.pdf && <ul aria-label={ui("已批准的 PDF 页段")}>
            {session.approved.pdf.map((target, index) => <li key={index}>
              {session.pdfOriginals.find(pdf => pdf.assetId === target.assetId && pdf.version === target.version)?.name ?? target.assetId}
              {' · '}{target.range ? ui("第 {0} 页", target.firstPage) : ui("第 {0}–{1} 页", target.firstPage, target.lastPage)}
              {target.range && ` · UTF-16 [${target.range.start}, ${target.range.end})`}
              <small>{ui("版本")} {target.version}</small>
            </li>)}
          </ul>}
        </>}
        {session.state === 'pending' && <div className="workspace-backup-actions">
          <button type="button" disabled={busy} onClick={() => setReview(session.id)}>{ui("审阅授权")}</button>
          <button type="button" disabled={busy} onClick={() => void decide(session.id, { action: 'cancel' })}>{ui("取消申请")}</button>
        </div>}
        {session.state === 'active' &&
          <button type="button" disabled={busy} onClick={() => void decide(session.id, { action: 'revoke' })}>{ui("撤销授权")}</button>}
        {session.state === 'pending' && review === session.id &&
          <ReviewScope session={session} cards={cards} selectedCardIds={selectedCardIds} busy={busy}
            approve={scope => void decide(session.id, { action: 'approve', scope })} />}
      </article>)}
    </section>
    <WorkspaceExternalCandidates projectId={project.id} committed={committed}
      locate={async reference => {
        await locate(reference, () => dialog.current?.open === true);
        if (dialog.current?.open) requestClose();
      }} />
    <WorkspaceExternalLayout projectId={project.id} cards={cards} committed={committed}
      locate={async reference => {
        await locate(reference, () => dialog.current?.open === true);
        if (dialog.current?.open) requestClose();
      }} />
    <ExternalCardTitleOperations projectId={project.id} cards={cards} sessions={sessions} committed={committed}
      locate={async reference => {
        await locate(reference, () => dialog.current?.open === true);
        if (dialog.current?.open) requestClose();
      }} />
  </dialog>;
}

type RangeChoice = { included: boolean; from: number; to: number };
type PdfChoice = RangeChoice & { range?: PdfSegmentRange | undefined };
type PdfRow = { target: ExternalPdfTarget; choice: PdfChoice; picked?: PdfChip };

function validRange(choice: RangeChoice, min: number, max: number) {
  return Number.isSafeInteger(choice.from) && Number.isSafeInteger(choice.to) &&
    choice.from >= min && choice.to <= max && choice.from <= choice.to;
}

function ScopeRange({ kind, choice, min, max, change }: {
  kind: '正文' | 'PDF'; choice: RangeChoice; min: number; max: number;
  change: (choice: RangeChoice) => void;
}) {
  const ui = useChatText();
  return <div className="external-access-range">
    <label>{kind === '正文' ? ui("正文起点") : ui("PDF 起始页")}<input type="number" min={min} max={max} required
      value={Number.isNaN(choice.from) ? '' : choice.from}
      onChange={event => change({ ...choice, from: event.target.valueAsNumber })} /></label>
    <label>{kind === '正文' ? ui("正文终点（不含）") : ui("PDF 末页")}<input type="number" min={min} max={max} required
      value={Number.isNaN(choice.to) ? '' : choice.to}
      onChange={event => change({ ...choice, to: event.target.valueAsNumber })} /></label>
  </div>;
}

function ReviewScope({ session, cards, selectedCardIds, busy, approve }: {
  session: Session; cards: Card[]; selectedCardIds: string[]; busy: boolean; approve: (scope: ExternalScope) => void;
}) {
  const ui = useChatText();
  const [kind, setKind] = useState(session.requested?.objects.kind ?? 'cards');
  const [cardIds, setCardIds] = useState(session.requested?.objects.kind === 'cards'
    ? session.requested.objects.cardIds.filter(id => cards.some(card => card.id === id)) : selectedCardIds);
  const [actions, setActions] = useState<ExternalAction[]>(session.requested?.actions ?? ['card.read']);
  const [bodyChoices, setBodyChoices] = useState(() => (session.requested?.body ?? [])
    .map(target => ({ included: true, from: target.range.start, to: target.range.end })));
  const [pdfTargets, setPdfTargets] = useState<PdfRow[]>(() => (session.requested?.pdf ?? [])
    .map(target => ({ target, choice: { included: true, from: target.firstPage, to: target.lastPage, range: target.range } })));
  function choosePdf(index: number, choice: PdfChoice) {
    setPdfTargets(rows => rows.with(index, { ...rows[index]!, choice }));
  }
  const bodyRows = (session.requested?.body ?? []).flatMap((target, index) => {
    if (kind === 'cards' && !cardIds.includes(target.cardId)) return [];
    const card = cards.find(value => value.id === target.cardId);
    const text = card?.body.versionId === target.bodyVersionId
      ? card.body.blocks.find(block => block.id === target.blockId)?.text : undefined;
    const choice = bodyChoices[index]!;
    const range = { start: choice.from, end: choice.to };
    const valid = text !== undefined && validRange(choice, target.range.start, target.range.end) && validBodyPatchRange(text, range);
    return [{ target: { ...target, range }, requested: target.range, card, text, choice, valid, index }];
  });
  const pdfRows = pdfTargets.map(({ target, choice, picked }, index) => {
    const original = picked ?? session.pdfOriginals.find(pdf => pdf.assetId === target.assetId && pdf.version === target.version);
    const range = choice.range;
    const lastPage = picked ? Number.MAX_SAFE_INTEGER : target.lastPage;
    const validSegment = range ? choice.from === choice.to && Number.isSafeInteger(range.start) && Number.isSafeInteger(range.end) &&
      range.start >= (target.range?.start ?? 0) && range.end <= (target.range?.end ?? Number.MAX_SAFE_INTEGER) && range.start < range.end
      : !target.range;
    return { target: { ...target, firstPage: choice.from, lastPage: choice.to, range }, requested: target,
      choice, original, lastPage, valid: !!original && validSegment && validRange(choice, target.firstPage, lastPage), index };
  });
  const body = bodyRows.filter(row => row.choice.included);
  const pdf = pdfRows.filter(row => row.choice.included);
  const effectiveActions = actions.filter(action => (action !== 'body.patch' || bodyRows.length) &&
    (action !== 'pdf.segment' || pdfRows.length));
  const missingExportRead = exportReadMissing(effectiveActions);
  const valid = effectiveActions.length > 0 && !missingExportRead && (kind === 'project' || cardIds.length > 0 && cardIds.length <= 200) &&
    (!effectiveActions.includes('body.patch') || body.length > 0 && body.every(row => row.valid)) &&
    (!effectiveActions.includes('pdf.segment') || pdf.length > 0 && pdf.every(row => row.valid));
  return <form className="external-access-review" onSubmit={event => {
    event.preventDefault();
    if (valid) approve({
      objects: kind === 'project' ? { kind } : { kind, cardIds },
      actions: effectiveActions,
      ...(effectiveActions.includes('body.patch') ? { body: body.map(row => row.target) } : {}),
      ...(effectiveActions.includes('pdf.segment') ? { pdf: pdf.map(row => row.target) } : {}),
    });
  }}>
    <h4>{ui("授予")} {session.label} {ui("的范围")}</h4>
    <p>{session.requested ? ui("以下已填入 Agent 申请的范围，可按任务收窄。") : ui("Agent 尚未提交申请。你可以直接选择查阅和其他操作。")}</p>
    <fieldset disabled={busy}>
      <legend>{ui("对象范围")}</legend>
      <label><input type="radio" name="external-scope" checked={kind === 'cards'} onChange={() => setKind('cards')} />{ui("指定卡片")}</label>
      <label><input type="radio" name="external-scope" checked={kind === 'project'} onChange={() => setKind('project')} />{ui("整个项目")}</label>
      {kind === 'cards' && <div className="external-access-options">
        {!cards.length && <p>{ui("项目当前没有已保存的卡片。")}</p>}
        {cards.map(card => <label key={card.id}>
          <input type="checkbox" checked={cardIds.includes(card.id)} onChange={event => setCardIds(event.target.checked
            ? [...cardIds, card.id] : cardIds.filter(id => id !== card.id))} />
          <span>{card.title || ui("无标题卡片")} <small>{card.id}</small></span>
        </label>)}
      </div>}
    </fieldset>
    <fieldset disabled={busy}>
      <legend>{ui("允许的操作")}</legend>
      {(Object.keys(actionNames) as ExternalAction[]).map(action => {
        const disabled = action === 'body.patch' && !bodyRows.length || action === 'pdf.segment' && !pdfRows.length;
        return <label key={action}>
          <input type="checkbox" checked={!disabled && actions.includes(action)} disabled={disabled}
            onChange={event => setActions(event.target.checked ? [...actions, action] : actions.filter(value => value !== action))} />
          <span>{ui(actionNames[action])}{confirmedActions.has(action) && <small>{ui("执行时需本人确认")}</small>}
            {disabled && <small>{ui("需 Agent 提供具体范围")}</small>}</span>
        </label>;
      })}
      {effectiveActions.includes('body.patch') && <ul className="external-access-targets" aria-label={ui("正文授权对象")}>
        {bodyRows.map(({ target, requested, text, card, choice, valid, index }) => <li key={index}>
          <label>
            <input type="checkbox" checked={choice.included} onChange={event =>
              setBodyChoices(bodyChoices.with(index, { ...choice, included: event.target.checked }))} />
            <span>{card?.title || target.cardId} <small>{ui("正文块")} {target.blockId}</small></span>
          </label>
          {choice.included && <>
            <ScopeRange kind="正文" choice={choice} min={requested.start} max={requested.end}
              change={next => setBodyChoices(bodyChoices.with(index, next))} />
            {valid ? <blockquote>{text!.slice(choice.from, choice.to) || ui("插入点")}</blockquote>
              : <p>{text === undefined ? ui("请让 Agent 以当前正文版本重新申请。") : ui("请在申请范围内选择完整字符。")}</p>}
          </>}
        </li>)}
      </ul>}
      {effectiveActions.includes('pdf.segment') && <ul className="external-access-targets" aria-label={ui("PDF 授权对象")}>
        {pdfRows.map(({ target, requested, choice, original, lastPage, valid, index }) => <li key={index}>
          <label>
            <input type="checkbox" checked={choice.included} onChange={event =>
              choosePdf(index, { ...choice, included: event.target.checked })} />
            <span>{original?.name ?? target.assetId} <small>{ui("版本")} {target.version}</small></span>
          </label>
          {choice.included && <>
            <ScopeRange kind="PDF" choice={choice} min={requested.firstPage} max={lastPage}
              change={next => choosePdf(index, { ...choice, ...next })} />
            {choice.from === choice.to && <>
              <label><input type="checkbox" checked={!!choice.range} disabled={!!requested.range} onChange={event =>
                choosePdf(index, { ...choice, range: event.target.checked ? { start: 0, end: NaN } : undefined })} />{ui("仅分享页内指定区间")}</label>
              {choice.range && <div className="external-access-range">
                <label>{ui("PDF 页内起点（UTF-16）")}<input type="number" required min={requested.range?.start ?? 0} max={requested.range?.end}
                  value={Number.isNaN(choice.range.start) ? '' : choice.range.start} onChange={event =>
                    choosePdf(index, { ...choice, range: { ...choice.range!, start: event.target.valueAsNumber } })} /></label>
                <label>{ui("PDF 页内终点（不含）")}<input type="number" required min={1} max={requested.range?.end}
                  value={Number.isNaN(choice.range.end) ? '' : choice.range.end} onChange={event =>
                    choosePdf(index, { ...choice, range: { ...choice.range!, end: event.target.valueAsNumber } })} /></label>
              </div>}
              {valid && <PdfScopePreview key={JSON.stringify(target)} projectId={session.projectId} target={target} />}
            </>}
            {!valid && <p>{original ? ui("请在申请范围内选择页码和有效的单页区间。") : ui("当前项目找不到此版本的 PDF 原件。")}</p>}
          </>}
        </li>)}
      </ul>}
      {!session.requested?.pdf?.length && pdfTargets.length < 200 && <PdfOriginalPicker projectId={session.projectId} cards={cards} add={picked => {
        setPdfTargets(rows => [...rows, { picked, target: { assetId: picked.assetId, version: picked.version, firstPage: 1, lastPage: 1 },
          choice: { included: true, from: 1, to: 1 } }]);
        if (!actions.includes('pdf.segment')) setActions([...actions, 'pdf.segment']);
      }} />}
    </fieldset>
    {missingExportRead && <p role="status">{EXPORT_READ_REQUIRED}</p>}
    <button type="submit" disabled={busy || !valid}>{ui("批准授权")}</button>
  </form>;
}

function PdfOriginalPicker({ projectId, cards, add }: { projectId: string; cards: Card[]; add: (pdf: PdfChip) => void }) {
  const ui = useChatText();
  const [pdfs, setPdfs] = useState<PdfChip[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const withAttachments = cards.filter(card => card.attachments?.items.length);
  if (!withAttachments.length) return null;
  async function selectCard(cardId: string) {
    setPdfs([]);
    setStatus('');
    if (!cardId) return;
    setBusy(true);
    try {
      const originals = await api.cardPdfs(projectId, cardId);
      setPdfs(originals);
      if (!originals.length) setStatus('这张卡片没有 PDF 附件。');
    } catch (cause) { setStatus(requestError(cause)); }
    finally { setBusy(false); }
  }
  return <div>
    <label>{ui("选择 PDF 所在卡片")} <select defaultValue="" disabled={busy} onChange={event => void selectCard(event.target.value)}>
      <option value="">{ui("请选择卡片")}</option>
      {withAttachments.map(card => <option key={card.id} value={card.id}>{card.title || card.id}</option>)}
    </select></label>
    {status && <p role="status">{status}</p>}
    {pdfs.map(pdf => <button type="button" key={pdf.assetId} onClick={() => add(pdf)}>{ui("授权")} {pdf.name}</button>)}
  </div>;
}

function PdfScopePreview({ projectId, target }: { projectId: string; target: NonNullable<ExternalScope['pdf']>[number] }) {
  const ui = useChatText();
  const [preview, setPreview] = useState<PdfSegmentResult>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function inspect() {
    setBusy(true);
    setError('');
    setPreview(undefined);
    try {
      setPreview(await api.readPdfSegment(projectId, {
        reference: formatPdfReference(projectId, target.assetId), version: target.version, page: target.firstPage, range: target.range,
      }));
    } catch (cause) { setError(requestError(cause)); }
    finally { setBusy(false); }
  }

  return <div>
    <button type="button" disabled={busy} onClick={() => void inspect()}>{busy ? ui("正在提取 PDF 文本…") : ui("核对 PDF 文本")}</button>
    {error && <p role="alert">{chatFeedback(error, ui)}</p>}
    {preview && <>
      <p>{ui("实际 UTF-16 [")}{preview.range.start}, {preview.range.end}){preview.coverage.complete ? '' : ui("· 本次展示部分内容")}</p>
      <blockquote className="card-reference-excerpt">{preview.text}</blockquote>
    </>}
  </div>;
}
