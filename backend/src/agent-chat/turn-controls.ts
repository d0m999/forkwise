import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { requireThat } from '../domain/errors.js';
import { nativeRequestId, type NativeRequest } from './codex.js';
import { questionFingerprint } from './tool-activity.js';

const owner = z.object({ threadId: z.string(), turnId: z.string(), itemId: z.string() });
const question = z.object({
  id: z.string().min(1), header: z.string(), question: z.string(), isSecret: z.boolean().default(false),
  isOther: z.boolean().default(false), options: z.array(z.object({ label: z.string(), description: z.string() })).nullish(),
});
const questions = owner.extend({ questions: z.array(question).min(1).refine(values =>
  new Set(values.map(value => value.id)).size === values.length) });
const command = owner.extend({ command: z.string().nullish(), cwd: z.string().nullish(), reason: z.string().nullish(),
  environmentId: z.string().nullish(), availableDecisions: z.array(z.unknown()).nullish(), additionalPermissions: z.record(z.string(), z.unknown()).nullish(),
  kind: z.string().optional(), networkApprovalContext: z.object({ host: z.string(), protocol: z.string() }).nullish() });
const file = owner.extend({ reason: z.string().nullish(), grantRoot: z.string().nullish() });
const changes = z.object({ threadId: z.string(), turnId: z.string(), item: z.object({ type: z.literal('fileChange'),
  id: z.string(), changes: z.array(z.object({ path: z.string(), diff: z.string(),
    kind: z.object({ type: z.string(), move_path: z.string().nullish(), movePath: z.string().nullish() }) })) }) });
type FileChanges = z.infer<typeof changes>['item']['changes'];
const decision = z.enum(['accept', 'decline', 'cancel']);
type Decision = z.infer<typeof decision>;
export const nativeAnswer = z.union([
  z.strictObject({ decision }),
  z.strictObject({ answers: z.record(z.string(), z.string().max(32_000).refine(text => text.trim().length > 0)) }),
]);
// A native file patch can be inspected without interpreting a shell command.
// Only fresh leaves in the private no-project directory have no local input.
function newFilesUnder(cwd: string, files: FileChanges) {
  try {
    if (!files.length || !lstatSync(cwd).isDirectory()) return false;
    const canonical = realpathSync(cwd);
    return files.every(change => {
      if (change.kind.type !== 'add' || change.kind.move_path != null || change.kind.movePath != null ||
          change.path.split(sep).includes('..')) return false;
      const requested = resolve(cwd, change.path);
      const local = [cwd, canonical].map(root => relative(root, requested))
        .find(path => path && !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep));
      if (!local) return false;
      const path = resolve(canonical, local);
      if (lstatSync(path, { throwIfNoEntry: false })) return false;
      // The intermediate directories may themselves be created by this patch.
      let parent = dirname(path);
      while (parent !== canonical) {
        const info = lstatSync(parent, { throwIfNoEntry: false });
        if (info && !info.isDirectory()) return false;
        parent = dirname(parent);
      }
      return true;
    });
  } catch { return false; }
}

type Answer = z.infer<typeof nativeAnswer>;
type InputPrompt = { type: 'input'; questions: z.infer<typeof questions>['questions'] };
type InputActivity = { turnId: string; itemId: string; questions: Pick<z.infer<typeof question>, 'header' | 'question'>[];
  questionFingerprint: string; state: 'waiting' | 'sent' | 'resolved' | 'conflict' };
const approvalIdentity = owner.extend({
  id: z.uuid(), requestId: nativeRequestId, type: z.enum(['command', 'file']),
  afterItemId: z.string().optional(), nativeOrder: z.int().positive().optional(),
});
type ApprovalScope = z.infer<typeof approvalIdentity> & { description: string; reason?: string | null | undefined; details: {
  cwd: { path: string; source: 'operation' | 'turn' } | null;
  verifiedScope: 'isolated-tool' | 'private-new-files' | null;
  requestedScope?: string;
  terminalInput?: true;
  filePreview?: true;
} };
export const approvalReceipt = z.discriminatedUnion('state', [
  approvalIdentity.extend({ state: z.literal('confirmed'), decision }),
  approvalIdentity.extend({ state: z.enum(['resolved', 'unconfirmed']) }),
]);
export type ApprovalReceipt = z.infer<typeof approvalReceipt>;
type ApprovalPrompt = ApprovalScope & { approvalAvailable: boolean; decisions: Decision[] };
export type ApprovalCard = ApprovalReceipt | (ApprovalPrompt & { state: 'pending'; token: string }) |
  (ApprovalScope & { state: 'submitting' });
type Pending = { checkFiles?: (() => boolean) | undefined; native: NativeRequest; turnId: string; itemId: string; token: string;
  prompt: InputPrompt | ApprovalPrompt; fileRequest?: z.infer<typeof file>; sent?: Decision };

// Owns only requests emitted on the connection that started this turn.
// Native request IDs can repeat on the next connection, including ID zero.
export class TurnControls {
  readonly answeredQuestions: { itemId: string; questions: z.infer<typeof question>[]; answers: Record<string, string> }[] = [];
  private readonly pending = new Map<string | number, Pending>();
  private readonly seen = new Set<string | number>();
  private readonly approvals = new Map<string, ApprovalCard>();
  private readonly inputs = new Map<string, InputActivity>();
  private readonly patches = new Map<string, { files: FileChanges; verified: boolean }>();
  private cancellation: { request: Pending; resolved: boolean } | undefined;
  private turnId?: string;
  private ended = false;
  private lastInteraction = Date.now();
  private interruptSent = false;

  constructor(private readonly threadId: string, private readonly toolsIsolated: boolean,
    private readonly sendInterrupt: (turnId: string) => Promise<unknown>,
    private readonly directories: { turn?: string | undefined; privateChat?: string | undefined } = {},
    private readonly saveApproval: (receipt: ApprovalReceipt) => void = () => {}) {}

  started(turnId: string) {
    this.turnId = turnId;
    for (const [id, pending] of this.pending) {
      if (pending.turnId !== turnId) {
        pending.native.respond({ error: { code: -32602, message: 'Wrong turn' } });
        this.pending.delete(id);
        this.seen.delete(id);
      }
    }
    for (const [id, card] of this.approvals) {
      if (card.turnId !== turnId) this.approvals.delete(id);
      else if (card.state !== 'pending' && card.state !== 'submitting') this.saveApproval(card);
    }
    for (const [id, input] of this.inputs) {
      if (input.turnId !== turnId) this.inputs.delete(id);
    }
  }

  request(native: NativeRequest) {
    // A reply to a duplicate ID would itself resolve the original RPC.
    if (this.seen.has(native.id)) return;
    const scope = owner.safeParse(native.params);
    if (this.ended || this.interruptSent || !scope.success || scope.data.threadId !== this.threadId ||
        (this.turnId !== undefined && scope.data.turnId !== this.turnId)) {
      native.respond({ error: { code: -32602, message: 'No matching active request' } });
      return;
    }
    let prompt: InputPrompt | ApprovalPrompt | undefined;
    let checkFiles: (() => boolean) | undefined;
    let fileRequest: z.infer<typeof file> | undefined;
    const identity = { ...scope.data, requestId: native.id, id: randomUUID() };
    if (native.method === 'item/tool/requestUserInput') {
      const input = questions.safeParse(native.params);
      if (input.success) prompt = { type: 'input', questions: input.data.questions };
    } else if (native.method === 'item/commandExecution/requestApproval') {
      const parsed = command.safeParse(native.params);
      if (parsed.success) {
        const { command, cwd, reason, kind, environmentId, networkApprovalContext, additionalPermissions, availableDecisions } = parsed.data;
        const requestedScope = [
          environmentId && environmentId !== 'local' && `执行环境 ${environmentId}`,
          networkApprovalContext && `网络目标 ${networkApprovalContext.protocol} ${networkApprovalContext.host}`,
          additionalPermissions && `额外权限\n${JSON.stringify(additionalPermissions, null, 2)}`,
        ].filter(Boolean).join('\n');
        const decisions = (availableDecisions ?? ['accept', 'cancel']).filter((value): value is Decision => decision.safeParse(value).success);
        const approvalAvailable = this.toolsIsolated && !!command && !networkApprovalContext && !additionalPermissions &&
          (!environmentId || environmentId === 'local') && (kind === undefined || kind === 'command' || kind === 'humanCommand');
        prompt = { ...identity, type: 'command', reason, description: command ?? '', decisions, approvalAvailable, details: {
          cwd: cwd ? { path: cwd, source: 'operation' } : null,
          verifiedScope: approvalAvailable ? 'isolated-tool' : null,
          ...(requestedScope ? { requestedScope } : {}),
          ...(kind === 'writeStdin' ? { terminalInput: true } : {}),
        } };
      }
    } else if (native.method === 'item/fileChange/requestApproval') {
      const parsed = file.safeParse(native.params);
      if (parsed.success) {
        fileRequest = parsed.data;
        ({ prompt, checkFiles } = this.fileApproval(identity, fileRequest));
      }
    }
    if (!prompt) {
      native.respond({ error: { code: -32601, message: 'Unsupported native request' } });
      return;
    }
    const inputKey = JSON.stringify([scope.data.turnId, scope.data.itemId]);
    const existingInput = prompt.type === 'input' ? this.inputs.get(inputKey) : undefined;
    if (existingInput && prompt.type === 'input') {
      this.seen.add(native.id);
      if (existingInput.questionFingerprint !== questionFingerprint(prompt.questions)) existingInput.state = 'conflict';
      native.respond({ error: { code: -32602, message: 'Input item already has a request' } });
      return;
    }
    const token = randomUUID();
    this.seen.add(native.id);
    this.pending.set(native.id, { native, prompt, turnId: scope.data.turnId, itemId: scope.data.itemId, token, checkFiles, ...(fileRequest ? { fileRequest } : {}) });
    if (prompt.type === 'input') {
      const { turnId, itemId } = scope.data;
      this.inputs.set(inputKey, { turnId, itemId, state: 'waiting', questionFingerprint: questionFingerprint(prompt.questions),
        questions: prompt.questions.map(({ header, question }) => ({ header, question })) });
      return { turnId, itemId, kind: 'tool' as const };
    } else this.approvals.set(prompt.id, { ...prompt, token, state: 'pending' });
    return { turnId: prompt.turnId, itemId: `approval-${prompt.id}`, kind: 'approval' as const };
  }

  private fileApproval(identity: Pick<ApprovalPrompt, 'id' | 'requestId' | 'threadId' | 'turnId' | 'itemId'>,
    { reason, grantRoot, turnId, itemId }: z.infer<typeof file>): { prompt: ApprovalPrompt; checkFiles?: () => boolean } {
    const patch = this.patches.get(JSON.stringify([turnId, itemId]));
    const files = patch?.files ?? [];
    const operations: Record<string, string> = { add: '新增', delete: '删除', update: '修改' };
    const description = files.map(({ path, kind, diff }) => {
      const destination = kind.move_path ?? kind.movePath;
      const operation = operations[kind.type] ?? kind.type;
      return [`${operation} ${path}`, destination != null ? `移动至 ${destination}` : undefined, diff].filter(Boolean).join('\n');
    }).join('\n\n');
    const { turn, privateChat } = this.directories;
    const checkFiles = patch?.verified && !this.toolsIsolated && privateChat && grantRoot == null
      ? () => newFilesUnder(privateChat, files) : undefined;
    const verifiedScope = patch?.verified && files.length > 0 && this.toolsIsolated && grantRoot == null ? 'isolated-tool'
      : checkFiles?.() ? 'private-new-files' : null;
    const prompt: ApprovalPrompt = { ...identity, type: 'file', reason, description, decisions: ['accept', 'decline', 'cancel'],
      approvalAvailable: verifiedScope !== null, details: { cwd: turn ? { path: turn, source: 'turn' } : null, verifiedScope,
        ...(grantRoot != null ? { requestedScope: `授权目录 ${grantRoot}` } : {}),
        ...(patch && !patch.verified ? { filePreview: true } : {}),
      } };
    return { prompt, ...(checkFiles ? { checkFiles } : {}) };
  }

  private settle(pending: Pending, acknowledged: boolean) {
    this.pending.delete(pending.native.id);
    this.lastInteraction = Date.now();
    const { prompt, sent } = pending;
    if (prompt.type === 'input') {
      const input = this.inputs.get(JSON.stringify([pending.turnId, pending.itemId]));
      if (input?.state === 'waiting' && acknowledged) input.state = 'resolved';
      return;
    }
    const { id, threadId, turnId, itemId, requestId, type } = prompt;
    // The live request can contain arguments or patches omitted by native history.
    const identity = { id, threadId, turnId, itemId, requestId, type };
    const receipt: ApprovalReceipt = acknowledged
      ? sent ? { ...identity, state: 'confirmed', decision: sent } : { ...identity, state: 'resolved' }
      : { ...identity, state: 'unconfirmed' };
    this.approvals.set(receipt.id, receipt);
    if (receipt.turnId === this.turnId) this.saveApproval(receipt);
  }

  private updatePatch(turnId: string, itemId: string, files: FileChanges, verified: boolean) {
    const key = JSON.stringify([turnId, itemId]);
    const previous = this.patches.get(key);
    // Streaming previews can precede a hook rewrite. Only item/started carries the actual patch.
    if (previous && isDeepStrictEqual(previous.files, files) && (previous.verified || !verified)) return;
    this.patches.set(key, { files, verified });
    for (const pending of this.pending.values()) {
      if (pending.turnId !== turnId || pending.itemId !== itemId || pending.prompt.type !== 'file' || !pending.fileRequest || pending.sent) continue;
      const { id, requestId, threadId } = pending.prompt;
      const { prompt, checkFiles } = this.fileApproval({ id, requestId, threadId, turnId, itemId }, pending.fileRequest);
      pending.prompt = prompt;
      pending.checkFiles = checkFiles;
      pending.token = randomUUID();
      this.approvals.set(id, { ...prompt, token: pending.token, state: 'pending' });
    }
  }

  private checkApprovalScope(pending: Pending) {
    const { prompt, checkFiles } = pending;
    if (prompt.type === 'input' || !prompt.approvalAvailable) return false;
    if (!checkFiles || checkFiles()) return true;
    pending.prompt = { ...prompt, approvalAvailable: false, details: { ...prompt.details, verifiedScope: null } };
    this.approvals.set(prompt.id, { ...pending.prompt, token: pending.token, state: 'pending' });
    return false;
  }

  approvalCards() {
    for (const pending of this.pending.values()) {
      if (!pending.sent) this.checkApprovalScope(pending);
    }
    return this.turnId ? [...this.approvals.values()].filter(card => card.turnId === this.turnId) : [];
  }

  inputActivities() {
    return this.turnId ? [...this.inputs.values()] : [];
  }

  observe(method: string, params: unknown) {
    if (method === 'serverRequest/resolved') {
      const resolved = z.object({ threadId: z.literal(this.threadId), requestId: nativeRequestId }).safeParse(params);
      if (!resolved.success) return;
      const pending = this.pending.get(resolved.data.requestId);
      if (pending && this.cancellation?.request === pending) {
        // Native can close a managed-network callback without using our reply.
        this.cancellation.resolved = true;
        this.pending.delete(pending.native.id);
        this.lastInteraction = Date.now();
      } else if (pending && !this.ended) this.settle(pending, true);
      return;
    }
    if (this.ended) return;
    if (method === 'item/fileChange/patchUpdated') {
      const scope = owner.safeParse(params);
      if (!scope.success || scope.data.threadId !== this.threadId ||
          (this.turnId && this.turnId !== scope.data.turnId)) return;
      const { itemId, turnId } = scope.data;
      const patch = owner.extend({ changes: changes.shape.item.shape.changes }).safeParse(params);
      this.updatePatch(turnId, itemId, patch.success ? patch.data.changes : [], false);
    } else if (method === 'item/started') {
      const patch = changes.safeParse(params);
      if (patch.success && patch.data.threadId === this.threadId && (!this.turnId || this.turnId === patch.data.turnId)) {
        this.updatePatch(patch.data.turnId, patch.data.item.id, patch.data.item.changes, true);
      }
    }
  }

  hasPendingApproval() {
    return !this.ended && !!this.turnId &&
      [...this.pending.values()].some(request => request.turnId === this.turnId && request.prompt.type !== 'input');
  }

  remainingWait(started: number, timeout: number) {
    if (!this.interruptSent && [...this.pending.values()].some(request => !request.sent)) return timeout;
    return Math.max(0, Math.max(started, this.lastInteraction) + timeout - Date.now());
  }

  acceptsTools(turnId: string) { return !this.ended && !this.interruptSent && this.turnId === turnId; }

  stop() {
    this.ended = true;
    for (const pending of this.pending.values()) {
      if (this.cancellation?.request !== pending) this.settle(pending, false);
    }
    this.patches.clear();
  }

  finishCancellation(turnId: string, interrupted: boolean) {
    const cancellation = this.cancellation;
    if (!cancellation || cancellation.request.turnId !== turnId) return;
    this.cancellation = undefined;
    this.settle(cancellation.request, cancellation.resolved && interrupted);
  }

  detail(): { activeTurnId?: string; interrupting?: boolean; request?: (InputPrompt & { token: string }) | Extract<ApprovalCard, { state: 'pending' }> } {
    if (this.ended || !this.turnId) return {};
    const pending = [...this.pending.values()].find(request => !request.sent);
    if (!pending || this.interruptSent) return { activeTurnId: this.turnId, interrupting: this.interruptSent };
    const { token, prompt } = pending;
    return { activeTurnId: this.turnId, interrupting: false,
      request: prompt.type === 'input' ? { ...prompt, token } : { ...prompt, token, state: 'pending' } };
  }

  answer(token: string, answer: Answer) {
    const pending = [...this.pending.values()].find(request => request.token === token);
    requireThat(!this.ended && !this.interruptSent && pending && !pending.sent && pending.turnId === this.turnId,
      'CODEX_REQUEST_EXPIRED', '该原生请求已结束或不属于当前回合。', 409);
    const { native, prompt } = pending;
    if (prompt.type === 'input') {
      requireThat('answers' in answer && Object.keys(answer.answers).length === prompt.questions.length &&
        prompt.questions.every(q => Object.hasOwn(answer.answers, q.id) &&
          (!q.options?.length || q.isOther || q.options.some(option => option.label === answer.answers[q.id]))),
        'CODEX_INPUT_INVALID', '请按原问题填写每一项回答。', 400);
      const result = { answers: Object.fromEntries(Object.entries(answer.answers).map(([id, text]) => [id, { answers: [text] }])) };
      this.pending.delete(native.id);
      requireThat(native.respond({ result }), 'CODEX_UNAVAILABLE', '原生连接已结束，未能发送工具回答。', 503);
      const input = this.inputs.get(JSON.stringify([pending.turnId, pending.itemId]));
      if (input?.state === 'waiting') input.state = 'sent';
      this.answeredQuestions.push({ itemId: pending.itemId, questions: prompt.questions, answers: answer.answers });
    } else {
      requireThat('decision' in answer && prompt.decisions.includes(answer.decision), 'CODEX_APPROVAL_INVALID', '原生请求不支持此决定。', 400);
      requireThat(answer.decision !== 'accept' || this.checkApprovalScope(pending),
        'CODEX_TOOL_CONTEXT_BLOCKED', '尚未核验工具可访问的材料范围，无法批准。', 403);
      const { approvalAvailable, decisions, ...scope } = prompt;
      pending.sent = answer.decision;
      this.approvals.set(prompt.id, { ...scope, state: 'submitting' });
      if (!native.respond({ result: { decision: answer.decision } })) {
        this.settle(pending, false);
        requireThat(false, 'CODEX_UNAVAILABLE', '原生连接已结束，未能发送审批决定。', 503);
      }
      if (answer.decision === 'cancel') {
        this.cancellation = { request: pending, resolved: false };
        this.interruptSent = true;
      }
    }
    this.lastInteraction = Date.now();
  }

  async interrupt(turnId: string) {
    requireThat(!this.ended && !this.interruptSent && this.turnId === turnId,
      'CODEX_TURN_UNKNOWN', '此回合已结束或正在中断。', 409);
    requireThat(!this.hasPendingApproval(), 'CODEX_TURN_ACTIVE', '请先处理待批准请求。', 409);
    this.interruptSent = true;
    this.lastInteraction = Date.now();
    try { await this.sendInterrupt(turnId); } catch (error) { this.interruptSent = false; throw error; }
  }
}
