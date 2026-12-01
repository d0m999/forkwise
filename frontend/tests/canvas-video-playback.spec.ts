import { execFile, execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Page } from '@playwright/test';
import { createTestProject } from './project-fixture';
import { openOriginalPage, providerFrame } from './video-player-fixture';
import { expect, test, type Workspace } from './writing-board-fixture';

const defaultBackgroundFlags = ['--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'];
test.use({ metadataTransport: true, launchOptions: {
  ignoreDefaultArgs: defaultBackgroundFlags,
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}),
} });

const yt = 'https://youtu.be/M7lc1UVf-VE?t=1';
const bili = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&t=8';
const viewer = '.canvas-video-viewer';
// Original 12-second FFmpeg testsrc2 (96x64 at 8 fps) and 440 Hz sine sample, dedicated to CC0.
const sample = readFileSync(new URL('./fixtures/video-tone.webm', import.meta.url)).toString('base64');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function add(page: Page, url: string) {
  await button(page, '添加视频链接').click();
  const dialog = page.getByRole('dialog', { name: '添加视频链接' });
  await dialog.getByLabel('视频链接').fill(url);
  await dialog.getByRole('button', { name: '添加', exact: true }).click();
  await expect(dialog).toBeHidden();
}

async function watch(page: Page, site: string) {
  await button(page, site + '视频链接').press('Enter');
  await expect(page.locator(viewer)).toBeVisible();
  const enlarge = button(page, '放大观看');
  if (await enlarge.isVisible()) await enlarge.press('Enter');
  await expect(page.locator(viewer + ' iframe')).toBeVisible();
}

async function controlledPlayer(page: Page) {
  // Substitute the two external YouTube resources, preserving the production
  // cross-origin bridge, its SDK callbacks, the real media clock and audio output.
  await page.route('https://www.youtube.com/iframe_api', route => route.fulfill({
    contentType: 'text/javascript', body: `window.YT = {PlayerState:{PLAYING:1,PAUSED:2}, Player:class {
      constructor(frame, {events}) {
        this.url = new URL(frame.src);
        this.time = 0; this.state = -1;
        addEventListener('message', e => {
          if (e.source !== frame.contentWindow || e.origin !== this.url.origin) return;
          const data = e.data;
          if (data.error) events.onError({target:this,data:data.error});
          else {
            const previous = this.state;
            this.time = data.time; this.state = data.state;
            if (this.state !== previous) events.onStateChange({target:this,data:this.state});
          }
        });
        events.onReady({target:this});
      }
      getVideoUrl() { return 'https://www.youtube.com/watch?v=' + this.url.pathname.split('/').pop(); }
      getCurrentTime() { return this.time; }
      getPlayerState() { return this.state; }
    }}; onYouTubeIframeAPIReady();`,
  }));
  await page.route(/^https:\/\/(www\.youtube-nocookie\.com\/embed\/|player\.bilibili\.com\/player\.html)/, route =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<style>video{width:140px}button{display:block}</style>
    <video src="data:video/webm;base64,${sample}"></video>
    <button id="play">播放样本</button><button id="temporary">临时失败</button><button id="blocked">禁止嵌入</button><button id="buffer">缓冲后失败</button><button id="begin">暂停在开头</button>
    <script>
      const query = new URLSearchParams(location.search), media = document.querySelector('video');
      const origin = query.get('origin');
      const notify = data => { if (origin) parent.postMessage(data, origin); };
      media.onloadedmetadata = () => { media.currentTime = Number(query.get('start') || query.get('t') || 0); };
      media.ontimeupdate = () => notify({time:media.currentTime, state:media.ended?0:media.paused?2:1});
      media.onended = () => play.textContent = '重播';
      play.onclick = () => { play.textContent = '正在播放'; media.play().catch(error => { play.textContent = error.name; }); };
      temporary.onclick = () => { notify({error:5}); };
      blocked.onclick = () => { notify({error:101}); };
      buffer.onclick = () => { notify({state:3,time:0}); notify({error:5}); };
      begin.onclick = () => { media.pause(); media.currentTime = 0; };
    </script>` }));
  return (site: string) => providerFrame(page, site);
}

async function mediaState(page: Page) {
  const site = await page.locator(viewer).getAttribute('aria-label') === '原地观看 YouTube' ? 'YouTube' : '哔哩哔哩';
  return providerFrame(page, site).locator('video').evaluate(element => {
    const media = element as HTMLVideoElement & { webkitAudioDecodedByteCount: number };
    return { t: media.currentTime, ended: media.ended, duration: media.duration, frames: media.getVideoPlaybackQuality().totalVideoFrames,
      audioBytes: media.webkitAudioDecodedByteCount, muted: media.muted, volume: media.volume, paused: media.paused };
  });
}

async function history(page: Page, workspace: Workspace) {
  const { project } = await workspace.state();
  return (await page.request.get(workspace.origin + '/api/mapping/projects/' + project.id + '/history')).json();
}

test('带音轨样本切换时拆除旧声源，新视频自然结束后保留画面并可重播', async ({ page, workspace }, info) => {
  const frame = await controlledPlayer(page);
  await add(page, yt);
  await add(page, bili);
  await expect.poll(async () => (await workspace.state()).videos?.every(v => v.content.metadataAttempted)).toBe(true);
  const before = await history(page, workspace);
  const diagnostics = await page.context().newPage();
  try {
    await diagnostics.goto('chrome://media-internals');
    await diagnostics.locator('#audio-tab-button').click();
    const controllers = diagnostics.locator('#audio-output-controller-list .tree-item');
    await page.bringToFront();
    await watch(page, 'YouTube');
    await frame('YouTube').getByRole('button', { name: '播放样本' }).click();
    await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(1.5);
    await expect(controllers).toHaveCount(1);
    const firstController = await controllers.getAttribute('data-id');
    const first = await mediaState(page);
    expect(first).toMatchObject({ muted: false, paused: false, volume: 1 });
    expect(first.audioBytes).toBeGreaterThan(0);
    const detached = page.waitForEvent('framedetached', frame => frame.url().startsWith('https://www.youtube-nocookie.com/embed/'));
    await watch(page, '哔哩哔哩');
    await detached;
    await expect(controllers).toHaveCount(0);
    await expect(page.locator(viewer + ' iframe')).toHaveCount(1);
    await expect.poll(async () => (await mediaState(page)).t).toBe(8);
    await frame('哔哩哔哩').getByRole('button', { name: '播放样本' }).click();
    await expect(controllers).toHaveCount(1);
    const secondController = await controllers.getAttribute('data-id');
    await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(8.5);
    const second = await mediaState(page);
    expect(second.audioBytes).toBeGreaterThan(0);
    expect(second).toMatchObject({ muted: false, paused: false, volume: 1 });
    await expect(frame('哔哩哔哩').getByRole('button', { name: '重播' })).toBeVisible();
    const end = await mediaState(page);
    expect(end.ended).toBe(true);
    expect(end.t).toBeCloseTo(end.duration);
    expect(end.frames).toBeGreaterThan(second.frames);
    await frame('哔哩哔哩').getByRole('button', { name: '重播' }).click();
    await expect.poll(async () => (await mediaState(page)).t).toBeLessThan(2);
    await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(.4);
    await button(page, '关闭观看').press('Enter');
    await expect(controllers).toHaveCount(0);
    expect(await history(page, workspace)).toEqual(before);
    writeFileSync(info.outputPath('sound-and-end.json'), JSON.stringify({ first, second, end, firstController, secondController, controllersAfterSwitch: 0, controllersAfterClose: 0 }));
  } finally { await diagnostics.close(); }
});

test('Mac 切到独立临时应用时播放进度、解码画面和音轨继续推进', async ({ page, workspace, browser }, info) => {
  test.skip(process.platform !== 'darwin' || info.project.use.headless !== false, '需要 macOS 有窗桌面');
  const session = await browser.newBrowserCDPSession();
  const { arguments: args } = await session.send('Browser.getBrowserCommandLine');
  await session.detach();
  expect(args.filter(arg => defaultBackgroundFlags.includes(arg) || arg === '--mute-audio')).toEqual([]);
  const frame = await controlledPlayer(page);
  await add(page, yt);
  const app = join(workspace.directory, 'PlaybackFocus.app');
  execFileSync('/usr/bin/osacompile', ['-o', app, '-e', 'on run', '-e', 'activate', '-e',
    'display dialog "正在检查工作台后台播放" buttons {"完成"} giving up after 5', '-e', 'end run']);
  await watch(page, 'YouTube');
  await frame('YouTube').getByRole('button', { name: '播放样本' }).click();
  const exited = promisify(execFile)('/usr/bin/open', ['-n', '-W', app]);
  const foreground = (): { bundle: string; pid: number } => JSON.parse(execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e',
    'ObjC.import("AppKit"); const app=$.NSWorkspace.sharedWorkspace.frontmostApplication; JSON.stringify({bundle:app.bundleURL.path.js,pid:app.processIdentifier})'], { encoding: 'utf8' }));
  let pid = 0;
  let before, after;
  try {
    const bundle = realpathSync(app);
    await expect.poll(() => realpathSync(foreground().bundle), { timeout: 8000 }).toBe(bundle);
    pid = foreground().pid;
    before = await mediaState(page);
    await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(before!.t + 1);
    after = await mediaState(page);
    expect(foreground().pid).toBe(pid);
    expect(after.frames).toBeGreaterThan(before.frames);
    expect(after.audioBytes).toBeGreaterThan(before.audioBytes);
    expect(after).toMatchObject({ muted: false, volume: 1, paused: false });
  } finally { await exited; }
  expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
  writeFileSync(info.outputPath('mac-background.json'), JSON.stringify({ foreground: 'PlaybackFocus.app', pid, exited: true, absentChromeFlags: defaultBackgroundFlags, before, after }));
});

test('临时失败按观测位置重试，禁嵌和无事件播放器提供键盘出口', async ({ page, workspace }, info) => {
  const frame = await controlledPlayer(page);
  await page.context().route(bili, route => route.fulfill({ body: '原页面', contentType: 'text/plain' }));
  await add(page, yt);
  await add(page, bili);
  await expect.poll(async () => (await workspace.state()).videos?.every(v => v.content.metadataAttempted)).toBe(true);
  const before = await history(page, workspace);
  await watch(page, 'YouTube');
  await frame('YouTube').getByRole('button', { name: '播放样本' }).click();
  await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(2.5);
  await frame('YouTube').getByRole('button', { name: '临时失败' }).click();
  const panel = page.locator('.canvas-video-recovery');
  await expect(panel).toContainText(/中断位置 [2-9] 秒继续/);
  const seconds = Number((await panel.innerText()).match(/中断位置 (\d+)/)![1]);
  await expect(button(page, '重试播放')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await mediaState(page)).t).toBe(seconds);
  await frame('YouTube').getByRole('button', { name: '禁止嵌入' }).click();
  await expect(panel).toContainText('站点禁止在工作台嵌入');
  await expect(panel).not.toContainText('重试');
  await expect(button(page, '重试播放')).toHaveCount(0);
  await expect(button(page, '打开原页')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(button(page, '关闭观看')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button(page, 'YouTube视频链接')).toBeFocused();
  await watch(page, '哔哩哔哩');
  await frame('哔哩哔哩').getByRole('button', { name: '播放样本' }).click();
  await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(8.5);
  await button(page, '播放遇到问题？').press('Enter');
  await expect(panel).toContainText('重试将从分享起点 8 秒开始');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await mediaState(page)).t).toBe(8);
  await button(page, '播放遇到问题？').press('Enter');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(button(page, '打开原页')).toBeFocused();
  await openOriginalPage(page, button(page, '打开原页'), bili, info, { keyboard: true });
  expect(await history(page, workspace)).toEqual(before);
});

test('无分享起点且无进度报告时，重试前说明从开头开始', async ({ page, workspace }) => {
  await controlledPlayer(page);
  await add(page, 'https://www.bilibili.com/video/BV1xx411c7mD/');
  await watch(page, '哔哩哔哩');
  await button(page, '播放遇到问题？').press('Enter');
  await expect(page.locator('.canvas-video-recovery')).toContainText('重试将从开头开始');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await mediaState(page)).t).toBe(0);
  expect((await workspace.state()).videos).toHaveLength(1);
});

test('播放中删除、撤销、切项目和重启，封面与连线恢复后从分享起点观看', async ({ page, workspace }) => {
  const frame = await controlledPlayer(page);
  await createTestProject(page, '其他研究');
  const source = page.getByRole('tab', { name: '未命名研究', exact: true });
  await source.click();
  await add(page, bili);
  const cover = button(page, '哔哩哔哩视频链接');
  await expect(cover).toContainText('竖屏分 P');
  await cover.locator('.canvas-video-title').click();
  await button(page, '重试封面').click();
  await expect(cover.locator('img')).toBeVisible();
  const state = await workspace.state(), video = state.videos![0]!;
  await workspace.execute(page, { type: 'connector.create', projectId: state.project.id, commandId: crypto.randomUUID(), expected: null,
    payload: { id: 'video-line', path: 'straight', start: { kind: 'bound', itemId: video.item.id, side: 'right' }, end: { kind: 'free', point: { x: 650, y: 240 } } } });
  await page.reload();
  const line = page.locator('.canvas-connector[data-connector-id="video-line"]');
  await expect(line).toBeVisible();
  const before = await workspace.state();
  async function start() {
    await watch(page, '哔哩哔哩');
    await expect.poll(async () => (await mediaState(page)).t).toBe(8);
    await frame('哔哩哔哩').getByRole('button', { name: '播放样本' }).click();
    await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(9);
  }
  await start();
  await button(page, '关闭观看').press('Delete');
  await expect(cover).toHaveCount(0);
  await expect(page.locator(viewer)).toHaveCount(0);
  await expect(line).toHaveCount(0);
  await button(page, '撤销').click();
  await expect(cover.locator('img')).toBeVisible();
  await expect(line).toBeVisible();
  await expect(page.locator(viewer)).toHaveCount(0);
  const restored = await workspace.state();
  const { id, start: from, end, style, path } = before.connectors![0]!;
  expect(restored.connectors).toMatchObject([{ id, start: from, end, style, path }]);
  expect(restored.videos).toMatchObject([{ id: video.id, content: video.content, item: {
    id: video.item.id, pose: video.item.pose, createdOrder: video.item.createdOrder,
  } }]);
  await start();
  await page.getByRole('tab', { name: '其他研究', exact: true }).click();
  await expect(page.locator(viewer)).toHaveCount(0);
  await source.click();
  await expect(cover).toBeVisible();
  await expect(page.locator(viewer)).toHaveCount(0);
  await start();
  await workspace.restart();
  await workspace.open(page);
  await expect(cover.locator('img')).toBeVisible();
  await expect(line).toBeVisible();
  await expect(page.locator(viewer)).toHaveCount(0);
  await start();
});

test('首次缓冲暂报零时从分享起点重试，播过后明确回零则保留实际开头', async ({ page, workspace }) => {
  const frame = await controlledPlayer(page);
  await add(page, yt);
  await watch(page, 'YouTube');
  const external = frame('YouTube');
  await external.getByRole('button', { name: '缓冲后失败' }).click();
  const panel = page.locator('.canvas-video-recovery');
  await expect(panel).toContainText('重试将从分享起点 1 秒开始');
  await button(page, '重试播放').press('Enter');
  await expect.poll(async () => (await mediaState(page)).t).toBe(1);
  await external.getByRole('button', { name: '播放样本' }).press('Enter');
  await expect(external.getByRole('button', { name: '正在播放' })).toBeVisible();
  await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(2);
  await external.getByRole('button', { name: '暂停在开头' }).click();
  await expect.poll(async () => (await mediaState(page)).t).toBe(0);
  await external.getByRole('button', { name: '临时失败' }).click();
  await expect(panel).toContainText('中断位置 0 秒继续');
  expect((await workspace.state()).videos).toHaveLength(1);
});

test('210px 画布右缘的帮助、原页和关闭完整可操作，播放器保留最小画面', async ({ page, workspace }, info) => {
  await controlledPlayer(page);
  await page.setViewportSize({ width: 210, height: 740 });
  await button(page, '添加视频链接').press('Enter');
  const dialog = page.getByRole('dialog', { name: '添加视频链接' });
  await dialog.getByLabel('视频链接').fill(yt);
  await dialog.getByRole('button', { name: '添加', exact: true }).press('Enter');
  await expect(dialog).toBeHidden();
  await watch(page, 'YouTube');
  const pane = (await page.locator('.react-flow').boundingBox())!;
  const shell = (await page.locator(viewer).boundingBox())!;
  expect(pane.width).toBe(210);
  expect(shell.x + shell.width).toBeCloseTo(pane.x + pane.width, 0);
  const screen = (await page.locator(viewer + ' iframe').boundingBox())!;
  expect(Math.min(screen.width, screen.height)).toBeGreaterThanOrEqual(200);
  const controls = [];
  for (const name of ['播放遇到问题？', '打开原页', '关闭观看']) {
    const control = button(page, name);
    const box = (await control.boundingBox())!;
    controls.push({ name, box });
  }
  writeFileSync(info.outputPath('narrow-header.json'), JSON.stringify({ pane, shell, screen, controls }));
  for (const { name, box } of controls) {
    expect(box.x).toBeGreaterThanOrEqual(pane.x);
    expect(box.x + box.width, name).toBeLessThanOrEqual(pane.x + pane.width);
    expect(box.y + box.height).toBeLessThanOrEqual(screen.y);
    await button(page, name).click({ trial: true });
  }
  await button(page, '播放遇到问题？').click();
  await expect(button(page, '重试播放')).toBeFocused();
  await button(page, '关闭观看').click();
  await expect(page.locator(viewer)).toHaveCount(0);
  expect((await workspace.state()).videos).toHaveLength(1);
});
