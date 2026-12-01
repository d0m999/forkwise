import { execFile, execFileSync } from 'node:child_process';
import { realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { add, controlledPlayer, mediaState, watch, yt } from './video-playback-fixture';
import { expect, test } from './writing-board-fixture';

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
