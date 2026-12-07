import { installCodexAppServerFixture } from './fixtures/codex-app-server.js';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import fs, { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { CardReader, hashText } from '../src/agent-chat/card-context.js';
import { projectDisclosureMaterial } from '../src/agent-chat/disclosure.js';
import { formatCardReference, formatPdfReference } from '../src/mapping/card-reference.js';
import { CodexConnection } from '../src/agent-chat/codex.js';
import { AgentChat, openAgentChatDirectory, type NativePreviewUpdate } from '../src/agent-chat/chat.js';
import { DomainError } from '../src/domain/errors.js';
import { createWorkspaceApp } from '../src/mapping/http.js';
import { openMapping } from '../src/mapping/storage.js';
import { inspectProjectDirectory } from '../src/mapping/project-directory.js';

const origin = 'http://127.0.0.1:18923';
const endpoint = origin + '/api/agent-chat';
const model = 'gpt-6-luna';
const nativeDefaultModel = 'codex-fixture-model';
const nativeDefault = { model: nativeDefaultModel, hidden: false, isDefault: true };
const availableModels = [
  nativeDefault,
  { model, hidden: false, isDefault: false, defaultReasoningEffort: 'medium',
    supportedReasoningEfforts: [{ reasoningEffort: 'medium', description: '' }, { reasoningEffort: 'high', description: '' }] },
];
type FixtureModel = { model: string; hidden: boolean; isDefault?: boolean };
let root: string;
let directory: string;
let nativeHome: string;
let nativeAccount: string;
let modelSettings: string;
let nativeRequests: string;
let rerouteSignal: string;
let resultSignal: string;
let chats: AgentChat | undefined;
let mapping: ReturnType<typeof openMapping> | undefined;

function setFixtureModels(models: FixtureModel[], behavior: {
  startId?: string;
  inheritedTurn?: boolean;
  recordsDirectory?: string;
  reportedCwd?: string;
  omitResumeCwd?: boolean;
  nextModelPage?: FixtureModel[];
  modelListError?: boolean;
  openedModel?: string;
  reroutedModel?: string;
  completedModel?: string;
  interruptOutcome?: 'interrupted' | 'completed' | 'unconfirmed' | 'interruptError' | 'noReply' | 'interruptedOnClose';
  holdClose?: boolean;
  holdReaderClose?: boolean;
  omitRecordedTurn?: boolean;
  terminalSettings?: 'onResume' | 'onClose' | 'changed' | 'unknown';
  restrictReopenedTerminal?: boolean;
  failModelAfterResume?: boolean;
  holdTurn?: boolean;
  disconnectAfterAcceptedTurn?: boolean;
  preview?: boolean;
  streaming?: boolean;
  contextUsage?: number | null;
  abortBeforeMessage?: 'native' | 'unknownMcpAttribution' | 'missingMarker';
  holdResume?: boolean | 'all';
  holdStartResponse?: boolean;
  loseNativeStartReply?: 'beforeRecord' | 'afterRecord';
  firstNativeBootstrap?: 'textOnly' | 'developerText' | 'worldState' | 'overbroadFilesystem' | 'missingInlineSettings';
  hiddenNativeOutput?: 'reasoning' | 'exec';
  overbroadNativeTurnContext?: boolean;
  nativeStartRejection?: 'missingThread' | 'draining' | 'unrelatedThread';
  omitNativeCompletion?: boolean;
  legacyProjectedCommand?: boolean;
  verifiedNativeWriter?: boolean;
  nativeResumeAppend?: 'hidden' | 'hiddenSettings' | 'settings' | 'missingFilesystemDeny' | 'addedFilesystemRead';
  nativeOpenApprovalMismatch?: boolean;
  nativeTurnPermission?: 'verified' | 'missing' | 'mismatch';
  ownedRolloutTelemetry?: boolean;
  holdPreflight?: boolean;
  holdHistoryRead?: boolean;
  failSecondResultRead?: boolean;
  startReplyAfterReroute?: 'invalid' | 'timeout';
  onlyUnrelatedCompletion?: boolean;
  recordedTurnStatus?: string;
  notifiedTurnStatus?: 'interrupted';
  delayedRecordedTurn?: 'missing' | 'inProgress' | 'projectionOnly' | 'partialFlush' | 'missingThenExtraTurn' | 'hiddenBeforeFlush' | 'hiddenBeforeNotice' | 'hiddenOnClose' | 'foreignCompletionText';
  externalTurnModel?: string;
  failedTurn?: boolean;
  nativeFailureReason?: 'usageLimitExceeded';
  nativeWriterBusy?: boolean;
  invalidPrompt?: boolean;
  rolloutMessages?: 'user' | 'both' | 'legacy' | 'pagedItems' | 'foreignUser' | 'foreignAssistant' | 'duplicateUser';
  requireNoCardTools?: boolean;
  nativeReadPaths?: readonly string[];
  changedNativeInput?: boolean;
  nativeConfigurationUpdate?: 'reasoning' | 'foreignEffort' | 'foreignSetting';
  nativeToolDelta?: 'paired' | 'unpaired' | 'wrongKey' | 'newTool' | 'foreignText' | 'preInputTool' | 'hiddenWorld';
  changedNativeProfile?: boolean;
  unchangedNativeIntegrations?: boolean;
  unchangedNativeHooks?: boolean;
  nativeInstructionSource?: string;
  nativeProjectInstructions?: 'combined' | 'project-combined' | 'wrong-source' | 'foreign-directory' | 'missing-source' | 'different-snapshot';
  answerWithMissingReference?: boolean;
  lifecycleMetadata?: 'native' | 'foreignAttribution' | 'foreignErrorCode';
  firstSessionHeader?: 'native' | 'foreignThread' | 'customInstructions' | 'foreignModelInstructions';
  textRollout?: 'native' | 'foreignRoot' | 'foreignInstructions' | 'foreignMetadata';
  expectedEffort?: string;
  expectedModel?: string;
  plan?: boolean;
  interactive?: 'command' | 'file' | 'input';
  inputRecord?: 'verified' | 'wrongItem' | 'wrongShape' | 'searchUsed' | 'readDisconnect' | 'unansweredReadDisconnect' | 'conflict' | 'equivalent' |
    'approvalFirst' | 'inputFirst' | 'approvalFirstMatching' | 'inputFirstHidden' | 'matchingInputUnmatched' | 'unmatchedInputMatching';
  toolStartBeforeApproval?: boolean;
  retainInterruptedToolItems?: boolean;
  approvalFilePath?: string;
  legacyNamedReadOnly?: boolean;
  commandApproval?: { availableDecisions: string[]; networkApprovalContext?: { host: string; protocol: string } };
  cancelApprovalUnapplied?: boolean;
  omitApprovalNotice?: boolean;
} = {}) {
  writeFileSync(modelSettings, JSON.stringify({ models, ...behavior }), { mode: 0o600 });
}

beforeEach(() => {
  root = mkdtempSync(join(realpathSync(tmpdir()), 'forkwise-agent-chat-'));
  const workspace = join(root, 'workspace');
  mapping = openMapping(workspace);
  directory = openAgentChatDirectory(workspace);
  nativeHome = join(root, 'codex');
  nativeAccount = join(nativeHome, 'native-account.json');
  modelSettings = join(nativeHome, 'fixture-models.json');
  nativeRequests = join(nativeHome, 'fixture-requests');
  rerouteSignal = join(nativeHome, 'fixture-reroute');
  resultSignal = join(nativeHome, 'fixture-result');
  mkdirSync(nativeHome, { mode: 0o700 });
  writeFileSync(nativeAccount, JSON.stringify({ expiresAt: Date.now() + 60_000 }), { mode: 0o600 });
  setFixtureModels(availableModels);
  const executable = join(root, 'codex-test.mjs');
  installCodexAppServerFixture(executable, nativeHome, model);
  vi.stubEnv('FORKWISE_CODEX_BINARY', executable);
  vi.stubEnv('CODEX_HOME', nativeHome);
  vi.stubEnv('ACCESS_TOKEN', 'fixture-token');
  vi.stubEnv('OPENAI_API_KEY', 'fixture-api-key');
});

afterEach(async () => {
  await chats?.close();
  chats = undefined;
  mapping?.close();
  mapping = undefined;
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

function terminalWorkspacePost(chat: AgentChat) {
  const app = createWorkspaceApp(mapping!, origin, () => new Response(''), chat);
  const human = mapping!.access.issue('human', ['*']);
  const headers = { Origin: origin, Authorization: 'Bearer ' + human, 'Content-Type': 'application/json' };
  return (path: string, body: object = {}) => app.request(endpoint + '/conversations' + path, {
    method: 'POST', headers, body: JSON.stringify(body),
  });
}

async function startTerminalConversation() {
  const chat = chats = new AgentChat(directory, 'test');
  const post = terminalWorkspacePost(chat);
  const created = await post('');
  expect(created.status).toBe(201);
  const { id } = await created.json() as { id: string };
  const first = await post(`/${id}/turns`, { text: '见岔首轮合成问题' });
  expect(first.status).toBe(202);
  const initial = await first.json() as { threadId: string; model: string };
  expect(initial).toMatchObject({ threadId: expect.any(String), model });
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  return { chat, id, threadId: initial.threadId, post };
}

it('已接单的第二轮丢失原生连接时，首轮终态不代表第二轮完成', async () => {
  const { chat, id, post } = await startTerminalConversation();
  const first = await chat.get(id);
  expect(first.nativeTurn?.status).toBe('completed');
  setFixtureModels(availableModels, { holdTurn: true, disconnectAfterAcceptedTurn: true });
  const second = await post(`/${id}/turns`, { text: '合成未确认的第二轮' });
  expect(second.status).toBe(202);
  expect(await second.json()).toMatchObject({ busy: true, nativeTurn: { status: 'inProgress' } });
  writeFileSync(resultSignal, '', { mode: 0o600 });
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  expect(await chat.get(id)).toMatchObject({
    nativeTurn: first.nativeTurn, nativeTurnUnconfirmed: true, error: expect.stringContaining('Codex 连接已结束'),
  });
});

type TerminalFrame = { id?: number; result?: unknown; error?: unknown; method?: string; params?: unknown };

async function connectTerminal(response: Response, threadId: string) {
  expect(response.status).toBe(201);
  const { command } = await response.json() as { command: string };
  const socketPath = /^codex --remote 'unix:\/\/([^']+)' resume --model gpt-6-luna '[^']+'$/.exec(command)?.[1];
  expect(command).toContain(`'${threadId}'`);
  expect(socketPath).toBeDefined();
  expect(Buffer.byteLength(socketPath!)).toBeLessThan(104);
  const socketInfo = lstatSync(socketPath!);
  expect(socketInfo.isSocket()).toBe(true);
  expect(socketInfo.mode & 0o777).toBe(0o600);
  const socketDirectory = dirname(socketPath!);
  expect(lstatSync(socketDirectory).mode & 0o777).toBe(0o700);

  const socket = new WebSocket(`ws+unix:${socketPath}:/`, { handshakeTimeout: 3_000 });
  const frames: TerminalFrame[] = [];
  socket.on('message', raw => frames.push(JSON.parse(raw.toString()) as TerminalFrame));
  const disconnected = new Promise<void>(resolve => socket.once('close', () => resolve()));
  await once(socket, 'open');
  let sequence = 0;
  async function waitFor(predicate: (frame: TerminalFrame) => boolean) {
    await expect.poll(() => frames.find(predicate), { timeout: 3_000 }).toBeDefined();
    return frames.find(predicate)!;
  }
  function send(method: string, params: object) {
    const id = ++sequence;
    socket.send(JSON.stringify({ id, method, params }));
    return id;
  }
  async function request(method: string, params: object) {
    const id = send(method, params);
    return waitFor(frame => frame.id === id);
  }
  async function close() {
    socket.close();
    await disconnected;
    await expect.poll(() => existsSync(socketDirectory)).toBe(false);
  }
  expect(await request('initialize', { clientInfo: { name: 'codex-tui', version: 'test' } })).toHaveProperty('result');
  socket.send(JSON.stringify({ method: 'initialized' }));
  return { send, request, waitFor, frames, close, disconnected };
}

// Model an external write to both stores. A native rollback can restore the exact prior rollout bytes.
function changeFixtureHistory(path: string, projection: string | Buffer, restoredRollout?: Buffer) {
  writeFileSync(path, projection);
  if (restoredRollout) writeFileSync(path + 'l', restoredRollout);
  else fs.appendFileSync(path + 'l', JSON.stringify({ type: 'fixture_external_change', projection: JSON.parse(projection.toString()) }) + '\n');
}

it('从空会话发问，并在原生记录变化后只读回看，禁止未核验的发送', async () => {
  chats = new AgentChat(directory, 'test');
  const first = chats.create();
  expect(await chats.get(first.id)).toMatchObject({ threadId: null, busy: false, messages: [] });
  const started = await chats.send(first.id, '第一个合成问题');
  expect(started.threadId).toEqual(expect.any(String));
  const chat = chats;
  await expect.poll(async () => (await chat.get(first.id)).busy).toBe(false);
  const completed = await chats.get(first.id);
  expect(completed).toMatchObject({ threadId: started.threadId, model });
  expect(completed.messages.map(message => message.text)).toEqual(['第一个合成问题', '合成回答']);
  expect(completed.resumeCommand).toContain(started.threadId);
  expect(completed.resumeCommand).toMatch(/--model (?:'gpt-6-luna'|"gpt-6-luna"|gpt-6-luna)(?:\s|$)/);
  expect(completed.resumeCommand).toMatch(/-c (?:'agents\.enabled=false'|"agents\.enabled=false"|agents\.enabled=false)(?:\s|$)/);
  expect(completed.resumeCommand).toMatch(/-c (?:'features\.multi_agent_v2=false'|"features\.multi_agent_v2=false"|features\.multi_agent_v2=false)(?:\s|$)/);

  const path = join(directory, 'no-project', started.threadId + '.json');
  const native = JSON.parse(readFileSync(path, 'utf8'));
  native.turns.push({ id: 'terminal-turn', status: 'completed', items: [
    { id: 'terminal-user', type: 'userMessage', content: [{ type: 'text', text: '未核验材料占位' }] },
    { id: 'terminal-agent', type: 'agentMessage', text: '终端合成回答' },
  ] });
  changeFixtureHistory(path, JSON.stringify(native));
  const returned = await chats.get(first.id);
  expect(returned.messages.map(message => message.text)).toEqual(['第一个合成问题', '合成回答', '未核验材料占位', '终端合成回答']);
  await expect(chats.send(first.id, '继续')).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
  expect(JSON.parse(readFileSync(path, 'utf8')).turns).toHaveLength(2);
  expect(await chats.get(chats.create().id)).toMatchObject({ threadId: null, messages: [] });
});

it('可见的合成问答一致时，仍拦截隐藏内容变化后的原生历史', async () => {
  const first = '第一条合成问题';
  const terminal = '终端合成问题';
  const third = '继续合成提问';
  // Launchers from the earlier acceptance build must not relax this boundary.
  vi.stubEnv('FORKWISE_CODEX_SYNTHETIC_ROUND_TRIP', JSON.stringify([first, terminal, third]));
  const chat = chats = new AgentChat(directory, 'test');
  const { id } = chat.create();
  const { threadId } = await chat.send(id, first);
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  const path = join(directory, 'no-project', threadId + '.json');
  const native = JSON.parse(readFileSync(path, 'utf8'));
  native.turns.push({ id: 'terminal-turn', status: 'completed', items: [
    { id: 'terminal-user', type: 'userMessage', content: [{ type: 'text', text: terminal }] },
    { id: 'terminal-agent', type: 'agentMessage', text: '终端合成回答' },
  ] });
  native.unprojectedContext = '可见消息投影以外的未验证合成占位材料';
  changeFixtureHistory(path, JSON.stringify(native));
  expect((await chat.get(id)).messages.map(message => message.text))
    .toEqual([first, '合成回答', terminal, '终端合成回答']);
  await expect(chat.send(id, third)).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
  expect(JSON.parse(readFileSync(path, 'utf8')).turns).toHaveLength(2);
});

it('从工作台到受控终端再回到工作台，三轮保持同一原生会话和 Luna', async () => {
  const { chat, id, threadId, post } = await startTerminalConversation();
  setFixtureModels(availableModels, { holdTurn: true, expectedEffort: 'medium' });
  const offer = await post(`/${id}/terminal`);
  expect(await offer.clone().json()).toMatchObject({ expiresAt: expect.any(Number) });
  const terminal = await connectTerminal(offer, threadId);
  expect(await terminal.request('account/read', { refreshToken: true })).toMatchObject({
    result: { account: { type: 'chatgpt', email: null } },
  });
  expect(await terminal.request('model/list', { includeHidden: true })).toMatchObject({
    result: { data: [{ model, isDefault: true }], nextCursor: null },
  });
  expect(await terminal.request('thread/resume', {
    threadId, model, cwd: '/tmp/fixture-outside-workspace', runtimeWorkspaceRoots: ['/tmp/fixture-root'],
  })).toMatchObject({ result: { thread: { id: threadId, turns: [{ status: 'completed' }] }, model } });
  const question = '终端第二轮合成问题';
  const second = await terminal.request('turn/start', {
    threadId, model, approvalPolicy: 'on-request', effort: 'medium', input: [{ type: 'text', text: question, textElements: [] }],
  });
  expect(second).toMatchObject({ result: { turn: { id: expect.any(String) } } });
  const secondTurnId = (second.result as { turn: { id: string } }).turn.id;
  const competing = await post(`/${id}/turns`, { text: '终端运行期间的并发问题' });
  expect(competing.status).toBe(409);
  expect(await competing.json()).toMatchObject({ code: 'CODEX_TURN_ACTIVE' });
  writeFileSync(resultSignal, '', { mode: 0o600 });
  const completed = await terminal.waitFor(frame => frame.method === 'turn/completed');
  expect(completed).toMatchObject({ params: { threadId, turn: { id: secondTurnId, status: 'completed', items: [
    { type: 'userMessage', content: [{ text: question }] },
    { type: 'agentMessage', text: '合成回答' },
  ] } } });
  setFixtureModels(availableModels);
  const third = await post(`/${id}/turns`, { text: '见岔第三轮合成问题' });
  expect(third.status).toBe(202);
  await terminal.disconnected;
  expect(await third.json()).toMatchObject({ threadId, model });
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  const result = await chat.get(id);
  expect(result).toMatchObject({ threadId, model });
  expect(result.messages.map(message => message.text)).toEqual([
    '见岔首轮合成问题', '合成回答', question, '合成回答', '见岔第三轮合成问题', '合成回答',
  ]);
}, 15_000);

it('运行中的终端回合收到无正文的启动通知，并能用回合 ID 中断', async () => {
  const { chat, id, threadId, post } = await startTerminalConversation();
  setFixtureModels(availableModels, { holdTurn: true });
  const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
  expect(await terminal.request('thread/resume', { threadId })).toHaveProperty('result');
  const input = [{ type: 'text', text: '应可中断的合成问题' }];
  const start = await terminal.request('turn/start', { threadId, input });
  const started = await terminal.waitFor(frame => frame.method === 'turn/started');
  expect(started.params).toMatchObject({ threadId, turn: { id: expect.any(String), status: 'inProgress', items: [] } });
  const turnId = (started.params as { turn: { id: string } }).turn.id;
  expect(start).toMatchObject({ result: { turn: { id: turnId } } });
  expect(terminal.frames.indexOf(start)).toBeLessThan(terminal.frames.indexOf(started));
  expect(JSON.stringify(terminal.frames)).not.toContain(input[0]!.text);
  expect(await terminal.request('turn/interrupt', { threadId, turnId })).toHaveProperty('result');
  expect(await terminal.waitFor(frame => frame.method === 'turn/completed')).toMatchObject({
    params: { threadId, turn: { id: turnId, status: 'interrupted' } },
  });
  expect(terminal.frames.filter(frame => frame.method === 'turn/started')).toHaveLength(1);
  expect(await chat.get(id)).toMatchObject({ busy: false, error: '此回合已中断。' });
}, 15_000);

it('恢复中的终端占用原生会话，恢复后空闲即可由工作台接管', async () => {
  setFixtureModels(availableModels, { terminalSettings: 'onClose' });
  const { chat, id, threadId, post } = await startTerminalConversation();
  setFixtureModels(availableModels, { terminalSettings: 'onClose', holdResume: true });
  const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
  const previousRequests = readFileSync(nativeRequests, 'utf8').length;
  const resume = terminal.send('thread/resume', { threadId });
  await expect.poll(() => readFileSync(nativeRequests, 'utf8').slice(previousRequests)).toContain('thread/resume\n');
  try {
    const competing = await post(`/${id}/turns`, { text: '恢复期间不会发送的合成问题' });
    expect(competing.status).toBe(409);
    expect(await competing.json()).toMatchObject({ code: 'CODEX_TURN_ACTIVE' });
  } finally {
    writeFileSync(resultSignal, '', { mode: 0o600 });
  }
  expect(await terminal.waitFor(frame => frame.id === resume)).toHaveProperty('result');
  const continued = await post(`/${id}/turns`, { text: '恢复完成后接管的合成问题' });
  expect(continued.status).toBe(202);
  await terminal.disconnected;
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  expect((await chat.get(id)).messages.map(message => message.text)).toEqual([
    '见岔首轮合成问题', '合成回答', '恢复完成后接管的合成问题', '合成回答',
  ]);
}, 15_000);

it.each([{}, { firstSessionHeader: 'native' }, { firstSessionHeader: 'native', rolloutMessages: 'pagedItems' },
  { firstSessionHeader: 'native', rolloutMessages: 'pagedItems', textRollout: 'native', delayedRecordedTurn: 'inProgress' }] as const)(
  '原生首轮历史延迟可见（%j）时，右栏可发送同一会话的第二问', async behavior => {
    setFixtureModels(availableModels, { delayedRecordedTurn: 'missing', ...behavior });
    const { chat, id, threadId, post } = await startTerminalConversation();
    expect((await chat.get(id)).messages.map(message => message.text)).toEqual(['见岔首轮合成问题', '合成回答']);
    setFixtureModels(availableModels);
    const response = await post(`/${id}/turns`, { text: '首轮延迟后的第二问' });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ threadId, model });
    await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  }, 15_000,
);

it.each(['foreignRoot', 'foreignInstructions', 'foreignMetadata'] as const)(
  '原生延迟首轮的 %s 无法归属时，回答可回看，第二问在恢复前被拒绝', async textRollout => {
    setFixtureModels(availableModels, { delayedRecordedTurn: 'inProgress', firstSessionHeader: 'native',
      rolloutMessages: 'pagedItems', textRollout });
    const { chat, id, post } = await startTerminalConversation();
    expect((await chat.get(id)).messages.at(-1)?.text).toBe('合成回答');
    const refused = await post(`/${id}/turns`, { text: '来源待核的第二问' });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
    expect(readFileSync(nativeRequests, 'utf8')).not.toContain('thread/resume');
  }, 15_000,
);

it.each(['foreignThread', 'customInstructions', 'foreignModelInstructions'] as const)('首轮延迟出现来源未核验的创建记录（%s）时，右栏拒绝续发', async firstSessionHeader => {
  setFixtureModels(availableModels, { delayedRecordedTurn: 'missing', firstSessionHeader });
  const { id, post } = await startTerminalConversation();
  const refused = await post(`/${id}/turns`, { text: '未核验创建记录后的第二问' });
  expect(refused.status).toBe(403);
  expect(await refused.json()).toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
}, 15_000);

it.each([
  { delayedRecordedTurn: 'missing' }, { delayedRecordedTurn: 'inProgress' },
  { delayedRecordedTurn: 'projectionOnly' }, { delayedRecordedTurn: 'partialFlush' },
  { delayedRecordedTurn: 'missing', rolloutMessages: 'user' },
  { delayedRecordedTurn: 'missing', rolloutMessages: 'both' },
  { delayedRecordedTurn: 'missing', rolloutMessages: 'legacy' },
  { delayedRecordedTurn: 'missing', rolloutMessages: 'pagedItems' },
  { delayedRecordedTurn: 'missing', lifecycleMetadata: 'native' },
] as const)(
  '原生历史首次读取为 %j 时，终端回合确认后右栏仍可发送', async behavior => {
    setFixtureModels(availableModels, { terminalSettings: 'onClose' });
    const { chat, id, threadId, post } = await startTerminalConversation();
    setFixtureModels(availableModels, behavior);
    const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
    expect(await terminal.request('thread/resume', { threadId })).toHaveProperty('result');
    const question = '原生历史延迟同步的终端问题';
    expect(await terminal.request('turn/start', { threadId, input: [{ type: 'text', text: question }] })).toHaveProperty('result');
    expect(await terminal.waitFor(frame => ['turn/completed', 'error'].includes(frame.method ?? ''))).toMatchObject({
      method: 'turn/completed', params: { threadId, turn: { status: 'completed' } },
    });
    setFixtureModels(availableModels);
    const next = '同步后从右栏发送的合成问题';
    const response = await post(`/${id}/turns`, { text: next });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ threadId, model });
    await terminal.disconnected;
    await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
    expect((await chat.get(id)).messages.map(message => message.text)).toEqual([
      '见岔首轮合成问题', '合成回答', question, '合成回答', next, '合成回答',
    ]);
  }, 15_000,
);

it.each([
  { name: '终端在首条消息落盘前中断后，重开工作台仍可续聊', abortBeforeMessage: 'native' },
  { name: '中断标记附带未经核验的 MCP 归属时拒绝续聊', abortBeforeMessage: 'unknownMcpAttribution' },
] as const)('$name', async ({ abortBeforeMessage }) => {
  setFixtureModels(availableModels, { terminalSettings: 'onClose' });
  const { chat, id, threadId, post } = await startTerminalConversation();
  setFixtureModels(availableModels, { delayedRecordedTurn: 'inProgress', holdTurn: true, abortBeforeMessage });
  const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
  expect(await terminal.request('thread/resume', { threadId })).toHaveProperty('result');
  const start = await terminal.request('turn/start', { threadId, input: [{ type: 'text', text: '落盘前中断的问题' }] });
  const { id: turnId } = (start.result as { turn: { id: string } }).turn;
  expect(await terminal.request('turn/interrupt', { threadId, turnId })).toHaveProperty('result');
  const completion = await terminal.waitFor(frame => ['turn/completed', 'error'].includes(frame.method ?? ''));
  if (abortBeforeMessage === 'unknownMcpAttribution') {
    expect(completion).toMatchObject({ method: 'error' });
    const detail = await chat.get(id);
    const restriction = '原生历史中有见岔无法核实来源的记录，暂无法续发。可在此查看结果。';
    const presentation = { terminal: { turnId, status: 'interrupted' },
      parts: [{ kind: 'terminal', text: '此轮已中断。' }, { kind: 'independent', text: restriction }],
    };
    expect(detail).toMatchObject({ nativeTurn: { id: turnId, status: 'interrupted' }, error: '此轮已中断。' + restriction,
      errorPresentation: presentation });
    await expect(chat.send(id, '来源未知后的合成问题')).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
    const nativePath = join(directory, 'no-project', threadId + '.json');
    const native = JSON.parse(readFileSync(nativePath, 'utf8'));
    const continuationId = randomUUID();
    const answer = '原生终端后来追加的合成回答';
    native.turns.push({ id: continuationId, status: 'completed',
      items: [{ id: randomUUID(), type: 'agentMessage', text: answer }],
    });
    writeFileSync(nativePath, JSON.stringify(native));
    const continued = await chat.get(id);
    expect(continued.messages.some(message => message.text === answer)).toBe(true);
    expect(continued).toMatchObject({ nativeTurn: { id: continuationId, status: 'completed' }, error: detail.error,
      errorPresentation: presentation });
    await expect(chat.send(id, '后来成功后尝试续发')).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
    return;
  }
  expect(completion).toMatchObject({
    method: 'turn/completed', params: { turn: { id: turnId, status: 'interrupted', items: [] } },
  });
  expect(await chat.get(id)).toMatchObject({ busy: false, error: '此回合已中断。' });

  await chat.close();
  setFixtureModels(availableModels);
  const reopened = chats = new AgentChat(directory, 'test');
  await expect(reopened.send(id, '重开工作台后的问题')).resolves.toMatchObject({ threadId });
  await expect.poll(async () => (await reopened.get(id)).busy, { timeout: 10_000 }).toBe(false);
  const history = (await reopened.get(id)).messages;
  expect(history.find(message => message.role === 'turn-status')).toMatchObject({ turnStatus: 'interrupted' });
  expect(history.filter(message => message.role !== 'turn-status').map(message => message.text)).toEqual([
    '见岔首轮合成问题', '合成回答', '重开工作台后的问题', '合成回答',
  ]);
}, 15_000);

it.each([
  { status: 'interrupted', invalidPrompt: false },
  { status: 'failed', invalidPrompt: false },
  { status: 'failed', invalidPrompt: true },
])('原生终态延迟落盘（%j）后，终端收到对应终态且右栏仍可续聊', async ({ status, invalidPrompt }) => {
  setFixtureModels(availableModels, { terminalSettings: 'onClose' });
  const { chat, id, threadId, post } = await startTerminalConversation();
  setFixtureModels(availableModels, { delayedRecordedTurn: 'inProgress', holdTurn: status === 'interrupted', failedTurn: status === 'failed',
    ...(status === 'failed' ? { lifecycleMetadata: 'native', invalidPrompt } : {}) });
  const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
  expect(await terminal.request('thread/resume', { threadId })).toHaveProperty('result');
  const start = await terminal.request('turn/start', { threadId, input: [{ type: 'text', text: '延迟落盘的终态' }] });
  const { id: turnId } = (start.result as { turn: { id: string } }).turn;
  if (status === 'interrupted') expect(await terminal.request('turn/interrupt', { threadId, turnId })).toHaveProperty('result');
  expect(await terminal.waitFor(frame => ['turn/completed', 'error'].includes(frame.method ?? ''))).toMatchObject({
    method: 'turn/completed', params: { turn: { id: turnId, status } },
  });
  const message = status === 'interrupted' ? '此回合已中断。' : '此回合未完成，请检查 Codex、模型和网络后再试。';
  const detail = await chat.get(id);
  expect(detail).toMatchObject({ nativeTurn: { id: turnId, status }, error: message,
    errorPresentation: { terminal: { turnId, status, announcement: message }, parts: [{ kind: 'terminal', text: message }] } });
  expect(JSON.parse(readFileSync(join(directory, 'conversations.json'), 'utf8'))[0].terminalStatusConflict).toBeUndefined();
  setFixtureModels(availableModels);
  expect((await post(`/${id}/turns`, { text: '看到终态后继续' })).status).toBe(202);
  await terminal.disconnected;
}, 15_000);

it.each([
  { delayedRecordedTurn: 'hiddenBeforeFlush' }, { delayedRecordedTurn: 'hiddenBeforeNotice' },
  { delayedRecordedTurn: 'hiddenOnClose' }, { delayedRecordedTurn: 'foreignCompletionText' },
  { delayedRecordedTurn: 'missing', rolloutMessages: 'foreignUser' },
  { delayedRecordedTurn: 'missing', rolloutMessages: 'foreignAssistant' },
  { delayedRecordedTurn: 'missing', rolloutMessages: 'duplicateUser' },
  { delayedRecordedTurn: 'missing', lifecycleMetadata: 'foreignAttribution' },
  { delayedRecordedTurn: 'missing', lifecycleMetadata: 'foreignErrorCode', failedTurn: true },
] as const)('延迟同步期间原生记录增加来源未核验的内容（%j），回看可用且右栏拒绝续发', async behavior => {
  setFixtureModels(availableModels, { terminalSettings: 'onClose' });
  const { chat, id, threadId, post } = await startTerminalConversation();
  const index = join(directory, 'conversations.json');
  const previous = JSON.parse(readFileSync(index, 'utf8'))[0].checkpoint;
  setFixtureModels(availableModels, behavior);
  const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
  expect(await terminal.request('thread/resume', { threadId })).toHaveProperty('result');
  const question = '回读同步期间有额外上下文的终端问题';
  expect(await terminal.request('turn/start', { threadId, input: [{ type: 'text', text: question }] })).toHaveProperty('result');
  const result = await terminal.waitFor(frame => ['turn/completed', 'error'].includes(frame.method ?? ''));
  const detail = await chat.get(id);
  expect(detail.messages.map(message => message.text)).toEqual([
    '见岔首轮合成问题', '合成回答', question, '合成回答',
  ]);
  if ('failedTurn' in behavior) {
    const restriction = '原生历史中有见岔无法核实来源的记录，暂无法续发。可在此查看结果。';
    const turnId = detail.nativeTurn?.id;
    expect(turnId).toBeTruthy();
    expect(detail).toMatchObject({ nativeTurn: { status: 'failed' }, error: '此轮已结束。' + restriction,
      errorPresentation: { terminal: { turnId, status: 'failed' },
        parts: [{ kind: 'terminal', text: '此轮已结束。' }, { kind: 'independent', text: restriction }],
      } });
  }
  const refused = await post(`/${id}/turns`, { text: '未知写入后再发问' });
  expect(refused.status).toBe(403);
  expect(await refused.json()).toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
  expect(result.method).toBe('error');
  expect(JSON.parse(readFileSync(index, 'utf8'))[0].checkpoint).toBe(previous);
  await terminal.disconnected;
}, 15_000);

it.each([
  { externalTurnModel: model },
  { externalTurnModel: nativeDefaultModel },
  { externalTurnModel: model, recordedTurnStatus: 'interrupted' },
])('延迟同步时出现额外原生回合（%j），终端未确认且右栏不能续发', async behavior => {
  const { chat, id, threadId, post } = await startTerminalConversation();
  setFixtureModels(availableModels, { delayedRecordedTurn: 'missingThenExtraTurn', ...behavior });
  const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
  expect(await terminal.request('thread/resume', { threadId })).toHaveProperty('result');
  const question = '补齐后出现额外回合的终端问题';
  const started = await terminal.request('turn/start', { threadId, input: [{ type: 'text', text: question }] });
  const { id: turnId } = (started.result as { turn: { id: string } }).turn;
  expect(await terminal.waitFor(frame => ['turn/completed', 'error'].includes(frame.method ?? ''))).toMatchObject({
    method: 'error', params: { threadId },
  });
  await terminal.disconnected;
  const expectNeutralRestriction = (detail: Awaited<ReturnType<AgentChat['get']>>) => {
    expect(detail.error).toContain('未确认');
    expect(detail.error).toContain('无法核实来源');
    expect(detail.error).toContain('暂无法续发');
    expect(detail.error).not.toMatch(/此轮已(?:完成|中断|结束)/);
    expect(detail).not.toHaveProperty('errorPresentation');
    expect(detail.messages.some(message => message.id === 'turn-status-' + turnId)).toBe(false);
  };
  const hot = await chat.get(id);
  expect(hot.messages.map(message => message.text)).toEqual([
    '见岔首轮合成问题', '合成回答', question, '合成回答', '其他来源的合成回答',
  ]);
  if (behavior.recordedTurnStatus) {
    expectNeutralRestriction(hot);
    const refused = await post(`/${id}/turns`, { text: '额外历史与终态冲突仍在时尝试续发' });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
    expectNeutralRestriction(await chat.get(id));
  }
  await chat.close();
  const reopened = chats = new AgentChat(directory, 'test');
  const cold = await reopened.get(id);
  expect(cold.messages.map(message => message.text)).toContain(question);
  if (behavior.recordedTurnStatus) expectNeutralRestriction(cold);
  const refused = await terminalWorkspacePost(reopened)(`/${id}/turns`, { text: '有额外原生回合时尝试续发' });
  expect(refused.status).toBe(403);
  expect(await refused.json()).toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
  if (behavior.recordedTurnStatus) {
    expectNeutralRestriction(await reopened.get(id));
    const path = join(directory, 'no-project', threadId + '.json');
    const aligned = JSON.parse(readFileSync(path, 'utf8'));
    aligned.turns.find((turn: { id: string }) => turn.id === turnId).status = 'completed';
    writeFileSync(path, JSON.stringify(aligned));
    const repaired = await reopened.get(id);
    expect(repaired.error).toContain('暂无法续发');
    expect(repaired.error).not.toContain('未确认');
    expect((await terminalWorkspacePost(reopened)(`/${id}/turns`, { text: '只有终态对齐时再尝试续发' })).status).toBe(403);
  }
}, 15_000);

it.each([{ omitRecordedTurn: true }, { recordedTurnStatus: 'interrupted' }, { recordedTurnStatus: 'interrupted', failSecondResultRead: true }])(
  '原生历史缺少匹配终态 %j 时，终端收到未确认且检查点不动', async behavior => {
    const { chat, id, threadId, post } = await startTerminalConversation();
    const index = join(directory, 'conversations.json');
    const checkpoint = JSON.parse(readFileSync(index, 'utf8'))[0].checkpoint;
    setFixtureModels(availableModels, behavior);
    const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
    expect(await terminal.request('thread/resume', { threadId })).toHaveProperty('result');
    const input = [{ type: 'text', text: '原生历史未确认的合成问题' }];
    const start = await terminal.request('turn/start', { threadId, input });
    const { id: turnId } = (start.result as { turn: { id: string } }).turn;
    expect(await terminal.waitFor(frame => ['turn/completed', 'error'].includes(frame.method ?? ''))).toMatchObject({
      method: 'error', params: { threadId, turnId },
    });
    expect(JSON.stringify(terminal.frames)).not.toContain(input[0]!.text);
    expect(JSON.parse(readFileSync(index, 'utf8'))[0].checkpoint).toBe(checkpoint);
    const unknown = await chat.get(id);
    expect(unknown.busy).toBe(false);
    if (behavior.failSecondResultRead) expect(unknown.error).toContain('无法连接本机 Codex');
    else expect(unknown.error).toContain('未确认');
    expect(unknown.draftFailureTurnId).toBeUndefined();
    await terminal.disconnected;
    const path = join(directory, 'no-project', threadId + '.json');
    if (behavior.omitRecordedTurn) {
      const history = JSON.parse(readFileSync(path, 'utf8'));
      history.turns.push({ id: turnId, status: 'interrupted', items: [{ id: 'terminal-user', type: 'userMessage', content: input }] });
      changeFixtureHistory(path, JSON.stringify(history));
    }
    const expectConflict = (detail: typeof unknown) => {
      expect(detail.error).toContain('未确认');
      expect(detail.nativeTurn).toBeUndefined();
      expect(detail.messages.some(message => message.id === 'turn-status-' + turnId)).toBe(false);
      expect(detail.messages.map(message => message.text)).toContain(input[0]!.text);
    };
    expectConflict(await chat.get(id));
    expect(JSON.parse(readFileSync(index, 'utf8'))[0].terminalStatusConflict)
      .toEqual({ turnId, notifiedStatus: 'completed' });
    const conflictingHistory = readFileSync(path);
    const alignedHistory = JSON.parse(conflictingHistory.toString('utf8'));
    alignedHistory.turns.at(-1).status = 'completed';
    try {
      writeFileSync(path, JSON.stringify(alignedHistory));
      const resolved = await chat.get(id);
      expect(resolved.nativeTurn).toEqual({ id: turnId, status: 'completed' });
      expect(resolved.error).toBeUndefined();
    } finally {
      writeFileSync(path, conflictingHistory);
    }
    expectConflict(await chat.get(id));
    if (behavior.failSecondResultRead) expect((await chat.get(id)).error).not.toContain('无法连接本机 Codex');
    const keptConflict = await post(`/${id}/turns`, { text: '终态仍冲突时尝试再发' });
    expect(keptConflict.status).toBe(403);
    expect(await keptConflict.json()).toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
    expectConflict(await chat.get(id));
    await chat.close();
    const reader = chats = new AgentChat(directory, 'test');
    expectConflict(await reader.get(id));
    const history = JSON.parse(readFileSync(path, 'utf8'));
    history.turns = [...history.turns.slice(0, 1), { id: turnId, status: 'completed', items: [
      { id: 'terminal-user', type: 'userMessage', content: input },
    ] }];
    changeFixtureHistory(path, JSON.stringify(history));
    const reconciled = await reader.get(id);
    expect(reconciled.messages.map(message => message.text)).toContain(input[0]!.text);
    expect(reconciled.nativeTurn).toEqual({ id: turnId, status: 'completed' });
    expect(reconciled.error).toBeUndefined();
    const refused = await terminalWorkspacePost(reader)(`/${id}/turns`, { text: '原生历史迟到后再次发送' });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
  }, 15_000,
);

it('终端等待原生发送前的历史校验超时，放行校验后也不会发送', async () => {
  const { chat, id, threadId, post } = await startTerminalConversation();
  setFixtureModels(availableModels, { holdPreflight: true });
  const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
  expect(await terminal.request('thread/resume', { threadId })).toHaveProperty('result');
  const previousRequests = readFileSync(nativeRequests, 'utf8').length;
  let expire: (() => void) | undefined;
  const schedule = globalThis.setTimeout;
  const timers = vi.spyOn(globalThis, 'setTimeout').mockImplementation((callback, delay, ...args) => {
    if (delay === 60_000) expire = () => callback(...args);
    return schedule(callback, delay, ...args);
  });
  try {
    const request = terminal.request('turn/start', { threadId, input: [{ type: 'text', text: '超时后不得发送的问题' }] });
    await expect.poll(() => readFileSync(nativeRequests, 'utf8').slice(previousRequests)).toContain('thread/read\n');
    expect(expire).toBeTypeOf('function');
    expire!();
    expect(await request).toHaveProperty('error');
    await terminal.disconnected;
    writeFileSync(resultSignal, '', { mode: 0o600 });
    await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
    expect(readFileSync(nativeRequests, 'utf8').slice(previousRequests)).not.toContain('turn/start\n');
    expect((await chat.get(id)).messages).toHaveLength(2);
  } finally {
    timers.mockRestore();
    writeFileSync(resultSignal, '', { mode: 0o600 });
  }
}, 15_000);

it('即时回读对已检查的字节签名，读取之后的外部追加会阻止下一问', async () => {
  setFixtureModels(availableModels, { terminalSettings: 'onClose' });
  const { chat, id, threadId, post } = await startTerminalConversation();
  const recording = join(directory, 'no-project', threadId + '.jsonl');
  const target = fs.statSync(recording);
  setFixtureModels(availableModels, { holdTurn: true });
  expect((await post(`/${id}/turns`, { text: '收尾时有外部追加的第二问' })).status).toBe(202);
  let appended = false;
  const closeFd = fs.closeSync;
  const close = vi.spyOn(fs, 'closeSync').mockImplementation(fd => {
    const file = fs.fstatSync(fd);
    closeFd(fd);
    if (!appended && file.ino === target.ino && file.dev === target.dev) {
      appended = true;
      fs.appendFileSync(recording, JSON.stringify({ type: 'fixture_external_append' }) + '\n');
    }
  });
  syncBuiltinESMExports();
  try {
    writeFileSync(resultSignal, '', { mode: 0o600 });
    await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  } finally {
    close.mockRestore();
    syncBuiltinESMExports();
  }
  expect(appended).toBe(true);
  const refused = await post(`/${id}/turns`, { text: '追加后的第三问' });
  expect(refused.status).toBe(403);
  expect(await refused.json()).toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
  expect(readFileSync(nativeRequests, 'utf8').split('\n').filter(method => method === 'turn/start')).toHaveLength(2);
}, 15_000);

it('从受控入口之外追加重复设置，仍不能恢复或发送', async () => {
  setFixtureModels(availableModels, { terminalSettings: 'onClose' });
  const { id, threadId, post } = await startTerminalConversation();
  const nativeThreadPath = join(directory, 'no-project', threadId + '.json');
  const recording = nativeThreadPath + 'l';
  const verifiedRecording = readFileSync(recording, 'utf8');
  const repeatedSettings = verifiedRecording.split('\n')[0]!.replace('08:00:00', '08:01:00');
  writeFileSync(recording, verifiedRecording + repeatedSettings + '\n');

  const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
  expect(await terminal.request('thread/resume', { threadId, model })).toHaveProperty('error');
  expect(await terminal.request('turn/start', {
    threadId, model, input: [{ type: 'text', text: '修改记录后的合成问题' }],
  })).toHaveProperty('error');
  const calls = readFileSync(nativeRequests, 'utf8').split('\n');
  expect(calls).not.toContain('thread/resume');
  expect(calls.filter(method => method === 'turn/start')).toHaveLength(1);
  expect(JSON.parse(readFileSync(nativeThreadPath, 'utf8')).turns).toHaveLength(1);
  await terminal.close();
}, 15_000);

it.each([
  { name: '退出前未发送', failModelAfterResume: false },
  { name: '发送时模型目录临时不可用', failModelAfterResume: true },
])('终端$name，退出只追加重复设置时，回工作台仍可继续', async ({ failModelAfterResume }) => {
  setFixtureModels(availableModels, { terminalSettings: 'onClose', failModelAfterResume });
  const { chat, id, threadId, post } = await startTerminalConversation();
  const recording = join(directory, 'no-project', threadId + '.jsonl');
  const verifiedRecording = readFileSync(recording, 'utf8');
  const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
  expect(await terminal.request('thread/resume', { threadId, model })).toHaveProperty('result');
  expect(readFileSync(recording, 'utf8')).toBe(verifiedRecording);
  if (failModelAfterResume) {
    expect(await terminal.request('turn/start', {
      threadId, model, input: [{ type: 'text', text: '目录暂时不可用的合成问题' }],
    })).toHaveProperty('error');
  }
  await terminal.close();
  const initialSettings = verifiedRecording.split('\n')[0]!;
  expect(readFileSync(recording, 'utf8')).toBe(verifiedRecording +
    initialSettings.replace('08:00:00', '08:01:00') + '\n');
  expect(readFileSync(nativeRequests, 'utf8').match(/^turn\/start$/gm)).toHaveLength(1);

  setFixtureModels(availableModels);
  const next = await post(`/${id}/turns`, { text: '恢复后的见岔合成问题' });
  expect(next.status).toBe(202);
  expect(await next.json()).toMatchObject({ threadId, model });
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
}, 15_000);

it.each(['onResume', 'changed', 'unknown'] as const)(
  '恢复后写入原生设置记录 %s，只有重复设置可继续发送', async terminalSettings => {
    setFixtureModels(availableModels, { terminalSettings });
    const { chat, id, threadId, post } = await startTerminalConversation();
    const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
    expect(await terminal.request('thread/resume', { threadId, model })).toHaveProperty('result');
    const start = await terminal.request('turn/start', {
      threadId, model, input: [{ type: 'text', text: '恢复记录变动后的合成问题' }],
    });
    if (terminalSettings === 'onResume') {
      expect(start).toHaveProperty('result');
      await terminal.waitFor(frame => frame.method === 'turn/completed');
    } else {
      expect(start).toHaveProperty('error');
    }
    await terminal.close();
    if (terminalSettings === 'onResume') {
      expect((await chat.get(id)).messages).toHaveLength(4);
    } else {
      const rejected = await post(`/${id}/turns`, { text: '改动记录后的见岔合成问题' });
      expect(rejected.status).toBe(403);
      expect(await rejected.json()).toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
      expect(readFileSync(nativeRequests, 'utf8').match(/^turn\/start$/gm)).toHaveLength(1);
    }
  }, 15_000,
);

it('模型目录恢复后，可在同一个终端连接上重试 resume', async () => {
  const { id, threadId, post } = await startTerminalConversation();
  setFixtureModels(availableModels, { modelListError: true });
  const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
  expect(await terminal.request('thread/resume', { threadId, model })).toHaveProperty('error');
  expect(readFileSync(nativeRequests, 'utf8')).not.toContain('thread/resume\n');
  setFixtureModels(availableModels);
  expect(await terminal.request('thread/resume', { threadId, model })).toMatchObject({
    result: { thread: { id: threadId, turns: [{ status: 'completed' }] }, model },
  });
  await terminal.close();
}, 15_000);

it.each([false, true])('原生已收到发送但终端断开（延迟回执 %s），回合仍独立收尾', async holdStartResponse => {
  const { chat, id, threadId, post } = await startTerminalConversation();
  setFixtureModels(availableModels, { holdTurn: true, holdStartResponse });
  const indexPath = join(directory, 'conversations.json');
  const initial = JSON.parse(readFileSync(indexPath, 'utf8'))[0];
  const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
  expect(await terminal.request('thread/resume', { threadId, model })).toHaveProperty('result');
  const previousRequests = readFileSync(nativeRequests, 'utf8').length;
  const question = '终端断线前发出的合成问题';
  const requestId = terminal.send('turn/start', {
    threadId, model, input: [{ type: 'text', text: question }],
  });
  if (holdStartResponse) {
    await expect.poll(() => readFileSync(nativeRequests, 'utf8').slice(previousRequests)).toContain('turn/start\n');
    expect(terminal.frames.some(frame => frame.id === requestId)).toBe(false);
  } else {
    expect(await terminal.waitFor(frame => frame.id === requestId)).toHaveProperty('result');
  }

  try {
    await terminal.close();
    expect((await chat.get(id)).busy).toBe(true);
    const competing = await post(`/${id}/turns`, { text: '原生回合完成前的合成问题' });
    expect(competing.status).toBe(409);
    expect(await competing.json()).toMatchObject({ code: 'CODEX_TURN_ACTIVE' });
    expect(JSON.parse(readFileSync(indexPath, 'utf8'))[0]?.checkpoint).toBe(initial.checkpoint);
  } finally {
    writeFileSync(resultSignal, '', { mode: 0o600 });
  }
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  expect(JSON.parse(readFileSync(indexPath, 'utf8'))[0]?.checkpoint).not.toBe(initial.checkpoint);
  const result = await chat.get(id);
  expect(result).toMatchObject({ threadId, model });
  expect(readFileSync(nativeRequests, 'utf8').slice(previousRequests).split('\n').filter(method => method === 'turn/start')).toHaveLength(1);
  expect(result.messages.map(message => message.text)).toEqual(['见岔首轮合成问题', '合成回答', question, '合成回答']);
}, 15_000);

it('重开带拒绝标记的已核验旧会话，终端只返回可见记录且仍可续聊', async () => {
  const { chat, id, threadId, post } = await startTerminalConversation();
  const rejectedQuestion = '旧回合被拒绝的合成问题';
  expect((await post(`/${id}/turns`, { text: rejectedQuestion })).status).toBe(202);
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  await chat.close();
  const recording = join(directory, 'no-project', threadId + '.json');
  const native = JSON.parse(readFileSync(recording, 'utf8'));
  const [visible, rejected] = native.turns as { id: string }[];
  const indexPath = join(directory, 'conversations.json');
  const [initial] = JSON.parse(readFileSync(indexPath, 'utf8'));
  writeFileSync(indexPath, JSON.stringify([{ ...initial, rejectedModelTurnId: rejected!.id, rejectedModelTurnStatus: 'completed' }]));

  const reopened = chats = new AgentChat(directory, 'test');
  const reopenedPost = terminalWorkspacePost(reopened);
  const terminal = await connectTerminal(await reopenedPost(`/${id}/terminal`), threadId);
  for (const method of ['thread/resume', 'thread/read']) {
    expect(await terminal.request(method, method === 'thread/resume' ? { threadId, model } : { threadId, includeTurns: true }))
      .toMatchObject({ result: { thread: { id: threadId, preview: '', turns: [{ id: visible!.id }] } } });
  }
  expect(await terminal.request('thread/turns/list', { threadId })).toMatchObject({
    result: { data: [{ id: visible!.id }] },
  });
  expect(await terminal.request('thread/items/list', { threadId })).toMatchObject({
    result: { data: [{ turnId: visible!.id }, { turnId: visible!.id }] },
  });
  expect(await terminal.request('thread/items/list', { threadId, turnId: rejected!.id })).toMatchObject({
    result: { data: [] },
  });
  expect(JSON.stringify(terminal.frames)).not.toContain(rejectedQuestion);

  const question = '重开旧会话后的合成问题';
  expect(await terminal.request('turn/start', {
    threadId, model, input: [{ type: 'text', text: question }],
  })).toHaveProperty('result');
  await terminal.waitFor(frame => frame.method === 'turn/completed');
  await terminal.close();
  const result = await reopened.get(id);
  expect(result).toMatchObject({ threadId, model });
  expect(result.messages.map(message => message.text)).toEqual(['见岔首轮合成问题', '合成回答', question, '合成回答']);
}, 15_000);

it('受控终端把路径和配置留在本地边界，拒绝其他会话、模型及额外附件', async () => {
  const { id, threadId, post } = await startTerminalConversation();
  const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
  const otherThread = '00000000-0000-4000-8000-000000000000';
  const text = { type: 'text', text: '受控终端合成问题', textElements: [] };
  const beforeResume = readFileSync(nativeRequests, 'utf8');
  expect(await terminal.request('config/read', { cwd: '/tmp/fixture-project', includeLayers: true })).toMatchObject({
    result: { config: { model }, origins: {} },
  });
  for (const params of [
    { threadId: otherThread },
    { threadId, path: '/tmp/fixture-foreign-session' },
    { threadId, config: { model: nativeDefaultModel } },
    { threadId, model: nativeDefaultModel },
  ]) expect(await terminal.request('thread/resume', params)).toHaveProperty('error');
  expect(await terminal.request('thread/read', { threadId: otherThread, includeTurns: true })).toHaveProperty('error');
  expect(readFileSync(nativeRequests, 'utf8')).toBe(beforeResume);

  expect(await terminal.request('thread/resume', { threadId, model })).toHaveProperty('result');
  const afterResume = readFileSync(nativeRequests, 'utf8');
  for (const params of [
    { threadId: otherThread, input: [text] },
    { threadId, model: nativeDefaultModel, input: [text] },
    { threadId, config: { model: nativeDefaultModel }, input: [text] },
    { threadId, input: [text, { type: 'localImage', path: '/tmp/fixture-private.png' }] },
    { threadId, input: [{ ...text, textElements: [{ byteRange: { start: 0, end: 1 } }] }] },
    { threadId, input: [text], sandboxPolicy: { type: 'readOnly' } },
    { threadId, input: [text], permissions: 'fixture-read-only' },
    { threadId, input: [text], approvalPolicy: 'untrusted' },
    { threadId, input: [text], approvalsReviewer: 'guardian_subagent' },
    { threadId, input: [text], runtimeWorkspaceRoots: ['/tmp/fixture-narrow-root'] },
    { threadId, input: [text], runtimeWorkspaceRoots: [] },
  ]) expect(await terminal.request('turn/start', params)).toMatchObject({ error: { code: -32602 } });
  expect(await terminal.request('config/value/write', { value: '不得出现在回执的合成值' }))
    .toMatchObject({ error: { code: -32601 } });
  expect(readFileSync(nativeRequests, 'utf8')).toBe(afterResume);
  expect(await terminal.request('turn/start', { threadId, input: [text], effort: 'xhigh' }))
    .toMatchObject({ error: { code: -32602 } });
  expect(readFileSync(nativeRequests, 'utf8').slice(afterResume.length)).not.toContain('turn/start\n');
  expect(JSON.parse(readFileSync(join(directory, 'no-project', threadId + '.json'), 'utf8')).turns).toHaveLength(1);
  await terminal.close();
}, 15_000);

it('后续终端回合按新恢复的权限拒绝旧选择，重试时仍可核验重复设置', async () => {
  setFixtureModels(availableModels, { terminalSettings: 'onClose' });
  const { chat, id, threadId, post } = await startTerminalConversation();
  const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
  expect(await terminal.request('thread/resume', { threadId })).toHaveProperty('result');
  const send = (text: string, approvalPolicy: string) =>
    terminal.request('turn/start', { threadId, approvalPolicy, input: [{ type: 'text', text }] });
  expect(await send('权限变化前的合成问题', 'on-request')).toHaveProperty('result');
  await terminal.waitFor(frame => frame.method === 'turn/completed');

  setFixtureModels(availableModels, { terminalSettings: 'onClose', restrictReopenedTerminal: true });
  expect(await send('使用旧权限的合成问题', 'on-request')).toMatchObject({ error: { code: -32602 } });
  expect(await send('使用现有权限的合成问题', 'never')).toHaveProperty('result');
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  const result = await chat.get(id);
  expect(result.error).toBeUndefined();
  expect(result.messages.map(message => message.text)).toEqual([
    '见岔首轮合成问题', '合成回答', '权限变化前的合成问题', '合成回答', '使用现有权限的合成问题', '合成回答',
  ]);
}, 15_000);

it.each([{ effort: 'high' }, { collaborationMode: { mode: 'default', settings: { model, reasoning_effort: 'high' } } }])(
  '终端选择 Luna 支持的推理强度 %j 时原生回合实际收到该选择', async settings => {
    const { id, threadId, post } = await startTerminalConversation();
    setFixtureModels(availableModels, { expectedEffort: 'high' });
    const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
    expect(await terminal.request('account/read', {})).toHaveProperty('result');
    expect(await terminal.request('model/list', {})).toMatchObject({
      result: { data: [{ model, supportedReasoningEfforts: expect.arrayContaining([{ reasoningEffort: 'high', description: '' }]) }] },
    });
    expect(await terminal.request('thread/resume', { threadId })).toHaveProperty('result');
    expect(await terminal.request('turn/start', {
      threadId, ...settings, input: [{ type: 'text', text: '使用较高推理强度的合成问题' }],
    })).toHaveProperty('result');
    await terminal.waitFor(frame => frame.method === 'turn/completed');
  }, 15_000,
);

it('终端回合被原生改派后，WebSocket 收不到异模文本且工作台保留上一轮', async () => {
  const { chat, id, threadId, post } = await startTerminalConversation();
  setFixtureModels(availableModels, { reroutedModel: nativeDefaultModel });
  const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
  expect(await terminal.request('thread/resume', { threadId, model })).toHaveProperty('result');
  expect(await terminal.request('turn/start', {
    threadId, model, input: [{ type: 'text', text: '终端将被改派的合成问题' }],
  })).toHaveProperty('result');
  expect(await terminal.request('thread/read', { threadId, includeTurns: true })).toHaveProperty('error');
  writeFileSync(rerouteSignal, '', { mode: 0o600 });
  expect(await terminal.waitFor(frame => frame.method === 'error')).toMatchObject({ params: { threadId } });
  await terminal.disconnected;
  expect(JSON.stringify(terminal.frames)).not.toContain('错误模型的合成回答');
  expect(terminal.frames.some(frame => frame.method === 'item/completed' || frame.method === 'turn/completed')).toBe(false);
  expect(readFileSync(nativeRequests, 'utf8')).toContain('turn/interrupt\n');
  const result = await chat.get(id);
  expect(result).toMatchObject({ threadId, model, busy: false, error: expect.stringContaining('已隐藏本轮内容') });
  expect(result.messages.map(message => message.text)).toEqual(['见岔首轮合成问题', '合成回答']);
}, 15_000);

it.each([
  { startReplyAfterReroute: 'invalid', onlyUnrelatedCompletion: false },
  { startReplyAfterReroute: 'timeout', onlyUnrelatedCompletion: false },
  { startReplyAfterReroute: 'invalid', onlyUnrelatedCompletion: true },
] as const)('启动回执为 $startReplyAfterReroute，只有无关终态 $onlyUnrelatedCompletion 时按本轮通知保存结果', async ({ startReplyAfterReroute, onlyUnrelatedCompletion }) => {
  const expectedStatus = onlyUnrelatedCompletion ? '原生回合结果未确认。' : 'Codex 已中断本轮。';
  const { chat, id, threadId, post } = await startTerminalConversation();
  setFixtureModels(availableModels, { reroutedModel: nativeDefaultModel, startReplyAfterReroute, onlyUnrelatedCompletion });
  const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
  expect(await terminal.request('thread/resume', { threadId })).toHaveProperty('result');
  let pendingHistory: ReturnType<AgentChat['get']> | undefined;
  if (startReplyAfterReroute === 'invalid') {
    const beforeRead = readFileSync(nativeRequests, 'utf8').length;
    setFixtureModels(availableModels, { holdHistoryRead: true });
    pendingHistory = chat.get(id);
    await expect.poll(() => readFileSync(nativeRequests, 'utf8').slice(beforeRead)).toContain('thread/read\n');
  }
  const schedule = globalThis.setTimeout;
  const timers = startReplyAfterReroute === 'timeout'
    ? vi.spyOn(globalThis, 'setTimeout').mockImplementation((callback, delay, ...args) =>
      schedule(callback, delay === 30_000 ? 1_000 : delay, ...args))
    : undefined;
  try {
    const start = terminal.request('turn/start', {
      threadId, input: [{ type: 'text', text: '启动回执未确认的合成问题' }],
    });
    if (pendingHistory) {
      try {
        await expect.poll(() => readFileSync(nativeRequests, 'utf8')).toContain('turn/interrupt\n');
        writeFileSync(resultSignal, '');
        const detail = await pendingHistory;
        expect(detail.messages.map(message => message.text)).not.toContain('错误模型的合成回答');
        expect(detail.busy).toBe(true);
      } finally {
        writeFileSync(rerouteSignal, '');
      }
    }
    expect(await start).toMatchObject({ error: { code: -32000 } });
  } finally {
    timers?.mockRestore();
  }
  expect(readFileSync(nativeRequests, 'utf8')).toContain('turn/interrupt\n');
  expect(terminal.frames.some(frame => frame.method === 'turn/started' || frame.method === 'turn/completed')).toBe(false);
  const path = join(directory, 'no-project', threadId + '.json');
  expect(readFileSync(path, 'utf8')).toContain('错误模型的合成回答');
  expect(await chat.get(id)).toMatchObject({
    busy: false,
    messages: [{ text: '见岔首轮合成问题' }, { text: '合成回答' }],
    error: expect.stringContaining(expectedStatus),
  });
  for (const method of ['thread/read', 'thread/turns/list', 'thread/items/list']) {
    const history = await terminal.request(method, { threadId, includeTurns: true });
    expect(history).toHaveProperty('result');
    expect(JSON.stringify(history.result)).not.toContain('错误模型的合成回答');
  }
  await terminal.close();
  await chat.close();
  const reopened = chats = new AgentChat(directory, 'test');
  expect(await reopened.get(id)).toMatchObject({
    messages: [{ text: '见岔首轮合成问题' }, { text: '合成回答' }],
    error: expect.stringContaining(expectedStatus),
  });
  await expect(reopened.send(id, '异模回合之后再次发送')).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
}, 15_000);

it('正式路由拒绝非本人和跨站请求，且不提供独立授权入口', async () => {
  chats = new AgentChat(directory, 'test');
  const app = createWorkspaceApp(mapping!, origin, () => new Response(''), chats);
  const agent = mapping!.access.issue('agent', []);
  const human = mapping!.access.issue('human', ['*']);
  const headers = { Origin: origin, Authorization: 'Bearer ' + human, 'Content-Type': 'application/json' };
  expect((await app.request(endpoint + '/status')).status).toBe(401);
  expect((await app.request(endpoint + '/status', { headers: { Authorization: 'Bearer ' + agent } })).status).toBe(403);
  expect((await app.request(endpoint + '/conversations', { headers: { Authorization: 'Bearer ' + agent } })).status).toBe(403);
  const crossSite = await app.request(endpoint + '/status', { headers: { ...headers, 'Sec-Fetch-Site': 'cross-site' } });
  expect(crossSite.status).toBe(403);
  expect(await crossSite.json()).toMatchObject({ code: 'CROSS_SITE' });
  expect((await app.request(endpoint + '/authorization', { method: 'POST', headers, body: '{}' })).status).toBe(404);
  expect((await app.request(origin + '/auth/callback?state=invalid')).status).toBe(404);
  expect(existsSync(join(nativeHome, 'started'))).toBe(false);
});

it('正式路由复用原生登录，每次发送重新检查，退出后仍可读取原生历史', async () => {
  const chat = chats = new AgentChat(directory, 'test');
  const app = createWorkspaceApp(mapping!, origin, () => new Response(''), chat);
  const human = mapping!.access.issue('human', ['*']);
  const headers = { Origin: origin, Authorization: 'Bearer ' + human, 'Content-Type': 'application/json' };
  rmSync(nativeAccount);
  const emptyStatus = await app.request(endpoint + '/status', { headers });
  expect(emptyStatus.status).toBe(200);
  expect(await emptyStatus.json()).toEqual({ loggedIn: false, modelAvailable: false, message: expect.stringContaining('codex login') });

  const create = await app.request(endpoint + '/conversations', { method: 'POST', headers, body: '{}' });
  expect(create.status).toBe(201);
  const { id } = await create.json() as { id: string };
  const conversation = endpoint + '/conversations/' + id;
  const send = (text: string) => app.request(conversation + '/turns', {
    method: 'POST', headers, body: JSON.stringify({ text }),
  });
  const missing = await send('未登录问题');
  expect(missing.status).toBe(401);
  expect(await missing.json()).toMatchObject({ code: 'CODEX_LOGIN_REQUIRED', message: expect.stringContaining('codex login') });
  expect(readdirSync(join(directory, 'no-project'))).toEqual([]);
  await expect(chat.get(id)).resolves.toMatchObject({ threadId: null, busy: false, messages: [] });

  writeFileSync(nativeAccount, JSON.stringify({ expiresAt: Date.now() + 60_000 }), { mode: 0o600 });
  const loginStatus = await app.request(endpoint + '/status', { headers });
  expect(loginStatus.status).toBe(200);
  expect(await loginStatus.json()).toEqual({ loggedIn: true, modelAvailable: true, availableModels: [model] });
  const first = await send('第一个合成问题');
  expect(first.status).toBe(202);
  const { threadId } = await first.json() as { threadId: string };
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);

  writeFileSync(nativeAccount, JSON.stringify({ expiresAt: 0 }));
  const expired = await send('过期后问题');
  expect(expired.status).toBe(401);
  expect(await expired.json()).toMatchObject({ code: 'CODEX_LOGIN_REQUIRED' });
  const expiredStatus = await app.request(endpoint + '/status', { headers });
  expect(expiredStatus.status).toBe(200);
  expect(await expiredStatus.json()).toEqual({ loggedIn: false, modelAvailable: false, message: expect.stringContaining('codex login') });
  const history = await app.request(conversation, { headers });
  expect(history.status).toBe(200);
  expect(await history.json()).toMatchObject({ threadId, model, messages: [{ text: '第一个合成问题' }, { text: '合成回答' }] });

  writeFileSync(nativeAccount, JSON.stringify({ expiresAt: Date.now() + 60_000 }));
  const resumed = await send('重新登录后的合成问题');
  expect(resumed.status).toBe(202);
  expect(await resumed.json()).toMatchObject({ threadId });
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  expect((await chat.get(id)).messages.map(message => message.text))
    .toEqual(['第一个合成问题', '合成回答', '重新登录后的合成问题', '合成回答']);
});

it.each([
  { name: '模型列表为空', models: [] },
  { name: '只有其他模型和近似模型 ID', models: [nativeDefault, { model: model + '-preview', hidden: false }] },
  { name: '精确模型 ID 仅以隐藏状态出现', models: [nativeDefault, { model, hidden: true }] },
])('原生登录后$name，状态报告不可用且发送返回 503', async ({ models }) => {
  const chat = chats = new AgentChat(directory, 'test');
  const app = createWorkspaceApp(mapping!, origin, () => new Response(''), chat);
  const human = mapping!.access.issue('human', ['*']);
  const headers = { Origin: origin, Authorization: 'Bearer ' + human, 'Content-Type': 'application/json' };
  const { id } = chat.create();
  expect(await chat.status()).toEqual({ loggedIn: true, modelAvailable: true, availableModels: [model] });

  setFixtureModels(models);
  const status = await app.request(endpoint + '/status', { headers });
  expect(status.status).toBe(200);
  expect(await status.json()).toEqual({ loggedIn: true, modelAvailable: false, availableModels: [], message: expect.stringContaining(model) });
  const send = await app.request(endpoint + '/conversations/' + id + '/turns', {
    method: 'POST', headers, body: JSON.stringify({ text: '不可用时的合成问题' }),
  });
  expect(send.status).toBe(503);
  expect(await send.json()).toMatchObject({ code: 'CODEX_MODEL_UNAVAILABLE' });
  expect(readFileSync(nativeRequests, 'utf8')).not.toMatch(/thread\/start|turn\/start/);
  expect(await chat.get(id)).toMatchObject({ threadId: null, busy: false, messages: [] });
});

it('在下一页模型列表找到 Luna 后，仍以 Luna 启动回合', async () => {
  const chat = chats = new AgentChat(directory, 'test');
  setFixtureModels([nativeDefault], { nextModelPage: [{ model, hidden: false }] });
  expect(await chat.status()).toEqual({ loggedIn: true, modelAvailable: true, availableModels: [model] });
  const { id } = chat.create();
  await expect(chat.send(id, '分页模型列表的合成问题')).resolves.toMatchObject({ model });
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  expect((await chat.get(id)).messages.map(message => message.text)).toEqual(['分页模型列表的合成问题', '合成回答']);
});

it('模型目录查询失败时保留已登录状态和历史，发送继续停在回合启动之前', async () => {
  const chat = chats = new AgentChat(directory, 'test');
  const app = createWorkspaceApp(mapping!, origin, () => new Response(''), chat);
  const human = mapping!.access.issue('human', ['*']);
  const headers = { Origin: origin, Authorization: 'Bearer ' + human, 'Content-Type': 'application/json' };
  const { id } = chat.create();
  await chat.send(id, '目录故障前的合成问题');
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  setFixtureModels(availableModels, { modelListError: true });
  writeFileSync(nativeRequests, '');

  const status = await app.request(endpoint + '/status', { headers });
  expect(status.status).toBe(200);
  expect(await status.json()).toMatchObject({ loggedIn: true, modelAvailable: false });
  const conversation = endpoint + '/conversations/' + id;
  const history = await app.request(conversation, { headers });
  expect(history.status).toBe(200);
  expect(await history.json()).toMatchObject({ messages: [{ text: '目录故障前的合成问题' }, { text: '合成回答' }] });
  const send = await app.request(conversation + '/turns', {
    method: 'POST', headers, body: JSON.stringify({ text: '目录故障后的合成问题' }),
  });
  expect(send.status).toBe(503);
  expect(readFileSync(nativeRequests, 'utf8')).not.toMatch(/thread\/resume|turn\/start/);
});

it.each(['thread/start', 'thread/resume'] as const)('原生 %s 回报其他模型时拒绝发送', async method => {
  const chat = chats = new AgentChat(directory, 'test');
  const { id } = chat.create();
  if (method === 'thread/resume') {
    await chat.send(id, '第一条合成问题');
    await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
    writeFileSync(nativeRequests, '');
  }
  const before = await chat.get(id);
  setFixtureModels(availableModels, { openedModel: nativeDefaultModel });
  await expect(chat.send(id, '模型不匹配时的合成问题')).rejects.toMatchObject({
    code: 'CODEX_MODEL_MISMATCH', message: '见岔只允许 gpt-6-luna，本轮未发送。',
  });
  const requests = readFileSync(nativeRequests, 'utf8').trim().split('\n');
  expect(requests).toContain(method);
  expect(requests).not.toContain('turn/start');
  expect(await chat.get(id)).toMatchObject({ threadId: before.threadId, model: before.model, busy: false, messages: before.messages });
});

it('回合被原生 Codex 改派到其他模型时中断，隐藏该回合并保留 G4 历史拦截', async () => {
  const chat = chats = new AgentChat(directory, 'test');
  const { id } = chat.create();
  const { threadId } = await chat.send(id, '第一条合成问题');
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);

  setFixtureModels(availableModels, { reroutedModel: nativeDefaultModel });
  await chat.send(id, '会被改派的合成问题');
  writeFileSync(rerouteSignal, '', { mode: 0o600 });
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  expect(readFileSync(nativeRequests, 'utf8').split('\n')).toContain('turn/interrupt');
  const result = await chat.get(id);
  expect(result.error).toBe('见岔只允许 gpt-6-luna，已隐藏本轮内容。Codex 已中断本轮。');
  expect(result.messages.map(message => message.text)).toEqual(['第一条合成问题', '合成回答']);

  const native = JSON.parse(readFileSync(join(directory, 'no-project', threadId + '.json'), 'utf8'));
  expect(native.turns).toHaveLength(2);
  expect(native.turns[1].items[1].text).toBe('错误模型的合成回答');
  setFixtureModels(availableModels);
  await chat.close();
  const reopened = chats = new AgentChat(directory, 'test');
  expect(await reopened.get(id)).toMatchObject({ messages: result.messages, error: result.error });
  await expect(reopened.send(id, '改派后继续的合成问题')).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
});

it('预览只接收原生当前 thread、turn、item 的内容，晚到改派立即撤回', async () => {
  const chat = chats = new AgentChat(directory, 'test');
  setFixtureModels(availableModels, { preview: true, reroutedModel: nativeDefaultModel, interruptOutcome: 'interrupted' });
  const { id } = chat.create();
  await chat.send(id, '合成预览问题');
  const live = await chat.get(id);
  expect(live.busy).toBe(true);
  expect(live.messages.filter(message => message.preview).map(message => message.text)).toEqual(['正在生成的合成片段']);
  writeFileSync(rerouteSignal, '');
  await expect.poll(() => readFileSync(nativeRequests, 'utf8')).toContain('turn/interrupt');
  try {
    const rejected = await chat.get(id);
    expect(rejected).toMatchObject({ busy: true, messages: [], error: expect.stringContaining('已隐藏本轮内容') });
    expect(rejected.receivedCharacters).toBeUndefined();
  } finally { writeFileSync(resultSignal, ''); }
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  expect((await chat.get(id)).messages).toEqual([]);
});

it('原生工具活动只显示当前回合，完成通知早到时迟到的开始通知不能覆盖它', async () => {
  const projectId = 'tool-activity-project';
  const projectDirectory = join(root, projectId);
  mkdirSync(projectDirectory);
  setFixtureModels(availableModels, { recordsDirectory: nativeHome, streaming: true, contextUsage: 100_000,
    retainInterruptedToolItems: true });
  const chat = chats = new AgentChat(directory, 'test', {
    projectDirectory: id => id === projectId ? inspectProjectDirectory(projectDirectory) : null,
    allowSyntheticDirectory: () => true,
  });
  const { id } = chat.create(projectId);
  const { threadId, nativeTurn } = await chat.send(id, '查看合成工具活动', projectId);
  const signal = join(nativeHome, threadId + '-context-events');
  const command = { type: 'commandExecution', id: 'fixture-command', command: 'printf synthetic', cwd: projectDirectory,
    status: 'inProgress', aggregatedOutput: null, exitCode: null };
  const events: object[] = [{ method: 'item/started', persist: true, params: { item: command } },
    { method: 'item/started', params: { turnId: 'old-turn', item: { ...command, id: 'other-turn' } } },
    { method: 'item/started', params: { threadId: 'other-thread', item: { ...command, id: 'other-thread' } } }];
  async function emit(...next: object[]) {
    events.push(...next);
    writeFileSync(signal + '.tmp', JSON.stringify(events), { mode: 0o600 });
    renameSync(signal + '.tmp', signal);
    await expect.poll(() => existsSync(signal + '-read') && readFileSync(signal + '-read', 'utf8')).toBe(String(events.length));
  }
  const activity = async () => (await chat.get(id, projectId)).messages.filter(message => message.role === 'tool');
  await emit();
  const running = await activity();
  expect(running).toHaveLength(1);
  expect(running[0]).toMatchObject({ text: expect.stringContaining(command.command), tool: {
    projectId, conversationId: id, threadId, turnId: nativeTurn!.id, itemId: command.id, model,
    kind: 'commandExecution', status: 'inProgress',
  } });
  const capture = vi.fn<(update: NativePreviewUpdate) => void>();
  await chat.publishNativePreview(id, projectId, capture);
  expect(capture).toHaveBeenCalledWith(expect.objectContaining({ state: 'active',
    activities: [expect.objectContaining({ id: command.id })],
  }));
  const update = capture.mock.calls[0]![0];
  expect(update.state !== 'idle' && update.messages.every(message => !message.text.includes(command.command))).toBe(true);

  const complete = { method: 'item/completed', params: { item: {
    ...command, id: 'completed-first', status: 'failed', exitCode: 7, aggregatedOutput: '合成失败输出',
  } } };
  await emit({ ...complete, persist: true }, complete, { method: 'item/started', params: { item: { ...command, id: 'completed-first' } } });
  const result = await activity();
  expect(result).toHaveLength(2);
  expect(result[1]).toMatchObject({ text: expect.stringContaining('合成失败输出'),
    tool: { itemId: 'completed-first', status: 'failed' } });
  expect(result[0]?.id).toBe(running[0]?.id);
  await chat.interrupt(id, nativeTurn!.id, projectId);
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  const history = await chat.get(id, projectId);
  expect(history.messages.filter(message => message.role === 'tool')).toMatchObject([
    { id: command.id, text: expect.stringContaining('本轮已中断，工具结果未确认'), tool: { status: 'unverified' } },
    { id: 'completed-first', text: expect.stringContaining('合成失败输出'), tool: { status: 'failed' } },
  ]);
  expect(history.messages).toContainEqual(expect.objectContaining({ role: 'turn-status', turnStatus: 'interrupted' }));
});

it('项目对话只采用同一回合的原生上下文报告，压缩后用新估值', async () => {
  mapping!.close();
  mapping = openMapping(join(root, 'workspace'), { defaultProjectParent: join(root, 'projects') });
  const projectId = 'context-project';
  const otherProject = 'other-project';
  const human = mapping!.access.issue('human', ['*']);
  for (const id of [projectId, otherProject]) {
    const path = join(root, id);
    mkdirSync(path);
    mapping!.execute({ projectId: id, commandId: randomUUID(), type: 'project.create', expected: null,
      payload: { name: id, workspaceDirectory: { mode: 'existing', path } } }, mapping!.access.authenticate(human));
  }
  setFixtureModels(availableModels, { recordsDirectory: nativeHome, streaming: true, contextUsage: 100_000 });
  const chat = chats = new AgentChat(directory, 'test', {
    projectDirectory: id => mapping!.projectDirectory(id), allowSyntheticDirectory: () => true,
  });
  const app = createWorkspaceApp(mapping!, origin, () => new Response(''), chat);
  const { id } = chat.create(projectId);
  const { id: otherId } = chat.create(otherProject);
  const request = (path = '', project = projectId, conversation = id, body?: object) =>
    app.request(`${endpoint}/conversations/${conversation}${path}?projectId=${project}`, {
      headers: { origin, authorization: 'Bearer ' + human, 'content-type': 'application/json' },
      method: body ? 'POST' : 'GET', ...(body && { body: JSON.stringify(body) }),
    });
  const sent = await request('/turns', projectId, id, { text: '核对合成上下文' });
  expect(sent.status).toBe(202);
  const { threadId, nativeTurn } = await sent.json();
  const detail = async () => (await request()).json();
  const breakdown = (inputTokens: number, outputTokens: number, totalTokens = inputTokens + outputTokens) =>
    ({ inputTokens, outputTokens, totalTokens, cachedInputTokens: 0, cacheWriteInputTokens: 0, reasoningOutputTokens: 0 });
  const snakeCase = ({ inputTokens, outputTokens, totalTokens, cachedInputTokens, cacheWriteInputTokens, reasoningOutputTokens }: ReturnType<typeof breakdown>) =>
    ({ input_tokens: inputTokens, output_tokens: outputTokens, total_tokens: totalTokens,
      cached_input_tokens: cachedInputTokens, cache_write_input_tokens: cacheWriteInputTokens, reasoning_output_tokens: reasoningOutputTokens });
  const usage = (last: ReturnType<typeof breakdown>, total: ReturnType<typeof breakdown>, modelContextWindow: number | null) =>
    ({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { last, total, modelContextWindow } } });
  const count = ({ params: { tokenUsage: { last, total, modelContextWindow } } }: ReturnType<typeof usage>) =>
    ({ last_token_usage: snakeCase(last), total_token_usage: snakeCase(total), model_context_window: modelContextWindow,
      last_usage_includes_reasoning: true });
  const sample = usage(breakdown(30_000, 10_000), breakdown(250_000, 10_000), 100_000);
  const record = { response_id: 'resp_native_context_fixture', usage: snakeCase(sample.params.tokenUsage.last),
    turn_token_usage: snakeCase(sample.params.tokenUsage.last), thread_token_usage: snakeCase(sample.params.tokenUsage.total) };
  const compaction = { id: 'compact-context', type: 'contextCompaction' };
  const events: object[] = [];
  const signal = join(nativeHome, threadId + '-context-events');
  async function emit(...next: object[]) {
    events.push(...next);
    writeFileSync(signal + '.tmp', JSON.stringify(events), { mode: 0o600 });
    renameSync(signal + '.tmp', signal);
    await expect.poll(() => existsSync(signal + '-read') && readFileSync(signal + '-read', 'utf8')).toBe(String(events.length));
  }

  await emit({ ...sample, count: count(sample) }, { ...sample, params: { ...sample.params, threadId: 'another-thread' } },
    { ...sample, params: { ...sample.params, turnId: 'old-turn' } });
  expect(await detail()).not.toHaveProperty('nativeContextUsage');
  await emit({ ...sample, record, count: count(sample) });
  await expect.poll(detail).toMatchObject({ nativeContextUsage: { projectId, conversationId: id, threadId, turnId: nativeTurn.id,
    model, usedTokens: 40_000, windowTokens: 100_000, totalTokens: 260_000 } });
  const rollout = join(nativeHome, threadId + '.jsonl');
  const original = readFileSync(rollout);
  try {
    fs.chmodSync(rollout, 0o644);
    expect(await detail()).not.toHaveProperty('nativeContextUsage');
  } finally { fs.chmodSync(rollout, 0o600); }
  try {
    fs.truncateSync(rollout, 0);
    expect(await detail()).not.toHaveProperty('nativeContextUsage');
  } finally { writeFileSync(rollout, original); }
  try {
    renameSync(rollout, rollout + '.owned');
    writeFileSync(rollout, original, { mode: 0o600 });
    expect(await detail()).not.toHaveProperty('nativeContextUsage');
  } finally { renameSync(rollout + '.owned', rollout); }
  await expect.poll(detail).toMatchObject({ nativeContextUsage: { usedTokens: 40_000 } });
  expect(await (await request('', otherProject, otherId)).json()).not.toHaveProperty('nativeContextUsage');
  expect((await request('', otherProject)).status).toBe(404);

  await emit({ method: 'item/started', params: { item: compaction } }, sample);
  await expect.poll(detail).not.toHaveProperty('nativeContextUsage.usedTokens');
  const estimate = usage(breakdown(0, 0, 25_000), sample.params.tokenUsage.total, 100_000);
  await emit({ ...sample, count: count(sample), compacted: true }, { ...estimate, count: count(estimate) },
    { method: 'item/completed', params: { item: compaction } });
  await expect.poll(detail).toMatchObject({ nativeContextUsage: { usedTokens: 25_000, windowTokens: 100_000, totalTokens: 260_000, estimated: true } });

  const unreportedCompaction = { ...compaction, id: 'compact-without-count' };
  await emit({ method: 'item/started', params: { item: unreportedCompaction } },
    { ...estimate, count: count(estimate), compacted: true },
    { method: 'item/completed', params: { item: unreportedCompaction } });
  await expect.poll(detail).not.toHaveProperty('nativeContextUsage.usedTokens');

  const withoutReasoning = usage(breakdown(32_000, 0), breakdown(282_000, 10_000), 100_000);
  await emit({ ...withoutReasoning, count: { ...count(withoutReasoning), last_usage_includes_reasoning: false },
    record: { response_id: 'resp_native_context_incomplete', usage: snakeCase(withoutReasoning.params.tokenUsage.last) } });
  await expect.poll(detail).toMatchObject({ nativeContextUsage: { totalTokens: 292_000 } });
  expect(await detail()).not.toHaveProperty('nativeContextUsage.windowTokens');

  const missing = usage(breakdown(33_000, 0), breakdown(283_000, 10_000), null);
  await emit({ ...missing, count: count(missing), record: { response_id: 'resp_native_context_missing', usage: snakeCase(missing.params.tokenUsage.last),
    turn_token_usage: snakeCase(breakdown(63_000, 10_000)), thread_token_usage: snakeCase(missing.params.tokenUsage.total) } });
  await expect.poll(detail).toMatchObject({ nativeContextUsage: { totalTokens: 293_000 } });
  expect(await detail()).not.toHaveProperty('nativeContextUsage.windowTokens');
});

it.each([undefined, 'synthetic-project'])('对话 %s 的工具和用量核验失败时仍能读取原审批和回合', async projectId => {
  setFixtureModels(availableModels, { recordsDirectory: nativeHome, streaming: true, contextUsage: 100_000,
    interactive: 'command', toolStartBeforeApproval: true });
  const projectDirectory = join(root, 'project-directory');
  mkdirSync(projectDirectory);
  const chat = chats = new AgentChat(directory, 'test', {
    projectDirectory: id => id === projectId ? inspectProjectDirectory(projectDirectory) : null,
    allowSyntheticDirectory: () => true,
  });
  const { id } = chat.create(projectId);
  const started = await chat.send(id, '生成合成记录', projectId);
  const { threadId } = started;
  const beforeFailure = (await chat.get(id, projectId)).messages;
  expect(beforeFailure).toContainEqual(expect.objectContaining({
    tool: expect.objectContaining({ kind: 'commandExecution', status: 'waitingApproval' }),
  }));
  expect(beforeFailure.findIndex(message => message.role === 'tool')).toBeLessThan(beforeFailure.findIndex(message => message.role === 'approval'));
  const breakdown = { totalTokens: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0,
    cacheWriteInputTokens: 0, reasoningOutputTokens: 0 };
  const signal = join(nativeHome, threadId + '-context-events');
  writeFileSync(join(nativeHome, 'fixture-reject-preview-read'), '');
  writeFileSync(signal + '.tmp', JSON.stringify([{ method: 'thread/tokenUsage/updated', params: {
    tokenUsage: { last: breakdown, total: breakdown, modelContextWindow: 100_000 },
  } }]), { mode: 0o600 });
  renameSync(signal + '.tmp', signal);
  await expect.poll(() => existsSync(signal + '-read')).toBe(true);
  const detail = await chat.get(id, projectId);
  expect(detail).toMatchObject({ busy: true, pendingApproval: true, nativeTurn: { status: 'inProgress' } });
  expect(detail.messages.some(message => message.role === 'tool')).toBe(false);
  expect(detail).not.toHaveProperty('nativeContextUsage');
  expect(detail.nativePreviewCheck?.unverified).toBeUndefined();
  if (projectId) {
    expect(detail.nativePreviewCheck).toBeDefined();
    const publish = vi.fn<(update: NativePreviewUpdate) => void>();
    await chat.publishNativePreview(id, projectId, publish);
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ state: 'active', messages: [] }));
    expect(publish.mock.calls[0]![0]).not.toHaveProperty('nativeContextUsage');
  }
});

it.each([
  ['verified', 'completed'], ['equivalent', 'completed'], ['readDisconnect', 'completed'],
  ['approvalFirst', 'completed'], ['inputFirst', 'completed'], ['approvalFirstMatching', 'completed'], ['inputFirstHidden', 'completed'],
  ['matchingInputUnmatched', 'completed'], ['unmatchedInputMatching', 'completed'],
  ['wrongItem', 'unverified'], ['wrongShape', 'unverified'], ['searchUsed', 'unverified'], ['conflict', 'unverified'],
] as const)(
  '原生提问冷开只显示问题摘要，独立核验原工具项回执 %s', async (inputRecord, status) => {
    setFixtureModels(availableModels, { recordsDirectory: nativeHome, streaming: true, contextUsage: 100_000,
      interactive: 'input', inputRecord });
    const projectId = 'promoted-project';
    const host = { projectDirectory: (id: string) => id === projectId ? inspectProjectDirectory(join(directory, 'no-project')) : null };
    const chat = chats = new AgentChat(directory, 'test', host);
    const { id } = chat.create();
    const started = await chat.send(id, '合成工具问题');
    const { request, threadId, nativeTurn } = started;
    expect(request).toMatchObject({ type: 'input' });
    const source = (await chat.get(id)).messages;
    const live = source.find(message => message.tool?.kind === 'requestUserInput');
    const identity = { conversationId: id, threadId, turnId: nativeTurn!.id, itemId: 'interactive-tool', kind: 'requestUserInput' };
    expect(live).toMatchObject({ tool: { ...identity, model, status: 'waitingInput' } });
    if (inputRecord === 'readDisconnect') expect(source.map(message => message.role)).toEqual(['user', 'assistant', 'tool', 'tool']);
    const secret = '合成回答，仅供原生夹具核对';
    chat.answer(id, request!.token, { answers: { which: secret } });
    await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
    await chat.close();
    const reopened = chats = new AgentChat(directory, 'test', host);
    const history = await reopened.get(id);
    const expected = expect.objectContaining({
      id: live!.id, text: expect.stringContaining('请输入合成回答'), tool: expect.objectContaining({ ...identity, status }),
    });
    expect(history.messages.find(message => message.tool?.kind === 'requestUserInput')?.tool?.model)
      .toBe(inputRecord === 'readDisconnect' ? undefined : model);
    const activities = history.messages.filter(message => message.role === 'tool' || message.role === 'approval');
    const sibling = expect.objectContaining({ approval: expect.objectContaining({ itemId: 'sibling-approval', state: 'resolved' }) });
    if (inputRecord === 'approvalFirst') expect(activities).toEqual([sibling, expected]);
    else if (inputRecord === 'inputFirst' || inputRecord === 'inputFirstHidden') expect(activities).toEqual([expected, sibling]);
    else if (inputRecord === 'approvalFirstMatching') expect(activities).toEqual([sibling, expected,
      expect.objectContaining({ id: 'sibling-approval', tool: expect.objectContaining({ status: 'declined' }) })]);
    else if (inputRecord === 'matchingInputUnmatched' || inputRecord === 'unmatchedInputMatching') {
      const omitted = expect.objectContaining({ approval: expect.objectContaining({ itemId: 'omitted-approval', state: 'resolved' }) });
      const matchedTool = expect.objectContaining({ id: 'sibling-approval', tool: expect.objectContaining({ status: 'declined' }) });
      expect(activities).toEqual(inputRecord === 'matchingInputUnmatched'
        ? [sibling, expected, omitted, matchedTool] : [omitted, expected, sibling, matchedTool]);
      const projectionPath = join(nativeHome, threadId + '.json');
      const projection = JSON.parse(readFileSync(projectionPath, 'utf8'));
      projection.turns[0].items = projection.turns[0].items.filter((item: { id: string }) =>
        item.id !== 'hidden-reasoning' && item.id !== 'empty-message');
      writeFileSync(projectionPath, JSON.stringify(projection));
      expect((await reopened.get(id)).messages).toEqual(history.messages);
    }
    else expect(activities).toEqual(inputRecord === 'readDisconnect' ? [
      expect.objectContaining({ id: 'before-input', tool: expect.objectContaining({ status: 'completed' }) }), expected,
      expect.objectContaining({ approval: expect.objectContaining({ itemId: 'approval-after-input', state: 'unconfirmed' }) }),
      expect.objectContaining({ id: 'after-input', tool: expect.objectContaining({ status: 'completed' }) }),
    ] : [expected]);
    if (inputRecord === 'verified') {
      await reopened.assign(id, projectId);
      await expect(reopened.get(id)).rejects.toMatchObject({ code: 'CODEX_CONVERSATION_NOT_FOUND' });
      await expect(reopened.get(id, 'other-project')).rejects.toMatchObject({ code: 'CODEX_CONVERSATION_NOT_FOUND' });
      const assigned = await reopened.get(id, projectId);
      expect(assigned.messages.find(message => message.id === live!.id)?.tool).toMatchObject({ ...identity, projectId, status });
    }
    for (const contents of [JSON.stringify(history), readFileSync(join(directory, `tool-inputs-${id}.json`), 'utf8')]) {
      expect(contents).not.toContain(secret);
      expect(contents).not.toContain(request!.token);
      expect(contents).not.toContain('同一工具项的不同问题');
    }
  });

it('原生提问等待回答时中断且写入连接失去读回，按原回合冷读并省略未经确认的模型', async () => {
  setFixtureModels(availableModels, { recordsDirectory: nativeHome, streaming: true, contextUsage: 100_000,
    interactive: 'input', inputRecord: 'unansweredReadDisconnect' });
  const chat = chats = new AgentChat(directory, 'test');
  const { id } = chat.create();
  const { nativeTurn, threadId, request } = await chat.send(id, '合成问题，留在等待');
  expect(request?.type).toBe('input');
  await chat.interrupt(id, nativeTurn!.id);
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  await chat.close();
  const reopened = chats = new AgentChat(directory, 'test');
  const detail = await reopened.get(id);
  const input = detail.messages.find(message => message.tool?.kind === 'requestUserInput');
  expect(input?.tool).toMatchObject({ threadId, turnId: nativeTurn!.id, itemId: 'interactive-tool', status: 'interrupted' });
  expect(input?.tool?.model).toBeUndefined();
  expect(detail.messages).toContainEqual(expect.objectContaining({ role: 'turn-status', turnStatus: 'interrupted' }));
});

it('项目预览流核验权限、续接同一回合并清理订阅', async () => {
  mapping!.close();
  const { access } = mapping = openMapping(join(root, 'workspace'), { defaultProjectParent: join(root, 'projects') });
  const projectId = 'streaming-project';
  const otherProject = 'other-project';
  const token = access.issue('human', [projectId]);
  const owner = access.authenticate(token);
  const admin = access.issue('human', ['*']);
  for (const id of [projectId, otherProject]) {
    const path = join(root, id);
    mkdirSync(path);
    mapping!.execute({ projectId: id, commandId: randomUUID(), type: 'project.create', expected: null,
      payload: { name: id, workspaceDirectory: { mode: 'existing', path } } }, access.authenticate(admin));
  }
  mapping!.execute({ projectId, commandId: randomUUID(), type: 'thought.create', expected: null,
    payload: { id: 'removed-card', title: '指引', text: '已删正文', x: 0, y: 0 } }, owner);
  const [card] = mapping!.read({ type: 'project', projectId }, owner).cards;
  mapping!.execute({ projectId, commandId: randomUUID(), type: 'thought.delete',
    expected: { thought: card!.versionId, body: card!.body.versionId, pose: card!.item.versionId,
      appearance: card!.appearance?.versionId ?? null, cardTags: card!.cardTags?.versionId ?? null }, payload: { id: card!.id } }, owner);

  setFixtureModels(availableModels, { recordsDirectory: nativeHome, streaming: true, answerWithMissingReference: true,
    rolloutMessages: 'pagedItems', requireNoCardTools: true });
  const chat = chats = new AgentChat(directory, 'test', {
    projectDirectory: id => mapping!.projectDirectory(id), allowSyntheticDirectory: () => true,
  });
  const shutdown = new AbortController();
  const app = createWorkspaceApp(mapping!, origin, () => new Response(''), chat, shutdown.signal);
  const { id } = chat.create(projectId);
  function request(path: string, { project = projectId, credential = token, body, signal, method = body ? 'POST' : 'GET' }: {
    project?: string; credential?: string; body?: object; signal?: AbortSignal; method?: 'GET' | 'POST' | 'HEAD';
  } = {}) {
    const query = project ? '?projectId=' + project : '';
    return app.request(endpoint + '/conversations/' + id + path + query, {
      headers: { origin, authorization: 'Bearer ' + credential, 'content-type': 'application/json' },
      ...(signal ? { signal } : {}),
      method, ...(body ? { body: JSON.stringify(body) } : {}),
    });
  }
  async function next(reader: ReadableStreamDefaultReader<Uint8Array>) {
    for (;;) {
      const result = await reader.read();
      if (result.done) return;
      const text = new TextDecoder().decode(result.value);
      if (text.startsWith('data: ')) return JSON.parse(text.slice(6));
    }
  }
  expect((await request('/preview', { project: '' })).status).toBe(403);
  expect((await request('/preview', { credential: admin, project: '' })).status).toBe(400);
  expect((await request('/preview', { project: otherProject })).status).toBe(403);
  expect((await request('/preview', { project: otherProject, credential: admin })).status).toBe(404);
  expect((await request('/preview', { credential: access.issue('agent', [projectId]) })).status).toBe(403);
  const cancellation = new AbortController();
  const opened = await request('/preview', { signal: cancellation.signal });
  expect(opened.status).toBe(200);
  expect(opened.headers.get('Content-Type')).toBe('text/event-stream');
  const reader = opened.body!.getReader();
  expect(await next(reader)).toMatchObject({ projectId, conversationId: id, state: 'idle' });
  const sent = await request('/turns', { body: { questionParts: ['核对资料', { kind: 'card', projectId, cardId: 'removed-card' }] } });
  expect(sent.status).toBe(202);
  const { nativeTurn, threadId } = await sent.json();
  const first = await next(reader);
  const visible = '正在生成的合成片段';
  expect(first).toMatchObject({ projectId, conversationId: id, threadId, turnId: nativeTurn.id, model,
    state: 'active', messages: [{ id: expect.any(String), text: visible }] });
  const projected = (await (await request('')).json()).messages.filter((row: { preview?: boolean }) => row.preview);
  expect(projected).toEqual([{ ...first.messages[0], role: 'assistant', preview: true }]);

  const failRead = join(nativeHome, 'fixture-reject-preview-read');
  writeFileSync(failRead, '');
  try {
    const uncertain = (await request('/preview', { credential: admin })).body!.getReader();
    expect(await next(uncertain)).toMatchObject({ state: 'unverified', revision: first.revision, messages: [] });
    await uncertain.cancel();
    const detail = await request('');
    expect(detail.status).toBe(200);
    const busy = await detail.json();
    expect(busy).toMatchObject({ busy: true, nativeTurn, nativePreviewRevision: first.revision,
      nativePreviewCheck: { revision: first.revision, unverified: true } });
    expect(busy.nativePreviewCheck.checkOrder).toBeGreaterThan(first.checkOrder);
    expect(busy.messages.some((row: { preview?: boolean }) => row.preview)).toBe(false);
  } finally { fs.unlinkSync(failRead); }
  const reverified = await (await request('')).json();
  expect(reverified.nativePreviewCheck).toMatchObject({ revision: first.revision });
  expect(reverified.nativePreviewCheck).not.toHaveProperty('unverified');
  expect(reverified.messages.filter((row: { preview?: boolean }) => row.preview)).toEqual(projected);

  const observe = vi.spyOn(chat, 'observeNativePreview');
  try {
    expect((await request('/preview', { method: 'HEAD', project: otherProject })).status).toBe(403);
    const head = await request('/preview', { method: 'HEAD' });
    expect(head.status).toBe(405);
    expect(head.headers.get('Allow')).toBe('GET');
    expect(head.body).toBeNull();
    expect(observe).not.toHaveBeenCalled();
  } finally { observe.mockRestore(); }

  const awaitingRevocation = next(reader);
  writeFileSync(join(nativeHome, 'fixture-hold-preview'), '');
  writeFileSync(join(nativeHome, threadId + '-second'), '');
  await expect.poll(() => existsSync(join(nativeHome, 'fixture-preview-held'))).toBe(true);
  access.revoke(owner.tokenHash);
  writeFileSync(join(nativeHome, 'fixture-release-preview'), '');
  await expect(awaitingRevocation).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  expect((await request('/preview')).status).toBe(401);

  const resumed = (await request('/preview', { credential: admin, signal: cancellation.signal })).body!.getReader();
  const second = await next(resumed);
  expect(second).toMatchObject({ projectId, conversationId: id, threadId, turnId: nativeTurn.id, model,
    state: 'active', messages: [{ id: first.messages[0].id, text: visible + '指引，第二段。' }] });
  expect(second.revision).toBeGreaterThan(first.revision);
  cancellation.abort();
  expect(await next(resumed)).toBeUndefined();

  const queuedToken = access.issue('human', [projectId]);
  const queuedPrincipal = access.authenticate(queuedToken);
  const validate = vi.spyOn(access, 'validate');
  let enqueued: NativePreviewUpdate | undefined;
  const publishNativePreview = chat.publishNativePreview.bind(chat);
  const publish = vi.spyOn(chat, 'publishNativePreview').mockImplementation((conversationId, project, send) =>
    publishNativePreview(conversationId, project, update => {
      send(update);
      enqueued = update;
    }));
  try {
    const queued = (await request('/preview', { credential: queuedToken })).body!.getReader();
    await expect.poll(() => enqueued).toMatchObject({ state: 'active', messages: second.messages });
    access.revoke(queuedPrincipal.tokenHash);
    await expect.poll(() => validate.mock.calls.some(([actor], index) =>
      actor.tokenHash === queuedPrincipal.tokenHash && validate.mock.results[index]?.type === 'throw')).toBe(true);
    await expect(queued.read()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  } finally {
    publish.mockRestore();
    validate.mockRestore();
  }

  const closing = (await request('/preview', { credential: admin })).body!.getReader();
  expect(await next(closing)).toMatchObject({ state: 'active', revision: second.revision });
  shutdown.abort();
  expect(await next(closing)).toBeUndefined();
});

it('在途回读确认本轮异模，即便随后恢复原模型且没有改派通知也一直隐藏', async () => {
  const chat = chats = new AgentChat(directory, 'test');
  setFixtureModels(availableModels, { preview: true, holdTurn: true });
  const { id } = chat.create();
  const first = await chat.send(id, '异模回读测试');
  const path = join(directory, 'no-project', first.threadId + '.json');
  const original = JSON.parse(readFileSync(path, 'utf8'));
  expect((await chat.get(id)).messages.at(-1)?.preview).toBe(true);
  for (const uncertain of [{ ...original, model: null }, { ...original, model: nativeDefaultModel, turns: [] }]) {
    writeFileSync(path, JSON.stringify(uncertain));
    expect((await chat.get(id)).messages.some(item => item.preview)).toBe(false);
  }
  expect(readFileSync(nativeRequests, 'utf8')).not.toContain('turn/interrupt');
  writeFileSync(path, JSON.stringify({ ...original, model: nativeDefaultModel }));
  expect(await chat.get(id)).toMatchObject({ messages: [], error: expect.stringContaining('已隐藏本轮内容') });
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  const restored = JSON.parse(readFileSync(path, 'utf8'));
  expect(restored.model).toBe(model);
  expect(readFileSync(nativeRequests, 'utf8').split('\n').filter(method => method === 'turn/interrupt')).toHaveLength(1);
  expect((await chat.get(id)).messages).toEqual([]);
  await chat.close();
  const reopened = chats = new AgentChat(directory, 'test');
  expect(await reopened.get(id)).toMatchObject({ messages: [], error: expect.stringContaining('已隐藏本轮内容') });
  await expect(reopened.send(id, '不能继续')).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
});

it.each([
  { interruptOutcome: 'interrupted', expected: 'Codex 已中断本轮。' },
  { interruptOutcome: 'completed', expected: 'Codex 已完成本轮。' },
  { interruptOutcome: 'unconfirmed', expected: '原生回合结果未确认。' },
] as const)('改派后按原生终态报告 $interruptOutcome', async ({ interruptOutcome, expected }) => {
  const chat = chats = new AgentChat(directory, 'test');
  setFixtureModels(availableModels, { reroutedModel: nativeDefaultModel, interruptOutcome });
  const { id } = chat.create();
  const accepted = await chat.send(id, '会被改派的合成问题');
  expect(accepted.nativeTurn?.id).toEqual(expect.any(String));
  writeFileSync(rerouteSignal, '', { mode: 0o600 });
  await expect.poll(() => readFileSync(nativeRequests, 'utf8')).toContain('turn/interrupt\n');
  const rejection = { messages: [], error: '见岔只允许 gpt-6-luna，已隐藏本轮内容。原生回合结果未确认。' };
  const reopenedWhileWaiting = new AgentChat(directory, 'test');
  try {
    expect(await chat.get(id)).toMatchObject({ ...rejection, busy: true });
    expect(await reopenedWhileWaiting.get(id)).toMatchObject(rejection);
  } finally {
    await reopenedWhileWaiting.close();
    writeFileSync(resultSignal, '', { mode: 0o600 });
  }
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  const result = await chat.get(id);
  expect(result).toMatchObject({ messages: [], rejectedTurnId: accepted.nativeTurn?.id,
    error: `见岔只允许 gpt-6-luna，已隐藏本轮内容。${expected}` });
  expect(result.nativeTurn).toBeUndefined();
  await chat.close();
  const reopened = chats = new AgentChat(directory, 'test');
  expect(await reopened.get(id)).toEqual(result);
});

it('终端成功续聊后回看新问答，旧的改派回合仍隐藏且不再提示', async () => {
  const chat = chats = new AgentChat(directory, 'test');
  setFixtureModels(availableModels, { reroutedModel: nativeDefaultModel });
  const { id } = chat.create();
  const { threadId } = await chat.send(id, '被改派的合成问题');
  writeFileSync(rerouteSignal, '', { mode: 0o600 });
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  expect((await chat.get(id)).error).toContain('gpt-6-luna');

  const path = join(directory, 'no-project', threadId + '.json');
  const native = JSON.parse(readFileSync(path, 'utf8'));
  native.turns.push({ id: 'terminal-turn', status: 'completed', items: [
    { id: 'terminal-user', type: 'userMessage', content: [{ type: 'text', text: '终端续聊问题' }] },
    { id: 'terminal-agent', type: 'agentMessage', text: '终端续聊回答' },
  ] });
  changeFixtureHistory(path, JSON.stringify(native));
  const result = await chat.get(id);
  expect(result).toMatchObject({ threadId, busy: false });
  expect(result.messages.map(message => message.text)).toEqual(['终端续聊问题', '终端续聊回答']);
  expect(result.error).toBeUndefined();
  await chat.close();
  const reopened = chats = new AgentChat(directory, 'test');
  expect(await reopened.get(id)).toEqual(result);
});

it('原生结果报告其他模型前，右栏轮询拿不到待核验的回答', async () => {
  const chat = chats = new AgentChat(directory, 'test');
  const app = createWorkspaceApp(mapping!, origin, () => new Response(''), chat);
  const human = mapping!.access.issue('human', ['*']);
  const headers = { Origin: origin, Authorization: 'Bearer ' + human };
  setFixtureModels(availableModels, { completedModel: nativeDefaultModel });
  const { id } = chat.create();
  const question = '结果模型不匹配的合成问题';
  await chat.send(id, question);
  // The fixture has already emitted its answer when the final model check begins.
  await expect.poll(() => readFileSync(nativeRequests, 'utf8')).toContain('thread/read\n');
  try {
    const busy = await app.request(endpoint + '/conversations/' + id, { headers });
    expect(busy.status).toBe(200);
    expect(await busy.json()).toMatchObject({ busy: true, messages: [{ role: 'user', text: question }] });
  } finally {
    writeFileSync(resultSignal, '', { mode: 0o600 });
  }
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  expect(await chat.get(id)).toMatchObject({
    messages: [],
    error: '见岔只允许 gpt-6-luna，已隐藏本轮内容。Codex 已完成本轮。',
  });
  await expect(chat.send(id, '下一条合成问题')).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
});

it.each([
  { recordedTurnStatus: 'interrupted', expected: '原生回合结果未确认。', blocked: 'CODEX_HISTORY_UNVERIFIED' },
  { delayedRecordedTurn: 'inProgress', expected: 'Codex 已完成本轮。', blocked: 'CODEX_HISTORY_UNVERIFIED' },
  { delayedRecordedTurn: 'inProgress', recordedTurnStatus: 'inProgress', expected: '原生回合结果未确认。', blocked: 'CODEX_TURN_ACTIVE' },
] as const)('异模回合按最终回读报告状态（%j），重开后仍隐藏内容并拦截续发', async ({ expected, blocked, ...behavior }) => {
  const { chat, id, threadId, post } = await startTerminalConversation();
  const index = join(directory, 'conversations.json');
  const previous = JSON.parse(readFileSync(index, 'utf8'))[0].checkpoint;
  const messages = (await chat.get(id)).messages;
  setFixtureModels(availableModels, { completedModel: nativeDefaultModel, ...behavior });
  const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
  expect(await terminal.request('thread/resume', { threadId })).toHaveProperty('result');
  expect(await terminal.request('turn/start', { threadId, input: [{ type: 'text', text: '终态冲突的合成问题' }] }))
    .toHaveProperty('result');
  writeFileSync(resultSignal, '', { mode: 0o600 });
  expect(await terminal.waitFor(frame => ['turn/completed', 'error'].includes(frame.method ?? ''))).toMatchObject({ method: 'error' });
  await terminal.disconnected;
  expect(JSON.stringify(terminal.frames)).not.toContain('错误模型的合成回答');
  const hidden = { busy: false, messages, error: '见岔只允许 gpt-6-luna，已隐藏本轮内容。' + expected };
  expect(await chat.get(id)).toMatchObject(hidden);
  await chat.close();
  const reopened = chats = new AgentChat(directory, 'test');
  expect(await reopened.get(id)).toMatchObject(hidden);
  expect(JSON.parse(readFileSync(index, 'utf8'))[0].checkpoint).toBe(previous);
  await expect(reopened.send(id, '异模回合后尝试续发')).rejects.toMatchObject({ code: blocked });
}, 15_000);

it('最终读取发现异模后，等待原生连接退出期间已隐藏本轮且可重开', async () => {
  const chat = chats = new AgentChat(directory, 'test');
  const { id } = chat.create();
  await chat.send(id, '上一轮问题');
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  const previous = (await chat.get(id)).messages;
  setFixtureModels(availableModels, { completedModel: nativeDefaultModel, holdClose: true });
  await chat.send(id, '最终读取才发现的异模问题');
  writeFileSync(resultSignal, '');
  await expect.poll(() => existsSync(join(nativeHome, 'writer-closing'))).toBe(true);
  const reopened = new AgentChat(directory, 'test');
  try {
    const rejected = { messages: previous, error: expect.stringContaining('已隐藏本轮内容') };
    expect(await chat.get(id)).toMatchObject({ ...rejected, busy: true });
    await expect(chat.send(id, '关闭期间的重试')).rejects.toMatchObject({ code: 'CODEX_TURN_ACTIVE' });
    expect(await reopened.get(id)).toMatchObject(rejected);
  } finally {
    writeFileSync(join(nativeHome, 'release-writer'), '');
    await reopened.close();
  }
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  expect((await chat.get(id)).error).toContain('Codex 已完成本轮');
});

it.each(['interruptError', 'noReply'] as const)('中断请求 %s 且没有终态通知时，短时结束等待并释放专属连接', async interruptOutcome => {
  const chat = chats = new AgentChat(directory, 'test');
  setFixtureModels(availableModels, { reroutedModel: nativeDefaultModel, interruptOutcome });
  const { id } = chat.create();
  await chat.send(id, '不会收到终态的合成问题');
  writeFileSync(rerouteSignal, '');
  await expect.poll(() => readFileSync(nativeRequests, 'utf8')).toContain('turn/interrupt\n');
  await expect.poll(async () => (await chat.get(id)).busy, { timeout: 4500 }).toBe(false);
  const pid = Number(readFileSync(join(nativeHome, 'writer-closing'), 'utf8'));
  expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
  const result = await chat.get(id);
  expect(result).toMatchObject({ messages: [], error: expect.stringContaining('原生回合结果未确认') });
  await chat.close();
  const reopened = chats = new AgentChat(directory, 'test');
  expect(await reopened.get(id)).toEqual(result);
}, 8000);

it('改派超时关闭连接时收到原生中断终态，退出后重开仍显示已中断', async () => {
  const chat = chats = new AgentChat(directory, 'test');
  setFixtureModels(availableModels, { reroutedModel: nativeDefaultModel, interruptOutcome: 'interruptedOnClose', holdClose: true });
  const { id } = chat.create();
  await chat.send(id, '只在关闭时收到终态的合成问题');
  writeFileSync(rerouteSignal, '');
  try {
    await expect.poll(() => existsSync(join(nativeHome, 'writer-closing')), { timeout: 4500 }).toBe(true);
    expect(await chat.get(id)).toMatchObject({ busy: true, messages: [] });
    await expect(chat.send(id, '关闭期间重试')).rejects.toMatchObject({ code: 'CODEX_TURN_ACTIVE' });
  } finally {
    writeFileSync(join(nativeHome, 'release-writer'), '');
  }
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  const result = await chat.get(id);
  expect(result).toMatchObject({ messages: [], error: expect.stringContaining('Codex 已中断本轮') });
  await chat.close();
  const reopened = chats = new AgentChat(directory, 'test');
  expect(await reopened.get(id)).toEqual(result);
}, 8000);

it.each([
  { withPrevious: false, source: 'terminal' },
  { withPrevious: true, source: 'terminal' },
  { withPrevious: true, source: 'workbench' },
])('原生历史没有拒绝轮时保留提示，直到 $source 续聊（含上一轮 $withPrevious）', async ({ withPrevious, source }) => {
  const chat = chats = new AgentChat(directory, 'test');
  const { id } = chat.create();
  if (withPrevious) {
    await chat.send(id, '上一轮合成问题');
    await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  }
  const previous = (await chat.get(id)).messages;
  setFixtureModels(availableModels, {
    reroutedModel: nativeDefaultModel, interruptOutcome: 'unconfirmed', omitRecordedTurn: true,
  });
  const { threadId, nativeTurn } = await chat.send(id, '改派后记录延迟的问题');
  writeFileSync(rerouteSignal, '');
  await expect.poll(() => readFileSync(nativeRequests, 'utf8')).toContain('turn/interrupt\n');
  writeFileSync(resultSignal, '');
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  const result = await chat.get(id);
  expect(result).toMatchObject({ messages: previous, rejectedTurnId: nativeTurn?.id, error: expect.stringContaining('原生回合结果未确认') });
  await chat.close();
  const reopened = chats = new AgentChat(directory, 'test');
  expect(await reopened.get(id)).toEqual(result);

  const nextQuestion = '改派后续聊的合成问题';
  const path = join(directory, 'no-project', threadId + '.json');
  const native = JSON.parse(readFileSync(path, 'utf8'));
  const originalRollout = readFileSync(native.path);
  if (source === 'workbench') {
    setFixtureModels(availableModels);
    await reopened.send(id, nextQuestion);
    await expect.poll(async () => (await reopened.get(id)).busy).toBe(false);
  } else {
    const laterTurn = { id: 'terminal-turn', status: 'completed', items: [
      { id: 'terminal-user', type: 'userMessage', content: [{ type: 'text', text: nextQuestion }] },
      { id: 'terminal-agent', type: 'agentMessage', text: '合成回答' },
    ] };
    if (withPrevious) {
      // A truncated read provides neither the rejected turn nor its predecessor.
      writeFileSync(path, JSON.stringify({ ...native, turns: [laterTurn] }));
      expect((await reopened.get(id)).error).toEqual(result.error);
    }
    native.turns.push(laterTurn);
    changeFixtureHistory(path, JSON.stringify(native));
  }
  const continued = await reopened.get(id);
  expect(continued.messages.map(message => message.text)).toEqual([...previous.map(message => message.text), nextQuestion, '合成回答']);
  expect(continued.error).toBeUndefined();
  expect(continued.rejectedTurnId).toBeUndefined();
  if (source === 'terminal') {
    await expect(reopened.send(id, '终端续聊后重试')).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
  } else {
    changeFixtureHistory(path, JSON.stringify(native), originalRollout); // Native rollback removes the continuation.
    expect(await reopened.get(id)).toEqual(result);
  }
});

it.each([
  { entry: '查看', withBoundary: false },
  { entry: '发送', withBoundary: false },
  { entry: '查看', withBoundary: true },
])('旧索引首次 $entry 匹配 checkpoint（拒绝前边界 $withBoundary）后，按仍在历史中的续聊显示状态', async ({ entry, withBoundary }) => {
  const chat = chats = new AgentChat(directory, 'test');
  const { id } = chat.create();
  const { threadId } = await chat.send(id, '拒绝前的问题');
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  const path = join(directory, 'no-project', threadId + '.json');
  const beforeContinuation = readFileSync(path);
  const beforeRollout = readFileSync(path + 'l');
  await chat.send(id, '旧版已成功续聊的问题');
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  const continued = await chat.get(id);
  const firstContinuation = JSON.parse(readFileSync(path, 'utf8'));
  if (withBoundary) {
    await chat.send(id, '旧版第二次续聊的问题');
    await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  }
  const legacyDetail = await chat.get(id);
  await chat.close();

  const file = join(directory, 'conversations.json');
  const [saved] = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify([{ ...saved, rejectedModelTurnId: 'absent-turn', continuedAfterRejection: true,
    ...(withBoundary ? { rejectedAfterTurnId: firstContinuation.turns[0].id } : {}),
  }]));
  const reopened = chats = new AgentChat(directory, 'test');
  const legacyRecording = readFileSync(path);
  const legacyRollout = readFileSync(path + 'l');
  if (entry === '查看') {
    expect(await reopened.get(id)).toEqual(legacyDetail);
  } else {
    await reopened.send(id, '升级后继续提问');
    await expect.poll(async () => (await reopened.get(id)).busy).toBe(false);
  }
  await reopened.close();
  const delayedRejection = { id: 'absent-turn', status: 'completed', items: [
    { id: 'rejected-answer', type: 'agentMessage', text: '延迟写入的异模回答' },
  ] };
  firstContinuation.turns.push(delayedRejection);
  changeFixtureHistory(path, JSON.stringify(firstContinuation));
  const restored = chats = new AgentChat(directory, 'test');
  expect(await restored.get(id)).toEqual(continued);
  await expect(restored.send(id, '追加后重试')).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
  changeFixtureHistory(path, legacyRecording, legacyRollout);
  expect(await restored.get(id)).toEqual(legacyDetail);
  changeFixtureHistory(path, beforeContinuation, beforeRollout);
  const rejected = await restored.get(id);
  expect(rejected).toMatchObject({
    messages: continued.messages.slice(0, 2), error: expect.stringContaining('原生回合结果未确认'),
  });
  const rolledBack = JSON.parse(beforeContinuation.toString('utf8'));
  rolledBack.turns.push(delayedRejection);
  changeFixtureHistory(path, JSON.stringify(rolledBack));
  expect(await restored.get(id)).toEqual(rejected);
  await expect(restored.send(id, '回退后重试')).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
});

it('旧 checkpoint 与已核验的第二轮续聊共存时，反复回看和重开都保留两份依据', async () => {
  const chat = chats = new AgentChat(directory, 'test');
  const { id } = chat.create();
  const { threadId } = await chat.send(id, '第一轮续聊');
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  const first = await chat.get(id);
  const path = join(directory, 'no-project', threadId + '.json');
  const firstRecording = readFileSync(path);
  const firstRollout = readFileSync(path + 'l');
  const index = join(directory, 'conversations.json');
  const [{ checkpoint: legacyContinuationCheckpoint }] = JSON.parse(readFileSync(index, 'utf8'));
  await chat.send(id, '第二轮续聊');
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  await chat.close();

  const native = JSON.parse(readFileSync(path, 'utf8'));
  const [firstTurn, secondTurn] = native.turns;
  const rejected = { id: 'delayed-rejection', status: 'completed', items: [
    { id: 'rejected-answer', type: 'agentMessage', text: '延迟写入的异模回答' },
  ] };
  const [saved] = JSON.parse(readFileSync(index, 'utf8'));
  writeFileSync(index, JSON.stringify([{ ...saved, rejectedModelTurnId: rejected.id,
    legacyContinuationCheckpoint, verifiedContinuationTurnId: secondTurn.id }]));
  const reopened = chats = new AgentChat(directory, 'test');
  const open = vi.spyOn(fs, 'openSync');
  syncBuiltinESMExports();
  try {
    for (let view = 0; view < 2; view++) {
      expect(await reopened.get(id)).toMatchObject({ busy: false, error: undefined });
    }
    expect(open.mock.calls.filter(([file]) => file === path + 'l')).toHaveLength(0);
  } finally {
    open.mockRestore();
    syncBuiltinESMExports();
  }
  changeFixtureHistory(path, firstRecording, firstRollout);
  expect(await reopened.get(id)).toEqual(first);
  expect(await reopened.get(id)).toEqual(first);
  changeFixtureHistory(path, JSON.stringify({ ...native, turns: [firstTurn, rejected] }));
  expect(await reopened.get(id)).toEqual(first);
  await reopened.close();

  const restored = chats = new AgentChat(directory, 'test');
  expect(await restored.get(id)).toEqual(first);
  changeFixtureHistory(path, JSON.stringify({ ...native, turns: [secondTurn, rejected] }));
  const result = await restored.get(id);
  expect(result.messages.map(message => message.text)).toEqual(['第二轮续聊', '合成回答']);
  expect(result.error).toBeUndefined();
  await expect(restored.send(id, '历史变化后重试')).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
  changeFixtureHistory(path, JSON.stringify({ ...native, turns: [rejected] }));
  expect(await restored.get(id)).toMatchObject({ messages: [], error: expect.stringContaining('已隐藏本轮内容') });
});

it('终端活跃时仅在拒绝提示依赖旧 checkpoint 时读取原生记录', async () => {
  const chat = chats = new AgentChat(directory, 'test');
  const { id } = chat.create();
  const { threadId } = await chat.send(id, '旧版续聊');
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  await chat.close();

  const index = join(directory, 'conversations.json');
  const [saved] = JSON.parse(readFileSync(index, 'utf8'));
  writeFileSync(index, JSON.stringify([{ ...saved, rejectedModelTurnId: 'delayed-rejection', continuedAfterRejection: true }]));
  const path = join(directory, 'no-project', threadId + '.json');
  const recorded = readFileSync(path);
  const native = JSON.parse(recorded.toString('utf8'));
  const raw = readFileSync(native.path);
  // The fixture process serves thread/read. The parent opens the raw recording only for a fingerprint.
  const recording = join(root, 'native-recording');
  const active = { ...native, path: recording, status: { type: 'active' } };
  const terminal = { ...active, turns: [...native.turns,
    { id: 'delayed-rejection', status: 'interrupted', items: [] },
    { id: 'terminal', status: 'inProgress', items: [] },
  ] };
  writeFileSync(recording, JSON.stringify(terminal));
  writeFileSync(path, JSON.stringify(terminal));
  const reopened = chats = new AgentChat(directory, 'test');
  const open = vi.spyOn(fs, 'openSync');
  syncBuiltinESMExports();
  try {
    for (let poll = 0; poll < 2; poll++) {
      expect(await reopened.get(id)).toMatchObject({ busy: true, error: undefined });
    }
    expect(open.mock.calls.filter(([file]) => file === recording)).toHaveLength(0);

    writeFileSync(recording, raw);
    writeFileSync(path, JSON.stringify(active));
    open.mockClear();
    expect(await reopened.get(id)).toMatchObject({ busy: true, error: undefined });
    expect(open.mock.calls.some(([file]) => file === recording)).toBe(true);
  } finally {
    open.mockRestore();
    syncBuiltinESMExports();
  }
});

it('旧索引续聊依据暂时无法保存时提示重启风险，再次查看可完成保存', async () => {
  const chat = chats = new AgentChat(directory, 'test');
  const { id } = chat.create();
  await chat.send(id, '拒绝后的首次成功续聊');
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  const continued = await chat.get(id);
  await chat.close();

  const index = join(directory, 'conversations.json');
  const [saved] = JSON.parse(readFileSync(index, 'utf8'));
  writeFileSync(index, JSON.stringify([{ ...saved, rejectedModelTurnId: 'absent-turn', continuedAfterRejection: true }]));
  const reopened = chats = new AgentChat(directory, 'test');
  const restoreIndex = blockIndexWrites();
  try {
    expect(await reopened.get(id)).toMatchObject({ messages: continued.messages, error: expect.stringMatching(/未保存.*重启/) });
  } finally {
    restoreIndex();
  }
  const path = join(directory, 'no-project', saved.threadId + '.json');
  const native = JSON.parse(readFileSync(path, 'utf8'));
  native.turns.push({ id: 'absent-turn', status: 'interrupted', items: [] });
  changeFixtureHistory(path, JSON.stringify(native));
  expect(await reopened.get(id)).toEqual(continued);
  await reopened.close();
  const restored = chats = new AgentChat(directory, 'test');
  expect(await restored.get(id)).toEqual(continued);
  await expect(restored.send(id, '索引恢复后重试')).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
});

it('旧索引缺少续聊标记时，按现有历史显示拒绝原因', async () => {
  const chat = chats = new AgentChat(directory, 'test');
  const { id } = chat.create();
  await chat.send(id, '旧索引中的合成问题');
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  await chat.close();
  const file = join(directory, 'conversations.json');
  const [saved] = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify([{ ...saved, rejectedModelTurnId: 'absent-turn' }]));
  const reopened = chats = new AgentChat(directory, 'test');
  expect((await reopened.get(id)).error).toContain('原生回合结果未确认');
  setFixtureModels(availableModels, { omitRecordedTurn: true });
  await reopened.send(id, '原生记录尚缺的续聊');
  await expect.poll(async () => (await reopened.get(id)).busy, { timeout: 3_000 }).toBe(false);
  expect((await reopened.get(id)).error).toContain('原生回合结果未确认');

  setFixtureModels(availableModels);
  const nextQuestion = '旧索引重开后续聊';
  await reopened.send(id, nextQuestion);
  await expect.poll(async () => (await reopened.get(id)).busy).toBe(false);
  const continued = await reopened.get(id);
  expect(continued.messages.map(message => message.text)).toEqual(['旧索引中的合成问题', '合成回答', nextQuestion, '合成回答']);
  expect(continued.error).toBeUndefined();
  const path = join(directory, 'no-project', saved.threadId + '.json');
  const firstContinuation = JSON.parse(readFileSync(path, 'utf8'));
  await reopened.send(id, '第二次续聊');
  await expect.poll(async () => (await reopened.get(id)).busy).toBe(false);
  const bothContinuations = await reopened.get(id);
  expect(bothContinuations.messages.at(-2)?.text).toBe('第二次续聊');
  await reopened.close();
  const restored = chats = new AgentChat(directory, 'test');
  expect(await restored.get(id)).toEqual(bothContinuations);

  const delayedRejection = { id: 'absent-turn', status: 'completed', items: [
    { id: 'rejected-answer', type: 'agentMessage', text: '延迟写入的异模回答' },
  ] };
  firstContinuation.turns.push(delayedRejection);
  changeFixtureHistory(path, JSON.stringify(firstContinuation));
  expect(await restored.get(id)).toEqual(continued);
  await expect(restored.send(id, '历史变化后重试')).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
  changeFixtureHistory(path, JSON.stringify({ ...firstContinuation, turns: [firstContinuation.turns[0], delayedRejection] }));
  expect(await restored.get(id)).toMatchObject({
    messages: continued.messages.slice(0, 2), error: expect.stringContaining('原生回合结果未确认'),
  });
});

function blockIndexWrites() {
  const index = join(directory, 'conversations.json');
  const original = join(root, 'original-index.json');
  renameSync(index, original);
  mkdirSync(index);
  return () => {
    rmdirSync(index);
    renameSync(original, index);
  };
}

it.each(['reroute', 'read'] as const)('在 %s 发现异模时索引写入失败，提示重启风险且继续过滤', async path => {
  const chat = chats = new AgentChat(directory, 'test');
  setFixtureModels(availableModels, path === 'read'
    ? { completedModel: nativeDefaultModel }
    : { reroutedModel: nativeDefaultModel, interruptOutcome: 'interrupted' });
  const { id } = chat.create();
  await chat.send(id, '索引故障时的合成问题');
  const restoreIndex = blockIndexWrites();
  try {
    if (path === 'reroute') {
      writeFileSync(rerouteSignal, '');
      await expect.poll(() => readFileSync(nativeRequests, 'utf8')).toContain('turn/interrupt\n');
      expect(await chat.get(id)).toMatchObject({ busy: true, messages: [], error: expect.stringContaining('重启') });
    }
    writeFileSync(resultSignal, '');
    await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
    await expect(chat.send(id, '保存失败后重试')).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
    const result = await chat.get(id);
    expect(result.messages).toEqual([]);
    expect(result.error).toMatch(/未保存.*重启/);
  } finally {
    restoreIndex();
    writeFileSync(resultSignal, '');
  }
  chat.create(); // The next successful index write includes this conversation, too.
  const saved = await chat.get(id);
  expect(saved.error).toContain('已隐藏本轮内容');
  expect(saved.error).not.toContain('未保存');
  await chat.close();
  const reopened = chats = new AgentChat(directory, 'test');
  expect(await reopened.get(id)).toEqual(saved);
});

it('改派标记第一次未保存时，收尾重试保存未确认的拒绝回合', async () => {
  const chat = chats = new AgentChat(directory, 'test');
  setFixtureModels(availableModels, { reroutedModel: nativeDefaultModel, interruptOutcome: 'unconfirmed' });
  const { id } = chat.create();
  await chat.send(id, '短暂索引故障的合成问题');
  const restoreIndex = blockIndexWrites();
  try {
    writeFileSync(rerouteSignal, '');
    await expect.poll(() => readFileSync(nativeRequests, 'utf8')).toContain('turn/interrupt\n');
    expect((await chat.get(id)).error).toContain('未保存');
  } finally {
    restoreIndex();
    writeFileSync(resultSignal, '');
  }
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  await chat.close();
  const reopened = chats = new AgentChat(directory, 'test');
  expect(await reopened.get(id)).toMatchObject({
    messages: [], error: '见岔只允许 gpt-6-luna，已隐藏本轮内容。原生回合结果未确认。',
  });
});

it('项目对话按授权和项目隔离，未获目录推理资格时不启动任何原生进程', async () => {
  mapping!.close();
  mapping = openMapping(join(root, 'workspace'), { defaultProjectParent: join(root, 'projects') });
  const ownerToken = mapping.access.issue('human', ['*']);
  const owner = mapping.access.authenticate(ownerToken);
  for (const projectId of ['research-a', 'research-b']) {
    mapping.execute({ type: 'project.create', commandId: 'create', projectId, expected: null,
      payload: { name: projectId, workspaceDirectory: { mode: 'default' } } }, owner);
  }
  chats = new AgentChat(directory, 'test', { projectDirectory: id => mapping!.projectDirectory(id) });
  const app = createWorkspaceApp(mapping, origin, () => new Response(''), chats);
  const request = (path: string, projectId: string | null, body?: unknown, token = ownerToken) =>
    app.request(endpoint + '/conversations' + path + (projectId ? '?projectId=' + projectId : ''), {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Origin: origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const a = await request('', 'research-a', {});
  expect(a.status).toBe(201);
  const { id } = await a.json() as { id: string };
  for (const scope of ['research-b', null]) {
    expect(await (await request('', scope)).json()).toMatchObject({ conversations: [] });
    for (const [suffix, body] of [['', undefined], ['/terminal', {}], ['/turns', { text: '合成问题' }]] as const)
      expect((await request('/' + id + suffix, scope, body)).status).toBe(404);
  }
  const limited = mapping.access.issue('human', ['research-b']);
  expect((await request('/' + id, 'research-a', undefined, limited)).status).toBe(403);
  expect((await request('', null, undefined, limited)).status).toBe(403);
  const projectPath = mapping.projectDirectory('research-a')!.path;
  writeFileSync(join(projectPath, 'AGENTS.md'), '本地合成占位');
  expect(await (await request('', 'research-a')).json()).toMatchObject({ workspaceDirectory: projectPath, conversations: [{ id }] });
  expect((await request('/' + id + '/turns', 'research-a', { text: '合成问题', synthetic: true })).status).toBe(400);
  for (const [suffix, body] of [['/terminal', {}], ['/turns', { text: '合成问题' }]] as const)
    expect(await (await request('/' + id + suffix, 'research-a', body)).json()).toMatchObject({ code: 'CODEX_PROJECT_CONTEXT_BLOCKED' });
  expect(existsSync(nativeRequests)).toBe(false);
});

it.skipIf(process.platform !== 'darwin')('正式项目用本机 ChatGPT 开始并续聊，允许项目目录读取并隔离工作台及其他项目', async () => {
  const dataPath = join(root, 'workspace');
  const parent = join(root, 'projects');
  const ownDirectory = join(parent, 'current');
  const nested = join(ownDirectory, 'nested');
  const dataProject = join(dataPath, 'blocked-project');
  mapping!.close();
  mapping = openMapping(dataPath, { defaultProjectParent: parent });
  mkdirSync(nested, { recursive: true });
  mkdirSync(dataProject);
  const own = join(ownDirectory, 'own.txt');
  const parentFile = join(parent, 'parent.txt');
  const nestedFile = join(nested, 'nested.txt');
  const workspaceFile = join(dataPath, 'workspace.txt');
  writeFileSync(own, '本项目独有的合成内容');
  writeFileSync(parentFile, '父项目中的合成内容');
  writeFileSync(nestedFile, '子项目中的合成内容');
  writeFileSync(workspaceFile, '工作台中的合成内容');
  writeFileSync(join(ownDirectory, 'AGENTS.md'), '本项目原生指令');
  writeFileSync(join(nativeHome, 'AGENTS.md'), '用户原生指令');
  const { access } = mapping!;
  const token = access.issue('human', ['*']);
  const owner = access.authenticate(token);
  const projectId = 'plan-current';
  for (const [id, path] of [[projectId, ownDirectory], ['plan-parent', parent],
    ['plan-nested', '/System/Volumes/Data' + nested], ['plan-workspace', dataProject]] as const) {
    mapping!.execute({ type: 'project.create', commandId: 'create', projectId: id, expected: null,
      payload: { name: id, workspaceDirectory: { mode: 'existing', path } } }, owner);
  }
  expect(mapping!.projectDirectory('plan-nested')?.path).toBe('/System/Volumes/Data' + nested);
  const host = { nativeProjectPlan: true as const, projectDirectory: (id: string) => mapping!.projectDirectory(id),
    protectedProjectRoots: () => mapping!.boundDirectoryPaths() };
  const config = { recordsDirectory: nativeHome, firstSessionHeader: 'native', rolloutMessages: 'pagedItems',
    textRollout: 'native', nativeReadPaths: [own, parentFile, nestedFile, workspaceFile], requireNoCardTools: true,
    nativeProjectInstructions: 'combined' } as const;
  setFixtureModels(availableModels, config);
  let chat = chats = new AgentChat(directory, 'test', host);
  let app = createWorkspaceApp(mapping!, origin, () => new Response(''), chat);
  const request = (path: string, body?: object, project = projectId, accessToken = token) =>
    app.request(endpoint + '/conversations' + path + '?projectId=' + project, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Origin: origin, Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    });
  const created = await request('', {});
  expect(created.status).toBe(201);
  const { id } = await created.json() as { id: string };
  const route = '/' + id + '/turns';
  const agent = access.issue('agent', [projectId]);
  expect((await request(route, { text: '未授权' }, projectId, agent)).status).toBe(403);
  expect((await request(route, { questionParts: ['读卡片', { kind: 'card', projectId, cardId: 'private-card' }] })).status).toBe(403);
  const blocked = chat.create('plan-workspace');
  expect(await (await request('/' + blocked.id + '/turns', { text: '数据目录内不可启动' }, 'plan-workspace')).json())
    .toMatchObject({ code: 'CODEX_PROJECT_CONTEXT_BLOCKED' });
  expect(existsSync(nativeRequests)).toBe(false);

  setFixtureModels(availableModels, { ...config, unchangedNativeHooks: true });
  expect(await (await request(route, { text: '仍启用回调脚本时应拒绝' })).json())
    .toMatchObject({ code: 'CODEX_PROJECT_CONTEXT_BLOCKED' });
  expect(readFileSync(nativeRequests, 'utf8')).not.toContain('thread/start');
  setFixtureModels(availableModels, { ...config, unchangedNativeIntegrations: true });
  expect(await (await request(route, { text: '仍启用原生 MCP 时应拒绝' })).json())
    .toMatchObject({ code: 'CODEX_PROJECT_CONTEXT_BLOCKED' });
  expect(readFileSync(nativeRequests, 'utf8')).not.toContain('thread/start');
  setFixtureModels(availableModels, { ...config, changedNativeProfile: true });
  expect(await (await request(route, { text: '网络权限失配应拒绝' })).json()).toMatchObject({ code: 'CODEX_PROJECT_CONTEXT_BLOCKED' });
  expect(readFileSync(nativeRequests, 'utf8')).not.toContain('thread/start');
  setFixtureModels(availableModels, { ...config, nativeInstructionSource: parentFile });
  expect(await (await request(route, { text: '父项目指令应拒绝' })).json()).toMatchObject({ code: 'CODEX_PROJECT_CONTEXT_BLOCKED' });
  expect(readFileSync(nativeRequests, 'utf8')).not.toContain('turn/start');

  setFixtureModels(availableModels, config);
  writeFileSync(nativeAccount, JSON.stringify({ type: 'apiKey', expiresAt: Date.now() + 60_000 }));
  const apiKey = await request(route, { text: '应拒绝 API key 登录' });
  expect(apiKey.status).toBe(401);
  expect(readFileSync(nativeRequests, 'utf8')).toContain('account/read');
  expect(readFileSync(nativeRequests, 'utf8').match(/thread\/start/g)).toHaveLength(1);
  writeFileSync(nativeAccount, JSON.stringify({ expiresAt: Date.now() + 60_000 }));
  const first = await request(route, { text: '读取当前项目的合成文件' });
  expect(first.status).toBe(202);
  const { threadId } = await first.json() as { threadId: string };
  const read = async () => chat.get(id, projectId);
  await expect.poll(async () => (await read()).busy).toBe(false);
  const { messages, error } = await read();
  expect(error).toBeUndefined();
  const commandResults = messages.filter(message => message.role === 'tool').map(message => message.text);
  expect(commandResults).toHaveLength(4);
  expect(commandResults[0]).toContain('本项目独有的合成内容');
  expect(commandResults.slice(1).every(output => output.includes('读取被拒绝'))).toBe(true);
  const index = join(directory, 'conversations.json');
  const firstIndex = readFileSync(index, 'utf8');
  expect(JSON.parse(firstIndex)).toContainEqual(expect.objectContaining({ id, nativeProjectPlanThreadId: threadId, checkpoint: expect.any(String) }));

  await chat.close();
  const legacy = JSON.parse(firstIndex) as { id: string; nativeProjectPlanThreadId?: string }[];
  for (const entry of legacy) delete entry.nativeProjectPlanThreadId;
  writeFileSync(index, JSON.stringify(legacy));
  chat = chats = new AgentChat(directory, 'test', host);
  app = createWorkspaceApp(mapping!, origin, () => new Response(''), chat);
  expect((await request(route, { text: '未核验旧对话' })).status).toBe(403);
  await chat.close();
  writeFileSync(index, firstIndex);
  chat = chats = new AgentChat(directory, 'test', host);
  app = createWorkspaceApp(mapping!, origin, () => new Response(''), chat);

  const checkpoint = () => JSON.parse(readFileSync(index, 'utf8')).find((entry: { id: string }) => entry.id === id).checkpoint;
  const beforeIdleTerminal = checkpoint();
  setFixtureModels(availableModels, { ...config, terminalSettings: 'onClose' });
  const idleTerminal = await connectTerminal(await request('/' + id + '/terminal', {}), threadId);
  expect(await idleTerminal.request('thread/resume', { threadId })).toHaveProperty('result');
  await idleTerminal.close();
  await expect.poll(checkpoint).not.toBe(beforeIdleTerminal);

  setFixtureModels(availableModels, { ...config, holdTurn: true, abortBeforeMessage: 'native', nativeReadPaths: [] });
  const aborted = await request(route, { text: '原生输入落盘前中断' });
  expect(aborted.status).toBe(202);
  const { activeTurnId } = await aborted.json() as { activeTurnId: string };
  expect((await request('/' + id + '/interrupt', { turnId: activeTurnId })).status).toBe(200);
  await expect.poll(async () => (await read()).busy).toBe(false);
  expect((await read()).error).toBe('此回合已中断。');
  setFixtureModels(availableModels, { ...config, nativeProjectInstructions: 'project-combined' });

  const staleTerminal = await connectTerminal(await request('/' + id + '/terminal', {}), threadId);
  expect(await staleTerminal.request('thread/resume', { threadId })).toHaveProperty('result');
  const newlyProtected = join(ownDirectory, 'newly-protected');
  mkdirSync(newlyProtected);
  mapping!.execute({ type: 'project.create', commandId: 'create', projectId: 'plan-newly-protected', expected: null,
    payload: { name: 'plan-newly-protected', workspaceDirectory: { mode: 'existing', path: newlyProtected } } }, owner);
  const beforeStaleTurn = readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)?.length;
  expect(await staleTerminal.request('turn/start', { threadId, input: [{ type: 'text', text: '旧终端访问范围' }] }))
    .toMatchObject({ error: { message: '项目文件夹的访问范围已变化，请在工作台重新生成终端接续命令。' } });
  expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)?.length).toBe(beforeStaleTurn);

  const terminal = await connectTerminal(await request('/' + id + '/terminal', {}), threadId);
  await staleTerminal.disconnected;
  expect(await terminal.request('thread/resume', { threadId })).toHaveProperty('result');
  expect(await terminal.request('turn/start', { threadId, input: [{ type: 'text', text: '终端接续' }] })).toHaveProperty('result');
  expect(await terminal.waitFor(frame => frame.method === 'turn/completed')).toMatchObject({ params: { threadId } });
  await expect.poll(async () => (await read()).busy).toBe(false);
  expect((await read()).error).toBeUndefined();

  setFixtureModels(availableModels, { ...config, interactive: 'command' });
  expect((await request(route, { text: '本轮由用户处理原生审批' })).status).toBe(202);
  await terminal.disconnected;
  await expect.poll(async () => (await read()).request).toMatchObject({
    type: 'command', approvalAvailable: false, token: expect.any(String),
  });
  const tokenForApproval = (await read()).request!.token;
  expect(await (await request('/' + id + '/requests/' + tokenForApproval, { decision: 'accept' })).json())
    .toMatchObject({ code: 'CODEX_TOOL_CONTEXT_BLOCKED' });
  expect((await request('/' + id + '/requests/' + tokenForApproval, { decision: 'decline' })).status).toBe(200);
  await expect.poll(async () => (await read()).busy).toBe(false);
  expect((await read()).error).toBeUndefined();
  const beforeChangedInput = checkpoint();
  setFixtureModels(availableModels, { ...config, changedNativeInput: true });
  const changed = await request(route, { text: '原始问题应与记录一致' });
  expect(changed.status).toBe(202);
  expect(await changed.json()).toMatchObject({ threadId });
  await expect.poll(async () => (await read()).busy).toBe(false);
  expect((await read()).error).toContain('无法核实来源的记录');
  expect(checkpoint()).toBe(beforeChangedInput);
  expect(await (await request(route, { text: '历史失配后停止续发' })).json()).toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });

  for (const nativeProjectInstructions of ['wrong-source', 'foreign-directory', 'missing-source', 'different-snapshot'] as const) {
    const badContext = chat.create(projectId);
    setFixtureModels(availableModels, { ...config, nativeProjectInstructions });
    expect((await request('/' + badContext.id + '/turns', { text: '拒绝来源或工作目录不符的指令' })).status).toBe(202);
    await expect.poll(async () => (await chat.get(badContext.id, projectId)).busy).toBe(false);
    expect((await chat.get(badContext.id, projectId)).error).toContain('无法核实来源的记录');
  }
}, 15_000);

it.skipIf(process.platform !== 'darwin').each([
  ['reasoning', { nativeConfigurationUpdate: 'reasoning' }, true],
  ['foreignEffort', { nativeConfigurationUpdate: 'foreignEffort' }, false],
  ['foreignSetting', { nativeConfigurationUpdate: 'foreignSetting' }, false],
  ['paired', { nativeToolDelta: 'paired' }, true],
  ['unpaired', { nativeToolDelta: 'unpaired' }, false],
  ['wrongKey', { nativeToolDelta: 'wrongKey' }, false],
  ['newTool', { nativeToolDelta: 'newTool' }, false],
  ['foreignText', { nativeToolDelta: 'foreignText' }, false],
  ['preInputTool', { nativeToolDelta: 'preInputTool' }, false],
  ['hiddenWorld', { nativeToolDelta: 'hiddenWorld' }, false],
] as const)('原生上下文更新 %s 的项目历史续聊', async (_, behavior, allowed) => {
  const projectId = 'native-settings';
  const cwd = join(root, projectId);
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'AGENTS.md'), '本项目合成指令');
  writeFileSync(join(nativeHome, 'AGENTS.md'), '本机合成指令');
  const host = { nativeProjectPlan: true as const,
    projectDirectory: () => inspectProjectDirectory(cwd), protectedProjectRoots: () => [cwd] };
  setFixtureModels(availableModels, { recordsDirectory: nativeHome, firstSessionHeader: 'native',
    rolloutMessages: 'pagedItems', textRollout: 'native', ...behavior });
  const chat = chats = new AgentChat(directory, 'test', host);
  const { id } = chat.create(projectId);
  const first = await chat.send(id, '第一轮', projectId);
  expect(first.threadId).toBeTruthy();
  const read = () => chat.get(id, projectId);
  await expect.poll(async () => (await read()).busy).toBe(false);
  await chat.send(id, '第二轮', projectId);
  await expect.poll(async () => (await read()).busy).toBe(false);
  if (allowed) {
    expect((await read()).error).toBeUndefined();
    expect(await chat.send(id, '第三轮', projectId)).toMatchObject({ threadId: first.threadId });
    await expect.poll(async () => (await read()).busy).toBe(false);
  } else {
    expect((await read()).error).toContain('无法核实来源');
    await expect(chat.send(id, '第三轮', projectId)).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
  }
  expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(allowed ? 3 : 2);
});

it.skipIf(process.platform !== 'darwin').each([
  ['afterRecord', 'textOnly', true],
  ['afterRecord', 'developerText', false],
  ['afterRecord', 'worldState', false],
  ['afterRecord', 'overbroadFilesystem', false],
  ['afterRecord', 'missingInlineSettings', false],
  ['beforeRecord', 'textOnly', false],
] as const)('起始回执丢失 %s（首轮上下文 %s）后重开只对账原生派发', async (loseNativeStartReply, firstNativeBootstrap, mayContinue) => {
  const projectId = 'native-dispatch';
  const cwd = join(root, projectId);
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'AGENTS.md'), '本项目合成指令');
  writeFileSync(join(nativeHome, 'AGENTS.md'), '本机合成指令');
  const host = { nativeProjectPlan: true as const, projectDirectory: () => inspectProjectDirectory(cwd),
    protectedProjectRoots: () => [cwd] };
  const behavior = { recordsDirectory: nativeHome, firstSessionHeader: 'native',
    rolloutMessages: 'pagedItems', textRollout: 'native' } as const;
  setFixtureModels(availableModels, { ...behavior, loseNativeStartReply, firstNativeBootstrap });
  let chat = chats = new AgentChat(directory, 'test', host);
  const { id } = chat.create(projectId);
  await expect(chat.send(id, '相同问题', projectId)).rejects.toMatchObject({ code: 'CODEX_NATIVE_DISPATCH_UNCONFIRMED' });
  expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(1);
  await chat.close();
  setFixtureModels(availableModels, behavior);
  chat = chats = new AgentChat(directory, 'test', host);
  const history = await chat.get(id, projectId);
  if (mayContinue) {
    expect(history.error).toBeUndefined();
    const second = await chat.send(id, '相同问题', projectId);
    expect(second.threadId).toBe(history.threadId);
    await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
    const users = (await chat.get(id, projectId)).messages.filter(message => message.role === 'user');
    expect(users.map(message => message.text)).toEqual(['相同问题', '相同问题']);
    expect(users[0]?.id).not.toBe(users[1]?.id);
  } else {
    expect(history).toMatchObject({ nativeDispatch: { status: 'checking' }, error: expect.stringContaining('暂无法确认发送结果') });
    await expect(chat.send(id, '相同问题', projectId)).rejects.toMatchObject({ code: 'CODEX_NATIVE_DISPATCH_UNCONFIRMED' });
  }
  expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(mayContinue ? 2 : 1);
});

it.skipIf(process.platform !== 'darwin')('原生完成通知缺失时以官方回读结案，并在重启后继续原线程', async () => {
  const projectId = 'native-readback';
  const cwd = join(root, projectId);
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'AGENTS.md'), '本项目合成指令');
  writeFileSync(join(nativeHome, 'AGENTS.md'), '本机合成指令');
  const host = { nativeProjectPlan: true as const, projectDirectory: () => inspectProjectDirectory(cwd),
    protectedProjectRoots: () => [cwd] };
  const behavior = { recordsDirectory: nativeHome, firstSessionHeader: 'native',
    rolloutMessages: 'pagedItems', textRollout: 'native' } as const;
  setFixtureModels(availableModels, { ...behavior, omitNativeCompletion: true });
  let chat = chats = new AgentChat(directory, 'test', host);
  const { id } = chat.create(projectId);
  const started = await chat.send(id, '通知缺失', projectId);
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  expect(await chat.get(id, projectId)).toMatchObject({ nativeTurn: { id: started.activeTurnId, status: 'completed' } });
  await chat.close();
  chat = chats = new AgentChat(directory, 'test', host);
  setFixtureModels(availableModels, behavior);
  expect(await chat.send(id, '重启后续发', projectId)).toMatchObject({ threadId: started.threadId });
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(2);
});

it.skipIf(process.platform !== 'darwin').each(['reasoning', 'exec', 'overbroadNativeTurnContext'] as const)(
  '原生派发断线后，可见问答相同但仅 rollout 含 %s 时保留原请求待核对', async change => {
  const projectId = 'native-dispatch-hidden-output';
  const cwd = join(root, projectId);
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'AGENTS.md'), '本项目合成指令');
  writeFileSync(join(nativeHome, 'AGENTS.md'), '本机合成指令');
  const host = { nativeProjectPlan: true as const, projectDirectory: () => inspectProjectDirectory(cwd),
    protectedProjectRoots: () => [cwd] };
  const behavior = { recordsDirectory: nativeHome, firstSessionHeader: 'native',
    rolloutMessages: 'pagedItems', textRollout: 'native' } as const;
  const useResumedThread = change === 'overbroadNativeTurnContext';
  setFixtureModels(availableModels, behavior);
  let chat = chats = new AgentChat(directory, 'test', host);
  const { id } = chat.create(projectId);
  if (useResumedThread) {
    await chat.send(id, '已核验的第一轮', projectId);
    await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  }
  setFixtureModels(availableModels, { ...behavior, loseNativeStartReply: 'afterRecord',
    ...(useResumedThread ? { overbroadNativeTurnContext: true } : { firstNativeBootstrap: 'textOnly', hiddenNativeOutput: change }) });
  await expect(chat.send(id, '可见的本机问题', projectId)).rejects.toMatchObject({ code: 'CODEX_NATIVE_DISPATCH_UNCONFIRMED' });
  await chat.close();

  setFixtureModels(availableModels, behavior);
  chat = chats = new AgentChat(directory, 'test', host);
  const result = await chat.get(id, projectId);
  expect(result.messages.map(message => message.text)).toEqual([
    ...(useResumedThread ? ['已核验的第一轮', '合成回答'] : []), '可见的本机问题', '合成回答',
  ]);
  expect(result).toMatchObject({ nativeDispatch: { status: 'checking' }, error: expect.stringContaining('暂无法确认发送结果') });
  await expect(chat.send(id, '可见的本机问题', projectId)).rejects.toMatchObject({ code: 'CODEX_NATIVE_DISPATCH_UNCONFIRMED' });
  expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(useResumedThread ? 2 : 1);
});

it.skipIf(process.platform !== 'darwin').each([true, false])('受控终端通过原生回读按顺序收到一次终态（通知缺失：%s）', async omitNativeCompletion => {
  const projectId = 'native-terminal-completion';
  const cwd = join(root, projectId);
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'AGENTS.md'), '本项目合成指令');
  writeFileSync(join(nativeHome, 'AGENTS.md'), '本机合成指令');
  const host = { nativeProjectPlan: true as const, projectDirectory: () => inspectProjectDirectory(cwd),
    protectedProjectRoots: () => [cwd] };
  const behavior = { recordsDirectory: nativeHome, firstSessionHeader: 'native',
    rolloutMessages: 'pagedItems', textRollout: 'native' } as const;
  setFixtureModels(availableModels, behavior);
  const chat = chats = new AgentChat(directory, 'test', host);
  const { id } = chat.create(projectId);
  const { threadId } = await chat.send(id, '右栏的问题', projectId);
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);

  setFixtureModels(availableModels, { ...behavior, omitNativeCompletion });
  const offer = await chat.terminal(id, projectId);
  const terminal = await connectTerminal(Response.json(offer, { status: 201 }), threadId!);
  expect(await terminal.request('thread/resume', { threadId })).toHaveProperty('result');
  const question = '受控终端的问题';
  const start = await terminal.request('turn/start', { threadId, input: [{ type: 'text', text: question }] });
  const turnId = (start.result as { turn: { id: string } }).turn.id;
  expect(await terminal.waitFor(frame => frame.method === 'turn/completed')).toMatchObject({
    params: { threadId, turn: { id: turnId, status: 'completed', items: [
      { type: 'userMessage', content: [{ text: question }] },
      { type: 'agentMessage', text: '合成回答' },
    ] } },
  });
  await terminal.close();
  expect(terminal.frames.filter(frame => frame.method?.startsWith('turn/') || frame.method?.startsWith('item/'))
    .map(frame => frame.method)).toEqual(['turn/started', 'item/completed', 'item/completed', 'turn/completed']);
  expect(await chat.get(id, projectId)).toMatchObject({ threadId, nativeTurn: { id: turnId, status: 'completed' } });
});

it.skipIf(process.platform !== 'darwin')('原生项目线程重启后保留目录身份，同一路径被替换时只能回看原对话', async () => {
  const projectId = 'native-folder-identity';
  const cwd = join(root, projectId);
  const moved = cwd + '-moved';
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'AGENTS.md'), '本项目合成指令');
  writeFileSync(join(nativeHome, 'AGENTS.md'), '本机合成指令');
  let binding = inspectProjectDirectory(cwd);
  const host = { nativeProjectPlan: true as const, projectDirectory: () => binding,
    protectedProjectRoots: () => [binding.path] };
  setFixtureModels(availableModels, { recordsDirectory: nativeHome, firstSessionHeader: 'native',
    rolloutMessages: 'pagedItems', textRollout: 'native', verifiedNativeWriter: true });
  let chat = chats = new AgentChat(directory, 'test', host);
  const { id } = chat.create(projectId);
  const first = await chat.send(id, '原文件夹中的问题', projectId);
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  await chat.close();

  renameSync(cwd, moved);
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'AGENTS.md'), '另一文件夹的合成指令');
  binding = inspectProjectDirectory(cwd);
  chat = chats = new AgentChat(directory, 'test', host);
  expect(await chat.get(id, projectId)).toMatchObject({ threadId: first.threadId,
    messages: expect.arrayContaining([expect.objectContaining({ role: 'user', text: '原文件夹中的问题' })]) });
  await expect(chat.send(id, '不得在替换后的文件夹执行', projectId))
    .rejects.toMatchObject({ code: 'PROJECT_DIRECTORY_CHANGED', message: expect.stringContaining('原工作文件夹') });
  expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(1);

  binding = inspectProjectDirectory(moved);
  expect(await chat.send(id, '用户重选搬走的原文件夹', projectId)).toMatchObject({ threadId: first.threadId, nativeCwd: moved });
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  expect((await chat.get(id, projectId)).error).toBeUndefined();
  expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(2);
});

it.skipIf(process.platform !== 'darwin')('只重验同一个旧项目线程的第二轮并幂等更新目标恢复记录', async () => {
  const projectId = 'native-old-checkpoint';
  const cwd = join(root, projectId);
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'AGENTS.md'), '本项目合成指令');
  writeFileSync(join(nativeHome, 'AGENTS.md'), '本机合成指令');
  const binding = inspectProjectDirectory(cwd);
  const host = { nativeProjectPlan: true as const, projectDirectory: () => binding,
    protectedProjectRoots: () => [cwd] };
  setFixtureModels(availableModels, { recordsDirectory: nativeHome, firstSessionHeader: 'native',
    rolloutMessages: 'pagedItems', textRollout: 'native', nativeConfigurationUpdate: 'reasoning', nativeToolDelta: 'paired', legacyProjectedCommand: true });
  let chat = chats = new AgentChat(directory, 'test', host);
  const { id } = chat.create(projectId);
  const unrelated = chat.create('unrelated');
  const indexPath = join(directory, 'conversations.json');
  const first = await chat.send(id, '前一轮', projectId);
  const threadId = first.threadId!;
  const file = join(nativeHome, threadId + '.jsonl');
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  const beforeIndex = JSON.parse(readFileSync(indexPath, 'utf8'));
  const beforeBytes = readFileSync(file);
  await chat.send(id, '已完成但被旧版本封锁', projectId);
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  const secondTurn = (await chat.get(id, projectId)).nativeTurn;
  expect(secondTurn).toMatchObject({ id: expect.any(String), status: 'completed' });
  const found = JSON.parse(readFileSync(join(nativeHome, threadId + '.json'), 'utf8'));
  const bytes = readFileSync(file);
  const digest = (content: Buffer) => createHash('sha256').update(content).digest('hex');
  await chat.close();
  const target = beforeIndex.find((entry: { id: string }) => entry.id === id);
  delete target.nativeProjectDirectoryIdentity;
  target.unverifiedResult = { turnId: secondTurn!.id, status: 'completed' };
  writeFileSync(indexPath, JSON.stringify(beforeIndex));
  chat = chats = new AgentChat(directory, 'test', host);
  const proof = { id, projectId, threadId, cwd, directoryIdentity: binding.identity, path: file, model,
    predecessorId: found.turns[0].id, turnId: secondTurn!.id, clientId: found.turns[1].items[0].clientId,
    inputHash: hashText('已完成但被旧版本封锁'), oldCheckpoint: digest(beforeBytes), beforeSize: beforeBytes.length,
    rolloutHash: digest(bytes) } as const;
  await expect(chat.recoverNativeProjectCheckpoint({ ...proof, rolloutHash: '0'.repeat(64) }, true))
    .rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
  expect(await chat.recoverNativeProjectCheckpoint(proof, false)).toMatchObject({ changed: false, eligible: true });
  expect(JSON.parse(readFileSync(indexPath, 'utf8'))).toEqual(beforeIndex);
  expect(await chat.recoverNativeProjectCheckpoint(proof, true)).toMatchObject({ changed: true });
  expect(await chat.recoverNativeProjectCheckpoint(proof, true)).toMatchObject({ changed: false, eligible: false });
  const recovered = JSON.parse(readFileSync(indexPath, 'utf8'));
  expect(recovered.find((entry: { id: string }) => entry.id === id)?.nativeProjectDirectoryIdentity).toBe(binding.identity);
  expect(recovered.find((entry: { id: string }) => entry.id === unrelated.id))
    .toEqual(beforeIndex.find((entry: { id: string }) => entry.id === unrelated.id));
  expect(readFileSync(file).equals(bytes)).toBe(true);
  expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(2);
  expect((await chat.get(id, projectId)).error).toBeUndefined();
});

it.skipIf(process.platform !== 'darwin').each(['hidden','hiddenSettings','missingFilesystemDeny','addedFilesystemRead'] as const)(
  '原生 writer 接续前再次核验完整记录；前一次回读后新增 %s 不会发送', async nativeResumeAppend => {
  const projectId = 'native-writer';
  const cwd = join(root, projectId);
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'AGENTS.md'), '本项目合成指令');
  writeFileSync(join(nativeHome, 'AGENTS.md'), '本机合成指令');
  const host = { nativeProjectPlan: true as const, projectDirectory: () => inspectProjectDirectory(cwd),
    protectedProjectRoots: () => [cwd] };
  const behavior = { recordsDirectory: nativeHome, firstSessionHeader: 'native',
    rolloutMessages: 'pagedItems', textRollout: 'native', verifiedNativeWriter: true } as const;
  setFixtureModels(availableModels, behavior);
  let chat = chats = new AgentChat(directory, 'test', host);
  const { id } = chat.create(projectId);
  await chat.send(id, '此前已核验的项目输入', projectId);
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  setFixtureModels(availableModels, { ...behavior, nativeResumeAppend });
  await expect(chat.send(id, '会话被另一个写入方修改', projectId)).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
  await chat.close();
  setFixtureModels(availableModels, behavior);
  chat = chats = new AgentChat(directory, 'test', host);
  await expect(chat.send(id, '重启后同样不能运行', projectId)).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
  expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(1);
});

it.skipIf(process.platform !== 'darwin')('受核验原生 writer 的正式回执允许重开续聊时保留原生遥测', async () => {
  const projectId = 'native-owned';
  const cwd = join(root, projectId);
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'AGENTS.md'), '本项目合成指令');
  writeFileSync(join(nativeHome, 'AGENTS.md'), '本机合成指令');
  const host = { nativeProjectPlan: true as const, projectDirectory: () => inspectProjectDirectory(cwd),
    protectedProjectRoots: () => [cwd] };
  const behavior = { recordsDirectory: nativeHome, firstSessionHeader: 'native',
    rolloutMessages: 'pagedItems', textRollout: 'native', verifiedNativeWriter: true, ownedRolloutTelemetry: true } as const;
  setFixtureModels(availableModels, behavior);
  let chat = chats = new AgentChat(directory, 'test', host);
  const { id } = chat.create(projectId);
  const first = await chat.send(id, '使用持锁写入者', projectId);
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  expect((await chat.get(id, projectId)).error).toBeUndefined();
  await chat.close();
  setFixtureModels(availableModels, { ...behavior, nativeResumeAppend: 'settings' });
  chat = chats = new AgentChat(directory, 'test', host);
  const next = await chat.send(id, '重开继续', projectId);
  expect(next.threadId).toBe(first.threadId);
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  expect((await chat.get(id, projectId)).error).toBeUndefined();
  expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(2);
});

it.skipIf(process.platform !== 'darwin')('原生项目权限分轮派发，重启读回，并拒绝改用相同请求身份', async () => {
  const projectId = 'native-permission';
  const cwd = join(root, projectId);
  mapping!.close();
  mapping = openMapping(join(root, 'workspace'), { defaultProjectParent: join(root, 'projects') });
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'AGENTS.md'), '本项目合成指令');
  writeFileSync(join(nativeHome, 'AGENTS.md'), '本机合成指令');
  const { access } = mapping!;
  const token = access.issue('human', ['*']);
  mapping!.execute({ type: 'project.create', commandId: 'create', projectId, expected: null,
    payload: { name: projectId, workspaceDirectory: { mode: 'existing', path: cwd } } }, access.authenticate(token));
  const host = { nativeProjectPlan: true as const, projectDirectory: (id: string) => mapping!.projectDirectory(id),
    protectedProjectRoots: () => mapping!.boundDirectoryPaths() };
  const behavior = { recordsDirectory: nativeHome, firstSessionHeader: 'native',
    rolloutMessages: 'pagedItems', textRollout: 'native', verifiedNativeWriter: true } as const;
  setFixtureModels(availableModels, behavior);
  let chat = chats = new AgentChat(directory, 'test', host);
  const { id } = chat.create(projectId);
  let app = createWorkspaceApp(mapping!, origin, () => new Response(''), chat);
  const post = (action: string, body: object) => app.request(`${endpoint}/conversations/${id}/${action}?projectId=${projectId}`, {
    method: 'POST', headers: { Origin: origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const send = (text: string, nativeRequestId: string, approvalPolicy: 'on-request' | 'never') =>
    post('turns', { text, nativeRequestId, approvalPolicy });
  const first = await chat.send(id, '旧入口使用项目默认权限', projectId);
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  expect((await chat.get(id, projectId)).nativeProjectPermissions).toBeUndefined();
  const request = randomUUID();
  setFixtureModels(availableModels, { ...behavior, nativeOpenApprovalMismatch: true });
  const refused = await send('本轮禁止申请提升权限', randomUUID(), 'never');
  expect(refused.status).toBe(403);
  expect(await refused.json()).toMatchObject({ code: 'CODEX_PROJECT_CONTEXT_BLOCKED' });
  expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(1);
  setFixtureModels(availableModels, { ...behavior, nativeResumeAppend: 'settings' });
  const second = await send('本轮禁止申请提升权限', request, 'never');
  expect(second.status).toBe(202);
  expect(await second.json()).toMatchObject({ threadId: first.threadId });
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  await chat.close();
  chat = chats = new AgentChat(directory, 'test', host);
  app = createWorkspaceApp(mapping!, origin, () => new Response(''), chat);
  const readback = await chat.get(id, projectId);
  expect(readback.nativeProjectPermissions).toMatchObject({
    threadId: first.threadId, turnId: readback.nativeTurn?.id, approvalPolicy: 'never',
  });
  const reused = await send('本轮禁止申请提升权限', request, 'on-request');
  expect(reused.status).toBe(409);
  expect(await reused.json()).toMatchObject({ code: 'CODEX_DISPATCH_PERMISSION_CHANGED' });

  setFixtureModels(availableModels, { ...behavior, terminalSettings: 'onClose' });
  const terminal = await connectTerminal(await post('terminal', {}), first.threadId!);
  expect(await terminal.request('thread/resume', { threadId: first.threadId })).toHaveProperty('result');
  await terminal.close();
  await expect.poll(async () => (await chat.get(id, projectId)).nativeProjectPermissions).toEqual(readback.nativeProjectPermissions);

  setFixtureModels(availableModels, { ...behavior, nativeResumeAppend: 'settings' });
  expect((await send('下一轮恢复默认权限', randomUUID(), 'on-request')).status).toBe(202);
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  expect((await chat.get(id, projectId)).nativeProjectPermissions).toMatchObject({ threadId: first.threadId, approvalPolicy: 'on-request' });
  expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(3);
});

it.skipIf(process.platform !== 'darwin').each([
  ['missing', false], ['mismatch', false], ['mismatch', true],
] as const)('原生项目权限回合证据 %s、丢回执 %s 时，保留已知终态并阻止续发', async (nativeTurnPermission, lostReply) => {
    const projectId = 'native-permission-proof';
    const cwd = join(root, projectId);
    mkdirSync(cwd);
    writeFileSync(join(cwd, 'AGENTS.md'), '本项目合成指令');
    writeFileSync(join(nativeHome, 'AGENTS.md'), '本机合成指令');
    const host = { nativeProjectPlan: true as const, projectDirectory: () => inspectProjectDirectory(cwd),
      protectedProjectRoots: () => [cwd] };
    const behavior = { recordsDirectory: nativeHome, firstSessionHeader: 'native',
      rolloutMessages: 'pagedItems', textRollout: 'native', verifiedNativeWriter: true } as const;
    setFixtureModels(availableModels, behavior);
    let chat = chats = new AgentChat(directory, 'test', host);
    const { id } = chat.create(projectId);
    await chat.send(id, '既有原生问题', projectId);
    await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
    setFixtureModels(availableModels, { ...behavior, nativeTurnPermission, ...(lostReply && { loseNativeStartReply: 'afterRecord' }) });
    const nativeRequestId = randomUUID();
    const result = chat.send(id, '权限回读失败的合成问题', projectId, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, { nativeRequestId, approvalPolicy: 'never', confirmedMaterials: undefined, onDispatchNotStarted: () => {} });
    if (lostReply) await expect(result).rejects.toMatchObject({ code: 'CODEX_NATIVE_DISPATCH_UNCONFIRMED' });
    else await result;
    await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
    await chat.close();
    chat = chats = new AgentChat(directory, 'test', host);
    const detail = await chat.get(id, projectId);
    expect(detail.nativeProjectPermissions).toBeUndefined();
    expect(detail.nativeProjectPermissionsMismatch).toBe(nativeTurnPermission === 'mismatch' ? true : undefined);
    expect(detail.nativeProjectPermissionUnverified).toBe(true);
    expect(detail.nativeTurn).toMatchObject({ status: 'completed' });
    expect(detail.nativeDispatch).toMatchObject({ requestId: nativeRequestId, status: 'blocked', turnId: detail.nativeTurn?.id });
  });

it.skipIf(process.platform !== 'darwin').each(['draining', 'resume-crash', 'resume-no-append', 'foreign-tail', 'removed-during-recovery'] as const)(
  '原生设置已追加但回合未派发 %s 时，保留前轮实效并能用新请求继续', async stopped => {
    const projectId = 'native-permission-not-sent';
    const cwd = join(root, projectId);
    mkdirSync(cwd);
    writeFileSync(join(cwd, 'AGENTS.md'), '本项目合成指令');
    writeFileSync(join(nativeHome, 'AGENTS.md'), '本机合成指令');
    const host = { nativeProjectPlan: true as const, projectDirectory: () => inspectProjectDirectory(cwd),
      protectedProjectRoots: () => [cwd] };
    const behavior = { recordsDirectory: nativeHome, firstSessionHeader: 'native',
      rolloutMessages: 'pagedItems', textRollout: 'native', verifiedNativeWriter: true, nativeTurnPermission: 'verified' } as const;
    setFixtureModels(availableModels, behavior);
    let chat = chats = new AgentChat(directory, 'test', host);
    const { id } = chat.create(projectId);
    const send = (nativeRequestId: string, approvalPolicy: 'on-request' | 'never') =>
      chat.send(id, '合成的项目权限请求', projectId, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        { nativeRequestId, approvalPolicy, confirmedMaterials: undefined, onDispatchNotStarted: () => {} });
    const first = await send(randomUUID(), 'on-request');
    await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
    const prior = (await chat.get(id, projectId)).nativeProjectPermissions;
    expect(prior).toMatchObject({ threadId: first.threadId, approvalPolicy: 'on-request' });
    const requestId = randomUUID();
    setFixtureModels(availableModels, { ...behavior,
      ...(stopped !== 'resume-no-append' && { nativeResumeAppend: stopped === 'foreign-tail' ? 'hiddenSettings' : 'settings' }),
      ...(stopped === 'draining' ? { nativeStartRejection: 'draining' } : { holdResume: 'all' }) });
    if (stopped === 'draining') {
      await expect(send(requestId, 'never')).rejects.toMatchObject({ code: 'CODEX_DISPATCH_NOT_STARTED' });
      await chat.close();
    } else {
      const sending = send(requestId, 'never').catch(() => undefined);
      if (stopped === 'resume-no-append') {
        await expect.poll(() => readFileSync(nativeRequests, 'utf8').includes('thread/resume')).toBe(true);
      } else {
        const path = join(nativeHome, first.threadId + '.jsonl');
        await expect.poll(() => readFileSync(path, 'utf8').includes('"approval_policy":"never"')).toBe(true);
      }
      await chat.close();
      await sending;
    }
    setFixtureModels(availableModels, { ...behavior, nativeResumeAppend: 'settings' });
    chat = chats = new AgentChat(directory, 'test', host);
    if (stopped === 'removed-during-recovery') {
      setFixtureModels(availableModels, { ...behavior, holdReaderClose: true });
      const retry = send(randomUUID(), 'on-request').then(result => ({ result }), error => ({ error }));
      try {
        await expect.poll(() => existsSync(join(nativeHome, 'reader-closing'))).toBe(true);
        await chat.remove(id, projectId);
      } finally { writeFileSync(join(nativeHome, 'release-reader'), ''); }
      expect(await retry).toMatchObject({ error: { code: 'CODEX_CONVERSATION_NOT_FOUND' } });
      expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(1);
      return;
    }
    const restored = await chat.get(id, projectId);
    if (stopped === 'foreign-tail') {
      expect(restored.nativeProjectPermissions).toBeUndefined();
      expect(restored.nativeDispatch).toMatchObject({ requestId, status: 'checking', phase: 'opening' });
      expect(restored.error).toContain('本轮未发送，历史未核验，暂不能续聊。');
      await expect(send(randomUUID(), 'on-request')).rejects.toMatchObject({ code: 'CODEX_NATIVE_DISPATCH_UNCONFIRMED' });
      expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(1);
      return;
    }
    expect(restored.nativeProjectPermissions).toEqual(prior);
    expect(restored.nativeDispatch).toMatchObject({ requestId, status: 'not-sent' });
    expect((await send(randomUUID(), 'on-request')).threadId).toBe(first.threadId);
    await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
    expect((await chat.get(id, projectId)).nativeProjectPermissions?.approvalPolicy).toBe('on-request');
  });

it.skipIf(process.platform !== 'darwin').each([
  ['on-request', 'native'], ['never', 'native'], ['never', 'unknownMcpAttribution'], ['never', 'missingMarker'],
] as const)('项目权限 %s 在原生输入前中断，按 %s 证据核验续发', async (approval, abortBeforeMessage) => {
  const projectId = 'native-permission-abort';
  const cwd = join(root, projectId);
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'AGENTS.md'), '本项目合成指令');
  writeFileSync(join(nativeHome, 'AGENTS.md'), '本机合成指令');
  const host = { nativeProjectPlan: true as const, projectDirectory: () => inspectProjectDirectory(cwd),
    protectedProjectRoots: () => [cwd] };
  const behavior = { recordsDirectory: nativeHome, firstSessionHeader: 'native',
    rolloutMessages: 'pagedItems', textRollout: 'native', verifiedNativeWriter: true, nativeTurnPermission: 'verified' } as const;
  setFixtureModels(availableModels, behavior);
  let chat = chats = new AgentChat(directory, 'test', host);
  const { id } = chat.create(projectId);
  const send = (approvalPolicy: 'on-request' | 'never') => chat.send(id, '中断合成输入', projectId, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, { nativeRequestId: randomUUID(), approvalPolicy,
      confirmedMaterials: undefined, onDispatchNotStarted: () => {} });
  const first = await send('on-request');
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  setFixtureModels(availableModels, { ...behavior, holdTurn: true, abortBeforeMessage });
  const second = await send(approval);
  const index = join(directory, 'conversations.json');
  const unfinished = readFileSync(index);
  await chat.interrupt(id, second.nativeTurn!.id, projectId);
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  const activeReceipt = await chat.get(id, projectId);
  if (abortBeforeMessage !== 'native') {
    expect.soft(activeReceipt.nativeDispatch).toMatchObject({ status: 'blocked' });
    expect.soft(activeReceipt.nativeProjectPermissions).toBeUndefined();
    await chat.close();
    writeFileSync(index, unfinished);
    chat = chats = new AgentChat(directory, 'test', host);
    expect((await chat.get(id, projectId)).nativeDispatch?.status).not.toBe('interrupted');
    return;
  }
  expect(activeReceipt.nativeDispatch).toMatchObject({ status: 'interrupted' });
  await chat.close();
  if (approval === 'never') writeFileSync(index, unfinished); // Simulate a crash before the terminal index write.
  chat = chats = new AgentChat(directory, 'test', host);
  const interrupted = await chat.get(id, projectId);
  expect(interrupted.nativeDispatch).toMatchObject({ status: 'interrupted' });
  expect(interrupted.nativeProjectPermissions).toBeUndefined();
  setFixtureModels(availableModels, behavior);
  expect((await send('on-request')).threadId).toBe(first.threadId);
});

it.skipIf(process.platform !== 'darwin')('区分原生线程被另一端占用和 ChatGPT 套餐达到额度', async () => {
  const projectId = 'native-availability';
  const cwd = join(root, projectId);
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'AGENTS.md'), '本项目合成指令');
  writeFileSync(join(nativeHome, 'AGENTS.md'), '本机合成指令');
  const host = { nativeProjectPlan: true as const, projectDirectory: () => inspectProjectDirectory(cwd),
    protectedProjectRoots: () => [cwd] };
  const behavior = { recordsDirectory: nativeHome, firstSessionHeader: 'native',
    rolloutMessages: 'pagedItems', textRollout: 'native' } as const;
  setFixtureModels(availableModels, { ...behavior, failedTurn: true, nativeFailureReason: 'usageLimitExceeded' });
  let chat = chats = new AgentChat(directory, 'test', host);
  const { id } = chat.create(projectId);
  await chat.send(id, '测试套餐额度提示', projectId);
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  expect((await chat.get(id, projectId)).error).toContain('套餐用量限制');
  await chat.close();
  chat = chats = new AgentChat(directory, 'test', host);
  expect((await chat.get(id, projectId)).error).toContain('套餐用量限制');
  setFixtureModels(availableModels, { ...behavior, nativeWriterBusy: true });
  await expect(chat.send(id, '另一端占用时应拦截', projectId)).rejects.toMatchObject({ code: 'CODEX_TURN_ACTIVE' });
  expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(1);
});

it.skipIf(process.platform !== 'darwin').each(['missingThread', 'draining', 'unrelatedThread'] as const)(
  '原生 turn/start 拒绝 %s 只有明确未入队才可保存为未发送', async nativeStartRejection => {
  const projectId = 'native-start-rejection';
  const cwd = join(root, projectId);
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'AGENTS.md'), '本项目合成指令');
  writeFileSync(join(nativeHome, 'AGENTS.md'), '本机合成指令');
  const host = { nativeProjectPlan: true as const, projectDirectory: () => inspectProjectDirectory(cwd),
    protectedProjectRoots: () => [cwd] };
  const behavior = { recordsDirectory: nativeHome, firstSessionHeader: 'native',
    rolloutMessages: 'pagedItems', textRollout: 'native' } as const;
  setFixtureModels(availableModels, behavior);
  let chat = chats = new AgentChat(directory, 'test', host);
  const { id } = chat.create(projectId);
  const { threadId } = await chat.send(id, '既有项目回合', projectId);
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  const requestId = randomUUID();
  const question = '核对明确拒绝后的项目输入';
  const submit = (nativeRequestId: string) => chat.send(id, question, projectId, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, { nativeRequestId, confirmedMaterials: undefined, onDispatchNotStarted: () => {} });
  setFixtureModels(availableModels, { ...behavior, nativeStartRejection });
  await expect(submit(requestId)).rejects.toMatchObject({
    code: nativeStartRejection === 'unrelatedThread' ? 'CODEX_NATIVE_DISPATCH_UNCONFIRMED' : 'CODEX_DISPATCH_NOT_STARTED',
  });
  await chat.close();
  setFixtureModels(availableModels, behavior);
  chat = chats = new AgentChat(directory, 'test', host);
  const admitted = nativeStartRejection === 'unrelatedThread';
  const status = admitted ? 'completed' : 'not-sent';
  expect(await chat.get(id, projectId)).toMatchObject({ threadId, nativeDispatch: { requestId, status } });
  expect(await submit(requestId)).toMatchObject({ threadId, nativeDispatch: { requestId, status } });
  expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(2);
  if (!admitted) {
    expect(await submit(randomUUID())).toMatchObject({ threadId });
    await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
    expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(3);
  }
  expect((await chat.get(id, projectId)).messages.filter(message => message.role === 'user').map(message => message.text))
    .toEqual(['既有项目回合', question]);
});

it.skipIf(process.platform !== 'darwin').each(['thread/start','turn/start'] as const)('在原生 %s 回执边界索引写入失败可按证据恢复', async fault => {
  const projectId = 'native-index-write';
  const cwd = join(root, projectId);
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'AGENTS.md'), '本项目合成指令');
  writeFileSync(join(nativeHome, 'AGENTS.md'), '本机合成指令');
  const host = { nativeProjectPlan: true as const, projectDirectory: () => inspectProjectDirectory(cwd),
    protectedProjectRoots: () => [cwd] };
  setFixtureModels(availableModels, { recordsDirectory: nativeHome, firstSessionHeader: 'native',
    rolloutMessages: 'pagedItems', textRollout: 'native', firstNativeBootstrap: 'textOnly' });
  const chat = chats = new AgentChat(directory, 'test', host);
  const { id } = chat.create(projectId);
  const original = CodexConnection.prototype.call;
  let restoreIndex: (() => void) | undefined;
  const faulted = vi.spyOn(CodexConnection.prototype, 'call').mockImplementation(async function(this: CodexConnection, method, params) {
    const response = await original.call(this, method, params);
    if (method === fault) restoreIndex = blockIndexWrites();
    return response;
  });
  try {
    if (fault === 'thread/start') {
      await expect(chat.send(id, '保存后才可派发', projectId)).rejects.toMatchObject({ code: 'CODEX_DISPATCH_NOT_STARTED' });
      expect(readFileSync(nativeRequests, 'utf8')).not.toContain('turn/start');
    } else {
      await chat.send(id, '只恢复原派发', projectId);
      await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
      expect((await chat.get(id, projectId)).nativeDispatch?.status).toBe('checking');
      expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(1);
    }
  } finally {
    faulted.mockRestore();
    restoreIndex?.();
  }
  if (fault === 'thread/start') await chat.send(id, '保存后才可派发', projectId);
  await expect.poll(async () => (await chat.get(id, projectId)).nativeDispatch?.status).toBe('completed');
  expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(1);
});

it.skipIf(process.platform !== 'darwin')('原生 resume 只追加设置且派发索引写入失败后，可以重启并续发原对话', async () => {
  const projectId = 'native-resume-index-write';
  const cwd = join(root, projectId);
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'AGENTS.md'), '本项目合成指令');
  writeFileSync(join(nativeHome, 'AGENTS.md'), '本机合成指令');
  const host = { nativeProjectPlan: true as const, projectDirectory: () => inspectProjectDirectory(cwd),
    protectedProjectRoots: () => [cwd] };
  const behavior = { recordsDirectory: nativeHome, firstSessionHeader: 'native',
    rolloutMessages: 'pagedItems', textRollout: 'native', verifiedNativeWriter: true } as const;
  setFixtureModels(availableModels, behavior);
  let chat = chats = new AgentChat(directory, 'test', host);
  const { id } = chat.create(projectId);
  const first = await chat.send(id, '已核验的先前回合', projectId);
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);

  setFixtureModels(availableModels, { ...behavior, nativeResumeAppend: 'settings' });
  const original = CodexConnection.prototype.call;
  let restoreIndex: (() => void) | undefined;
  const faulted = vi.spyOn(CodexConnection.prototype, 'call').mockImplementation(async function(this: CodexConnection, method, params) {
    const response = await original.call(this, method, params);
    if (method === 'thread/resume') restoreIndex = blockIndexWrites();
    return response;
  });
  try {
    await expect(chat.send(id, '保留未发出的原稿', projectId)).rejects.toMatchObject({ code: 'CODEX_DISPATCH_NOT_STARTED' });
    expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(1);
  } finally {
    faulted.mockRestore();
    restoreIndex?.();
  }
  await chat.close();
  setFixtureModels(availableModels, behavior);
  chat = chats = new AgentChat(directory, 'test', host);
  expect(await chat.send(id, '保留未发出的原稿', projectId)).toMatchObject({ threadId: first.threadId });
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  expect((await chat.get(id, projectId)).error).toBeUndefined();
  expect(readFileSync(nativeRequests, 'utf8').match(/turn\/start/g)).toHaveLength(2);
});

it('隔离宿主的项目双会话分别在绑定 cwd 启动和恢复，核验回显、文件身份和独立历史', async () => {
  mapping!.close();
  mapping = openMapping(join(root, 'workspace'), { defaultProjectParent: join(root, 'projects') });
  const owner = mapping.access.authenticate(mapping.access.issue('human', ['*']));
  const projectId = 'synthetic-project';
  mapping.execute({ type: 'project.create', commandId: 'create', projectId, expected: null,
    payload: { name: projectId, workspaceDirectory: { mode: 'default' } } }, owner);
  const binding = mapping.projectDirectory(projectId)!;
  const host = { projectDirectory: (id: string) => mapping!.projectDirectory(id),
    allowSyntheticDirectory: (entry: { identity: string }) => entry.identity === binding.identity };
  const chat = chats = new AgentChat(directory, 'test', host);
  setFixtureModels(availableModels, { recordsDirectory: nativeHome });
  const threads: string[] = [];
  for (const question of ['价格', '销量']) {
    const { id } = chat.create(projectId);
    expect(await chat.get(id, projectId)).toMatchObject({ threadId: null, messages: [] });
    const first = await chat.send(id, question, projectId);
    expect(first).toMatchObject({ nativeCwd: binding.path, model });
    await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
    const second = await chat.send(id, question + '追问', projectId);
    expect(second).toMatchObject({ threadId: first.threadId, nativeCwd: binding.path, model });
    await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
    const history = await chat.get(id, projectId);
    expect(history.messages.filter(message => message.role === 'user').map(message => message.text))
      .toEqual([question, question + '追问']);
    threads.push(first.threadId!);
  }
  expect(new Set(threads).size).toBe(2);
  for (const behavior of [{ inheritedTurn: true }, { startId: threads[0]! }]) {
    const empty = chat.create(projectId);
    const before = readFileSync(nativeRequests, 'utf8').length;
    setFixtureModels(availableModels, { recordsDirectory: nativeHome, ...behavior });
    await expect(chat.send(empty.id, '必须新建', projectId)).rejects.toMatchObject({ code: 'CODEX_THREAD_NOT_NEW' });
    expect(readFileSync(nativeRequests, 'utf8').slice(before)).not.toContain('turn/start');
    expect(await chat.get(empty.id, projectId)).toMatchObject({ threadId: null, messages: [] });
  }
  expect(readdirSync(binding.path)).toEqual([]);
  await chat.close();
  const normal = chats = new AgentChat(directory, 'test', { projectDirectory: host.projectDirectory });
  const saved = normal.list(projectId).find(item => item.threadId)!;
  expect(await normal.get(saved.id, projectId)).toMatchObject({ threadId: saved.threadId, nativeCwd: binding.path });
  await expect(normal.send(saved.id, '恢复', projectId)).rejects.toMatchObject({ code: 'CODEX_PROJECT_CONTEXT_BLOCKED' });
  await expect(normal.terminal(saved.id, projectId)).rejects.toMatchObject({ code: 'CODEX_PROJECT_CONTEXT_BLOCKED' });
  await normal.close();
  const reopened = chats = new AgentChat(directory, 'test', host);
  const before = readFileSync(nativeRequests, 'utf8').length;
  setFixtureModels(availableModels, { recordsDirectory: nativeHome, reportedCwd: root });
  await expect(reopened.send(saved.id, '错误回显', projectId)).rejects.toMatchObject({ code: 'CODEX_CWD_MISMATCH' });
  expect(readFileSync(nativeRequests, 'utf8').slice(before)).not.toContain('turn/start');
  renameSync(binding.path, binding.path + '-moved');
  mkdirSync(binding.path);
  await expect(reopened.send(saved.id, '目录被替换', projectId)).rejects.toMatchObject({ code: 'PROJECT_DIRECTORY_UNAVAILABLE' });
});

it.each(['command', 'file'] as const)('无项目 named read-only 不能批准外部范围的原生 %s 请求', async interactive => {
  const chat = chats = new AgentChat(directory, 'test', { projectDirectory: () => null, protectedProjectRoots: () => [] });
  const post = terminalWorkspacePost(chat);
  const { id } = chat.create();
  setFixtureModels(availableModels, { interactive, approvalFilePath: '../other-scope', legacyNamedReadOnly: true });
  const start = await post('/' + id + '/turns', { text: '合成隔离校验' });
  expect(start.status).toBe(202);
  const { request } = await start.json() as { request: { token: string } };
  const approve = '/' + id + '/requests/' + request.token;
  expect(await (await post(approve, { decision: 'accept' })).json()).toMatchObject({ code: 'CODEX_TOOL_CONTEXT_BLOCKED' });
  expect((await post(approve, { decision: 'decline' })).status).toBe(200);
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  expect((await chat.get(id)).messages).toEqual(expect.arrayContaining([
    expect.objectContaining({ approval: expect.objectContaining({ state: 'confirmed', decision: 'decline' }) }),
  ]));
  expect(existsSync(join(directory, 'no-project', 'synthetic-marker'))).toBe(false);
});

it.each([
  { caseName: '请求关闭且本轮中断', cancelApprovalUnapplied: false, omitApprovalNotice: false, confirmed: true },
  { caseName: '请求关闭但本轮完成', cancelApprovalUnapplied: true, omitApprovalNotice: false, confirmed: false },
  { caseName: '本轮中断但缺少请求回执', cancelApprovalUnapplied: false, omitApprovalNotice: true, confirmed: false },
])('联网审批取消按同一请求及原生终态确认（$caseName）', async ({ cancelApprovalUnapplied, omitApprovalNotice, confirmed }) => {
  const chat = chats = new AgentChat(directory, 'test', { projectDirectory: () => null });
  const post = terminalWorkspacePost(chat);
  const { id } = chat.create();
  setFixtureModels(availableModels, { interactive: 'command', cancelApprovalUnapplied, omitApprovalNotice,
    commandApproval: { availableDecisions: ['cancel'], networkApprovalContext: { host: 'example.test', protocol: 'https' } },
  });
  const start = await post('/' + id + '/turns', { text: '取消联网合成操作' });
  expect(start.status).toBe(202);
  const { request } = await start.json() as { request: { token: string; id: string; turnId: string } };
  const decision = await post('/' + id + '/requests/' + request.token, { decision: 'cancel' });
  expect(decision.status).toBe(200);
  expect(await decision.json()).toMatchObject({ messages: expect.arrayContaining([
    expect.objectContaining({ approval: expect.objectContaining({ id: request.id, state: 'submitting' }) }),
  ]) });
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  await chat.close();
  if (cancelApprovalUnapplied) {
    const path = join(directory, `tool-approvals-${id}.json`);
    const receipts = JSON.parse(readFileSync(path, 'utf8'));
    expect(receipts).toMatchObject([{ id: request.id, state: 'unconfirmed' }]);
    // Older workspaces persist only the request-close observation as confirmed.
    writeFileSync(path, JSON.stringify([{ ...receipts[0], state: 'confirmed', decision: 'cancel' }]));
  }
  const reopened = chats = new AgentChat(directory, 'test', { projectDirectory: () => null });
  const { messages } = await reopened.get(id);
  const approval = messages.find(row => row.approval?.id === request.id)?.approval;
  expect(approval).toMatchObject({ turnId: request.turnId, requestId: 0,
    ...(confirmed ? { state: 'confirmed', decision: 'cancel' } : { state: 'unconfirmed' }),
  });
  if (!confirmed) expect(approval).not.toHaveProperty('decision');
  expect(messages).toEqual(expect.arrayContaining([
    expect.objectContaining({ turnStatus: cancelApprovalUnapplied ? 'completed' : 'interrupted' }),
  ]));
});

it('等待私有新建文件审批时目标已经存在，详情收回批准且保留原请求的拒绝', async () => {
  const chat = chats = new AgentChat(directory, 'test', { projectDirectory: () => null });
  const post = terminalWorkspacePost(chat);
  const { id } = chat.create();
  setFixtureModels(availableModels, { interactive: 'file' });
  const start = await post('/' + id + '/turns', { text: '等待合成文件审批' });
  expect(start.status).toBe(202);
  const { request } = await start.json() as { request: { token: string; id: string; approvalAvailable: boolean } };
  expect(request.approvalAvailable).toBe(true);
  const target = join(directory, 'no-project', 'synthetic-marker');
  writeFileSync(target, '期间从工作台之外新建的合成目标');
  const current = await chat.get(id);
  expect(current.request).toMatchObject({ id: request.id, token: request.token, approvalAvailable: false });
  expect(current.messages).toEqual(expect.arrayContaining([expect.objectContaining({
    approval: expect.objectContaining({ id: request.id, approvalAvailable: false, details: expect.objectContaining({ verifiedScope: null }) }),
  })]));
  const path = '/' + id + '/requests/' + request.token;
  expect((await post(path, { decision: 'accept' })).status).toBe(403);
  expect((await post(path, { decision: 'decline' })).status).toBe(200);
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  expect(readFileSync(target, 'utf8')).toBe('期间从工作台之外新建的合成目标');
});

it('在当前连接批准、拒绝 ID 为零的原生请求，重开同一对话仍能核对回执', async () => {
  const terra = 'gpt-6.1-terra';
  const models = [...availableModels, { model: terra, hidden: false }];
  const cwd = join(directory, 'no-project');
  const chat = chats = new AgentChat(directory, 'test', { projectDirectory: () => null,
    allowSyntheticTools: path => path === cwd });
  const post = terminalWorkspacePost(chat);
  const { id } = chat.create();
  setFixtureModels(models, { interactive: 'command' });
  const sent = await post(`/${id}/turns`, { text: '合成测试工具' });
  expect(sent.status).toBe(202);
  const first = await sent.json() as { threadId: string; request: { type: string; token: string; approvalAvailable: boolean } };
  expect(first.request).toMatchObject({ type: 'command', approvalAvailable: true });
  expect((await post(`/${id}/turns`, { text: '仍在等待时尝试发送' })).status).toBe(409);
  expect((await chat.get(id)).messages.find(message => message.role === 'approval')).toMatchObject({
    approval: { threadId: first.threadId, requestId: 0, state: 'pending', reason: '合成工具操作' },
  });
  const answer = (token: string, body: object) => post(`/${id}/requests/${token}`, body);
  expect((await answer(first.request.token, { decision: 'accept', command: '来自浏览器的命令' })).status).toBe(400);
  expect((await answer(first.request.token, { decision: 'decline' })).status).toBe(200);
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  expect(existsSync(join(cwd, 'synthetic-marker'))).toBe(false);
  const declined = (await chat.get(id)).messages;
  expect(declined.map(message => message.role)).toEqual(['user', 'assistant', 'approval', 'tool', 'turn-status']);
  expect(declined[2]).toMatchObject({ approval: { requestId: 0, state: 'confirmed', decision: 'decline' } });
  expect(declined[3]?.text).toContain('已拒绝');
  expect(declined[4]).toMatchObject({ turnStatus: 'completed' });
  setFixtureModels(models, { interactive: 'file' });
  const file = await (await post(`/${id}/turns`, { text: '合成文件' })).json() as typeof first;
  expect(file.request).toMatchObject({ type: 'file', approvalAvailable: true, description: expect.stringContaining('synthetic-marker') });
  expect((await answer(first.request.token, { decision: 'accept' })).status).toBe(409);
  expect((await answer(file.request.token, { decision: 'accept' })).status).toBe(200);
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  expect(existsSync(join(cwd, 'synthetic-marker'))).toBe(true);
  const receiptsPath = join(directory, `tool-approvals-${id}.json`);
  expect(lstatSync(receiptsPath).mode & 0o777).toBe(0o600);
  const stored = readFileSync(receiptsPath, 'utf8');
  for (const liveOnly of [file.request.token, 'create synthetic marker', 'synthetic-marker', '+synthetic', '合成工具操作']) {
    expect(stored).not.toContain(liveOnly);
  }
  expect(readFileSync(join(directory, 'conversations.json'), 'utf8')).not.toContain('+synthetic');
  await chat.close();
  const reopened = chats = new AgentChat(directory, 'test', { projectDirectory: () => null, allowSyntheticTools: path => path === cwd });
  const approvals = (await reopened.get(id)).messages.filter(message => message.role === 'approval').map(message => message.approval);
  expect(approvals).toMatchObject([
    { itemId: 'interactive-tool', requestId: 0, type: 'command', state: 'confirmed', decision: 'decline' },
    { itemId: 'interactive-tool', requestId: 0, type: 'file', state: 'confirmed', decision: 'accept' },
  ]);
  expect(approvals[0]?.turnId).not.toBe(approvals[1]?.turnId);
  expect(approvals[0]).not.toHaveProperty('description');
  expect(approvals[1]).not.toHaveProperty('reason');
  expect((await terminalWorkspacePost(reopened)(`/${id}/requests/${file.request.token}`, { decision: 'accept' })).status).toBe(409);
});

it('工具效果和终态存在但缺少对应原生确认时，回合仅记录未核实的审批决定', async () => {
  const cwd = join(directory, 'no-project');
  const chat = chats = new AgentChat(directory, 'test', { projectDirectory: () => null, allowSyntheticTools: path => path === cwd });
  const post = terminalWorkspacePost(chat);
  const { id } = chat.create();
  setFixtureModels(availableModels, { interactive: 'file', omitApprovalNotice: true });
  const { request } = await (await post(`/${id}/turns`, { text: '只核对审批确认' })).json() as { request: { token: string } };
  const response = await post(`/${id}/requests/${request.token}`, { decision: 'accept' });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ messages: expect.arrayContaining([
    expect.objectContaining({ approval: expect.objectContaining({ state: 'submitting' }) }),
  ]) });
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  expect(existsSync(join(cwd, 'synthetic-marker'))).toBe(true);
  const final = (await chat.get(id)).messages;
  const receipt = final.find(message => message.role === 'approval')?.approval;
  expect(receipt).toMatchObject({ state: 'unconfirmed' });
  expect(receipt).not.toHaveProperty('decision');
  expect(final.find(message => message.role === 'tool')?.text).toContain('已完成');
  expect(final.at(-1)).toMatchObject({ turnStatus: 'completed' });
});

it('带真实审批确认的回合终态冲突只隐藏该轮终态，保留两个回合的审批、工具结果和较早终态', async () => {
  const chat = chats = new AgentChat(directory, 'test');
  const post = terminalWorkspacePost(chat);
  const { id } = chat.create();
  const turns: string[] = [];
  for (const recordedTurnStatus of ['completed', 'failed']) {
    setFixtureModels(availableModels, { interactive: 'file', recordedTurnStatus });
    const sent = await post(`/${id}/turns`, { text: '合成审批 ' + recordedTurnStatus });
    expect(sent.status).toBe(202);
    const { request, nativeTurn } = await sent.json() as { request: { token: string }; nativeTurn: { id: string } };
    expect((await post(`/${id}/requests/${request.token}`, { decision: 'decline' })).status).toBe(200);
    await expect.poll(async () => (await chat.get(id)).busy, { timeout: 3_000 }).toBe(false);
    turns.push(nativeTurn.id);
  }
  const detail = await chat.get(id);
  expect(detail.error).toContain('未确认');
  expect(detail.nativeTurn).toBeUndefined();
  expect(detail.messages.filter(message => message.role === 'turn-status').map(({ id, turnStatus }) => ({ id, turnStatus })))
    .toEqual([{ id: 'turn-status-' + turns[0], turnStatus: 'completed' }]);
  expect(detail.messages.filter(message => message.role === 'approval').map(message => message.approval))
    .toMatchObject(turns.map(turnId => ({ turnId, requestId: 0, state: 'confirmed', decision: 'decline' })));
  expect(detail.messages.filter(message => message.role === 'tool').map(message => message.text))
    .toEqual([expect.stringContaining('已拒绝'), expect.stringContaining('已拒绝')]);
  await chat.close();
  const reopened = chats = new AgentChat(directory, 'test');
  expect(await reopened.get(id)).toEqual(detail);
});

it('终态冲突无法写入索引时，在本服务中保留中性状态和写入告警', async () => {
  const chat = chats = new AgentChat(directory, 'test');
  const post = terminalWorkspacePost(chat);
  const { id } = chat.create();
  setFixtureModels(availableModels, { interactive: 'file', recordedTurnStatus: 'interrupted' });
  const sent = await post(`/${id}/turns`, { text: '无法保存终态冲突的合成审批' });
  expect(sent.status).toBe(202);
  const { request } = await sent.json() as { request: { token: string } };
  const restore = blockIndexWrites();
  try {
    expect((await post(`/${id}/requests/${request.token}`, { decision: 'decline' })).status).toBe(200);
    await expect.poll(async () => (await chat.get(id)).busy, { timeout: 3_000 }).toBe(false);
  } finally { restore(); }
  const detail = await chat.get(id);
  expect(detail.error).toMatch(/未确认.*终态冲突未能保存/);
  expect(detail.nativeTurn).toBeUndefined();
  expect(detail.messages.some(message => message.role === 'turn-status')).toBe(false);
  expect((await post(`/${id}/turns`, { text: '仍有终态冲突时尝试续发' })).status).toBe(403);
  expect((await chat.get(id)).error).toBe(detail.error);
});

it('旧审批回执读取失败仅给出独立警告，已接受的下一轮仍能完成', async () => {
  const { chat, id, post } = await startTerminalConversation();
  const receiptPath = join(directory, `tool-approvals-${id}.json`);
  writeFileSync(receiptPath, '{', { mode: 0o600 });
  const accepted = await post(`/${id}/turns`, { text: '回执损坏后的合成问题' });
  expect(accepted.status).toBe(202);
  const started = await accepted.json() as { nativeTurn?: { id: string } };
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  const app = createWorkspaceApp(mapping!, origin, () => new Response(''), chat);
  const human = mapping!.access.issue('human', ['*']);
  const response = await app.request(endpoint + '/conversations/' + id, { headers: { Origin: origin, Authorization: 'Bearer ' + human } });
  expect(response.status).toBe(200);
  const detail = await response.json();
  expect(detail).toHaveProperty('approvalWarning', '部分审批回执未能保存或读取。');
  expect(detail).not.toHaveProperty('error');
  expect(started.nativeTurn?.id).toEqual(expect.any(String));
  expect(detail).toHaveProperty('nativeTurn', { id: started.nativeTurn?.id, status: 'completed' });
  expect(detail).toMatchObject({ messages: expect.arrayContaining([
    expect.objectContaining({ role: 'user', text: '回执损坏后的合成问题' }),
    expect.objectContaining({ role: 'assistant', text: '合成回答' }),
  ]) });
  expect(readFileSync(receiptPath, 'utf8')).toBe('{');
});

it('审批保存失败时本次连接的原生确认仍原位可见，冷重开能辨认回执缺失', async () => {
  const chat = chats = new AgentChat(directory, 'test');
  const post = terminalWorkspacePost(chat);
  const { id } = chat.create();
  const receiptPath = join(directory, `tool-approvals-${id}.json`);
  mkdirSync(receiptPath, { mode: 0o700 });
  setFixtureModels(availableModels, { interactive: 'command' });
  const started = await post(`/${id}/turns`, { text: '回执不可保存的合成请求' });
  expect(started.status).toBe(202);
  const { request } = await started.json() as { request: { token: string } };
  expect((await post(`/${id}/requests/${request.token}`, { decision: 'decline' })).status).toBe(200);
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  const detail = await chat.get(id);
  expect(detail).toMatchObject({ approvalWarning: '部分审批回执未能保存或读取。', error: undefined });
  expect(detail.messages.find(message => message.role === 'approval')?.approval)
    .toMatchObject({ state: 'confirmed', decision: 'decline', requestId: 0 });
  expect(detail.messages.find(message => message.role === 'approval')?.approval).not.toHaveProperty('description');
  await chat.close();
  const reopened = chats = new AgentChat(directory, 'test');
  const cold = await reopened.get(id);
  expect(cold).toMatchObject({ approvalWarning: '部分审批回执未能保存或读取。', error: undefined });
  expect(cold.messages.some(message => message.role === 'approval')).toBe(false);
  expect(cold.messages.find(message => message.role === 'tool')).toBeDefined();
});

it('原生工具交互输入和独立生成中断继续使用相同回合控制入口', async () => {
  const terra = 'gpt-6.1-terra';
  const models = [...availableModels, { model: terra, hidden: false }];
  const chat = chats = new AgentChat(directory, 'test');
  const { id } = chat.create();
  const post = terminalWorkspacePost(chat);
  const answer = (token: string, body: object) => post(`/${id}/requests/${token}`, body);
  setFixtureModels(models, { interactive: 'input', expectedModel: terra, plan: true });
  const input = await (await post(`/${id}/turns`, { text: '合成选择', model: terra, plan: true })).json() as { threadId: string; request: { token: string } };
  expect(input).toMatchObject({ threadId: expect.any(String), model: terra, request: { type: 'input' } });
  expect((await answer(input.request.token, { answers: { wrong: 'A' } })).status).toBe(400);
  expect((await answer(input.request.token, { answers: { which: 'A' } })).status).toBe(200);
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  setFixtureModels(models, { holdTurn: true, expectedModel: terra });
  const running = await (await post(`/${id}/turns`, { text: '继续' })).json() as { activeTurnId: string };
  expect((await post(`/${id}/interrupt`, { turnId: 'other' })).status).toBe(409);
  expect((await post(`/${id}/interrupt`, { turnId: running.activeTurnId })).status).toBe(200);
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  expect(await chat.get(id)).toMatchObject({ draftFailureTurnId: running.activeTurnId, error: expect.stringContaining('已中断') });
  setFixtureModels(models);
  expect(await (await post(`/${id}/turns`, { text: '继续合成输入', model })).json()).toMatchObject({ threadId: input.threadId, model });
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  expect((await post(`/${id}/turns`, { text: '错误模型', model: 'unknown' })).status).toBe(400);
});

it('项目内列表只标记原会话的未决审批，轮询不启动原生进程或泄露请求', async () => {
  mapping!.close();
  mapping = openMapping(join(root, 'workspace'), { defaultProjectParent: join(root, 'projects') });
  const token = mapping.access.issue('human', ['*']);
  const owner = mapping.access.authenticate(token);
  const projectId = 'synthetic-research';
  mapping.execute({ type: 'project.create', commandId: 'create', projectId, expected: null,
    payload: { name: projectId, workspaceDirectory: { mode: 'default' } } }, owner);
  const binding = mapping.projectDirectory(projectId)!;
  const chat = chats = new AgentChat(directory, 'test', {
    projectDirectory: id => mapping!.projectDirectory(id),
    allowSyntheticDirectory: entry => entry.identity === binding.identity,
  });
  const app = createWorkspaceApp(mapping, origin, () => new Response(''), chat);
  const headers = { Origin: origin, Authorization: 'Bearer ' + token };
  const a = chat.create(projectId), b = chat.create(projectId);
  setFixtureModels(availableModels, { recordsDirectory: nativeHome, interactive: 'command' });
  const first = await chat.send(a.id, '财报', projectId);
  setFixtureModels(availableModels, { recordsDirectory: nativeHome, interactive: 'input' });
  const second = await chat.send(b.id, '估值', projectId);
  const list = async () => {
    const response = await app.request(endpoint + '/conversations?projectId=' + projectId, { headers });
    expect(response.status).toBe(200);
    const body = await response.json() as { conversations: (typeof a & { pendingApproval?: boolean })[] };
    return body.conversations;
  };
  const before = readFileSync(nativeRequests, 'utf8');
  const financials = first.request!, valuation = second.request!;
  for (let i = 0; i < 2; i++) {
    const summaries = await list();
    expect(summaries.filter(row => row.pendingApproval).map(row => row.id)).toEqual([a.id]);
    expect(JSON.stringify(summaries)).not.toContain(financials.token);
    expect(JSON.stringify(summaries)).not.toContain('create synthetic marker');
  }
  expect(readFileSync(nativeRequests, 'utf8')).toBe(before);
  expect(chat.list()).toEqual([]);
  expect(() => chat.answer(b.id, financials.token, { decision: 'decline' }, projectId)).toThrow();
  expect(() => chat.answer(a.id, financials.token, { decision: 'decline' }, 'other-project')).toThrow();
  expect((await chat.get(a.id, projectId)).request?.token).toBe(financials.token);
  chat.answer(a.id, financials.token, { decision: 'decline' }, projectId);
  await expect.poll(async () => (await list()).some(row => row.pendingApproval)).toBe(false);
  expect((await chat.get(b.id, projectId)).request?.token).toBe(valuation.token);
  chat.answer(b.id, valuation.token, { answers: { which: 'A' } }, projectId);
  for (const id of [a.id, b.id]) await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
});

it('手动接入外部会话、核对目录并归入项目，移除后按原身份读回终端新增历史', async () => {
  mapping!.close();
  mapping = openMapping(join(root, 'workspace'), { defaultProjectParent: join(root, 'projects') });
  const token = mapping.access.issue('human', ['*']);
  const owner = mapping.access.authenticate(token);
  for (const projectId of ['research', 'elsewhere']) mapping.execute({ type: 'project.create', commandId: 'create', projectId,
    expected: null, payload: { name: projectId, workspaceDirectory: { mode: 'default' } } }, owner);
  const bound = mapping.projectDirectory('research')!;
  const otherCwd = join(root, 'other', 'research');
  mkdirSync(otherCwd, { recursive: true });
  function seed(cwd: string) {
    const id = randomUUID(), path = join(nativeHome, id + '.jsonl');
    const question = { id: randomUUID(), type: 'userMessage', content: [{ type: 'text', text: '终端种子' }] };
    const result = { id: randomUUID(), type: 'agentMessage', text: '种子回答' };
    const thread = { id, path, cwd, source: 'cli', model, status: { type: 'idle' },
      turns: [{ id: randomUUID(), status: 'completed', items: [question, { type: 'reasoning', id: randomUUID(), summary: [], content: ['合成未展示推理'] }, result] }] };
    writeFileSync(join(nativeHome, id + '.json'), JSON.stringify(thread));
    writeFileSync(path, JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message', message: result.text } }) + '\n');
    return thread;
  }
  const a = seed(bound.path), b = seed(otherCwd);
  setFixtureModels(availableModels, { recordsDirectory: nativeHome });
  const projectDirectory = (id: string) => mapping!.projectDirectory(id);
  const sample: { threadId: string; cwd: string; model: string; sha256: string } = { threadId: a.id, cwd: bound.path, model, sha256: createHash('sha256').update(readFileSync(a.path)).digest('hex') };
  const verificationSource = { blockedReason: '测试未连接 SEC' };
  const chat = chats = new AgentChat(directory, 'test', { projectDirectory, verificationSource });
  const app = createWorkspaceApp(mapping, origin, () => new Response(''), chat);
  async function api(route: string, body?: unknown, auth = token) {
    return app.request(endpoint + route, { method: body === undefined ? 'GET' : 'POST',
      headers: { Origin: origin, Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  }
  expect((await api('/external?projectId=research', undefined, mapping.access.issue('human', ['research']))).status).toBe(403);
  const firstPage = await (await api('/external')).json() as { sessions: {threadId: string}[]; nextCursor: string };
  const secondPage = await (await api('/external?cursor=' + firstPage.nextCursor)).json() as typeof firstPage;
  expect([...firstPage.sessions, ...secondPage.sessions].map(row => row.threadId).sort()).toEqual([a.id, b.id].sort());
  expect(chat.list()).toEqual([]);
  const opened = await (await api('/external?projectId=research', { threadId: a.id })).json() as {id: string};
  const publicVerifications = '/conversations/' + opened.id + '/public-verifications';
  const query = { cik: '1234', taxonomy: 'us-gaap', tag: 'Assets', unit: 'USD', periodStart: null,
    periodEnd: '2024-12-31', knownByDate: '2025-03-19' };
  expect((await api(publicVerifications, query)).status).toBe(409);
  expect(chat.list().map(row => row.id)).toEqual([opened.id]);
  expect(await chat.openExternal(a.id)).toMatchObject({ id: opened.id });
  const wrong = await chat.openExternal(b.id);
  expect((await api('/conversations/' + wrong.id + '/assign?projectId=research', {})).status).toBe(409);
  expect(chat.list().find(row => row.id === wrong.id)?.nativeCwd).toBe(otherCwd);
  expect(await (await api('/conversations/' + opened.id + '/assign?projectId=research', {})).json()).toMatchObject({ id: opened.id, threadId: a.id, projectId: 'research' });
  expect((await chat.get(opened.id, 'research')).messages.map(row => row.text)).toEqual(['终端种子', '种子回答']);
  const prepared = await api(publicVerifications + '?projectId=research', query);
  expect(prepared.status).toBe(201);
  const receipt = await prepared.json() as { id: string };
  expect(receipt).toMatchObject({ projectId: 'research', threadId: a.id, turnId: a.turns[0]!.id,
    anchorMessageId: a.turns[0]!.items[2]!.id, state: 'pending', blockedReason: verificationSource.blockedReason });
  const denied = await api(publicVerifications + '/' + receipt.id + '?projectId=research', { decision: 'deny' });
  expect(await denied.json()).toMatchObject({ id: receipt.id, state: 'denied' });
  await expect(chat.send(opened.id, '生产宿主拦截', 'research')).rejects.toMatchObject({ code: 'CODEX_PROJECT_CONTEXT_BLOCKED' });
  expect(readFileSync(nativeRequests, 'utf8')).not.toMatch(/thread\/resume|turn\/start/);
  await chat.close();
  const host = { projectDirectory, allowSyntheticDirectory: (entry: { identity: string }) => entry.identity === bound.identity,
    allowSyntheticHistory: (actual: typeof sample) => actual.threadId === sample.threadId && actual.cwd === sample.cwd &&
      actual.model === sample.model && actual.sha256 === sample.sha256 };
  const restored = chats = new AgentChat(directory, 'test', host);
  expect(restored.list('research')).toHaveLength(1);
  const originalBytes = readFileSync(a.path);
  fs.appendFileSync(a.path, '{"extra":"合成未授权记录"}\n');
  await expect(restored.send(opened.id, '不能发已更改的历史', 'research')).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
  expect(readFileSync(nativeRequests, 'utf8')).not.toContain('thread/resume');
  writeFileSync(a.path, originalBytes);
  expect(await restored.send(opened.id, '获准合成追问', 'research')).toMatchObject({ threadId: a.id });
  await expect.poll(async () => (await restored.get(opened.id, 'research')).busy).toBe(false);
  const beforeRemove = readFileSync(nativeRequests, 'utf8');
  const raw = readFileSync(a.path);
  await restored.remove(opened.id, 'research');
  expect(readFileSync(nativeRequests, 'utf8')).toBe(beforeRemove);
  expect(readFileSync(a.path)).toEqual(raw);
  await expect(restored.get(opened.id, 'research')).rejects.toMatchObject({ code: 'CODEX_CONVERSATION_NOT_FOUND' });
  await restored.close();
  const reopened = chats = new AgentChat(directory, 'test', { projectDirectory, verificationSource });
  expect(reopened.list('research')).toEqual([]);
  const projection = join(nativeHome, a.id + '.json');
  const terminal = JSON.parse(readFileSync(projection, 'utf8'));
  terminal.turns.push({ id: randomUUID(), status: 'completed', items: [{ id: randomUUID(), type: 'agentMessage', text: '终端新增回答' }] });
  changeFixtureHistory(projection, JSON.stringify(terminal));
  writeFileSync(projection, JSON.stringify({ ...terminal, archived: true }));
  expect((await reopened.externalSessions('research')).sessions.some(row => row.threadId === a.id)).toBe(false);
  await expect(reopened.openExternal(a.id, 'research')).rejects.toMatchObject({ code: 'CODEX_THREAD_UNAVAILABLE' });
  writeFileSync(projection, JSON.stringify(terminal));
  await expect(reopened.openExternal(a.id, 'elsewhere')).rejects.toMatchObject({ code: 'CODEX_CONVERSATION_NOT_FOUND' });
  expect(reopened.list('research')).toEqual([]);
  expect(await reopened.openExternal(a.id, 'research')).toMatchObject({ id: opened.id, threadId: a.id, projectId: 'research' });
  expect((await reopened.get(opened.id, 'research')).messages.map(row => row.text)).toEqual(['终端种子', '种子回答', '获准合成追问', '合成回答', '终端新增回答']);
  expect(reopened.listPublicVerifications(opened.id, 'research')).toEqual([expect.objectContaining({
    id: receipt.id, turnId: a.turns[0]!.id, state: 'denied',
  })]);
});

it('无项目外部会话在工作台和受控终端续聊都要求原生回报原工作目录', async () => {
  const cwd = join(root, 'a', 'work'), other = join(root, 'b', 'work');
  for (const path of [cwd, other]) mkdirSync(path, { recursive: true });
  const threadId = randomUUID(), path = join(nativeHome, threadId + '.jsonl');
  writeFileSync(path, '{"type":"event_msg","payload":{"type":"agent_message","message":"合成"}}\n');
  writeFileSync(join(nativeHome, threadId + '.json'), JSON.stringify({ id: threadId, cwd, path, source: 'cli',
    model, status: { type: 'idle' }, turns: [] }));
  const allowed = new Set([createHash('sha256').update(readFileSync(path)).digest('hex')]);
  const chat = chats = new AgentChat(directory, 'test', { projectDirectory: () => null,
    allowSyntheticDirectory: entry => entry.path === cwd,
    allowSyntheticHistory: sample => sample.threadId === threadId && sample.cwd === cwd && sample.model === model && allowed.has(sample.sha256),
  });
  setFixtureModels(availableModels, { recordsDirectory: nativeHome });
  const { id } = await chat.openExternal(threadId);
  await chat.send(id, '合成原目录');
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
  expect((await chat.get(id)).messages.map(row => row.text)).toEqual(['合成原目录', '合成回答']);
  allowed.add(createHash('sha256').update(readFileSync(path)).digest('hex'));
  const post = terminalWorkspacePost(chat);
  for (const wrong of [{ omitResumeCwd: true }, { reportedCwd: other }]) {
    setFixtureModels(availableModels, { recordsDirectory: nativeHome, ...wrong });
    const count = readFileSync(nativeRequests, 'utf8').length;
    await expect(chat.send(id, '不应发送的消息')).rejects.toMatchObject({ code: 'CODEX_CWD_MISMATCH' });
    const terminal = await connectTerminal(await post('/' + id + '/terminal'), threadId);
    expect(await terminal.request('thread/resume', { threadId, model })).toHaveProperty('error');
    await terminal.close();
    expect(readFileSync(nativeRequests, 'utf8').slice(count)).not.toContain('turn/start');
  }
});

it('被移除的工作台入口撤回未使用的终端命令，可按原身份接回；持久化失败保留可见入口', async () => {
  const { chat, id, threadId } = await startTerminalConversation();
  const nativeState = readFileSync(join(directory, 'no-project', threadId + '.jsonl'));
  const original = (await chat.get(id)).messages;
  const issued = await chat.terminal(id);
  const socket = /--remote 'unix:\/\/([^']+)'/.exec(issued.command)![1]!;
  const reset = blockIndexWrites();
  try {
    await expect(chat.remove(id)).rejects.toThrow();
    expect(chat.list().map(row => row.id)).toContain(id);
    expect(existsSync(socket)).toBe(true);
  } finally { reset(); }
  const before = readFileSync(nativeRequests, 'utf8');
  await chat.remove(id);
  expect(existsSync(socket)).toBe(false);
  expect(readFileSync(nativeRequests, 'utf8')).toBe(before);
  expect(readFileSync(join(directory, 'no-project', threadId + '.jsonl'))).toEqual(nativeState);
  expect((await chat.externalSessions()).sessions.map(row => row.threadId)).toContain(threadId);
  expect(await chat.openExternal(threadId)).toMatchObject({ id, threadId });
  expect((await chat.get(id)).messages).toEqual(original);
});

it('工作台切换模型会撤回尚未连接的 Luna 终端命令', async () => {
  const { chat, id, post } = await startTerminalConversation();
  const issued = await (await post(`/${id}/terminal`)).json() as {command: string};
  const socket = /unix:\/\/([^']+)'/.exec(issued.command)![1]!;
  expect(existsSync(socket)).toBe(true);
  const terra = 'gpt-6.1-terra';
  setFixtureModels([...availableModels, { model: terra, hidden: false }], { expectedModel: terra });
  expect((await post(`/${id}/turns`, { text: '切换本轮模型', model: terra })).status).toBe(202);
  expect(existsSync(socket)).toBe(false);
  await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
});

it('终端在原生预检中断开，随后关闭连接且不恢复线程', async () => {
  const { id, threadId, post } = await startTerminalConversation();
  const terminal = await connectTerminal(await post(`/${id}/terminal`), threadId);
  const original = CodexConnection.prototype.initialize;
  let initializing: CodexConnection | undefined;
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const initialize = vi.spyOn(CodexConnection.prototype, 'initialize').mockImplementation(async function(this: CodexConnection, version) {
    initializing = this;
    await hold;
    return original.call(this, version);
  });
  const close = vi.spyOn(CodexConnection.prototype, 'close');
  try {
    terminal.send('thread/resume', { threadId });
    await expect.poll(() => !!initializing).toBe(true);
    await terminal.close();
    release();
    await expect.poll(() => close.mock.contexts.includes(initializing!)).toBe(true);
    expect(readFileSync(nativeRequests, 'utf8')).not.toContain('thread/resume');
  } finally { release(); initialize.mockRestore(); close.mockRestore(); }
});

it('已准备的终端与在途原生恢复在换绑后均不能从旧目录发送，新连接仍使用原线程', async () => {
  mapping!.close();
  mapping = openMapping(join(root, 'workspace'), { defaultProjectParent: join(root, 'projects') });
  const owner = mapping.access.authenticate(mapping.access.issue('human', ['*']));
  const projectId = 'switch';
  mapping.execute({ projectId, type: 'project.create', commandId: 'create', expected: null,
    payload: { name: projectId, workspaceDirectory: { mode: 'default' } } }, owner);
  const original = mapping.projectDirectory(projectId)!;
  const second = join(root, 'second'), third = join(root, 'third');
  mkdirSync(second);
  mkdirSync(third);
  const bind = (path: string) => mapping!.execute({ projectId, type: 'project.directory.bind', commandId: randomUUID(),
    expected: mapping!.projectDirectory(projectId), payload: { path } }, owner);
  const chat = chats = new AgentChat(directory, 'test', { projectDirectory: id => mapping!.projectDirectory(id),
    allowSyntheticDirectory: entry => [original.path, second, third].includes(entry.path) });
  setFixtureModels(availableModels, { recordsDirectory: nativeHome });
  const { id } = chat.create(projectId);
  const { threadId } = await chat.send(id, '原始目录', projectId);
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  const post = terminalWorkspacePost(chat);
  const terminal = await connectTerminal(await post('/' + id + '/terminal?projectId=' + projectId), threadId!);
  expect(await terminal.request('thread/resume', { threadId, model })).toHaveProperty('result');
  // Even the same pathname can now denote a different directory.
  renameSync(original.path, original.path + '-moved');
  mkdirSync(original.path);
  bind(original.path);
  const before = readFileSync(nativeRequests, 'utf8').length;
  const staleTurn = { threadId, input: [{ type: 'text', text: '旧连接', textElements: [] }] };
  for (let retry = 0; retry <= 1; retry++)
    expect(await terminal.request('turn/start', staleTurn)).toMatchObject({ error: { message: expect.stringContaining('重新生成终端接续命令') } });
  expect(readFileSync(nativeRequests, 'utf8').slice(before)).not.toMatch(/thread\/resume|turn\/start/);
  await terminal.close();

  const call = CodexConnection.prototype.call;
  const watcher = vi.spyOn(CodexConnection.prototype, 'call').mockImplementation(async function(this: CodexConnection, method, params) {
    const response = await call.call(this, method, params);
    if (method === 'model/list') bind(second);
    return response;
  });
  try {
    await expect(chat.send(id, '模型预检间换绑', projectId)).rejects.toMatchObject({ code: 'PROJECT_DIRECTORY_CHANGED' });
    expect(readFileSync(nativeRequests, 'utf8').slice(before)).not.toContain('thread/resume');
    watcher.mockImplementation(async function(this: CodexConnection, method, params) {
      const response = await call.call(this, method, params);
      if (method === 'thread/resume') bind(third);
      return response;
    });
    await expect(chat.send(id, '原生恢复间换绑', projectId)).rejects.toMatchObject({ code: 'PROJECT_DIRECTORY_CHANGED' });
    expect(readFileSync(nativeRequests, 'utf8').slice(before)).not.toContain('turn/start');
  } finally { watcher.mockRestore(); }
  expect(await chat.send(id, '新目录', projectId)).toMatchObject({ threadId, nativeCwd: third });
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  expect((await chat.get(id, projectId)).messages.filter(message => message.role === 'user').map(message => message.text))
    .toEqual(['原始目录', '新目录']);
});

it('归入项目的外部线程在源目录搬走后，须同时核验原历史和目标目录才会恢复', async () => {
  mapping!.close();
  mapping = openMapping(join(root, 'workspace'), { defaultProjectParent: join(root, 'projects') });
  const owner = mapping.access.authenticate(mapping.access.issue('human', ['*']));
  const projectId = 'external-rebind';
  mapping.execute({ projectId, type: 'project.create', commandId: 'create', expected: null,
    payload: { name: projectId, workspaceDirectory: { mode: 'default' } } }, owner);
  const original = mapping.projectDirectory(projectId)!;
  const threadId = randomUUID(), path = join(nativeHome, threadId + '.jsonl');
  writeFileSync(path, '{"type":"event_msg","payload":{"type":"agent_message","message":"合成"}}\n');
  writeFileSync(join(nativeHome, threadId + '.json'), JSON.stringify({ id: threadId, cwd: original.path, path, source: 'cli',
    model, status: { type: 'idle' }, turns: [] }));
  const moved = join(root, 'relocated'), other = join(root, 'other');
  const approved = new Set([original.path]);
  let sha256 = createHash('sha256').update(readFileSync(path)).digest('hex');
  const host = { projectDirectory: (id: string) => mapping!.projectDirectory(id),
    allowSyntheticDirectory: (entry: { path: string }) => [original.path, moved, other].includes(entry.path),
    allowSyntheticHistory: (sample: { threadId: string; cwd: string; sha256: string; model: string }) =>
      sample.threadId === threadId && sample.sha256 === sha256 && sample.model === model && approved.has(sample.cwd) };
  let chat = chats = new AgentChat(directory, 'test', host);
  setFixtureModels(availableModels, { recordsDirectory: nativeHome });
  const { id } = await chat.openExternal(threadId);
  await chat.assign(id, projectId);
  renameSync(original.path, moved);
  mkdirSync(other);
  expect(await chat.get(id, projectId)).toMatchObject({ threadId, nativeCwd: original.path });
  await expect(chat.send(id, '旧目录已消失', projectId)).rejects.toMatchObject({ code: 'PROJECT_DIRECTORY_UNAVAILABLE' });
  for (const target of [moved, other]) {
    mapping.execute({ projectId, commandId: randomUUID(), type: 'project.directory.bind', expected: mapping.projectDirectory(projectId),
      payload: { path: target } }, owner);
    const before = readFileSync(nativeRequests, 'utf8').length;
    await expect(chat.send(id, '尚未批准目标', projectId)).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
    expect(readFileSync(nativeRequests, 'utf8').slice(before)).not.toContain('thread/resume');
    approved.add(target);
    if (target === other) {
      // Native thread/read may report its last execution directory B after A → B → C.
      const projection = join(nativeHome, threadId + '.json');
      writeFileSync(projection, JSON.stringify({ ...JSON.parse(readFileSync(projection, 'utf8')), cwd: moved }));
      approved.delete(moved);
      await expect(chat.send(id, '尚未批准历史回报的目录', projectId)).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
      expect(readFileSync(nativeRequests, 'utf8').slice(before)).not.toMatch(/thread\/resume|turn\/start/);
      approved.add(moved);
    }
    expect(await chat.send(id, '获准合成目录 ' + target, projectId)).toMatchObject({ threadId, nativeCwd: target });
    await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
    sha256 = createHash('sha256').update(readFileSync(path)).digest('hex');
    await chat.close();
    chat = chats = new AgentChat(directory, 'test', host);
    expect((await chat.get(id, projectId)).nativeCwd).toBe(target);
    expect(chat.list(projectId)).toContainEqual(expect.objectContaining({ threadId, nativeCwd: target }));
  }
  expect((await chat.get(id, projectId)).messages.filter(message => message.role === 'user').map(message => message.text))
    .toEqual([moved, other].map(target => '获准合成目录 ' + target));
});

it('外部项目 HTTP 旧纯文本兼容；复核已确认材料且恢复期间改版不会开始回合', async () => {
  mapping!.close();
  mapping = openMapping(join(root, 'workspace'), { defaultProjectParent: join(root, 'projects') });
  const token = mapping.access.issue('human', ['*']);
  const owner = mapping.access.authenticate(token), projectId = 'external-disclosure', cardId = 'confirmed-report';
  mapping.execute({ projectId, type: 'project.create', commandId: randomUUID(), expected: null,
    payload: { name: projectId, workspaceDirectory: { mode: 'default' } } }, owner);
  mapping.execute({ projectId, type: 'thought.create', commandId: randomUUID(), expected: null,
    payload: { id: cardId, title: '合成财报', text: '合成正文 V1', x: 10, y: 20 } }, owner);
  const binding = mapping.projectDirectory(projectId)!;
  const threadId = randomUUID(), path = join(nativeHome, threadId + '.jsonl');
  writeFileSync(path, '{"type":"event_msg","payload":{"type":"agent_message","message":"外部合成历史"}}\n');
  writeFileSync(join(nativeHome, threadId + '.json'), JSON.stringify({ id: threadId, cwd: binding.path, path, source: 'cli',
    model, status: { type: 'idle' }, turns: [] }));
  let historyHash = hashText(readFileSync(path, 'utf8'));
  const chat = chats = new AgentChat(directory, 'test', { projectDirectory: id => mapping!.projectDirectory(id),
    allowSyntheticDirectory: scope => scope.identity === binding.identity, allowSyntheticCard: sample => sample.projectId === projectId,
    allowSyntheticHistory: sample => sample.threadId === threadId && sample.cwd === binding.path && sample.sha256 === historyHash && sample.model === model,
  });
  setFixtureModels(availableModels, { recordsDirectory: nativeHome });
  const { id } = await chat.openExternal(threadId);
  await chat.assign(id, projectId);
  const app = createWorkspaceApp(mapping, origin, () => new Response(), chat);
  const post = (body: object) => app.request(`${endpoint}/conversations/${id}/turns?projectId=${projectId}`, {
    method: 'POST', headers: { Origin: origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const reader = new CardReader(mapping, owner, projectId);
  const material = () => projectDisclosureMaterial(reader.project(), 'card', cardId)!.material;
  const beforeBody = reader.read(cardId, 'body').version;
  const approved = material();
  for (const body of [{ text: '旧客户端合成文字' }, { text: '明确确认空清单', confirmedMaterials: [] }]) {
    expect((await post(body)).status).toBe(202);
    await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
    historyHash = hashText(readFileSync(path, 'utf8'));
  }
  chat.changeCards(id, projectId, { pin: [cardId] }, reader);
  chat.changeCards(id, projectId, { add: [cardId] }, reader);
  const question = { questionParts: ['请读', { kind: 'card', projectId, cardId }] };
  for (const body of [question, { ...question, confirmedMaterials: [] }]) {
    const result = await post(body);
    expect(result.status).toBe(409);
    expect(await result.json()).toMatchObject({ code: 'CODEX_DISCLOSURE_CHANGED' });
  }
  expect((await post({ ...question, confirmedMaterials: [approved, approved] })).status).toBe(400);
  const before = readFileSync(nativeRequests, 'utf8').length;
  const original = CodexConnection.prototype.call;
  const watcher = vi.spyOn(CodexConnection.prototype, 'call').mockImplementation(async function(this: CodexConnection, method, params) {
    const response = await original.call(this, method, params);
    if (method === 'thread/resume') mapping!.execute({ projectId, type: 'body.edit', commandId: randomUUID(), expected: beforeBody,
      payload: { id: cardId, text: '恢复时保存的合成正文 V2' } }, owner);
    return response;
  });
  try {
    const result = await post({ ...question, confirmedMaterials: [approved] });
    expect(result.status).toBe(409);
    expect(await result.json()).toMatchObject({ code: 'CODEX_DISCLOSURE_CHANGED' });
  } finally { watcher.mockRestore(); }
  const calls = readFileSync(nativeRequests, 'utf8').slice(before);
  expect(calls).toContain('thread/resume');
  expect(calls).not.toContain('turn/start');
  expect(chat.context(id, projectId, reader).pendingCards).toHaveLength(1);

  const beforeSaveFailure = readFileSync(nativeRequests, 'utf8').length;
  let restoreIndex: (() => void) | undefined;
  const diskFailure = vi.spyOn(CodexConnection.prototype, 'call').mockImplementation(async function(this: CodexConnection, method, params) {
    const response = await original.call(this, method, params);
    if (method === 'thread/resume') restoreIndex = blockIndexWrites();
    return response;
  });
  try {
    const failure = await post({ ...question, confirmedMaterials: [material()] });
    expect(restoreIndex).toBeTypeOf('function');
    expect(failure.status).toBe(503);
    expect(await failure.json()).toEqual({ code: 'CODEX_DISPATCH_NOT_STARTED', message: '发送准备失败，本轮未发送。请重试。' });
    expect(readFileSync(nativeRequests, 'utf8').slice(beforeSaveFailure)).not.toContain('turn/start');
  } finally {
    diskFailure.mockRestore();
    restoreIndex?.();
  }
  expect(chat.context(id, projectId, reader).pendingCards).toHaveLength(1);
  expect((await post({ ...question, confirmedMaterials: [material()] })).status).toBe(202);
  await expect.poll(async () => (await chat.get(id, projectId)).busy).toBe(false);
  expect(readFileSync(nativeRequests, 'utf8').slice(beforeSaveFailure).split('\n').filter(method => method === 'turn/start')).toHaveLength(1);
  const messages = (await chat.get(id, projectId)).messages.filter(message => message.role === 'user');
  expect(messages).toHaveLength(3);
  expect(messages.at(-1)?.fixedSnapshot).toEqual([expect.objectContaining({ cardId, bodyVersion: reader.read(cardId, 'body').version })]);
  historyHash = hashText(readFileSync(path, 'utf8'));
  for (const [failure, code] of [['thread/resume', 'CODEX_DISPATCH_NOT_STARTED'], ['turn/start', 'CODEX_UNAVAILABLE']] as const) {
    const from = readFileSync(nativeRequests, 'utf8').length;
    const failNative = vi.spyOn(CodexConnection.prototype, 'call').mockImplementation(async function(this: CodexConnection, method, params) {
      const response = await original.call(this, method, params);
      if (method === failure) throw new DomainError('CODEX_UNAVAILABLE', '合成 RPC 回执不可用。', 503);
      return response;
    });
    try {
      const result = await post({ ...question, confirmedMaterials: [material()] });
      expect(result.status).toBe(503);
      expect(await result.json()).toMatchObject({ code, message: '合成 RPC 回执不可用。' });
    } finally { failNative.mockRestore(); }
    expect(readFileSync(nativeRequests, 'utf8').slice(from).includes('turn/start')).toBe(failure === 'turn/start');
  }
});

it.skipIf(process.platform !== 'darwin')('普通项目 HTTP 仅在原生派发前失败时回传未发送证明', async () => {
  mapping!.close();
  mapping = openMapping(join(root, 'workspace'), { defaultProjectParent: join(root, 'projects') });
  const token = mapping.access.issue('human', ['*']);
  const projectId = 'ordinary-project-dispatch';
  mapping.execute({ projectId, type: 'project.create', commandId: randomUUID(), expected: null,
    payload: { name: projectId, workspaceDirectory: { mode: 'default' } } }, mapping.access.authenticate(token));
  const cwd = mapping.projectDirectory(projectId)!.path;
  writeFileSync(join(cwd, 'AGENTS.md'), '本项目合成指令');
  writeFileSync(join(nativeHome, 'AGENTS.md'), '本机合成指令');
  const chat = chats = new AgentChat(directory, 'test', {
    nativeProjectPlan: true, projectDirectory: id => mapping!.projectDirectory(id), protectedProjectRoots: () => [cwd],
  });
  const app = createWorkspaceApp(mapping, origin, () => new Response(), chat);
  const headers = { Origin: origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const base = endpoint + '/conversations';
  const scope = '?projectId=' + projectId;
  const created = await app.request(base + scope, { method: 'POST', headers, body: '{}' });
  expect(created.status).toBe(201);
  const { id } = await created.json() as { id: string };
  const url = base + '/' + id;
  const post = (nativeRequestId = randomUUID()) => app.request(url + '/turns' + scope, {
    method: 'POST', headers, body: JSON.stringify({ nativeRequestId, text: '普通项目的合成问题' }),
  });
  const read = async () => (await app.request(url + scope, { headers })).json();
  const countStarts = () => readFileSync(nativeRequests, 'utf8').split('\n').filter(method => method === 'turn/start').length;
  const behavior = { recordsDirectory: nativeHome, firstSessionHeader: 'native',
    rolloutMessages: 'pagedItems', textRollout: 'native' } as const;
  const dispatchHeader = 'X-Forkwise-Codex-Dispatch';
  for (const [failure, code] of [[{ modelListError: true }, 'CODEX_UNAVAILABLE'],
    [{ inheritedTurn: true }, 'CODEX_THREAD_NOT_NEW']] as const) {
    setFixtureModels(availableModels, { ...behavior, ...failure });
    const rejected = await post();
    expect(rejected.status).toBe(503);
    expect(await rejected.json()).toMatchObject({ code });
    expect(countStarts()).toBe(0);
    expect(rejected.headers.get(dispatchHeader)).toBe('not-started');
    const detail = await read();
    expect(detail).toMatchObject({ threadId: null, messages: [] });
    expect(detail).not.toHaveProperty('nativeDispatch');
  }

  setFixtureModels(availableModels, { ...behavior, loseNativeStartReply: 'beforeRecord' });
  const requestId = randomUUID();
  for (const retry of [requestId, requestId, randomUUID()]) {
    const result = await post(retry);
    expect(result.status).toBe(503);
    expect(await result.json()).toMatchObject({ code: 'CODEX_NATIVE_DISPATCH_UNCONFIRMED' });
    expect(result.headers.get(dispatchHeader)).toBeNull();
    expect(countStarts()).toBe(1);
  }
  expect(await read()).toMatchObject({ nativeDispatch: { requestId, status: 'checking' }, messages: [] });
});

it.each([
  ['有项目', 'thread/resume', 'CODEX_DISPATCH_NOT_STARTED'],
  ['有项目', 'turn/start', 'CODEX_TIMEOUT'],
  ['无项目', 'thread/resume', 'CODEX_TIMEOUT'],
  ['无项目', 'turn/start', 'CODEX_TIMEOUT'],
] as const)('外部%s HTTP 在 %s 等待实际 RPC 超时，按是否派发返回不同结果', async (scope, method, code) => {
  const message = code === 'CODEX_DISPATCH_NOT_STARTED'
    ? '本机 Codex 在发送前等待超时，本轮未发送。请重试。'
    : '本机 Codex 等待超时。请先重新读取原生会话，再决定是否重发。';
  mapping!.close();
  mapping = openMapping(join(root, 'workspace'), { defaultProjectParent: join(root, 'projects') });
  const token = mapping.access.issue('human', ['*']), owner = mapping.access.authenticate(token);
  const projectId = 'external-timeout';
  mapping.execute({ projectId, type: 'project.create', commandId: randomUUID(), expected: null,
    payload: { name: projectId, workspaceDirectory: { mode: 'default' } } }, owner);
  const binding = mapping.projectDirectory(projectId)!;
  const threadId = randomUUID(), path = join(nativeHome, threadId + '.jsonl');
  const history = '{"type":"event_msg","payload":{"type":"agent_message","message":"原外部合成历史"}}\n';
  writeFileSync(path, history);
  writeFileSync(join(nativeHome, threadId + '.json'), JSON.stringify({ id: threadId, cwd: binding.path, path, source: 'cli',
    model, status: { type: 'idle' }, turns: [] }));
  const chat = chats = new AgentChat(directory, 'test', { projectDirectory: id => mapping!.projectDirectory(id),
    allowSyntheticDirectory: entry => entry.identity === binding.identity,
    allowSyntheticHistory: sample => sample.threadId === threadId && sample.cwd === binding.path && sample.sha256 === hashText(history) && sample.model === model,
  });
  setFixtureModels(availableModels, { recordsDirectory: nativeHome });
  const { id } = await chat.openExternal(threadId);
  if (scope === '有项目') await chat.assign(id, projectId);
  const app = createWorkspaceApp(mapping, origin, () => new Response(), chat);
  const url = `${endpoint}/conversations/${id}/turns` + (scope === '有项目' ? '?projectId=' + projectId : '');
  const post = () => app.request(url, {
    method: 'POST', headers: { Origin: origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '回执超时的合成问题', ...(scope === '有项目' && { confirmedMaterials: [] }) }),
  });
  setFixtureModels(availableModels, { recordsDirectory: nativeHome, holdResume: method === 'thread/resume' ? 'all' : false, holdStartResponse: method === 'turn/start' });
  const before = readFileSync(nativeRequests, 'utf8').length;
  const schedule = globalThis.setTimeout;
  let expire: (() => void) | undefined;
  const timers = vi.spyOn(globalThis, 'setTimeout').mockImplementation((callback, wait, ...args) => {
    const timer = schedule(callback, wait, ...args);
    if (wait === 30_000) expire = () => { clearTimeout(timer); callback(...args); };
    return timer;
  });
  const response = post();
  try {
    await expect.poll(() => readFileSync(nativeRequests, 'utf8').slice(before)).toContain(method + '\n');
    expect(expire).toBeTypeOf('function');
    expire!();
    writeFileSync(resultSignal, '', { mode: 0o600 });
    const failure = await response;
    expect(failure.status).toBe(503);
    expect(await failure.json()).toEqual({ code, message });
    expect(failure.headers.get('X-Forkwise-Codex-Dispatch')).toBe(
      scope === '无项目' && method === 'thread/resume' ? 'not-started' : null);
  } finally {
    timers.mockRestore();
    writeFileSync(resultSignal, '', { mode: 0o600 });
    await response;
    fs.unlinkSync(resultSignal);
  }
  expect(readFileSync(nativeRequests, 'utf8').slice(before).includes('turn/start')).toBe(method === 'turn/start');
  if (scope === '无项目' && method === 'thread/resume') {
    setFixtureModels(availableModels, { recordsDirectory: nativeHome });
    expect((await post()).status).toBe(202);
    await expect.poll(async () => (await chat.get(id)).busy).toBe(false);
    expect((await chat.get(id)).messages.filter(message => message.role === 'user').map(message => message.text)).toEqual(['回执超时的合成问题']);
  } else if (method === 'thread/resume') {
    setFixtureModels(availableModels, { recordsDirectory: nativeHome });
    const from = readFileSync(nativeRequests, 'utf8').length;
    const call = CodexConnection.prototype.call;
    const invalidHistory = vi.spyOn(CodexConnection.prototype, 'call').mockImplementation(async function(this: CodexConnection, name, params) {
      const result = await call.call(this, name, params);
      return name === 'thread/read' ? { thread: { id: threadId } } : result;
    });
    try {
      const failure = await post();
      expect(failure.status).toBe(503);
      expect(await failure.json()).toMatchObject({ code: 'CODEX_DISPATCH_NOT_STARTED', message: expect.stringContaining('无法读取这段原生会话') });
    } finally { invalidHistory.mockRestore(); }
    expect(readFileSync(nativeRequests, 'utf8').slice(from)).not.toContain('turn/start');
  }
});

it('材料预览复核已发历史版本的权限但不打开原生会话', async () => {
  mapping!.close();
  mapping = openMapping(join(root,'workspace'),{defaultProjectParent:join(root,'projects')});
  const actor = mapping.access.authenticate(mapping.access.issue('human',['*'])), projectId = 'preview-history';
  mapping.execute({projectId,type:'project.create',commandId:randomUUID(),expected:null,
    payload:{name:'合成历史',workspaceDirectory:{mode:'default'}}},actor);
  const cardId = 'report';
  mapping.execute({projectId,type:'thought.create',commandId:randomUUID(),expected:null,
    payload:{id:cardId,title:'合成财报 V1',text:'合成正文',x:10,y:20}},actor);
  const reader = new CardReader(mapping,actor,projectId), firstVersion = reader.read(cardId,'title').version;
  const allowed = new Set([firstVersion]);
  const chat = chats = new AgentChat(directory,'test',{projectDirectory:id=>mapping!.projectDirectory(id),
    allowSyntheticDirectory:()=>true,allowSyntheticCard:({version})=>allowed.has(version)});
  setFixtureModels(availableModels,{recordsDirectory:nativeHome});
  const {id} = chat.create(projectId);
  chat.changeCards(id,projectId,{pin:[cardId]},reader);
  await chat.send(id,'首轮合成问题',projectId,undefined,undefined,false,reader);
  await expect.poll(async()=> (await chat.get(id,projectId)).busy).toBe(false);
  expect((await chat.get(id,projectId)).error).toBeUndefined();
  mapping.execute({projectId,type:'thought.title',commandId:randomUUID(),expected:firstVersion,payload:{id:cardId,title:'合成财报 V2'}},actor);
  allowed.delete(firstVersion);
  allowed.add(reader.read(cardId,'title').version);
  const nativeBefore = readFileSync(nativeRequests,'utf8');
  expect(chat.materialStatus(id,projectId,model,reader,[cardId])).toMatchObject({state:'blocked',reason:expect.stringContaining('获准')});
  allowed.add(firstVersion);
  expect(chat.materialStatus(id,projectId,model,reader,[cardId])).toEqual({state:'ready',count:1});
  expect(readFileSync(nativeRequests,'utf8')).toBe(nativeBefore);
});

it('卡片授权在原生打开期间撤回时停止发送；启动确认丢失后用延迟的同线程消息恢复附加项', async () => {
  mapping!.close();
  mapping = openMapping(join(root, 'workspace'), { defaultProjectParent: join(root, 'projects') });
  const actor = mapping.access.authenticate(mapping.access.issue('human', ['*']));
  const projectId = 'card-project';
  mapping.execute({ projectId, type:'project.create', commandId:randomUUID(), expected:null,
    payload:{name:'合成项目',workspaceDirectory:{mode:'default'}} }, actor);
  mapping.execute({ projectId, type:'thought.create', commandId:randomUUID(), expected:null,
    payload:{id:'a',title:'合成标题',text:'私有合成内容',x:10,y:20} }, actor);
  const reader = new CardReader(mapping, actor, projectId);
  let allowed = true;
  const host = { projectDirectory: (id:string) => mapping!.projectDirectory(id),
    allowSyntheticDirectory: () => true, allowSyntheticCard: () => allowed };
  const chat = chats = new AgentChat(directory, 'test', host);
  setFixtureModels(availableModels, { recordsDirectory:nativeHome });
  const denied = chat.create(projectId);
  chat.changeCards(denied.id, projectId, {add:['a']}, reader);
  const call = CodexConnection.prototype.call;
  const revoke = vi.spyOn(CodexConnection.prototype, 'call').mockImplementation(async function(this: CodexConnection, method, params) {
    const response = await call.call(this, method, params);
    if (method === 'thread/start') allowed = false;
    return response;
  });
  try {
    await expect(chat.send(denied.id,'撤回后不应发送',projectId,undefined,undefined,false,reader))
      .rejects.toMatchObject({code:'CODEX_CARD_CONTEXT_BLOCKED'});
    expect(readFileSync(nativeRequests,'utf8')).not.toContain('turn/start');
    expect((await chat.get(denied.id,projectId)).pendingCards?.map(row=>row.cardId)).toEqual(['a']);
  } finally { revoke.mockRestore(); }

  allowed = true;
  const fresh = chat.create(projectId);
  chat.changeCards(fresh.id, projectId, {add:['a']}, reader);
  let truncated = false;
  const lost = vi.spyOn(CodexConnection.prototype, 'call').mockImplementation(async function(this: CodexConnection, method, params) {
    const response = await call.call(this, method, params);
    if (method === 'turn/start') throw new Error('合成启动确认丢失');
    if (method === 'thread/read' && truncated) {
      const value = response as {thread: {turns:unknown[]}};
      return { thread:{...value.thread,turns:[],status:{type:'idle'}} };
    }
    return response;
  });
  try {
    await expect(chat.send(fresh.id,'只发送一次',projectId,undefined,undefined,false,reader)).rejects.toThrow('合成启动确认丢失');
    const nativeBefore = readFileSync(nativeRequests,'utf8');
    expect(chat.materialStatus(fresh.id,projectId,model,reader,[])).toEqual({state:'pending',count:1});
    expect(readFileSync(nativeRequests,'utf8')).toBe(nativeBefore);
    truncated = true;
    expect((await chat.get(fresh.id,projectId)).pendingCards?.map(row=>row.cardId)).toEqual(['a']);
    truncated = false;
    const recovered = await chat.get(fresh.id,projectId);
    expect(recovered.pendingCards).toEqual([]);
    expect(recovered.messages[0]).toMatchObject({role:'user',text:'只发送一次',attached:[{cardId:'a'}]});
    expect(readFileSync(nativeRequests,'utf8').split('\n').filter(name=>name==='turn/start')).toHaveLength(1);
  } finally { lost.mockRestore(); }
  await chat.close();
  const reopened = chats = new AgentChat(directory, 'test', host);
  expect((await reopened.get(fresh.id,projectId)).messages[0]).toMatchObject({text:'只发送一次',attached:[{cardId:'a'}]});
  const journal = join(directory, 'card-context-' + fresh.id + '.json');
  expect(lstatSync(journal).mode & 0o777).toBe(0o600);
  expect(readFileSync(join(directory,'conversations.json'),'utf8')).not.toContain('合成标题');

  const storage = reopened.create(projectId);
  reopened.changeCards(storage.id,projectId,{add:['a']},reader);
  let unblock: (() => void) | undefined;
  const failAfterAccept = vi.spyOn(CodexConnection.prototype,'call').mockImplementation(async function(this:CodexConnection,method,params) {
    const response = await call.call(this,method,params);
    if (method === 'turn/start') unblock = blockIndexWrites();
    return response;
  });
  try {
    const accepted = await reopened.send(storage.id,'已受理后索引故障',projectId,undefined,undefined,false,reader);
    expect(accepted).toMatchObject({busy:true,pendingCards:[]});
    expect(accepted.messages[0]).toMatchObject({text:'已受理后索引故障',attached:[{cardId:'a'}]});
  } finally { failAfterAccept.mockRestore(); unblock?.(); }
  await expect.poll(async () => (await reopened.get(storage.id,projectId)).busy).toBe(false);
  expect((await reopened.get(storage.id,projectId)).error).toBeUndefined();
  expect((await reopened.get(storage.id,projectId)).messages[0]).toMatchObject({text:'已受理后索引故障',attached:[{cardId:'a'}]});
});

it.each([false,true])('只有已删除卡片时不启用读取工具，丢失确认按原生输入身份恢复快照（带行内引用 %s）', async (inline) => {
  mapping!.close();
  mapping = openMapping(join(root,'workspace'),{defaultProjectParent:join(root,'projects')});
  const owner = mapping.access.authenticate(mapping.access.issue('human',['*'])), projectId = 'metadata-only';
  mapping.execute({type:'project.create',projectId,commandId:randomUUID(),expected:null,
    payload:{name:'合成项目',workspaceDirectory:{mode:'default'}}},owner);
  const cardId = 'a';
  mapping.execute({type:'thought.create',projectId,commandId:randomUUID(),expected:null,
    payload:{id:cardId,title:'发送时的已删财报',text:'不应外传的合成正文',x:0,y:0}},owner);
  const reader = new CardReader(mapping,owner,projectId);
  const allowSyntheticCard = vi.fn(()=>true);
  const host = {projectDirectory:(id:string)=>mapping!.projectDirectory(id),allowSyntheticDirectory:()=>true,
    ...(inline && {allowSyntheticCard})};
  const chat = chats = new AgentChat(directory,'test',host);
  const conversation = chat.create(projectId);
  chat.changeCards(conversation.id,projectId,{pin:[cardId]},reader);
  const identity = mapping.read({type:'card.identity',projectId,id:cardId},owner);
  if (identity.availability !== 'available') throw new Error();
  const row = identity.card;
  mapping.execute({type:'thought.delete',projectId,commandId:randomUUID(),expected:{thought:row.versionId,body:row.body.versionId,
    pose:row.item.versionId,appearance:row.appearance?.versionId ?? null,cardTags:row.cardTags?.versionId ?? null},payload:{id:cardId}},owner);
  setFixtureModels(availableModels,{recordsDirectory:nativeHome,rolloutMessages:'pagedItems',requireNoCardTools:true});
  const question = '同一条合成问题';
  const part = {kind:'card' as const,projectId,cardId};
  const send = () => chat.send(conversation.id,inline ? '' : question,projectId,undefined,undefined,false,reader,[],undefined,
    inline ? [question,{...part,label:'草稿里的名称'}] : undefined);
  const displayed = inline ? question+'〔草稿里的名称〕' : question;
  const questionParts = inline ? {questionParts:[question,{...part,reference:'forkwise:card/'+projectId+'/'+cardId,title:'草稿里的名称'}]} : {};
  await expect(chat.send(conversation.id,question,projectId,undefined,undefined,false,reader.forProject('other-project')))
    .rejects.toMatchObject({code:'CODEX_CARD_CONTEXT_BLOCKED'});
  const first = await send();
  const snapshot = {kind:'card',projectId,cardId,title:row.title,deleted:true};
  expect(first.messages[0]).toMatchObject({text:displayed,fixedSnapshot:[snapshot],...questionParts});
  await expect.poll(async()=> (await chat.get(conversation.id,projectId)).busy).toBe(false);
  expect((await chat.get(conversation.id,projectId)).error).toBeUndefined();
  const call = CodexConnection.prototype.call;
  let clientId:string | undefined;
  const lost = vi.spyOn(CodexConnection.prototype,'call').mockImplementation(async function(this:CodexConnection,method,params) {
    const response = await call.call(this,method,params);
    if (method !== 'turn/start') return response;
    const args = params as {clientUserMessageId?:string;input:{text:string}[]};
    const nativeText = args.input[0]!.text;
    expect(args.input).toEqual([{type:'text',text:inline ? expect.stringContaining(question+'〔卡片引用 1〕') : question,text_elements:[]}]);
    if (inline) {
      expect(nativeText).toMatch(/\[\[fw-missing:[0-9a-f-]{36}\]\]/);
      for (const value of [row.title,'草稿里的名称','不应外传的合成正文','forkwise_read_card','【见岔本轮项目上下文'])
        expect(nativeText).not.toContain(value);
    }
    clientId = args.clientUserMessageId;
    throw new Error('合成启动确认丢失');
  });
  try {
    await expect(send()).rejects.toThrow('合成启动确认丢失');
  } finally { lost.mockRestore(); }
  const rec = join(nativeHome,first.threadId+'.jsonl');
  const accepted = readFileSync(rec,'utf8');
  expect(clientId && accepted.includes(clientId)).toBe(true);
  writeFileSync(rec,accepted.replace(clientId!,randomUUID()));
  const userMessages = async (session:AgentChat) => (await session.get(conversation.id,projectId)).messages.filter(message=>message.role === 'user');
  const other = await userMessages(chat);
  expect(other[0]).toMatchObject({text:displayed,fixedSnapshot:[snapshot],...questionParts});
  if (inline) {
    expect(other[1]?.text).toContain(question+'〔卡片引用 1〕');
    expect(other[1]?.questionParts).toBeUndefined();
  } else expect(other[1]?.text).toBe(question);
  expect(other[1]?.fixedSnapshot).toBeUndefined();
  writeFileSync(rec,accepted);
  chat.changeCards(conversation.id,projectId,{unpin:cardId},reader);
  await chat.close();
  const reopened = chats = new AgentChat(directory,'test',host);
  const recovered = await userMessages(reopened);
  expect(recovered).toHaveLength(2);
  for (const message of recovered) expect(message).toMatchObject({text:displayed,fixedSnapshot:[snapshot],...questionParts});
  expect(allowSyntheticCard).not.toHaveBeenCalled();
});

it('一段会话受理后的来源记录超限，其他会话仍可创建、保存并重开', async () => {
  mapping!.close();
  mapping = openMapping(join(root, 'workspace'), { defaultProjectParent: join(root, 'projects') });
  const actor = mapping.access.authenticate(mapping.access.issue('human', ['*']));
  const projectId = randomUUID();
  mapping.execute({ type: 'project.create', projectId, commandId: randomUUID(), expected: null, payload: { name: '合成来源容量', workspaceDirectory: { mode:'default' } } }, actor);
  const host = { projectDirectory: (id: string) => mapping!.projectDirectory(id), allowSyntheticDirectory: () => true, allowSyntheticCard: () => true };
  const chat = chats = new AgentChat(directory,'test',host);
  setFixtureModels(availableModels, { recordsDirectory: nativeHome });
  const full = chat.create(projectId), reader = new CardReader(mapping,actor,projectId);
  const fullQuestion = '合成容量边界', otherQuestion = '独立合成对话可继续';
  const byteLength = Buffer.byteLength;
  const capacity = vi.spyOn(Buffer,'byteLength').mockImplementation((value, encoding) =>
    typeof value === 'string' && value.startsWith('{"cardTurns":') && value.includes('"questionLength":' + fullQuestion.length + ',')
      ? 64 * 1024 * 1024 + 1 : byteLength(value,encoding));
  let otherId: string;
  try {
    expect(await chat.send(full.id,fullQuestion,projectId,undefined,undefined,false,reader)).toMatchObject({busy:true});
    await expect.poll(async () => (await chat.get(full.id,projectId)).busy).toBe(false);
    expect((await chat.get(full.id,projectId)).error).toContain('来源记录已满');
    otherId = chat.create(projectId).id;
    await chat.send(otherId,otherQuestion,projectId,undefined,undefined,false,reader);
    await expect.poll(async () => (await chat.get(otherId,projectId)).busy).toBe(false);
    expect((await chat.get(otherId,projectId)).error).toBeUndefined();
  } finally { capacity.mockRestore(); }
  await chat.close();
  const reopened = chats = new AgentChat(directory,'test',host);
  expect((await reopened.get(otherId,projectId)).messages[0]).toMatchObject({text:otherQuestion, attached:[]});
});

it('删除同时固定并临时附加的卡后照常发送其他卡，撤销恢复；只有未产生原生身份的入口清理固定记录', async () => {
  mapping!.close();
  mapping = openMapping(join(root,'workspace'),{defaultProjectParent:join(root,'projects')});
  const owner = mapping.access.authenticate(mapping.access.issue('human',['*'])), projectId = 'p';
  mapping.execute({type:'project.create',projectId,commandId:randomUUID(),expected:null,payload:{name:'固定',workspaceDirectory:{mode:'default'}}},owner);
  for (const id of ['left','right']) mapping.execute({type:'thought.create',projectId,commandId:randomUUID(),expected:null,
    payload:{id,title:id,text:'20%',x:10,y:10}},owner);
  const reader = new CardReader(mapping,owner,projectId);
  const host = {projectDirectory:(id:string) => mapping!.projectDirectory(id),allowSyntheticDirectory:() => true,allowSyntheticCard:() => true};
  const chat = chats = new AgentChat(directory,'test',host);
  setFixtureModels(availableModels,{recordsDirectory:nativeHome});
  const empty = chat.create(projectId), emptyPath = join(directory,'card-context-'+empty.id+'.json');
  chat.changeCards(empty.id,projectId,{pin:['left']},reader);
  const restore = blockIndexWrites();
  try {
    await expect(chat.remove(empty.id,projectId)).rejects.toThrow();
    expect(existsSync(emptyPath)).toBe(true);
    expect(chat.pinnedCards(empty.id,projectId,reader)).toHaveLength(1);
  } finally { restore(); }
  await chat.remove(empty.id,projectId);
  expect(existsSync(emptyPath)).toBe(false);

  const real = chat.create(projectId);
  chat.changeCards(real.id,projectId,{pin:['left']},reader);
  chat.changeCards(real.id,projectId,{add:['left','right']},reader);
  const state = () => mapping!.read({type:'project',projectId},owner);
  const left = state().cards.find(card => card.id === 'left')!;
  mapping.execute({type:'thought.delete',projectId,commandId:randomUUID(),expected:{thought:left.versionId,body:left.body.versionId,
    pose:left.item.versionId,appearance:null},payload:{id:'left'}},owner);
  const accepted = await chat.send(real.id,'同一问题',projectId,undefined,undefined,false,reader);
  expect(accepted.messages[0]).toMatchObject({attached:[{cardId:'right'}]});
  expect(accepted.pendingCards).toEqual([]);
  await expect.poll(async () => (await chat.get(real.id,projectId)).busy).toBe(false);
  expect(chat.pinnedCards(real.id,projectId,reader)[0]).toMatchObject({cardId:'left',deleted:true});
  mapping.execute({type:'history.undo',projectId,commandId:randomUUID(),expected:state().project.revision,payload:{}},owner);
  expect(chat.pinnedCards(real.id,projectId,reader)[0]).toEqual({cardId:'left',title:'left',reference:'forkwise:card/p/left'});
  const restoredLeft = state().cards.find(card=>card.id === 'left')!;
  await chat.send(real.id,'同一问题',projectId,undefined,undefined,false,reader);
  await expect.poll(async () => (await chat.get(real.id,projectId)).busy).toBe(false);
  const journal = join(directory,'card-context-'+real.id+'.json');
  const turns = Object.values(JSON.parse(readFileSync(journal,'utf8')).cardTurns) as {reads:{cardId:string}[]}[];
  expect(turns.map(turn => turn.reads.map(row => row.cardId))).toEqual([['right'],['left']]);
  const groupId = 'pinned-group', itemIds = state().cards.map(row=>row.item.id);
  mapping.execute({type:'group.create',projectId,commandId:randomUUID(),expected:{groups:{[groupId]:null},containment:Object.fromEntries(itemIds.map(id=>[id,null]))},
    payload:{id:groupId,itemIds}},owner);
  const object = {kind:'group' as const,id:groupId};
  chat.changeCards(real.id,projectId,{pinObject:object},reader);
  chat.changeCards(real.id,projectId,{addObject:object},reader);
  const threadId = (await chat.get(real.id,projectId)).threadId!;
  await chat.remove(real.id,projectId);
  expect(existsSync(journal)).toBe(true);
  expect((await chat.openExternal(threadId,projectId)).id).toBe(real.id);
  expect(chat.context(real.id,projectId,reader)).toMatchObject({pendingObjects:[],pinnedObjects:[object]});
  chat.changeCards(real.id,projectId,{unpin:'left'},reader);
  mapping.execute({type:'thought.title',projectId,commandId:randomUUID(),expected:restoredLeft.versionId,
    payload:{id:'left',title:'改名后的财报'}},owner);
  mapping.execute({type:'body.edit',projectId,commandId:randomUUID(),expected:restoredLeft.body.versionId,
    payload:{id:'left',text:'修订后的合成正文'}},owner);

  const firstFailure = chat.create(projectId), unindexed = join(directory,'card-context-'+firstFailure.id+'.json');
  const repair = blockIndexWrites();
  try {
    expect(() => chat.changeCards(firstFailure.id,projectId,{pin:['right']},reader)).toThrow();
  } finally { repair(); }
  await chat.close();
  const reopened = chats = new AgentChat(directory,'test',host);
  try {
    expect(reopened.pinnedCards(real.id,projectId,reader)).toEqual([]);
    expect((await reopened.get(real.id,projectId)).messages.filter(message=>message.role === 'user').map(message=>message.fixedSnapshot)).toEqual([
      [expect.objectContaining({kind:'card',projectId,cardId:'left',title:'left',deleted:true})],
      [expect.objectContaining({kind:'card',projectId,cardId:'left',title:'left',titleVersion:restoredLeft.versionId,bodyVersion:restoredLeft.body.versionId})],
    ]);
    expect(reopened.pinnedCards(firstFailure.id,projectId,reader)).toEqual([]);
    await reopened.remove(firstFailure.id,projectId);
    expect(existsSync(unindexed)).toBe(false);
  } finally { await reopened.close(); }
});

it.each(['更新','删除'] as const)('等待原生打开期间固定卡%s且旧版撤权，只核验将发送的当前版', async change => {
  mapping!.close();
  mapping = openMapping(join(root,'workspace'),{defaultProjectParent:join(root,'projects')});
  const owner = mapping.access.authenticate(mapping.access.issue('human',['*'])), projectId = 'p';
  mapping.execute({type:'project.create',projectId,commandId:randomUUID(),expected:null,payload:{name:'版本',workspaceDirectory:{mode:'default'}}},owner);
  mapping.execute({type:'thought.create',projectId,commandId:randomUUID(),expected:null,payload:{id:'left',title:'V1',text:'20%',x:10,y:10}},owner);
  const read = () => mapping!.read({type:'project',projectId},owner).cards[0]!;
  const reader = new CardReader(mapping,owner,projectId);
  const original = read();
  let authorized: string | undefined = original.versionId;
  const host = {projectDirectory:(id:string) => mapping!.projectDirectory(id),allowSyntheticDirectory:() => true,
    allowSyntheticCard:({version}:{version:string}) => version === authorized};
  const chat = chats = new AgentChat(directory,'test',host), entry = chat.create(projectId);
  setFixtureModels(availableModels,{recordsDirectory:nativeHome});
  chat.changeCards(entry.id,projectId,{pin:['left']},reader);
  const call = CodexConnection.prototype.call;
  const opening = vi.spyOn(CodexConnection.prototype,'call').mockImplementation(async function(this: CodexConnection,method,params) {
    const result = await call.call(this,method,params);
    if (method === 'thread/start') {
      if (change === '更新') {
        mapping!.execute({type:'thought.title',projectId,commandId:randomUUID(),expected:original.versionId,payload:{id:'left',title:'V2'}},owner);
        authorized = read().versionId;
      } else {
        mapping!.execute({type:'thought.delete',projectId,commandId:randomUUID(),expected:{thought:original.versionId,body:original.body.versionId,
          pose:original.item.versionId,appearance:null},payload:{id:'left'}},owner);
        authorized = undefined;
      }
    }
    return result;
  });
  try { expect(await chat.send(entry.id,'同一提问',projectId,undefined,undefined,false,reader)).toMatchObject({busy:true}); }
  finally { opening.mockRestore(); }
  await expect.poll(async () => (await chat.get(entry.id,projectId)).busy).toBe(false);
  const stored = JSON.parse(readFileSync(join(directory,'card-context-'+entry.id+'.json'),'utf8'));
  const records = Object.values(stored.cardTurns) as {reads:{version:string}[]}[];
  expect(records[0]!.reads.map(row => row.version)).toEqual(change === '更新' ? [authorized] : []);
});

it.each([
  { notifiedTurnStatus: 'interrupted' as const, recordedTurnStatus: 'completed' },
  { notifiedTurnStatus: undefined, recordedTurnStatus: 'interrupted' },
  { notifiedTurnStatus: 'interrupted' as const, recordedTurnStatus: 'completed', legacy: 'only' },
  { notifiedTurnStatus: undefined, recordedTurnStatus: 'interrupted', legacy: 'only' },
  { notifiedTurnStatus: 'interrupted' as const, recordedTurnStatus: 'completed', legacy: 'same-id' },
  { notifiedTurnStatus: 'interrupted' as const, recordedTurnStatus: 'completed', legacy: 'different-ids' },
])('同一原生回合终态不一致（%j）时正文可读，候选和交接共享写入限制', async behavior => {
  mapping!.close();
  const hostMapping = mapping = openMapping(join(root,'workspace'), { defaultProjectParent: join(root,'projects') });
  const token = hostMapping.access.issue('human', ['*']);
  const owner = hostMapping.access.authenticate(token);
  for (const projectId of ['a', 'b']) hostMapping.execute({ projectId, commandId: randomUUID(), type: 'project.create', expected: null,
    payload: { name: projectId, workspaceDirectory: { mode: 'default' } } }, owner);
  const host = { projectDirectory: (id: string) => hostMapping.projectDirectory(id), allowSyntheticDirectory: () => true };
  let chat = chats = new AgentChat(directory, 'test', host);
  let app = createWorkspaceApp(hostMapping, origin, () => new Response(), chat);
  const { id } = chat.create('a');
  const post = (path: string, body: object) => app.request(endpoint + '/conversations/' + id + path + '?projectId=a', {
    method: 'POST', headers: { origin, authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  setFixtureModels(availableModels, { recordsDirectory: nativeHome, rolloutMessages: 'pagedItems',
    failSecondResultRead: !behavior.notifiedTurnStatus,
    ...(behavior.notifiedTurnStatus ? { notifiedTurnStatus: behavior.notifiedTurnStatus } : {}), recordedTurnStatus: behavior.recordedTurnStatus });
  const sent = await post('/turns', { text: '验收冲突回合的合成正文' });
  expect(sent.status).toBe(202);
  const { threadId } = await sent.json() as { threadId: string };
  await expect.poll(async () => (await chat.get(id, 'a')).busy, { timeout: 3_000 }).toBe(false);
  const path = join(nativeHome, threadId + '.json');
  const native = JSON.parse(readFileSync(path, 'utf8'));
  const turn = native.turns[0];
  const item = turn.items.find((row: { type: string }) => row.type === 'agentMessage');
  const answerRef = { turnId: turn.id, messageId: item.id, answerHash: hashText(item.text) };
  // Use a complete excerpt receipt instead of making the negative pass on the older rollout gate.
  const rows = readFileSync(native.path, 'utf8');
  expect(rows).toContain('"type":"item_completed"');
  expect(rows).toContain('"type":"task_complete"');
  const header = { timestamp: '2026-11-27T08:00:00Z', type: 'session_meta', payload: { id: threadId } };
  writeFileSync(native.path, JSON.stringify(header) + '\n' + rows);
  let extraTurnId: string | undefined;
  if (behavior.legacy) {
    await chat.close();
    const index = join(directory, 'conversations.json');
    const saved = {
      id, projectId: 'a', threadId, model, checkpoint: null,
      unverifiedResult: { turnId: turn.id, status: behavior.notifiedTurnStatus ?? 'completed' },
    };
    let marker: { turnId: string; notifiedStatus: string } | undefined;
    if (behavior.legacy === 'same-id') {
      marker = { turnId: turn.id, notifiedStatus: 'completed' };
    } else if (behavior.legacy === 'different-ids') {
      extraTurnId = randomUUID();
      marker = { turnId: extraTurnId, notifiedStatus: 'interrupted' };
      native.turns.push({ id: extraTurnId, status: 'completed', items: [{ id: randomUUID(), type: 'agentMessage', text: '另一个回合的合成正文' }] });
    }
    const savedBytes = JSON.stringify([{ ...saved, ...(marker ? { terminalStatusConflict: marker } : {}) }]);
    writeFileSync(index, savedBytes);
    const toolId = randomUUID();
    turn.items.push({ id: toolId, type: 'fileChange', status: 'declined', changes: [{ path: 'synthetic-marker', diff: '' }] });
    writeFileSync(path, JSON.stringify(native));
    writeFileSync(join(directory, `tool-approvals-${id}.json`), JSON.stringify([{
      id: randomUUID(), threadId, turnId: turn.id, itemId: toolId, requestId: 0,
      type: 'file', state: 'confirmed', decision: 'decline',
    }]), { mode: 0o600 });
    chat = chats = new AgentChat(directory, 'test', host);
    app = createWorkspaceApp(hostMapping, origin, () => new Response(), chat);
    const cold = await chat.get(id, 'a');
    expect(readFileSync(index, 'utf8')).toBe(savedBytes);
    expect(cold.messages.find(message => message.role === 'approval')?.approval)
      .toMatchObject({ turnId: turn.id, state: 'confirmed', decision: 'decline' });
    expect(cold.messages.find(message => message.id === toolId)?.text).toContain('已拒绝');
    expect(cold.error).toContain('暂无法续发');
    if (behavior.legacy === 'same-id') {
      expect(cold.nativeTurn).toEqual({ id: turn.id, status: 'completed' });
      expect(cold.messages.find(message => message.id === 'turn-status-' + turn.id)?.turnStatus).toBe('completed');
      expect(cold.messages.find(message => message.id === item.id)?.answerRef).toEqual(answerRef);
    } else {
      expect(cold.error).toContain('未确认');
      expect(cold.nativeTurn).toBeUndefined();
      expect(cold.messages.some(message => message.id === 'turn-status-' + turn.id)).toBe(false);
      expect(cold.messages.find(message => message.id === item.id)?.answerRef).toBeUndefined();
      if (extraTurnId) expect(cold.messages.find(message => message.text === '另一个回合的合成正文')?.answerRef).toBeUndefined();
    }
  }
  const readback = (await chat.get(id, 'a')).messages.find(message => message.id === item.id)!;
  expect(readback.text).toBe(item.text);
  const candidate = { requestId: randomUUID(), text: '把第 1 段加入画布', answerRef, x: 20, y: 30 };
  const handoff = { requestId: randomUUID(), targetProjectId: 'b', answerRef, paragraph: 1 };
  const [candidateDenied, handoffDenied] = [await post('/candidates', candidate), await post('/handoffs', handoff)];
  expect([candidateDenied.status, handoffDenied.status]).toEqual([409, 409]);
  for (const denied of [candidateDenied, handoffDenied])
    expect(await denied.json()).toMatchObject({ code: 'CHAT_ANSWER_UNAVAILABLE' });
  if (behavior.legacy !== 'same-id') expect(readback.answerRef).toBeUndefined();
  expect(hostMapping.read({ type: 'project', projectId: 'a' }, owner).cards).toEqual([]);
  expect(chat.list('b')).toEqual([]);

  if (behavior.legacy) {
    expect((await post('/turns', { text: '旧索引来源仍未核实时续发' })).status).toBe(403);
  } else if (!behavior.notifiedTurnStatus) {
    turn.status = 'completed';
    writeFileSync(path, JSON.stringify(native));
    writeFileSync(join(directory, `tool-approvals-${id}.json`), '{', { mode: 0o600 });
    const aligned = await app.request(endpoint + '/conversations/' + id + '?projectId=a', { headers: { origin, authorization: 'Bearer ' + token } });
    expect(aligned.status).toBe(200);
    const detail = await aligned.json() as Awaited<ReturnType<AgentChat['get']>>;
    expect(detail.error).toBeUndefined();
    expect(detail.approvalWarning).toContain('部分审批回执未能保存或读取');
    expect(detail.messages.findLast(message => message.role === 'assistant')?.answerRef).toEqual(answerRef);
    expect((await post('/candidates', candidate)).status).toBe(200);
    expect((await post('/handoffs', handoff)).status).toBe(201);
    expect(hostMapping.read({ type: 'project', projectId: 'a' }, owner).cards[0]?.body.blocks).toMatchObject([{ text: item.text }]);
    expect((await chat.get(handoff.requestId, 'b')).handoff?.text).toBe(item.text);
  }
}, 15_000);

it('缺失标签随已展示段写入候选及交接，仅精确授权后发送，并保留已授权的原项目材料入口',async()=>{
  mapping!.close();
  const hostMapping = mapping = openMapping(join(root,'workspace'),{defaultProjectParent:join(root,'projects')});
  const token = hostMapping.access.issue('human',['*']), owner = hostMapping.access.authenticate(token);
  for (const projectId of ['a','b']) {
    hostMapping.execute({projectId,commandId:randomUUID(),type:'project.create',expected:null,
      payload:{name:projectId,workspaceDirectory:{mode:'default'}}},owner);
    hostMapping.execute({projectId,commandId:randomUUID(),type:'thought.create',expected:null,
      payload:{id:projectId+'-removed',title:projectId === 'a' ? '指引' : '已删的课件',text:'不外传的墓碑正文',x:0,y:0}},owner);
    const card = hostMapping.read({type:'project',projectId},owner).cards[0]!;
    hostMapping.execute({projectId,commandId:randomUUID(),type:'thought.delete',expected:{thought:card.versionId,body:card.body.versionId,
      pose:card.item.versionId,appearance:card.appearance?.versionId ?? null,cardTags:card.cardTags?.versionId ?? null},payload:{id:card.id}},owner);
  }
  hostMapping.execute({projectId:'a',commandId:randomUUID(),type:'thought.create',expected:null,
    payload:{id:'report',title:'原项目财报',text:'仅在工具读取的财报正文',x:0,y:0}},owner);
  hostMapping.execute({projectId:'a',commandId:randomUUID(),type:'asset.save',expected:null,
    payload:{id:'original-pdf',name:'原项目报表.pdf',kind:'file',mime:'application/pdf',base64:Buffer.from('%PDF-1.4 fixture').toString('base64')}},owner);
  const allowedHandoff = new Map<string,string>();
  const allowSyntheticHandoff = vi.fn((sample:{sourceProjectId:string;targetProjectId:string;conversationId:string;model:string;sha256:string})=>
    sample.sourceProjectId === 'a' && sample.targetProjectId === 'b' && sample.model === model && allowedHandoff.get(sample.conversationId) === sample.sha256);
  const chat = chats = new AgentChat(directory,'test',{projectDirectory:id=>hostMapping.projectDirectory(id),allowSyntheticDirectory:()=>true,
    allowSyntheticCard:sample=>sample.projectId === 'a' && sample.cardId === 'report',
    allowSyntheticPdf:sample=>sample.projectId === 'a' && sample.assetId === 'original-pdf',allowSyntheticHandoff});
  const app = createWorkspaceApp(hostMapping,origin,()=>new Response(),chat);
  const request = (id:string,projectId:string,path:string,body?:object,credential=token)=>app.request(endpoint+'/conversations/'+id+path+'?projectId='+projectId,
    {method:body ? 'POST' : 'GET',headers:{origin,authorization:'Bearer '+credential,'content-type':'application/json'},...(body && {body:JSON.stringify(body)})});
  const a = chat.create('a');
  setFixtureModels(availableModels,{recordsDirectory:nativeHome,rolloutMessages:'pagedItems',answerWithMissingReference:true,requireNoCardTools:true});
  const original = await request(a.id,'a','/turns',{questionParts:['请核对',{kind:'card',projectId:'a',cardId:'a-removed'}]});
  expect(original.status).toBe(202);
  const {threadId} = await original.json();
  await expect.poll(async()=> (await chat.get(a.id,'a')).busy).toBe(false);
  const source = await chat.get(a.id,'a');
  expect(source.error).toBeUndefined();
  const answer = source.messages.findLast(message=>message.role === 'assistant')!, answerRef = answer.answerRef!;
  const missingText = '缺少指引，无法核对。';
  const nativeSource = JSON.parse(readFileSync(join(nativeHome,threadId+'.json'),'utf8')).turns[0].items;
  expect(nativeSource[0].content[0].text).not.toContain('指引');
  expect(nativeSource[1].text).toMatch(/缺少\[\[fw-missing:/);
  expect(answerRef.answerHash).toBe(hashText(nativeSource[1].text));

  const candidate = await request(a.id,'a','/candidates',{requestId:randomUUID(),text:'把第二段加入画布',answerRef,x:20,y:30});
  expect(candidate.ok).toBe(true);
  const saved = hostMapping.read({type:'project',projectId:'a'},owner).cards.find(card=>
    card.aiOrigin && 'chat' in card.aiOrigin && card.aiOrigin.chat.messageId === answerRef.messageId)!;
  expect(saved.body.blocks).toMatchObject([{text:missingText}]);
  expect(saved.aiOrigin).toMatchObject({chat:{...answerRef,paragraph:2,sources:[]}});
  expect(answer.text).toBe('财报段。\n\n'+missingText);
  expect((await request(a.id,'a','/handoffs',{requestId:randomUUID(),targetProjectId:'b',paragraph:2,
    answerRef:{...answerRef,answerHash:hashText(answer.text)}})).status).toBe(409);

  const reader = new CardReader(hostMapping,owner,'b');
  for (const grant of [
    {kind:'card' as const,id:'report',reference:formatCardReference('a','report')},
    {kind:'pdf' as const,id:'original-pdf',reference:formatPdfReference('a','original-pdf')},
    undefined,
  ]) {
    const target = randomUUID();
    const handoff = {requestId:target,targetProjectId:'b',answerRef,paragraph:2};
    expect((await request(a.id,'a','/handoffs',handoff)).status).toBe(201);
    expect((await (await request(target,'b','')).json()).handoff).toEqual({sourceProjectId:'a',text:missingText,grants:[]});
    const format = grant ?? {kind:'card' as const,id:'report',reference:formatCardReference('a','report')};
    const change = (allow:boolean)=>request(target,'b','/handoff/access',{kind:format.kind,id:format.id,allow});
    expect((await change(true)).status).toBe(200);
    if (grant) expect(chat.sourceReader(target,'b','a',grant.kind,grant.id,reader).projectId).toBe('a');
    else {
      expect((await change(false)).status).toBe(200);
      expect(()=>chat.sourceReader(target,'b','a',format.kind,format.id,reader)).toThrow('此对话尚未获准读取这项原项目材料。');
    }
    const body = {questionParts:['请读取 '+format.reference+' 并核对',{kind:'card',projectId:'b',cardId:'b-removed'}]};
    allowedHandoff.set(target,hashText('缺少第 1 处卡片引用，无法核对。'));
    const blocked = await request(target,'b','/turns',body);
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toMatchObject({code:'CODEX_HANDOFF_BLOCKED'});
    expect(allowSyntheticHandoff.mock.lastCall?.[0]).toEqual({sourceProjectId:'a',targetProjectId:'b',conversationId:target,model,sha256:hashText(missingText)});
    allowedHandoff.set(target,hashText(missingText));
    setFixtureModels(availableModels,{recordsDirectory:nativeHome,rolloutMessages:'pagedItems',requireNoCardTools:!grant});
    const delivered = await request(target,'b','/turns',body);
    expect(delivered.status).toBe(202);
    const detail = await delivered.json();
    await expect.poll(async()=> (await chat.get(target,'b')).busy).toBe(false);
    expect((await chat.get(target,'b')).error).toBeUndefined();
    const text = JSON.parse(readFileSync(join(nativeHome,detail.threadId+'.json'),'utf8')).turns[0].items[0].content[0].text;
    expect(text).toContain('【交接说明】\n'+missingText);
    expect(text).toContain(format.reference);
    expect(text).not.toContain('已删的课件');
    expect(text).not.toContain('仅在工具读取的财报正文');
    const tool = format.kind === 'card' ? 'forkwise_read_card' : 'forkwise_read_pdf';
    if (grant) expect(text).toContain(tool);
    else expect(text).not.toContain('【见岔本轮项目上下文');
  }
},15_000);

it('交接历史按本次身份重验原项目，受控终端恢复等待期间撤销许可后不交付历史',async()=>{
  const hostMapping = mapping!, token = hostMapping.access.issue('human',['*']), owner = hostMapping.access.authenticate(token);
  const groupPath = join(root,'b-project'); mkdirSync(groupPath,{mode:0o700});
  const { inspectProjectDirectory } = await import('../src/mapping/project-directory.js');
  const entry = inspectProjectDirectory(groupPath);
  for (const projectId of ['a','b']) hostMapping.execute({projectId,commandId:randomUUID(),type:'project.create',expected:null,payload:{name:projectId}},owner);
  const host = {projectDirectory:()=>entry,allowSyntheticDirectory:()=>true,allowSyntheticHandoff:()=>true};
  const chat = chats = new AgentChat(directory,'test',host);
  const a = chat.create('a'), id = randomUUID();
  const answerRef = {turnId:'t',messageId:'m',answerHash:createHash('sha256').update('结论').digest('hex')};
  const mock = vi.spyOn(chat,'candidate').mockResolvedValue({text:'结论',origin:{...answerRef,projectId:'a',conversationId:a.id,threadId:randomUUID(),paragraph:1,sources:[]}});
  await chat.handoff(a.id,'a',{requestId:id,targetProjectId:'b',answerRef,paragraph:1},()=>{});
  mock.mockRestore();
  setFixtureModels(availableModels,{recordsDirectory:groupPath});
  const {threadId} = await chat.send(id,'首轮合成问题','b');
  await expect.poll(async()=>(await chat.get(id,'b')).busy).toBe(false);
  await chat.close();
  // Restore a prior release receipt under A's identity, as the card tool writes it.
  const saved = join(directory,'card-context-'+id+'.json'), sidecar = JSON.parse(readFileSync(saved,'utf8'));
  sidecar.handoff.grants = [{kind:'card',id:'source'}];
  sidecar.cardTurns = {old:{questionLength:1,inputHash:'old',attached:[],reads:[{reference:'forkwise:card/a/source',cardId:'source',title:'合成',
    part:'body',version:'v1',sha256:'receipt',marker:'[[fw:'+randomUUID()+']]'}]}};
  writeFileSync(saved,JSON.stringify(sidecar));
  const restored = chats = new AgentChat(directory,'test',{...host,allowSyntheticCard:sample=>sample.projectId === 'a'});
  const humanB = hostMapping.access.issue('human',['b']);
  const app = createWorkspaceApp(hostMapping,origin,()=>new Response(),restored);
  const post = (path:string,body:object,session=token)=>app.request(endpoint+'/conversations/'+id+path+'?projectId=b',{
    method:'POST',headers:{origin,authorization:'Bearer '+session,'content-type':'application/json'},body:JSON.stringify(body),
  });
  expect((await post('/turns',{text:'B 凭据不能重发 A 的历史'},humanB)).status).toBe(403);
  const limited = await connectTerminal(await post('/terminal',{},humanB),threadId!);
  const args = {threadId,includeTurns:true};
  expect(await limited.request('thread/read',args)).toHaveProperty('error');
  expect(await limited.request('thread/resume',{threadId})).toHaveProperty('error');
  setFixtureModels(availableModels,{recordsDirectory:groupPath,holdResume:true});
  const terminal = await connectTerminal(await post('/terminal',{}),threadId!);
  const start = readFileSync(nativeRequests,'utf8').length;
  const resume = terminal.send('thread/resume',{threadId});
  try {
    await expect.poll(()=>readFileSync(nativeRequests,'utf8').slice(start)).toContain('thread/resume\n');
    expect((await post('/handoff/access',{kind:'card',id:'source',allow:false},humanB)).status).toBe(200);
  } finally { writeFileSync(resultSignal,'',{mode:0o600}); }
  expect(await terminal.waitFor(frame=>frame.id === resume)).toHaveProperty('error');
  expect(await terminal.request('thread/read',args)).toHaveProperty('error');
  expect(await terminal.request('thread/turns/list',{threadId,limit:1})).toHaveProperty('error');
  expect(await terminal.request('thread/items/list',{threadId,turnId:'t',limit:1})).toHaveProperty('error');
},15_000);
