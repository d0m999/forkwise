import { readFileSync } from 'node:fs';
import { expect, type FrameLocator, type Page } from '@playwright/test';
import { providerFrame } from './video-player-fixture';

export const yt = 'https://youtu.be/M7lc1UVf-VE?t=1';
export const viewer = '.canvas-video-viewer';
// Original 12-second FFmpeg testsrc2 (96x64 at 8 fps) and 440 Hz sine sample, dedicated to CC0.
const sample = readFileSync(new URL('./fixtures/video-tone.webm', import.meta.url)).toString('base64');
export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

export async function add(page: Page, url: string) {
  await button(page, '添加视频链接').click();
  const dialog = page.getByRole('dialog', { name: '添加视频链接' });
  await dialog.getByLabel('视频链接').fill(url);
  await dialog.getByRole('button', { name: '添加', exact: true }).click();
  await expect(dialog).toBeHidden();
}

export async function watch(page: Page, site: string) {
  await button(page, site + '视频链接').press('Enter');
  await expect(page.locator(viewer)).toBeVisible();
  const enlarge = button(page, '放大观看');
  if (await enlarge.isVisible()) await enlarge.press('Enter');
  await expect(page.locator(viewer + ' iframe')).toBeVisible();
}

export async function controlledPlayer(page: Page, terminalError: 100 | 101 | 150 = 101) {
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
    <button id="play">播放样本</button><button id="pause">暂停样本</button><button id="temporary">临时失败</button><button id="blocked">${terminalError === 100 ? '视频不可用' : '禁止嵌入'}</button><button id="buffer">缓冲后失败</button><button id="begin">暂停在开头</button>
    <script>
      const query = new URLSearchParams(location.search), media = document.querySelector('video');
      const origin = query.get('origin');
      const notify = data => { if (origin) parent.postMessage(data, origin); };
      media.onloadedmetadata = () => { media.currentTime = Number(query.get('start') || query.get('t') || 0); };
      media.ontimeupdate = () => notify({time:media.currentTime, state:media.ended?0:media.paused?2:1});
      media.onended = () => play.textContent = '重播';
      document.addEventListener('pointermove', event => {
        if (event.isTrusted && event.target instanceof HTMLButtonElement)
          event.target.dataset.lastPointerMove = String(event.timeStamp);
      });
      play.onclick = () => { play.textContent = '正在播放'; media.play().catch(error => { play.textContent = error.name; }); };
      pause.onclick = () => { media.pause(); play.textContent = '播放样本'; };
      temporary.onclick = () => { notify({error:5}); };
      blocked.onclick = () => { notify({error:${terminalError}}); };
      buffer.onclick = () => { notify({state:3,time:0}); notify({error:5}); };
      begin.onclick = () => { media.pause(); media.currentTime = 0; };
    </script>` }));
  return (site: string) => providerFrame(page, site);
}

export async function clickSampleButton(frame: FrameLocator, name: string, options?: { restoreHeadlessSurface: boolean }) {
  const control = frame.getByRole('button', { name, exact: true });
  const previous = await control.getAttribute('data-last-pointer-move');
  // The provider document can be ready before Chrome routes pointer input to
  // its surface. Observe a fresh trusted move on this control before one click.
  let x = 8;
  await expect.poll(async () => {
    x = x === 8 ? 12 : 8;
    await control.hover({ position: { x, y: 8 } });
    const current = await control.getAttribute('data-last-pointer-move');
    if (current !== null && current !== previous) return true;
    // 全屏缩放切回内嵌后，无窗 Chromium 偶尔仍把移动交给外层 iframe。
    // 仅恢复该测试页的输入，下一轮仍须在样本按钮收到新的受信移动。
    if (options?.restoreHeadlessSurface) {
      console.warn('播放器未收到受信移动，重新激活无窗测试页');
      await control.page().bringToFront();
    }
    return false;
  }).toBe(true);
  await control.click({ position: { x, y: 8 } });
}

export async function mediaState(page: Page) {
  const site = (await page.locator(viewer).getAttribute('aria-label'))?.endsWith(' YouTube') ? 'YouTube' : '哔哩哔哩';
  return providerFrame(page, site).locator('video').evaluate(element => {
    const media = element as HTMLVideoElement & { webkitAudioDecodedByteCount: number };
    return { t: media.currentTime, ended: media.ended, duration: media.duration, frames: media.getVideoPlaybackQuality().totalVideoFrames,
      audioBytes: media.webkitAudioDecodedByteCount, muted: media.muted, volume: media.volume, paused: media.paused };
  });
}
