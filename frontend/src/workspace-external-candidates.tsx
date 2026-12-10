import { useLayoutEffect, useRef, useState } from 'react';
import { blockPlainText } from '../../backend/src/mapping/body-text';
import { parseCardReference } from '../../backend/src/mapping/card-reference';
import type { Card } from '../../backend/src/mapping/contracts';
import type { ExternalCandidateDecision, ExternalCandidateOrigin } from '../../backend/src/mapping/external-candidate-contracts';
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

function CandidateSources({ projectId, sources, gaps, locate }: Pick<ExternalCandidateOrigin, 'sources' | 'gaps'> & {
  projectId: string; locate?: (reference: string) => Promise<void>;
}) {
  const [read, setRead] = useState<{ index: number; body?: Card['body']; error?: string }>();
  const readRequest = useRef(0);

  async function openBody(index: number, bodyId: string, version: string) {
    const request = ++readRequest.current;
    setRead({ index });
    try {
      const body = await api.bodyVersion(projectId, bodyId, version);
      if (readRequest.current === request) setRead({ index, body });
    } catch (cause) {
      if (readRequest.current === request) setRead({ index, error: errorText(cause) });
    }
  }

  return <>
    {!!sources.length && <><h5>已核验的来源版本</h5>
      <ul>{sources.map((source, index) => {
        const inProject = parseCardReference(source.reference).projectId === projectId;
        const viewed = read?.index === index ? read : undefined;
        return <li key={`${source.reference}/${source.part}/${index}`}>
          <p>{source.part === 'title' ? '卡片标题' : '卡片正文'} <code>{source.reference}</code></p>
          <p>保存版本 <code>{source.version}</code></p>
          {source.part === 'title' && <blockquote>{source.titlePreview || '未命名卡片'}</blockquote>}
          {source.part === 'body' && inProject && <button type="button" onClick={() => void openBody(index, source.bodyId, source.version)}>
            查看保存的正文版本</button>}
          {inProject && locate && <button type="button" onClick={() => void locate(source.reference).catch(cause => {
            readRequest.current++;
            setRead({ index, error: errorText(cause) });
          })}>定位原卡当前位置</button>}
          {viewed?.error && <p role="alert">{viewed.error}</p>}
          {viewed?.body && <blockquote aria-label="保存的正文版本">{viewed.body.blocks.map(blockPlainText).join('\n\n')}</blockquote>}
        </li>;
      })}</ul></>}
    {!!gaps.length && <><h5>来源缺口</h5>
      <ul>{gaps.map(gap => <li key={gap.index ?? 'unprovided'}>{gap.index && `第 ${gap.index} 条来源 `}{gapText[gap.reason]}</li>)}</ul></>}
  </>;
}

export function ExternalCandidateSourceDialog({ projectId, source, locate, close }: {
  projectId: string; source: ExternalCandidateOrigin; locate: (reference: string, valid: () => boolean) => Promise<void>; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="workspace-backup workspace-external-access external-candidate-dialog" aria-label="外部 AI 候选来源"
    onCancel={event => { event.preventDefault(); close(); }}>
    <div className="external-access-section-title"><h3>外部 AI 候选来源</h3><button type="button" onClick={close}>关闭</button></div>
    <p>外部 Agent {source.agent.label} · {source.agent.id}</p>
    <p>批准人 {source.approvedBy}</p>
    <p>展示版本 <code>{source.displayVersion}</code></p>
    <CandidateSources projectId={projectId} sources={source.sources} gaps={source.gaps} locate={async reference => {
      await locate(reference, () => dialog.current?.open === true);
      if (dialog.current?.open) close();
    }} />
  </dialog>;
}

export function WorkspaceExternalCandidates({ projectId, locate, committed }: {
  projectId: string; locate: (reference: string) => Promise<void>; committed: () => Promise<void>;
}) {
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
      <h3 id="external-candidate-operations">外部 AI 候选记录</h3>
      <button type="button" disabled={busy} onClick={() => void update(async () => {
        setOperations(await requestWorkspaceApproval<Operation[]>(endpoint));
      })}>刷新候选记录</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {operations.map(operation => {
      const { display, displayVersion, previewId, selectionId, receipt } = operation;
      const outcome = receipt?.externalCandidate;
      const actionable = operation.status === 'pending' || operation.status === 'approved';
      const selection = selectionId && { selectionId, displayVersion, previewId };
      return <article key={previewId} className="external-candidate-record" aria-label={`AI 候选 ${operation.commandId}`}>
        <h4>{display.title} <small>{statusNames[operation.status]}</small></h4>
        <p>提议 Agent {operation.actor.label} · {operation.actor.id}</p>
        <p>展示版本 <code>{displayVersion}</code></p>
        <blockquote aria-label="待添加段落">{display.text}</blockquote>
        <p>目标位置（{display.target.x}, {display.target.y}） · {display.target.frame ? `分区 ${display.target.frame.name}` : '画布顶层'}</p>
        {display.target.frame && <p><code>{display.target.frame.reference}</code> · 版本 <code>{display.target.frame.version}</code></p>}
        <CandidateSources projectId={projectId} sources={display.sources} gaps={display.gaps} />
        {operation.approval && <p>批准人 {operation.approval}</p>}
        {outcome && <p>已添加于项目修订 {receipt.revision} <button type="button" disabled={busy}
          onClick={() => void update(() => locate(outcome.reference))}>定位候选卡</button></p>}
        {actionable && <div className="workspace-backup-actions">
          <button type="button" disabled={busy} onClick={() => void update(() => decide({ action: 'cancel', previewId }))}>取消候选</button>
          {operation.status === 'pending' && !selection && <button type="button" disabled={busy} onClick={() => void update(() =>
            decide({ action: 'select', displayVersion, previewId }))}>选中这段内容</button>}
          {selection && <>
            <button type="button" disabled={busy} onClick={() => void update(() =>
              decide({ action: 'execute', ...selection }))}>{operation.status === 'approved' ? '添加到画布' : '批准并添加到画布'}</button>
            {operation.status === 'pending' && <button type="button" disabled={busy} onClick={() => void update(() =>
              decide({ action: 'approve', ...selection }))}>仅批准 Agent 添加</button>}
          </>}
        </div>}
        {selection && operation.status === 'pending' && <p role="status">已选中这段内容，待本人批准。</p>}
      </article>;
    })}
  </section>;
}
