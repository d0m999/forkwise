import { chatFeedback, useChatText } from './chat-language';
import { useLayoutEffect, useRef, useState } from 'react';
import { blockPlainText } from '../../backend/src/mapping/body-text';
import { parseCardReference } from '../../backend/src/mapping/card-reference';
import type { Card } from '../../backend/src/mapping/contracts';
import type { ExternalCandidateDecision, ExternalCandidateDisplaySource, ExternalCandidateOrigin } from '../../backend/src/mapping/external-candidate-contracts';
import type { ExternalCandidateOperations } from '../../backend/src/mapping/external-candidate-operations';
import { api, requestWorkspaceApproval } from './api';

type Operation = ReturnType<ExternalCandidateOperations['forProject']>[number];
const statusNames = { pending: '待批准', approved: '已批准', cancelled: '已取消', expired: '已到期', committed: '已添加' };
const gapText = {
  unverified: '无法核验所提来源。',
  'pdf-unverified': '未能核验指定 PDF 原件和页段。',
  unprovided: 'Agent 未提供来源引用。',
};

function errorText(cause: unknown) {
  return cause instanceof Error ? cause.message : '暂时无法读取候选记录。';
}

function CandidateSources({ projectId, sources, gaps, readBody, locate, availableCardIds }: Pick<ExternalCandidateOrigin, 'gaps'> & {
  projectId: string; sources: ExternalCandidateDisplaySource[]; locate?: (reference: string) => Promise<void>; availableCardIds?: Set<string>;
  readBody: (sourceIndex: number) => Promise<Card['body']>;
}) {
  const ui = useChatText();
  const [read, setRead] = useState<{ index: number; text?: string; error?: string }>();
  const readRequest = useRef(0);

  async function openVersion(index: number, load: () => Promise<string>) {
    const request = ++readRequest.current;
    setRead({ index });
    try {
      const text = await load();
      if (readRequest.current === request) setRead({ index, text });
    } catch (cause) {
      if (readRequest.current === request) setRead({ index, error: errorText(cause) });
    }
  }

  return <>
    {!!sources.length && <><h5>{ui("已核验的来源版本")}</h5>
      <ul>{sources.map((source, index) => {
        const reference = parseCardReference(source.reference);
        const viewed = read?.index === index ? read : undefined;
        return <li key={`${source.reference}/${source.part}/${index}`}>
          <p>{source.part === 'title' ? ui("卡片标题") : ui("卡片正文")} <code>{source.reference}</code></p>
          <p>{ui("保存版本")} <code>{source.version}</code></p>
          {source.part === 'title' && source.title !== undefined &&
            <blockquote aria-label={ui("保存的标题版本")}>{source.title || ui("未命名卡片")}</blockquote>}
          {source.part === 'title' && source.title === undefined && <>
            <p>{ui("标题摘要")} {source.titlePreview || ui("未命名卡片")}</p>
            <button type="button" onClick={() => void openVersion(index, async () =>
              (await api.externalCandidateTitleVersion(projectId, reference.cardId, source.version)).title)}>{ui("查看保存的标题版本")}</button>
          </>}
          {source.part === 'body' && <button type="button" onClick={() => void openVersion(index, async () =>
            (await readBody(index)).blocks.map(blockPlainText).join('\n\n'))}>{ui("查看保存的正文版本")}</button>}
          {reference.projectId === projectId && availableCardIds?.has(reference.cardId) && locate && <button type="button" onClick={() => void locate(source.reference).catch(cause => {
            readRequest.current++;
            setRead({ index, error: errorText(cause) });
          })}>{ui("定位原卡当前位置")}</button>}
          {viewed?.error && <p role="alert">{chatFeedback(viewed.error, ui)}</p>}
          {viewed?.text !== undefined && <blockquote aria-label={source.part === 'title' ? ui("保存的标题版本") : ui("保存的正文版本")}>
            {viewed.text || (source.part === 'title' ? ui("未命名卡片") : ui("（空白正文）"))}</blockquote>}
        </li>;
      })}</ul></>}
    {!!gaps.length && <><h5>{ui("来源缺口")}</h5>
      <ul>{gaps.map(gap => <li key={gap.index ?? 'unprovided'}>{gap.index && ui("第 {0} 条来源", gap.index)}{ui(gapText[gap.reason])}</li>)}</ul></>}
  </>;
}

export function ExternalCandidateSourceDialog({ projectId, cardId, source, availableCardIds, locate, close }: {
  projectId: string; cardId: string; source: ExternalCandidateOrigin; availableCardIds: Set<string>;
  locate: (reference: string, valid: () => boolean) => Promise<void>; close: () => void;
}) {
  const ui = useChatText();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="workspace-backup workspace-external-access external-candidate-dialog" aria-label={ui("外部 AI 候选来源")}
    onCancel={event => { event.preventDefault(); close(); }}>
    <div className="external-access-section-title"><h3>{ui("外部 AI 候选来源")}</h3><button type="button" onClick={close}>{ui("关闭")}</button></div>
    <p>{ui("外部 Agent")} {source.agent.label} · {source.agent.id}</p>
    <p>{ui("批准人")} {source.approvedBy}</p>
    <p>{ui("展示版本")} <code>{source.displayVersion}</code></p>
    <CandidateSources projectId={projectId} sources={source.sources} gaps={source.gaps} availableCardIds={availableCardIds}
      readBody={sourceIndex => api.externalCandidateBodyVersion(projectId, { kind: 'card', cardId, displayVersion: source.displayVersion, sourceIndex })}
      locate={async reference => {
        await locate(reference, () => dialog.current?.open === true);
        if (dialog.current?.open) close();
      }} />
  </dialog>;
}

export function WorkspaceExternalCandidates({ projectId, locate, committed }: {
  projectId: string; locate: (reference: string) => Promise<void>; committed: () => Promise<void>;
}) {
  const ui = useChatText();
  const endpoint = `/api/mapping/projects/${encodeURIComponent(projectId)}/external-candidates`;
  const [operations, setOperations] = useState<Operation[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    const abort = new AbortController();
    void requestWorkspaceApproval<Operation[]>(endpoint, 'GET', undefined, abort.signal).then(setOperations, cause => {
      if (!abort.signal.aborted) setError(errorText(cause));
    }).finally(() => { if (!abort.signal.aborted) setBusy(false); });
    return () => abort.abort();
  }, [endpoint]);

  async function update(run: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await run(); }
    catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }

  async function decide(decision: ExternalCandidateDecision) {
    const operation = await requestWorkspaceApproval<Operation>(endpoint, 'POST', decision);
    setOperations(previous => previous.map(row => row.previewId === operation.previewId ? operation : row));
    if (operation.receipt) await committed();
  }

  return <section aria-labelledby="external-candidate-operations">
    <div className="external-access-section-title">
      <h3 id="external-candidate-operations">{ui("外部 AI 候选记录")}</h3>
      <button type="button" disabled={busy} onClick={() => void update(async () => {
        setOperations(await requestWorkspaceApproval<Operation[]>(endpoint));
      })}>{ui("刷新候选记录")}</button>
    </div>
    {error && <p role="alert">{chatFeedback(error, ui)}</p>}
    {operations.map(operation => {
      const { display, displayVersion, previewId, selectionId, receipt, proposedPoint, reviewError } = operation;
      const outcome = receipt?.externalCandidate;
      const actionable = operation.status === 'pending' || operation.status === 'approved';
      const selection = selectionId && display.target && { selectionId, displayVersion, previewId };
      return <article key={previewId} className="external-candidate-record" aria-label={ui("AI 候选 {0}", operation.commandId)}>
        <h4>{display.title} <small>{ui(statusNames[operation.status])}</small></h4>
        <p>{ui("提议 Agent")} {operation.actor.label} · {operation.actor.id}</p>
        <p>{ui("展示版本")} <code>{displayVersion}</code></p>
        <blockquote aria-label={ui("待添加段落")}>{display.text}</blockquote>
        {display.target ? <p>{ui("目标位置（")}{display.target.x}, {display.target.y}） · {display.target.frame ? ui("分区 {0}", display.target.frame.name) : ui("画布顶层")}</p>
          : <p>{ui("提议坐标（")}{proposedPoint.x}, {proposedPoint.y}）</p>}
        {display.target?.frame && <p><code>{display.target.frame.reference}</code> {ui("· 版本")} <code>{display.target.frame.version}</code></p>}
        {display.target?.frame?.ancestors && <><h5>{ui("外层分区")}</h5>
          <ul>{display.target.frame.ancestors.map(frame => <li key={frame.reference}>{frame.name} <code>{frame.reference}</code> {ui("· 版本")} <code>{frame.version}</code></li>)}</ul></>}
        {reviewError && <p role="status">{chatFeedback(reviewError, ui)}</p>}
        <CandidateSources projectId={projectId} sources={display.sources} gaps={display.gaps}
          readBody={sourceIndex => api.externalCandidateBodyVersion(projectId, { kind: 'preview', previewId, displayVersion, sourceIndex })} />
        {operation.approval && <p>{ui("批准人")} {operation.approval}</p>}
        {outcome && <p>{ui("已添加于项目修订")} {receipt.revision} <button type="button" disabled={busy}
          onClick={() => void update(() => locate(outcome.reference))}>{ui("定位候选卡")}</button></p>}
        {actionable && <div className="workspace-backup-actions">
          <button type="button" disabled={busy} onClick={() => void update(() => decide({ action: 'cancel', previewId }))}>{ui("取消候选")}</button>
          {operation.status === 'pending' && display.target && !selection && <button type="button" disabled={busy} onClick={() => void update(() =>
            decide({ action: 'select', displayVersion, previewId }))}>{ui("选中这段内容")}</button>}
          {selection && <>
            <button type="button" disabled={busy} onClick={() => void update(() =>
              decide({ action: 'execute', ...selection }))}>{operation.status === 'approved' ? ui("添加到画布") : ui("批准并添加到画布")}</button>
            {operation.status === 'pending' && <button type="button" disabled={busy} onClick={() => void update(() =>
              decide({ action: 'approve', ...selection }))}>{ui("仅批准 Agent 添加")}</button>}
          </>}
        </div>}
        {selection && operation.status === 'pending' && <p role="status">{ui("已选中这段内容，待本人批准。")}</p>}
      </article>;
    })}
  </section>;
}
