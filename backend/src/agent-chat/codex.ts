import { nativeProjectRolloutVersion } from './native-project-rollout.js';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { DomainError } from '../domain/errors.js';
import { codexProxyEnvironment } from './mac-proxy.js';

const codexName = '见岔（Forkwise）';
export const codexChatModel = 'gpt-6-luna';
export const chatModelName = z.enum([codexChatModel, 'gpt-6.1-terra']);
export type ChatModel = z.infer<typeof chatModelName>;
export const nativeRequestId = z.union([z.int(), z.string()]);
export type NativeRequest = { id: z.infer<typeof nativeRequestId>; method: string; params: unknown;
  respond: (response: { result: object } | { error: { code: number; message: string } }) => boolean };
export type QualifiedCodexEnvironment = { home: string; token: string };
// Native delegation can select a different model for a child agent.
export const codexModelArgs = ['-c', 'agents.enabled=false', '-c', 'features.multi_agent_v2=false'] as const;
const projectPlanProfileName = 'forkwise-native-project';
export const nativeProjectApprovalPolicy = z.enum(['on-request', 'never']);
export type NativeProjectApprovalPolicy = z.infer<typeof nativeProjectApprovalPolicy>;
export const nativeProjectPlanSettings = {
  modelProvider: 'openai', permissions: projectPlanProfileName, approvalPolicy: 'on-request', approvalsReviewer: 'user',
} as const;
export const codexStorageEnvironment = ['CODEX_HOME', 'CODEX_SQLITE_HOME'] as const;
const accountResult = z.object({ account: z.object({ type: z.string().min(1) }).nullable() });
export const reasoningEffort = z.string().min(1);
const modelListResult = z.object({
  data: z.array(z.object({
    model: z.string(), hidden: z.boolean(), displayName: z.string().optional(), description: z.string().optional(),
    supportedReasoningEfforts: z.array(z.object({ reasoningEffort, description: z.string() })).default([]),
    defaultReasoningEffort: reasoningEffort.default('medium'),
  })),
  nextCursor: z.string().nullish(),
});

const rpcMessage = z.object({
  id: nativeRequestId.optional(),
  result: z.unknown().optional(),
  error: z.unknown().optional(),
  method: z.string().optional(),
  params: z.unknown().optional(),
});

const nativeWriterBusy = z.object({
  code: z.literal(-32600), message: z.string().regex(/^thread [0-9a-f-]{36} already has an active writer[.!]?$/u),
});
const rpcError = (error?: unknown) => nativeWriterBusy.safeParse(error).success
  ? new DomainError('CODEX_TURN_ACTIVE', '另一端正在使用这段原生 Codex 会话。请结束该端的会话，再回见岔继续。', 409)
  : new DomainError('CODEX_UNAVAILABLE', '无法连接本机 Codex，请检查安装及网络后重试。', 503);
const turnStartRejection = z.object({ code: z.literal(-32600), message: z.string(),
  data: z.object({ reason: z.literal('serverShuttingDown') }).optional(),
});

function turnStartError(error: unknown, params: object) {
  // Codex 0.174 also uses -32600 after invoking start_or_steer_turn. Only
  // the loaded-thread lookup and explicit shutdown admission error prove rejection.
  const rejection = turnStartRejection.safeParse(error).data;
  if (rejection && 'threadId' in params && rejection.data === undefined &&
      rejection.message === `thread not found: ${params.threadId}`)
    return new DomainError('CODEX_DISPATCH_NOT_STARTED', '本机 Codex 未找到已恢复的原生会话，本轮未发送。请重试。', 503);
  if (rejection?.data?.reason === 'serverShuttingDown' && rejection.message === 'Server is draining; retry after reconnecting')
    return new DomainError('CODEX_DISPATCH_NOT_STARTED', '本机 Codex 正在关闭，本轮未发送。请重连后重试。', 503);
  return rpcError(error);
}

const rpcTimeout = () => new DomainError('CODEX_TIMEOUT', '本机 Codex 等待超时。请先重新读取原生会话，再决定是否重发。', 503);

async function listChatModels(list: (params: object) => Promise<unknown>, wanted: readonly ChatModel[]) {
  const models = new Map<ChatModel, z.infer<typeof modelListResult>['data'][number]>();
  let cursor: string | null = null;
  do {
    const result = modelListResult.safeParse(await list({ cursor, limit: 100, includeHidden: false }));
    if (!result.success) throw rpcError();
    for (const name of wanted) {
      const visible = result.data.data.find(model => model.model === name && !model.hidden);
      if (visible) models.set(name, visible);
    }
    cursor = result.data.nextCursor ?? null;
  } while (cursor && models.size < wanted.length);
  return models;
}

export async function findChatModel(list: (params: object) => Promise<unknown>, expected: ChatModel = codexChatModel) {
  return (await listChatModels(list, [expected])).get(expected);
}

export function codexBinary(): string {
  if (process.env.FORKWISE_CODEX_BINARY) return process.env.FORKWISE_CODEX_BINARY;
  const home = homedir();
  const userLauncher = join(home, '.local', 'bin', 'codex');
  const binary = [userLauncher, '/opt/homebrew/bin/codex', '/usr/local/bin/codex'].find(existsSync) ?? 'codex';
  if (process.platform === 'darwin' && binary === userLauncher) {
    // The standalone app-server re-execs itself to read project instructions.
    // Its read-only sandbox can start the installed binary at its resolved path.
    try {
      if (resolve(dirname(binary), readlinkSync(binary)) === join(home, '.codex', 'packages', 'standalone', 'current', 'bin', 'codex'))
        return realpathSync(binary);
    } catch { /* A regular launcher or an installation in transition uses the discovered path. */ }
  }
  return binary;
}

function seatbeltPath(path: string) {
  const prefix = '/System/Volumes/Data';
  if (!path.startsWith(prefix + '/')) return path;
  const canonical = path.slice(prefix.length);
  try {
    const original = statSync(path, { bigint: true });
    const alias = statSync(canonical, { bigint: true });
    return original.dev === alias.dev && original.ino === alias.ino ? canonical : path;
  } catch {
    return path;
  }
}

function containsPath(parent: string, child: string) {
  const fromParent = relative(parent, child);
  return !isAbsolute(fromParent) && fromParent !== '..' && !fromParent.startsWith('..' + sep);
}

export function nativeProjectPlanProfile(dataRoot: string, cwd: string, projectRoots: readonly string[]) {
  if (process.platform !== 'darwin' || !existsSync('/usr/bin/sandbox-exec')) {
    throw new DomainError('CODEX_PROJECT_CONTEXT_BLOCKED', '当前宿主无法隔离 Codex 对项目材料的访问。', 403);
  }
  const data = seatbeltPath(realpathSync.native(dataRoot));
  const chat = seatbeltPath(realpathSync.native(cwd));
  if (containsPath(data, chat)) {
    throw new DomainError('CODEX_PROJECT_CONTEXT_BLOCKED', '请为此项目选择见岔数据目录之外的工作文件夹。', 403);
  }
  // macOS cannot apply Codex's command sandbox inside another restrictive
  // Seatbelt profile. Put the project denies in Codex's one native profile.
  const projectPaths = [...new Set(projectRoots.map(seatbeltPath).filter(path => path !== chat))].sort();
  const denied = [...new Set([data, ...projectPaths.filter(path => !containsPath(path, chat))])].sort();
  const entries = ['":minimal" = "read"', '":workspace_roots" = "read"',
    ...denied.map(path => JSON.stringify(path) + ' = "deny"')];
  return { id: projectPlanProfileName, denied, cwd: chat, projectPaths, args: [
    '-c', 'model_provider="openai"', '-c', 'chatgpt_base_url="https://chatgpt.com/backend-api/"',
    '-c', 'features.hooks=false', '-c', 'features.plugins=false', '-c', 'features.apps=false', '-c', 'web_search="disabled"',
    '-c', `permissions.${projectPlanProfileName}={ filesystem = { ${entries.join(', ')} } }`,
    '-c', `default_permissions=${JSON.stringify(projectPlanProfileName)}`,
  ] };
}

export const nativeProjectRecordedFilesystem = z.strictObject({
  type: z.literal('restricted'),
  entries: z.array(z.strictObject({
    path: z.discriminatedUnion('type', [
      z.strictObject({ type: z.literal('path'), path: z.string().refine(isAbsolute) }),
      z.strictObject({ type: z.literal('special'), value: z.strictObject({ kind: z.enum(['minimal', 'root']) }) }),
    ]),
    access: z.enum(['read', 'deny']),
  })),
});

export function matchesNativeProjectRecordedFilesystem(
  filesystem: z.infer<typeof nativeProjectRecordedFilesystem> | undefined,
  scope: Pick<ReturnType<typeof nativeProjectPlanProfile>, 'cwd' | 'denied'>,
) {
  if (!filesystem) return false;
  const home = process.env.CODEX_HOME ?? join(homedir(), '.codex');
  // Codex serializes resolved helper and memory locations. The per-process
  // helper can already be gone when a new GUI process verifies the tail.
  const resolveKnownPath = (path: string) => {
    try { return seatbeltPath(realpathSync.native(path)); } catch { return seatbeltPath(path); }
  };
  const homePath = resolveKnownPath(home);
  const helperRoot = resolveKnownPath(join(homePath, 'tmp', 'arg0-macos'));
  const memories = resolveKnownPath(join(homePath, 'memories'));
  const denies = new Set<string>();
  const reads = new Set<string>();
  let minimal = false;
  let helper = false;
  for (const { path, access } of filesystem.entries) {
    if (path.type === 'special') {
      if (minimal || path.value.kind !== 'minimal' || access !== 'read') return false;
      minimal = true;
      continue;
    }
    if (normalize(path.path) !== path.path || path.path.includes('*')) return false;
    const absolute = seatbeltPath(path.path);
    if (access === 'deny') {
      if (denies.has(absolute)) return false;
      denies.add(absolute);
      continue;
    }
    if (reads.has(absolute)) return false;
    if (absolute !== scope.cwd && absolute !== memories) {
      if (helper || dirname(absolute) !== helperRoot || !/^codex-arg0[A-Za-z0-9]{6}$/.test(basename(absolute))) return false;
      helper = true;
    }
    reads.add(absolute);
  }
  return minimal && reads.has(scope.cwd) && denies.size === scope.denied.length && scope.denied.every(path => denies.has(path));
}

const integrationConfig = z.record(z.string(), z.object({ enabled: z.boolean().nullish() }));
const projectIntegrations = z.object({ config: z.object({
  features: z.object({ hooks: z.literal(false), plugins: z.literal(false), apps: z.literal(false) }),
  web_search: z.literal('disabled'),
  mcp_servers: integrationConfig.nullish(), plugins: integrationConfig.nullish(),
}) });

export function nativeProjectIntegrationOverrides(result: unknown) {
  const effective = projectIntegrations.safeParse(result);
  const blocked = () => new DomainError('CODEX_PROJECT_CONTEXT_BLOCKED', '无法核验本轮 Codex 的 Apps、搜索、插件、MCP 和脚本设置。', 403);
  if (!effective.success) throw blocked();
  const { config } = effective.data;
  const overrides: string[] = [];
  for (const section of ['mcp_servers', 'plugins'] as const) {
    for (const [name, setting] of Object.entries(config[section] ?? {})) {
      if (setting.enabled === false) continue;
      // Codex interprets dots in a config argument as separators. Reject
      // enabled names that cannot be addressed as one literal path segment.
      if (!/^[\w@-]+$/.test(name)) throw blocked();
      overrides.push('-c', `${section}.${name}.enabled=false`);
    }
  }
  return overrides;
}

// A stock macOS read-only Codex can still read project files without prompting.
// Layer the workbench's own project boundary outside Codex, including escalated
// children. Pass paths as Seatbelt parameters, never interpolate them as code.
export function projectReadBarrier(dataRoot: string, cwd: string, projectRoots: readonly string[]) {
  if (process.platform !== 'darwin' || !existsSync('/usr/bin/sandbox-exec')) {
    throw new DomainError('CODEX_PROJECT_CONTEXT_BLOCKED', '当前宿主无法隔离 Codex 对项目材料的访问。', 403);
  }
  const params = ['-D', 'DATA=' + realpathSync(dataRoot), '-D', 'CHAT=' + realpathSync(cwd)];
  const rules = ['(require-all (subpath (param "DATA")) (require-not (subpath (param "CHAT"))))'];
  for (const [index, root] of projectRoots.entries()) {
    const key = 'PROJECT' + index;
    params.push('-D', key + '=' + root);
    rules.push(`(subpath (param "${key}"))`);
  }
  const profile = `(version 1)(allow default)(deny file-read* file-write* ${rules.join(' ')})`;
  return [...params, '-p', profile];
}

// Check the effective configuration reported for this cwd. Named profiles
// may be edited in place, so the identifier alone is never evidence.
export function restrictedProjectProfile(result: unknown, protectedPaths: readonly string[], selected?: string, exact = false) {
  const config = z.object({ config: z.object({ default_permissions: z.string().min(1).nullish(),
    permissions: z.record(z.string(), z.unknown()) }) }).safeParse(result);
  if (!config.success) return;
  const id = selected ?? config.data.config.default_permissions;
  if (!id || (exact && config.data.config.default_permissions !== id)) return;
  const profile = z.strictObject({ description: z.string().nullish(), filesystem: z.record(z.string(), z.enum(['deny', 'read']).nullable()),
    extends: z.null().optional(), workspace_roots: z.null().optional(), network: z.null().optional(),
    credentials: z.null().optional() }).safeParse(config.data.config.permissions[id]);
  if (!profile.success) return;
  const fs = profile.data.filesystem;
  if (fs[':minimal'] !== 'read' || fs[':workspace_roots'] !== 'read') return;
  const denies: string[] = [];
  for (const [path, access] of Object.entries(fs)) {
    if (path === ':minimal' || path === ':workspace_roots' || (path === 'glob_scan_max_depth' && access === null)) continue;
    if (access !== 'deny' || !isAbsolute(path) || normalize(path) !== path || path.includes('*')) return;
    denies.push(path);
  }
  const protectedMatch = exact ? protectedPaths.length === denies.length && protectedPaths.every(path => denies.includes(path))
    : [...protectedPaths, '/Users', '/Volumes', '/private/tmp', '/private/var/folders'].every(path =>
      denies.some(deny => path === deny || path.startsWith(deny + sep)));
  if (protectedMatch) return { id, denied: denies.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))) };
}

export class CodexConnection {
  requiredProfile?: string;
  deniedRoots?: string[];
  projectPlanScope?: { cwd: string; denied: string[]; projectPaths: string[] };
  private readonly codexHome: string;
  private readonly helpersRoot: string;
  private readonly helpersBefore: string[];
  private helperNames() {
    try { return readdirSync(this.helpersRoot, { withFileTypes: true }).filter(entry =>
      entry.isDirectory() && /^codex-arg0[A-Za-z0-9]{6}$/.test(entry.name)).map(entry => entry.name); } catch { return []; }
  }

  recordedScope() {
    if (!this.requiredProfile || !this.deniedRoots) return;
    const created = this.helperNames().filter(name => !this.helpersBefore.includes(name));
    if (created.length === 1) return { id: this.requiredProfile, denied: this.deniedRoots, helper: join(this.helpersRoot, created[0]!) };
  }
  derivedProfile?: string;
  projectPlanHasInstructionSources = false;
  private nativeProjectWriterVersion = false;
  private readonly closedThreads = new Set<string>();

  get canVerifyNativeProjectPermissions() {
    return this.nativeProjectWriterVersion && !this.stopped;
  }

  canWitnessNativeProjectThread(threadId: string) {
    return this.canVerifyNativeProjectPermissions && !this.closedThreads.has(threadId);
  }

  checkProfile(result: unknown, approvalPolicy: NativeProjectApprovalPolicy = nativeProjectPlanSettings.approvalPolicy) {
    if (!this.requiredProfile && !this.projectBarrier) return;
    const projectPlan = this.projectPlanScope;
    const root = z.string().refine(path => path === this.cwd || path === realpathSync(this.cwd));
    const instructionSources = projectPlan ? z.array(z.string().refine(source => {
      if (!isAbsolute(source)) return false;
      try {
        const path = seatbeltPath(realpathSync.native(source));
        if (projectPlan.denied.some(denied => containsPath(denied, path))) return false;
        if (containsPath(projectPlan.cwd, path)) return true;
        const home = seatbeltPath(realpathSync.native(this.codexHome));
        return dirname(path) === home && ['AGENTS.md', 'AGENTS.override.md'].includes(basename(path));
      } catch {
        return false;
      }
    })) : z.tuple([]);
    const local = z.object({ cwd: root, runtimeWorkspaceRoots: z.tuple([root]),
      instructionSources,
      thread: z.object({ environments: z.tuple([z.object({ environmentId: z.literal('local'), cwd: root,
        runtimeWorkspaceRoots: z.tuple([root]) })]) }) });
    const opened = local.safeParse(result);
    if (!opened.success) {
      throw new DomainError('CODEX_PROJECT_CONTEXT_BLOCKED', '此原生会话包含未经核验的工作环境或指令来源。', 403);
    }
    if (!this.requiredProfile) return;
    const valid = z.object({ approvalPolicy: z.literal(approvalPolicy), approvalsReviewer: z.literal('user'),
      sandbox: z.strictObject({ type: z.literal('readOnly'), networkAccess: z.literal(false) }),
      activePermissionProfile: z.strictObject({ id: z.literal(this.requiredProfile), extends: z.null() }),
      ...(projectPlan ? { modelProvider: z.literal('openai') } : {}) }).safeParse(result);
    if (!valid.success) throw new DomainError('CODEX_PROJECT_CONTEXT_BLOCKED', '原生会话的实际权限与已核验的材料隔离设置不符。', 403);
    this.projectPlanHasInstructionSources = !!projectPlan && opened.data.instructionSources.length > 0;
    if (projectPlan) return { profile: 'project-read-only' as const, cwd: this.cwd, approvalPolicy };
  }

  private readonly child: ChildProcessWithoutNullStreams;
  private readonly exited: Promise<void>;
  onRequest?: (request: NativeRequest) => void;
  private sequence = 0;
  private stopped = false;
  private readonly pending = new Map<number, {
    accept: (value: unknown) => void;
    reject: (error: Error) => void;
    rejectResponse: (error: unknown) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();

  constructor(
    private readonly cwd: string,
    private onEvent: (method: string, params: unknown) => void,
    onClose: () => void,
    private readonly projectBarrier?: string[],
    modelArgs: readonly string[] = [],
    cardTools?: { args: string[]; token: string },
    qualified?: QualifiedCodexEnvironment,
  ) {
    const proxy = qualified ? process.env : codexProxyEnvironment();
    // Codex loads its own login and configuration. Workbench credentials
    // and unrelated provider keys stay outside the child environment.
    const env: NodeJS.ProcessEnv = {};
    for (const key of ['PATH', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', ...(qualified ? [] : [
      'HOME', 'TMPDIR', ...codexStorageEnvironment,
      'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy'])]) {
      if (proxy[key] !== undefined) env[key] = proxy[key];
    }
    if (qualified) Object.assign(env, { HOME: qualified.home, CODEX_HOME: qualified.home, CODEX_SQLITE_HOME: qualified.home,
      TMPDIR: qualified.home, FORKWISE_NATIVE_RELAY_TOKEN: qualified.token, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' });
    this.codexHome = env.CODEX_HOME ?? join(homedir(), '.codex');
    this.helpersRoot = join(this.codexHome, 'tmp', 'arg0-macos');
    this.helpersBefore = this.helperNames();
    if (cardTools) env.FORKWISE_TURN_CARD_TOKEN = cardTools.token;
    const binary = codexBinary();
    const command = projectBarrier ? '/usr/bin/sandbox-exec' : binary;
    const args = projectBarrier ? [...projectBarrier, binary] : [];
    this.child = spawn(command, [...args, 'app-server', '--listen', 'stdio://', ...codexModelArgs, ...modelArgs, ...(cardTools?.args ?? [])], {
      cwd: qualified?.home ?? cwd, env, stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child.stderr.resume();
    this.child.stdin.on('error', () => this.rejectPending(rpcError()));
    this.child.on('error', () => this.rejectPending(rpcError()));
    this.exited = new Promise(resolve => this.child.once('close', () => {
      this.stopped = true;
      this.rejectPending(rpcError());
      onClose();
      resolve();
    }));
    createInterface({ input: this.child.stdout, crlfDelay: Infinity }).on('line', line => {
      let raw: unknown;
      try { raw = JSON.parse(line); } catch { return; }
      const parsed = rpcMessage.safeParse(raw);
      if (!parsed.success) return;
      const { id, method, params, result, error } = parsed.data;
      if (method && id !== undefined) {
        const respond: NativeRequest['respond'] = response => this.write({ id, ...response });
        if (this.onRequest) this.onRequest({ id, method, params, respond });
        else respond({ error: { code: -32601, message: 'This connection has no interactive turn.' } });
        return;
      }
      if (method) {
        if (method === 'thread/closed') {
          const closed = z.object({ threadId: z.string() }).safeParse(params).data;
          if (closed) this.closedThreads.add(closed.threadId);
        }
        this.onEvent(method, params);
        return;
      }
      if (typeof id !== 'number') return;
      const request = this.pending.get(id);
      if (!request) return;
      this.pending.delete(id);
      clearTimeout(request.timer);
      if (error !== undefined) request.rejectResponse(error);
      else request.accept(result);
    });
  }

  private rejectPending(error: Error) {
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
  }

  private write(message: object) {
    if (this.stopped || !this.child.stdin.writable || this.child.stdin.destroyed) return false;
    // Node's return value indicates backpressure, not whether it queued the frame.
    this.child.stdin.write(JSON.stringify(message) + '\n');
    return true;
  }

  observe(onEvent: (method: string, params: unknown) => void, onClose: () => void) {
    this.onEvent = onEvent;
    void this.exited.then(onClose);
  }

  async initialize(version: string) {
    const result = await this.call('initialize', { clientInfo: { name: 'forkwise', title: codexName, version },
      capabilities: { experimentalApi: true, requiredHumanApproval: true } });
    this.write({ method: 'initialized' });
    const server = z.object({ userAgent: z.string(), platformOs: z.string() }).safeParse(result).data;
    this.nativeProjectWriterVersion = server?.platformOs === 'macos' &&
      server.userAgent.split(' ', 1)[0] === `forkwise/${nativeProjectRolloutVersion}`;
    return result;
  }

  async loggedIn(requireChatGPT = false) {
    const result = accountResult.safeParse(await this.call('account/read', { refreshToken: false }));
    if (!result.success) throw rpcError();
    return requireChatGPT ? result.data.account?.type === 'chatgpt' : result.data.account !== null;
  }

  async availableModels() {
    const models = await listChatModels(params => this.call('model/list', params), chatModelName.options);
    return chatModelName.options.filter(name => models.has(name));
  }

  chatModel(expected: ChatModel = codexChatModel) {
    return findChatModel(params => this.call('model/list', params), expected);
  }

  call(method: string, params: object): Promise<unknown> {
    if (this.stopped || !this.child.stdin.writable || this.child.stdin.destroyed) {
      return Promise.reject(method === 'turn/start'
        ? new DomainError('CODEX_DISPATCH_NOT_STARTED', '本机 Codex 已断开，本轮未发送。请重试。', 503) : rpcError());
    }
    const id = ++this.sequence;
    return new Promise((accept, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(rpcTimeout());
      }, 30_000);
      this.pending.set(id, { accept, reject, timer,
        rejectResponse: error => reject(method === 'turn/start' ? turnStartError(error, params) : rpcError(error)) });
      this.write({ id, method, params });
    });
  }

  async close() {
    if (!this.stopped) this.child.stdin.end();
    const terminate = setTimeout(() => { if (!this.stopped) this.child.kill('SIGTERM'); }, 1500);
    const kill = setTimeout(() => { if (!this.stopped) this.child.kill('SIGKILL'); }, 3000);
    try { await this.exited; } finally { clearTimeout(terminate); clearTimeout(kill); }
  }
}
