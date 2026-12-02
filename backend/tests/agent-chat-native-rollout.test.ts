import { createCanvas } from '@napi-rs/canvas';
import { closeGroupFixtures, groupFixture } from './group-fixture.js';
import { openMapping } from '../src/mapping/storage.js';
import { createWorkspaceApp } from '../src/mapping/http.js';
import { isDeepStrictEqual } from 'node:util';
import { CardReader, hashText, type CardPermission } from '../src/agent-chat/card-context.js';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join, relative, resolve } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { z } from 'zod';
import WebSocket from 'ws';
import { AgentChat, openAgentChatDirectory } from '../src/agent-chat/chat.js';
import { codexBinary, CodexConnection } from '../src/agent-chat/codex.js';
import { inspectProjectDirectory } from '../src/mapping/project-directory.js';
import { nativeUnixShell } from '../src/agent-chat/rollout-context.js';

const binary = process.env.FORKWISE_TEST_CODEX_BINARY;
const apiKey = 'synthetic-local-only';

async function executableState(path: string) {
  const target = realpathSync.native(path);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(target)) hash.update(chunk);
  return { target, mode: statSync(target).mode & 0o7777, sha256: hash.digest('hex') };
}

async function respond(res: ServerResponse, turn: number, quotaPercent?: number, ask = false, code = false,
  hostedQuestion = false, streaming?: { second: Promise<void>; finish: Promise<void> }, answer?:string) {
  const prefix = `第${turn}段合成`;
  const text = answer ?? (streaming ? prefix + '回答' : `合成回答 ${turn}`);
  const message = { type: 'message', id: `msg_${turn}`, role: 'assistant', phase: 'final_answer',
    status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] };
  const emit = (type: string, fields: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...fields })}\n\n`);
  res.writeHead(200, { 'Content-Type': 'text/event-stream',
    ...(quotaPercent !== undefined ? {
      'x-codex-primary-used-percent': Object.is(quotaPercent, -0) ? '-0' : String(quotaPercent),
      'x-codex-primary-window-minutes': '300',
      'x-codex-primary-reset-at': '1800000000',
      'x-codex-secondary-used-percent': '25', 'x-codex-secondary-window-minutes': '10080', 'x-codex-secondary-reset-at': '1800000100',
    } : {}),
  });
  emit('response.created', { response: { id: `resp_${turn}`, status: 'in_progress' } });
  const item = ask ? { type: 'function_call', id: 'fc_sample', call_id: 'call_sample', name: 'request_user_input', ...(hostedQuestion ? {} : { namespace: 'functions' }),
    arguments: JSON.stringify({ questions: [{ id: 'color', header: '选择', question: '选哪个？', options: [{ label: '青', description: '颜色' }] }] }),
    status: 'completed' } : code ? { type: 'custom_tool_call', id: 'fc_fixture', call_id: 'call_fixture',
      name: 'exec', namespace: 'functions', status: 'completed', input: 'text(42);' } : message;
  emit('response.output_item.added', { output_index: 0, item: ask || code ? { ...item, arguments: '', status: 'in_progress' } : { ...message, status: 'in_progress', content: [] } });
  if (!ask && !code) {
    const part = { output_index: 0, content_index: 0, item_id: message.id };
    emit('response.output_text.delta', { ...part, delta: streaming ? prefix : text });
    if (streaming) {
      await streaming.second;
      emit('response.output_text.delta', { ...part, delta: '回答' });
      await streaming.finish;
    }
  }
  emit('response.output_item.done', { output_index: 0, item });
  emit('response.completed', { response: { id: `resp_${turn}`, status: 'completed', output: [item],
    usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 } } });
  res.end();
}

type TerminalFrame = { id?: number; method?: string; result?: unknown; params?: unknown };

it.skipIf(process.platform !== 'darwin')('只解析自动发现的官方 standalone 链接，保留自定义启动脚本和显式入口', () => {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'fw-codex-discovery-'));
  onTestFinished(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });
  vi.stubEnv('HOME', home);
  vi.stubEnv('FORKWISE_CODEX_BINARY', undefined);
  const bin = join(home, '.local', 'bin');
  const installed = join(home, '.codex', 'packages', 'standalone', 'current', 'bin');
  mkdirSync(bin, { recursive: true });
  mkdirSync(installed, { recursive: true });
  const launcher = join(bin, 'codex'), target = join(installed, 'codex');
  writeFileSync(target, '', { mode: 0o700 });
  symlinkSync(target, launcher);
  expect(codexBinary()).toBe(target);
  vi.stubEnv('FORKWISE_CODEX_BINARY', launcher);
  expect(codexBinary()).toBe(launcher);
  vi.stubEnv('FORKWISE_CODEX_BINARY', undefined);
  rmSync(launcher);
  const custom = join(home, 'custom-codex');
  writeFileSync(custom, '#!/bin/sh\n', { mode: 0o700 });
  symlinkSync(custom, launcher);
  expect(codexBinary()).toBe(launcher);
});

async function connectTerminal(chat: AgentChat, id: string) {
  const { command } = await chat.terminal(id);
  const path = /--remote 'unix:\/\/([^']+)'/.exec(command)?.[1];
  expect(path).toBeDefined();
  const socket = new WebSocket(`ws+unix:${path}:/`, { handshakeTimeout: 3_000 });
  const frames: TerminalFrame[] = [];
  socket.on('message', raw => frames.push(JSON.parse(raw.toString()) as TerminalFrame));
  onTestFinished(() => socket.terminate());
  await once(socket, 'open');
  let sequence = 0;
  async function waitFor(predicate: (frame: TerminalFrame) => boolean) {
    return vi.waitFor(() => {
      const frame = frames.find(predicate);
      expect(frame).toBeDefined();
      return frame!;
    }, { timeout: 5_000 });
  }
  const request = (method: string, params: object) => {
    const requestId = ++sequence;
    socket.send(JSON.stringify({ id: requestId, method, params }));
    return waitFor(frame => frame.id === requestId);
  };
  expect(await request('initialize', { clientInfo: { name: 'codex-tui', version: 'test' } })).toHaveProperty('result');
  socket.send(JSON.stringify({ method: 'initialized' }));
  return { request, waitFor };
}

it('Linux 无 passwd 条目时按文件系统语义选择 PATH 中第一个可执行的 bash', async () => {
  const executables = [process.execPath, '/bin/sh'];
  const before = await Promise.all(executables.map(executableState));
  onTestFinished(async () => expect(await Promise.all(executables.map(executableState))).toEqual(before));
  const root = mkdtempSync(join(tmpdir(), 'fw-shell-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const decoy = join(root, 'decoy');
  const tools = join(root, 'actual', 'tools');
  mkdirSync(decoy);
  mkdirSync(tools, { recursive: true });
  writeFileSync(join(root, 'bash'), '', { mode: 0o600 });
  symlinkSync('/bin/sh', join(decoy, 'bash'));
  symlinkSync(process.execPath, join(tools, 'bash'));
  symlinkSync(tools, join(root, 'linked-tools'));
  vi.stubEnv('PATH', [root, `${root}/missing/../decoy`, 'linked-tools/../tools'].join(delimiter));
  onTestFinished(() => { vi.unstubAllEnvs(); });
  const shell = nativeUnixShell(root, '', 'linux');
  expect(shell?.kind).toBe('bash');
  expect(await executableState(shell!.path)).toEqual(before[0]);
});

type Scenario = {
  name: string;
  model?: 'gpt-6.1-terra';
  plan?: boolean;
  interactive?: boolean;
  streaming?: boolean;
  unknownCode?: boolean;
  immediate?: boolean;
  hostedQuestion?: boolean;
  normalHost?: boolean;
  userInstall?: boolean;
  candidate?: boolean;
  materialGate?: boolean;
  inlineCard?: boolean;
  image?: boolean;
  personality?: 'none';
  unspecifiedEffort?: boolean;
  quotaPercent?: number;
  parentShell?: 'absent' | 'different';
  directory?: string;
  terminal?: 'high' | 'interrupt';
  alterRecording?: (recording: string) => string;
};

it.skipIf(!binary).each<Scenario>([
  { name: '默认设置' },
  { name:'项目卡片外传资格的首次发送、重开和换模型', materialGate:true },
  { name:'句中引用外传资格、发送时标题与重开回读', materialGate:true, inlineCard:true },
  { name: '正常宿主只读会话本地摘录及导入历史', normalHost:true,candidate:true },
  { name: '原生图片的实际接收与续发', image:true },
  { name: '原生图片历史字节被改写',image:true,alterRecording: value=>
    value.replace('"type":"input_image","image_url":"data:image/png;base64,','"type":"input_image","image_url":"data:image/png;base64,AAAA') },
  { name: '两个原生会话并行输出', streaming: true, immediate: true },
  { name: '用户目录安装 Codex 的无项目派生只读会话', normalHost: true, userInstall: true },
  { name: '正常宿主受控终端恢复', normalHost: true, terminal: 'high' },
  { name: '正常宿主 Terra 计划模式', normalHost: true, model: 'gpt-6.1-terra', plan: true },
  { name: '计划模式交互输入', model: 'gpt-6.1-terra', plan: true, interactive: true },
  { name: '无命名空间的原生交互输入', model: 'gpt-6.1-terra', plan: true, interactive: true, hostedQuestion: true },
  { name: '交互调用标识被替换', model: 'gpt-6.1-terra', plan: true, interactive: true,
    alterRecording: recording => recording.replaceAll('"call_id":"call_sample"', '"call_id":"call_other"') },
  { name: '交互输入被修改', model: 'gpt-6.1-terra', plan: true, interactive: true,
    alterRecording: recording => recording.replace('"answer":"青"', '"answer":"未知"') },
  { name: '未归属的 code-mode 即时回读', unknownCode: true, immediate: true },
  { name: '未归属的 code-mode 输出只读回看', unknownCode: true },
  { name: 'Terra 计划模式', model: 'gpt-6.1-terra', plan: true },
  { name: 'Terra 默认模式', model: 'gpt-6.1-terra' },
  { name: 'Luna 计划模式', plan: true },
  { name: '无 Personality', personality: 'none' },
  { name: '未指定推理强度', unspecifiedEffort: true },
  { name: '主窗口和次窗口均有配额', quotaPercent: 13.5 },
  { name: '配额百分比使用科学记数法', quotaPercent: 1e-6 },
  { name: '配额百分比使用正指数时可继续发送', quotaPercent: 1e16 },
  { name: '配额百分比保留负零', quotaPercent: -0 },
  { name: '父进程无 SHELL', parentShell: 'absent' },
  { name: '父进程 SHELL 与登录 shell 不一致', parentShell: 'different' },
  { name: '工作目录含 XML 特殊字符', directory: "A&B<C>\"D'" },
  { name: '终端将推理强度从 low 改为 high', terminal: 'high' },
  { name: '终端中断回合', terminal: 'interrupt' },
  { name: '配额记录含重复键时拒绝续发', quotaPercent: 13.5,
    alterRecording: recording => recording.replace('"used_percent":13.5,', '"used_percent":0.0,"used_percent":13.5,') },
  { name: '配额百分比含异常精度时拒绝续发', quotaPercent: 13.5,
    alterRecording: recording => recording.replace('"used_percent":25.0,', '"used_percent":25.0000000000000001,') },
  { name: '调整配额字段顺序后仍拒绝异常百分比格式', quotaPercent: 13.5,
    alterRecording: recording => recording.replace('"used_percent":25.0,"window_minutes":10080,',
      '"window_minutes":10080,"used_percent":25,') },
  { name: '中断标记来自其他回合时拒绝续发', terminal: 'interrupt',
    alterRecording: recording => recording.replace(
      /("turn_id":")[^"]+(","create_time":[^,]+,"content_item_kinds":\["generic\.turn_aborted"\])/,
      '$1foreign-turn$2') },
])('Codex 0.172.0 延迟回读（$name）', async scenario => {
  const root = join(realpathSync(tmpdir()), `fw-native-${randomUUID()}`);
  const directory = scenario.directory ? join(root, scenario.directory) : root;
  const executables = [binary!, process.execPath];
  const before = await Promise.all(executables.map(executableState));
  const codexTarget = before[0]!.target;
  onTestFinished(async () => expect(await Promise.all(executables.map(executableState))).toEqual(before));
  mkdirSync(root, { mode: 0o700 });
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  // Relative PATH entries must be checked from the actual child cwd.
  const cwd = join(directory, 'no-project');
  mkdirSync(cwd, { recursive: true, mode: 0o700 });
  const selected = nativeUnixShell(cwd);
  if (!selected) throw new Error('无法确定 Codex 原生 shell');
  const shell = selected.path;
  const otherShell = selected.kind === 'bash' ? '/bin/zsh' : '/bin/bash';
  const shellBefore = await executableState(shell);
  before.push(shellBefore);
  executables.push(shellBefore.target);
  const home = join(root, 'home'), native = join(root, 'codex'), sqlite = join(root, 'sqlite'), tmp = join(root, 'tmp');
  for (const dir of [home, native, sqlite, tmp]) mkdirSync(dir, { mode: 0o700 });
  onTestFinished(() => { vi.unstubAllEnvs(); });
  // The service may run in UTC while its native child uses the local system zone.
  vi.stubEnv('TZ', 'UTC');
  vi.stubEnv('SHELL', scenario.parentShell === 'absent' ? undefined : scenario.parentShell === 'different' ? otherShell : shell);
  for (const [name, value] of Object.entries({ HOME: home, CODEX_HOME: native, CODEX_SQLITE_HOME: sqlite, TMPDIR: tmp,
    FORKWISE_CODEX_BINARY: codexTarget })) vi.stubEnv(name, value);
  if (scenario.userInstall) {
    const bin = join(home, '.local', 'bin');
    const packages = join(home, '.codex', 'packages', 'standalone');
    const release = join(packages, 'releases', 'fixture', 'bin');
    mkdirSync(bin, { recursive: true, mode: 0o700 });
    mkdirSync(release, { recursive: true, mode: 0o700 });
    symlinkSync(resolve(binary!), join(release, 'codex'));
    symlinkSync(join('releases', 'fixture'), join(packages, 'current'));
    symlinkSync(relative(bin, join(packages, 'current', 'bin', 'codex')), join(bin, 'codex'));
    vi.stubEnv('FORKWISE_CODEX_BINARY', undefined);
  }
  for (const name of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY']) {
    const value = name === 'NO_PROXY' ? '127.0.0.1' : 'http://127.0.0.1:1';
    vi.stubEnv(name, value);
    vi.stubEnv(name.toLowerCase(), value);
  }
  expect(execFileSync(codexTarget, ['--version'], { cwd: root, encoding: 'utf8',
    env: { HOME: home, CODEX_HOME: native, CODEX_SQLITE_HOME: sqlite, TMPDIR: tmp } }).trim()).toBe('codex-cli 0.172.0');

  let requests = 0;
  let release!: () => void;
  const delayedTurn = scenario.terminal || scenario.unknownCode ? 2 : 1;
  const delayedReadReady = new Promise<void>(resolve => { release = resolve; });
  const chunks: { second: () => void; finish: () => void }[] = [];
  const receivedImages:string[][] = [];
  const materialRequests:{model:string;body:string}[] = [];
  const server = createServer(async (req, res) => {
    let answer = scenario.candidate ? '第一段。\n\n第二段。' : undefined;
    if (scenario.materialGate && req.method === 'POST' && req.url === '/v1/responses') {
      const chunks:Buffer[] = [];
      for await (const data of req) chunks.push(Buffer.from(data));
      const body = Buffer.concat(chunks).toString('utf8');
      materialRequests.push({model:JSON.parse(body).model,body});
      const marker = body.match(/\[\[fw:[0-9a-f-]{36}\]\]/)?.[0];
      answer = '合成标题已核对'+(marker ?? '');
    } else if (scenario.image) {
      const chunks:Buffer[] = [];
      for await (const data of req) chunks.push(Buffer.from(data));
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {input:{role?:string;content?:{type:string;image_url?:string}[]}[]};
      receivedImages.push(body.input.filter(row=>row.role === 'user').flatMap(row=>row.content ?? [])
        .flatMap(part=>part.type === 'input_image' && part.image_url ? [part.image_url] : []));
    } else req.resume();
    if (req.method !== 'POST' || req.url !== '/v1/responses') { res.writeHead(404).end(); return; }
    if (req.headers.authorization !== `Bearer ${apiKey}`) { res.writeHead(401).end(); return; }
    const turn = ++requests;
    if (turn === delayedTurn) await delayedReadReady;
    let streaming: { second: Promise<void>; finish: Promise<void> } | undefined;
    if (scenario.streaming) {
      let second!: () => void, finish!: () => void;
      streaming = { second: new Promise(resolve => { second = resolve; }), finish: new Promise(resolve => { finish = resolve; }) };
      chunks[turn - 1] = { second, finish };
    }
    if (!res.destroyed) await respond(res, turn, scenario.quotaPercent, !!scenario.interactive && turn === 1,
      !!scenario.unknownCode && turn === 2, scenario.hostedQuestion, streaming,answer);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  onTestFinished(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });
  writeFileSync(join(native, 'auth.json'), JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: apiKey }), { mode: 0o600 });
  writeFileSync(join(native, 'config.toml'), `model = "gpt-6-luna"
model_provider = "synthetic"
${scenario.personality === 'none' ? 'personality = "none"' : ''}
${scenario.unspecifiedEffort ? '' : 'model_reasoning_effort = "low"'}
cli_auth_credentials_store = "file"
[model_providers.synthetic]
name = "Synthetic"
base_url = "http://127.0.0.1:${(server.address() as AddressInfo).port}/v1"
wire_api = "responses"
requires_openai_auth = true
supports_websockets = false
request_max_retries = 0
stream_max_retries = 0
[analytics]
enabled = false
`);

  // Hold the selected response until the same native writer can show its live turn.
  // Deliver that exact snapshot on the first finish read, then pass every RPC through.
  const call = CodexConnection.prototype.call;
  type NativeRead = { thread: { path: string; turns: { id: string; status: string }[] } };
  let stale: { writer: CodexConnection; read: NativeRead } | undefined;
  let delivered = false;
  let starts = 0;
  const spy = vi.spyOn(CodexConnection.prototype, 'call').mockImplementation(async function (this: CodexConnection, method, params) {
    const fullRead = method === 'thread/read' && (params as { includeTurns?: boolean }).includeTurns === true;
    if (!scenario.immediate && fullRead && stale?.writer === this && !delivered) {
      delivered = true;
      return stale.read;
    }
    const result = await call.call(this, method, params);
    if (scenario.userInstall && (method === 'thread/start' || method === 'thread/resume')) {
      expect(result).toMatchObject({ approvalPolicy: 'on-request', approvalsReviewer: 'user', instructionSources: [],
        sandbox: { type: 'readOnly', networkAccess: false },
        activePermissionProfile: { id: 'ephemeral' in params ? ':read-only' : 'forkwise-private-chat', extends: null } });
    }
    if (method === 'thread/start' && scenario.unspecifiedEffort) {
      expect(result).toMatchObject({ reasoningEffort: null });
    }
    if (fullRead && stale?.writer === this && delivered && scenario.alterRecording) {
      const { thread } = result as NativeRead;
      if (thread.turns.at(-1)?.status !== 'inProgress') {
        await vi.waitFor(() => {
          const recording = readFileSync(thread.path, 'utf8');
          expect(recording.trimEnd().split('\n').at(-1)).toContain(scenario.terminal ? '"turn_aborted"' : '"task_complete"');
          const altered = scenario.alterRecording!(recording);
          expect(altered).not.toBe(recording);
          writeFileSync(thread.path, altered);
        }, { timeout: 10_000 });
      }
    }
    if (method === 'turn/start' && ++starts === delayedTurn) {
      const turnId = (result as { turn: { id: string } }).turn.id;
      const { threadId } = params as { threadId: string };
      await vi.waitFor(async () => {
        const read = await call.call(this, 'thread/read', { threadId, includeTurns: true }) as NativeRead;
        expect(read.thread.turns.at(-1)).toMatchObject({ id: turnId, status: 'inProgress' });
        stale = { writer: this, read };
      }, { timeout: 5_000 });
    }
    return result;
  });
  onTestFinished(() => spy.mockRestore());
  if (scenario.materialGate) {
    const projectId = 'p', projectRoot = join(root,'synthetic-projects');
    const workspace = join(root,'workspace');
    const mapping = openMapping(workspace,{defaultProjectParent:projectRoot});
    onTestFinished(()=>mapping.close());
    const token = mapping.access.issue('human',[projectId]), owner = mapping.access.authenticate(token);
    mapping.execute({projectId,commandId:randomUUID(),type:'project.create',expected:null,
      payload:{name:'合成研究',workspaceDirectory:{mode:'default'}}},owner);
    const title = '授权标题-84', body = '未选正文-84', otherTitle = '未选卡标题-84', otherBody = '未选卡正文-84';
    for (const [id,label,content] of [['chosen',title,body],['other',otherTitle,otherBody]] as const)
      mapping.execute({projectId,commandId:randomUUID(),type:'thought.create',expected:null,payload:{id,title:label,text:content,x:20,y:30}},owner);
    if (scenario.inlineCard) {
      const otherProject = 'foreign';
      const foreign = mapping.access.authenticate(mapping.access.issue('human',[otherProject]));
      mapping.execute({projectId:otherProject,commandId:randomUUID(),type:'project.create',expected:null,
        payload:{name:'另一合成研究',workspaceDirectory:{mode:'default'}}},foreign);
      mapping.execute({projectId:otherProject,commandId:randomUUID(),type:'thought.create',expected:null,
        payload:{id:'foreign-card',title,text:'另一项目同名卡正文',x:20,y:30}},foreign);
    }
    const reader = new CardReader(mapping,owner,projectId);
    const selected = reader.read('chosen','title'), model = 'gpt-6-luna';
    const grant = {projectId,model,cardId:selected.cardId,version:selected.version,part:selected.part,sha256:hashText(JSON.stringify(selected))};
    let enabled = false;
    const checked:Parameters<CardPermission>[0][] = [];
    const binding = mapping.projectDirectory(projectId)!;
    const host = {projectDirectory:(id:string)=>mapping.projectDirectory(id),protectedProjectRoots:()=>mapping.boundDirectoryPaths(),
      allowSyntheticDirectory:(entry:typeof binding)=>entry.identity === binding.identity,
      allowSyntheticCard:(sample:Parameters<CardPermission>[0])=>{
        checked.push(sample);
        return enabled && isDeepStrictEqual(sample,grant);
      }};
    const chatDirectory = openAgentChatDirectory(workspace);
    let chat = new AgentChat(chatDirectory,'fixture',host);
    onTestFinished(async()=>{ release(); await chat.close(); });
    const origin = 'http://127.0.0.1:31984';
    const http = (path:string,data?:object)=>createWorkspaceApp(mapping,origin,()=>new Response(),chat).request(
      origin+'/api/agent-chat/conversations'+path+'?projectId=p',{method:data?'POST':'GET',
        headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},...(data?{body:JSON.stringify(data)}:{})});
    const created = await http('',{}); expect(created.status).toBe(201);
    const {id} = await created.json() as {id:string};
    const quote = {kind:'card',projectId,cardId:selected.cardId};
    const send = (selectedModel:string, continuation = false)=>http('/'+id+'/turns',scenario.inlineCard && !continuation
      ? {questionParts:['AB',quote,'CDEF'],model:selectedModel}
      : {text:'请核对所选标题',model:selectedModel});
    if (!scenario.inlineCard) expect((await http('/'+id+'/context',{add:[selected.cardId]})).status).toBe(200);
    async function expectBlocked(selectedModel:string, count:number) {
      const before = checked.length;
      const result = await send(selectedModel, count > 0);
      expect(result.status).toBe(403);
      expect(await result.json()).toMatchObject({code:'CODEX_CARD_CONTEXT_BLOCKED'});
      expect(checked.slice(before)).toContainEqual({...grant,model:selectedModel});
      expect(requests).toBe(count);
      expect(materialRequests).toHaveLength(count);
      expect(starts).toBe(count);
    }
    await expectBlocked(model,0);
    expect(await (await http('/'+id)).json()).toMatchObject({threadId:null,messages:[],pendingCards:scenario.inlineCard ? [] : [{cardId:'chosen'}]});
    enabled = true;
    const sent = await send(model);
    release();
    expect(sent.status).toBe(202);
    const {threadId} = await sent.json();
    await expect.poll(async()=>(await (await http('/'+id)).json()).busy,{timeout:10000}).toBe(false);
    const history = await (await http('/'+id)).json();
    expect(history.error).toBeUndefined();
    expect(history.messages.at(-1)).toMatchObject({text:'合成标题已核对',sources:[selected]});
    if (scenario.inlineCard) {
      expect(history.messages[0]).toMatchObject({role:'user',text:'AB〔授权标题-84〕CDEF',
        questionParts:['AB',{...quote,title,reference:selected.reference},'CDEF'],attached:[]});
      const wrongProject = await http('/'+id+'/turns',{questionParts:['AB',{...quote,projectId:'other-project'},'CDEF']});
      expect(wrongProject.status).toBe(403);
      expect(await wrongProject.json()).toMatchObject({code:'PROJECT_FORBIDDEN'});
      const wrongId = await http('/'+id+'/turns',{questionParts:[{...quote,cardId:'foreign-card'}]});
      expect(wrongId.status).toBe(404);
      expect(await wrongId.json()).toMatchObject({code:'CARD_NOT_AVAILABLE'});
    }
    expect(materialRequests).toHaveLength(1);
    expect(materialRequests[0]!.model).toBe(model);
    expect(materialRequests[0]!.body).toContain(title);
    if (scenario.inlineCard) {
      expect(materialRequests[0]!.body).toContain('AB〔卡片引用 1〕CDEF');
      expect(materialRequests[0]!.body).not.toContain('AB〔授权标题-84〕CDEF');
    }
    for (const excluded of [body,otherTitle,otherBody]) expect(materialRequests[0]!.body).not.toContain(excluded);
    mapping.execute({projectId,commandId:randomUUID(),type:'thought.title',expected:selected.version,
      payload:{id:selected.cardId,title:'发送后才更新的标题'}},owner);
    expect(reader.read(selected.cardId,'title').version).not.toBe(selected.version);
    await chat.close();
    chat = new AgentChat(chatDirectory,'fixture',host);
    enabled = false;
    expect((await (await http('/'+id)).json()).threadId).toBe(threadId);
    await expectBlocked(model,1);
    enabled = true;
    await expectBlocked('gpt-6.1-terra',1);
    const final = await (await http('/'+id)).json();
    expect(final.threadId).toBe(threadId);
    expect(final.messages).toEqual(history.messages);
    return;
  }
  const projectId = scenario.image || scenario.candidate ? 'p' : scenario.streaming ? 'synthetic-research' : undefined;
  const fixture = scenario.image ? groupFixture() : undefined;
  if (fixture) onTestFinished(closeGroupFixtures);
  const reader = fixture ? new CardReader(fixture.mapping,fixture.human,'p') : undefined;
  const selectedImage = fixture?.image();
  const white = createCanvas(60,40);
  const context = white.getContext('2d');
  context.fillStyle = 'white'; context.fillRect(0,0,60,40);
  const png = white.toBuffer('image/png'), pngHash = createHash('sha256').update(png).digest('hex');
  let imageAllowed = true;
  const projectPath = join(root, 'synthetic-project');
  if (projectId) mkdirSync(projectPath, { mode: 0o700 });
  const bound = projectId ? inspectProjectDirectory(projectPath) : undefined;
  const chat = new AgentChat(directory, '0.1.0-fixture', bound ? {
    ...(scenario.normalHost ? {protectedProjectRoots:()=>[]} : {}),
    ...(scenario.image ? {allowSyntheticImage:(sample:import('../src/agent-chat/image-context.js').ImageGrant & {projectId:string;model:string})=>
      imageAllowed && sample.projectId === 'p' && sample.model === 'gpt-6-luna' && sample.sha256 === pngHash &&
      sample.images.length === 1 && sample.images[0]?.version === selectedImage?.versionId} : {}),
    projectDirectory: id => id === projectId ? bound : null, allowSyntheticDirectory: entry => entry.identity === bound.identity,
  } : scenario.normalHost ? { protectedProjectRoots: () => [], projectDirectory: () => null } : undefined);
  onTestFinished(async () => { release(); for (const chunk of chunks) { chunk.second(); chunk.finish(); } await chat.close(); });
  const { id } = chat.create(projectId);
  if (selectedImage && reader) chat.changeCards(id,'p',{pinImages:[selectedImage.item.id]},reader);
  const first = await chat.send(id, '合成问题 1', projectId, undefined, scenario.model, scenario.plan,reader);
  if (scenario.userInstall && process.platform === 'darwin') expect(codexBinary()).toBe(codexTarget);
  if (!scenario.terminal && !scenario.unknownCode) release();
  if (scenario.candidate) {
    await expect.poll(async ()=>(await chat.get(id,'p')).busy,{timeout:10000}).toBe(false);
    const history = await chat.get(id,'p');
    expect(history.error).toBeUndefined();
    const ref = history.messages.at(-1)!.answerRef!;
    expect(ref).toMatchObject({messageId:history.messages.at(-1)!.id});
    const selected = await chat.candidate(id,'p',ref,2);
    expect(selected).toEqual({text:'第二段。',origin:{...ref,projectId:'p',conversationId:id,threadId:first.threadId,paragraph:2,sources:[]}});
    await expect(chat.candidate(id,'p',{...ref,answerHash:'0'.repeat(64)},2)).rejects.toMatchObject({code:'CHAT_ANSWER_CHANGED'});
    // Independent index for an explicitly assigned imported native history (no verified send/checkpoint).
    const importedRoot = join(root,'imported-chat');
    mkdirSync(importedRoot);
    writeFileSync(join(importedRoot,'conversations.json'),JSON.stringify([{id,threadId:first.threadId,projectId:'p',
      external:true,nativeCwd:projectPath,directoryIdentity:bound!.identity,model:'gpt-6-luna',checkpoint:null}]),{mode:0o600});
    const imported = new AgentChat(importedRoot,'0.1.0-fixture',{projectDirectory:()=>bound!,allowSyntheticDirectory:()=>true});
    try {
      expect((await imported.get(id,'p')).messages.at(-1)?.answerRef).toEqual(ref);
      expect(await imported.candidate(id,'p',ref,2)).toEqual(selected);
      await expect(imported.send(id,'不可发出该问题','p')).rejects.toMatchObject({code:'CODEX_HISTORY_UNVERIFIED'});
      expect(requests).toBe(1);
    } finally { await imported.close(); }
    return;
  }
  if (scenario.image) {
    await expect.poll(async () => (await chat.get(id,'p')).busy,{timeout:10000}).toBe(false);
    if (scenario.alterRecording) {
      expect((await chat.get(id,'p')).error).toContain('无法核实来源');
      await expect(chat.send(id,'篡改后拒绝','p',undefined,undefined,false,reader)).rejects.toMatchObject({code:'CODEX_HISTORY_UNVERIFIED'});
      expect(requests).toBe(1);
      return;
    }
    expect((await chat.get(id,'p')).error).toBeUndefined();
    expect(receivedImages[0]).toEqual(['data:image/png;base64,'+png.toString('base64')]);
    chat.changeCards(id,'p',{unpinObject:{kind:'image',id:selectedImage!.item.id}},reader!);
    imageAllowed = false;
    await expect(chat.send(id,'拒绝继续','p',undefined,undefined,false,reader)).rejects.toMatchObject({code:'CODEX_IMAGE_CONTEXT_BLOCKED'});
    expect(requests).toBe(1);
    imageAllowed = true;
    await chat.send(id,'允许继续','p',undefined,undefined,false,reader);
    await expect.poll(async () => (await chat.get(id,'p')).busy,{timeout:10000}).toBe(false);
    expect((await chat.get(id,'p')).error).toBeUndefined();
    expect(receivedImages[1]).toEqual(receivedImages[0]);
    return;
  }
  if (scenario.streaming) {
    const b = chat.create(projectId);
    const partial = (id: string) => expect.poll(async () => {
      const detail = await chat.get(id, projectId);
      return { busy: detail.busy, received: detail.receivedCharacters };
    }, { timeout: 5_000 });
    await partial(id).toEqual({ busy: true, received: 5 });
    const firstPreview = (await chat.get(id, projectId)).messages.at(-1)!;
    expect(firstPreview).toMatchObject({ role: 'assistant', text: '第1段合成', preview: true });
    const other = await chat.send(b.id, '合成问题 2', projectId);
    expect(other.threadId).not.toBe(first.threadId);
    await partial(b.id).toEqual({ busy: true, received: 5 });
    const secondPreview = (await chat.get(b.id, projectId)).messages.at(-1)!;
    expect(secondPreview).toMatchObject({ role: 'assistant', text: '第2段合成', preview: true });
    chunks[0]!.second();
    await partial(id).toEqual({ busy: true, received: 7 });
    expect((await chat.get(id, projectId)).messages.at(-1)).toMatchObject({ id: firstPreview.id, text: '第1段合成回答', preview: true });
    await partial(b.id).toEqual({ busy: true, received: 5 });
    for (const chunk of chunks) { chunk.second(); chunk.finish(); }
    for (const [index, current] of [id, b.id].entries()) {
      await expect.poll(async () => (await chat.get(current, projectId)).busy, { timeout: 10_000 }).toBe(false);
      const final = (await chat.get(current, projectId)).messages;
      expect(final.at(-1)).toMatchObject({ answerRef:expect.objectContaining({messageId:[firstPreview,secondPreview][index]!.id}), id: [firstPreview, secondPreview][index]!.id, role: 'assistant', text: `第${index + 1}段合成回答` });
      expect(final.map(item => item.text)).toEqual([`合成问题 ${index + 1}`, `第${index + 1}段合成回答`]);
    }
    return;
  }
  if (scenario.interactive) {
    const request = await vi.waitFor(async () => {
      const detail = await chat.get(id);
      return z.object({ request: z.object({ type: z.literal('input'), token: z.uuid() }) }).parse(detail).request;
    }, { timeout: 5000 });
    chat.answer(id, request.token, { answers: { color: '青' } });
  }
  await expect.poll(async () => (await chat.get(id)).busy, { timeout: 10_000 }).toBe(false);
  expect(first.threadId).toBeTruthy();
  if (scenario.unknownCode) {
    const index = join(directory, 'conversations.json');
    const checkpoint = () => JSON.parse(readFileSync(index, 'utf8'))[0].checkpoint;
    const previous = checkpoint();
    expect(previous).toMatch(/^[a-f0-9]{64}$/);
    await chat.send(id, '本轮观察合成工具结果');
    release();
    await expect.poll(async () => (await chat.get(id)).busy, { timeout: 10_000 }).toBe(false);
    const history = await chat.get(id);
    expect(history.error).toContain('此轮已完成');
    expect(history.messages.at(-1)?.text).toBe('合成回答 3');
    expect(checkpoint()).toBe(previous);
    await expect(chat.send(id, '不可从未知历史继续')).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
    const terminal = await connectTerminal(chat, id);
    expect(await terminal.request('thread/resume', { threadId: first.threadId })).toHaveProperty('error');
    expect(requests).toBe(3);
    return;
  }
  let terminalCompletion: TerminalFrame | undefined;
  const interrupted = scenario.terminal === 'interrupt';
  if (scenario.terminal) {
    const terminal = await connectTerminal(chat, id);
    expect(await terminal.request('thread/resume', { threadId: first.threadId }))
      .toMatchObject({ result: { thread: { id: first.threadId }, reasoningEffort: 'low' } });
    const start = await terminal.request('turn/start', { threadId: first.threadId,
      ...(scenario.terminal === 'high' ? { effort: 'high' } : {}), input: [{ type: 'text', text: '终端合成问题' }] });
    expect(start).toMatchObject({ result: { turn: { id: expect.any(String) } } });
    const { id: turnId } = (start.result as { turn: { id: string } }).turn;
    if (interrupted) {
      await expect.poll(() => requests, { timeout: 10_000 }).toBe(2);
      expect(await terminal.request('turn/interrupt', { threadId: first.threadId, turnId })).toHaveProperty('result');
    } else {
      release();
    }
    terminalCompletion = await terminal.waitFor(frame => ['turn/completed', 'error'].includes(frame.method ?? ''));
    await expect.poll(async () => (await chat.get(id)).busy, { timeout: 10_000 }).toBe(false);
  }
  expect(delivered).toBe(true);

  const sessions = join(native, 'sessions');
  const files = readdirSync(sessions, { encoding: 'utf8', recursive: true }).filter(file => file.endsWith(`-${first.threadId}.jsonl`));
  expect(files).toHaveLength(1);
  const records = readFileSync(join(sessions, files[0]!), 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  expect(records.map(line => line.type)).toEqual(expect.arrayContaining(['world_state', 'turn_context', 'token_usage_record']));
  const tokenCountWithUsage = records.find(line => line.payload.type === 'token_count' && line.payload.info?.last_token_usage);
  expect(tokenCountWithUsage?.payload.info.last_token_usage)
    .toMatchObject({ input_tokens: 10, output_tokens: 4, total_tokens: 14 });
  if (scenario.unspecifiedEffort) expect(records.find(line => line.type === 'turn_context')?.payload).not.toHaveProperty('effort');
  if (scenario.quotaPercent !== undefined) expect(records.find(line => line.payload.type === 'token_count')?.payload.rate_limits)
    .toMatchObject({ primary: { used_percent: scenario.quotaPercent, window_minutes: 300, resets_at: 1800000000 },
      secondary: { used_percent: 25, window_minutes: 10080, resets_at: 1800000100 } });
  if (scenario.terminal === 'high') expect(records.filter(line => line.payload.type === 'thread_settings_applied').at(-1)?.payload)
    .toMatchObject({ thread_settings: { reasoning_effort: 'high' } });
  if (interrupted) expect(records.some(line =>
    line.payload.internal_chat_message_metadata_passthrough?.content_item_kinds.includes('generic.turn_aborted'))).toBe(true);

  const messages = [{ role: 'user', text: '合成问题 1' }, { role: 'assistant', text: scenario.interactive ? '合成回答 2' : '合成回答 1' }];
  if (scenario.terminal) messages.push({ role: 'user', text: '终端合成问题' });
  if (scenario.terminal === 'high') messages.push({ role: 'assistant', text: '合成回答 2' });
  if (interrupted) messages.push({ role: 'turn-status', text: '' });
  if (scenario.alterRecording) {
    expect(await chat.get(id)).toMatchObject({ error: expect.stringContaining('无法核实来源'), messages });
    await expect(chat.send(id, '来源未知后的合成问题')).rejects.toMatchObject({ code: 'CODEX_HISTORY_UNVERIFIED' });
    expect(requests).toBe(scenario.interactive ? 2 : delayedTurn);
    return;
  }
  expect(await chat.get(id)).toMatchObject({ error: interrupted ? '此回合已中断。' : undefined, messages });
  if (scenario.terminal) expect(terminalCompletion).toMatchObject({
    method: 'turn/completed', params: { threadId: first.threadId, turn: { status: interrupted ? 'interrupted' : 'completed' } },
  });

  expect(await chat.send(id, '合成问题 2')).toMatchObject({ threadId: first.threadId });
  await expect.poll(async () => (await chat.get(id)).busy, { timeout: 10_000 }).toBe(false);
  const expectedRequests = scenario.terminal || scenario.interactive ? 3 : 2;
  expect(await chat.get(id)).toMatchObject({ threadId: first.threadId, error: undefined, messages: [
    ...messages, { role: 'user', text: '合成问题 2' }, { role: 'assistant', text: `合成回答 ${expectedRequests}` },
  ] });
  expect(requests).toBe(expectedRequests);
}, 45_000);
