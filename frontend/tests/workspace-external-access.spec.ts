import { expect, test, type Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '../../backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../../backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';
import { createTestProject, projectFixtureHome, releaseProjectFixtureHome } from './project-fixture';

test('正式工作台批准或取消 Agent 申请，stdio 可见范围随撤销并在重开后继续生效', async ({ page }, testInfo) => {
  const directory = mkdtempSync(join(tmpdir(), 'forkwise-external-browser-'));
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = (probe.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  const backend = resolve('../backend');
  const buildInfo = JSON.parse(readFileSync(join(backend, 'dist/workspace/build-info.json'), 'utf8'));
  async function start() {
    const child = spawn(process.execPath, ['dist/src/workspace-server.js'], {
      cwd: backend,
      env: { HOME: projectFixtureHome(directory), PATH: process.env.PATH, FORKWISE_DATA_DIR: directory, FORKWISE_PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('工作台未在期限内启动')), 10_000);
        child.once('exit', code => { clearTimeout(timer); reject(new Error('工作台退出：' + code)); });
        child.stdout.on('data', chunk => {
          if (!String(chunk).includes('见岔开放工作台')) return;
          clearTimeout(timer);
          resolve();
        });
      });
      return child;
    } catch (error) {
      await stop(child);
      throw error;
    }
  }
  const resources: object[] = [];
  async function stop(child: Awaited<ReturnType<typeof start>>) {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      expect(await exited).toEqual([0, null]);
    }
    expect(() => process.kill(child.pid!, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
    const portProbe = createServer().listen(port, '127.0.0.1');
    await once(portProbe, 'listening');
    await new Promise<void>(resolve => portProbe.close(() => resolve()));
    resources.push({ servicePid: child.pid, port, reclaimed: true, exitCode: child.exitCode });
  }
  async function openWorkspace(page: Page) {
    const accessPath = join(directory, 'local-access.json');
    expect(lstatSync(accessPath).mode & 0o777).toBe(0o600);
    const { url } = JSON.parse(readFileSync(accessPath, 'utf8'));
    // Reopening starts a new document, even when the restarted server has the same origin.
    await page.goto('about:blank');
    await page.goto(url);
    await expect(page).not.toHaveURL(/#token=/);
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
  }
  async function openAccess(page: Page) {
    const navigation = page.getByRole('button', { name: '项目导航', exact: true });
    if (await navigation.getAttribute('aria-expanded') !== 'true') await navigation.click();
    await page.getByRole('button', { name: '外部 Agent 授权', exact: true }).click();
    return page.getByRole('dialog', { name: '外部 Agent 授权' });
  }
  let server: Awaited<ReturnType<typeof start>> | undefined;
  const client = new Client({ name: 'workspace-external-access-test', version: '1.0.0' });
  let stdio: StdioClientTransport | undefined;
  let mcpPid: number | null = null;
  const tool = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
  try {
    server = await start();
    await openWorkspace(page);
    await createTestProject(page, '外部权限合成项目');
    const response = await page.request.get(origin + '/api/mapping/projects');
    const [{ id: projectId }] = await response.json();
    for (const [id, title] of [['approved-card', '获准卡片'], ['other-card', '同项目私有卡片']]) {
      const created = await page.request.post(origin + '/api/mapping/execute', {
        headers: { Origin: origin },
        data: { projectId, commandId: crypto.randomUUID(), type: 'thought.create', expected: null,
          payload: { id, title, x: 0, y: 0, text: title + '文字' } },
      });
      expect(created.ok()).toBe(true);
    }
    await openWorkspace(page);
    const dialog = await openAccess(page);
    await dialog.getByLabel('Agent 名称').fill('外部工具 A');
    await dialog.getByRole('button', { name: '生成待授权凭据' }).click();
    const token = await dialog.getByLabel('待授权凭据').inputValue();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    stdio = new StdioClientTransport({
      command: process.execPath, args: ['dist/src/mcp.js'], cwd: backend,
      env: { PATH: process.env.PATH ?? '', FORKWISE_URL: origin, FORKWISE_AGENT_TOKEN: token }, stderr: 'pipe',
    });
    await client.connect(stdio);
    mcpPid = stdio.pid;
    expect(await tool('forkwise_external_access')).toMatchObject({ structuredContent: { response: { projectId, state: 'pending' } } });
    expect(await tool('forkwise_request_external_access', { scope: {
      objects: { kind: 'project' }, actions: ['card.read', 'card.title', 'export.png'],
    } })).toMatchObject({ structuredContent: { response: { state: 'pending', effective: null } } });

    await dialog.getByRole('button', { name: '刷新', exact: true }).click();
    await dialog.getByRole('button', { name: '审阅授权' }).click();
    await dialog.getByRole('radio', { name: '指定卡片' }).check();
    await dialog.getByRole('checkbox', { name: '获准卡片 approved-card' }).check();
    await dialog.getByRole('checkbox', { name: '改标题 执行时需本人确认' }).uncheck();
    await dialog.getByRole('checkbox', { name: '导出 PNG', exact: true }).uncheck();
    await dialog.getByRole('button', { name: '批准授权' }).click();
    await expect(dialog.getByRole('heading', { name: '外部工具 A 有效' })).toBeVisible();
    expect(await tool('forkwise_external_access')).toMatchObject({ structuredContent: { response: { state: 'active', effective: {
      actions: ['card.read'], objects: { kind: 'cards', cardIds: ['approved-card'] },
    } } } });
    const index = await tool('forkwise_read_map', { projectId, view: 'index' });
    expect(index).toMatchObject({ structuredContent: { response: { totalItems: 1, items: [{ id: 'approved-card' }] } } });
    const snapshot = (index.structuredContent as { response: { snapshot: string } }).response.snapshot;

    await dialog.getByLabel('Agent 名称').fill('外部工具 B');
    await dialog.getByRole('button', { name: '生成待授权凭据' }).click();
    const cancelled = dialog.locator('article').filter({ has: page.getByRole('heading', { name: /外部工具 B/ }) });
    await cancelled.getByRole('button', { name: '取消申请' }).click();
    await expect(cancelled.getByRole('heading', { name: '外部工具 B 已取消' })).toBeVisible();
    await dialog.getByRole('button', { name: '撤销授权' }).click();
    await expect(dialog.getByRole('heading', { name: '外部工具 A 已撤销' })).toBeVisible();
    expect(await tool('forkwise_external_access')).toMatchObject({ structuredContent: { response: { state: 'revoked', effective: null } } });
    expect(await tool('forkwise_read_map', { projectId, view: 'body', cardId: 'approved-card', snapshot })).toMatchObject({ isError: true });
    expect((await fetch(origin + '/api/mapping/projects/' + projectId + '/map?view=index', {
      headers: { Authorization: `Bearer ${token}` },
    })).status).toBe(403);

    await stop(server);
    server = undefined;
    server = await start();
    await openWorkspace(page);
    const reopened = await openAccess(page);
    await expect(reopened.getByRole('heading', { name: '外部工具 A 已撤销' })).toBeVisible();
    await expect(reopened.getByRole('heading', { name: '外部工具 B 已取消' })).toBeVisible();
    await expect(reopened.getByLabel('待授权凭据')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('external-access-terminal.png') });
  } finally {
    await client.close();
    if (mcpPid !== null) {
      expect(stdio?.pid).toBeNull();
      expect(() => process.kill(mcpPid!, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
      resources.push({ mcpPid, released: true });
    }
    if (server) await stop(server);
    releaseProjectFixtureHome(directory);
    expect(lstatSync(directory).isDirectory()).toBe(true);
    rmSync(directory, { recursive: true });
    const evidence = testInfo.outputPath('external-access-resources.json');
    writeFileSync(evidence, JSON.stringify({ buildInfo, resources, sqliteDirectoryRemoved: true }, null, 2));
    await testInfo.attach('external-access-resources', { contentType: 'application/json', path: evidence });
  }
});
