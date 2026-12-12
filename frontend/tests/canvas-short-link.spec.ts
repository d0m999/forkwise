import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { connectorGesture, connectorSurfaceBox, seedConnectorCard } from './connector-ui-fixture';
import { createTestProject, projectFixtureHome } from './project-fixture';
import { makeTextPaste } from './video-paste-fixture';
import { blockNextPopup, openOriginalPage, stubVideoPlayer } from './video-player-fixture';
import { test, expect } from './writing-board-fixture';
import { openImport } from './topbar-fixture';

const short = 'https://b23.tv/';
async function paste(page: Page, input: string) {
  const textPaste = await makeTextPaste(page, test.info().project.use.headless === false);
  await textPaste(input);
}
async function add(page: Page, input: string) {
  await page.getByRole('button', { name: '添加视频链接', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '添加视频链接' });
  await dialog.getByLabel('视频链接').fill(input);
  await dialog.getByRole('button', { name: '添加', exact: true }).click();
  await expect(dialog).toBeHidden();
}

test.describe('可控 B 站逐跳响应', () => {
  test.use({ bilibiliTransport: true });
  for (const [sample, intent, outcome] of [
    ['Gate', 'paste', 'confirmed'], ['GateProfile', 'paste', 'link'], ['GateUnknown', 'explicit', 'original-page'],
    ['GateRestricted', 'explicit', 'original-page'],
  ] as const) test(`待识别时移动连线，${sample} 的 ${outcome} 保留原摆放和线端，重启后可读回`, async ({ page, workspace }) => {
    const neighbor = await seedConnectorCard(page, workspace, 'short-neighbor', 650, 330);
    const originalUrl = short + sample;
    const input = outcome === 'confirmed' ? '【公开分享-哔哩哔哩】【视频标记点 00:15】 ' + originalUrl : originalUrl;
    await (intent === 'paste' ? paste : add)(page, input);
    const video = page.locator('.react-flow__node-canvasVideo');
    await expect(video.getByText('正在识别链接', { exact: true })).toBeVisible();
    const created = (await workspace.state()).videos![0]!;
    let popups = 0;
    page.on('popup', () => { popups++; });
    await video.locator('.canvas-video-picture').dblclick();
    await expect(video.getByText('正在识别链接，确认后请再次双击观看')).toBeVisible();
    const title = (await video.locator('.canvas-video-title').boundingBox())!;
    const x = title.x + 40, y = title.y + title.height / 2;
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x - 120, y - 62, { steps: 6 }); await page.mouse.up();
    await expect.poll(async () => (await workspace.state()).videos![0]!.item.pose.x).toBe(created.item.pose.x - 120);
    const movedState = await workspace.state();
    const moved = movedState.videos![0]!;
    // 后端已写入移动时，画布可能仍在等待读回，此时连线工具不会激活。
    await expect(page.locator('.workspace')).toHaveAttribute('data-revision', String(movedState.project.revision));
    await expect(page.locator('.save-state').getByRole('status').first()).toHaveText('已保存到本机');
    const vBox = await connectorSurfaceBox(page, moved.item.id, '.canvas-video-placeholder');
    const cBox = await connectorSurfaceBox(page, neighbor.item.id);
    const start = { x: vBox.x, y: vBox.y + vBox.height / 2 };
    const end = { x: cBox.x + cBox.width, y: cBox.y + cBox.height / 2 };
    const line = await connectorGesture(page, workspace, start, end, {
      start: { kind: 'bound', itemId: moved.item.id, side: 'left' }, end: { kind: 'bound', itemId: neighbor.item.id, side: 'right' },
      screenStart: start, screenEnd: end,
    });
    await page.getByRole('button', { name: '选择', exact: true }).click();
    writeFileSync(join(projectFixtureHome(workspace.directory), 'site-release-1'), '');
    const finalNode = outcome === 'link'
      ? page.locator('.react-flow__node-thought').filter({ hasText: originalUrl })
      : page.locator('.react-flow__node-canvasVideo');
    const finalText = outcome === 'confirmed' ? '已确认视频，双击打开观看'
      : outcome === 'link' ? originalUrl : sample === 'GateRestricted' ? '站点限制访问' : '短链跳转到不支持的地址';
    await expect(finalNode.getByText(finalText, { exact: true })).toBeVisible();
    const state = await workspace.state();
    if (outcome === 'link') {
      expect(state.videos).toEqual([]);
      const card = state.cards.find(c => c.item.id === moved.item.id)!;
      const { autoFit, ...linkPose } = moved.item.pose;
      expect(autoFit).toBe(true);
      expect(card.item.createdOrder).toBe(moved.item.createdOrder);
      expect(card.item.pose).toEqual(linkPose);
      expect(card.body.blocks[0]).toMatchObject({ text: originalUrl, marks: [{ type: 'link', value: originalUrl }] });
    } else {
      const settled = state.videos![0]!;
      expect(settled).toMatchObject({ id: moved.id, item: moved.item, content: { originalUrl,
        contentId: outcome === 'confirmed' ? 'BV1WYJ46PE4S' : null, shortLink: { state: outcome, intent } } });
      if (outcome === 'confirmed') expect(settled.content).toMatchObject({ part: 2, startSeconds: 15 });
      else await expect(finalNode.getByRole('link', { name: '打开原页' })).toHaveAttribute('href', originalUrl);
      expect(settled.versionId).not.toBe(moved.versionId);
    }
    expect(popups).toBe(0);
    const selectionRenderer = '.workspace > iframe:only-of-type[src="/workspace/selection-export-renderer"][title="选区图像渲染"][aria-hidden="true"][tabindex="-1"]:not([srcdoc])';
    await expect(page.locator(`iframe:not(${selectionRenderer}), video, .canvas-video-viewer`)).toHaveCount(0);
    expect(state.connectors).toEqual([line]);
    await workspace.restart();
    await workspace.open(page);
    await expect(finalNode.getByText(finalText, { exact: true })).toBeVisible();
    const reopened = await workspace.state();
    expect(reopened.videos).toEqual(state.videos);
    expect(reopened.connectors).toEqual([line]);
    if (outcome === 'confirmed') {
      const target = 'https://player.bilibili.com/player.html?bvid=BV1WYJ46PE4S&p=2&t=15&autoplay=0';
      await stubVideoPlayer(page, target);
      await finalNode.locator('.canvas-video-picture').dblclick();
      const enlarge = page.getByRole('button', { name: '放大观看' });
      if (await enlarge.isVisible()) await enlarge.click();
      await page.frameLocator('iframe[title="哔哩哔哩 视频播放器"]').getByRole('button', { name: '播放器控件' }).click();
      await page.getByRole('button', { name: '关闭观看' }).click();
      await expect(finalNode.getByRole('button', { name: '哔哩哔哩视频链接' })).toBeFocused();
      expect(popups).toBe(0);
      return;
    }
    await page.context().route(originalUrl, route => route.fulfill({ status: 200, contentType: 'text/plain', body: '公开链接样本' }));
    if (outcome === 'link') {
      await page.getByRole('button', { name: '搜索当前项目卡片', exact: true }).click();
      const search = page.getByRole('dialog', { name: '搜索当前项目卡片' });
      await search.getByRole('searchbox', { name: '关键词' }).fill(sample);
      await expect(search.getByText('1 张卡片', { exact: true })).toBeVisible();
      await search.getByRole('button', { name: '关闭搜索' }).click();
      await finalNode.getByRole('button', { name: '编辑正文' }).click();
      const editor = page.getByRole('textbox', { name: '卡片正文' });
      await expect(editor).toHaveAttribute('aria-readonly', 'false');
      await editor.locator('a').click();
    }
    const opened = page.waitForEvent('popup');
    await page.getByRole('link', { name: outcome === 'link' ? '打开链接' : '打开原页', exact: true }).click();
    const tab = await opened;
    await expect(tab).toHaveURL(originalUrl);
    await tab.close();
  });

  for (const path of ['直接重试', '手动关闭观看后使用原生链接'] as const) test(`短链${path}成功打开原页后再次观看时不显示旧的许可提示`, async ({ page, workspace: _workspace }, info) => {
    const originalUrl = short + 'Unknown';
    await add(page, originalUrl);
    const fallback = page.locator('.react-flow__node-canvasVideo').filter({ hasText: originalUrl });
    await expect(fallback.getByRole('link', { name: '打开原页' })).toHaveAttribute('href', originalUrl);
    await page.context().route(originalUrl, route => route.fulfill({ contentType: 'text/plain', body: '原页' }));

    await add(page, 'https://www.bilibili.com/video/av1234');
    await stubVideoPlayer(page, 'https://player.bilibili.com/player.html?aid=1234&autoplay=0');
    const cover = page.locator('.react-flow__node-canvasVideo').filter({ hasText: '/video/av1234' })
      .getByRole('button', { name: '哔哩哔哩视频链接' });
    const viewer = page.getByRole('region', { name: '原地观看 哔哩哔哩' });
    await cover.press('Enter');
    await expect(viewer.locator('iframe')).toBeVisible();

    const original = fallback.getByRole('button', { name: '打开原页' });
    const hint = fallback.getByRole('status').filter({ hasText: '请允许打开新标签页后重试' });
    await blockNextPopup(page);
    await original.press('Enter');
    await expect(hint).toBeVisible();
    await expect(viewer.locator('iframe')).toBeVisible();
    if (path === '直接重试') {
      await openOriginalPage(page, original, originalUrl, info, { trigger: 'pressOnAction' });
    } else {
      await viewer.getByRole('button', { name: '关闭观看' }).click();
      await expect(viewer).toHaveCount(0);
      const link = fallback.getByRole('link', { name: '打开原页' });
      await expect(link).toHaveAttribute('href', originalUrl);
      const opened = page.waitForEvent('popup');
      await link.press('Enter');
      const tab = await opened;
      await expect(tab).toHaveURL(originalUrl);
      await tab.close();
    }

    await cover.press('Enter');
    await expect(viewer.locator('iframe')).toBeVisible();
    await expect(original).toBeVisible();
    await expect(hint).toHaveCount(0);
  });

  test('站点响应超时后普通粘贴成为链接卡，显式添加保留原页', async ({ page, workspace }, info) => {
    const ordinary = short + 'GatePaste', explicit = short + 'GateExplicit';
    await paste(page, ordinary);
    await expect(page.getByText('正在识别链接', { exact: true })).toBeVisible();
    const pasted = (await workspace.state()).videos![0]!;
    await add(page, explicit);
    const home = projectFixtureHome(workspace.directory);
    await expect.poll(() => existsSync(join(home, 'site-started-2'))).toBe(true);
    const added = (await workspace.state()).videos!.find(video => video.content.originalUrl === explicit)!;
    const card = page.locator('.thought-card').filter({ hasText: ordinary });
    await expect(card).toBeVisible();
    const node = page.locator(`.react-flow__node[data-id="${added.item.id}"]`);
    await expect(node.getByText('站点响应超时')).toBeVisible();
    await expect(node.getByRole('link', { name: '打开原页' })).toHaveAttribute('href', explicit);
    const state = await workspace.state();
    expect(state.cards).toMatchObject([{ item: { id: pasted.item.id }, body: { blocks: [{ text: ordinary, marks: [{ type: 'link', value: ordinary }] }] } }]);
    expect(state.videos).toMatchObject([{ id: added.id, content: { shortLink: { intent: 'explicit', state: 'original-page', reason: 'timeout' } } }]);
    expect([1, 2].map(n => readFileSync(join(home, 'site-ended-' + n), 'utf8'))).toEqual(['aborted', 'aborted']);
    await page.screenshot({ path: info.outputPath('short-link-timeout.png') });
  });

  test('旧站点请求晚到时已撤销的视频保持删除，新项目继续使用自己的对象', async ({ page, workspace }) => {
    const home = projectFixtureHome(workspace.directory), url = short + 'GateLate';
    try {
      await add(page, url);
      await expect.poll(() => existsSync(join(home, 'site-started-1'))).toBe(true);
      const source = (await workspace.state()).project.id;
      await page.getByRole('button', { name: '撤销', exact: true }).click();
      await expect(page.locator('.react-flow__node-canvasVideo')).toHaveCount(0);
      await createTestProject(page, '另一份研究');
      await add(page, 'https://youtu.be/M7lc1UVf-VE?t=37');
      const current = page.getByRole('button', { name: 'YouTube视频链接' });
      await expect(current).toBeVisible();
      writeFileSync(join(home, 'site-release-1'), '');
      await expect.poll(() => existsSync(join(home, 'site-ended-1')) && readFileSync(join(home, 'site-ended-1'), 'utf8')).toBe('delivered-after-abort');
      await page.reload();
      await expect(current).toBeVisible();
      await expect(page.locator('.react-flow__node-canvasVideo')).toHaveCount(1);
      await page.getByRole('tab', { name: '未命名研究', exact: true }).click();
      await expect(page.locator('.react-flow__node-canvasVideo')).toHaveCount(0);
      const original = await (await page.request.get(workspace.origin + '/api/mapping/projects/' + source)).json();
      expect(original.videos).toEqual([]);
    } finally { writeFileSync(join(home, 'site-release-1'), ''); }
  });

  for (const scenario of ['撤销创建', '删除再撤销', '重新识别'] as const) test(`${scenario} 后旧请求失效，新请求保持原对象`, async ({ page, workspace }) => {
    const home = projectFixtureHome(workspace.directory);
    await add(page, short + 'Gate');
    const node = page.locator('.react-flow__node-canvasVideo');
    await expect(node.getByText('正在识别链接', { exact: true })).toBeVisible();
    await expect.poll(() => existsSync(join(home, 'site-started-1'))).toBe(true);
    const first = (await workspace.state()).videos![0]!;
    if (scenario === '撤销创建') await page.getByRole('button', { name: '撤销', exact: true }).click();
    else {
      await node.getByRole('button', { name: '哔哩哔哩视频链接' }).click();
      await page.getByRole('toolbar', { name: '视频操作' }).getByRole('button', { name: scenario === '重新识别' ? scenario : '删除视频' }).click();
    }
    await expect.poll(() => existsSync(join(home, 'site-ended-1')) ? readFileSync(join(home, 'site-ended-1'), 'utf8') : '').toBe('aborted');
    writeFileSync(join(home, 'site-release-1'), '');
    if (scenario !== '重新识别') {
      await expect(node).toHaveCount(0);
      expect((await workspace.state()).videos).toEqual([]);
      await page.getByRole('button', { name: scenario === '撤销创建' ? '重做' : '撤销', exact: true }).click();
      await expect(node.getByText('待识别链接，可手动识别')).toBeVisible();
      expect(existsSync(join(home, 'site-started-2'))).toBe(false);
      await node.getByRole('button', { name: '哔哩哔哩视频链接' }).click();
      await page.getByRole('toolbar', { name: '视频操作' }).getByRole('button', { name: '重新识别' }).click();
    }
    await expect.poll(() => existsSync(join(home, 'site-started-2'))).toBe(true);
    const second = (await workspace.state()).videos![0]!;
    expect(second).toMatchObject({ id: first.id, item: { id: first.item.id, pose: first.item.pose }, content: first.content });
    expect(second.versionId).not.toBe(first.versionId);
    writeFileSync(join(home, 'site-release-2'), '');
    await expect(node.getByText('已确认视频，双击打开观看')).toBeVisible();
    expect((await workspace.state()).videos).toMatchObject([{ id: first.id, content: { contentId: 'BV1WYJ46PE4S' } }]);
  });

  test('切项目退休进行中的请求，返回原项目可重新识别', async ({ page, workspace }) => {
    await createTestProject(page, '短链测试 B');
    await page.getByRole('tab', { name: '未命名研究', exact: true }).click();
    await expect(page.getByRole('main', { name: '未命名研究画布' })).toBeVisible();
    await page.getByRole('button', { name: '选择', exact: true }).click();
    await paste(page, short + 'Gate');
    await expect(page.getByText('正在识别链接', { exact: true })).toBeVisible();
    await expect.poll(() => existsSync(join(projectFixtureHome(workspace.directory), 'site-started-1'))).toBe(true);
    await page.getByRole('tab', { name: '短链测试 B', exact: true }).click();
    await expect(page.locator('.react-flow__node-canvasVideo')).toHaveCount(0);
    const ended = join(projectFixtureHome(workspace.directory), 'site-ended-1');
    await expect.poll(() => existsSync(ended) ? readFileSync(ended, 'utf8') : '').toBe('aborted');
    await page.getByRole('tab', { name: '未命名研究', exact: true }).click();
    await expect(page.getByText('待识别链接，可手动识别')).toBeVisible();
    expect(existsSync(join(projectFixtureHome(workspace.directory), 'site-started-2'))).toBe(false);
    await page.getByRole('button', { name: '哔哩哔哩视频链接' }).click();
    await page.getByRole('toolbar', { name: '视频操作' }).getByRole('button', { name: '重新识别' }).click();
    await expect.poll(() => existsSync(join(projectFixtureHome(workspace.directory), 'site-started-2'))).toBe(true);
    writeFileSync(join(projectFixtureHome(workspace.directory), 'site-release-2'), '');
    await expect(page.getByText('已确认视频，双击打开观看')).toBeVisible();
    await expect(page.locator('.react-flow__node-canvasVideo')).toHaveCount(1);
  });
  test('本机识别传输失败后显示可恢复状态，手动重试后完成', async ({ page, workspace: _workspace }) => {
    await page.route('**/api/mapping/video/resolve', route => route.fulfill({ status: 503, json: { message: '本机暂时不可用' } }), { times: 1 });
    await add(page, short + 'mE1QfjS');
    await expect(page.getByText('识别未完成，请重新识别')).toBeVisible();
    await page.getByRole('button', { name: '哔哩哔哩视频链接' }).click();
    await page.getByRole('toolbar', { name: '视频操作' }).getByRole('button', { name: '重新识别' }).click();
    await expect(page.getByText('已确认视频，双击打开观看')).toBeVisible();
  });

  test('导入含待识别视频和回退链接卡的项目包，重开仍等待明确重试', async ({ page, workspace }, info) => {
    const home = projectFixtureHome(workspace.directory);
    await paste(page, short + 'Profile');
    await expect(page.locator('.thought-card').getByText(short + 'Profile')).toBeVisible();
    await add(page, short + 'Gate');
    await expect.poll(() => existsSync(join(home, 'site-started-1'))).toBe(true);
    const state = await workspace.state();
    const archive = await page.request.get(new URL(page.url()).origin + '/api/mapping/projects/' + state.project.id + '/export.package');
    expect(archive.ok()).toBe(true);
    const path = info.outputPath('short-link.zip');
    writeFileSync(path, await archive.body());
    const chooser = page.waitForEvent('filechooser');
    await openImport(page);
    await (await chooser).setFiles(path);
    const dialog = page.getByRole('dialog', { name: '导入项目包' });
    for (const label of ['视频', '卡片'])
      await expect(dialog.locator('.import-scope > div').filter({ has: page.getByText(label, { exact: true }) }).locator('dd')).toHaveText('1');
    await dialog.getByLabel('新研究名称').fill('短链隔离');
    await dialog.getByRole('button', { name: '导入为新研究' }).click();
    await expect(page.getByRole('tab', { selected: true })).toContainText('短链隔离');
    await expect(page.getByText('待识别链接，可手动识别')).toBeVisible();
    expect(existsSync(join(home, 'site-started-2'))).toBe(false);
    await page.reload();
    await expect(page.getByText('待识别链接，可手动识别')).toBeVisible();
    expect(existsSync(join(home, 'site-started-2'))).toBe(false);
    await page.getByRole('button', { name: '哔哩哔哩视频链接' }).click();
    await page.getByRole('toolbar', { name: '视频操作' }).getByRole('button', { name: '重新识别' }).click();
    await expect.poll(() => existsSync(join(home, 'site-started-2'))).toBe(true);
    writeFileSync(join(home, 'site-release-2'), '');
    await expect(page.getByText('已确认视频，双击打开观看')).toBeVisible();
  });

  test('两个窗口用同一旧版本重试，只有取得新版本回执的窗口发起识别', async ({ page, workspace }) => {
    const projectId = (await workspace.state()).project.id, home = projectFixtureHome(workspace.directory);
    await workspace.execute(page, { type: 'video.create', projectId, commandId: 'pending-create', expected: null,
      payload: { id: 'v', url: short + 'Gate', pose: { x: 100, y: 100, width: 300, height: 180 } } });
    const other = await page.context().newPage();
    await workspace.open(other);
    const old = (await workspace.state()).videos![0]!.versionId;
    let release!: () => void;
    const gate = new Promise<void>(done => { release = done; });
    let otherResolve = 0;
    other.on('request', r => { if (r.url().endsWith('/video/resolve')) otherResolve++; });
    await other.route('**/api/mapping/execute', async route => {
      if (route.request().postDataJSON()?.type === 'video.retry') await gate;
      await route.continue();
    });
    try {
      for (const tab of [other, page]) await tab.getByRole('button', { name: '哔哩哔哩视频链接' }).click();
      const pending = other.waitForRequest(r => r.url().endsWith('/execute') && r.postDataJSON()?.type === 'video.retry');
      await other.getByRole('button', { name: '重新识别', exact: true }).click();
      expect((await pending).postDataJSON().expected).toBe(old);
      await page.getByRole('button', { name: '重新识别', exact: true }).click();
      await expect.poll(() => existsSync(join(home, 'site-started-1'))).toBe(true);
      const noop = other.waitForResponse(r => r.url().endsWith('/execute') && r.request().postDataJSON()?.type === 'video.retry');
      release();
      expect(await (await noop).json()).toMatchObject({ changedIds: [] });
      await expect(other.getByRole('status')).toHaveText('已保存到本机');
      await expect(other.getByText('待识别链接，可手动识别')).toBeVisible();
      writeFileSync(join(home, 'site-release-1'), '');
      await expect(other.getByText('已确认视频，双击打开观看')).toBeVisible();
      expect(otherResolve).toBe(0);
      expect(existsSync(join(home, 'site-started-2'))).toBe(false);
    } finally { release(); await other.close(); }
  });

  for (const reopen of [false, true]) test(`另一窗口撤销链接卡创建后，${reopen ? '重开草稿恢复区' : '已打开写字板'}能找回同一正文与连线`, async ({ page, workspace }) => {
    const neighbor = await seedConnectorCard(page, workspace, 'neighbor', 650, 330);
    await paste(page, short + 'Profile');
    const node = page.locator('.thought-card').filter({ hasText: short + 'Profile' });
    await expect(node).toBeVisible();
    const state = await workspace.state(), card = state.cards.find(c => c.id !== neighbor.id)!;
    const start = { kind: 'bound', itemId: card.item.id, side: 'right' };
    const end = { kind: 'bound', itemId: neighbor.item.id, side: 'left' };
    const created = await workspace.execute(page, { type: 'connector.create', projectId: state.project.id, commandId: 'draw-line', expected: null,
      payload: { id: 'line', path: 'straight', start, end } });
    const other = await page.context().newPage();
    try {
      await workspace.open(other);
      await node.getByRole('button', { name: '编辑正文' }).click();
      const editor = page.getByRole('textbox', { name: '卡片正文' });
      await expect(editor.locator('a')).toHaveAttribute('href', short + 'Profile');
      if (reopen) {
        await page.route('**/api/mapping/execute', route => route.request().postDataJSON()?.type === 'body.edit' ? route.abort('failed') : route.continue());
        await editor.press('End'); await editor.press('Enter'); await page.keyboard.insertText('本机待恢复段落');
        await page.getByRole('button', { name: '关闭正文' }).click();
        await expect(page.getByRole('status')).toHaveText('保存未完成');
      }
      await other.getByRole('button', { name: '撤销', exact: true }).click();
      await expect.poll(async () => (await workspace.state()).connectors).toEqual([]);
      await other.getByRole('button', { name: '撤销', exact: true }).click();
      await expect.poll(async () => (await workspace.state()).cards.map(c => c.id)).toEqual([neighbor.id]);
      if (reopen) {
        await page.reload();
        await page.getByRole('button', { name: '恢复草稿', exact: true }).click();
      } else await expect(editor).toHaveText(short + 'Profile');
      const restore = page.getByLabel('已删除卡片').getByRole('button', { name: '撤销删除', exact: true });
      await expect(restore).toBeEnabled();
      await restore.click();
      await expect.poll(async () => (await workspace.state()).cards.find(c => c.id === card.id)?.body.blocks).toEqual(card.body.blocks);
      const redo = async () => {
        const response = other.waitForResponse(r => r.url() === workspace.origin + '/api/mapping/execute' &&
          r.request().postDataJSON().type === 'history.redo');
        await other.getByRole('button', { name: '重做', exact: true }).click();
        return response;
      };
      let response = await redo();
      if (response.status() === 409) {
        // Restoring the editor can commit card.layout after the peer reads history.
        expect(await response.json()).toMatchObject({ code: 'VERSION_CONFLICT' });
        const project = workspace.origin + '/api/mapping/projects/' + state.project.id;
        const history = await other.request.get(project + '/history');
        expect(history.status()).toBe(200);
        const timeline = await history.json();
        expect(timeline.revision).toBeGreaterThan(response.request().postDataJSON().expected);
        expect(timeline.redo.at(-1)).toMatchObject({ id: 'draw-line', label: 'connector.create', target: { id: 'line' } });
        const original = await other.request.get(project + '/versions/connector/line/' + created.connectorVersions.line);
        expect(original.status()).toBe(200);
        expect(await original.json()).toMatchObject({ id: 'line', versionId: created.connectorVersions.line, start, end });
        console.log('重新读取连线重做目标', { expected: response.request().postDataJSON().expected, revision: timeline.revision, actionId: 'draw-line' });
        response = await redo();
      }
      expect(response.status()).toBe(200);
      expect(await response.json()).toMatchObject({ historyTarget: { id: 'line', label: 'connector.create' } });
      await expect.poll(async () => (await workspace.state()).connectors?.[0]).toMatchObject({ id: 'line', start, end });
      if (reopen) await expect(page.getByRole('button', { name: '恢复草稿', exact: true })).toBeVisible();
      else await expect(editor.locator('a')).toHaveAttribute('href', short + 'Profile');
    } finally { await other.close(); }
  });

});

test('公开 B 站 App 分享、直播间和失效短链从正式画布读回', async ({ page, workspace }) => {
  test.skip(process.env.FORKWISE_LIVE_BILIBILI !== '1', '显式运行公开站点样本');
  await paste(page, '【【下】世界冠军之争 ｜2026公路车世锦赛-哔哩哔哩】 ' + short + 'mE1QfjS');
  await expect(page.getByText('已确认视频，双击打开观看')).toBeVisible();
  await paste(page, short + 'LkfEGVl');
  await expect(page.locator('.thought-card').getByText(short + 'LkfEGVl', { exact: true })).toBeVisible();
  await add(page, short + '5x4wy5f');
  await expect(page.getByRole('link', { name: '打开原页', exact: true })).toHaveAttribute('href', short + '5x4wy5f');
  // Historical public App share. The original short link now returns the site's unavailable result.
  await add(page, '【LOSER｜俄语翻唱｜Sati Akura-哔哩哔哩】【视频标记点 00:15】 https://b23.tv/F996Mn3');
  const marked = page.locator('.react-flow__node-canvasVideo').filter({ hasText: short + 'F996Mn3' });
  await expect(marked.getByRole('link', { name: '打开原页' })).toHaveAttribute('href', short + 'F996Mn3');
  const state = await workspace.state();
  expect(state.videos?.map(v => v.content.shortLink)).toEqual([{ state: 'confirmed', intent: 'paste' },
    { state: 'original-page', intent: 'explicit', reason: 'unavailable' }, { state: 'original-page', intent: 'explicit', reason: 'unavailable' }]);
  expect(state.videos?.at(-1)?.content.startSeconds).toBe(15);
  expect(state.cards[0]?.body.blocks[0]).toMatchObject({ text: short + 'LkfEGVl', marks: [{ type: 'link', value: short + 'LkfEGVl' }] });
  console.log('公开短链确认', JSON.stringify(state.videos?.map(v => v.content)));
});
