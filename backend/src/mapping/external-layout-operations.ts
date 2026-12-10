import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { canonical } from '../domain/canonical.js';
import { requireThat } from '../domain/errors.js';
import type { AccessService, Principal } from '../services/access.js';
import type { ProjectState, Receipt } from './contracts.js';
import type { ExternalScope } from './external-access-contracts.js';
import type { ExternalLayoutDecision, ExternalLayoutDiff, ExternalLayoutRequest } from './external-layout-contracts.js';
import { layoutInputs, planExternalLayout, type LayoutPlan } from './external-layout-plan.js';
import { objectKey } from './external-share-projection.js';
import type { ExternalShares } from './external-shares.js';

type Stored = {
  kind: 'layout';
  label: string;
  state: 'pending' | 'approved' | 'cancelled';
  expiresAt: string;
  approvedBy?: string;
  created: { id: string; groupItemId: string };
  fingerprint: string;
  required: LayoutPlan['required'];
  diff: ExternalLayoutDiff;
};
type Row = { project_id: string; preview_id: string; session_key: string; actor_id: string; request: string; value: string; receipt: string | null };

export type ApprovedExternalLayout = {
  approvedBy: string;
  request: ExternalLayoutRequest;
  plan: LayoutPlan;
};

const LIFETIME = 15 * 60_000;
const layoutRow = `SELECT o.project_id, o.preview_id, o.session_key, o.actor_id, o.request, o.value, r.receipt
  FROM workspace_external_operations o LEFT JOIN mapping_receipts r
    ON r.project_id=o.project_id AND r.command_id=o.command_id AND r.actor_id=o.actor_id
      AND json_extract(r.receipt, '$.externalLayout.action')='canvas.layout'
      AND json_extract(r.receipt, '$.externalLayout.shareId')=json_extract(o.request, '$.shareId')
  WHERE json_extract(o.value, '$.kind')='layout'`;
const createdScope = { 'group-create': '容器与成员', 'frame-create': '容器与成员', 'connector-create': '普通连线' } as const;
const scopeNames = { objects: '选定对象', containers: '容器与成员', attachments: '随动批注与附着目标', connectors: '普通连线与相关端点' };
const readRecord = (row: Row) => JSON.parse(row.value) as Stored;
const readRequest = (row: Row) => JSON.parse(row.request) as ExternalLayoutRequest;

export class ExternalLayoutOperations {
  constructor(private readonly db: Database.Database, private readonly access: AccessService, private readonly shares: ExternalShares,
    private readonly state: (projectId: string) => ProjectState,
    private readonly commit: (command: LayoutPlan['command'], actor: Principal, approval: ApprovedExternalLayout) => Receipt) {}

  preview(projectId: string, request: ExternalLayoutRequest, actor: Principal) {
    return this.db.transaction(() => {
      const session = this.agent(projectId, actor);
      const previous = this.operation(projectId, request.commandId);
      if (previous) {
        this.requireActor(previous, actor);
        requireThat(previous.request === canonical(request), 'IDEMPOTENCY_MISMATCH', '命令编号已用于不同请求', 409);
        const record = readRecord(previous);
        if (previous.receipt) return { receipt: this.readReceipt(previous, actor, session.approved, record) };
        this.requireAction(session.approved);
        if (record.state !== 'cancelled' && !this.expired(record)) {
          this.requireScope(projectId, request, actor, session.approved, record.required);
          return this.previewView(previous, record);
        }
      }
      this.requireAction(session.approved);
      const claimed = this.db.prepare('SELECT 1 FROM workspace_external_operations WHERE project_id=? AND command_id=?')
        .get(projectId, request.commandId);
      const committed = this.db.prepare('SELECT 1 FROM mapping_receipts WHERE project_id=? AND command_id=?')
        .get(projectId, request.commandId);
      requireThat(!committed && (!claimed || previous), 'IDEMPOTENCY_MISMATCH', '命令编号已用于不同请求', 409);
      this.requireScope(projectId, request, actor, session.approved);
      const created = previous ? readRecord(previous).created : { id: randomUUID(), groupItemId: randomUUID() };
      const plan = planExternalLayout(this.db, this.state(projectId), request, created);
      this.requireScope(projectId, request, actor, session.approved, plan.required);
      const record: Stored = { kind: 'layout', label: session.label, state: 'pending',
        created, expiresAt: new Date(this.access.clock() + LIFETIME).toISOString(),
        diff: plan.diff, required: plan.required, fingerprint: plan.fingerprint };
      const row: Row = { project_id: projectId, preview_id: randomUUID(), session_key: actor.tokenHash, actor_id: actor.actor.id,
        request: canonical(request), value: JSON.stringify(record), receipt: null };
      this.db.prepare(`INSERT INTO workspace_external_operations VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(project_id, command_id) DO UPDATE SET preview_id=excluded.preview_id, value=excluded.value`)
        .run(projectId, request.commandId, row.preview_id, row.session_key, row.actor_id, row.request, row.value);
      return this.previewView(row, record);
    }).immediate();
  }

  execute(projectId: string, input: ExternalLayoutRequest & { previewId: string }, actor: Principal) {
    const { previewId, ...request } = input;
    return this.db.transaction(() => {
      const session = this.agent(projectId, actor);
      const row = this.operation(projectId, request.commandId);
      this.requireActor(row, actor);
      const record = readRecord(row);
      requireThat(row.request === canonical(request), 'IDEMPOTENCY_MISMATCH', '命令编号已用于不同请求', 409);
      if (row.receipt) return this.readReceipt(row, actor, session.approved, record);
      this.requireAction(session.approved);
      requireThat(row.preview_id === previewId, 'PREVIEW_CHANGED', '请使用最新的选区整理预览编号', 409);
      this.requireLive(record);
      requireThat(record.state === 'approved' && record.approvedBy, 'APPROVAL_REQUIRED', '请在正式工作台核对并批准本次整理', 409);
      const plan = this.recheck(row, record, actor, session.approved);
      return this.commit(plan.command, actor, { approvedBy: record.approvedBy, request, plan });
    }).immediate();
  }

  receipt(projectId: string, commandId: string, actor: Principal) {
    return this.db.transaction(() => {
      const session = this.agent(projectId, actor);
      const row = this.operation(projectId, commandId);
      this.requireActor(row, actor);
      return this.readReceipt(row, actor, session.approved, readRecord(row));
    })();
  }

  forProject(projectId: string, owner: Principal) {
    this.requireOwner(projectId, owner);
    const current = (this.db.prepare(`${layoutRow} AND o.project_id=? ORDER BY o.rowid DESC`).all(projectId) as Row[])
      .map(row => this.ownerView(row, readRecord(row)));
    const historical = (this.db.prepare(`SELECT r.receipt FROM mapping_receipts r WHERE r.project_id=?
      AND json_extract(r.receipt, '$.externalLayout.action')='canvas.layout'
      AND NOT EXISTS (SELECT 1 FROM workspace_external_operations o WHERE o.project_id=r.project_id AND o.command_id=r.command_id)
      ORDER BY r.rowid DESC`).all(projectId) as { receipt: string }[]).map(row => {
      const receipt = JSON.parse(row.receipt) as Receipt;
      const outcome = receipt.externalLayout!;
      return { projectId, previewId: null, commandId: receipt.commandId, shareId: outcome.shareId,
        kind: outcome.intent, diff: outcome.diff, expiresAt: null, status: 'committed' as const,
        actor: { id: outcome.actor.id, label: '外部 Agent' }, approval: receipt.approvedBy ?? null, receipt };
    });
    return [...current, ...historical];
  }

  decide(projectId: string, decision: ExternalLayoutDecision, owner: Principal) {
    return this.db.transaction(() => {
      this.requireOwner(projectId, owner);
      const row = this.db.prepare(`${layoutRow} AND o.project_id=? AND o.preview_id=?`).get(projectId, decision.previewId) as Row | undefined;
      requireThat(row, 'NOT_FOUND', '当前项目没有这份选区整理预览', 404);
      const record = readRecord(row);
      if (decision.action === 'cancel') {
        requireThat(!row.receipt, 'ALREADY_COMMITTED', '整理已经提交，可从工作台撤销', 409);
        record.state = 'cancelled';
      } else {
        if (row.receipt) return this.ownerView(row, record);
        this.requireLive(record);
        const { principal, session } = this.access.externalActorForProject(owner, projectId, row.actor_id);
        this.requireActor(row, principal);
        const approvedBy = owner.actor.id;
        const plan = this.recheck(row, record, principal, session.approved);
        record.approvedBy = approvedBy;
        record.state = 'approved';
        if (decision.action === 'execute') row.receipt = JSON.stringify(this.commit(plan.command, principal,
          { approvedBy, request: readRequest(row), plan }));
      }
      this.db.prepare('UPDATE workspace_external_operations SET value=? WHERE preview_id=?')
        .run(JSON.stringify(record), row.preview_id);
      return this.ownerView(row, record);
    }).immediate();
  }

  private recheck(row: Row, record: Stored, actor: Principal, scope: ExternalScope) {
    const request = readRequest(row);
    this.requireAction(scope);
    this.requireScope(row.project_id, request, actor, scope);
    const plan = planExternalLayout(this.db, this.state(row.project_id), request, record.created);
    this.requireScope(row.project_id, request, actor, scope, plan.required);
    requireThat(plan.fingerprint === record.fingerprint, 'VERSION_CONFLICT',
      '实际整理范围或相关版本已更新，请在工作台取消并重新预览', 409);
    return plan;
  }

  private requireScope(projectId: string, request: ExternalLayoutRequest, actor: Principal, scope: ExternalScope,
    required?: LayoutPlan['required']) {
    const covered = this.shares.layoutMembers(projectId, request.shareId, actor, scope);
    const absent = (refs: ReturnType<typeof layoutInputs>) => refs.some(ref => !covered.has(objectKey(ref)));
    const categories = new Set<string>();
    const created = createdScope[request.intent.kind as keyof typeof createdScope];
    if (created && !scope.actions.includes('canvas.read')) categories.add(created);
    if (absent(layoutInputs(projectId, request))) categories.add(scopeNames.objects);
    if (required) for (const [category, refs] of Object.entries(required)) {
      if (absent(refs)) categories.add(scopeNames[category as keyof typeof scopeNames]);
    }
    requireThat(categories.size === 0, 'DERIVED_SCOPE_REQUIRED',
      '请在工作台将所需范围一并放入同一固定选区分享，再重新预览。所需范围为' + [...categories].join('、'), 403);
  }

  private requireAction(scope: ExternalScope) {
    requireThat(scope.actions.includes('canvas.layout'), 'EXTERNAL_SCOPE_FORBIDDEN', '此外部授权不包含整理布局与结构', 403);
  }

  private operation(projectId: string, commandId: string) {
    return this.db.prepare(`${layoutRow} AND o.project_id=? AND o.command_id=?`).get(projectId, commandId) as Row | undefined;
  }

  private requireActor(row: Row | undefined, actor: Principal): asserts row is Row {
    requireThat(row?.actor_id === actor.actor.id && row.session_key === actor.tokenHash,
      'NOT_FOUND', '当前会话没有这笔选区整理请求', 404);
  }

  private agent(projectId: string, actor: Principal) {
    const { external } = this.access.validate(actor);
    this.access.project(actor, projectId);
    requireThat(external?.state === 'active', 'EXTERNAL_SESSION_REQUIRED', '请使用已授权的外部会话', 403);
    return external;
  }

  private requireOwner(projectId: string, owner: Principal) {
    this.access.validate(owner);
    this.access.human(owner);
    this.access.project(owner, projectId);
  }

  private readReceipt(row: Row, actor: Principal, scope: ExternalScope, record: Stored) {
    this.requireScope(row.project_id, readRequest(row), actor, scope, record.required);
    requireThat(row.receipt, 'NOT_FOUND', '这笔选区整理尚无已提交回执', 404);
    return JSON.parse(row.receipt) as Receipt;
  }

  private requireLive(record: Stored) {
    requireThat(record.state !== 'cancelled', 'PREVIEW_CANCELLED', '整理预览已取消，请重新预览', 409);
    requireThat(!this.expired(record), 'PREVIEW_EXPIRED', '整理预览已过期，请重新预览', 409);
  }

  private expired(record: Stored) { return Date.parse(record.expiresAt) <= this.access.clock(); }

  private previewView(row: Row, record: Stored) {
    const request = readRequest(row);
    return { projectId: row.project_id, previewId: row.preview_id, commandId: request.commandId, shareId: request.shareId,
      kind: request.intent.kind, diff: record.diff, expiresAt: record.expiresAt,
      confirmation: record.state === 'approved' ? 'approved' as const : 'workspace_required' as const };
  }

  private ownerView(row: Row, record: Stored) {
    const status = row.receipt ? 'committed' as const
      : record.state !== 'cancelled' && this.expired(record) ? 'expired' as const : record.state;
    return { ...this.previewView(row, record), status, actor: { id: row.actor_id, label: record.label },
      approval: record.approvedBy ?? null, receipt: row.receipt ? JSON.parse(row.receipt) as Receipt : null };
  }
}
