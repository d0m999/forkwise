import { execFile, execFileSync } from 'node:child_process';
import { realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { add, button, controlledPlayer, mediaState, clickSampleButton, watch, yt } from './video-playback-fixture';
import { expect, place, test } from './writing-board-fixture';

const defaultBackgroundFlags = ['--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'];
test.use({ metadataTransport: true, launchOptions: {
  ignoreDefaultArgs: defaultBackgroundFlags,
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}),
} });

test('Mac 切到独立临时应用时播放进度、解码画面和音轨继续推进', async ({ page, workspace, browser }, info) => {
  test.skip(process.platform !== 'darwin' || info.project.use.headless !== false, '需要 macOS 有窗桌面');
  const session = await browser.newBrowserCDPSession();
  const { arguments: args } = await session.send('Browser.getBrowserCommandLine');
  await session.detach();
  expect(args.filter(arg => defaultBackgroundFlags.includes(arg) || arg === '--mute-audio')).toEqual([]);
  const frame = await controlledPlayer(page);
  await place(page, '边看边记', 80, 130);
  await add(page, yt);
  const app = join(workspace.directory, 'PlaybackFocus.app');
  execFileSync('/usr/bin/osacompile', ['-o', app, '-e', 'on run', '-e', 'activate', '-e',
    'display dialog "正在检查工作台后台播放" buttons {"完成"} giving up after 5', '-e', 'end run']);
  await watch(page, 'YouTube');
  await clickSampleButton(frame('YouTube'), '播放样本');
  const media = frame('YouTube').locator('video'), original = await media.elementHandle();
  await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(1.2);
  await clickSampleButton(frame('YouTube'), '暂停样本');
  const paused = await mediaState(page);
  expect(paused.paused).toBe(true);
  for (const action of ['小窗观看', '全屏观看', '返回小窗', '回到画布']) {
    await button(page, action).press('Enter');
    expect(await mediaState(page)).toMatchObject({ t: paused.t, paused: true });
  }
  await clickSampleButton(frame('YouTube'), '播放样本');
  const pane = (await page.locator('.react-flow').boundingBox())!;
  await page.mouse.move(pane.x + 20, pane.y + 65);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(pane.x + pane.width - 20, pane.y + 65, { steps: 8 });
  await page.mouse.up({ button: 'middle' });
  await expect(page.getByRole('navigation', { name: '视野外视频控制' })).toBeVisible();
  await expect.poll(async () => (await mediaState(page)).audioBytes).toBeGreaterThan(paused.audioBytes);
  const outside = await mediaState(page);
  await button(page, '定位视频').press('Enter');
  await button(page, '小窗观看').press('Enter');
  await button(page, '边看边记').click();
  await button(page, '编辑正文').press('Enter');
  const body = page.getByRole('textbox', { name: '卡片正文', exact: true });
  await body.fill('保留这次观看');
  await expect(button(page, '与画布并排')).toBeVisible();
  await expect(button(page, '回到画布')).toBeInViewport();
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
  expect(await media.evaluate((el, first) => el === first, original)).toBe(true);
  await button(page, '关闭观看').press('Enter');
  await expect(button(page, '与画布并排')).toBeFocused();
  const selectionRenderer = '.workspace > iframe:only-of-type[src="/workspace/selection-export-renderer"][title="选区图像渲染"][aria-hidden="true"][tabindex="-1"]:not([srcdoc])';
  await expect(page.locator(`iframe:not(${selectionRenderer}), video, .canvas-video-viewer`)).toHaveCount(0);
  await expect(body).toHaveText('保留这次观看');
  writeFileSync(info.outputPath('mac-background.json'), JSON.stringify({ paused, outside, closed: true, sameMedia: true, foreground: 'PlaybackFocus.app', pid, exited: true, absentChromeFlags: defaultBackgroundFlags, before, after }));
});
