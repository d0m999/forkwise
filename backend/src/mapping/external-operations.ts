import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { canonical } from '../domain/canonical.js';
import { requireThat } from '../domain/errors.js';
import type { AccessService, Principal } from '../services/access.js';
import { readAttachments } from './attachment.js';
import { hasPreviewText } from './body-text.js';
import { measuredCardLayout } from './card-layout.js';
import { parseCardReference, type CanvasObjectRef } from './card-reference.js';
import type { Card, Command, Receipt } from './contracts.js';
import type { ExternalScope } from './external-access-contracts.js';
import type { ExternalOwnerDecision, ExternalTitleLayoutImpact, ExternalTitleRequest } from './external-operation-contracts.js';
import { requireExternalCard } from './external-projection.js';
import type { ExternalShares } from './external-shares.js';
import { planExternalTitleGeometry } from './external-title-geometry.js';

type TitleCommand = Extract<Command, { type: 'thought.title' }>;
type Measurement = Extract<ExternalOwnerDecision, { action: 'measure' }>['measurement'];
type LayoutUpdate = NonNullable<ReturnType<typeof measuredCardLayout>>;
type Review = { id: string; measurement: Measurement; layout: ExternalTitleLayoutImpact | null;
  required?: CanvasObjectRef[][]; groupFingerprint?: string };
type OperationData = { reference: string; before: string; label: string;
  state: 'pending' | 'approved' | 'cancelled'; expiresAt: string; preauthorized: boolean; review?: Review; approvedBy?: string };
type Operation = OperationData & { command: TitleCommand };
type Row = { preview_id: string; session_key: string; actor_id: string; request: string; value: string; receipt: string | null; operation_kind?: string | null };

type LayoutApproval = { update: LayoutUpdate; impact: ExternalTitleLayoutImpact; required: CanvasObjectRef[][]; groupFingerprint: string | null };
export type ApprovedExternalTitle = { approvedBy: string; reference: string; layout: LayoutApproval | undefined };
const PREVIEW_LIFETIME = 15 * 60_000;
const REPREVIEW = '请在工作台取消原预览，再重新预览';
const rows = `SELECT o.preview_id, o.session_key, o.actor_id, o.request, o.value, r.receipt,
  json_extract(o.value, '$.kind') AS operation_kind
  FROM workspace_external_operations o LEFT JOIN mapping_receipts r
  ON r.project_id=o.project_id AND r.command_id=o.command_id AND r.actor_id=o.actor_id AND r.request=o.request
    AND json_extract(r.receipt, '$.externalTitle.action')='card.title'`;

function readOperation(row: Row): Operation {
  return { ...JSON.parse(row.value) as OperationData, command: JSON.parse(row.request) as TitleCommand };
}

export class ExternalOperations {
  constructor(private readonly db: Database.Database, private readonly access: AccessService,
    private readonly shares: ExternalShares,
    private readonly commit: (command: TitleCommand, actor: Principal, approval: ApprovedExternalTitle) => Receipt) {}

  previewTitle(projectId: string, request: ExternalTitleRequest, actor: Principal) {
    return this.db.transaction(() => {
      const session = this.agent(projectId, actor);
      const { row, operation } = this.prepare(projectId, request, actor, session.approved, session.label);
      if (row.receipt) return { receipt: this.readReceipt(row, operation, session.approved, actor) };
      const canRead = session.approved.actions.includes('card.read');
      if (canRead) this.requireGeometryScope(projectId, actor, session.approved, operation.review?.required);
      return { previewId: row.preview_id, commandId: request.commandId, projectId, action: 'card.title' as const,
        reference: request.reference, expectedTitleVersion: request.expectedTitleVersion, title: request.title,
        confirmation: operation.state === 'approved' ? 'approved' : 'workspace_required',
        expiresAt: operation.expiresAt,
        ...(canRead ? { before: operation.before, layout: operation.review ? operation.review.layout : 'measurement_required' } : {}) };
    }).immediate();
  }

  executeTitle(projectId: string, request: ExternalTitleRequest & { previewId?: string | undefined }, actor: Principal) {
    return this.db.transaction(() => {
      const { approved } = this.agent(projectId, actor);
      const command = this.titleCommand(projectId, request, approved);
      const row = this.ownedRow(projectId, request.commandId, actor);
      const operation = readOperation(row);
      if (row.receipt) {
        this.requireRead(operation, approved);
        this.matchCommand(row, command);
        return this.readReceipt(row, operation, approved, actor);
      }
      this.requireUnusedCommand(command);
      this.matchCommand(row, command);
      requireThat(request.previewId === undefined ? operation.preauthorized : row.preview_id === request.previewId,
        'PREVIEW_CHANGED', '请使用最新的改标题预览编号', 409);
      this.requireLive(operation);
      requireThat(operation.state === 'approved' && operation.approvedBy,
        'APPROVAL_REQUIRED', '请在正式工作台核对并批准本次改标题', 409);
      const layout = this.checkedLayout(operation, actor, approved);
      const receipt = this.commit(operation.command, actor, { approvedBy: operation.approvedBy, reference: operation.reference, layout });
      if (approved.actions.includes('card.read')) return receipt;
      const { commandId, revision, approvedBy, externalTitle } = receipt;
      return { projectId, commandId, revision, approvedBy, externalTitle: { action: externalTitle!.action,
        status: externalTitle!.status, actor: externalTitle!.actor, reference: externalTitle!.reference,
        titleVersion: externalTitle!.title.afterVersion } };
    }).immediate();
  }

  titleReceipt(projectId: string, commandId: string, actor: Principal) {
    return this.db.transaction(() => {
      const { approved } = this.agent(projectId, actor);
      requireThat(approved.actions.includes('card.read'), 'EXTERNAL_SCOPE_FORBIDDEN', '此外部授权不包含改标题回执的读取', 403);
      const row = this.ownedRow(projectId, commandId, actor);
      return this.readReceipt(row, readOperation(row), approved, actor);
    })();
  }

  forProject(projectId: string, owner: Principal) {
    this.requireOwner(projectId, owner);
    const current = (this.db.prepare(`${rows} WHERE o.project_id=? AND json_extract(o.value, '$.kind') IS NULL ORDER BY o.rowid DESC`).all(projectId) as Row[])
      .map(row => this.view(row, readOperation(row)));
    // Full-workspace restore removes sessions and their pending requests. The
    // original Mapping ledger still carries completed operations for the owner.
    const historical = this.db.prepare(`SELECT r.request,r.receipt FROM mapping_receipts r WHERE r.project_id=?
      AND json_extract(r.request, '$.type')='thought.title' AND json_extract(r.receipt, '$.externalTitle.action')='card.title'
      AND NOT EXISTS (SELECT 1 FROM workspace_external_operations o WHERE o.project_id=r.project_id AND o.command_id=r.command_id)
      ORDER BY r.rowid DESC`).all(projectId) as { request: string; receipt: string }[];
    return [...current, ...historical.map(row => {
      const command = JSON.parse(row.request) as TitleCommand;
      const receipt = JSON.parse(row.receipt) as Receipt;
      const outcome = receipt.externalTitle!;
      return { previewId: null, projectId, commandId: command.commandId, action: 'card.title' as const,
        cardId: command.payload.id, reference: outcome.reference, expectedTitleVersion: command.expected,
        actor: { id: outcome.actor.id, label: '外部 Agent' }, expiresAt: null, status: 'committed' as const,
        preauthorized: false, title: { before: outcome.title.before, after: outcome.title.after },
        approval: receipt.approvedBy ?? null, review: null, receipt };
    })];
  }

  decide(projectId: string, decision: ExternalOwnerDecision, owner: Principal) {
    return this.db.transaction(() => {
      this.requireOwner(projectId, owner);
      if (decision.action === 'prepare') {
        const { principal, session } = this.access.externalActorForProject(owner, projectId, decision.sessionId);
        const { row, operation } = this.prepare(projectId, decision.request, principal, session.approved, session.label, true);
        return this.view(row, operation);
      }
      const row = this.db.prepare(`${rows} WHERE o.project_id=? AND o.preview_id=? AND json_extract(o.value, '$.kind') IS NULL`).get(projectId, decision.previewId) as Row | undefined;
      requireThat(row, 'NOT_FOUND', '当前项目没有这份改标题预览', 404);
      const operation = readOperation(row);
      if (decision.action === 'cancel') {
        requireThat(!row.receipt, 'ALREADY_COMMITTED', '改标题已经提交，可从工作台撤销', 409);
        operation.state = 'cancelled';
      } else if (decision.action === 'measure') {
        requireThat(!row.receipt && operation.state === 'pending', 'PREVIEW_CHANGED', '这份预览已处理，请刷新改标题记录', 409);
        this.requireLive(operation);
        const { principal, session } = this.access.externalActorForProject(owner, projectId, row.actor_id);
        this.requireWrite(session.approved, operation.command.payload.id);
        const card = this.card(operation.command);
        const layout = this.planLayout(operation.command, card, decision.measurement);
        this.requireGeometryScope(projectId, principal, session.approved, layout?.required);
        operation.review = { id: randomUUID(), measurement: decision.measurement, layout: layout?.impact ?? null,
          ...(layout?.required.length ? { required: layout.required } : {}),
          ...(layout?.groupFingerprint ? { groupFingerprint: layout.groupFingerprint } : {}) };
      } else {
        requireThat(operation.review?.id === decision.confirmationId, 'PREVIEW_CHANGED', '卡面影响已更新，请重新核对预览', 409);
        if (row.receipt) return this.view(row, operation);
        this.requireLive(operation);
        const { principal, session } = this.access.externalActorForProject(owner, projectId, row.actor_id);
        this.requireWrite(session.approved, operation.command.payload.id);
        const layout = this.checkedLayout(operation, principal, session.approved);
        operation.approvedBy = owner.actor.id;
        operation.state = 'approved';
        if (decision.action === 'execute') row.receipt = JSON.stringify(this.commit(operation.command, principal,
          { approvedBy: operation.approvedBy, reference: operation.reference, layout }));
      }
      const { command: _, ...data } = operation;
      this.db.prepare('UPDATE workspace_external_operations SET value=? WHERE preview_id=?').run(JSON.stringify(data), row.preview_id);
      return this.view(row, operation);
    }).immediate();
  }

  private prepare(projectId: string, request: ExternalTitleRequest, actor: Principal, scope: ExternalScope, label: string, owner = false) {
    const command = this.titleCommand(projectId, request, scope);
    const previous = this.db.prepare(`${rows} WHERE o.project_id=? AND o.command_id=?`).get(projectId, command.commandId) as Row | undefined;
    if (previous) {
      this.requireSameActor(previous, actor);
      requireThat(!previous.operation_kind, 'IDEMPOTENCY_MISMATCH', '命令编号已用于不同请求', 409);
      const operation = readOperation(previous);
      if (previous.receipt && !owner) this.requireRead(operation, scope);
      this.matchCommand(previous, command);
      if (previous.receipt) return { row: previous, operation };
      this.requireUnusedCommand(command);
      if (operation.state !== 'cancelled' && !this.expired(operation)) return { row: previous, operation };
    } else {
      this.requireUnusedCommand(command);
    }
    const card = this.card(command);
    const data: OperationData = { reference: request.reference, before: card.title, label, state: 'pending', preauthorized: owner,
      expiresAt: new Date(this.access.clock() + PREVIEW_LIFETIME).toISOString() };
    const row: Row = { preview_id: randomUUID(), session_key: actor.tokenHash, actor_id: actor.actor.id,
      request: canonical(command), value: JSON.stringify(data), receipt: null };
    this.db.prepare(`INSERT INTO workspace_external_operations VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(project_id, command_id) DO UPDATE SET preview_id=excluded.preview_id, value=excluded.value`)
      .run(projectId, command.commandId, row.preview_id, row.session_key, row.actor_id, row.request, row.value);
    return { row, operation: { ...data, command } };
  }

  private checkedLayout(operation: Operation, actor: Principal, scope: ExternalScope) {
    const review = operation.review!;
    const card = this.card(operation.command);
    const layout = this.planLayout(operation.command, card, review.measurement);
    this.requireGeometryScope(operation.command.projectId, actor, scope, layout?.required);
    requireThat(canonical(layout?.impact ?? null) === canonical(review.layout) &&
      canonical(layout?.required ?? []) === canonical(review.required ?? []) &&
      (layout?.groupFingerprint ?? null) === (review.groupFingerprint ?? null),
      'VERSION_CONFLICT', `卡面或连线影响已变化，${REPREVIEW}`, 409);
    return layout;
  }

  private planLayout(command: TitleCommand, card: Card, measurement: Measurement) {
    if (command.payload.title === card.title) return;
    requireThat(measurement.width === card.item.pose.width && measurement.cardTagsVersion === (card.cardTags?.versionId ?? null) &&
      measurement.attachmentsVersion === (card.attachments?.versionId ?? null) && measurement.hasPreviewText === hasPreviewText(card.body),
      'VERSION_CONFLICT', `卡面测量依据已更新，${REPREVIEW}`, 409);
    requireThat(!measuredCardLayout(card, measurement.before), 'CARD_LAYOUT_PENDING', '请等待当前卡面保存完成，再重新核对', 409);
    const update = measuredCardLayout(card, measurement.after);
    if (!update) return;
    requireThat(measurement.poseVersion === card.item.versionId, 'VERSION_CONFLICT', `卡面位置或尺寸已更新，${REPREVIEW}`, 409);
    const impact: ExternalTitleLayoutImpact = { beforeHeight: card.item.pose.height, afterHeight: update.height,
      beforeNecessaryHeight: card.item.heightPolicy?.necessaryHeight ?? null,
      afterNecessaryHeight: update.heightPolicy.necessaryHeight, beforeVersion: card.item.versionId };
    if (update.height !== card.item.pose.height) {
      requireThat(!readAttachments(this.db, command.projectId).some(attachment => attachment.target?.itemId === card.item.id),
        'FOLLOWER_SCOPE_REQUIRED', '这个标题会改变卡片高度并移动附着批注，当前改标题授权无法执行这项改动', 403);
      const { geometry, required, groupFingerprint } = planExternalTitleGeometry(this.db, command.projectId, card, update.height);
      if (geometry.groups.length) impact.groups = geometry.groups;
      if (geometry.connectors.length) impact.connectors = geometry.connectors;
      return { update, impact, required, groupFingerprint };
    }
    return { update, impact, required: [], groupFingerprint: null };
  }

  private requireGeometryScope(projectId: string, actor: Principal, scope: ExternalScope, required: CanvasObjectRef[][] | undefined) {
    if (!required?.length) return;
    requireThat(this.shares.coversSharedRelations(projectId, actor.tokenHash, scope, required), 'DERIVED_SCOPE_REQUIRED',
      '此改标题会改变组合轮廓或连线端点。请把每处受影响的组合及其成员、或连线及其移动端一起置于同一固定选区分享，再重新核对', 403);
  }

  private card(command: TitleCommand) {
    const row = this.db.prepare('SELECT value FROM mapping_cards WHERE project_id=? AND id=?')
      .get(command.projectId, command.payload.id) as { value: string } | undefined;
    requireThat(row, 'NOT_FOUND', '卡片不存在于当前项目', 404);
    const card = JSON.parse(row.value) as Card;
    requireThat(command.expected === card.versionId, 'VERSION_CONFLICT', '标题已更新，请重新读取并使用新命令编号预览', 409);
    return card;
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

  private titleCommand(projectId: string, request: ExternalTitleRequest, scope: ExternalScope): TitleCommand {
    const target = parseCardReference(request.reference);
    requireThat(target.projectId === projectId, 'PROJECT_FORBIDDEN', '该卡片引用不属于当前项目', 403);
    this.requireWrite(scope, target.cardId);
    return { commandId: request.commandId, projectId, type: 'thought.title', expected: request.expectedTitleVersion,
      payload: { id: target.cardId, title: request.title } };
  }

  private requireWrite(scope: ExternalScope, cardId: string) {
    requireThat(scope.actions.includes('card.title'), 'EXTERNAL_SCOPE_FORBIDDEN', '此外部授权不包含改标题', 403);
    requireExternalCard(scope, cardId);
  }

  private matchCommand(row: Row, command: TitleCommand) {
    requireThat(row.request === canonical(command), 'IDEMPOTENCY_MISMATCH', '命令编号已用于不同请求', 409);
  }

  private requireUnusedCommand(command: TitleCommand) {
    requireThat(!this.db.prepare('SELECT 1 FROM mapping_receipts WHERE project_id=? AND command_id=?').get(command.projectId, command.commandId),
      'IDEMPOTENCY_MISMATCH', '命令编号已用于不同请求', 409);
  }

  private ownedRow(projectId: string, commandId: string, actor: Principal) {
    const row = this.db.prepare(`${rows} WHERE o.project_id=? AND o.command_id=? AND json_extract(o.value, '$.kind') IS NULL`).get(projectId, commandId) as Row | undefined;
    this.requireSameActor(row, actor);
    return row;
  }

  private requireSameActor(row: Row | undefined, actor: Principal): asserts row is Row {
    requireThat(row?.actor_id === actor.actor.id && row.session_key === actor.tokenHash,
      'NOT_FOUND', '当前会话没有这笔改标题请求', 404);
  }

  private requireRead(operation: Operation, scope: ExternalScope) {
    requireThat(scope.actions.includes('card.read'), 'EXTERNAL_SCOPE_FORBIDDEN', '此外部授权不包含改标题回执的读取', 403);
    requireExternalCard(scope, operation.command.payload.id);
  }

  private readReceipt(row: Row, operation: Operation, scope: ExternalScope, actor: Principal) {
    this.requireRead(operation, scope);
    requireThat(row.receipt, 'NOT_FOUND', '这笔改标题尚无已提交回执', 404);
    this.requireGeometryScope(operation.command.projectId, actor, scope, operation.review?.required);
    return JSON.parse(row.receipt) as Receipt;
  }

  private requireLive(operation: Operation) {
    requireThat(operation.state !== 'cancelled', 'PREVIEW_CANCELLED', '改标题预览已取消，请重新预览', 409);
    requireThat(!this.expired(operation), 'PREVIEW_EXPIRED', '改标题预览已过期，请重新预览', 409);
  }

  private expired(operation: Operation) { return Date.parse(operation.expiresAt) <= this.access.clock(); }

  private view(row: Row, operation: Operation) {
    const { command } = operation;
    const status = row.receipt ? 'committed' as const : operation.state !== 'cancelled' && this.expired(operation)
      ? 'expired' as const : operation.state;
    return { previewId: row.preview_id, projectId: command.projectId, commandId: command.commandId,
      action: 'card.title' as const, cardId: command.payload.id, reference: operation.reference, expectedTitleVersion: command.expected,
      actor: { id: row.actor_id, label: operation.label }, expiresAt: operation.expiresAt, status,
      preauthorized: operation.preauthorized,
      title: { before: operation.before, after: command.payload.title },
      approval: operation.approvedBy ?? null,
      review: operation.review ? { id: operation.review.id, layout: operation.review.layout } : null,
      receipt: row.receipt ? JSON.parse(row.receipt) as Receipt : null };
  }
}
