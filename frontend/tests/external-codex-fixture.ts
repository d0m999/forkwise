import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync,
  readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { expect } from '@playwright/test';

export const realCodexConfigured = Boolean(process.env.FORKWISE_REAL_CODEX_BIN && process.env.FORKWISE_REAL_CODEX_AUTH_FILE);
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function originalAuth(path: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || (info.mode & 0o7777) !== 0o600) throw new Error('验收需要本人持有的单链接 0600 Codex 登录文件');
    return { bytes: readFileSync(fd), mode: info.mode, inode: info.ino, owner: info.uid };
  } finally {
    closeSync(fd);
  }
}

type ToolRecord = {
  event: 'tool';
  call: { name: string; arguments: Record<string, unknown> };
  isError: boolean;
  structuredContent?: { response?: any; error?: { code: string } };
  contentTypes?: { type: string; mimeType?: string }[];
};

export async function withExternalCodex(
  origin: string, evidence: string, token: string, tools: readonly string[],
  use: (codex: { turn: (stage: string, prompt: string) => Promise<ToolRecord[]> }) => Promise<void>,
) {
  const binary = realpathSync(process.env.FORKWISE_REAL_CODEX_BIN!);
  const authPath = process.env.FORKWISE_REAL_CODEX_AUTH_FILE!;
  const sourceAuth = originalAuth(authPath);
  const initialAuth = { mode: sourceAuth.mode, inode: sourceAuth.inode, owner: sourceAuth.owner, sha256: hash(sourceAuth.bytes) };
  expect(initialAuth.owner).toBe(process.getuid?.());
  const beforeTool = { sha256: hash(readFileSync(binary)), mode: lstatSync(binary).mode };
  const privateRoot = mkdtempSync(join(tmpdir(), 'forkwise-external-codex-'));
  const record = (data: object) => appendFileSync(join(evidence, 'resources.jsonl'), JSON.stringify(data) + '\n', { mode: 0o600 });
  try {
    mkdirSync(evidence, { mode: 0o700, recursive: true });
    record({ event: 'cli-directory-allocated', path: privateRoot });
    const home = join(privateRoot, 'cli'), cwd = join(privateRoot, 'work'), temporary = join(privateRoot, 'tmp');
    for (const path of [home, cwd, temporary]) mkdirSync(path, { mode: 0o700 });
    writeFileSync(join(home, 'auth.json'), sourceAuth.bytes, { mode: 0o600, flag: 'wx' });
    const credential = join(privateRoot, 'forkwise-token');
    writeFileSync(credential, token, { mode: 0o600, flag: 'wx' });
    const model = process.env.FORKWISE_REAL_CODEX_MODEL ?? 'gpt-6.2-astra';
    const proxy = process.env.FORKWISE_REAL_CODEX_HTTPS_PROXY;
    if (proxy && !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(proxy)) throw new Error('专项代理须是本机回环 HTTP 代理');
    const env = { PATH: process.env.PATH, TMPDIR: temporary, CODEX_HOME: home, CODEX_SQLITE_HOME: home,
      ...(proxy && { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, ALL_PROXY: proxy, NO_PROXY: '127.0.0.1,localhost' }) };
    const version = execFileSync(binary, ['--version'], { cwd, env, encoding: 'utf8' }).trim();
    const login = spawnSync(binary, ['-c', 'cli_auth_credentials_store="file"', 'login', 'status'], { cwd, env, encoding: 'utf8' });
    expect(login.status).toBe(0);
    expect((login.stdout + login.stderr).includes('ChatGPT'), '临时目录识别到既有 ChatGPT 登录').toBe(true);
    const bridge = resolve('tests/fixtures/external-codex-stdio.mjs');
    const entry = resolve('../backend/dist/src/mcp.js');
    const config = [
      'model_provider="openai"', 'cli_auth_credentials_store="file"', 'web_search="disabled"', 'model_reasoning_effort="low"',
      'approval_policy="never"', 'sandbox_mode="read-only"',
      'mcp_servers.forkwise.required=true', `mcp_servers.forkwise.command=${JSON.stringify(process.execPath)}`,
      `mcp_servers.forkwise.args=${JSON.stringify([bridge, entry, origin, credential, evidence])}`,
      `mcp_servers.forkwise.enabled_tools=${JSON.stringify(tools)}`,
      'mcp_servers.forkwise.default_tools_approval_mode="approve"',
    ];
    let threadId: string | undefined;
    let cursor = 0;
    let nativeCursor = 0;
    const knownTurns = new Set<string>();
    const runs: object[] = [];
    const identityPath = join(evidence, 'native-identity.json');
    const turn = async (stage: string, prompt: string) => {
      const flags = ['--ignore-user-config', '--json', '--skip-git-repo-check', '--model', model, '--enable', 'skip_host_skill_discovery',
        ...['apps', 'shell_tool', 'memories', 'hooks', 'plugins', 'multi_agent', 'multi_agent_v2', 'skill_mcp_dependency_install']
          .flatMap(feature => ['--disable', feature]),
        ...config.flatMap(value => ['-c', value])];
      const child = spawn(binary, ['-a', 'never', '--sandbox', 'read-only', 'exec',
        ...(threadId ? ['resume', ...flags, threadId] : flags), '-'],
      { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
      record({ event: 'cli-spawn', stage, pid: child.pid });
      const stdout: Buffer[] = [], stderr: Buffer[] = [];
      child.stdout.on('data', chunk => stdout.push(chunk));
      child.stderr.on('data', chunk => stderr.push(chunk));
      let spawnError: Error | undefined;
      const timer = setTimeout(() => child.kill('SIGTERM'), 100_000);
      const forceTimer = setTimeout(() => child.kill('SIGKILL'), 105_000);
      const status = await new Promise<{ code: number | null; signal: string | null }>(finish => {
        child.once('error', error => { spawnError = error; });
        child.once('close', (code, signal) => finish({ code, signal }));
        child.stdin.on('error', error => {
          spawnError = error;
          child.kill('SIGTERM');
        });
        child.stdin.end('只使用已配置的 forkwise MCP 工具，不运行命令或使用其他工具。\n' + prompt);
      }).finally(() => {
        clearTimeout(timer);
        clearTimeout(forceTimer);
      });
      record({ event: 'cli-exit', stage, pid: child.pid, ...status });
      const output = Buffer.concat(stdout).toString('utf8');
      writeFileSync(join(evidence, `${stage}-cli.jsonl`), output, { mode: 0o600 });
      writeFileSync(join(evidence, `${stage}-stderr.log`), Buffer.concat(stderr), { mode: 0o600 });
      expect(spawnError, `Codex 阶段 ${stage} 的进程或 stdin`).toBeUndefined();
      expect(status, `Codex 阶段 ${stage}；原始输出写入隔离验收目录`).toEqual({ code: 0, signal: null });
      const events = output.trim().split('\n').map(line => JSON.parse(line));
      const started = events.find(event => event.type === 'thread.started');
      const completed = events.find(event => event.type === 'turn.completed');
      threadId ??= started?.thread_id;
      expect(threadId).toMatch(/^[0-9a-f-]{36}$/);
      if (started) expect(started.thread_id).toBe(threadId);
      expect(completed?.usage?.input_tokens).toBeGreaterThan(0);
      expect(completed?.usage?.output_tokens).toBeGreaterThan(0);
      const rollout = readdirSync(join(home, 'sessions'), { recursive: true, withFileTypes: true })
        .find(entry => entry.isFile() && entry.name.endsWith(`-${threadId}.jsonl`));
      expect(rollout, '读取同一真实 CLI 线程的原生模型记录').toBeDefined();
      const native = readFileSync(join(rollout!.parentPath, rollout!.name), 'utf8').trim().split('\n').map(line => JSON.parse(line));
      const turnEvents = native.slice(nativeCursor);
      nativeCursor = native.length;
      const turns = turnEvents.filter(row => row.type === 'turn_context').map(row =>
        ({ turnId: row.payload.turn_id, model: row.payload.model }));
      const rerouteTypes = ['model_reroute', 'model_rerouted'];
      const reroutes = turnEvents.filter(row => rerouteTypes.includes(row.payload?.type) || rerouteTypes.includes(row.type));
      expect(turns).toHaveLength(1);
      const [identity] = turns;
      expect(identity).toMatchObject({ turnId: expect.stringMatching(/^[0-9a-f-]{36}$/), model });
      expect(knownTurns.has(identity.turnId)).toBe(false);
      expect(reroutes).toEqual([]);
      knownTurns.add(identity.turnId);
      runs.push({ stage, ...status, usage: completed.usage, ...identity, reroutes });
      writeFileSync(identityPath, JSON.stringify({ version, provider: 'openai', model, threadId, runs }, null, 2) + '\n', { mode: 0o600 });
      const wire = readFileSync(join(evidence, 'stdio.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
      const calls = wire.slice(cursor).filter((row): row is ToolRecord => row.event === 'tool');
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.every(row => tools.includes(row.call.name))).toBe(true);
      expect(wire.slice(cursor).some(row => row.event === 'initialize' && row.clientInfo?.version === version.replace('codex-cli ', ''))).toBe(true);
      const completedItems = events.filter(event => event.type === 'item.completed').map(event => event.item);
      const nativeCalls = completedItems.filter(item => item.type === 'mcp_tool_call');
      expect(completedItems.some(item => ['command_execution', 'file_change', 'web_search', 'collab_tool_call'].includes(item.type))).toBe(false);
      expect(nativeCalls).toHaveLength(calls.length);
      for (const row of calls) {
        const match = nativeCalls.findIndex(item => item.server === 'forkwise' && item.tool === row.call.name &&
          isDeepStrictEqual(item.arguments, row.call.arguments));
        expect(match, row.call.name).toBeGreaterThanOrEqual(0);
        const [item] = nativeCalls.splice(match, 1);
        expect(item.status).toBe(row.isError ? 'failed' : 'completed');
        expect(item.result?.structured_content).toEqual(row.structuredContent);
        const receipt = row.structuredContent?.response;
        if (row.call.name !== 'forkwise_download_selection_export' || receipt?.status !== 'ready') continue;
        expect(receipt).toMatchObject({ taskId: row.call.arguments.taskId, format: row.call.arguments.format });
        expect(item.result.content).toHaveLength(1);
        const [content] = item.result.content;
        const png = receipt.format === 'png';
        expect(content).toMatchObject(png ? { type: 'image', mimeType: 'image/png', data: expect.any(String) } :
          { type: 'text', text: expect.any(String) });
        const bytes = png ? Buffer.from(content.data, 'base64') : Buffer.from(content.text, 'utf8');
        expect(receipt.artifact).toMatchObject({ bytes: bytes.length, sha256: hash(bytes) });
        expect(bytes).toEqual(readFileSync(join(evidence, `export-${receipt.taskId}.${png ? 'png' : 'md'}`)));
      }
      cursor = wire.length;
      return calls;
    };
    await use({ turn });
  } finally {
    try {
      const afterAuth = originalAuth(authPath);
      expect(afterAuth.mode === initialAuth.mode && afterAuth.inode === initialAuth.inode &&
        afterAuth.owner === initialAuth.owner && hash(afterAuth.bytes) === initialAuth.sha256, '原登录文件核验').toBe(true);
      expect({ sha256: hash(readFileSync(binary)), mode: lstatSync(binary).mode }).toEqual(beforeTool);
      record({ event: 'cli-protected-inputs-verified' });
    } finally {
      rmSync(privateRoot, { recursive: true });
      record({ event: 'cli-directory-reclaimed', path: privateRoot });
    }
  }
}
