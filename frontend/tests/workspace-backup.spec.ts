import { createTestProject } from "./project-fixture";
import { openExportMenu, selectProject } from './topbar-fixture';
import { createCanvas, loadImage } from '../../backend/node_modules/@napi-rs/canvas/index.js';
import type { ProjectState } from '../src/api';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, type Locator, type Page, type Request } from '@playwright/test';
import { EXPORT_CLAIM_PATH, EXPORT_RENDERER_PATH } from '../../backend/src/mapping/external-export-contracts';
import Database from '../../backend/node_modules/better-sqlite3/lib/index.js';
import { place } from './writing-board-fixture';

const ageDirectory = process.env.FORKWISE_TEST_AGE_DIR;

type RecordResource = (event: Record<string, unknown>) => void;

async function start(directory: string, settings: NodeJS.ProcessEnv, record: RecordResource) {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  const child = spawn(process.execPath, ['dist/src/workspace-server.js'], {
    cwd: resolve('../backend'),
    env: { HOME: join(directory, "..", "home"), PATH: process.env.PATH, FORKWISE_DATA_DIR: directory, FORKWISE_PORT: String(port), ...settings },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  record({ event: 'server-spawn', pid: child.pid, executable: process.execPath, port });
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('工作台启动超时')), 10000);
      child.once('exit', code => {
        clearTimeout(timeout);
        reject(new Error(`工作台启动失败（${code}）`));
      });
      child.stdout.on('data', data => {
        if (!String(data).includes('见岔开放工作台')) return;
        clearTimeout(timeout);
        resolve();
      });
    });
    return {
      child,
      port,
      origin: `http://127.0.0.1:${port}`,
      url: (JSON.parse(readFileSync(join(directory, 'local-access.json'), 'utf8')) as { url: string }).url,
    };
  } catch (error) {
    await stop({ child, port }, record);
    throw error;
  }
}

async function stop({ child, port }: { child: ChildProcess; port: number }, record: RecordResource) {
  if (child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    expect(await exited).toEqual([0, null]);
  }
  expect(() => process.kill(child.pid!, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
  const probe = createServer().listen(port, '127.0.0.1');
  await once(probe, 'listening');
  await new Promise<void>(resolve => probe.close(() => resolve()));
  record({ event: 'server-closed', pid: child.pid, port, exit: child.exitCode, signal: child.signalCode, portReclaimed: true });
}


const endpoint = '/api/workspace/backup';
const fingerprint = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

async function openBackup(page: Page) {
  const navigation = page.getByRole('button', { name: '项目导航', exact: true });
  if (await navigation.getAttribute('aria-expanded') !== 'true') await navigation.press('Enter');
  const area = page.getByRole('complementary', { name: '项目导航' }).getByRole('region', { name: '工作台' });
  const trigger = area.getByRole('button', { name: '备份与恢复', exact: true });
  await trigger.press('Enter');
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: '备份与恢复' })).toHaveAttribute('aria-current', 'page');
  await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toBeFocused();
  return { dialog, trigger };
}

for (const width of [1360, 760]) test(`${width}px：正式工作台加密下载、独立校验、显式建立并重开副本`, async ({ browser, page }, testInfo) => {
  test.skip(!ageDirectory, '需要通过 FORKWISE_TEST_AGE_DIR 提供隔离测试所用的 age');
  await page.setViewportSize({ width, height: 900 });
  // Keep interception active across successive keyboard file selections.
  page.on('filechooser', () => {});
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forkwise-backup-browser-')));
  const evidence = process.env.FORKWISE_ISSUE10_RESOURCE_LOG;
  const record: RecordResource = event => {
    if (evidence) appendFileSync(evidence, JSON.stringify({ at: new Date().toISOString(), fixturePID: process.pid, fixturePPID: process.ppid, directory: root, ...event }) + '\n');
  };
  const capture = async (target: Page, name: string) => {
    if (process.env.FORKWISE_BACKUP_CAPTURE === '1') await target.screenshot({ path: testInfo.outputPath(name + '.png') });
  };
  record({ event: 'allocate-directory', method: 'mkdtemp-direct' });
  const children: Awaited<ReturnType<typeof start>>[] = [];
  try {
    const keygen = join(ageDirectory!, 'age-keygen');
    const age = join(ageDirectory!, 'age');
    const identity = join(root, 'synthetic-age-key');
    const wrongIdentity = join(root, 'other-synthetic-age-key');
    for (const path of [identity, wrongIdentity]) execFileSync(keygen, ['-pq=false', '-o', path], { env: {}, stdio: 'pipe' });
    const recipient = execFileSync(keygen, ['-y', identity], { env: {}, encoding: 'utf8' }).trim();
    const settings = { PATH: ageDirectory, FORKWISE_BACKUP_RECIPIENT: recipient, FORKWISE_BACKUP_IDENTITY: identity };
    const directory = join(root, 'source');
    const source = await start(directory, settings, record);
    children.push(source);
    await page.goto(source.url);
    const request = async (path: string, target = page) => {
      const response = await target.request.get(new URL('/api/mapping/' + path, target.url()).href);
      expect(response.ok()).toBe(true);
      return response;
    };
    const execute = async (projectId: string, command: Record<string, unknown>) => {
      const response = await page.request.post(source.origin + '/api/mapping/execute', {
        headers: { Origin: source.origin },
        data: { commandId: crypto.randomUUID(), projectId, expected: null, ...command },
      });
      expect(response.ok(), await response.text()).toBe(true);
    };
    await createTestProject(page);
    await expect(page.getByRole('tab', { selected: true })).toBeVisible();
    await place(page, '从已校验的副本读回', 375, 250);
    const originals = await (await request('projects')).json();
    const projectId = originals[0].id;
    const project = 'projects/' + projectId;
    const getProject = async (target = page) => (await request(project, target)).json();
    const card = (await getProject()).cards[0];
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj\n2 0 obj\n<</Type/Pages/Count 0/Kids[]>>\nendobj\n%%EOF\n');
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10" fill="green"/></svg>');
    const assets = [
      { id: 'backup-pdf', name: '合成资料.pdf', mime: 'application/pdf', bytes: pdf, kind: 'file' },
      { id: 'backup-image', name: '合成图片.svg', mime: 'image/svg+xml', bytes: svg },
    ];
    for (const { bytes, ...asset } of assets) await execute(projectId, {
      type: 'asset.save', payload: { ...asset, base64: bytes.toString('base64') },
    });
    await execute(projectId, {
      type: 'card.attachment.add', expected: { attachments: null },
      payload: { id: card.id, assetId: 'backup-pdf', name: '合成资料.pdf' },
    });
    // The current canvas persists a measured layout after seeing the richer body.
    // Record the source only after that ordinary save has been acknowledged.
    const measured = page.waitForResponse(response => {
      const request = response.request();
      if (request.method() !== 'POST' || !response.url().endsWith('/api/mapping/execute')) return false;
      const command = request.postDataJSON();
      return response.ok() && command.type === 'card.layout' && command.payload.id === card.id &&
        command.expected.body !== card.body.versionId;
    });
    await execute(projectId, {
      type: 'body.edit', expected: card.body.versionId,
      payload: { id: card.id, requiredAssetIds: ['backup-image'], blocks: [
        { id: 'backup-paragraph', type: 'text', text: '隔离副本保留的完整正文' },
        { id: 'backup-image-block', type: 'image', assetId: 'backup-image', name: '合成图片.svg', mime: 'image/svg+xml', naturalWidth: 20, naturalHeight: 10 },
      ] },
    });
    await execute('backup-second-project', { type: 'project.create', payload: { workspaceDirectory: { mode: 'default' }, name: '另一个独立研究' } });
    await measured;
    // 第二个研究由测试接口创建，重新读取列表后从项目导航发起切换。
    await page.reload();
    await expect(page.getByRole('tab', { selected: true })).toHaveAttribute('data-project-id', projectId);
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
    const recorded = await getProject();
    const recordedProjects = await (await request('projects')).json();
    const sourceDb = join(directory, 'workspace.sqlite');
    const sourceFiles = [sourceDb, sourceDb + '-wal', join(directory, 'local-access.json')];
    const sourceFingerprints = (paths: string[]) => paths.map(path => {
      const { dev, ino, mode } = statSync(path);
      return { dev, ino, mode, sha256: fingerprint(readFileSync(path)) };
    });
    const before = sourceFingerprints(sourceFiles);
    const dataDirectories = () => readdirSync(root).filter(name => name.startsWith('forkwise-restored-') || name.startsWith('.forkwise-'));

    const projectMenuTrigger = page.getByRole('button', { name: '项目菜单', exact: true });
    const projectMenu = page.getByRole('menu', { name: '项目菜单', exact: true });
    const exportMenu = page.getByRole('menu', { name: '导出当前项目' });
    const exportAction = projectMenu.getByRole('menuitem', { name: '导出…', exact: true });
    await projectMenuTrigger.click();
    await exportAction.click({ timeout: 5000 });
    await expect(exportMenu).toContainText('它不是加密备份');
    await page.keyboard.press('Escape');
    await expect(exportAction).toBeFocused();
    const { dialog, trigger } = await openBackup(page);
    await expect(dialog).toContainText('2 项研究');
    await dialog.getByRole('button', { name: '备份范围' }).click();
    await expect(dialog).toContainText('单项目导出位于项目菜单，只包含当前研究。');
    const fromFile = dialog.getByRole('button', { name: '从文件恢复' });
    await fromFile.click();
    const close = dialog.getByRole('button', { name: '关闭', exact: true });
    const download = dialog.getByRole('button', { name: '立即备份' });
    const chooser = dialog.getByLabel('加密备份文件');
    const validate = dialog.getByRole('button', { name: '校验备份', exact: true });
    const restore = dialog.getByRole('button', { name: '建立恢复副本', exact: true });
    const status = dialog.getByRole('status');
    await expect(download).toBeEnabled();
    await expect(restore).toBeDisabled();
    await expect(dialog.getByText(/当前版本 \d+\.\d+\.\d+ \([a-f0-9]{12}\)/)).toBeVisible();
    await close.focus();
    await close.evaluate(button => (button as HTMLButtonElement).blur());
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    const tabTo = async (control: Locator, key: 'Tab' | 'Shift+Tab') => {
      for (let index = 0; index < 30; index++) {
        if (await control.evaluate(button => button === document.activeElement)) break;
        await page.keyboard.press(key);
      }
      await expect(control).toBeFocused();
    };
    if (width === 760) {
      const navigation = page.getByRole('button', { name: '项目导航', exact: true });
      await tabTo(projectMenuTrigger, 'Shift+Tab');
      await page.keyboard.press('Enter');
      await expect(projectMenu.getByRole('menuitem', { name: '重命名当前项目' })).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await expect(projectMenu.getByRole('menuitem', { name: '公开查证记录' })).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await expect(exportAction).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(exportMenu.getByRole('menuitem', { name: '下载可读摘要（Markdown）' })).toBeFocused();
      await expect(navigation).toHaveAttribute('aria-expanded', 'false');
      await page.keyboard.press('Tab');
      await expect(exportMenu).toBeHidden();
      await expect(page.getByRole('button', { name: 'Codex 对话', exact: true })).toBeFocused();
      await tabTo(navigation, 'Shift+Tab');
      await page.keyboard.press('Enter');
      await expect(trigger).toBeVisible();
      await tabTo(trigger, 'Tab');
      await page.keyboard.press('Enter');
      await expect(close).toBeFocused();
    } else {
      await trigger.press('Enter');
    }
    await expect(download).toBeEnabled();
    await tabTo(download, 'Tab');

    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    const logo = page.getByRole('button', { name: '项目导航', exact: true });
    const map = '**/api/mapping/projects/backup-second-project/map?view=index*';
    const handoff = Promise.withResolvers<void>();
    const started = page.waitForRequest(map);
    await page.route(map, async route => { await handoff.promise; await route.continue(); });
    const downloadGate = Promise.withResolvers<void>();
    let requests = 0, downloads = 0;
    page.on('download', () => downloads++);
    await page.route('**' + endpoint + '/create', async route => {
      requests++;
      await downloadGate.promise;
      await route.continue();
    });
    let event;
    try {
      await page.getByRole('group', { name: '项目列表' }).getByRole('button', { name: /另一个独立研究/ }).press('Enter');
      await started;
      await trigger.press('Enter');
      await expect(close).toBeFocused();
      await expect(download).toBeEnabled();
      const original = await dialog.elementHandle();
      if (!original) throw new Error('开始备份前未找到原设置对话框');
      await tabTo(download, 'Tab');
      await page.keyboard.press('Enter');
      await expect(status).toHaveText('正在制作加密备份…');
      await expect.poll(() => requests).toBe(1);
      handoff.resolve();
      await expect(page).toHaveURL(/project=backup-second-project/);
      await expect(logo).toHaveAttribute('aria-expanded', 'false');
      expect(await original.evaluate(node => node.isConnected && node.matches(':modal'))).toBe(true);
      await page.keyboard.press('Escape');
      await expect(status).toHaveText('正在制作加密备份…');
      await expect(close).toBeDisabled();
      await capture(page, 'download-progress');
      downloadGate.resolve();
      await expect(status).toHaveText('加密备份已写入本机。');
      expect(downloads).toBe(0);
      const downloadEvent = page.waitForEvent('download', { timeout: 15000 });
      await dialog.getByRole('button', { name: '另存加密文件' }).press('Enter');
      event = await downloadEvent;
      await expect(status).toHaveText('已发起下载，请在浏览器下载记录中确认是否保存。');
      expect(await original.evaluate(node => node.isConnected && node.matches(':modal'))).toBe(true);
    } finally {
      handoff.resolve();
      downloadGate.resolve();
    }
    expect(event.suggestedFilename()).toMatch(/\.tar\.age$/);
    const downloaded = join(root, 'valid.tar.age');
    await event.saveAs(downloaded);
    const encrypted = readFileSync(downloaded);
    expect(encrypted.subarray(0, 21).toString()).toBe('age-encryption.org/v1');
    await expect(status).toHaveText('已发起下载，请在浏览器下载记录中确认是否保存。');
    await capture(page, 'download-complete');
    expect([requests, downloads]).toEqual([1, 1]);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(logo).toBeFocused();
    // A broken local catalog must not disable recovery from the separate file.
    if (width === 760) writeFileSync(join(directory, 'workspace-backups', 'catalog.json'), '{');
    await openBackup(page);
    if (width === 760) {
      await expect(dialog).toContainText('无法读取本机备份记录', { timeout: 3000 });
      await expect(download).toBeDisabled();
      await expect(dialog).not.toContainText('暂无成功备份记录');
    }
    let localSummary: string | undefined;
    if (width === 1360) {
      await expect(dialog.locator('time')).toBeVisible();
      await dialog.getByRole('button', { name: '查看与校验' }).click();
      await validate.click();
      await expect(restore).toBeEnabled();
      localSummary = await dialog.locator('.workspace-backup-preview').innerText();
    }
    await fromFile.click();
    await expect(restore).toBeDisabled();
    const tar = join(root, 'reference.tar');
    execFileSync(age, ['-d', '-i', identity, '-o', tar, downloaded], { env: {}, stdio: 'pipe' });
    expect(execFileSync('/usr/bin/tar', ['-tf', tar], { encoding: 'utf8' }).trim().split('\n')).toEqual(['manifest.json', 'workspace.sqlite']);
    const manifest = JSON.parse(execFileSync('/usr/bin/tar', ['-xOf', tar, 'manifest.json'], { encoding: 'utf8' }));
    const database = execFileSync('/usr/bin/tar', ['-xOf', tar, 'workspace.sqlite']);
    expect(manifest).toMatchObject({
      format: 'forkwise-workspace-backup', version: 1, database: { bytes: database.length, sha256: fingerprint(database) },
    });

    // Open the actual browser file chooser with the keyboard. Playwright supplies only the synthetic path.
    async function choose(file: string) {
      await expect(chooser).toBeEnabled();
      await chooser.focus();
      await expect(chooser).toBeFocused();
      const promise = page.waitForEvent('filechooser', { timeout: 9000 });
      await page.keyboard.press('Enter');
      await (await promise).setFiles(file);
      await expect(chooser).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(dialog.getByLabel('本次恢复密钥文件')).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(validate).toBeFocused();
    }
    const truncated = join(root, 'truncated.tar.age');
    writeFileSync(truncated, encrypted.subarray(0, -17), { mode: 0o600 });
    await choose(truncated);
    await page.keyboard.press('Enter');
    const alert = dialog.getByRole('alert');
    await expect(alert).toHaveText('备份密文不完整或损坏。');
    await expect(alert).toBeFocused();
    await expect(alert).toBeInViewport();
    await expect(restore).toBeDisabled();
    expect(dataDirectories()).toEqual([]);
    await capture(page, 'invalid-backup');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0, { timeout: 3000 });
    await expect(trigger).toBeFocused();
    await expect(exportMenu).toBeHidden();
    await trigger.press('Enter');
    await fromFile.click();
    await expect(chooser).toBeEnabled();

    await choose(downloaded);
    await page.keyboard.press('Enter');
    await expect(status).toHaveText('校验通过。可以建立隔离恢复副本。');
    await expect(restore).toBeFocused();
    expect(dataDirectories()).toEqual([]);
    if (localSummary) await expect(dialog.locator('.workspace-backup-preview')).toHaveText(localSummary, { useInnerText: true });
    await capture(page, 'validate-only');
    await fromFile.click();
    await expect(chooser).toBeHidden();
    await fromFile.click();
    await expect(chooser).toBeVisible();
    expect(await chooser.evaluate(input => (input as HTMLInputElement).files?.[0]?.name)).toBe('valid.tar.age');
    await expect(restore).toBeEnabled();

    // Chromium reports an unchanged selection through the file input's own
    // bubbling cancel event. Reserve the macOS sheet dismissal for native QA.
    await chooser.evaluate(input => input.addEventListener('cancel', event => {
      document.body.dataset.backupFileCancel = JSON.stringify([event.isTrusted, event.bubbles]);
    }, { once: true }));
    await chooser.focus();
    const reselect = page.waitForEvent('filechooser');
    await page.keyboard.press('Enter');
    await (await reselect).setFiles(downloaded);
    await expect(page.locator('body')).toHaveAttribute('data-backup-file-cancel', '[true,true]', { timeout: 3000 });
    await expect(dialog).toBeVisible();
    await expect(status).toHaveText('校验通过。可以建立隔离恢复副本。');
    await expect(restore).toBeEnabled();
    expect(await chooser.evaluate(input => (input as HTMLInputElement).files?.[0]?.name)).toBe('valid.tar.age');
    expect(dataDirectories()).toEqual([]);
    await capture(page, 'after-file-cancel');

    await choose(truncated);
    await expect(restore).toBeDisabled();
    await expect(status).toBeEmpty();
    await choose(downloaded);
    await page.keyboard.press('Enter');
    await expect(restore).toBeFocused();
    const response = page.waitForResponse(value => value.url() === source.origin + endpoint + '/restore' && value.status() === 201);
    await page.keyboard.press('Enter');
    expect((await response).status()).toBe(201);
    expect(dataDirectories()).toEqual(['forkwise-restored-' + manifest.backupId]);
    const restored = join(root, 'forkwise-restored-' + manifest.backupId);
    const result = dialog.locator('section[aria-labelledby="workspace-backup-restore"] .workspace-backup-result');
    await expect(result).toBeFocused();
    await expect(result).toBeInViewport();
    await expect(status).toHaveText('已建立隔离恢复副本，可单独打开核对。');
    const openReview = result.getByRole('button', { name: '打开副本核对' });
    await expect(page.getByText('恢复副本 · 只读')).toHaveCount(0);
    const originalView = page.locator('#project-canvas .react-flow__viewport');
    const view = await originalView.evaluate(node => (node as HTMLElement).style.transform);
    const writes: string[] = [];
    // 原工作台的选区图像 iframe 独立轮询，只允许它收到没有任务的响应。
    const renderer = page.frame({ url: source.origin + EXPORT_RENDERER_PATH });
    expect(renderer?.parentFrame()).toBe(page.mainFrame());
    const polls: Request[] = [];
    const watch = (request: Request) => {
      const url = new URL(request.url());
      if (url.pathname === EXPORT_CLAIM_PATH) {
        polls.push(request);
        return;
      }
      if (url.origin !== source.origin || request.method() !== 'GET' && !url.pathname.startsWith(endpoint + '/review/'))
        writes.push(request.method() + ' ' + url.pathname);
    };
    page.on('request', watch);
    await openReview.click();
    const review = page.getByRole('dialog', { name: '恢复副本 · 只读' });
    await expect(review).toBeVisible();
    const priorPolls = polls.length;
    const chooseProject = review.getByRole('combobox', { name: '研究', exact: true });
    await chooseProject.selectOption(projectId);
    await expect(review.locator('.review-body')).toHaveText('隔离副本保留的完整正文');
    for (let repeat = 0; repeat < 2; repeat++) {
      await chooseProject.selectOption(projectId);
      await expect(review.locator('.review-body')).toHaveText('隔离副本保留的完整正文');
    }
    await review.getByRole('button', { name: '从已校验的副本读回', exact: true }).first().click();
    await expect(review.getByText('操作历史')).toBeVisible();
    await expect(review.getByRole('button', { name: '合成资料.pdf' })).toBeVisible();
    await expect(review.locator('time')).toHaveAttribute('datetime', manifest.createdAt);
    await expect(review.locator('.review-body')).toHaveText('隔离副本保留的完整正文');
    await expect(review.locator('[contenteditable=true], input, textarea')).toHaveCount(0);
    await expect(review.getByRole('button', { name: /^(编辑|撤销|重做|发送|保存)$/ })).toHaveCount(0);
    for (const key of ['Delete', 'Backspace', 'Control+z', 'Meta+z', 'Meta+Shift+z', 'Control+y', 'Meta+s', 'Control+v'])
      await page.keyboard.press(key);
    const viewport = review.locator('.react-flow__viewport');
    const transform = () => viewport.evaluate(node => (node as HTMLElement).style.transform);
    const initial = await transform();
    const pane = await review.locator('.react-flow__pane').boundingBox();
    await page.mouse.move(pane!.x + 55, pane!.y + 60);
    await page.mouse.down();
    await page.mouse.move(pane!.x + 95, pane!.y + 100, { steps: 4 });
    await page.mouse.up();
    await expect.poll(transform).not.toBe(initial);
    const panned = await transform();
    await review.locator('.react-flow__controls-zoomin').click();
    await expect.poll(transform).not.toBe(panned);
    const attachment = page.waitForEvent('download');
    await review.getByRole('button', { name: '合成资料.pdf' }).click();
    const file = await attachment;
    expect(readFileSync(await file.path())).toEqual(pdf);
    await capture(page, 'restored');
    await chooseProject.selectOption('backup-second-project');
    await expect(review.locator('.review-card')).toHaveCount(0);
    await expect(review.getByText('操作历史')).toBeVisible();
    await chooseProject.selectOption(projectId);
    await expect(review.locator('.review-body')).toHaveText('隔离副本保留的完整正文');
    await expect(review.getByText('恢复副本 · 只读')).toBeInViewport();
    await expect.poll(() => polls.length).toBeGreaterThan(priorPolls);
    const closed = page.waitForResponse(value => value.url() === source.origin + endpoint + '/review/close');
    await review.getByRole('button', { name: '返回原工作台' }).click();
    await expect(dialog).not.toBeVisible();
    expect((await closed).status()).toBe(204);
    page.off('request', watch);
    expect(writes).toEqual([]);
    for (const poll of polls) {
      expect(poll.frame()).toBe(renderer);
      expect(poll.url()).toBe(source.origin + EXPORT_CLAIM_PATH);
      expect(poll.method()).toBe('POST');
      expect(poll.postData()).toBeNull();
      expect(await poll.headerValue('X-Backup-Review')).toBeNull();
      const response = await poll.response();
      expect(response?.ok()).toBe(true);
      expect(await response!.json()).toBeNull();
    }
    await expect(page.getByRole('tab', { selected: true })).toHaveAttribute('data-project-id', 'backup-second-project');
    expect(await originalView.evaluate(node => (node as HTMLElement).style.transform)).toBe(view);
    expect(fingerprint(readFileSync(downloaded))).toBe(fingerprint(encrypted));
    expect(readdirSync(restored)).toEqual(['workspace.sqlite']);
    expect(fingerprint(readFileSync(join(restored, 'workspace.sqlite')))).toBe(manifest.database.sha256);
    expect(sourceFingerprints(sourceFiles)).toEqual(before);
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(logo).toHaveAttribute('aria-expanded', 'false');
    await expect(logo).toBeFocused();

    const copyBefore = sourceFingerprints([join(restored, 'workspace.sqlite')]);
    await openBackup(page);
    await fromFile.click();
    await choose(downloaded);
    await validate.click();
    await restore.click();
    await openReview.click();
    await chooseProject.selectOption(projectId);
    await expect(review.locator('.review-body')).toHaveText('隔离副本保留的完整正文');
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    expect(sourceFingerprints([join(restored, 'workspace.sqlite')])).toEqual(copyBefore);
    expect(dataDirectories()).toEqual(['forkwise-restored-' + manifest.backupId]);
    const reopened = await start(restored, { PATH: root }, record);
    children.push(reopened);
    const wrong = await start(join(root, 'wrong-key'), { ...settings, FORKWISE_BACKUP_IDENTITY: wrongIdentity }, record);
    children.push(wrong);
    const isolated = await browser.newContext({ viewport: { width, height: 900 } });
    try {
      const copy = await isolated.newPage();
      await copy.goto(reopened.url);
      await expect(copy.getByRole('button', { name: '从已校验的副本读回', exact: true })).toBeVisible();
      expect(await (await request('projects', copy)).json()).toEqual(recordedProjects);
      expect(await getProject(copy)).toEqual(recorded);
      for (const asset of assets) {
        const path = project + '/assets/' + asset.id + '/content';
        expect(fingerprint(await (await request(path, copy)).body())).toBe(fingerprint(asset.bytes));
        expect(fingerprint(await (await request(path)).body())).toBe(fingerprint(asset.bytes));
      }
      const restoredDb = new Database(join(restored, 'workspace.sqlite'), { readonly: true, fileMustExist: true });
      try { expect(restoredDb.pragma('integrity_check', { simple: true })).toBe('ok'); }
      finally { restoredDb.close(); }
      await capture(copy, 'isolated-open');
      const unavailable = await openBackup(copy);
      await expect(unavailable.dialog).toContainText('找不到 age');
      await expect(unavailable.dialog.getByRole('button', { name: '立即备份' })).toBeDisabled();
      await unavailable.dialog.getByRole('button', { name: '从文件恢复' }).click();
      await expect(unavailable.dialog.getByLabel('加密备份文件')).toBeDisabled();
      await capture(copy, 'missing-age');
      await copy.keyboard.press('Escape');
      await copy.keyboard.press('Escape');
      await place(copy, '只写入隔离副本', 270, 400);
      expect((await getProject(copy)).cards.map((item: { title: string }) => item.title)).toContain('只写入隔离副本');
      expect(await getProject()).toEqual(recorded);
      expect(sourceFingerprints(sourceFiles)).toEqual(before);

      await copy.goto(wrong.url);
      const wrongBackup = await openBackup(copy);
      await wrongBackup.dialog.getByRole('button', { name: '从文件恢复' }).click();
      const wrongChooser = wrongBackup.dialog.getByLabel('加密备份文件');
      await expect(wrongChooser).toBeEnabled();
      await wrongChooser.setInputFiles(downloaded);
      await wrongBackup.dialog.getByRole('button', { name: '校验备份', exact: true }).press('Enter');
      const wrongAlert = wrongBackup.dialog.getByRole('alert');
      await expect(wrongAlert).toHaveText('所配置的 age 私钥与此备份不匹配。');
      await expect(wrongAlert).toBeFocused();
      await expect(wrongAlert).toBeInViewport();
      await expect(wrongBackup.dialog.getByRole('button', { name: '建立恢复副本', exact: true })).toBeDisabled();
      await capture(copy, 'wrong-key');
      // 在独立的错钥工作台改偏好，源库的字节核验保持不变。
      const requests: string[] = [];
      copy.on('request', request => {
        if (request.url().includes(endpoint)) requests.push(request.url());
      });
      await wrongBackup.dialog.getByRole('button', { name: 'English' }).click();
      const english = copy.getByRole('article', { name: 'Backup and restore' });
      await expect(english.getByRole('alert')).toContainText('private key doesn’t match');
      await expect(english.getByRole('alert')).toContainText('BACKUP_WRONG_KEY');
      await expect(english.getByRole('alert')).toBeFocused();
      await expect(english.getByRole('button', { name: 'Create isolated copy' })).toBeDisabled();
      expect(await english.getByLabel('Encrypted backup file').evaluate(input => (input as HTMLInputElement).files?.[0]?.name)).toBe('valid.tar.age');
      await capture(copy, 'wrong-key-english');
      await english.getByRole('button', { name: '简体中文' }).press('Space');
      await expect(wrongAlert).toHaveText('所配置的 age 私钥与此备份不匹配。');
      expect(requests).toEqual([]);
      await wrongBackup.dialog.getByRole('button', { name: '关闭', exact: true }).press('Enter');
      await expect(wrongBackup.trigger).toBeFocused();

      const empty = join(root, 'fresh');
      const fresh = await start(empty, { PATH: ageDirectory }, record);
      children.push(fresh);
      await copy.goto(fresh.url);
      const { dialog: verify } = await openBackup(copy);
      await verify.getByRole('button', { name: '从文件恢复' }).click();
      const encryptedFile = verify.getByLabel('加密备份文件');
      const key = verify.getByLabel('本次恢复密钥文件');
      const check = verify.getByRole('button', { name: '校验备份', exact: true });
      const finish = verify.getByRole('button', { name: '结束校验' });
      const paths = ['workspace.sqlite', 'workspace.sqlite-wal', 'local-access.json'].map(name => join(empty, name));
      const initial = sourceFingerprints(paths);
      const previous = requests.length;
      await encryptedFile.setInputFiles({ name: '项目.zip', mimeType: 'application/zip', buffer: Buffer.from('PK') });
      await expect(verify).toContainText('项目菜单 → 导入项目包');
      await expect(check).toBeDisabled();
      expect(requests).toHaveLength(previous);
      await encryptedFile.setInputFiles(downloaded);
      await expect(check).toBeDisabled();
      await key.setInputFiles(identity);
      const path = fresh.origin + endpoint + '/validate';
      let resume!: () => void;
      const paused = new Promise<void>(resolve => { resume = resolve; });
      await copy.route(path, async route => {
        await paused;
        await route.abort();
      }, { times: 1 });
      const started = copy.waitForRequest(path);
      await check.click();
      const upload = await started;
      expect(upload.headers()['content-type']).toBe('application/vnd.forkwise.keyed-backup');
      expect(JSON.stringify(upload.headers()).includes('AGE-SECRET-KEY')).toBe(false);
      await verify.getByRole('button', { name: '取消校验' }).click();
      resume();
      await expect(key).toHaveValue('');
      await expect(encryptedFile).toHaveValue('');
      await expect(verify.getByRole('alert')).toHaveCount(0);
      expect(sourceFingerprints(paths)).toEqual(initial);
      await encryptedFile.setInputFiles(downloaded);
      await key.setInputFiles(wrongIdentity);
      await check.click();
      await expect(verify.getByRole('alert')).toContainText('重新选择对应的密钥文件');
      await expect(check).toBeDisabled();
      expect(sourceFingerprints(paths)).toEqual(initial);
      await key.setInputFiles(identity);
      await check.click();
      await expect(verify).toContainText('另一个独立研究');
      await expect(verify).toContainText('当前原件 2');
      await expect(verify).toContainText('仅备份中有');
      await expect(verify).toContainText(manifest.sourceVersion);
      await expect(verify.locator('time')).toHaveAttribute('datetime', manifest.createdAt);
      await capture(copy, 'external-preview');
      await key.setInputFiles(wrongIdentity);
      await expect(verify).not.toContainText('另一个独立研究');
      await expect(verify.getByRole('button', { name: '建立恢复副本' })).toBeDisabled();
      await key.setInputFiles(identity);
      await check.click();
      await finish.click();
      await expect(verify).not.toContainText('另一个独立研究');
      await expect(key).toHaveValue('');
      await expect(encryptedFile).toHaveValue('');
      expect(sourceFingerprints(paths)).toEqual(initial);
      expect(dataDirectories()).toEqual(['forkwise-restored-' + manifest.backupId]);
      expect(existsSync(join(empty, 'workspace-backups', 'catalog.json'))).toBe(false);
    } finally {
      await isolated.close();
    }
    expect(dataDirectories()).toEqual(['forkwise-restored-' + manifest.backupId]);
    if (process.env.FORKWISE_BACKUP_CAPTURE === '1') writeFileSync(testInfo.outputPath('verified.json'), JSON.stringify({
      width, height: 900, age: execFileSync(age, ['--version'], { env: {}, encoding: 'utf8' }).trim(), tarEntries: ['manifest.json', 'workspace.sqlite'],
      ciphertext: { sha256: fingerprint(encrypted), bytes: encrypted.length },
      manifest, resources: assets.map(({ mime, bytes }) => ({ mime, sha256: fingerprint(bytes), bytes: bytes.length })),
      sourceDB: { before, after: sourceFingerprints(sourceFiles) }, restoredProjects: recordedProjects.length,
      sourcePort: source.port, isolatedPort: reopened.port, wrongKeyPort: wrong.port, wrongKey: 'BACKUP_WRONG_KEY',
    }, null, 2));
  } finally {
    try {
      const stops = await Promise.allSettled(children.map(child => stop(child, record)));
      for (const stop of stops) if (stop.status === 'rejected') throw stop.reason;
    } finally {
      rmSync(root, { recursive: true });
      expect(existsSync(root)).toBe(false);
      record({ event: 'directory-reclaimed', method: 'own-direct-allocation-finally' });
    }
  }
});

test('首次受管备份核对、重试保存、重开免密并解密三份真实备份', async ({ page }, testInfo) => {
  test.skip(!ageDirectory, '需要隔离的 age 和 age-keygen');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forkwise-managed-browser-')));
  const evidence = process.env.FORKWISE_ISSUE10_RESOURCE_LOG;
  const record: RecordResource = event => {
    if (evidence) appendFileSync(evidence, JSON.stringify({ at: new Date().toISOString(), fixturePID: process.pid, fixturePPID: process.ppid, directory: root, ...event }) + '\n');
  };
  record({ event: 'allocate-directory' });
  const directory = join(root, 'source');
  let server: Awaited<ReturnType<typeof start>> | undefined;
  try {
    server = await start(directory, { PATH: ageDirectory }, record);
    await page.goto(server.url);
    await createTestProject(page);
    await place(page, '首份合成研究', 350, 250);
    const { dialog } = await openBackup(page);
    const now = dialog.getByRole('button', { name: '立即备份' });
    const enable = dialog.getByRole('button', { name: '开启每日自动备份' });
    const disable = dialog.getByRole('button', { name: '关闭每日自动备份' });
    await expect(enable).toBeDisabled({ timeout: 3000 });
    await now.click();
    await expect(dialog).toContainText('分开保管', { timeout: 3000 });
    await expect(dialog).toContainText('无法解密');
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await expect(dialog).toContainText('暂无成功备份记录');
    await now.click();
    const download = page.waitForEvent('download');
    await dialog.getByRole('button', { name: '保存恢复密钥' }).click();
    const key = join(root, 'temporary-key.txt');
    await (await download).saveAs(key);
    const choose = dialog.getByLabel('选择刚保存的恢复密钥');
    await choose.setInputFiles({ name: 'wrong.txt', mimeType: 'text/plain', buffer: Buffer.from('wrong') });
    await expect(dialog.getByRole('alert')).toContainText('不匹配');
    const confirm = dialog.getByRole('button', { name: '创建加密备份' });
    await expect(confirm).toBeDisabled();
    await choose.setInputFiles(key);
    await expect(confirm).toBeEnabled();
    await expect(dialog).toContainText('暂无成功备份记录');
    await confirm.click();
    const copies = dialog.getByRole('button', { name: '另存加密文件' });
    await expect(copies).toHaveCount(1);
    await expect(dialog).toContainText('未校验');
    await expect(dialog).toContainText('workspace-backups');
    await expect(dialog).toContainText('未保存的草稿');
    await expect(dialog).toContainText('占用');
    await enable.click();
    await expect(disable).toBeVisible();
    await page.keyboard.press('Escape');
    await stop(server, record);
    server = undefined;
    server = await start(directory, { PATH: ageDirectory }, record);
    await page.goto(server.url);
    await expect(page.getByRole('tab', { selected: true })).toBeVisible();
    let reject = true, saves = 0;
    await page.route('**/api/mapping/execute', route => {
      if (route.request().postDataJSON().type !== 'thought.title') return route.continue();
      saves++;
      return reject ? route.abort() : route.continue();
    });
    await page.locator('.thought-card .title-button').dblclick();
    const title = page.getByLabel('卡片标题', { exact: true });
    await title.fill('第二份合成研究');
    await openBackup(page);
    await disable.click();
    await expect(enable).toBeEnabled();
    await expect(copies).toHaveCount(1);
    await now.click();
    await expect(dialog).toContainText('卡片');
    await expect(dialog.getByRole('button', { name: '仅备份已保存内容' })).toBeVisible();
    await expect(copies).toHaveCount(1);
    expect(saves).toBeGreaterThan(0);
    await dialog.getByRole('button', { name: '仅备份已保存内容' }).click();
    await expect(copies).toHaveCount(2);
    const pendingSaves = saves;
    const savedCopy = page.waitForEvent('download');
    await copies.first().click();
    const external = join(root, 'draft-test.tar.age');
    await (await savedCopy).saveAs(external);
    const folder = join(directory, 'workspace-backups');
    const [chosen, other] = JSON.parse(readFileSync(join(folder, 'catalog.json'), 'utf8')).records;
    const rows = dialog.locator('.workspace-backup-result').filter({ hasText: '手动备份' });
    const chooseLocal = dialog.getByRole('button', { name: '查看与校验' });
    const verify = dialog.getByRole('button', { name: '校验备份', exact: true });
    const build = dialog.getByRole('button', { name: '建立恢复副本' });
    const wrongKey = join(root, 'wrong-key.txt');
    execFileSync(join(ageDirectory!, 'age-keygen'), ['-pq=false', '-o', wrongKey], { env: {}, stdio: 'pipe' });
    await expect(rows.first()).toContainText(chosen.id);
    await expect(rows.last()).toContainText(other.id);
    await chooseLocal.first().click();
    await dialog.getByLabel('本次恢复密钥文件').setInputFiles(wrongKey);
    await verify.click();
    await expect(dialog.getByRole('alert')).toContainText('不匹配');
    await expect(build).toBeDisabled();
    await expect(rows.first()).toContainText('未校验');
    await dialog.getByLabel('本次恢复密钥文件').setInputFiles(key);
    await verify.click();
    await expect(rows.first()).toContainText('已校验');
    await expect(rows.last()).toContainText('未校验');
    const summary = await dialog.locator('.workspace-backup-preview').innerText();
    await chooseLocal.last().click();
    await expect(build).toBeDisabled();
    await expect(dialog.locator('.workspace-backup-preview')).toHaveCount(0);
    await chooseLocal.first().click();
    await dialog.getByLabel('本次恢复密钥文件').setInputFiles(key);
    await verify.click();
    await build.click();
    await dialog.getByRole('button', { name: '打开副本核对' }).click();
    const localReview = page.getByRole('dialog', { name: '恢复副本 · 只读' });
    await expect(localReview.getByRole('button', { name: '首份合成研究' })).toBeVisible();
    if (process.env.FORKWISE_BACKUP_CAPTURE === '1') await page.screenshot({ path: testInfo.outputPath('local-review.png') });
    await localReview.getByRole('button', { name: '返回原工作台' }).click();
    await expect(page.locator('.thought-card')).toContainText('第二份合成研究');
    expect(saves).toBe(pendingSaves);
    expect(fingerprint(readFileSync(join(folder, chosen.id + '.tar.age')))).toEqual(fingerprint(readFileSync(external)));
    await openBackup(page);
    await dialog.getByRole('button', { name: '从文件恢复' }).click();
    await dialog.getByLabel('加密备份文件').setInputFiles(external);
    await dialog.getByLabel('本次恢复密钥文件').setInputFiles(key);
    await dialog.getByRole('button', { name: '校验备份', exact: true }).click();
    await expect(dialog.locator('.workspace-backup-preview')).toHaveText(summary, { useInnerText: true });
    await dialog.getByRole('button', { name: '建立恢复副本' }).click();
    await dialog.getByRole('button', { name: '打开副本核对' }).click();
    const review = page.getByRole('dialog', { name: '恢复副本 · 只读' });
    await expect(review.getByRole('button', { name: '首份合成研究' })).toBeVisible();
    await expect(review).not.toContainText('第二份合成研究');
    await review.getByRole('button', { name: '取回为新研究' }).click();
    const retrieve = page.getByRole('dialog', { name: '取回为新研究' });
    await retrieve.getByRole('button', { name: '确认取回' }).click();
    await expect(retrieve).toContainText('已取回');
    await retrieve.getByRole('button', { name: '完成' }).click();
    await page.keyboard.press('Escape');
    await expect(page.locator('.thought-card')).toContainText('第二份合成研究');
    expect(saves).toBe(pendingSaves);
    await openBackup(page);
    await now.click();
    await expect(dialog.getByRole('button', { name: '重试保存' })).toBeVisible();
    reject = false;
    await dialog.getByRole('button', { name: '重试保存' }).click();
    await expect(copies).toHaveCount(3);
    if (process.env.FORKWISE_BACKUP_CAPTURE === '1') await page.screenshot({ path: testInfo.outputPath('managed.png') });
    const catalog = join(directory, 'workspace-backups', 'catalog.json');
    const records = JSON.parse(readFileSync(catalog, 'utf8')).records;
    for (const index of [0, 1, 2]) {
      const event = page.waitForEvent('download');
      await copies.nth(index).click();
      const exported = await event;
      expect(exported.suggestedFilename()).toMatch(/\.tar\.age$/);
      const path = join(root, 'copy-' + index);
      await exported.saveAs(path);
      const original = join(directory, 'workspace-backups', records[index].id + '.tar.age');
      expect(fingerprint(readFileSync(path))).toEqual(fingerprint(readFileSync(original)));
      const tar = execFileSync(join(ageDirectory!, 'age'), ['-d', '-i', key, path], { env: {}, maxBuffer: 16000000 });
      const database = execFileSync('/usr/bin/tar', ['-xOf', '-', 'workspace.sqlite'], { input: tar, maxBuffer: 16000000 });
      expect(database.includes(Buffer.from(index ? '首份合成研究' : '第二份合成研究'))).toBe(true);
      if (index) expect(database.includes(Buffer.from('第二份合成研究'))).toBe(false);
      expect(tar.includes(Buffer.from('AGE-SECRET-KEY-'))).toBe(false);
      await expect(dialog.getByRole('status')).toContainText('已发起下载');
    }
    // A late open response for an expired selection cannot open the next copy.
    await page.keyboard.press('Escape');
    const current = JSON.parse(readFileSync(catalog, 'utf8'));
    current.records[0].expiresAt = new Date(Date.now() + 45_000).toISOString();
    writeFileSync(catalog, JSON.stringify(current));
    await page.clock.install();
    await openBackup(page);
    const prepare = async () => {
      await chooseLocal.first().click();
      await dialog.getByLabel('本次恢复密钥文件').setInputFiles(key);
      await verify.click();
      await build.click();
    };
    await prepare();
    const delayed = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await page.route('**/backup/review/open', async route => {
      const response = await route.fetch();
      expect(response.status()).toBe(204);
      delayed.resolve();
      await release.promise;
      await route.fulfill({ response });
    }, { times: 1 });
    try {
      await dialog.getByRole('button', { name: '打开副本核对' }).click();
      await delayed.promise;
      await page.clock.fastForward(61_000);
      await expect(dialog.getByRole('alert')).toContainText('已到期');
    } finally { release.resolve(); }
    await dialog.getByRole('button', { name: 'English' }).click();
    const english = page.getByRole('article', { name: 'Backup and restore' });
    await expect(english.getByRole('alert')).toContainText('Select another record or use a saved encrypted file.');
    await english.getByRole('button', { name: '简体中文' }).click();
    await prepare();
    await expect(dialog.getByRole('button', { name: '打开副本核对' })).toBeVisible({ timeout: 3000 });
    await expect(localReview).toHaveCount(0);
    expect(readFileSync(catalog).includes(Buffer.from('AGE-SECRET-KEY-'))).toBe(false);
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes('AGE-SECRET-KEY-'))).toBe(false);
  } finally {
    if (server) await stop(server, record);
    rmSync(root, { recursive: true });
    expect(existsSync(root)).toBe(false);
    record({ event: 'directory-reclaimed' });
  }
});

test('管理恢复密钥先核对与取消，丢失旧钥也能更换，重开验证新旧备份', async ({ page }, testInfo) => {
  test.skip(!ageDirectory, '需要隔离的 age 和 age-keygen');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forkwise-key-browser-')));
  const evidence = process.env.FORKWISE_ISSUE10_RESOURCE_LOG;
  const record: RecordResource = event => {
    if (evidence) appendFileSync(evidence, JSON.stringify({ at: new Date().toISOString(), fixturePID: process.pid, fixturePPID: process.ppid, directory: root, ...event }) + '\n');
  };
  record({ event: 'allocate-directory' });
  const directory = join(root, 'source');
  let server: Awaited<ReturnType<typeof start>> | undefined;
  try {
    const original = join(root, 'original.txt');
    const replacement = join(root, 'replacement.txt');
    const keygen = join(ageDirectory!, 'age-keygen');
    execFileSync(keygen, ['-pq=false', '-o', original], { env: {}, stdio: 'pipe' });
    const recipient = execFileSync(keygen, ['-y', original], { env: {}, encoding: 'utf8' }).trim();
    const settings = { PATH: ageDirectory, FORKWISE_BACKUP_RECIPIENT: recipient };
    server = await start(directory, settings, record);
    await page.goto(server.url);
    await createTestProject(page);
    const { dialog } = await openBackup(page);
    const click = (name: string) => dialog.getByRole('button', { name, exact: true }).click();
    const copies = dialog.getByRole('button', { name: '另存加密文件' });
    await click('立即备份');
    await expect(copies).toHaveCount(1);
    const folder = join(directory, 'workspace-backups');
    const catalog = join(folder, 'catalog.json');
    const before = readFileSync(catalog, 'utf8');
    const entries = readdirSync(root);
    await expect(dialog.getByRole('button', { name: '管理恢复密钥' })).toBeVisible({ timeout: 3000 });
    await click('管理恢复密钥');
    await expect(dialog).toContainText('旧备份仍需原密钥');
    await expect(dialog).toContainText('无法解密');
    const check = dialog.getByLabel('核对当前恢复密钥');
    await check.setInputFiles(original);
    await expect(dialog.getByRole('status')).toContainText('与当前工作台匹配');
    await check.setInputFiles({ name: 'wrong.txt', mimeType: 'text/plain', buffer: Buffer.from('wrong') });
    await expect(dialog.getByRole('alert')).toContainText('不匹配');
    await click('取消');
    const choose = dialog.getByLabel('选择刚保存的恢复密钥');
    for (const cancel of [true, false]) {
      await click('管理恢复密钥');
      await click('更换恢复密钥');
      const download = page.waitForEvent('download');
      await click('保存新恢复密钥');
      await (await download).saveAs(replacement);
      await choose.setInputFiles(original);
      await expect(dialog.getByRole('alert')).toContainText('不匹配');
      const confirm = dialog.getByRole('button', { name: '创建加密备份并更换密钥' });
      await expect(confirm).toBeDisabled();
      await choose.setInputFiles(replacement);
      await expect(confirm).toBeEnabled();
      expect(readFileSync(catalog, 'utf8')).toBe(before);
      expect(readdirSync(root).sort()).toEqual([...entries, 'replacement.txt'].sort());
      if (cancel) await click('取消');
      else await confirm.click();
    }
    await expect(copies).toHaveCount(2);
    await expect(dialog.getByRole('status')).toContainText('已更换');
    if (process.env.FORKWISE_BACKUP_CAPTURE === '1') await page.screenshot({ path: testInfo.outputPath('changed.png') });
    await page.keyboard.press('Escape');
    await stop(server, record);
    server = undefined;
    server = await start(directory, settings, record);
    await page.goto(server.url);
    await openBackup(page);
    await click('立即备份');
    await expect(copies).toHaveCount(3);
    await click('管理恢复密钥');
    await check.setInputFiles(original);
    await expect(dialog.getByRole('alert')).toContainText('不匹配');
    await check.setInputFiles(replacement);
    await expect(dialog.getByRole('status')).toContainText('与当前工作台匹配');
    const { records } = JSON.parse(readFileSync(catalog, 'utf8'));
    for (const [index, item] of records.entries()) {
      const decrypt = (identity: string) => execFileSync(join(ageDirectory!, 'age'),
        ['-d', '-i', identity, join(folder, item.id + '.tar.age')], { env: {}, stdio: 'pipe', maxBuffer: 16000000 });
      expect(decrypt(index === 2 ? original : replacement).includes(Buffer.from('AGE-SECRET-KEY-'))).toBe(false);
      expect(() => decrypt(index === 2 ? replacement : original)).toThrow(/no identity matched/);
    }
    expect(readFileSync(catalog).includes(Buffer.from('AGE-SECRET-KEY-'))).toBe(false);
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes('AGE-SECRET-KEY-'))).toBe(false);

    await click('更换恢复密钥');
    const download = page.waitForEvent('download');
    await click('保存新恢复密钥');
    const last = join(root, 'no-receipt.txt');
    await (await download).saveAs(last);
    await choose.setInputFiles(last);
    const publish = server.origin + endpoint + '/create/replace';
    await page.route(publish, route => route.fulfill({ status: 503,
      json: { code: 'BACKUP_SPACE', message: '磁盘空间不足，请释放空间后重试。已有备份不会自动删除。' },
    }), { times: 1 });
    await click('创建加密备份并更换密钥');
    await expect(dialog.getByRole('alert')).toContainText('磁盘空间不足');
    await page.route(publish, async route => {
      const committed = await route.fetch();
      expect(committed.status()).toBe(201);
      await route.abort();
    }, { times: 1 });
    await click('创建加密备份并更换密钥');
    const alert = page.locator('.workspace-backup [role="alert"]');
    await expect(alert).toContainText('请保留新旧两份密钥', { timeout: 3000 });
    await click('English');
    await expect(alert).toContainText('Keep both keys');
    await page.locator('.workspace-backup').getByRole('button', { name: '简体中文' }).click();
    await page.keyboard.press('Escape');
    await openBackup(page);
    await expect(copies).toHaveCount(4);
    await click('管理恢复密钥');
    await check.setInputFiles(last);
    await expect(dialog.getByRole('status')).toContainText('与当前工作台匹配');
  } finally {
    if (server) await stop(server, record);
    rmSync(root, { recursive: true });
    expect(existsSync(root)).toBe(false);
    record({ event: 'directory-reclaimed' });
  }
});

test('本机保留期与清理确认，取消、失败和重试保护另存件', async ({ page }, testInfo) => {
  test.skip(!ageDirectory, '需要隔离的 age 和 age-keygen');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forkwise-key-browser-')));
  const evidence = process.env.FORKWISE_ISSUE10_RESOURCE_LOG;
  const record: RecordResource = event => {
    if (evidence) appendFileSync(evidence, JSON.stringify({ at: new Date().toISOString(), fixturePID: process.pid, fixturePPID: process.ppid, directory: root, ...event }) + '\n');
  };
  record({ event: 'allocate-directory' });
  const directory = join(root, 'source');
  let server: Awaited<ReturnType<typeof start>> | undefined;
  try {
    const original = join(root, 'original.txt');
    const keygen = join(ageDirectory!, 'age-keygen');
    execFileSync(keygen, ['-pq=false', '-o', original], { env: {}, stdio: 'pipe' });
    const recipient = execFileSync(keygen, ['-y', original], { env: {}, encoding: 'utf8' }).trim();
    const preload = `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const rename = fs.renameSync;
      let fail = true;
      fs.renameSync = (from, to) => {
        if (fail && to.endsWith('/catalog.json') && !JSON.parse(fs.readFileSync(from, 'utf8')).records.length &&
            fs.existsSync(to) && JSON.parse(fs.readFileSync(to, 'utf8')).records.some(entry => entry.removing)) {
          fail = false;
          throw Object.assign(new Error(), { code: 'ENOSPC' });
        }
        return rename(from, to);
      };
      syncBuiltinESMExports();
    `;
    const settings = { PATH: ageDirectory, FORKWISE_BACKUP_RECIPIENT: recipient, FORKWISE_BACKUP_IDENTITY: original,
      NODE_OPTIONS: '--import=data:text/javascript,' + encodeURIComponent(preload) };
    server = await start(directory, settings, record);
    await page.goto(server.url);
    await createTestProject(page);
    const { dialog } = await openBackup(page);
    const click = (name: string) => dialog.getByRole('button', { name, exact: true }).click();
    const copies = dialog.getByRole('button', { name: '另存加密文件' });
    const days = dialog.getByLabel('新备份保留期');
    await expect(days).toHaveValue('30', { timeout: 3000 });
    await expect(dialog).toContainText('只影响以后创建');
    await days.selectOption('7');
    await expect(days).toHaveValue('7');
    await click('立即备份');
    await expect(copies).toHaveCount(1);
    const folder = join(directory, 'workspace-backups');
    const [entry] = JSON.parse(readFileSync(join(folder, 'catalog.json'), 'utf8')).records;
    expect(Date.parse(entry.expiresAt) - Date.parse(entry.createdAt)).toBe(7 * 86400000);
    const path = join(folder, entry.id + '.tar.age');
    const copy = join(root, 'copy.tar.age');
    const download = page.waitForEvent('download');
    await copies.click();
    await (await download).saveAs(copy);
    const digest = fingerprint(readFileSync(copy));
    await click('从文件恢复');
    await dialog.getByLabel('加密备份文件').setInputFiles(copy);
    await click('校验备份');
    await expect(dialog.locator('.workspace-backup-result').filter({ hasText: '手动备份' })).toContainText('已校验');
    await click('建立恢复副本');
    const restored = join(root, 'forkwise-restored-' + entry.id);
    await expect(dialog).toContainText(restored);
    const extra = join(restored, 'extra.txt');
    writeFileSync(extra, 'preserve');
    await click('管理空间');
    await click('提前删除');
    const preview = dialog.getByRole('group', { name: '确认清理' });
    await expect(preview).toContainText(entry.id);
    await expect(preview).toContainText(entry.size.toLocaleString());
    await expect(preview).toContainText('剩余 7 天');
    await expect(preview).toContainText('确认后立即清理');
    await expect(preview).toContainText('无法恢复');
    await click('取消清理');
    expect(fingerprint(readFileSync(path))).toBe(digest);
    await click('提前删除');
    await page.route('**/backup/records/*/remove', route => route.fulfill({
      status: 503, json: { code: 'BACKUP_CLEANUP', message: '本机备份清理失败，请检查文件身份和目录权限后重试。' },
    }), { times: 1 });
    await click('确认删除');
    await expect(dialog.getByRole('alert')).toContainText('清理失败');
    expect(fingerprint(readFileSync(path))).toBe(digest);
    await click('重试清理');
    await expect(dialog.getByRole('alert')).toContainText('无法写入本机备份');
    await expect(copies).toHaveCount(0, { timeout: 3000 });
    await expect(dialog.locator('.workspace-backup-result').filter({ hasText: '手动备份' })).not.toContainText('已校验');
    await click('重试清理');
    await expect(dialog.getByRole('status')).toContainText('已清理本机备份');
    expect(existsSync(path)).toBe(false);
    expect(fingerprint(readFileSync(copy))).toBe(digest);
    await click('立即备份');
    await expect(copies).toHaveCount(1);
    await page.keyboard.press('Escape');
    const catalogPath = join(folder, 'catalog.json');
    const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
    catalog.records[0].expiresAt = new Date(Date.now() + 50_000).toISOString();
    writeFileSync(catalogPath, JSON.stringify(catalog));
    await page.clock.install();
    await openBackup(page);
    await expect(dialog).toContainText('最后一份本机备份将在 24 小时内到期，请先另存');
    await click('立即备份');
    await expect(copies).toHaveCount(2);
    await click('管理空间');
    await dialog.getByRole('button', { name: '提前删除' }).last().click();
    await expect(dialog).not.toContainText('最后一份本机备份将在');
    const other = await page.context().newPage();
    try {
      await other.goto(server.url);
      const { dialog: second } = await openBackup(other);
      await second.getByRole('button', { name: '管理空间' }).click();
      await second.getByRole('button', { name: '提前删除' }).first().click();
      await second.getByRole('button', { name: '确认删除' }).click();
      await expect(second.getByRole('button', { name: '另存加密文件' })).toHaveCount(1);
    } finally { await other.close(); }
    await click('确认删除');
    await expect(dialog).toContainText('最后一份本机备份将在 24 小时内到期，请先另存', { timeout: 3000 });
    await expect(copies).toHaveCount(1);
    // A second request completes the confirmed cleanup while this page stays open.
    const response = await page.request.post(server.origin + endpoint + '/records/' + catalog.records[0].id + '/remove', {
      headers: { Origin: server.origin }, data: { confirm: (await (await page.request.get(server.origin + endpoint)).json()).records[0].confirm },
    });
    expect(response.ok()).toBe(true);
    await page.clock.fastForward(61_000);
    await expect(copies).toHaveCount(0);
    await expect(dialog).not.toContainText('重试清理');
    await stop(server, record);
    server = undefined;
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { openMapping } from './dist/src/mapping/storage.js';
      const mapping = openMapping(process.env.FORKWISE_DATA_DIR, { workspaceBackup: { version: '0.1.0 (123456789abc)' } });
      try {
        mapping.backup.scheduleProjectPurge({ ...JSON.parse(process.env.MEMBER), purgeAfter: new Date().toISOString() });
      } finally { mapping.close(); }
    `], { cwd: resolve('../backend'), env: { HOME: join(root, 'home'), FORKWISE_DATA_DIR: directory, MEMBER: JSON.stringify(entry.members[0]) } });
    server = await start(directory, settings, record);
    await page.goto(server.url);
    await openBackup(page);
    const retryCopies = dialog.getByRole('button', { name: '重试清理到期副本' });
    await expect(retryCopies).toBeVisible({ timeout: 3000 });
    await expect(dialog).toContainText(restored);
    expect(readFileSync(extra, 'utf8')).toBe('preserve');
    rmSync(extra);
    await retryCopies.click();
    await expect(retryCopies).toHaveCount(0);
    expect(existsSync(restored)).toBe(false);
    expect(fingerprint(readFileSync(copy))).toBe(digest);
    await page.keyboard.press('Escape');
    await page.route('**/api/workspace/backup', async route => {
      const response = await route.fetch();
      const status = await response.json();
      await route.fulfill({ response, json: { ...status, unknownCopies: [restored],
        unavailable: [{ ...entry, unknownOrigin: true, confirm: 'unavailable' }] } });
    }, { times: 1 });
    await openBackup(page);
    await expect(dialog).toContainText('旧研究来源无法核实', { timeout: 3000 });
    await expect(dialog.getByRole('button', { name: /重试清理/ })).toHaveCount(0);

  } finally {
    if (server) await stop(server, record);
    rmSync(root, { recursive: true });
    expect(existsSync(root)).toBe(false);
    record({ event: 'directory-reclaimed' });
  }
});

test('每日自动备份失败后显示本机可用状态，跨期重开清理后可重试', async ({ page }, testInfo) => {
  test.skip(!ageDirectory, '需要隔离的 age 和 age-keygen');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forkwise-key-browser-')));
  const evidence = process.env.FORKWISE_ISSUE10_RESOURCE_LOG;
  const record: RecordResource = event => {
    if (evidence) appendFileSync(evidence, JSON.stringify({ at: new Date().toISOString(), fixturePID: process.pid, fixturePPID: process.ppid, directory: root, ...event }) + '\n');
  };
  record({ event: 'allocate-directory' });
  const directory = join(root, 'source');
  let server: Awaited<ReturnType<typeof start>> | undefined;
  try {
    const original = join(root, 'original.txt');
    const keygen = join(ageDirectory!, 'age-keygen');
    execFileSync(keygen, ['-pq=false', '-o', original], { env: {}, stdio: 'pipe' });
    const recipient = execFileSync(keygen, ['-y', original], { env: {}, encoding: 'utf8' }).trim();
    const day = 86400000;
    const startTime = Date.now();
    const service = async (offset: number) => {
      const preload = `
        import fs from 'node:fs';
        import { syncBuiltinESMExports } from 'node:module';
        const rename = fs.renameSync;
        let full = ${offset > 0};
        fs.renameSync = (from, to) => {
          if (full && from.includes('.forkwise-backup-')) {
            full = false;
            throw Object.assign(new Error(), { code: 'ENOSPC' });
          }
          return rename(from, to);
        };
        syncBuiltinESMExports();
        Date.now = () => ${startTime + offset};
      `;
      server = await start(directory, { PATH: ageDirectory, FORKWISE_BACKUP_RECIPIENT: recipient,
        NODE_OPTIONS: '--import=data:text/javascript,' + encodeURIComponent(preload) }, record);
      await page.goto(server.url);
      if (!offset) await createTestProject(page);
      return openBackup(page);
    };
    const { dialog } = await service(0);
    const click = (name: string) => dialog.getByRole('button', { name, exact: true }).click();
    await click('立即备份');
    await click('开启每日自动备份');
    await expect(dialog.getByRole('button', { name: '关闭每日自动备份' })).toBeVisible();
    await stop(server!, record);
    server = undefined;
    await service(29 * day);
    await expect(dialog.getByRole('alert')).toContainText('仍有可用的本机备份');
    await expect(dialog.getByRole('alert')).toContainText('空间不足');
    await click('管理空间');
    await expect(dialog.getByRole('button', { name: '提前删除' })).toBeVisible();
    await stop(server!, record);
    server = undefined;
    await service(31 * day);
    await expect(dialog.getByRole('alert')).toContainText('暂无可用的本机备份');
    await expect(dialog.locator('time')).toHaveAttribute('datetime', new Date(startTime).toISOString(), { timeout: 2000 });
    if (process.env.FORKWISE_BACKUP_CAPTURE === '1') {
      await dialog.getByRole('alert').scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath('daily-failed.png') });
    }
    await click('重试自动备份');
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await expect(dialog.locator('.workspace-backup-result').filter({ hasText: '自动备份' })).toHaveCount(1);
    if (process.env.FORKWISE_BACKUP_CAPTURE === '1') {
      await dialog.locator('.workspace-backup-result').filter({ hasText: '自动备份' }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath('daily-recovered.png') });
    }
  } finally {
    if (server) await stop(server, record);
    rmSync(root, { recursive: true });
    expect(existsSync(root)).toBe(false);
    record({ event: 'directory-reclaimed' });
  }
});

test('从只读副本取回为新研究，失败重试、重开和跨工作台同名取回均保持独立', async ({ page }, testInfo) => {
  test.skip(!ageDirectory, '需要隔离的 age 和 age-keygen');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forkwise-retrieve-')));
  const evidence = process.env.FORKWISE_ISSUE10_RESOURCE_LOG;
  const record: RecordResource = event => {
    if (evidence) appendFileSync(evidence, JSON.stringify({ at: new Date().toISOString(), fixturePID: process.pid, fixturePPID: process.ppid, directory: root, ...event }) + '\n');
  };
  record({ event: 'allocate-directory' });
  const directory = join(root, 'source');
  let server: Awaited<ReturnType<typeof start>> | undefined;
  try {
    const identity = join(root, 'key');
    const keygen = join(ageDirectory!, 'age-keygen');
    execFileSync(keygen, ['-pq=false', '-o', identity], { env: {}, stdio: 'pipe' });
    const settings = { PATH: ageDirectory, FORKWISE_BACKUP_RECIPIENT: execFileSync(keygen, ['-y', identity], { env: {}, encoding: 'utf8' }).trim() };
    server = await start(directory, settings, record);
    await page.goto(server.url);
    await createTestProject(page, '原研究');
    await place(page, '备份里的卡片', 375, 250);
    const get = async (path: string) => (await page.request.get(new URL('/api/mapping/projects' + path, page.url()).href)).json();
    const original = (await get(''))[0].id;
    const card = (await get('/' + original)).cards[0];
    const bytes = Buffer.from('独立原件');
    for (const command of [
      { type: 'asset.save', payload: { id: 'original', kind: 'file', name: '原件.txt', mime: 'text/plain', base64: bytes.toString('base64') } },
      { type: 'card.attachment.add', expected: { attachments: null }, payload: { id: card.id, assetId: 'original', name: '原件.txt' } },
      { projectId: 'large', type: 'project.create', payload: { name: '超限研究', workspaceDirectory: { mode: 'default' } } },
    ]) {
      const response = await page.request.post(server.origin + '/api/mapping/execute', {
        headers: { Origin: server.origin }, data: { commandId: crypto.randomUUID(), projectId: original, expected: null, ...command },
      });
      expect(response.ok(), await response.text()).toBe(true);
    }
    const dbPath = join(directory, 'workspace.sqlite');
    const db = new Database(dbPath);
    try {
      const archive = db.prepare("INSERT INTO mapping_import_archive VALUES(?,?,'{\"undo\":[],\"redo\":[]}','[]',?)");
      archive.run(original, JSON.stringify({ format: 'forkwise-project', schemaVersion: 1, project: { id: original }, objects: [{ id: 's', kind: 'source', data: { rights: 'restricted' } }],
        materials: [{ id: 'missing-text', omission: '来源限制' }, { id: 'missing-copy', text: null, omission: '原文未随附' }],
        files: [{ id: 'limited', name: '受限报告.pdf', sourceId: 's', base64: null, omission: '来源权利限制，仅导出索引' }] }), '{}');
      archive.run('large', 'null', JSON.stringify({ data: 'x'.repeat(36 * 1024 * 1024) }));
    } finally { db.close(); }
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
    const history = await get('/' + original + '/history');
    const { dialog } = await openBackup(page);
    await dialog.getByRole('button', { name: '立即备份' }).click();
    const download = page.waitForEvent('download');
    await dialog.getByRole('button', { name: '另存加密文件' }).click();
    const external = join(root, 'backup.tar.age');
    await (await download).saveAs(external);
    await dialog.getByRole('button', { name: '从文件恢复' }).click();
    await dialog.getByLabel('加密备份文件').setInputFiles(external);
    await dialog.getByLabel('本次恢复密钥文件').setInputFiles(identity);
    await dialog.getByRole('button', { name: '校验备份', exact: true }).click();
    await dialog.getByRole('button', { name: '建立恢复副本' }).click();
    await dialog.getByRole('button', { name: '打开副本核对' }).click();
    const review = page.getByRole('dialog', { name: '恢复副本 · 只读' });
    const select = review.getByRole('combobox', { name: '研究', exact: true });
    const retrieve = review.getByRole('button', { name: '取回为新研究' });
    await select.selectOption('large');
    await expect(retrieve).toBeVisible({ timeout: 3000 });
    await retrieve.click();
    const preview = page.getByRole('dialog', { name: '取回为新研究' });
    await expect(preview.getByRole('alert')).toContainText('超过取回上限');
    await preview.getByRole('button', { name: '取消' }).click();
    await select.selectOption(original);
    // Another workspace tab adds a same-name project after the backup was validated.
    const other = 'same-name-other-id';
    const add = await page.request.post(server.origin + '/api/mapping/execute', {
      headers: { Origin: server.origin }, data: { type: 'project.create', commandId: crypto.randomUUID(), projectId: other,
        expected: null, payload: { name: '原研究', workspaceDirectory: { mode: 'existing', path: root } } },
    });
    expect(add.ok()).toBe(true);
    const before = await get('');
    const url = '**/review/retrieve/' + original;
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    await page.route(url, async route => {
      const response = await route.fetch();
      await hold;
      await route.fulfill({ response });
    }, { times: 1 });
    const started = page.waitForRequest(url);
    await retrieve.click();
    await started;
    await preview.getByRole('button', { name: '取消' }).click();
    release();
    await expect(review).toBeVisible();
    await retrieve.click();
    const name = preview.getByRole('textbox', { name: '新研究名称' });
    await expect(name).toHaveValue(/^原研究 \d{4}-\d{2}-\d{2}$/);
    const gaps = preview.getByRole('region', { name: '导入缺口' });
    await expect(gaps.getByRole('listitem').filter({ hasText: '受限报告.pdf' })).toHaveCount(1);
    await expect(gaps.getByRole('listitem').filter({ hasText: 'missing-text' })).toHaveText(/missing-text.*来源限制/, { timeout: 3000 });
    await expect(gaps.getByRole('listitem').filter({ hasText: 'missing-copy' })).toHaveText(/missing-copy.*原文未随附/);
    await expect(preview).toContainText('来源权利限制');
    await expect(preview).toContainText('48 MiB');
    await expect(preview).toContainText(original);
    await expect(preview).toContainText(other, { timeout: 3000 });
    await expect(preview).toContainText(before.find((item: { id: string }) => item.id === other).versionId);
    await expect(preview).not.toContainText('超限研究');
    await name.fill('超限研究');
    await expect(preview).toContainText('超限研究 · large');
    await expect(preview).toContainText(other);
    await name.fill('新名称');
    await expect(preview).not.toContainText('超限研究');
    if (process.env.FORKWISE_BACKUP_CAPTURE === '1') await page.screenshot({ path: testInfo.outputPath('retrieve.png') });
    await page.keyboard.press('Escape');
    await expect(review).toBeVisible();
    expect(await get('')).toEqual(before);
    await retrieve.click();
    const confirm = preview.getByRole('button', { name: '确认取回' });
    await name.fill('原研究');
    await confirm.click();
    await expect(preview.getByRole('alert')).toContainText('工作目录已绑定');
    const folder = join(root, 'home', 'Documents', '见岔', '独立研究');
    const copy = join(root, readdirSync(root).find(path => path.startsWith('forkwise-restored-'))!, 'workspace.sqlite');
    const digest = fingerprint(readFileSync(copy));
    await name.fill('独立研究');
    // Simulate a changed managed directory without modifying its database.
    const unregistered = join(copy, '..', 'extra');
    writeFileSync(unregistered, 'changed');
    await confirm.click();
    await expect(preview.getByRole('alert')).toContainText('已有恢复目录');
    rmSync(unregistered);
    expect(await get('')).toEqual(before);
    const faults = new Database(dbPath);
    try {
      faults.exec("CREATE TRIGGER fail_retrieval BEFORE INSERT ON mapping_receipts BEGIN SELECT RAISE(ABORT, 'fixture'); END");
      await confirm.click();
      await expect(preview.getByRole('alert')).toContainText('重试');
      expect(await get('')).toEqual(before);
      expect(existsSync(folder)).toBe(false);
      faults.exec('DROP TRIGGER fail_retrieval');
    } finally { faults.close(); }
    await page.route('**/review/retrieve/*', async route => {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort();
    }, { times: 1 });
    await confirm.click();
    await expect(preview.getByRole('alert')).toContainText('重试');
    await expect.poll(async () => (await get('')).length).toBe(4);
    const pending = await page.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.startsWith('forkwise:retrieve:')));
    expect(pending).toEqual([[expect.stringMatching(/^forkwise:retrieve:v1:[a-f0-9]{64}$/), expect.stringMatching(/^[a-f0-9-]{36}$/)]]);
    await name.fill('回执丢失后改名');
    await confirm.click();
    await expect(preview).toContainText('已取回');
    await expect(preview).toContainText('独立研究');
    await preview.getByRole('button', { name: '完成' }).click();
    await review.getByRole('button', { name: '返回原工作台' }).click();
    await expect(page.getByRole('group', { name: '项目列表' })).toContainText('独立研究');
    expect(await get('/' + original + '/history')).toEqual(history);
    expect(fingerprint(readFileSync(copy))).toBe(digest);
    expect(readdirSync(root).filter(path => path.endsWith('.zip') || path.startsWith('.forkwise-'))).toEqual([]);
    expect(readdirSync(folder)).toEqual([]);
    await stop(server, record);
    server = undefined;
    server = await start(directory, settings, record);
    await page.goto(server.url);
    await expect(page.getByRole('tab', { selected: true })).toBeVisible();
    const projects = await get('');
    expect(projects).toHaveLength(4);
    const target = projects.find((p: { name: string }) => p.name === '独立研究').id;
    const restored = await get('/' + target);
    expect(restored.cards[0].id).not.toBe(card.id);
    expect(await get('/' + target + '/history')).toMatchObject({ undo: [], redo: [] });
    const asset = restored.cards[0].attachments.items[0].assetId;
    expect(await (await page.request.get(server.origin + '/api/mapping/projects/' + target + '/assets/' + asset + '/content')).body()).toEqual(bytes);
    const nav = page.getByRole('button', { name: '项目导航', exact: true });
    if (await nav.getAttribute('aria-expanded') !== 'true') await nav.click();
    await page.getByRole('group', { name: '项目列表' }).getByRole('button', { name: /独立研究/ }).click();
    await expect(page.getByRole('tab', { selected: true })).toHaveAttribute('data-project-id', target);
    await place(page, '只写入新研究', 850, 450);
    await expect.poll(async () => (await get('/' + target)).cards.length).toBe(2);
    expect(await get('/' + original + '/history')).toEqual(history);

    // Bring the same exported file into a different installation with its own
    // same-name project. Neither installation may resolve a project by name.
    await stop(server, record);
    server = undefined;
    const sentinel = join(root, 'unrelated.txt');
    writeFileSync(sentinel, '保留原件');
    const protectedFiles = [dbPath, copy, external, sentinel];
    const beforeTransfer = protectedFiles.map(path => fingerprint(readFileSync(path)));
    const destination = join(root, 'second', 'work');
    server = await start(destination, { PATH: ageDirectory }, record);
    await page.goto(server.url);
    await createTestProject(page, '原研究');
    await place(page, '本机保留的卡片', 375, 250);
    const [local] = await get('');
    expect(local.id).not.toBe(original);
    const localState = await get('/' + local.id);
    const localHistory = await get('/' + local.id + '/history');
    const navigation = page.getByRole('button', { name: '项目导航', exact: true });
    if (await navigation.getAttribute('aria-expanded') !== 'true') await navigation.click();
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await dialog.getByRole('button', { name: '备份与恢复', exact: true }).click();
    await expect(dialog).toContainText('暂无成功备份记录');
    await dialog.getByRole('button', { name: '外观', exact: true }).click();
    await dialog.getByRole('searchbox').fill('恢复');
    await dialog.getByRole('button', { name: /备份与恢复.*工作台/ }).click();
    await expect(dialog.getByRole('button', { name: '备份与恢复', exact: true })).toHaveAttribute('aria-current', 'page');
    await dialog.getByRole('button', { name: '从文件恢复' }).click();
    await dialog.getByLabel('加密备份文件').setInputFiles(external);
    await dialog.getByLabel('本次恢复密钥文件').setInputFiles(identity);
    for (const action of ['校验备份', '建立恢复副本', '打开副本核对'])
      await dialog.getByRole('button', { name: action, exact: true }).click();
    await select.selectOption(original);
    await retrieve.click();
    for (const value of [original, local.id, local.versionId, '受限报告.pdf']) await expect(preview).toContainText(value);
    await name.fill('从另一工作台取回');
    if (process.env.FORKWISE_BACKUP_CAPTURE) await page.screenshot({ path: testInfo.outputPath('transfer.png') });
    await confirm.click();
    await expect(preview).toContainText('已取回');
    await preview.getByRole('button', { name: '完成' }).click();
    await review.getByRole('button', { name: '返回原工作台' }).click();
    const result = await get('');
    expect(result).toHaveLength(2);
    expect(result).toContainEqual(local);
    expect(await get('/' + local.id)).toEqual(localState);
    expect(await get('/' + local.id + '/history')).toEqual(localHistory);
    const incoming = result.find((item: { name: string }) => item.name === '从另一工作台取回');
    expect([original, local.id, target]).not.toContain(incoming.id);
    expect(await get('/' + incoming.id + '/history')).toMatchObject({ undo: [], redo: [] });
    const [imported] = (await get('/' + incoming.id)).cards;
    expect(imported.title).toBe(card.title);
    const content = await page.request.get(server.origin + '/api/mapping/projects/' + incoming.id + '/assets/' + imported.attachments.items[0].assetId + '/content');
    expect(fingerprint(await content.body())).toBe(fingerprint(bytes));
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes('AGE-SECRET-KEY-'))).toBe(false);
    expect(readdirSync(join(root, 'second')).filter(path => path.endsWith('.zip') || path.startsWith('.forkwise-'))).toEqual([]);
    await stop(server, record);
    server = undefined;
    expect(protectedFiles.map(path => fingerprint(readFileSync(path)))).toEqual(beforeTransfer);
    record({ event: 'transfer-verified', original, local: local.id, version: local.versionId, incoming: incoming.id,
      attachment: fingerprint(bytes), protectedFiles: beforeTransfer });
  } finally {
    if (server) await stop(server, record);
    rmSync(root, { recursive: true });
    expect(existsSync(root)).toBe(false);
    record({ event: 'directory-reclaimed' });
  }
});

test('空白新装确认启用：取消、待处理输入、其他端口和写入、自动重开及重启', async ({ page }, testInfo) => {
  test.skip(!ageDirectory, '需要隔离的 age 和 age-keygen');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forkwise-activate-')));
  const evidence = process.env.FORKWISE_ISSUE10_RESOURCE_LOG;
  const record: RecordResource = event => {
    if (evidence) appendFileSync(evidence, JSON.stringify({ at: new Date().toISOString(), fixturePID: process.pid, fixturePPID: process.ppid, directory: root, ...event }) + '\n');
  };
  record({ event: 'allocate-directory' });
  let server: Awaited<ReturnType<typeof start>> | undefined;
  try {
    const identity = join(root, 'key');
    const keygen = join(ageDirectory!, 'age-keygen');
    execFileSync(keygen, ['-pq=false', '-o', identity], { env: {}, stdio: 'pipe' });
    const settings = { PATH: ageDirectory };
    server = await start(join(root, 'old', 'source'), { ...settings,
      FORKWISE_BACKUP_RECIPIENT: execFileSync(keygen, ['-y', identity], { env: {}, encoding: 'utf8' }).trim() }, record);
    await page.goto(server.url);
    await createTestProject(page, '来自旧档');
    await place(page, '备份中保留的卡片', 375, 250);
    const projects = async () => (await page.request.get(server!.origin + '/api/mapping/projects')).json();
    const original = await projects();
    const source = await openBackup(page);
    await source.dialog.getByRole('button', { name: '立即备份' }).click();
    const download = page.waitForEvent('download');
    await source.dialog.getByRole('button', { name: '另存加密文件' }).click();
    const external = join(root, 'backup.tar.age');
    await (await download).saveAs(external);
    await stop(server, record);
    server = undefined;
    const open = async (directory: string, extra: NodeJS.ProcessEnv = {}) => {
      server = await start(directory, { ...settings, ...extra }, record);
      await page.goto(server.url);
      const { dialog } = await openBackup(page);
      await dialog.getByRole('button', { name: '从文件恢复' }).click();
      await dialog.getByLabel('加密备份文件').setInputFiles(external);
      await dialog.getByLabel('本次恢复密钥文件').setInputFiles(identity);
      await dialog.getByRole('button', { name: '校验备份', exact: true }).click();
      await dialog.getByRole('button', { name: '建立恢复副本' }).click();
      await dialog.getByRole('button', { name: '打开副本核对' }).click();
    };
    const compare = page.getByRole('button', { name: '切换整个工作台' });
    const diff = page.getByRole('dialog', { name: '切换整个工作台' });
    const keep = diff.getByRole('button', { name: '保留当前工作台' });
    const activation = diff.getByRole('button', { name: '确认启用此备份' });
    await open(join(root, 'old', 'source'));
    await compare.click();
    await expect(diff).toContainText('同一研究回到备份时的版本');
    await expect(activation).toHaveCount(0);
    await expect(diff.getByRole('button', { name: '备份当前并切换' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(diff).toHaveCount(0);
    await page.getByRole('button', { name: '返回原工作台' }).click();
    await stop(server!, record);
    server = undefined;

    const first = join(root, 'first');
    await open(first);
    await compare.click();
    await expect(keep).toBeFocused();
    await expect(diff).toContainText('来自旧档');
    await expect(diff).toContainText('research.sqlite');
    await expect(activation).toBeEnabled({ timeout: 3000 });
    await keep.click();
    expect(await projects()).toEqual([]);
    await page.evaluate(() => sessionStorage.setItem('forkwise:retrieve:v1:test', 'unknown'));
    await compare.click();
    await expect(diff.getByRole('alert')).toContainText('未确认');
    await expect(activation).toBeDisabled();
    await keep.click();
    await page.evaluate(() => sessionStorage.removeItem('forkwise:retrieve:v1:test'));
    const other = await page.context().newPage();
    await other.goto(server!.origin);
    await other.getByRole('button', { name: '新建研究', exact: true }).click();
    await other.getByRole('textbox', { name: '项目名称' }).fill('未提交的新建名');
    await compare.click();
    await activation.click();
    await expect(diff.getByRole('alert')).toContainText('标签页');
    await expect(other.getByRole('textbox', { name: '项目名称' })).toHaveValue('未提交的新建名');
    await keep.click();
    await compare.click();
    await expect(activation).toBeEnabled();
    await other.getByRole('button', { name: '创建', exact: true }).click();
    await expect(other.getByRole('tab', { selected: true })).toContainText('未提交的新建名');
    await other.close();
    const changed = page.waitForResponse(response => response.url().endsWith('/review/activate'));
    await activation.click();
    expect((await changed).status()).toBe(409);
    record({ event: 'cross-page', status: 409 });
    await expect(diff.getByRole('alert')).toContainText('变化');
    await keep.click();
    await compare.click();
    await expect(diff).toContainText('未提交的新建名');
    await expect(activation).toHaveCount(0);
    await expect(diff).toContainText('完成首次密钥设置');
    await expect(diff.getByRole('button', { name: '备份当前并切换' })).toBeDisabled();
    await keep.click();
    await page.getByRole('button', { name: '返回原工作台' }).click();
    await stop(server!, record);
    server = undefined;
    // Each host owns a separate managed copy beside its data directory.
    // Hold an uncoordinated reader on the original WAL. The host must
    // refuse to replace that database and bring back the usable original.
    const held = join(root, 'held', 'fresh');
    await open(held);
    const reader = new Database(join(held, 'workspace.sqlite'));
    try {
      reader.exec('BEGIN; SELECT * FROM mapping_projects');
      await compare.click();
      await activation.click();
      await expect(page.getByText(/已恢复原工作台/)).toBeVisible();
      expect(await projects()).toEqual([]);
      await expect(page.getByText(/正在使用的备份时间/)).toHaveCount(0);
    } finally { reader.close(); }
    await stop(server!, record);
    server = undefined;

    // A fixture-only Node preload exits immediately after moving the original.
    // Restart the unmodified production entrypoint without the preload.
    const interrupted = join(root, 'interrupted', 'fresh');
    const fault = `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const rename = fs.renameSync;
      fs.renameSync = (from, to) => {
        rename(from, to);
        if (from === process.env.FORKWISE_DATA_DIR + '/workspace.sqlite' && to.endsWith('/original')) process.exit(0);
      };
      syncBuiltinESMExports();`;
    await open(interrupted, { NODE_OPTIONS: '--import=data:text/javascript;base64,' + Buffer.from(fault).toString('base64') });
    await compare.click();
    const exited = once(server!.child, 'exit');
    await activation.click();
    expect(await exited).toEqual([0, null]);
    expect(existsSync(join(interrupted, 'workspace.sqlite'))).toBe(false);
    await stop(server!, record);
    server = undefined;
    server = await start(interrupted, settings, record);
    await page.goto(server.url);
    await expect(page.getByText(/已恢复原工作台/)).toBeVisible();
    expect(await projects()).toEqual([]);
    await createTestProject(page, '中断回原后可写');
    await stop(server, record);
    server = undefined;
    record({ event: 'rollback-verified', WAL: true, interruptedAfterOriginalRename: true });

    const localKey = join(root, 'local-key');
    execFileSync(keygen, ['-pq=false', '-o', localKey], { env: {}, stdio: 'pipe' });
    const recipient = execFileSync(keygen, ['-y', localKey], { env: {}, encoding: 'utf8' }).trim();
    await open(join(root, 'configured', 'fresh'), { FORKWISE_BACKUP_RECIPIENT: recipient });
    await compare.click();
    await activation.click();
    await expect(page.getByText(/正在使用的备份时间/)).toBeVisible();
    const configured = await openBackup(page);
    await configured.dialog.getByRole('button', { name: '立即备份' }).click();
    const encrypted = page.waitForEvent('download');
    await configured.dialog.getByRole('button', { name: '另存加密文件' }).click();
    const after = join(root, 'local.tar.age');
    await (await encrypted).saveAs(after);
    expect(execFileSync(join(ageDirectory!, 'age'), ['-d','-i',localKey,after], { env: {}, stdio: 'pipe' }).length).toBeGreaterThan(0);
    expect(() => execFileSync(join(ageDirectory!, 'age'), ['-d','-i',identity,after], { env: {}, stdio: 'pipe' })).toThrow();
    await stop(server!, record);
    server = undefined;
    record({ event: 'local-recipient-verified' });

    const fresh = join(root, 'host', 'fresh');
    await open(fresh);
    await compare.click();
    const second = await start(fresh, settings, record);
    try {
      await activation.click();
      await expect(diff.getByRole('alert')).toContainText('占用');
      await keep.click();
    } finally { await stop(second, record); }
    await compare.click();
    await expect(activation).toBeEnabled();
    if (process.env.FORKWISE_BACKUP_CAPTURE === '1') await page.screenshot({ path: testInfo.outputPath('difference.png') });
    const oldToken = new URLSearchParams(new URL(server!.url).hash.slice(1)).get('token');
    await activation.click();
    await expect(page.getByText(/正在使用的备份时间/)).toBeVisible();
    await expect(page.getByRole('tab', { selected: true })).toContainText('来自旧档');
    expect(await projects()).toEqual(original);
    expect((await page.request.get(server!.origin + '/api/mapping/projects', { headers: { Authorization: 'Bearer ' + oldToken } })).status()).toBe(401);
    expect((await page.request.post(server!.origin + '/api/mapping/execute', { headers: { Origin: server!.origin }, data: {} })).status()).toBe(401);
    expect((await (await page.request.get(server!.origin + endpoint)).json()).needsKey).toBe(true);
    const db = new Database(join(fresh, 'workspace.sqlite'), { readonly: true });
    try { expect(db.prepare('SELECT * FROM mapping_project_directories').all()).toEqual([]); } finally { db.close(); }
    await place(page, '恢复后的新卡片', 770, 390);
    await stop(server!, record);
    server = undefined;
    server = await start(fresh, settings, record);
    await page.goto(server.url);
    await expect(page.getByText(/正在使用的备份时间/)).toBeVisible();
    const restored = await (await page.request.get(server.origin + '/api/mapping/projects/' + original[0].id)).json();
    expect(restored.cards).toHaveLength(2);
    record({ event: 'activation-verified', originalProjects: original.length, cardsAfterRestart: restored.cards.length });
  } finally {
    if (server) await stop(server, record);
    rmSync(root, { recursive: true });
    expect(existsSync(root)).toBe(false);
    record({ event: 'directory-reclaimed' });
  }
});

test('保护切换与切回：跨页差异更新、同号研究、重启、原件和历史', async ({ browser, page }, testInfo) => {
  test.skip(!ageDirectory, '需要隔离的 age 和 age-keygen');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forkwise-switch-')));
  const evidence = process.env.FORKWISE_ISSUE10_RESOURCE_LOG;
  const record: RecordResource = event => {
    if (evidence) appendFileSync(evidence, JSON.stringify({ at: new Date().toISOString(), fixturePID: process.pid, fixturePPID: process.ppid, directory: root, ...event }) + '\n');
  };
  record({ event: 'allocate-directory' });
  let server: Awaited<ReturnType<typeof start>> | undefined;
  try {
    const identity = join(root, 'key');
    const wrong = join(root, 'other');
    const keygen = join(ageDirectory!, 'age-keygen');
    for (const path of [identity, wrong]) execFileSync(keygen, ['-pq=false', '-o', path], { env: {}, stdio: 'pipe' });
    const settings = { PATH: ageDirectory, FORKWISE_BACKUP_RECIPIENT: execFileSync(keygen, ['-y', identity], { env: {}, encoding: 'utf8' }).trim() };
    const directory = join(root, 'work');
    server = await start(directory, settings, record);
    const originalToken = new URL(server.url).hash.slice(1);
    await page.goto(server.url);
    await createTestProject(page, '同一研究');
    await place(page, '已保存', 375, 250);
    const get = async (path: string) => (await page.request.get(server!.origin + '/api/mapping/projects' + path)).json();
    const id = (await get(''))[0].id;
    const card = (await get('/' + id)).cards[0];
    const bytes = Buffer.from('切换前后原件一致');
    const execute = async (target: Page, command: object) => {
      const response = await target.request.post(server!.origin + '/api/mapping/execute', {
        headers: { Origin: server!.origin }, data: { commandId: crypto.randomUUID(), projectId: id, expected: null, ...command },
      });
      expect(response.ok(), await response.text()).toBe(true);
    };
    await execute(page, { type: 'asset.save', payload: { id: 'original', kind: 'file', name: '原件.txt', mime: 'text/plain', base64: bytes.toString('base64') } });
    await execute(page, { type: 'card.attachment.add', expected: { attachments: null }, payload: { id: card.id, assetId: 'original', name: '原件.txt' } });
    // Let the canvas measure the newly attached file before capturing the revision.
    const layout = page.waitForResponse(response => response.url().endsWith('/mapping/execute') &&
      response.request().postDataJSON().type === 'card.layout');
    await page.reload();
    expect((await layout).ok()).toBe(true);
    const history = () => get('/' + id + '/history');
    const { dialog } = await openBackup(page);
    await dialog.getByLabel('新备份保留期').selectOption('7');
    await dialog.getByRole('button', { name: '立即备份' }).click();
    await dialog.getByRole('button', { name: '开启每日自动备份' }).click();
    const originalHistory = await history();
    await dialog.getByRole('button', { name: '查看与校验' }).click();
    const compare = async () => {
      await dialog.getByLabel('本次恢复密钥文件').setInputFiles(identity);
      for (const name of ['校验备份', '建立恢复副本', '打开副本核对', '切换整个工作台'])
        await page.getByRole('button', { name, exact: true }).click();
    };
    const secondProfile = await browser.newContext();
    const oldPage = await secondProfile.newPage();
    await oldPage.goto(server.url);
    await expect(oldPage.getByRole('tab', { selected: true })).toBeVisible();
    await compare();
    const diff = page.getByRole('dialog', { name: '切换整个工作台' });
    const key = diff.getByLabel('当前工作台恢复密钥文件');
    const protect = diff.getByRole('button', { name: '备份当前并切换' });
    await expect(diff.getByRole('button', { name: '保留当前工作台' })).toBeFocused();
    await expect(protect).toBeDisabled();
    await key.setInputFiles(wrong);
    await protect.click();
    await expect(diff.getByRole('alert')).toContainText('不匹配');
    const other = await page.context().newPage();
    await other.goto(server.origin);
    await expect(other.getByRole('tab', { selected: true })).toBeVisible();
    await place(other, '同号中的新卡', 750, 390);
    await execute(other, { type: 'project.create', projectId: 'other', payload: { name: '当前独有的新研究', workspaceDirectory: { mode: 'default' } } });
    const newer = await history();
    await key.setInputFiles(identity);
    await protect.click();
    await expect(diff.getByRole('alert')).toContainText('变化');
    await expect(diff).toContainText('当前独有的新研究');
    await expect(protect).toBeDisabled();
    await key.setInputFiles(identity);
    if (process.env.FORKWISE_BACKUP_CAPTURE) await page.screenshot({ path: testInfo.outputPath('protect.png') });
    await protect.click();
    const view = page.getByRole('button', { name: '查看切换前备份' });
    await expect(view).toBeVisible();
    await expect(other.getByText(/入口已变化/)).toBeVisible();
    await other.close();
    const verify = async (expected: unknown) => {
      expect(await history()).toEqual(expected);
      expect(await (await page.request.get(server!.origin + '/api/mapping/projects/' + id + '/assets/original/content')).body()).toEqual(bytes);
      const state = await (await page.request.get(server!.origin + endpoint)).json();
      expect(state).toMatchObject({ automatic: true, retentionDays: 7, needsKey: false });
      expect(state.records[0]).toMatchObject({ kind: 'pre-switch', verified: true });
      return state.records[0].id;
    };
    const first = await verify(originalHistory);
    expect(await get('')).toHaveLength(1);
    const token = new URLSearchParams(originalToken).get('token');
    expect((await page.request.get(server.origin + '/api/mapping/projects', { headers: { Authorization: 'Bearer ' + token } })).status()).toBe(401);
    // A second profile can keep a previous document alive after a new
    // tab there has adopted this batch. Late journals belong to the old page.
    const fresh = await secondProfile.newPage();
    await fresh.goto(JSON.parse(readFileSync(join(directory, 'local-access.json'), 'utf8')).url);
    await expect(fresh.getByRole('tab', { selected: true })).toBeVisible();
    const late = await oldPage.evaluate(({ projectId, cardId, expected }) => {
      const value = { titleColor: '#f7e9bd', showPreview: false };
      const original = {
        ['forkwise.paste-pending.v1:' + projectId]: { schema: 1, projectId, command: {
          projectId, type: 'canvas.paste', commandId: 'late-paste', expected: null, payload: {
            translation: { x: 0, y: 0 }, connectors: [], objects: [{ kind: 'card', copyId: 'late-card', stack: 1,
              title: '迟到粘贴', blocks: [{ id: 't', type: 'text', text: '旧工作台' }], tagIds: null, appearance: null,
              pose: { x: 10, y: 20, width: 280, height: 160 }, heightPolicy: { manualHeight: 160, necessaryHeight: 64, previewFloor: 120 } }],
          } } },
        'forkwise:recovery:v1:late': { schema: 1, projectId, cardId, pending: null, closed: [],
          drafts: [{ projectId, cardId, expected, field: 'title', value: '旧草稿', generation: 1 }] },
        'forkwise-appearance-recovery-v1': [{ projectId, cardId, value, generation: 1, submitted: 1, expected: null,
          command: { projectId, type: 'card.appearance', commandId: 'late-style', expected: null, payload: { id: cardId, ...value } } }],
      };
      for (const [key, entry] of Object.entries(original)) localStorage.setItem(key, JSON.stringify(entry));
      return original;
    }, { projectId: id, cardId: card.id, expected: card.versionId });
    const replay: string[] = [];
    fresh.on('request', request => {
      if (request.url().endsWith('/mapping/execute')) replay.push(request.postDataJSON().commandId);
    });
    await fresh.reload();
    await expect(fresh.getByRole('tab', { selected: true })).toBeVisible();
    await openBackup(fresh);
    expect(replay).not.toContain('late-paste');
    expect(replay).not.toContain('late-style');
    expect(await fresh.evaluate(keys => Object.fromEntries(keys.map(key => [key, JSON.parse(localStorage.getItem(key)!)])), Object.keys(late))).toEqual(late);
    expect(await history()).toEqual(originalHistory);
    await secondProfile.close();
    const stale = await page.context().newPage();
    await stale.addInitScript(() => localStorage.setItem('forkwise.paste-pending.v1:test', 'pending'));
    await stale.addInitScript(() => localStorage.removeItem('forkwise.generation'));
    await stale.goto(server.origin);
    await expect(stale.getByText(/旧工作台待处理/)).toBeVisible();
    await stale.close();
    await stop(server, record);
    server = undefined;
    server = await start(directory, settings, record);
    await page.goto(server.url);
    await view.click();
    await expect(dialog.getByText(/已选本机备份/)).toContainText(first);
    // The document belongs to B. An older A tab can still leave legacy
    // records at this origin. They cannot strand B on reentry after switching.
    await page.evaluate(entries => {
      for (const [key, entry] of Object.entries(entries)) localStorage.setItem(key, JSON.stringify(entry));
    }, late);
    await compare();
    await expect(protect).toBeDisabled();
    await key.setInputFiles(identity);
    await protect.click();
    await expect(view).not.toHaveAttribute('data-protection', first);
    await expect(view).toBeVisible();
    expect(await verify(newer)).not.toBe(first);
    expect(await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, JSON.parse(localStorage.getItem(key)!)])), Object.keys(late))).toEqual(late);
    expect(await get('')).toHaveLength(2);
    for (const width of [1360, 760]) {
      await page.setViewportSize({ width, height: 900 });
      for (const selector of ['.canvas-zoom-tools', '.canvas-quick-tools', '.canvas-tool-dock']) {
        const controls = page.locator(selector);
        await expect(controls).toBeVisible();
        const notice = await page.locator('.activation-notice').boundingBox();
        expect(notice!.y + notice!.height, width + ' ' + selector).toBeLessThan((await controls.boundingBox())!.y);
      }
      if (process.env.FORKWISE_BACKUP_CAPTURE) await page.screenshot({ path: testInfo.outputPath('switched-back-' + width + '.png') });
    }
    record({ event: 'switch-back-verified', sameId: true, originalBytes: bytes.length, history: [originalHistory.undo.length, newer.undo.length] });
  } finally {
    if (server) await stop(server, record);
    rmSync(root, { recursive: true });
    expect(existsSync(root)).toBe(false);
    record({ event: 'directory-reclaimed' });
  }
});

test('设置联验：同一工作台换肤、画图、读写、引用、跨研究核对与单项取回', async ({ page }, testInfo) => {
  test.skip(!ageDirectory, '需要隔离的 age 和 age-keygen');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forkwise-settings-')));
  const evidence = process.env.FORKWISE_ISSUE10_RESOURCE_LOG;
  const record: RecordResource = event => {
    if (evidence) appendFileSync(evidence, JSON.stringify({ at: new Date().toISOString(), fixturePID: process.pid, fixturePPID: process.ppid, directory: root, ...event }) + '\n');
  };
  record({ event: 'allocate-directory' });
  let server: Awaited<ReturnType<typeof start>> | undefined;
  try {
    server = await start(join(root, 'source'), { PATH: ageDirectory, TMPDIR: root }, record);
    const { origin, url } = server;
    const projects = origin + '/api/mapping/projects';
    const state = async (id: string): Promise<ProjectState> => (await page.request.get(projects + '/' + id)).json();
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const settings = page.locator('.workspace-settings');
    const close = settings.locator('header > button');
    const logo = button('项目导航');
    const current = page.getByRole('tab', { selected: true });
    const html = page.locator('html');
    const pose = () => page.locator('.react-flow__viewport').evaluate(el => getComputedStyle(el).transform);
    const resize = (width: number) => page.setViewportSize({ width, height: 900 });
    const turns: string[] = [];
    await page.route('**/api/agent-chat/status*', route => route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
    await page.route('**/api/agent-chat/**/turns*', route => {
      if (route.request().method() === 'GET') return route.continue();
      turns.push(route.request().method());
      return route.abort();
    });
    await resize(1620);
    await page.goto(url);
    await createTestProject(page, '研究甲');
    const first = (await current.getAttribute('data-project-id'))!;
    await place(page, '甲起点', 390, 240);
    await place(page, '甲邻卡', 860, 240);
    const cards = (await state(first)).cards;
    const item = (name: string) => cards.find(card => card.title === name)!.item.id;
    const link = await page.request.post(origin + '/api/mapping/execute', {
      headers: { Origin: origin }, data: { commandId: crypto.randomUUID(), projectId: first, type: 'connector.create', expected: null,
        payload: { id: 'link', start: { kind: 'bound', itemId: item('甲起点'), side: 'right' },
          end: { kind: 'bound', itemId: item('甲邻卡'), side: 'left' } } },
    });
    expect(link.ok(), await link.text()).toBe(true);
    await page.reload();
    await expect(page.locator('.canvas-connector')).toBeVisible();
    const initial = await pose();
    await button('放大').click();
    await expect.poll(pose).not.toBe(initial);
    const zoomed = await pose();
    await logo.click();
    await button('设置').click();
    await settings.getByRole('button', { name: '外观', exact: true }).click();
    await settings.locator('[data-mode=system]').click();
    for (const theme of ['pine', 'apricot', 'mist']) {
      await settings.locator('[data-skin=' + theme + ']').click();
      await expect(html).toHaveAttribute('data-theme', theme);
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        await expect(html).toHaveAttribute('data-color-scheme', colorScheme);
      }
    }
    await settings.getByRole('switch', { name: '工具提示' }).click();
    const search = settings.locator('nav input');
    await search.fill('字号');
    const results = settings.locator('nav button');
    await expect(results).toHaveText([/正文字号.*阅读排版/, /代码字号.*代码块/]);
    await results.last().click();
    const code = settings.getByLabel('代码字号');
    await expect(code).toBeFocused();
    await expect(code).toBeInViewport();
    await expect(settings.locator('.setting-match')).toContainText('代码字号');
    await expect(code).toHaveValue('14');
    await expect(settings.getByLabel('正文字号')).toHaveValue('16');
    await code.selectOption('18');
    await close.click();
    await logo.click();
    const menu = await openExportMenu(page);
    const download = page.waitForEvent('download');
    await menu.getByRole('menuitem', { name: '仅本次下载浅色版（PNG）' }).click();
    const image = await loadImage(await (await download).path());
    const ctx = createCanvas(image.width, image.height).getContext('2d');
    ctx.drawImage(image, 0, 0);
    expect([...ctx.getImageData(4, 4, 1, 1).data]).toEqual([238, 243, 249, 255]);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await button('甲起点').click();
    await button('切换到写字板').click();
    await expect(button('卡片列表')).toBeVisible();
    await expect(button('卡片列表')).not.toHaveAttribute('title');
    await page.locator('.paragraph-editor').fill('甲的研究正文');
    await expect.poll(async () => (await state(first)).cards.find(c => c.title === '甲起点')!.body.blocks[0]!.text).toBe('甲的研究正文');
    const saved = await state(first);
    await button('Aa').click();
    await page.getByLabel('正文字号').selectOption('20');
    await button('写字板设置').click();
    await button('恢复本页默认值').click();
    const reset = settings.locator('.page-reset dialog');
    await expect(reset.locator('tbody tr')).toHaveCount(2);
    await expect(reset).toContainText(/20 px.*16 px/);
    await expect(reset).toContainText(/18 px.*14 px/);
    await button('确认恢复').click();
    await expect(button('恢复本页默认值')).toBeDisabled();
    await close.click();
    await button('返回画布').click();
    expect(await pose()).toBe(zoomed);
    let reloaded = '';
    for (const reopen of [false, true]) {
      if (reopen) {
        await page.reload();
        await expect(button('甲起点')).toBeVisible();
        reloaded = await pose();
      }
      await logo.click();
      await button('偏好设置').click();
      await expect(settings.locator('[data-skin=mist]')).toHaveAttribute('aria-pressed', 'true');
      await expect(settings.locator('[data-mode=system]')).toHaveAttribute('aria-pressed', 'true');
      await expect(settings.getByRole('switch', { name: '工具提示' })).not.toBeChecked();
      await expect(html).toHaveAttribute('data-color-scheme', 'dark');
      await close.click();
      await logo.click();
      expect(await state(first)).toEqual(saved);
      expect(await pose()).toBe(reopen ? reloaded : zoomed);
    }
    await button('甲起点').click();
    await button('切换到写字板').click();
    await expect(page.locator('.paragraph-editor')).toHaveCSS('font-size', '16px');
    await button('与画布并排').click();
    await button('Codex 对话').click();
    await button('新建对话').click();
    const draft = page.getByRole('textbox', { name: '消息' });
    await draft.fill('甲专属草稿');
    await button('相连 1 张').click();
    await page.getByRole('navigation', { name: '相连卡片' }).getByRole('button', { name: '甲邻卡', exact: true }).click();
    await expect(page.locator('.board-title')).toHaveText('甲邻卡');
    await button('引用画布卡片').click();
    await page.getByRole('option', { name: /甲邻卡.*正在读/ }).click();
    await expect(draft).toHaveText('甲专属草稿甲邻卡');
    await draft.press('End');
    await resize(799);
    await expect(draft).toBeFocused();
    await expect(page.getByRole('main')).toBeHidden();
    await resize(1620);
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.locator('.board-title')).toHaveText('甲邻卡');
    await expect(draft).toHaveText('甲专属草稿甲邻卡');
    if (process.env.FORKWISE_BACKUP_CAPTURE) await page.screenshot({ path: testInfo.outputPath('columns.png') });
    await createTestProject(page, '研究乙');
    const second = (await current.getAttribute('data-project-id'))!;
    expect(second).not.toBe(first);
    await expect(page.getByText('甲专属草稿', { exact: false })).toHaveCount(0);
    await expect(html).toHaveAttribute('data-theme', 'mist');
    await button('新建对话').click();
    await expect(draft).toHaveText('');
    await draft.fill('乙独立草稿');
    await button('关闭对话面板').click();
    await place(page, '乙独立卡', 380, 260);
    await expect.poll(async () => (await state(second)).cards[0]!.item.heightPolicy?.necessaryHeight).toBeGreaterThan(0);
    const other = await state(second);
    await selectProject(page, first);
    await expect(button('甲起点')).toBeVisible();
    await selectProject(page, second);
    await expect(button('乙独立卡')).toBeVisible();
    const { dialog } = await openBackup(page);
    await dialog.getByRole('button', { name: '立即备份' }).click();
    const recovery = page.waitForEvent('download');
    await dialog.getByRole('button', { name: '保存恢复密钥' }).click();
    const key = join(root, 'key.txt');
    await (await recovery).saveAs(key);
    await dialog.getByLabel('选择刚保存的恢复密钥').setInputFiles(key);
    await dialog.getByRole('button', { name: '创建加密备份' }).click();
    const encrypted = page.waitForEvent('download');
    await dialog.getByRole('button', { name: '另存加密文件' }).click();
    const external = join(root, 'backup.tar.age');
    await (await encrypted).saveAs(external);
    await dialog.getByRole('button', { name: '从文件恢复' }).click();
    await dialog.getByLabel('加密备份文件').setInputFiles(external);
    await dialog.getByLabel('本次恢复密钥文件').setInputFiles(key);
    await dialog.getByRole('button', { name: '校验备份', exact: true }).click();
    await dialog.getByRole('button', { name: '建立恢复副本' }).click();
    await dialog.getByRole('button', { name: '打开副本核对' }).click();
    const review = page.getByRole('dialog', { name: '恢复副本 · 只读' });
    const choose = review.getByRole('combobox', { name: '研究', exact: true });
    await choose.selectOption(second);
    await expect(review.locator('.review-card')).toHaveCount(1);
    await choose.selectOption(first);
    await expect(review.locator('.review-card')).toHaveCount(2);
    await review.getByRole('button', { name: '甲起点', exact: true }).first().click();
    await expect(review.locator('.review-body')).toHaveText('甲的研究正文');
    await expect(review.locator('[contenteditable=true], input, textarea')).toHaveCount(0);
    await page.keyboard.press('Delete');
    await review.getByRole('button', { name: '取回为新研究' }).click();
    const preview = page.getByRole('dialog', { name: '取回为新研究' });
    await preview.getByRole('textbox', { name: '新研究名称' }).fill('单独取回甲');
    await preview.getByRole('button', { name: '确认取回' }).click();
    await expect(preview).toContainText('已取回');
    await preview.getByRole('button', { name: '完成' }).click();
    await review.getByRole('button', { name: '返回原工作台' }).click();
    const list = await (await page.request.get(projects)).json();
    expect(list).toHaveLength(3);
    const retrieved = list.find((project: { name: string }) => project.name === '单独取回甲').id;
    expect([first, second]).not.toContain(retrieved);
    const copy = await state(retrieved);
    expect(copy.cards.map(c => c.title).sort()).toEqual(['甲起点', '甲邻卡']);
    expect(copy.cards.find(c => c.title === '甲起点')!.body.blocks[0]!.text).toBe('甲的研究正文');
    expect(copy.connectors).toHaveLength(1);
    expect(await state(first)).toEqual(saved);
    expect(await state(second)).toEqual(other);
    expect(turns).toEqual([]);
    record({ event: 'settings-verified', first, second, retrieved, initial, zoomed, reloaded, png: [image.width, image.height] });
  } finally {
    if (server) await stop(server, record);
    rmSync(root, { recursive: true });
    expect(existsSync(root)).toBe(false);
    record({ event: 'directory-reclaimed' });
  }
});

test.describe('恢复副本触控', () => {
  test.use({ hasTouch: true, viewport: { width: 1440, height: 900 } });
  test('初次适应不放大，缩小后触控与鼠标手动适应一致且只读', async ({ page }) => {
    test.skip(!ageDirectory, '需要隔离的 age 和 age-keygen');
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'forkwise-review-zoom-')));
    const evidence = process.env.FORKWISE_ISSUE10_RESOURCE_LOG;
    const record: RecordResource = event => {
      if (evidence) appendFileSync(evidence, JSON.stringify({ at: new Date().toISOString(), fixturePID: process.pid, directory: root, ...event }) + '\n');
    };
    record({ event: 'allocate-directory' });
    let server: Awaited<ReturnType<typeof start>> | undefined;
    try {
      server = await start(join(root, 'source'), { PATH: ageDirectory }, record);
      await page.goto(server.url);
      await createTestProject(page);
      await place(page, '甲起点', 390, 240);
      const { dialog } = await openBackup(page);
      await dialog.getByRole('button', { name: '立即备份' }).click();
      const download = page.waitForEvent('download');
      await dialog.getByRole('button', { name: '保存恢复密钥' }).click();
      const key = join(root, 'key.txt');
      await (await download).saveAs(key);
      await dialog.getByLabel('选择刚保存的恢复密钥').setInputFiles(key);
      await dialog.getByRole('button', { name: '创建加密备份' }).click();
      await dialog.getByRole('button', { name: '查看与校验' }).click();
      await dialog.getByLabel('本次恢复密钥文件').setInputFiles(key);
      for (const name of ['校验备份', '建立恢复副本', '打开副本核对'])
        await dialog.getByRole('button', { name, exact: true }).click();
      const review = page.locator('.workspace-restore[open]');
      await review.locator('.review-card').click();
      const view = review.locator('.react-flow__viewport');
      const scale = () => view.evaluate(el => new DOMMatrixReadOnly(getComputedStyle(el).transform).a);
      const fit = review.locator('.react-flow__controls-fitview');
      const out = review.locator('.react-flow__controls-zoomout');
      const renderer = page.frame({ url: server.origin + EXPORT_RENDERER_PATH });
      const writes: Request[] = [];
      page.on('request', req => { if (req.method() !== 'GET') writes.push(req); });
      await expect.poll(scale).toBe(1);
      for (const [width,height] of [[320,568], [1024,768], [1440,900]] as const) {
        await page.setViewportSize({ width, height });
        await expect(fit).toBeInViewport({ ratio: 1 });
        const before = await scale();
        await out.tap();
        await expect.poll(scale).toBeLessThan(before);
        const zoomedOut = await scale();
        const box = (await fit.boundingBox())!;
        await page.touchscreen.tap(box.x + box.width/2, box.y + box.height/2);
        await expect.poll(scale, { timeout: 2500 }).toBeGreaterThan(Math.max(1, zoomedOut));
        const fitted = await view.evaluate(el => el.style.transform);
        const manual = await scale();
        await out.tap();
        await expect.poll(scale).toBeLessThan(manual);
        await fit.click();
        await expect.poll(() => view.evaluate(el => el.style.transform)).toBe(fitted);
      }
      // 这里的画布高度与英文 320×568 相当。卡片放大到贴住底边后，再点按钮左上角。
      await page.setViewportSize({ width: 320, height: 496 });
      await expect(fit).toBeInViewport({ ratio: 1 });
      await fit.tap();
      await expect.poll(scale).toBeCloseTo(1.04, 2);
      const zoomIn = review.locator('.react-flow__controls-zoomin');
      for (const offset of [2, 22, 1]) {
        const before = await scale();
        const { x, y } = (await zoomIn.boundingBox())!;
        await page.touchscreen.tap(x + offset, y + offset);
        await expect.poll(scale, { timeout: 2500 }).toBeGreaterThan(before);
      }
      // 主工作台的导出 iframe 独立领取任务。核对它仅收到空响应，拒绝其他写请求。
      for (const req of writes) {
        expect(req.frame()).toBe(renderer);
        expect(req.url()).toBe(server.origin + EXPORT_CLAIM_PATH);
        expect(req.method()).toBe('POST');
        expect(req.postData()).toBeNull();
        expect(await req.headerValue('X-Backup-Review')).toBeNull();
        expect(await (await req.response())?.json()).toBeNull();
      }
    } finally {
      if (server) await stop(server, record);
      rmSync(root, { recursive: true });
      expect(existsSync(root)).toBe(false);
      record({ event: 'directory-reclaimed' });
    }
  });
});
