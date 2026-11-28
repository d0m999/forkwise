import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { AgentChat, openAgentChatDirectory } from '../src/agent-chat/chat.js';
import { openAIChatProvider, type OpenAIChatProvider } from '../src/agent-chat/openai-chat.js';
import { createWorkspaceApp } from '../src/mapping/http.js';
import { openMapping } from '../src/mapping/storage.js';

const model = 'gpt-6-luna';
const projectId = 'proj_fixture';
const key = 'synthetic-key-never-in-native-process';
const origin = 'http://127.0.0.1:8787';
const verified = { passed: true, reference: '合成核验记录' };
const qualification = { projectId, model: { id: model, responses: verified },
  retentionPolicy: { reference: '合成留存条款', disclosure: '合成留存告知' }, noTraining: verified,
  dataSharingOff: verified, agreement: { name: '合成协议', url: 'https://example.test/terms', effectiveDate: '2026-01-01', reference: '合成协议核验' } };
const adjacentParagraph = '禁止发送的同正文块第一段。';
const approvedParagraph = '本轮唯一获授权的合成段落。';

async function executableState(binary: string) {
  const path = realpathSync(binary);
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return { path, digest: digest.digest('hex'), mode: statSync(path).mode & 0o7777 };
}

function syntheticResponse(answer: string, end: Promise<void>, overrides = {}) {
  const message = { type: 'message', id: 'msg_1', role: 'assistant', phase: 'final_answer', status: 'completed',
    content: [{ type: 'output_text', text: answer, annotations: [] }] };
  const events = [
    { type: 'response.created', response: { id: 'resp_1', model, status: 'in_progress' } },
    { type: 'response.output_item.added', output_index: 0, item: { ...message, status: 'in_progress', content: [] } },
    { type: 'response.output_text.delta', output_index: 0, content_index: 0, item_id: message.id, delta: answer },
    { type: 'response.output_item.done', output_index: 0, item: message },
    { type: 'response.completed', response: { id: 'resp_1', model, status: 'completed', output: [message],
      usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 } } },
  ];
  const body = new ReadableStream<Uint8Array>({ async start(controller) {
    controller.enqueue(new TextEncoder().encode(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('')));
    await end;
    controller.close();
  } });
  return new Response(body, { headers: {
    'content-type': 'text/event-stream', 'x-request-id': 'req_fixture', 'openai-project': projectId, ...overrides,
  } });
}

function fixture(openAIChat?: OpenAIChatProvider) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'fw-openai-chat-test-'));
  const mapping = openMapping(dir, { defaultProjectParent: join(dir, 'projects') });
  const token = mapping.access.issue('human', ['*']);
  const actor = mapping.access.authenticate(token);
  mapping.execute({ type: 'project.create', projectId: 'p', commandId: randomUUID(), expected: null,
    payload: { name: '合成项目名禁止发送', workspaceDirectory: { mode: 'default' } } }, actor);
  const cwd = mapping.projectDirectory('p')!.path;
  writeFileSync(join(cwd, 'AGENTS.md'), '合成的项目目录指令禁止发送');
  const host = { projectDirectory: (id: string) => mapping.projectDirectory(id), ...(openAIChat ? { openAIChat } : {}),
    protectedProjectRoots: () => mapping.boundDirectoryPaths() };
  const chats = new AgentChat(openAgentChatDirectory(dir), 'fixture', host);
  onTestFinished(async () => { await chats.close(); mapping.close(); rmSync(dir, { recursive: true, force: true }); });
  const app = createWorkspaceApp(mapping, origin, () => new Response(''), chats);
  const route = (id: string, name = '', body?: object) => app.request(`${origin}/api/agent-chat/conversations/${id}${name}?projectId=p`, {
    method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, Origin: origin, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const cardId = 'fixture-card';
  mapping.execute({ type: 'thought.create', commandId: randomUUID(), projectId: 'p', expected: null,
    payload: { id: cardId, title: '合成标题禁止发送', text: `${adjacentParagraph}\n\n${approvedParagraph}`, x: 20, y: 30 } }, actor);
  const card = mapping.read({ type: 'card.identity', projectId: 'p', id: cardId }, actor);
  if (card.availability !== 'available') throw new Error('合成卡片不存在');
  return { dir, cwd, chats, route, host, card: card.card, actor, mapping };
}

it('默认宿主既拦截普通项目首问，也不给合成材料开 OpenAI 外传授权', async () => {
  const { chats, route, card } = fixture();
  const { id } = chats.create('p');
  expect(await (await route(id, '/turns', { text: '合成问题' })).json()).toMatchObject({ code: 'CODEX_PROJECT_CONTEXT_BLOCKED' });
  expect(await (await route(id, '/openai-preview', { cardId: card.id, question: '合成问题' })).json()).toMatchObject({ code: 'CODEX_OPENAI_NOT_QUALIFIED' });
  expect(openAIChatProvider(JSON.stringify({ ...qualification, dataSharingOff: { ...verified, passed: false } }), key)).toBeUndefined();
  expect(openAIChatProvider(JSON.stringify({ ...qualification, agreement: { ...qualification.agreement, effectiveDate: '2999-01-01' } }), key)).toBeUndefined();
});

const binary = process.env.FORKWISE_TEST_CODEX_BINARY;
it.skipIf(process.platform !== 'darwin')('已显示的授权实时绑定原对话和正文版本', async () => {
  const request = vi.fn<typeof fetch>(() => { throw new Error('变更和错用授权不会触发请求'); });
  const { chats, route, card, actor, mapping } = fixture(openAIChatProvider(JSON.stringify(qualification), key, request));
  const { id } = chats.create('p');
  const { id: other } = chats.create('p');
  const question = '合成问题';
  const preview = await (await route(id, '/openai-preview', { cardId: card.id, question })).json();
  const { grant } = preview.paragraphs[1];
  expect(await (await route(other, '/openai-turn', { question, grant })).json()).toMatchObject({ code: 'CODEX_OPENAI_GRANT_REQUIRED' });
  mapping.execute({ type: 'body.edit', projectId: 'p', commandId: randomUUID(), expected: card.body.versionId,
    payload: { id: card.id, text: `${adjacentParagraph}\n\n已变化的合成段落。` } }, actor);
  expect(await (await route(id, '/openai-turn', { question, grant })).json()).toMatchObject({ code: 'CODEX_OPENAI_GRANT_CHANGED' });
  expect((await chats.get(id, 'p')).threadId).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it.skipIf(!binary || process.platform !== 'darwin')('使用隔离原生 Codex 只外传获授权的一段，并只读保存实际引用和回执', async () => {
  const before = await executableState(binary!);
  vi.stubEnv('FORKWISE_CODEX_BINARY', before.path);
  onTestFinished(async () => { vi.unstubAllEnvs(); expect(await executableState(binary!)).toEqual(before); });
  let closeStream!: () => void;
  const end = new Promise<void>(resolve => { closeStream = resolve; });
  onTestFinished(() => closeStream());
  const sent: { url: string; redirect?: RequestRedirect; headers: Headers; body: Record<string, unknown> }[] = [];
  const request: typeof fetch = async (url, init) => {
    const headers = new Headers(init?.headers);
    const body = JSON.parse(String(init?.body));
    sent.push({ url: String(url), ...(init?.redirect ? { redirect: init.redirect } : {}), headers, body });
    const citation = /⟦引文:[^⟧]+⟧/.exec(body.instructions)?.[0];
    return syntheticResponse('这是合成回答。' + citation, end);
  };
  const { dir, cwd, chats, route, host, card } = fixture(openAIChatProvider(JSON.stringify(qualification), key, request));
  const { id } = chats.create('p');
  const question = '合成问题是什么？';
  const preview = await (await route(id, '/openai-preview', { cardId: card.id, question })).json();
  expect(preview).toMatchObject({ projectId, model, retention: '合成留存告知', card: { version: card.body.versionId } });
  expect(preview.paragraphs.map((row: { text: string }) => row.text)).toEqual([adjacentParagraph, approvedParagraph]);
  const { grant, text } = preview.paragraphs[1];
  expect(await (await route(id, '/openai-turn', { question: question + '已改', grant })).json()).toMatchObject({ code: 'CODEX_OPENAI_GRANT_REQUIRED' });
  expect(await (await route(id, '/openai-turn', { question, grant: randomUUID() })).json()).toMatchObject({ code: 'CODEX_OPENAI_GRANT_REQUIRED' });
  expect(sent).toHaveLength(0);
  expect((await route(id, '/openai-turn', { question, grant })).status).toBe(202);
  await vi.waitFor(async () => {
    const detail = await (await route(id)).json();
    expect(detail.qualifiedAttempt).toEqual({ projectId, requestId: 'req_fixture', httpStatus: 200 });
    expect(detail.busy).toBe(true);
    expect(detail.qualifiedReceipt).toBeUndefined();
  }, { timeout: 10_000 });
  closeStream();

  const reply = await vi.waitFor(async () => {
    const detail = await (await route(id)).json();
    expect(detail.busy).toBe(false);
    return detail;
  }, { timeout: 15_000 });
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ url: 'https://api.openai.com/v1/responses', redirect: 'error',
    body: { model, stream: true, store: false, tools: [], input: JSON.stringify({ question, paragraph: text }) } });
  expect([...sent[0]!.headers]).toContainEqual(['openai-project', projectId]);
  expect([...sent[0]!.headers]).toContainEqual(['authorization', `Bearer ${key}`]);
  expect(Object.keys(sent[0]!.body).sort()).toEqual(['input', 'instructions', 'max_output_tokens', 'model', 'store', 'stream', 'tools']);
  expect(reply).toMatchObject({ model, nativeCwd: cwd, qualifiedOpenAI: true,
    qualifiedReceipt: { projectId, model, requestId: 'req_fixture', turnId: expect.any(String), cited: true,
      usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 } },
    messages: [{ text: question, role: 'user' }, { text: '这是合成回答。', role: 'assistant', sources: [{ cardId: card.id,
      blockId: card.body.blocks[0]!.id, start: adjacentParagraph.length + 2, version: card.body.versionId }] }] });
  expect(reply.threadId).toMatch(/^[0-9a-f-]{36}$/);
  for (const body of [{ text: '续问' }, { text: '换模型', model: 'gpt-6.1-terra' }]) {
    expect(await (await route(id, '/turns', body)).json()).toMatchObject({ code: 'CODEX_OPENAI_READ_ONLY' });
  }
  expect(await (await route(id, '/terminal', {})).json()).toMatchObject({ code: 'CODEX_OPENAI_READ_ONLY' });
  expect(await (await route(id, '/openai-turn', { question, grant })).json()).toMatchObject({ code: 'CODEX_OPENAI_FRESH_CHAT_REQUIRED' });
  const evidence = readFileSync(join(dir, 'agent-chat', `openai-once-${id}.json`), 'utf8');
  expect(JSON.parse(evidence)).toMatchObject({ qualification, authorizedAt: expect.any(String),
    sha256: createHash('sha256').update(approvedParagraph).digest('hex') });
  expect(evidence).not.toContain(approvedParagraph);
  expect(evidence).not.toContain(key);
  const reopened = new AgentChat(openAgentChatDirectory(dir), 'fixture', { projectDirectory: host.projectDirectory });
  try {
    expect(await reopened.get(id, 'p')).toMatchObject({ threadId: reply.threadId, qualifiedReceipt: reply.qualifiedReceipt, messages: reply.messages });
    await reopened.remove(id, 'p');
    expect(await reopened.openExternal(reply.threadId, 'p')).toMatchObject({ id, threadId: reply.threadId, qualifiedOpenAI: true });
    expect(await reopened.get(id, 'p')).toMatchObject({ qualifiedReceipt: reply.qualifiedReceipt });
  }
  finally { await reopened.close(); }
  expect(sent).toHaveLength(1);
}, 20_000);

it.skipIf(!binary || process.platform !== 'darwin')('中断已获准的活动回合，保留已收到的请求编号并禁止再次发送', async () => {
  const before = await executableState(binary!);
  vi.stubEnv('FORKWISE_CODEX_BINARY', before.path);
  onTestFinished(async () => { vi.unstubAllEnvs(); expect(await executableState(binary!)).toEqual(before); });
  const request = vi.fn<typeof fetch>(async (_url, init) => {
    const signal = init?.signal;
    const end = new Promise<void>(resolve => {
      if (signal?.aborted) resolve();
      else signal?.addEventListener('abort', () => resolve(), { once: true });
    });
    return syntheticResponse('本次中断，回答不应显示。', end);
  });
  const { chats, route, card } = fixture(openAIChatProvider(JSON.stringify(qualification), key, request));
  const { id } = chats.create('p');
  const question = '合成中断问题';
  const preview = await (await route(id, '/openai-preview', { cardId: card.id, question })).json();
  const { grant } = preview.paragraphs[0];
  expect((await route(id, '/openai-turn', { question, grant })).status).toBe(202);
  const turnId = await vi.waitFor(async () => {
    const detail = await (await route(id)).json();
    expect(detail).toMatchObject({ activeTurnId: expect.any(String), qualifiedAttempt: { requestId: 'req_fixture' } });
    return detail.activeTurnId;
  }, { timeout: 10_000 });
  expect(await (await route(id, '/interrupt', { turnId: 'wrong' })).json()).toMatchObject({ code: 'CODEX_TURN_UNKNOWN' });
  expect((await route(id, '/interrupt', { turnId })).ok).toBe(true);
  await vi.waitFor(async () => {
    const detail = await (await route(id)).json();
    expect(detail).toMatchObject({ busy: false, qualifiedOpenAI: true, qualifiedAttempt: { requestId: 'req_fixture' },
      messages: [{ role: 'user', text: question }] });
    expect(detail.qualifiedReceipt).toBeUndefined();
  }, { timeout: 10_000 });
  expect(await (await route(id, '/openai-turn', { question, grant })).json()).toMatchObject({ code: 'CODEX_OPENAI_FRESH_CHAT_REQUIRED' });
  expect(request).toHaveBeenCalledOnce();
}, 20_000);
