import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { canonical, digest } from '../domain/canonical.js';
import { DomainError, requireThat } from '../domain/errors.js';
import type { AccessService, Principal } from '../services/access.js';
import { formatCardReference, formatCanvasReference, parseCanvasReference, parseCardReference } from './card-reference.js';
import type { Card, Command, Receipt } from './contracts.js';
import { allowsExternalCard, type ExternalScope } from './external-access-contracts.js';
import type { ExternalCandidateDecision, ExternalCandidateDisplay, ExternalCandidateOrigin, ExternalCandidateRequest } from './external-candidate-contracts.js';
import { objectKey } from './external-share-projection.js';
import type { ExternalShares } from './external-shares.js';
import { readSpatialScene } from './frame-membership.js';
import { containsRect, frameAncestors, frameCandidate, spatialItems } from './frame-spatial.js';
import { INITIAL_CARD_SIZE } from './presentation-values.js';

type CandidateCommand = Extract<Command, { type: 'external.candidate.add' }>;
type Target = ExternalCandidateRequest['target'];
type CardSource = Extract<ExternalCandidateRequest['sources'][number], { kind: 'card' }>;
type Selection = { id: string; ownerId: string };
type Stored = {
  kind: 'candidate';
  agent: ExternalCandidateOrigin['agent'];
  cardId: string;
  displayVersion: string;
  display: ExternalCandidateDisplay;
  target: Target;
  frameBasis: string;
  state: 'pending' | 'approved' | 'cancelled';
  expiresAt: string;
  selection?: Selection;
};
type Row = { project_id: string; command_id: string; preview_id: string; session_key: string; actor_id: string;
  request: string; value: string; receipt: string | null };

export type ApprovedExternalCandidate = {
  previewId: string;
  display: ExternalCandidateDisplay;
  origin: ExternalCandidateOrigin;
};

const PREVIEW_LIFETIME = 15 * 60_000;
const rows = `SELECT o.*, r.receipt FROM workspace_external_operations o
  LEFT JOIN mapping_receipts r ON r.project_id=o.project_id AND r.command_id=o.command_id AND r.actor_id=o.actor_id
    AND json_extract(r.receipt, '$.externalCandidate.previewId')=o.preview_id
  WHERE json_extract(o.value, '$.kind')='candidate'`;
const readRecord = (row: Row) => JSON.parse(row.value) as Stored;

export class ExternalCandidateOperations {
  constructor(private readonly db: Database.Database, private readonly access: AccessService, private readonly shares: ExternalShares,
    private readonly commit: (command: CandidateCommand, actor: Principal, approval: ApprovedExternalCandidate) => Receipt) {}

  preview(projectId: string, request: ExternalCandidateRequest, actor: Principal) {
    return this.db.transaction(() => {
      const session = this.agent(projectId, actor);
      const requestKey = canonical(digest(request));
      const previous = this.operation(projectId, request.commandId);
      if (previous) {
        this.requireActor(previous, actor);
        requireThat(previous.request === requestKey, 'IDEMPOTENCY_MISMATCH', '命令编号已用于不同的候选提议', 409);
        const record = readRecord(previous);
        if (previous.receipt) return { receipt: this.readReceipt(previous, record, actor, session.approved) };
        if (record.state !== 'cancelled' && !this.expired(record)) {
          this.recheck(previous, record, actor, session.approved);
          return this.previewView(previous, record);
        }
      }
      const claimed = this.db.prepare('SELECT 1 FROM workspace_external_operations WHERE project_id=? AND command_id=?')
        .get(projectId, request.commandId);
      const committed = this.db.prepare('SELECT 1 FROM mapping_receipts WHERE project_id=? AND command_id=?')
        .get(projectId, request.commandId);
      requireThat(!committed && (!claimed || previous), 'IDEMPOTENCY_MISMATCH', '命令编号已用于不同请求', 409);
      this.requireTarget(projectId, request.target, actor, session.approved);
      const position = this.position(projectId, request.target);
      const sources: ExternalCandidateOrigin['sources'] = [];
      const gaps: ExternalCandidateOrigin['gaps'] = request.sources.length ? [] : [{ index: null, reason: 'unprovided' }];
      request.sources.forEach((proposed, index) => {
        const verified = proposed.kind === 'card' ? this.verifySource(projectId, session.approved, proposed) : undefined;
        if (verified) sources.push(verified);
        else gaps.push({ index: index + 1, reason: proposed.kind === 'pdf' ? 'pdf-unverified' : 'unverified' });
      });
      const record: Stored = { kind: 'candidate', agent: { id: actor.actor.id, label: session.label, type: 'agent' },
        cardId: previous ? readRecord(previous).cardId : randomUUID(), displayVersion: randomUUID(), state: 'pending',
        expiresAt: new Date(this.access.clock() + PREVIEW_LIFETIME).toISOString(), target: request.target,
        frameBasis: position.basis, display: { title: '外部 Agent 候选', text: request.text, sources, gaps, target: position.view } };
      const row: Row = { project_id: projectId, command_id: request.commandId, preview_id: randomUUID(), session_key: actor.tokenHash,
        actor_id: actor.actor.id, request: requestKey, value: JSON.stringify(record), receipt: null };
      this.db.prepare(`INSERT INTO workspace_external_operations VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(project_id, command_id) DO UPDATE SET preview_id=excluded.preview_id, value=excluded.value`)
        .run(projectId, request.commandId, row.preview_id, row.session_key, row.actor_id, row.request, row.value);
      return this.previewView(row, record);
    }).immediate();
  }

  execute(projectId: string, input: { commandId: string; previewId: string }, actor: Principal) {
    return this.db.transaction(() => {
      const { approved } = this.agent(projectId, actor);
      const row = this.operation(projectId, input.commandId);
      this.requireActor(row, actor);
      requireThat(row.preview_id === input.previewId, 'PREVIEW_CHANGED', '请使用当前候选预览编号', 409);
      const record = readRecord(row);
      if (!row.receipt) this.apply(row, record, actor, approved);
      return this.readReceipt(row, record, actor, approved);
    }).immediate();
  }

  receipt(projectId: string, commandId: string, actor: Principal) {
    return this.db.transaction(() => {
      const { approved } = this.agent(projectId, actor);
      const row = this.operation(projectId, commandId);
      this.requireActor(row, actor);
      return this.readReceipt(row, readRecord(row), actor, approved);
    })();
  }

  forProject(projectId: string, owner: Principal) {
    this.requireOwner(projectId, owner);
    const current = (this.db.prepare(`${rows} AND o.project_id=? ORDER BY o.rowid DESC`).all(projectId) as Row[])
      .map(row => this.ownerView(row, readRecord(row)));
    // Full-workspace restore drops credentials and pending proposals. Done
    // candidates still have the complete approved display in the Mapping ledger.
    const historical = (this.db.prepare(`SELECT r.receipt FROM mapping_receipts r WHERE r.project_id=?
      AND json_extract(r.receipt, '$.externalCandidate.action')='candidate.add'
      AND NOT EXISTS (SELECT 1 FROM workspace_external_operations o WHERE o.project_id=r.project_id AND o.command_id=r.command_id)
      ORDER BY r.rowid DESC`).all(projectId) as { receipt: string }[]).map(row => {
      const receipt = JSON.parse(row.receipt) as Receipt;
      const outcome = receipt.externalCandidate!;
      return { projectId, commandId: receipt.commandId, previewId: outcome.previewId, expiresAt: null, status: 'committed' as const,
        display: outcome.display, displayVersion: outcome.origin.displayVersion, actor: outcome.origin.agent,
        approval: outcome.origin.approvedBy, selectionId: outcome.origin.selectionId, receipt };
    });
    return [...current, ...historical];
  }

  decide(projectId: string, decision: ExternalCandidateDecision, owner: Principal) {
    return this.db.transaction(() => {
      this.requireOwner(projectId, owner);
      const row = this.db.prepare(`${rows} AND o.project_id=? AND o.preview_id=?`).get(projectId, decision.previewId) as Row | undefined;
      requireThat(row, 'NOT_FOUND', '当前项目没有这份候选预览', 404);
      const record = readRecord(row);
      if (decision.action === 'cancel') {
        requireThat(!row.receipt, 'ALREADY_COMMITTED', '候选已添加，可从工作台撤销', 409);
        record.state = 'cancelled';
        delete record.selection;
      } else {
        requireThat(record.displayVersion === decision.displayVersion, 'PREVIEW_CHANGED', '候选展示已更新，请重新核对', 409);
        if (decision.action !== 'select') requireThat(record.selection?.id === decision.selectionId &&
          record.selection.ownerId === owner.actor.id, 'SELECTION_REQUIRED', '请先在工作台选中这段内容', 409);
        if (row.receipt) return this.ownerView(row, record);
        this.requireLive(record);
        const { principal, session } = this.access.externalActorForProject(owner, projectId, row.actor_id);
        this.requireActor(row, principal);
        if (decision.action === 'select') {
          this.recheck(row, record, principal, session.approved);
          requireThat(record.state === 'pending', 'PREVIEW_CHANGED', '这段内容已批准', 409);
          record.selection = { id: randomUUID(), ownerId: owner.actor.id };
        } else {
          record.state = 'approved';
          if (decision.action === 'execute') this.apply(row, record, principal, session.approved);
          else this.recheck(row, record, principal, session.approved);
        }
      }
      this.db.prepare('UPDATE workspace_external_operations SET value=? WHERE preview_id=?').run(JSON.stringify(record), row.preview_id);
      return this.ownerView(row, record);
    }).immediate();
  }

  private apply(row: Row, record: Stored, actor: Principal, scope: ExternalScope) {
    this.requireLive(record);
    requireThat(record.state === 'approved' && record.selection, 'APPROVAL_REQUIRED', '请本人在正式工作台选中并批准候选', 409);
    this.recheck(row, record, actor, scope);
    const { display, displayVersion, selection } = record;
    const command: CandidateCommand = { type: 'external.candidate.add', expected: null, projectId: row.project_id,
      commandId: row.command_id, payload: { id: record.cardId, displayVersion, x: display.target.x, y: display.target.y } };
    const origin: ExternalCandidateOrigin = { agent: record.agent, commandId: row.command_id, displayVersion,
      selectionId: selection.id, approvedBy: selection.ownerId, sources: display.sources, gaps: display.gaps };
    row.receipt = JSON.stringify(this.commit(command, actor, { previewId: row.preview_id, display, origin }));
  }

  private recheck(row: Row, record: Stored, actor: Principal, scope: ExternalScope) {
    this.requireTarget(row.project_id, record.target, actor, scope);
    const position = this.position(row.project_id, record.target);
    requireThat(position.basis === record.frameBasis && record.display.sources.every(source =>
      canonical(this.verifySource(row.project_id, scope, source) ?? null) === canonical(source)),
    'VERSION_CONFLICT', '候选落点或来源版本已变化，请在工作台取消并重新预览', 409);
  }

  private verifySource(projectId: string, scope: ExternalScope, source: CardSource): ExternalCandidateOrigin['sources'][number] | undefined {
    if (!scope.actions.includes('card.read')) return;
    let target;
    try { target = parseCardReference(source.reference); }
    catch (error) { if (error instanceof DomainError) return; throw error; }
    if (target.projectId !== projectId || !allowsExternalCard(scope, target.cardId)) return;
    const row = this.db.prepare('SELECT value FROM mapping_cards WHERE project_id=? AND id=?')
      .get(projectId, target.cardId) as { value: string } | undefined;
    if (!row) return;
    const card = JSON.parse(row.value) as Card;
    const reference = formatCardReference(projectId, card.id);
    if (source.part === 'title' && source.version === card.versionId) {
      // Card origins are part of the bounded compact index entry. Retain a
      // short display label alongside the exact source reference and version.
      const characters = Array.from(card.title);
      const titlePreview = characters.length > 128 ? characters.slice(0, 128).join('') + '…' : card.title;
      return { kind: 'card', reference, part: 'title', version: card.versionId, titlePreview };
    }
    if (source.part === 'body' && source.version === card.body.versionId)
      return { kind: 'card', reference, part: 'body', version: card.body.versionId, bodyId: card.body.id };
  }

  private position(projectId: string, target: Target) {
    const { x, y } = target;
    const scene = readSpatialScene(this.db, projectId);
    const point = { x: x + INITIAL_CARD_SIZE.width / 2, y: y + INITIAL_CARD_SIZE.height / 2 };
    const frame = frameCandidate(scene, point);
    const reference = frame ? formatCanvasReference(projectId, { kind: 'frame', id: frame.id }) : null;
    requireThat(reference === target.frame, 'VERSION_CONFLICT', '候选实际落点与指定位置不一致，请重新核对并预览', 409);
    const related = new Set((scene.frames ?? []).filter(row => containsRect(row.pose, { ...point, width: 0, height: 0 }))
      .flatMap(row => [...frameAncestors(scene, row.id)]));
    const ordinaryIds = new Set(spatialItems(scene).map(value => value.item.id));
    const frameEdges = new Map(scene.containment?.filter(edge => !ordinaryIds.has(edge.id)).map(edge => [edge.id, edge.versionId]));
    const basis = digest((scene.frames ?? []).filter(row => related.has(row.id)).map(row => [row.id, row.versionId,
      frameEdges.get(row.id) ?? null]));
    return { basis, view: { x, y, frame: frame && reference ? { reference, version: frame.versionId, name: frame.name } : null } };
  }

  private requireTarget(projectId: string, target: Target, actor: Principal, scope: ExternalScope) {
    requireThat(scope.actions.includes('candidate.add'), 'EXTERNAL_SCOPE_FORBIDDEN', '此外部授权不包含添加 AI 候选', 403);
    if (target.frame === null) return;
    const frame = parseCanvasReference(target.frame);
    const covered = this.shares.layoutMembers(projectId, target.shareId, actor, scope);
    requireThat(frame.kind === 'frame' && frame.projectId === projectId && covered.has(objectKey(frame)),
    'DERIVED_SCOPE_REQUIRED', '请先在工作台把目标分区放入此 Agent 的固定选区分享', 403);
  }

  private agent(projectId: string, actor: Principal) {
    const { external } = this.access.validate(actor);
    this.access.project(actor, projectId);
    requireThat(external?.state === 'active' && external.approved.actions.includes('candidate.add'),
      'EXTERNAL_SCOPE_FORBIDDEN', '此外部授权不包含添加 AI 候选', 403);
    return external;
  }

  private requireOwner(projectId: string, owner: Principal) {
    this.access.validate(owner);
    this.access.human(owner);
    this.access.project(owner, projectId);
  }

  private operation(projectId: string, commandId: string) {
    return this.db.prepare(`${rows} AND o.project_id=? AND o.command_id=?`).get(projectId, commandId) as Row | undefined;
  }

  private requireActor(row: Row | undefined, actor: Principal): asserts row is Row {
    requireThat(row?.actor_id === actor.actor.id && row.session_key === actor.tokenHash,
      'NOT_FOUND', '当前会话没有这笔候选请求', 404);
  }

  private readReceipt(row: Row, record: Stored, actor: Principal, scope: ExternalScope) {
    this.requireTarget(row.project_id, record.target, actor, scope);
    requireThat(row.receipt, 'NOT_FOUND', '这笔候选尚无已提交回执', 404);
    const { projectId, commandId, revision, approvedBy, externalCandidate } = JSON.parse(row.receipt) as Receipt;
    const { action, status, reference, itemId, versions, display, origin } = externalCandidate!;
    const { x, y, frame } = display.target;
    return { projectId, commandId, revision, approvedBy,
      externalCandidate: { action, status, reference, itemId, versions, actor: { id: origin.agent.id, type: origin.agent.type },
        displayVersion: origin.displayVersion, target: { x, y, frame: frame?.reference ?? null } } };
  }

  private requireLive(record: Stored) {
    requireThat(record.state !== 'cancelled', 'PREVIEW_CANCELLED', '候选预览已取消，请重新预览', 409);
    requireThat(!this.expired(record), 'PREVIEW_EXPIRED', '候选预览已过期，请重新预览', 409);
  }

  private expired(record: Stored) { return Date.parse(record.expiresAt) <= this.access.clock(); }

  private previewView(row: Row, record: Stored) {
    return { projectId: row.project_id, commandId: row.command_id, previewId: row.preview_id, expiresAt: record.expiresAt,
      confirmation: record.state === 'approved' ? 'approved' as const : 'workspace_required' as const };
  }

  private ownerView(row: Row, record: Stored) {
    const status = row.receipt ? 'committed' as const
      : record.state !== 'cancelled' && this.expired(record) ? 'expired' as const : record.state;
    return { ...this.previewView(row, record), status, display: record.display, displayVersion: record.displayVersion,
      actor: record.agent, approval: record.state === 'approved' ? record.selection?.ownerId ?? null : null,
      selectionId: record.selection?.id ?? null, receipt: row.receipt ? JSON.parse(row.receipt) as Receipt : null };
  }
}
