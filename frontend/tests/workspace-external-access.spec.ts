import { expect, test, type Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '../../backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../../backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';
import { createTestProject, projectFixtureHome, releaseProjectFixtureHome } from './project-fixture';
import { place } from './writing-board-fixture';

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
    expect(new URLSearchParams(new URL(url).hash.slice(1)).get('workspaceApproval')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // Reopening starts a new document, even when the restarted server has the same origin.
    await page.goto('about:blank');
    await page.goto(url);
    await expect(page).not.toHaveURL(/token=|workspaceApproval=/);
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
    const projectPath = `/api/mapping/projects/${projectId}`;
    const observed: { cookie: boolean; proof: boolean }[] = [];
    const neighbour = createHttpServer((request, response) => {
      observed.push({ cookie: request.headers.cookie?.includes(`forkwise_workspace_${port}=`) === true,
        proof: !!request.headers['x-forkwise-workspace-approval'] || /workspaceapproval|_browser=/i.test(request.headers.cookie ?? '') });
      response.end('synthetic neighbour');
    }).listen(0, '127.0.0.1');
    let neighbourPort: number | undefined;
    let neighbourPage: Page | undefined;
    try {
      await once(neighbour, 'listening');
      neighbourPort = (neighbour.address() as { port: number }).port;
      neighbourPage = await page.context().newPage();
      await neighbourPage.goto(`http://127.0.0.1:${neighbourPort}/`);
      expect(await neighbourPage.evaluate(() => sessionStorage.getItem('forkwise.workspaceApproval'))).toBeNull();
      expect(observed[0]).toEqual({ cookie: true, proof: false });
      expect((await page.request.get(origin + projectPath + '/external-access', {
        headers: { 'Sec-Fetch-Site': 'same-origin', Origin: origin },
      })).status()).toBe(403);
    } finally {
      const connectionCleanup = await Promise.allSettled([
        neighbourPage?.close() ?? Promise.resolve(),
        new Promise<void>((resolve, reject) => neighbour.close(error => error ? reject(error) : resolve())),
      ]);
      const errors = connectionCleanup.flatMap(result => result.status === 'rejected' ? [result.reason] : []);
      if (errors.length) throw new AggregateError(errors, '同机不同来源夹具清理失败');
      resources.push({ neighbourPort, released: true, ...observed[0] });
    }
    const execute = async (type: string, expected: unknown, payload: object) => {
      const reply = await page.request.post(origin + '/api/mapping/execute', {
        headers: { Origin: origin },
        data: { projectId, commandId: crypto.randomUUID(), type, expected, payload },
      });
      expect(reply.ok()).toBe(true);
    };
    const pdfVersion = new Map<string, string>();
    for (const assetId of ['research-a.pdf', 'research-b.pdf']) {
      const original = Buffer.from('%PDF-1.7\n' + assetId);
      pdfVersion.set(assetId, createHash('sha256').update(original).digest('hex'));
      await execute('asset.save', null, { id: assetId, name: assetId, mime: 'application/pdf', kind: 'file', base64: original.toString('base64') });
    }
    for (const [id, title] of [['approved-card', '获准卡片'], ['other-card', '同项目私有卡片']]) {
      await execute('thought.create', null, { id, title, x: 0, y: 0, text: title + '文字' });
    }
    const savedCard = async () => (await (await page.request.get(origin + projectPath + '/cards/approved-card/identity')).json()).card;
    await execute('body.edit', (await savedCard()).body.versionId, { id: 'approved-card', blocks: [
      { id: 'body-one', type: 'text', text: 'abcdef' }, { id: 'body-two', type: 'text', text: 'uvwxyz' },
    ] });
    const body = { cardId: 'approved-card', blockId: 'body-one', bodyVersionId: (await savedCard()).body.versionId,
      range: { start: 1, end: 4 } };
    const pdf = { assetId: 'research-a.pdf', version: pdfVersion.get('research-a.pdf')!, firstPage: 1, lastPage: 3 };
    await openWorkspace(page);
    await place(page, '保持画布选区', 680, 540);
    const selected = page.locator('.react-flow__node.selected');
    await expect(selected).toContainText('保持画布选区');
    const history = async () => (await page.request.get(`${origin}/api/mapping/projects/${projectId}/history`)).json();
    const beforeHistory = await history();
    const workspaceWrites: unknown[] = [];
    page.on('request', request => {
      if (request.method() === 'POST' && request.url().endsWith('/api/mapping/execute'))
        workspaceWrites.push(request.postDataJSON());
    });
    const modal = await openAccess(page);
    await expect(modal.getByRole('button', { name: '关闭', exact: true })).toBeFocused();
    await page.keyboard.press('Meta+z');
    await page.keyboard.press('Control+y');
    await page.keyboard.press('Escape');
    await expect(modal).not.toBeVisible();
    await expect(page.getByRole('button', { name: '外部 Agent 授权', exact: true })).toBeFocused();
    await expect(selected).toContainText('保持画布选区');
    expect(workspaceWrites).toEqual([]);
    expect(await history()).toEqual(beforeHistory);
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
      objects: { kind: 'project' }, actions: ['card.read', 'card.title', 'body.patch', 'pdf.segment', 'export.png'],
      body: [body, { ...body, blockId: 'body-two' }],
      pdf: [pdf, { ...pdf, assetId: 'research-b.pdf', version: pdfVersion.get('research-b.pdf')! }],
    } })).toMatchObject({ structuredContent: { response: { state: 'pending', effective: null } } });

    await dialog.getByRole('button', { name: '刷新', exact: true }).click();
    await dialog.getByRole('button', { name: '审阅授权' }).click();
    await dialog.getByRole('radio', { name: '指定卡片' }).check();
    await dialog.getByRole('checkbox', { name: /保持画布选区/ }).uncheck();
    await dialog.getByRole('checkbox', { name: '获准卡片 approved-card' }).check();
    await dialog.getByRole('checkbox', { name: '导出 PNG', exact: true }).uncheck();
    const bodyTarget = dialog.getByRole('list', { name: '正文授权对象' });
    await bodyTarget.getByRole('checkbox', { name: '获准卡片 正文块 body-two' }).uncheck();
    await bodyTarget.getByLabel('正文起点', { exact: true }).fill('2');
    await bodyTarget.getByLabel('正文终点（不含）').fill('3');
    await expect(bodyTarget.locator('blockquote')).toHaveText('c');
    const pdfTarget = dialog.getByRole('list', { name: 'PDF 授权对象' });
    await pdfTarget.getByRole('checkbox', { name: /research-b\.pdf/ }).uncheck();
    await pdfTarget.getByLabel('PDF 起始页').fill('2');
    await pdfTarget.getByLabel('PDF 末页').fill('2');
    const sent = page.waitForRequest(request => request.method() === 'PUT' && request.url().endsWith('/external-access'));
    await dialog.getByRole('button', { name: '批准授权' }).click();
    const approved = {
      actions: ['card.read', 'card.title', 'body.patch', 'pdf.segment'],
      objects: { kind: 'cards', cardIds: ['approved-card'] },
      body: [{ ...body, range: { start: 2, end: 3 } }],
      pdf: [{ ...pdf, firstPage: 2, lastPage: 2 }],
    };
    expect((await sent).postDataJSON().decision.scope).toEqual(approved);
    await expect(dialog.getByRole('heading', { name: '外部工具 A 有效' })).toBeVisible();
    const permissions = dialog.getByRole('list', { name: '已批准的操作' });
    await expect(permissions.getByText('改标题', { exact: false })).toContainText('执行入口尚未开放 · 每次需本人确认');
    await expect(permissions.getByText('查阅卡片', { exact: false })).toContainText('已开放 · 无需逐次确认');
    await expect(dialog.getByRole('list', { name: '已批准的正文区间' })).toContainText('正文块 body-one · 字符 [2, 3)');
    await expect(dialog.getByRole('list', { name: '已批准的 PDF 页段' })).toContainText('research-a.pdf · 第 2–2 页');
    expect(await tool('forkwise_external_access')).toMatchObject({ structuredContent: { response: { state: 'active', effective: approved } } });
    const index = await tool('forkwise_read_map', { projectId, view: 'index' });
    expect(index).toMatchObject({ structuredContent: { response: { totalItems: 1, items: [{ id: 'approved-card' }] } } });
    const snapshot = (index.structuredContent as { response: { snapshot: string } }).response.snapshot;

    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
    await openAccess(page);
    await expect(dialog.getByRole('heading', { name: '外部工具 A 有效' })).toBeVisible();
    await expect(dialog.getByLabel('待授权凭据')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('external-access-approved.png') });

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
    const stopped = await Promise.allSettled([
      (async () => {
        mcpPid ??= stdio?.pid ?? null;
        try { await client.close(); } finally { await stdio?.close(); }
        if (mcpPid !== null) {
          expect(stdio?.pid).toBeNull();
          expect(() => process.kill(mcpPid!, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
          resources.push({ mcpPid, released: true });
        }
      })(),
      server ? stop(server) : Promise.resolve(),
    ]);
    let sqliteDirectoryRemoved = false;
    const removed = await Promise.allSettled([
      Promise.resolve().then(() => releaseProjectFixtureHome(directory)),
      Promise.resolve().then(() => {
        if (server && server.exitCode === null && server.signalCode === null)
          throw new Error('工作台仍持有临时 SQLite 目录');
        expect(lstatSync(directory).isDirectory()).toBe(true);
        rmSync(directory, { recursive: true });
        sqliteDirectoryRemoved = true;
      }),
    ]);
    const evidence = testInfo.outputPath('external-access-resources.json');
    writeFileSync(evidence, JSON.stringify({ buildInfo, resources, sqliteDirectoryRemoved }, null, 2));
    await testInfo.attach('external-access-resources', { contentType: 'application/json', path: evidence });
    const errors = [...stopped, ...removed].flatMap(result => result.status === 'rejected' ? [result.reason] : []);
    if (errors.length) throw new AggregateError(errors, '正式工作台测试资源清理失败');
  }
});
