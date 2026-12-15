import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, place, type Workspace } from './writing-board-fixture';
import { seedCanvasExportSample } from './canvas-export-fixture';
import { readZip, writeZip } from '../../backend/src/mapping/zip-store';
import Database from '../../backend/node_modules/better-sqlite3/lib/index.js';
import { openExportMenu, selectProject } from './topbar-fixture';
import { createTestProject } from './project-fixture';

const verifier = resolve('../scripts/verify-package.ts');

function verifyPackage(path: string) {
  try {
    const stdout = execFileSync('npx', ['--no-install', '--prefix', resolve('../backend'), 'tsx', verifier, path], { encoding: 'utf8' });
    return { status: 0, stdout };
  } catch (error) {
    const failed = error as { status: number; stdout?: string };
    return { status: failed.status ?? 1, stdout: failed.stdout ?? '' };
  }
}

function fingerprint(directory: string, projectId: string) {
  const db = new Database(join(directory, 'workspace.sqlite'), { readonly: true, fileMustExist: true });
  try {
    const revision = (db.prepare('SELECT revision FROM mapping_projects WHERE id=?').get(projectId) as { revision: number }).revision;
    const history = db.prepare('SELECT value FROM mapping_history WHERE project_id=?').get(projectId) as { value: string } | undefined;
    const stack = history ? JSON.parse(history.value) as { undo: unknown[]; redo: unknown[] } : { undo: [], redo: [] };
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map((row) => row.name);
    const dump = names.map((name) => JSON.stringify(db.prepare(`SELECT * FROM ${name}`).all()));
    return { revision, historyLength: stack.undo.length + stack.redo.length, dumpHash: createHash('sha256').update(dump.join('\n')).digest('hex'), historyJson: history?.value ?? '' };
  } finally {
    db.close();
  }
}

test('官方入口下载的完整项目包可离开数据目录验证，四种破坏会被定位拒绝', async ({ page, workspace }) => {
  await seedCanvasExportSample(page, workspace);
  let state = await workspace.state();
  const projectId = state.project.id;
  const execute = (command: Record<string, unknown>) => workspace.execute(page, { commandId: crypto.randomUUID(), projectId, ...command });
  const bottom = state.cards.find((card) => card.title === '底层研究卡')!;
  await execute({
    type: 'body.edit',
    expected: bottom.body.versionId,
    payload: {
      id: bottom.id,
      requiredAssetIds: ['export-image'],
      blocks: [
        ...bottom.body.blocks,
        { id: 'export-table', type: 'table', header: true, rows: [[{ text: '指标' }, { text: '值' }], [{ text: '收入' }, { text: '增长' }]] },
        { id: 'export-code', type: 'code', language: 'ts', wrap: false, text: 'const kept = true;' },
      ],
    },
  });
  await execute({ type: 'shape.create', expected: null, payload: { id: 'export-shape-a', content: { shapeType: 'rectangle', shortText: '分组甲' }, pose: { x: 980, y: 180, width: 140, height: 80 } } });
  await execute({ type: 'shape.create', expected: null, payload: { id: 'export-shape-b', content: { shapeType: 'rectangle', shortText: '分组乙' }, pose: { x: 980, y: 300, width: 140, height: 80 } } });
  state = await workspace.state();
  const members = state.shapes!.filter((shape) => shape.id === 'export-shape-a' || shape.id === 'export-shape-b').map((shape) => shape.item.id);
  await execute({ type: 'group.create', expected: { groups: { 'export-group': null }, containment: Object.fromEntries(members.map((id) => [id, null])) }, payload: { id: 'export-group', itemIds: members } });
  state = await workspace.state();
  const card = state.cards.find((item) => item.id === bottom.id)!;
  const unknown = { id: 'export-unknown', type: 'vendor-block', original: { vendor: 'legacy', bytes: '完整未知内容\u0000中文', nested: [null, { keep: true }] } };
  await workspace.installOriginalBody(card.id, [...card.body.blocks, unknown]);
  await workspace.open(page);

  const saved = await workspace.state();
  const before = fingerprint(workspace.directory, projectId);
  expect(before.revision).toBe(saved.project.revision);
  const access = JSON.parse(readFileSync(join(workspace.directory, 'local-access.json'), 'utf8')) as { url: string };
  const token = new URLSearchParams(new URL(access.url).hash.slice(1)).get('token')!;
  await openExportMenu(page);
  await expect(page.getByText('完整项目包包含已保存的数据和资源文件，可离开本机读取；它不是加密备份，导入时会新建一份独立研究。')).toBeVisible();
  const action = page.getByRole('menuitem', { name: '下载完整项目包（ZIP）', exact: true });
  const downloadPromise = page.waitForEvent('download');
  await action.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(`未命名研究-r${saved.project.revision}.zip`);
  await expect(page.locator('.export-operation-status')).toHaveText('完整项目包下载已开始');
  const downloaded = await download.path();
  expect(downloaded).toBeTruthy();

  const isolated = mkdtempSync(join(tmpdir(), 'forkwise-ui-package-'));
  try {
    const copied = join(isolated, 'project.zip');
    copyFileSync(downloaded!, copied);
    expect(copied.startsWith(workspace.directory)).toBe(false);
    const passed = verifyPackage(copied);
    expect(passed.status, passed.stdout).toBe(0);
    const after = fingerprint(workspace.directory, projectId);
    expect(after).toEqual(before);
    expect(before.historyJson).toContain('"session"');

    const bytes = readFileSync(copied);
    expect(bytes.includes(token)).toBe(false);
    const manifest = JSON.parse(readZip(bytes).get('forkwise-project.json')!.toString('utf8')) as {
      format: string;
      schemaVersion: number;
      projectId: string;
      revision: number;
      research: unknown;
      extensions: unknown;
      mapping: {
        frames: { id: string }[];
        groups: { id: string }[];
        connectors: { id: string }[];
        attachments: { id: string }[];
        history: unknown;
        stored: { cards: { json: string }[] };
      };
      resources: { id: string; path: string; sha256: string }[];
    };
    expect(manifest.format).toBe('forkwise-project');
    expect(manifest.schemaVersion).toBe(2);
    expect(manifest.projectId).toBe(projectId);
    expect(manifest.revision).toBe(before.revision);
    expect(manifest.research).toBeNull();
    expect(manifest.extensions).toEqual({});
    expect(JSON.stringify(manifest.mapping.history)).not.toContain('"session"');
    const stored = manifest.mapping.stored.cards.find((row) => row.json.includes('底层研究卡'))!.json;
    const blocks = JSON.parse(stored).body.blocks as { id: string; type: string; original?: unknown }[];
    expect(blocks.map((block) => block.type)).toEqual(expect.arrayContaining(['text', 'image', 'table', 'code', 'vendor-block']));
    expect(blocks.find((block) => block.id === 'export-unknown')!.original).toEqual(unknown.original);
    expect(manifest.mapping.frames.map((frame) => frame.id).length).toBeGreaterThanOrEqual(2);
    expect(manifest.mapping.groups.map((group) => group.id)).toContain('export-group');
    expect(manifest.mapping.connectors.map((connector) => connector.id)).toContain('export-connector');
    expect(manifest.mapping.attachments.length).toBeGreaterThan(0);
    const files = readZip(bytes);
    for (const resource of manifest.resources) {
      expect(resource.path.startsWith('/') || resource.path.includes('..')).toBe(false);
      expect(createHash('sha256').update(files.get(resource.path)!).digest('hex')).toBe(resource.sha256);
    }

    const good = readZip(bytes);
    const removed = manifest.resources[0]!.path;
    const missing = new Map(good);
    missing.delete(removed);
    const missingPath = join(isolated, 'missing.zip');
    writeFileSync(missingPath, writeZip([...missing].map(([name, data]) => ({ name, data }))));
    const missingResult = verifyPackage(missingPath);
    expect(missingResult.status).not.toBe(0);
    expect(missingResult.stdout).toContain(`RESOURCE_MISSING ${removed}`);

    const tamperedManifest = structuredClone(manifest);
    tamperedManifest.resources[0]!.sha256 = '0'.repeat(64);
    const tamperedPath = join(isolated, 'tampered.zip');
    writeFileSync(tamperedPath, writeZip([{ name: 'forkwise-project.json', data: Buffer.from(JSON.stringify(tamperedManifest)) }, ...[...good].filter(([name]) => name !== 'forkwise-project.json').map(([name, data]) => ({ name, data }))]));
    const tampered = verifyPackage(tamperedPath);
    expect(tampered.status).not.toBe(0);
    expect(tampered.stdout).toContain(`RESOURCE_HASH ${removed}`);
    expect(tampered.stdout).toContain(`expected=${'0'.repeat(64)}`);

    const bad = structuredClone(manifest);
    bad.schemaVersion = 99;
    const badPath = join(isolated, 'bad-schema.zip');
    writeFileSync(badPath, writeZip([{ name: 'forkwise-project.json', data: Buffer.from(JSON.stringify(bad)) }, ...[...good].filter(([name]) => name !== 'forkwise-project.json').map(([name, data]) => ({ name, data }))]));
    const badResult = verifyPackage(badPath);
    expect(badResult.status).not.toBe(0);
    expect(badResult.stdout).toContain('SCHEMA_VERSION schemaVersion expected=2 actual=99');

    const crossed = structuredClone(manifest);
    crossed.research = { format: 'forkwise-project', schemaVersion: 1, project: { id: 'other-project' } };
    const crossedPath = join(isolated, 'crossed.zip');
    writeFileSync(crossedPath, writeZip([{ name: 'forkwise-project.json', data: Buffer.from(JSON.stringify(crossed)) }, ...[...good].filter(([name]) => name !== 'forkwise-project.json').map(([name, data]) => ({ name, data }))]));
    const crossedResult = verifyPackage(crossedPath);
    expect(crossedResult.status).not.toBe(0);
    expect(crossedResult.stdout).toContain(`CROSS_PROJECT research.project.id expected=${projectId} actual=other-project`);
  } finally {
    rmSync(isolated, { recursive: true, force: true });
  }
});

test('界面收到不可恢复标注时仍完成下载，并说明不能从本入口导入', async ({ page, workspace }) => {
  test.setTimeout(120000);
  await place(page, '超限提示卡');
  // 36 MiB 的包在 e2e 里不现实；这里改响应头，直接走界面的不可恢复分支。
  const packageRoute = /\/export\.package\?/;
  await page.route(packageRoute, async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), 'x-forkwise-package-restorable': 'no', 'x-forkwise-package-limit': '1024' },
    });
  });
  const downloadPromise = page.waitForEvent('download');
  await openExportMenu(page);
  await page.getByRole('menuitem', { name: '下载完整项目包（ZIP）', exact: true }).click();
  const download = await downloadPromise;
  expect(await download.path()).toBeTruthy();
  await expect(page.locator('.export-operation-status')).toContainText('不能在这里导入恢复');
  await page.unroute(packageRoute);
});

async function preparePackageExport(page: Page, workspace: Workspace) {
  await place(page, '同步前标题');
  await expect.poll(async () => (await workspace.state()).cards[0]?.item.heightPolicy?.necessaryHeight ?? 0).toBeGreaterThan(0);
  const { project, cards } = await workspace.state();
  await expect(page.locator('.workspace')).toHaveAttribute('data-revision', String(project.revision));
  const card = cards[0]!;
  return {
    project,
    endpoint: '**/api/mapping/projects/' + project.id + '/export.package?*',
    changeTitle: () => workspace.execute(page, { commandId: crypto.randomUUID(), projectId: project.id, type: 'thought.title',
      expected: card.versionId, payload: { id: card.id, title: '同步后标题' } }),
  };
}

test('项目包导出遇到真实版本冲突，同项目同步和重开菜单保留错误，重试才替换', async ({ page, workspace }) => {
  const { project, endpoint, changeTitle } = await preparePackageExport(page, workspace);
  const feedback = page.locator('.export-operation-status');
  const failure = '项目已保存状态已变化，请重新打开导出菜单';
  const action = page.getByRole('menuitem', { name: '下载完整项目包（ZIP）', exact: true });
  let sync!: () => void, retry!: () => void;
  const syncGate = new Promise<void>(resolve => { sync = resolve; });
  const retryGate = new Promise<void>(resolve => { retry = resolve; });
  const downloads: string[] = [];
  page.on('download', download => downloads.push(download.suggestedFilename()));
  async function saveTitle(before: string, after: string) {
    await page.getByRole('button', { name: before, exact: true }).dblclick();
    const editor = page.getByRole('textbox', { name: '卡片标题', exact: true });
    await editor.fill(after);
    await editor.press('Enter');
    await expect(page.getByRole('button', { name: after, exact: true })).toBeVisible();
    await expect(page.locator('.save-state').getByRole('status').first()).toHaveText('已保存到本机');
  }
  await page.route('**/api/mapping/projects/' + project.id + '/changes?*', async route => {
    await syncGate;
    await route.continue();
  });
  await page.route(endpoint, async route => {
    await changeTitle();
    await route.continue();
  }, { times: 1 });
  try {
    await openExportMenu(page);
    const conflict = page.waitForResponse(endpoint);
    await action.click();
    const rejected = await conflict;
    expect(new URL(rejected.url()).searchParams.get('revision')).toBe(String(project.revision));
    expect(rejected.status()).toBe(409);
    await expect(feedback).toHaveText(failure);
    sync();
    await expect(page.getByRole('button', { name: '同步后标题', exact: true })).toBeVisible();
    await expect(feedback).toHaveText(failure);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: '项目菜单', exact: true })).toBeFocused();
    await expect(feedback).toHaveText(failure);
    await saveTitle('同步后标题', '本机新标题');
    await expect(feedback).toHaveText(failure);
    await openExportMenu(page);
    await expect(feedback).toHaveText(failure);
    expect(downloads).toEqual([]);
    const saved = await workspace.state();
    let retryStatus: number | undefined;
    await page.route(endpoint, async route => {
      const response = await route.fetch();
      retryStatus = response.status();
      await retryGate;
      await route.fulfill({ response });
    }, { times: 1 });
    const request = page.waitForRequest(endpoint);
    await action.click();
    expect(new URL((await request).url()).searchParams.get('revision')).toBe(String(saved.project.revision));
    await expect.poll(() => retryStatus).toBe(200);
    await expect(feedback).toHaveText('正在生成完整项目包…');
    expect(await workspace.state()).toEqual(saved);
    await saveTitle('本机新标题', '重试期间新标题');
    const latest = await workspace.state();
    expect(latest.project.revision).toBeGreaterThan(saved.project.revision);
    await expect(feedback).toHaveText('正在生成完整项目包…');
    const download = page.waitForEvent('download');
    retry();
    expect((await download).suggestedFilename()).toBe(`${project.name}-r${saved.project.revision}.zip`);
    await expect(feedback).toHaveText('完整项目包下载已开始');
    expect(downloads).toHaveLength(1);
    expect(await workspace.state()).toEqual(latest);
  } finally {
    sync(); retry();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

for (const [change, expectedStatus] of [
  ['切换再返回', 401], ['切换项目', 409], ['切换再返回', 409], ['撤权', 409], ['切换项目', 200], ['撤权', 200],
] as const) {
  test(`${change}后迟到的项目包 ${expectedStatus} 回执不触发旧下载或干扰当前导出与焦点`, async ({ page, workspace }) => {
    const projectId = (await workspace.state()).project.id;
    let other = '';
    if (change !== '撤权') {
      await createTestProject(page, '另一项研究');
      other = new URL(page.url()).searchParams.get('project')!;
      await selectProject(page, projectId);
    }
    const { endpoint, changeTitle } = await preparePackageExport(page, workspace);
    const downloads: string[] = [];
    page.on('download', download => downloads.push(download.suggestedFilename()));
    let release!: () => void, status: number | undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route(endpoint, async route => {
      if (expectedStatus === 401) {
        status = 401;
        await gate;
        return route.fulfill({ status, json: { code: 'UNAUTHORIZED', message: '授权失效' } });
      }
      if (expectedStatus === 409) await changeTitle();
      const response = await route.fetch();
      status = response.status();
      await gate;
      await route.fulfill({ response });
    });
    try {
      await openExportMenu(page);
      await page.getByRole('menuitem', { name: '下载完整项目包（ZIP）', exact: true }).click();
      await expect.poll(() => status).toBe(expectedStatus);
      const feedback = page.locator('.export-operation-status');
      if (change === '撤权') {
        workspace.revoke();
        await expect(page.getByText(/授权已失效，请从本机启动入口重新打开/)).toBeVisible();
        await expect(feedback).toHaveCount(0);
      } else {
        await selectProject(page, other);
        if (change === '切换再返回') await selectProject(page, projectId);
        await openExportMenu(page);
        const summary = page.getByRole('menuitem', { name: '下载可读摘要（Markdown）', exact: true });
        await expect(summary).toBeEnabled({ timeout: 2000 });
        const download = page.waitForEvent('download');
        await summary.click();
        expect((await download).suggestedFilename()).toMatch(/\.md$/);
        await expect(feedback).toHaveText('可读摘要下载已开始');
      }
      const focus = page.getByRole('button', { name: '项目导航', exact: true });
      await focus.focus();
      const late = page.waitForResponse(endpoint);
      release();
      await (await late).finished();
      // 导出收尾会在动画帧还焦，等待回执处理和该帧完成后再检查。
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      expect(downloads).toHaveLength(change === '撤权' ? 0 : 1);
      await expect(focus).toBeFocused();
      if (change === '撤权') await expect(feedback).toHaveCount(0);
      else await expect(feedback).toHaveText('可读摘要下载已开始');
    } finally {
      release();
      await page.unrouteAll({ behavior: 'wait' });
    }
  });
}

test('工作台操作双语：下载 ZIP 超过导入上限时保留大小、原名且只下载一次', async ({ page, workspace }) => {
  const original = (await workspace.state()).project;
  let exports = 0;
  let downloads = 0;
  page.on('download', () => downloads++);
  await page.route('**/export.package?*', async route => {
    exports++;
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), 'x-forkwise-package-restorable': 'no', 'x-forkwise-package-limit': '1' } });
  });
  const download = page.waitForEvent('download');
  await openExportMenu(page);
  await page.getByRole('menuitem', { name: '下载完整项目包（ZIP）' }).click();
  expect((await download).suggestedFilename()).toBe(`${original.name}-r${original.revision}.zip`);
  const feedback = page.locator('.export-operation-status');
  await expect(feedback).toContainText('不能在这里导入恢复');
  const sizes = (await feedback.innerText()).match(/[\d.]+ MiB/g);
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  const nav = page.locator('#project-navigation');
  await nav.getByRole('button', { name: '语言' }).click();
  await nav.getByRole('button', { name: 'English' }).click();
  await expect(feedback).toContainText('cannot import it here');
  expect((await feedback.innerText()).match(/[\d.]+ MiB/g)).toEqual(sizes);
  expect([exports, downloads]).toEqual([1, 1]);
  expect((await workspace.state()).project).toEqual(original);
});

for (const [format, label] of [['md', '下载可读摘要（Markdown）'], ['package', '下载完整项目包（ZIP）']] as const) {
  test(`工作台操作双语：${label}首先报告 401 时撤下项目且不下载`, async ({ page, workspace }) => {
    const id = (await workspace.state()).project.id;
    const downloads: string[] = [];
    page.on('download', download => downloads.push(download.suggestedFilename()));
    await page.route(`**/api/mapping/projects/${id}/export.${format}**`, route =>
      route.fulfill({ status: 401, json: { code: 'UNAUTHORIZED', message: '授权失效' } }));
    const menu = await openExportMenu(page);
    await menu.getByRole('menuitem', { name: label }).press('Enter');
    await expect(page.getByText(/授权已失效，请从本机启动入口重新打开/)).toBeVisible();
    await expect(page.getByRole('tab')).toHaveCount(0);
    const trigger = page.getByRole('button', { name: '项目菜单', exact: true });
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(downloads).toEqual([]);
  });
}
