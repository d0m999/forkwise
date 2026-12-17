import { chatFeedback, useChatText } from './chat-language';
import { useEffect, useState } from 'react';
import type { Card } from '../../backend/src/mapping/contracts';
import { parseCanvasReference } from '../../backend/src/mapping/card-reference';
import type {
  ExternalLayoutDecision, ExternalLayoutIntent, LayoutEndpointView, LayoutLineView, LayoutObjectView,
} from '../../backend/src/mapping/external-layout-contracts';
import type { ExternalLayoutOperations } from '../../backend/src/mapping/external-layout-operations';
import { requestWorkspaceApproval } from './api';

type Operation = ReturnType<ExternalLayoutOperations['forProject']>[number];

const statusNames: Record<Operation['status'], string> = {
  pending: '待确认', approved: '已授权执行', cancelled: '已取消', expired: '已到期', committed: '已有回执',
};

const intentNames: Record<ExternalLayoutIntent['kind'], string> = {
  move: '移动', align: '对齐', distribute: '均匀分布', 'two-columns': '两列布局',
  'group-create': '创建组合', 'group-ungroup': '解组', 'group-add': '移入组合', 'group-remove': '移出组合',
  'frame-create': '创建分区', 'frame-membership': '调整分区归属',
  'connector-create': '创建普通连线', 'connector-label': '修改普通连线标签', 'connector-delete': '解除普通连线',
};
const objectNames = {
  card: '卡片', group: '组合', frame: '分区', connector: '普通连线', text: '独立文字',
  shape: '形状', image: '图片', stroke: '笔迹', video: '视频',
};

function position({ x, y }: { x: number; y: number }) { return `（${x}, ${y}）`; }
function errorText(cause: unknown) { return cause instanceof Error ? cause.message : '选区整理记录暂时无法读取。'; }

export function WorkspaceExternalLayout({ projectId, cards, locate, committed }: {
  projectId: string;
  cards: Card[];
  locate: (reference: string) => Promise<void>;
  committed: () => Promise<void>;
}) {
  const ui = useChatText();
  const endpoint = `/api/mapping/projects/${encodeURIComponent(projectId)}/external-layout`;
  const [operations, setOperations] = useState<Operation[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const load = (signal?: AbortSignal) => requestWorkspaceApproval<Operation[]>(endpoint, 'GET', undefined, signal);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).then(setOperations, cause => {
      if (!controller.signal.aborted) setError(errorText(cause));
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [endpoint]);

  async function update(run: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await run(); }
    catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }

  async function decide(decision: ExternalLayoutDecision) {
    const next = await requestWorkspaceApproval<Operation>(endpoint, 'POST', decision);
    setOperations(current => current.map(operation => operation.commandId === next.commandId ? next : operation));
    if (next.receipt && decision.action === 'execute') await committed();
  }

  function name(reference: string) {
    const { id, kind } = parseCanvasReference(reference);
    const card = kind === 'card' ? cards.find(card => card.id === id) : undefined;
    return card?.title || `${ui(objectNames[kind])} ${id}`;
  }

  function objectState(value: LayoutObjectView | null) {
    if (!value) return ui("无");
    return [
      value.rect && `${position(value.rect)} · ${value.rect.width} × ${value.rect.height}`,
      'parent' in value && ui("归属 {0}", value.parent ? name(value.parent) : ui("画布顶层")),
      value.members && ui("成员 {0}", value.members.length ? value.members.map(name).join('、') : ui("无")),
      value.affectedMembers && ui("影响成员 {0}", value.affectedMembers.length ? value.affectedMembers.map(name).join('、') : ui("无")),
      value.ancestors && ui("所在容器 {0}", value.ancestors.length ? value.ancestors.map(name).join('、') : ui("画布顶层")),
      value.attachedTo && ui("附着于 {0}", name(value.attachedTo)),
    ].filter(Boolean).join(' · ');
  }

  function lineState(value: LayoutLineView | null) {
    if (!value) return ui("无");
    const ends = (endpoint: LayoutEndpointView) => endpoint.reference
      ? `${name(endpoint.reference)}（${({ top: ui("上"), right: ui("右"), bottom: ui("下"), left: ui("左") })[endpoint.side!]}` + `） ${position(endpoint.point)}`
      : ui("自由端 {0}", position(endpoint.point));
    return [
      value.start && ui("起点 {0}", ends(value.start)),
      value.end && ui("终点 {0}", ends(value.end)),
      'label' in value && ui("标签 {0}", value.label || ui("（空）")),
    ].filter(Boolean).join(' · ');
  }

  return <section aria-labelledby="external-layout-operations">
    <div className="external-access-section-title">
      <h3 id="external-layout-operations">{ui("选区整理记录")}</h3>
      <button type="button" disabled={busy} onClick={() => void update(async () => setOperations(await load()))}>{ui("刷新选区整理记录")}</button>
    </div>
    {error && <p role="alert">{chatFeedback(error, ui)}</p>}
    {operations.map(operation => {
      const { basis, objects, connectors } = operation.diff;
      const { previewId } = operation;
      const actionable = previewId && (operation.status === 'pending' || operation.status === 'approved');
      return <article key={previewId ?? operation.commandId} className="external-title-operation" aria-label={ui("选区整理 {0}", operation.commandId)}>
        <h4>{ui(intentNames[operation.kind])} <small>{ui(statusNames[operation.status])}</small></h4>
        <p>{ui("执行 Agent")} {operation.actor.label} · {operation.actor.id}</p>
        <p>{ui("固定选区")} {operation.shareId} {ui("· 命令")} {operation.commandId}</p>
        {basis && <div>
          <h5>{ui("布局基准")}</h5>
          <p>{[basis.axis && (basis.axis === 'horizontal' ? ui("水平") : ui("垂直")),
            basis.edge && ({ start: ui("起始边"), end: ui("结束边"), center: ui("中心") })[basis.edge],
            basis.anchor !== undefined && ui("基准 {0}", basis.anchor),
            basis.span && ui("区间 {0} 到 {1}", basis.span[0], basis.span[1]),
            basis.origin && ui("起点 {0}", position(basis.origin)),
            basis.gap !== undefined && ui("间距 {0}", basis.gap)].filter(Boolean).join(' · ')}</p>
          <ul>{basis.targets.map(target => <li key={target.reference}>
            {name(target.reference)} · {position(target.rect)} · {target.rect.width} × {target.rect.height}
          </li>)}</ul>
        </div>}
        {!objects.length && !connectors.length && <p>{ui("没有实际改动。")}</p>}
        {!!(objects.length || connectors.length) && <ul>
          {objects.map(change => <li key={change.reference}>
            <strong>{change.after?.name ?? change.before?.name ?? name(change.reference)}</strong>
            {change.after && (change.before || operation.receipt) &&
              <button type="button" disabled={busy} onClick={() => void update(() => locate(change.reference))}>{ui("定位")}</button>}
            <p>{ui("之前")} {objectState(change.before)}</p>
            <p>{ui("之后")} {objectState(change.after)}</p>
          </li>)}
          {connectors.map(change => <li key={change.reference}>
            <strong>{name(change.reference)}</strong>
            {change.after && (change.before || operation.receipt) &&
              <button type="button" disabled={busy} onClick={() => void update(() => locate(change.reference))}>{ui("定位")}</button>}
            <p>{ui("之前")} {lineState(change.before)}</p>
            <p>{ui("之后")} {lineState(change.after)}</p>
          </li>)}
        </ul>}
        {operation.approval && <p>{ui("批准人")} {operation.approval}</p>}
        {operation.receipt && <p>{ui("项目修订")} {operation.receipt.revision} · {operation.receipt.changedIds.length ? ui("已提交") : ui("无改动")}</p>}
        {actionable && <div className="workspace-backup-actions">
          <button type="button" disabled={busy} onClick={() => void update(() => decide({ action: 'cancel', previewId }))}>{ui("取消整理")}</button>
          <button type="button" disabled={busy} onClick={() => void update(() => decide({ action: 'execute', previewId }))}>{ui("批准并执行整理")}</button>
          {operation.status === 'pending' && <button type="button" disabled={busy}
            onClick={() => void update(() => decide({ action: 'approve', previewId }))}>{ui("仅授权 Agent 执行整理")}</button>}
        </div>}
      </article>;
    })}
  </section>;
}
