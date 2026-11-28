import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { requireThat } from '../domain/errors.js';
import type { NativeRequest } from './codex.js';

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
  id: z.string(), changes: z.array(z.object({ path: z.string(), diff: z.string(), kind: z.object({type: z.string(), movePath: z.string().nullish()}) })) }) });
export const nativeAnswer = z.union([
  z.strictObject({ decision: z.enum(['accept', 'decline', 'cancel']) }),
  z.strictObject({ answers: z.record(z.string(), z.string().max(32_000).refine(text => text.trim().length > 0)) }),
]);
// A native file patch can be inspected without interpreting a shell command.
// Only fresh leaves in the private no-project directory have no local input.
function newFilesUnder(cwd: string, files: z.infer<typeof changes>['item']['changes']) {
  try {
    if (!files.length || !lstatSync(cwd).isDirectory()) return false;
    const canonical = realpathSync(cwd);
    return files.every(change => {
      if (change.kind.type !== 'add' || change.kind.movePath || change.path.split(sep).includes('..')) return false;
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
type Prompt =
  | { type: 'input'; questions: z.infer<typeof questions>['questions'] }
  | { type: 'command' | 'file'; description: string; reason?: string | null | undefined; approvalAvailable: boolean; decisions: string[] };
type Pending = { checkFiles?: () => boolean; native: NativeRequest; turnId: string; itemId: string; token: string; prompt: Prompt };

// Owns only requests emitted on the connection that started this turn.
// Native request IDs can repeat on the next connection, including ID zero.
export class TurnControls {
  readonly answeredQuestions: { itemId: string; questions: z.infer<typeof question>[]; answers: Record<string, string> }[] = [];
  private readonly pending = new Map<string | number, Pending>();
  private readonly patches = new Map<string, z.infer<typeof changes>['item']['changes']>();
  private turnId?: string;
  private ended = false;
  private lastInteraction = Date.now();
  private interruptSent = false;

  constructor(private readonly threadId: string, private readonly toolsIsolated: boolean,
    private readonly sendInterrupt: (turnId: string) => Promise<unknown>, private readonly privateCwd?: string, private readonly nativeProfile = false) {}

  started(turnId: string) {
    this.turnId = turnId;
    for (const [id, pending] of this.pending) {
      if (pending.turnId !== turnId) {
        pending.native.respond({ error: { code: -32602, message: 'Wrong turn' } });
        this.pending.delete(id);
      }
    }
  }

  request(native: NativeRequest) {
    const scope = owner.safeParse(native.params);
    if (this.ended || this.interruptSent || !scope.success || scope.data.threadId !== this.threadId ||
        (this.turnId !== undefined && scope.data.turnId !== this.turnId) || this.pending.has(native.id)) {
      native.respond({ error: { code: -32602, message: 'No matching active request' } });
      return;
    }
    let prompt: Prompt | undefined;
    let checkFiles: (() => boolean) | undefined;
    if (native.method === 'item/tool/requestUserInput') {
      const input = questions.safeParse(native.params);
      if (input.success) prompt = { type: 'input', questions: input.data.questions };
    } else if (native.method === 'item/commandExecution/requestApproval') {
      const parsed = command.safeParse(native.params);
      if (parsed.success) {
        const { command, cwd, reason, kind, networkApprovalContext, additionalPermissions, availableDecisions } = parsed.data;
        const description = [kind === 'writeStdin' ? '向现有终端输入' : undefined, command, cwd,
          networkApprovalContext && `${networkApprovalContext.protocol} ${networkApprovalContext.host}`,
          additionalPermissions && JSON.stringify(additionalPermissions, null, 2)].filter(Boolean).join('\n');
        const decisions = (availableDecisions ?? ['accept', 'decline']).filter((value): value is string => value === 'accept' || value === 'decline' || value === 'cancel');
        prompt = { type: 'command', reason, description, decisions,
          approvalAvailable: !!(command || networkApprovalContext) && this.toolsIsolated &&
            (!this.nativeProfile || (!additionalPermissions && !networkApprovalContext &&
              (!parsed.data.environmentId || parsed.data.environmentId === 'local'))) };
      }
    } else if (native.method === 'item/fileChange/requestApproval') {
      const parsed = file.safeParse(native.params);
      if (parsed.success) {
        const { reason, grantRoot, itemId, turnId } = parsed.data;
        const files = this.patches.get(JSON.stringify([turnId, itemId])) ?? [];
        const description = [...files.map(change => [change.path, change.kind.movePath, change.diff].filter(Boolean).join('\n')),
          grantRoot && `授权目录 ${grantRoot}`].filter(Boolean).join('\n');
        if (!this.toolsIsolated && this.privateCwd && !grantRoot) {
          const cwd = this.privateCwd;
          checkFiles = () => newFilesUnder(cwd, files);
        }
        prompt = { type: 'file', reason, description, decisions: ['accept', 'decline', 'cancel'],
          approvalAvailable: files.length > 0 && (this.toolsIsolated && !(this.nativeProfile && grantRoot) || !!checkFiles?.()) };
      }
    }
    if (!prompt) {
      native.respond({ error: { code: -32601, message: 'Unsupported native request' } });
      return;
    }
    this.pending.set(native.id, { native, prompt, turnId: scope.data.turnId, itemId: scope.data.itemId, token: randomUUID(), ...(checkFiles ? { checkFiles } : {}) });
  }

  observe(method: string, params: unknown) {
    if (this.ended) return;
    if (method === 'serverRequest/resolved') {
      const resolved = z.object({ threadId: z.literal(this.threadId), requestId: z.union([z.string(), z.number()]) }).safeParse(params);
      if (resolved.success && this.pending.delete(resolved.data.requestId)) this.lastInteraction = Date.now();
    } else if (method === 'item/fileChange/patchUpdated') {
      const scope = owner.safeParse(params);
      if (!scope.success || scope.data.threadId !== this.threadId ||
          (this.turnId && this.turnId !== scope.data.turnId)) return;
      const { itemId, turnId } = scope.data;
      const patch = owner.extend({ changes: changes.shape.item.shape.changes }).safeParse(params);
      this.patches.set(JSON.stringify([turnId, itemId]), patch.success ? patch.data.changes : []);
      for (const [id, pending] of [...this.pending]) {
        if (pending.turnId === turnId && pending.itemId === itemId && pending.prompt.type === 'file') {
          this.pending.delete(id);
          this.request(pending.native);
        }
      }
    } else if (method === 'item/started') {
      const patch = changes.safeParse(params);
      if (patch.success && patch.data.threadId === this.threadId) {
        this.patches.set(JSON.stringify([patch.data.turnId, patch.data.item.id]), patch.data.item.changes);
      }
    }
  }

  hasPendingApproval() {
    return !this.ended && !this.interruptSent && !!this.turnId &&
      [...this.pending.values()].some(request => request.turnId === this.turnId && request.prompt.type !== 'input');
  }

  remainingWait(started: number, timeout: number) {
    if (this.pending.size && !this.interruptSent) return timeout;
    return Math.max(0, Math.max(started, this.lastInteraction) + timeout - Date.now());
  }

  acceptsTools(turnId: string) { return !this.ended && !this.interruptSent && this.turnId === turnId; }

  stop() { this.ended = true; this.pending.clear(); this.patches.clear(); }

  detail(): { activeTurnId?: string; interrupting?: boolean; request?: Prompt & { token: string } } {
    if (this.ended || !this.turnId) return {};
    const pending = this.pending.values().next().value;
    return { activeTurnId: this.turnId, interrupting: this.interruptSent,
      ...(pending && !this.interruptSent ? { request: { token: pending.token, ...pending.prompt } } : {}) };
  }

  answer(token: string, answer: Answer) {
    const pending = [...this.pending.values()].find(request => request.token === token);
    requireThat(!this.ended && !this.interruptSent && pending && pending.turnId === this.turnId,
      'CODEX_REQUEST_EXPIRED', '该原生请求已结束或不属于当前回合。', 409);
    const { native, prompt } = pending;
    let result: object;
    if (prompt.type === 'input') {
      requireThat('answers' in answer && Object.keys(answer.answers).length === prompt.questions.length &&
        prompt.questions.every(q => Object.hasOwn(answer.answers, q.id) &&
          (!q.options?.length || q.isOther || q.options.some(option => option.label === answer.answers[q.id]))),
        'CODEX_INPUT_INVALID', '请按原问题填写每一项回答。', 400);
      this.answeredQuestions.push({ itemId: pending.itemId, questions: prompt.questions, answers: answer.answers });
      result = { answers: Object.fromEntries(Object.entries(answer.answers).map(([id, text]) => [id, { answers: [text] }])) };
    } else {
      requireThat('decision' in answer && prompt.decisions.includes(answer.decision), 'CODEX_APPROVAL_INVALID', '请选择批准或拒绝。', 400);
      requireThat(answer.decision !== 'accept' || (prompt.approvalAvailable && (!pending.checkFiles || pending.checkFiles())),
        'CODEX_TOOL_CONTEXT_BLOCKED', '尚未核验工具可访问的材料范围，无法批准。', 403);
      if (answer.decision === 'cancel') this.interruptSent = true;
      result = { decision: answer.decision };
    }
    this.lastInteraction = Date.now();
    this.pending.delete(native.id);
    native.respond({ result });
  }

  async interrupt(turnId: string) {
    requireThat(!this.ended && !this.interruptSent && this.turnId === turnId,
      'CODEX_TURN_UNKNOWN', '此回合已结束或正在中断。', 409);
    this.interruptSent = true;
    this.lastInteraction = Date.now();
    try { await this.sendInterrupt(turnId); } catch (error) { this.interruptSent = false; throw error; }
  }
}
