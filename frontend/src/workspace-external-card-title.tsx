import { chatFeedback, useChatText } from './chat-language';
import { useEffect, useState } from 'react';
import type { ExternalOperations } from '../../backend/src/mapping/external-operations';
import type { ExternalOwnerDecision } from '../../backend/src/mapping/external-operation-contracts';
import type { AccessService } from '../../backend/src/services/access';
import type { Card } from '../../backend/src/mapping/contracts';
import { formatCardReference } from '../../backend/src/mapping/card-reference';
import { measureCardTitleChange } from './card-presentation';
import { requestWorkspaceApproval } from './api';

type Session = ReturnType<AccessService['externalForProject']>[number];
type TitleOperation = ReturnType<ExternalOperations['forProject']>[number];
const statuses: Record<TitleOperation['status'], string> = {
  pending: '待确认', approved: '已授权执行', cancelled: '已取消', expired: '已到期', committed: '已有回执',
};

export function ExternalCardTitleOperations({ projectId, sessions, cards, locate, committed }: {
  projectId: string;
  sessions: Session[];
  cards: Card[];
  locate: (reference: string) => Promise<void>;
  committed: () => Promise<void>;
}) {
  const ui = useChatText();
  const endpoint = `/api/mapping/projects/${encodeURIComponent(projectId)}/external-operations`;
  const [operations, setOperations] = useState<TitleOperation[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [agentId, setAgentId] = useState('');
  const [cardId, setCardId] = useState('');
  const [title, setTitle] = useState('');
  const eligible = sessions.filter(session => session.state === 'active' && session.effective?.actions.includes('card.title'));
  const scope = eligible.find(session => session.id === agentId)?.effective?.objects;
  const targets = scope ? cards.filter(card => scope.kind === 'project' || scope.cardIds.includes(card.id)) : [];
  const target = targets.find(card => card.id === cardId);
  const load = (signal?: AbortSignal) => requestWorkspaceApproval<TitleOperation[]>(endpoint, 'GET', undefined, signal);
  const errorText = (cause: unknown) => cause instanceof Error ? cause.message : ui("改标题记录暂时无法读取。");

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).then(setOperations, cause => {
      if (!controller.signal.aborted) setError(errorText(cause));
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [endpoint]);

  async function update(run: () => Promise<void>) {
    if (busy) return;
    setError('');
    setNotice('');
    setBusy(true);
    try { await run(); }
    catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }

  async function decide(decision: ExternalOwnerDecision) {
    const next = await requestWorkspaceApproval<TitleOperation>(endpoint, 'POST', decision);
    setOperations(current => current.some(operation => operation.commandId === next.commandId)
      ? current.map(operation => operation.commandId === next.commandId ? next : operation) : [next, ...current]);
    if (next.receipt && decision.action === 'execute') await committed();
  }

  return <section aria-labelledby="external-card-title-operations">
    <div className="external-access-section-title">
      <h3 id="external-card-title-operations">{ui("改标题记录")}</h3>
      <button type="button" disabled={busy} onClick={() => void update(async () => setOperations(await load()))}>{ui("刷新改标题记录")}</button>
    </div>
    {error && <p role="alert">{chatFeedback(error, ui)}</p>}
    {notice && <p aria-live="polite">{ui(notice)}</p>}
    {eligible.length > 0 && <details>
      <summary>{ui("预先授权一次改标题")}</summary>
      <form onSubmit={event => {
        event.preventDefault();
        if (target) void update(() => decide({ action: 'prepare', sessionId: agentId,
          request: { commandId: crypto.randomUUID(), reference: formatCardReference(projectId, target.id),
            expectedTitleVersion: target.versionId, title } }));
      }}>
        <label>{ui("执行 Agent")}<select required value={agentId} onChange={event => { setAgentId(event.target.value); setCardId(''); }}>
          <option value="">{ui("请选择")}</option>
          {eligible.map(session => <option key={session.id} value={session.id}>{session.label} · {session.id}</option>)}
        </select></label>
        <label>{ui("目标卡片")}<select required value={cardId} onChange={event => setCardId(event.target.value)}>
          <option value="">{ui("请选择")}</option>
          {targets.map(card => <option key={card.id} value={card.id}>{card.title || ui("未命名卡片")} · {card.id}</option>)}
        </select></label>
        <label>{ui("新标题")}<textarea value={title} onChange={event => setTitle(event.target.value)} maxLength={10_000} /></label>
        <button type="submit" disabled={busy || !target}>{ui("准备精确授权")}</button>
      </form>
    </details>}
    {operations.map(operation => {
      const card = cards.find(value => value.id === operation.cardId && value.versionId === operation.expectedTitleVersion);
      const previewId = operation.previewId;
      const actionable = previewId !== null && (operation.status === 'pending' || operation.status === 'approved');
      const confirmationId = operation.review?.id;
      const outcome = operation.receipt?.externalTitle;
      const layout = operation.review?.layout ?? outcome?.layout;
      return <article key={previewId ?? operation.commandId} className="external-title-operation" aria-label={ui("改标题 {0}", operation.commandId)}>
        <h4>{operation.actor.label} <small>{ui(statuses[operation.status])}</small></h4>
        <p>{ui("执行 Agent")} {operation.actor.id}</p>
        <dl>
          <dt>{ui("原标题")}</dt><dd>{operation.title.before || ui("（空标题）")}</dd>
          <dt>{ui("新标题")}</dt><dd>{operation.title.after || ui("（空标题）")}</dd>
          <dt>{ui("卡片引用")}</dt><dd>{operation.reference}</dd>
          <dt>{ui("命令编号")}</dt><dd>{operation.commandId}</dd>
          <dt>{ui("期望标题版本")}</dt><dd>{operation.expectedTitleVersion}</dd>
        </dl>
        {(operation.review || outcome) && (layout
          ? <p>{ui("卡面高度")} {layout.beforeHeight} → {layout.afterHeight}{ui("，内容所需高度")} {layout.beforeNecessaryHeight ?? ui("未记录")} → {layout.afterNecessaryHeight}</p>
          : <p>{ui("卡面高度和布局不变")}</p>)}
        {layout?.groups?.map(({ id, reference, before, after }) => <p key={id}>
          <button type="button" disabled={busy} onClick={() => void update(() => locate(reference))}>{ui("定位组合")} {id}</button>
          {' '}{ui("轮廓（")}{before.x}, {before.y}）{before.width} × {before.height} → （{after.x}, {after.y}）{after.width} × {after.height}
        </p>)}
        {layout?.connectors?.map(({ id, reference, end, before, after }) => <p key={`${id}:${end}`}>
          <button type="button" disabled={busy} onClick={() => void update(() => locate(reference))}>{ui("定位连线")} {id}</button>
          {' '}{end === 'start' ? ui("起点") : ui("终点")}（{before.x}, {before.y}）→（{after.x}, {after.y}）
        </p>)}
        {actionable && operation.expiresAt && <p>{ui("有效至")} <time dateTime={operation.expiresAt}>{new Date(operation.expiresAt).toLocaleString('zh-CN', { hour12: false })}</time></p>}
        {operation.status === 'pending' && !card && <p>{ui("当前卡片或标题版本已变化。请重新准备改标题。")}</p>}
        <div className="workspace-backup-actions">
          <button type="button" disabled={busy} onClick={() => void update(() => locate(operation.reference))}>{ui("定位卡片")}</button>
          {operation.status === 'pending' && previewId && card && <button type="button" disabled={busy} onClick={() => void update(async () => {
            const measurement = await measureCardTitleChange(card, operation.title.after);
            await decide({ action: 'measure', previewId, measurement });
          })}>{operation.review ? ui("重新核对卡面影响") : ui("核对卡面影响")}</button>}
          {actionable && <button type="button" disabled={busy} onClick={() => void update(() =>
            decide({ action: 'cancel', previewId }))}>{ui("取消改标题")}</button>}
          {actionable && confirmationId && card && <>
            <button type="button" disabled={busy} onClick={() => void update(() =>
              decide({ action: 'execute', previewId, confirmationId }))}>{ui("批准并执行")}</button>
            {operation.status === 'pending' && <button type="button" disabled={busy} onClick={() => void update(() =>
              decide({ action: 'approve', previewId, confirmationId }))}>{ui("仅授权 Agent 执行")}</button>}
          </>}
          {operation.status === 'approved' && <button type="button" disabled={busy} onClick={() => void update(async () => {
            await navigator.clipboard.writeText(JSON.stringify({ projectId, commandId: operation.commandId,
              ...(!operation.preauthorized ? { previewId: operation.previewId } : {}), reference: operation.reference,
              expectedTitleVersion: operation.expectedTitleVersion, title: operation.title.after }));
            setNotice('已复制此次改标题的 MCP 参数');
          })}>{ui("复制已授权的 MCP 参数")}</button>}
        </div>
        {operation.approval && <p>{ui("批准人")} {operation.approval}</p>}
        {outcome && <div aria-label={ui("改标题回执")}>
          <p>{outcome.status === 'applied' ? ui("已改标题") : ui("标题相同，无改动")} {ui("· 项目修订")} {operation.receipt!.revision}</p>
          <p>{ui("实际标题版本")} {outcome.title.afterVersion}</p>
          {outcome.layout && <p>{ui("实际卡面版本")} {outcome.layout.afterVersion}</p>}
        </div>}
      </article>;
    })}
  </section>;
}
