import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import type { Actor } from '../contracts/entities.js';
import { requireThat } from '../domain/errors.js';
import { plainParagraph, validBodyPatchRange } from '../mapping/body-text.js';
import { BodyPatchRange, type Card } from '../mapping/contracts.js';
import { EXPORT_READ_REQUIRED, ExternalSession, exportReadMissing, externalConfirmation, type ActiveExternalSession,
  type ExternalScope, type OpenExternalSession } from '../mapping/external-access-contracts.js';
import { readPdfMetadata } from '../mapping/media.js';

export interface Principal {
  actor: Actor;
  projects: string[];
  tokenHash: string;
  restricted?: true;
}

export const LAYOUT_OPERATIONS = ['pose.move', 'pose.batch'] as const;
export type LayoutOperation = (typeof LAYOUT_OPERATIONS)[number];
// Only cards carry a writable pose today; any other kind would mint a grant
// that every layout check rejects, so the type does not offer one.
export type LayoutObjectKind = 'card';
export const LAYOUT_FIELDS = ['x', 'y', 'width', 'height'] as const;
export type LayoutField = (typeof LAYOUT_FIELDS)[number];
// A layout delegation narrows what an Agent session may move. It never widens
// project access and never grants content, appearance, tags or project edits.
export interface LayoutDelegation {
  projectId: string;
  operations: LayoutOperation[];
  objectKinds: LayoutObjectKind[];
  objectIds: '*' | string[];
  fields: LayoutField[];
}
const ScopedId = z.string().min(1).max(160);
const ContentScope = z.object({
  projectId: ScopedId,
  operations: z.array(z.literal('body.patch')).min(1),
  objectKinds: z.array(z.literal('card')).min(1),
  cardId: ScopedId,
  blockId: ScopedId,
  bodyVersionId: ScopedId,
  range: BodyPatchRange,
}).strict();
const ContentScopes = z.array(ContentScope);
export type ContentDelegation = z.infer<typeof ContentScope>;

export interface SessionCapabilities {
  personalRecordProjects?: string[];
  layoutDelegations?: LayoutDelegation[];
  contentDelegations?: ContentDelegation[];
  external?: ExternalSession;
}

type SessionRow = { actor_id: string; type: 'human' | 'agent'; projects: string; expires_at: string; capabilities: string };

export class AccessService {
  constructor(
    readonly db: Database.Database,
    readonly clock: () => number = Date.now,
    private secret: Buffer = randomBytes(32),
  ) {}
  issue(
    type: 'human' | 'agent',
    projects: string[],
    lifetimeMs = 8 * 60 * 60 * 1000,
    token = randomBytes(32).toString('base64url'),
    personalRecordProjects: string[] = [],
    layoutDelegations?: LayoutDelegation[],
    contentDelegations?: ContentDelegation[],
  ): string {
    const hash = this.hash(token);
    requireThat(
      personalRecordProjects.every((id) => projects.includes(id)),
      'INVALID_SCOPE',
      '委托必须属于授权项目',
      403,
    );
    if (layoutDelegations !== undefined) {
      requireThat(
        Array.isArray(layoutDelegations) &&
          layoutDelegations.every(
            (scope) =>
              scope &&
              projects.includes(scope.projectId) &&
              Array.isArray(scope.operations) &&
              Array.isArray(scope.objectKinds) &&
              Array.isArray(scope.fields) &&
              (scope.objectIds === '*' ||
                (Array.isArray(scope.objectIds) &&
                  scope.objectIds.every((id) => typeof id === 'string'))),
          ),
        'INVALID_SCOPE',
        '布局授权必须属于授权项目并列出操作、对象与字段',
        403,
      );
    }
    requireThat(
      type === 'human' || !projects.includes('*'),
      'INVALID_SCOPE',
      'Agent 需逐项目授权',
      403,
    );
    if (contentDelegations !== undefined) {
      const parsed = ContentScopes.safeParse(contentDelegations);
      requireThat(
        type === 'agent' && parsed.success,
        'INVALID_SCOPE', '正文授权必须为 Agent 指定项目、操作、卡片、块、正文版本与文字区间', 403,
      );
      for (const scope of parsed.data) {
        requireThat(projects.includes(scope.projectId), 'INVALID_SCOPE', '正文授权必须属于会话内的项目', 403);
        const row = this.db.prepare('SELECT value FROM mapping_cards WHERE project_id=? AND id=?')
          .get(scope.projectId, scope.cardId) as { value: string } | undefined;
        requireThat(row, 'INVALID_SCOPE', '正文授权指定的卡片不属于当前项目或已删除', 403);
        const { body } = JSON.parse(row.value) as Card;
        requireThat(body.versionId === scope.bodyVersionId, 'INVALID_SCOPE', '正文版本已更新，请重新选择授权区间', 403);
        const block = body.blocks.find(block => block.id === scope.blockId);
        requireThat(block && plainParagraph(block), 'INVALID_SCOPE', '正文授权需要选定卡片内的纯文本段落', 403);
        requireThat(validBodyPatchRange(block.text, scope.range), 'INVALID_SCOPE', '正文授权区间无效', 403);
      }
      contentDelegations = parsed.data;
    }
    this.db
      .prepare(
        'INSERT INTO sessions(token_hash,actor_id,type,projects,expires_at,capabilities) VALUES(?,?,?,?,?,?)',
      )
      .run(
        hash,
        type === 'human' ? 'local-owner' : `agent_${randomUUID()}`,
        type,
        JSON.stringify(projects),
        new Date(this.clock() + lifetimeMs).toISOString(),
        JSON.stringify({
          personalRecordProjects,
          ...(layoutDelegations === undefined ? {} : { layoutDelegations }),
          ...(contentDelegations === undefined ? {} : { contentDelegations }),
        }),
      );
    return token;
  }
  authenticate(token: string, surface: 'workspace' | 'legacy' = 'workspace'): Principal {
    const hash = this.hash(token);
    const row = this.session(hash);
    requireThat(
      row && Date.parse(row.expires_at) > this.clock(),
      'UNAUTHORIZED',
      '本机会话无效或已过期，请从本机启动入口重新打开',
      401,
    );
    const external = this.externalSession(row);
    if (external) {
      this.activeExternal(row, external);
      requireThat(surface === 'workspace', 'EXTERNAL_SCOPE_FORBIDDEN', '此外部授权仅适用于开放工作台', 403);
    }
    return {
      actor: { id: row.actor_id, type: row.type },
      projects: JSON.parse(row.projects),
      tokenHash: hash,
      ...(external ? { restricted: true } : {}),
    };
  }
  // A Principal is only a transport context, never self-authenticating. Recheck
  // persisted grants at the Mapping boundary, including after revocation/restart.
  // The same query returns the capabilities so one execute checks the session
  // row once instead of once per authorization step.
  validate(principal: Principal): SessionCapabilities {
    const row = this.session(principal?.tokenHash ?? '');
    requireThat(
      row && Date.parse(row.expires_at) > this.clock(),
      'UNAUTHORIZED',
      '本机会话无效或已过期',
      401,
    );
    requireThat(
      row.actor_id === principal.actor.id &&
        row.type === principal.actor.type &&
        row.projects === JSON.stringify(principal.projects),
      'UNTRUSTED_PRINCIPAL',
      '调用者身份和范围必须来自可信会话',
      403,
    );
    const capabilities = JSON.parse(row.capabilities) as SessionCapabilities;
    const external = this.externalSession(row, capabilities);
    if (external) {
      this.activeExternal(row, external);
      return { external };
    }
    if (capabilities.contentDelegations !== undefined) {
      const scopes = ContentScopes.safeParse(capabilities.contentDelegations);
      // 旧的正文委托缺少区间和版本，需要本人重新签发。仍按正文受限会话处理。
      capabilities.contentDelegations = scopes.success ? scopes.data : [];
    }
    return capabilities;
  }
  mappingWrite(principal: Principal, projectId: string, capabilities: SessionCapabilities): void {
    this.project(principal, projectId);
    if (principal.actor.type === 'human') return;
    requireThat(
      principal.actor.type === 'agent' &&
        !capabilities.external &&
        (capabilities.personalRecordProjects ?? []).includes(projectId),
      'EDIT_DELEGATION_REQUIRED',
      '此操作需要本机会话确认或明确的项目编辑委托',
      403,
    );
  }
  project(principal: Principal, projectId: string): void {
    requireThat(
      principal.projects.includes(projectId) ||
        (principal.actor.type === 'human' && principal.projects.includes('*')),
      'PROJECT_FORBIDDEN',
      '没有此项目的访问授权',
      403,
    );
  }
  human(principal: Principal): void {
    requireThat(principal.actor.type === 'human', 'HUMAN_REQUIRED', '此操作需要本机会话确认', 403);
  }
  revoke(tokenHash: string): void {
    this.db.prepare("DELETE FROM sessions WHERE token_hash=? AND json_type(capabilities, '$.external') IS NULL").run(tokenHash);
  }
  grants() {
    const rows = this.db
      .prepare(
        "SELECT actor_id AS id,projects,expires_at AS expiresAt,capabilities FROM sessions WHERE type='agent' AND json_type(capabilities, '$.external') IS NULL ORDER BY expires_at DESC",
      )
      .all() as { id: string; projects: string; expiresAt: string; capabilities: string }[];
    return rows.map((row) => ({
      ...row,
      projects: JSON.parse(row.projects) as string[],
      personalRecordProjects: JSON.parse(row.capabilities).personalRecordProjects ?? [],
      expired: Date.parse(row.expiresAt) <= this.clock(),
    }));
  }
  revokeGrant(id: string) {
    this.db.prepare("DELETE FROM sessions WHERE type='agent' AND actor_id=? AND json_type(capabilities, '$.external') IS NULL").run(id);
    return { id, revoked: true };
  }
  grantToken(actorId: string, key: string): string {
    return createHmac('sha256', this.secret)
      .update(JSON.stringify(['agent-grant', actorId, key]))
      .digest('base64url');
  }
  workspaceProof(owner: Principal): string {
    return createHmac('sha256', this.secret).update(JSON.stringify(['workspace-browser', owner.tokenHash])).digest('base64url');
  }
  matchesWorkspaceProof(owner: Principal, proof: string): boolean {
    const expected = Buffer.from(this.workspaceProof(owner));
    const provided = Buffer.from(proof);
    return expected.length === provided.length && timingSafeEqual(expected, provided);
  }
  openExternal(owner: Principal, projectId: string, input: z.infer<typeof OpenExternalSession>) {
    this.requireExternalOwner(owner, projectId);
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(this.clock() + input.lifetimeMinutes * 60_000).toISOString();
    const row = { actor_id: `agent_${randomUUID()}`, type: 'agent' as const, projects: JSON.stringify([projectId]),
      expires_at: expiresAt, capabilities: '' };
    const external: ExternalSession = { mode: 'external-v1', state: 'pending', label: input.label };
    this.db.prepare('INSERT INTO sessions(token_hash,actor_id,type,projects,expires_at,capabilities) VALUES(?,?,?,?,?,?)')
      .run(this.hash(token), row.actor_id, row.type, row.projects, expiresAt, JSON.stringify({ external }));
    return { token, session: this.externalOwnerView(row, external) };
  }
  externalForProject(owner: Principal, projectId: string) {
    this.requireExternalOwner(owner, projectId);
    const rows = this.db.prepare("SELECT actor_id,type,projects,expires_at,capabilities FROM sessions WHERE type='agent' AND projects=? AND json_type(capabilities, '$.external') IS NOT NULL ORDER BY rowid DESC")
      .all(JSON.stringify([projectId])) as SessionRow[];
    return rows.map(row => this.externalOwnerView(row, this.requireExternalSession(row)));
  }
  externalShareRecipient(owner: Principal, projectId: string, sessionId: string) {
    const { principal, session } = this.externalActorForProject(owner, projectId, sessionId);
    return { sessionKey: principal.tokenHash, scope: session.approved };
  }
  externalActorForProject(owner: Principal, projectId: string, sessionId: string) {
    this.requireExternalOwner(owner, projectId);
    const row = this.db.prepare("SELECT token_hash,actor_id,type,projects,expires_at,capabilities FROM sessions WHERE type='agent' AND actor_id=? AND projects=? AND json_type(capabilities, '$.external') IS NOT NULL")
      .get(sessionId, JSON.stringify([projectId])) as (SessionRow & { token_hash: string }) | undefined;
    requireThat(row, 'NOT_FOUND', '当前项目没有此外部会话', 404);
    const session = this.requireExternalSession(row);
    this.activeExternal(row, session);
    const principal: Principal = { tokenHash: row.token_hash, actor: { id: row.actor_id, type: 'agent' }, projects: [projectId], restricted: true };
    return { principal, session };
  }
  externalSelf(token: string) {
    const row = this.session(this.hash(token));
    requireThat(row, 'UNAUTHORIZED', '外部会话凭据无效', 401);
    const { approved: _, endedBy: _endedBy, ...view } = this.externalView(row, this.requireExternalSession(row));
    return view;
  }
  requestExternal(token: string, scope: ExternalScope) {
    const hash = this.hash(token);
    return this.db.transaction(() => {
      const row = this.session(hash);
      requireThat(row, 'UNAUTHORIZED', '外部会话凭据无效', 401);
      const external = this.requireExternalSession(row);
      requireThat(this.externalView(row, external).state === 'pending', 'EXTERNAL_SESSION_NOT_PENDING', '此外部会话已结束申请', 409);
      const requested = { ...external, requested: scope };
      this.db.prepare('UPDATE sessions SET capabilities=? WHERE token_hash=?').run(JSON.stringify({ external: requested }), hash);
      return this.externalView(row, requested);
    }).immediate();
  }
  manageExternal(owner: Principal, projectId: string, agentId: string,
    decision: { action: 'approve'; scope: ExternalScope } | { action: 'cancel' } | { action: 'revoke' }) {
    return this.db.transaction(() => {
      this.requireExternalOwner(owner, projectId);
      const row = this.db.prepare("SELECT actor_id,type,projects,expires_at,capabilities FROM sessions WHERE type='agent' AND actor_id=? AND projects=? AND json_type(capabilities, '$.external') IS NOT NULL")
        .get(agentId, JSON.stringify([projectId])) as SessionRow | undefined;
      requireThat(row, 'NOT_FOUND', '当前项目没有此外部会话', 404);
      const external = this.requireExternalSession(row);
      const view = this.externalView(row, external);
      let next: ExternalSession;
      if (decision.action === 'revoke') {
        requireThat(external.state === 'active' && view.state === 'active', 'EXTERNAL_SESSION_NOT_ACTIVE', '此外部会话当前无有效授权', 409);
        next = { ...external, state: 'revoked', endedBy: owner.actor.id };
      } else {
        requireThat(external.state === 'pending' && view.state === 'pending', 'EXTERNAL_SESSION_NOT_PENDING', '此外部会话已结束申请', 409);
        if (decision.action === 'cancel') next = { ...external, state: 'cancelled', endedBy: owner.actor.id };
        else {
          this.requireExternalScope(projectId, decision.scope);
          next = { ...external, state: 'active', approvedBy: owner.actor.id, approved: decision.scope };
        }
      }
      this.db.prepare("UPDATE sessions SET capabilities=? WHERE type='agent' AND actor_id=? AND projects=?")
        .run(JSON.stringify({ external: next }), agentId, row.projects);
      return this.externalOwnerView(row, next);
    }).immediate();
  }
  private requireExternalOwner(owner: Principal, projectId: string) {
    this.validate(owner);
    this.human(owner);
    this.project(owner, projectId);
    requireThat(this.db.prepare('SELECT 1 FROM mapping_projects WHERE id=?').get(projectId), 'NOT_FOUND', '项目不存在', 404);
  }
  private requireExternalScope(projectId: string, scope: ExternalScope) {
    requireThat(!exportReadMissing(scope.actions), 'INVALID_SCOPE', EXPORT_READ_REQUIRED, 403);
    const cardRow = this.db.prepare('SELECT value FROM mapping_cards WHERE project_id=? AND id=?');
    if (scope.objects.kind === 'cards') for (const id of scope.objects.cardIds)
      requireThat(cardRow.get(projectId, id), 'INVALID_SCOPE', '指定卡片已删除或不在当前项目', 403);
    for (const target of scope.body ?? []) {
      const row = cardRow.get(projectId, target.cardId) as { value: string } | undefined;
      requireThat(row, 'INVALID_SCOPE', '指定正文卡片已删除或不在当前项目', 403);
      const { body } = JSON.parse(row.value) as Card;
      requireThat(body.versionId === target.bodyVersionId, 'INVALID_SCOPE', '正文版本已更新，请重新选择授权区间', 403);
      const block = body.blocks.find(block => block.id === target.blockId);
      requireThat(block && plainParagraph(block) && validBodyPatchRange(block.text, target.range),
        'INVALID_SCOPE', '请选择卡片内有效的纯文本段落区间', 403);
    }
    for (const target of scope.pdf ?? [])
      requireThat(readPdfMetadata(this.db, projectId, target.assetId)?.version === target.version,
        'INVALID_SCOPE', '指定 PDF 原件版本不存在于当前项目', 403);
  }
  private externalOwnerView(row: SessionRow, external: ExternalSession) {
    const view = this.externalView(row, external);
    const targets = view.approved?.pdf ?? view.requested?.pdf ?? [];
    const pdfOriginals = [...new Set(targets.map(target => target.assetId))]
      .flatMap(assetId => readPdfMetadata(this.db, view.projectId, assetId) ?? []);
    return { ...view, pdfOriginals };
  }
  private externalView(row: SessionRow, external: ExternalSession) {
    const state = (external.state === 'active' || external.state === 'pending') && Date.parse(row.expires_at) <= this.clock()
      ? 'expired' as const : external.state;
    return {
      id: row.actor_id, label: external.label, projectId: (JSON.parse(row.projects) as string[])[0]!,
      state, expiresAt: row.expires_at, requested: external.requested ?? null,
      approved: 'approved' in external ? external.approved : null,
      approvedBy: 'approvedBy' in external ? external.approvedBy : null,
      endedBy: 'endedBy' in external ? external.endedBy : null,
      effective: state === 'active' && external.state === 'active' ? {
        ...external.approved,
        confirmation: external.approved.actions.map(action => {
          const unavailable = action.startsWith('export.') && exportReadMissing(external.approved.actions);
          return { action, requirement: externalConfirmation[action], available: !unavailable,
            ...(unavailable && { blockedReason: EXPORT_READ_REQUIRED }) };
        }),
      } : null,
    };
  }
  private session(hash: string): SessionRow | undefined {
    return this.db.prepare('SELECT actor_id,type,projects,expires_at,capabilities FROM sessions WHERE token_hash=?').get(hash) as SessionRow | undefined;
  }
  private externalSession(row: SessionRow, capabilities: SessionCapabilities = JSON.parse(row.capabilities)): ExternalSession | undefined {
    if (!Object.hasOwn(capabilities, 'external')) return undefined;
    const parsed = ExternalSession.safeParse(capabilities.external);
    requireThat(row.type === 'agent' && parsed.success, 'UNAUTHORIZED', '外部会话记录无效', 401);
    return parsed.data;
  }
  private requireExternalSession(row: SessionRow): ExternalSession {
    const external = this.externalSession(row);
    requireThat(external, 'EXTERNAL_SESSION_REQUIRED', '请在工作台建立外部会话', 403);
    return external;
  }
  private activeExternal(row: SessionRow, external: ExternalSession): asserts external is ActiveExternalSession {
    requireThat(external.state === 'active' && Date.parse(row.expires_at) > this.clock(),
      'EXTERNAL_ACCESS_INACTIVE', '外部会话尚未获准、已取消或已撤销', 403);
  }
  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
