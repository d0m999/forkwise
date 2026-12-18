import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { secUrl, sourceCatalog } from '@forkwise/public-data-core';
import { z } from 'zod';
import { requireThat } from '../domain/errors.js';
import { SEC_UNCONFIGURED, VERIFICATION_MAX_BYTES, verifyPublicFacts, type VerificationSource } from '../mapping/verification.js';
import { VerificationQuery, VerificationResult } from '../mapping/verification-contracts.js';

export const publicVerificationDecision = z.enum(['approve', 'deny', 'cancel']);
type Decision = z.infer<typeof publicVerificationDecision>;
const Result = z.object({
  status: z.enum(['no_coverage', 'no_result', 'insufficient', 'access_failed', 'matched', 'conflicting']),
  verification: VerificationResult,
  gaps: z.array(z.string()),
});
const recordFields = {
  id: z.uuid(), projectId: z.string().optional(), conversationId: z.uuid(), threadId: z.uuid(), turnId: z.string().optional(),
  anchorMessageId: z.string().optional(),
  query: VerificationQuery, createdAt: z.iso.datetime(), url: z.url(), catalogVersion: z.string(), fixture: z.literal(true).optional(),
  generation: z.uuid(), directoryIdentity: z.string(),
};
const decisionFields = { decision: publicVerificationDecision, decidedAt: z.iso.datetime() };
const verificationRecords = z.array(z.discriminatedUnion('state', [
  z.strictObject({ ...recordFields, state: z.literal('pending') }),
  z.strictObject({ ...recordFields, ...decisionFields, state: z.enum(['running', 'denied', 'canceled']) }),
  z.strictObject({ ...recordFields, ...decisionFields, state: z.literal('finished'), result: Result }),
]));
type Record = z.infer<typeof verificationRecords>[number];
type Result = z.infer<typeof Result>;
type Scope = { conversationId: string; threadId: string; projectId?: string | undefined; inheritedThreadId?: string | undefined };
type PreparedScope = Scope & { directoryIdentity: string; turnId?: string | undefined; anchorMessageId?: string | undefined };
type StoredResult = Extract<Record, { state: 'finished' }>;
const maxRecordsBytes = 4 * 1024 * 1024;
const previewLifetimeMs = 10 * 60 * 1000;

export type PublicVerificationActivity = Omit<Record, 'generation' | 'directoryIdentity' | 'state'> & {
  state: Record['state'] | 'expired' | 'unconfirmed';
  decision?: Decision;
  decidedAt?: string;
  result?: Result;
  blockedReason?: string;
  openSourceUrl?: string;
};

export class PublicVerifications {
  private readonly generations = new Map<string, string>();
  private readonly running = new Map<string, { conversationId: string; abort: AbortController; done: Promise<void> }>();

  constructor(private readonly directory: string, private readonly source: VerificationSource,
    private readonly readPrivate: (path: string, limit: number) => Buffer,
    private readonly writePrivate: (path: string, content: string) => void) {}

  private recordPath(conversationId: string) {
    return join(this.directory, `public-verifications-${conversationId}.json`);
  }

  private sourcePath(receiptId: string) {
    return join(this.directory, `public-verification-source-${receiptId}.json`);
  }

  private read(conversationId: string) {
    try {
      return verificationRecords.parse(JSON.parse(this.readPrivate(this.recordPath(conversationId), maxRecordsBytes).toString('utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  private save(conversationId: string, all: Record[], record: Record) {
    const next = all.some(row => row.id === record.id) ? all.map(row => row.id === record.id ? record : row) : [...all, record];
    const json = JSON.stringify(next);
    requireThat(Buffer.byteLength(json) <= maxRecordsBytes, 'PUBLIC_VERIFICATION_STORAGE', '这段对话的公开查证回执已达到存储上限。', 409);
    this.writePrivate(this.recordPath(conversationId), json);
  }

  private belongs(row: Record, scope: Scope) {
    return row.conversationId === scope.conversationId && row.threadId === scope.threadId &&
      (row.projectId === scope.projectId || row.projectId === undefined && row.threadId === scope.inheritedThreadId);
  }

  private previewIsCurrent(row: Record, scope: Scope) {
    return row.projectId === scope.projectId && row.generation === this.generations.get(scope.conversationId) &&
      Date.now() - Date.parse(row.createdAt) < previewLifetimeMs;
  }

  private view(row: Record, scope: Scope): PublicVerificationActivity {
    const { generation: _generation, directoryIdentity: _directory, ...activity } = row;
    if (row.state === 'pending') {
      if (!this.previewIsCurrent(row, scope)) return { ...activity, state: 'expired' };
      if (!this.source.client) return { ...activity, blockedReason: this.source.blockedReason ?? SEC_UNCONFIGURED };
    }
    if (row.state === 'running' && !this.running.has(row.id)) return { ...activity, state: 'unconfirmed' };
    if (row.state === 'finished' && !row.fixture) {
      const evidence = row.result.verification.evidence;
      const accessed = evidence.status === 'accessed' ? evidence.receipt.url : evidence.status === 'not_retained' ? evidence.url : undefined;
      if (accessed === row.url && row.url === secUrl(row.query.cik, 'companyfacts')) return { ...activity, openSourceUrl: row.url };
    }
    return activity;
  }

  list(scope: Scope) {
    return this.read(scope.conversationId).filter(row => this.belongs(row, scope)).map(row => this.view(row, scope));
  }

  prepare(scope: PreparedScope, query: VerificationQuery) {
    const { inheritedThreadId: _inherited, ...identity } = scope;
    const now = new Date().toISOString();
    const generation = this.generations.get(scope.conversationId) ?? randomUUID();
    this.generations.set(scope.conversationId, generation);
    const row: Record = {
      ...identity, id: randomUUID(), state: 'pending', generation, createdAt: now,
      query, url: secUrl(query.cik, 'companyfacts'), catalogVersion: sourceCatalog.version,
      ...(this.source.fixture && { fixture: true }),
    };
    this.save(scope.conversationId, this.read(scope.conversationId), row);
    return this.view(row, scope);
  }

  decide(scope: Scope, id: string, decision: Decision, approvalDirectory: () => string) {
    const all = this.read(scope.conversationId);
    const row = all.find(item => item.id === id && this.belongs(item, scope));
    requireThat(row, 'PUBLIC_VERIFICATION_NOT_FOUND', '找不到这次公开查证。', 404);
    if (row.state !== 'pending') {
      requireThat(row.decision === decision, 'PUBLIC_VERIFICATION_DECIDED', '此查证已有决定。', 409);
      return this.view(row, scope);
    }
    requireThat(this.previewIsCurrent(row, scope), 'PUBLIC_VERIFICATION_EXPIRED', '这次查证预览已失效。请重新预览。', 409);
    const decided = { ...row, decision, decidedAt: new Date().toISOString() };
    if (decision !== 'approve') {
      const finished = { ...decided, state: decision === 'deny' ? 'denied' as const : 'canceled' as const };
      this.save(scope.conversationId, all, finished);
      return this.view(finished, scope);
    }
    requireThat(row.directoryIdentity === approvalDirectory() && row.catalogVersion === sourceCatalog.version &&
      row.url === secUrl(row.query.cik, 'companyfacts') && row.fixture === this.source.fixture,
      'PUBLIC_VERIFICATION_EXPIRED', '查证范围已改变。请重新预览。', 409);
    requireThat(this.source.client, 'SEC_NOT_CONFIGURED', this.source.blockedReason ?? SEC_UNCONFIGURED, 503);
    const started = { ...decided, state: 'running' as const };
    this.save(scope.conversationId, all, started);
    const abort = new AbortController();
    const done = Promise.resolve().then(() => this.run(started, abort.signal)).catch(() => {
      // The persisted approval stays readable as unconfirmed if its result cannot be recorded.
    }).finally(() => this.running.delete(id));
    this.running.set(id, { conversationId: scope.conversationId, abort, done });
    return this.view(started, scope);
  }

  private async run(started: Omit<StoredResult, 'state' | 'result'>, signal: AbortSignal) {
    const { output, asset, noResult } = await verifyPublicFacts(started.query, this.source, signal);
    signal.throwIfAborted();
    let { verification, gaps } = output;
    const { evidence } = verification;
    if (evidence.status === 'accessed') {
      try {
        requireThat(asset, 'PUBLIC_VERIFICATION_SOURCE_UNAVAILABLE', '查证原文缺失。', 503);
        const raw = Buffer.from(asset.base64, 'base64');
        requireThat(createHash('sha256').update(raw).digest('hex') === evidence.receipt.hash,
          'PUBLIC_VERIFICATION_SOURCE_UNAVAILABLE', '查证原文与回执指纹不符。', 503);
        this.writePrivate(this.sourcePath(started.id), raw.toString('utf8'));
        this.sourceBytes(started.id, evidence.receipt.hash);
      } catch {
        const { url, hash, retrievedAt } = evidence.receipt;
        verification = { ...verification, coverage: 'insufficient', records: [], matchedRecords: 0,
          evidence: { status: 'not_retained', url, hash, retrievedAt, reason: '已取得 SEC 原文，未能在本机保存可核对副本。' } };
        gaps = [];
      }
    }
    const status = verification.evidence.status === 'not_retained' ? 'insufficient'
      : verification.evidence.status !== 'accessed' ? 'access_failed'
      : noResult ? 'no_result' : verification.coverage === 'unknown' ? 'insufficient' : verification.coverage;
    this.save(started.conversationId, this.read(started.conversationId), {
      ...started, state: 'finished', result: { status, verification, gaps },
    });
  }

  private sourceBytes(id: string, hash: string) {
    const bytes = this.readPrivate(this.sourcePath(id), VERIFICATION_MAX_BYTES);
    requireThat(createHash('sha256').update(bytes).digest('hex') === hash,
      'PUBLIC_VERIFICATION_SOURCE_UNAVAILABLE', '查证原文与回执指纹不符。', 503);
    return bytes;
  }

  readSource(scope: Scope, id: string) {
    const row = this.read(scope.conversationId).find(item => item.id === id && this.belongs(item, scope));
    requireThat(row?.state === 'finished' && row.result.verification.evidence.status === 'accessed',
      'PUBLIC_VERIFICATION_SOURCE_UNAVAILABLE', '找不到这次查证的已保存原文。', 404);
    const { hash } = row.result.verification.evidence.receipt;
    return { bytes: this.sourceBytes(id, hash), name: `SEC-companyfacts-CIK${row.query.cik}.json` };
  }

  isRunning(conversationId: string) {
    return [...this.running.values()].some(row => row.conversationId === conversationId);
  }

  expirePreviews(conversationId: string) {
    this.generations.delete(conversationId);
  }

  get busy() { return this.running.size > 0; }

  async close() {
    const active = [...this.running.values()];
    for (const row of active) row.abort.abort();
    await Promise.all(active.map(row => row.done));
  }
}
