import type { Locator, Page } from '@playwright/test';
import type { ProjectHistory } from '../../backend/src/mapping/history-contracts';
import { CANVAS_CLIPBOARD_TYPE } from '../src/canvas-snapshot';
import { createTestProject } from './project-fixture';
import { expect, place, test } from './writing-board-fixture';

const youtube = 'https://youtu.be/M7lc1UVf-VE?t=75';
const youtubeShare = youtube + '&si=QqipewDsWGYCPwku';
const youtubeCopy = 'https://youtu.be/fNk_zzaMoSs?si=sHaR3T0k3nABCD12';
const bili = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&start_progress=75000';
const biliShareUrl = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&share_source=copy_web';
const biliShare = `【【系列】测试视频（第 2 集）】 ${biliShareUrl}`;
const biliDivisionShare = `【Python 的 9//2 为什么等于 4？】 ${biliShareUrl}`;
const separatedShares = [`${youtubeCopy}、${biliShareUrl}`, `${biliShareUrl}、${youtubeCopy}`];
const shareWithSource = youtubeCopy + '。另见https://www.sec.gov/edgar/search';
const shareWithBareSource = youtubeCopy + '。另见www.sec.gov/edgar/search';
const shareAfterClosedValue = youtubeCopy + '&return=(https://example.org/doc)。另见https://www.sec.gov/edgar/search';
const trackedBilibiliUrl = biliShareUrl + '&vd_source=0123456789abcdef0123456789abcdef';
const copiedTokenNotes = [youtubeCopy + ',另见www.sec.gov', trackedBilibiliUrl + ',另见www.sec.gov',
  trackedBilibiliUrl + '。看完标注', `【测试视频】 ${trackedBilibiliUrl}。看完标注`,
  youtubeCopy + '。12月复盘时用', biliShareUrl + '。TODO：补笔记', trackedBilibiliUrl + '（看完补笔记）'];
const relativeValueNote = youtubeCopy + '&ref=//intranet/docs,另见https://www.sec.gov';
const versionLink = youtube + '&utm_content=version:1.2.3.4';
const titledIntranetSource = `【资料：//intranet:8443/report】 ${biliShareUrl}`;
const biliPreciseUrl = biliShareUrl + '&t=75';
const biliPreciseShare = `【【系列】测试视频（第 2 集）】 【精准空降到 01:15】${biliPreciseUrl}`;
const biliJapaneseUrl = biliPreciseUrl.replace('/video/', '/ja/video/');
const biliJapaneseShare = `【【シリーズ】テスト動画】 【正確に01:15にジャンプ】${biliJapaneseUrl}`;
const biliAppShare = '【【官方 MV】Never Gonna Give You Up - Rick Astley-哔哩哔哩】 https://b23.tv/5x4wy5f';
const linkError = '请粘贴 YouTube 或哔哩哔哩的视频直链，或含直链的原生分享文案。';
const avId = 'av7189199917703859514';
const av = 'https://www.bilibili.com/video/' + avId + '/?p=4&t=76';
const article = 'https://example.com/article?chapter=1';
const videoNodes = (page: Page) => page.locator('.react-flow__node-canvasVideo');
const saved = (page: Page) => expect(page.locator('.save-state').getByRole('status', { includeHidden: true })).toHaveText('已保存到本机');

function deliver(target: Locator, payload: { text: string; html?: string; custom?: string; file?: { name: string; type: string; text: string } }) {
  return target.evaluate((element, { text, html, custom, file, canvasType }) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    if (html) data.setData('text/html', html);
    if (custom) data.setData(canvasType, custom);
    if (file) data.items.add(new File([file.text], file.name, { type: file.type }));
    const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    return { prevented: event.defaultPrevented, trusted: event.isTrusted, types: data.types };
  }, { ...payload, canvasType: CANVAS_CLIPBOARD_TYPE });
}

async function makeTextPaste(page: Page, headed: boolean) {
  if (headed) {
    await page.evaluate(() => Object.defineProperty(navigator.clipboard, 'read', {
      configurable: true, value: async () => { throw new DOMException('fixture clipboard read unavailable', 'NotAllowedError'); },
    }));
    return async (text: string) => {
      const result = await deliver(page.locator('.react-flow__pane'), { text });
      expect(result).toMatchObject({ prevented: true, trusted: false, types: ['text/plain'] });
    };
  }
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  return async (text: string) => {
    await page.evaluate(async value => {
      await navigator.clipboard.writeText(value);
      Reflect.set(window, '__videoPaste', new Promise(resolve => window.addEventListener('paste', event => resolve({
        text: event.clipboardData?.getData('text/plain'), trusted: event.isTrusted,
      }), { once: true, capture: true })));
    }, text);
    await page.locator('.canvas').press('Meta+v');
    expect(await page.evaluate(() => Reflect.get(window, '__videoPaste'))).toEqual({ text, trusted: true });
  };
}

test('画布粘贴两站分享，独立身份在撤销、重做和同库重开后可读回', async ({ page, workspace }, info) => {
  const headed = info.project.use.headless === false;
  const textPaste = await makeTextPaste(page, headed);
  const external: string[] = [];
  await page.route(url => /^https?:$/.test(url.protocol) && url.origin !== workspace.origin, route => {
    external.push(route.request().url()); return route.abort();
  });
  const how = headed ? 'isolated DataTransfer and denied async clipboard fallback' : 'Chromium memory clipboard and trusted keyboard paste';
  const build = await (await page.request.get(workspace.origin + '/api/workspace/backup')).json();
  const encoded = youtube + '&return=https%3A%2F%2Fexample.org%2Fcallback%3Fsection%3D2';
  const nested = youtube + '&ref=https://example.org/a,b?redirect=//www.other.org/path';
  const samples = [
    [youtubeShare, youtubeShare, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [encoded, encoded, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [nested, nested, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [versionLink, versionLink, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [bili, bili, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [av, av, '哔哩哔哩', avId, 76, 4],
    [biliShare, biliShareUrl, '哔哩哔哩', 'BV1xx411c7mD', null, 2],
    [biliDivisionShare, biliShareUrl, '哔哩哔哩', 'BV1xx411c7mD', null, 2],
    [biliJapaneseShare, biliJapaneseUrl, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [biliPreciseShare, biliPreciseUrl, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [biliPreciseShare, biliPreciseUrl, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
  ] as const;

  for (const [index, [text, originalUrl, site, contentId, startSeconds, part]] of samples.entries()) {
    await textPaste(text);
    await expect(videoNodes(page)).toHaveCount(index + 1);
    await saved(page);
    const value = (await workspace.state()).videos!.at(-1)!;
    expect(value.content).toEqual({ originalUrl, site, contentId, startSeconds, part, title: null, coverAssetId: null });
    await expect(videoNodes(page).locator(`[title=${JSON.stringify(originalUrl)}]`).last()).toHaveText(originalUrl);
  }
  const state = await workspace.state();
  const videos = state.videos!;
  expect(state.cards).toEqual([]);
  expect(new Set(videos.map(value => value.id)).size).toBe(samples.length);
  expect(new Set(videos.map(value => value.item.id)).size).toBe(samples.length);
  const history: ProjectHistory = await (await page.request.get(workspace.origin + '/api/mapping/projects/' + state.project.id + '/history')).json();
  expect(history.undo.map(({ label, target }) => [label, target.id])).toEqual(videos.map(video => ['video.create', video.id]));

  const identity = (values: typeof videos) => values.map(({ id, item, content }) => ({ id, itemId: item.id, pose: item.pose, content }));
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(videoNodes(page)).toHaveCount(samples.length - 1);
  expect(identity((await workspace.state()).videos!)).toEqual(identity(videos.slice(0, -1)));
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expect(videoNodes(page)).toHaveCount(samples.length);
  expect(identity((await workspace.state()).videos!)).toEqual(identity(videos));

  await workspace.restart();
  await workspace.open(page);
  await expect(videoNodes(page)).toHaveCount(samples.length);
  await expect(videoNodes(page).getByText(biliPreciseUrl, { exact: true })).toHaveCount(2);
  expect(identity((await workspace.state()).videos!)).toEqual(identity(videos));
  expect(external).toEqual([]);
  await info.attach('video-paste-reopen', { body: JSON.stringify({ how, build: build.version, projectId: state.project.id,
    identities: identity(videos), externalRequests: external.length }), contentType: 'application/json' });
  if (headed) await info.attach('video-paste-reopen-canvas', { body: await page.screenshot(), contentType: 'image/png' });
});

test('普通说明、多网址及暂未识别的分享在画布保留完整原文', async ({ page, workspace }, info) => {
  const textPaste = await makeTextPaste(page, info.project.use.headless === false);
  const notes = [
    `  主视频：${youtube}\n备用：${bili}\n仍待研究  `,
    ...separatedShares,
    shareWithSource,
    shareWithBareSource,
    shareAfterClosedValue,
    ...copiedTokenNotes,
    relativeValueNote,
    youtubeCopy + '。看完标注',
    titledIntranetSource,
    `这是周会材料：${youtubeShare}\n请先看这段。`,
    `[观看视频](${youtube} "周会材料")`,
    `[文件名：readme.md](#notes)\n视频：${bili}`,
    `[文件名：CONTRIBUTING.md](#notes)\n视频：${youtube}`,
    `视频：${youtube}\n参考 2:www.bilibili.com/video/BV1xx411c7mD?p=2`,
    `视频：${bili}\n原文: www.sec.gov:443/edgar/search`,
    `视频：<${bili}> 分 P（&p=3）`,
    `视频：${youtube}。起播参数（?t=42）`,
    '视频：https://www.youtube.com/watch?v=fNk_zzaMoSs 播放列表参数 &list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi&index=1',
    `${biliPreciseShare}\n${article}`,
    `【另见 www.sec.gov/edgar/search】 ${biliShareUrl}`,
    `【另见 ftp://ftp.gnu.org/gnu/】 ${biliShareUrl}`,
    biliAppShare,
    'https://www.douyin.com/video/7189199917703859514?t=75',
    'https://www.xiaohongshu.com/explore/698c6fae000000001a021826',
    article,
  ];
  for (const [index, text] of notes.entries()) {
    await test.step(text, async () => {
      await textPaste(text);
      await expect.poll(async () => (await workspace.state()).cards.length).toBe(index + 1);
      await saved(page);
    });
  }
  const state = await workspace.state();
  expect(state.cards.map(card => card.body.blocks.map(block => block.text).join('\n'))).toEqual(notes);
  expect(state.videos).toEqual([]);
  await expect(videoNodes(page)).toHaveCount(0);
});

test('显式添加与粘贴使用相同分享格式，其他输入留在对话框', async ({ page, workspace }) => {
  const open = page.getByRole('button', { name: '添加视频链接', exact: true });
  await open.click();
  const dialog = page.getByRole('dialog', { name: '添加视频链接' });
  const input = dialog.getByLabel('视频链接');
  const submit = dialog.getByRole('button', { name: '添加', exact: true });
  for (const text of [`周会材料：${youtube}`, `[观看视频](${bili})`, `${biliPreciseShare}\n${article}`, ...separatedShares, shareWithSource,
    shareWithBareSource, shareAfterClosedValue, ...copiedTokenNotes, relativeValueNote, titledIntranetSource, biliAppShare, article]) {
    await input.fill(text);
    await submit.click();
    await expect(dialog.getByRole('alert')).toHaveText(linkError);
    await expect(input).toHaveValue(text);
    await expect(videoNodes(page)).toHaveCount(0);
  }
  for (const [index, [text, originalUrl, startSeconds, part]] of ([
    [youtubeShare, youtubeShare, 75, null],
    [versionLink, versionLink, 75, null],
    [biliShare, biliShareUrl, null, 2],
    [biliDivisionShare, biliShareUrl, null, 2],
    [biliPreciseShare, biliPreciseUrl, 75, 2],
  ] as const).entries()) {
    if (index > 0) await open.click();
    await input.fill(text);
    await submit.click();
    await expect(dialog).toBeHidden();
    await expect(videoNodes(page)).toHaveCount(index + 1);
    await saved(page);
    expect((await workspace.state()).videos!.at(-1)!.content).toMatchObject({ originalUrl, startSeconds, part });
  }
  expect((await workspace.state()).cards).toEqual([]);
});

test('画布快照、图片、富文本和编辑焦点保持粘贴优先级', async ({ page, workspace }, info) => {
  const headed = info.project.use.headless === false;
  const textPaste = await makeTextPaste(page, headed);
  const pane = page.locator('.react-flow__pane');
  const projectId = (await workspace.state()).project.id;
  await place(page, '原卡用于快照', 90, 110);
  const cardItem = (await workspace.state()).cards[0]!.item.id;
  const card = page.locator(`.react-flow__node-thought[data-id="${cardItem}"]`);
  await page.evaluate(() => {
    let items: ClipboardItem[] = [];
    Object.defineProperties(navigator.clipboard, {
      read: { configurable: true, value: async () => items },
      write: { configurable: true, value: async (next: ClipboardItem[]) => { items = next; } },
    });
  });
  await page.getByRole('button', { name: '原卡用于快照', exact: true }).click();
  await page.getByRole('button', { name: '复制', exact: true }).click();
  await page.getByRole('menuitem', { name: '复制到剪贴板', exact: true }).click();
  const raw = await page.evaluate(async type => {
    const item = (await navigator.clipboard.read()).find(value => value.types.includes(type));
    return item && (await item.getType(type)).text();
  }, CANVAS_CLIPBOARD_TYPE);
  expect(raw).toBeTruthy();
  expect(await deliver(pane, { text: youtube, custom: raw! })).toMatchObject({ prevented: true });
  await expect(page.getByRole('button', { name: '原卡用于快照', exact: true })).toHaveCount(2);
  await saved(page);
  expect((await workspace.state()).cards).toHaveLength(2);
  await expect(videoNodes(page)).toHaveCount(0);

  // The custom MIME can be unavailable on the event itself. Match the text before using the async snapshot.
  await page.evaluate(({ type, raw, text }) => {
    const item = new ClipboardItem({ [type]: new Blob([raw], { type }) });
    Object.defineProperties(navigator.clipboard, {
      read: { configurable: true, value: async () => [item] },
      readText: { configurable: true, value: async () => text },
    });
  }, { type: CANVAS_CLIPBOARD_TYPE, raw: raw!, text: youtube });
  expect(await deliver(pane, { text: youtube })).toMatchObject({ prevented: true });
  await expect(page.getByRole('button', { name: '原卡用于快照', exact: true })).toHaveCount(3);
  await saved(page);
  await expect(videoNodes(page)).toHaveCount(0);
  await page.evaluate(() => {
    Reflect.deleteProperty(navigator.clipboard, 'read');
    Reflect.deleteProperty(navigator.clipboard, 'readText');
    Reflect.deleteProperty(navigator.clipboard, 'write');
    // Subsequent plain synthetic events should not query the host system clipboard.
    Object.defineProperty(navigator.clipboard, 'read', { configurable: true, value: async () => [] });
  });

  expect(await deliver(pane, { text: youtube, html: '<strong>富文本有视频字样</strong>' })).toMatchObject({ prevented: false });
  expect(await deliver(pane, { text: youtube, file: { name: '资料.pdf', type: 'application/pdf', text: '测试文件' } }))
    .toMatchObject({ prevented: false });
  expect((await workspace.state()).cards).toHaveLength(3);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"><rect width="30" height="20" fill="green"/></svg>';
  expect(await deliver(pane, { text: youtube, file: { name: '优先图片.svg', type: 'image/svg+xml', text: svg } }))
    .toMatchObject({ prevented: true });
  await expect(page.getByRole('img', { name: '优先图片.svg', exact: true })).toBeVisible();
  await saved(page);

  await card.getByRole('button', { name: '原卡用于快照', exact: true }).dblclick();
  const title = page.getByRole('textbox', { name: '卡片标题', exact: true });
  await title.focus();
  // An event aimed at the canvas must still defer to the editing active element.
  expect(await deliver(pane, { text: youtube })).toMatchObject({ prevented: false });
  if (!headed) {
    await page.evaluate(value => navigator.clipboard.writeText(value), youtube);
    await title.press('Meta+a');
    await title.press('Meta+v');
    await expect(title).toHaveValue(youtube);
  }
  await title.press('Escape');
  await card.getByRole('button', { name: '编辑正文', exact: true }).click();
  const body = page.getByRole('textbox', { name: '卡片正文', exact: true });
  await body.click();
  await deliver(body, { text: youtube, html: `<p><strong>${youtube}</strong></p>` });
  await expect(body).toContainText(youtube);
  await expect(body.locator('strong')).toHaveText(youtube);
  await page.getByRole('button', { name: '关闭正文', exact: true }).click();
  await saved(page);

  const chatStatus = (url: URL) => url.pathname === '/api/agent-chat/status';
  await page.route(chatStatus, route => route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  await chat.getByRole('button', { name: '新建对话' }).click();
  const message = chat.getByRole('textbox', { name: '消息' });
  await message.focus();
  expect(await deliver(pane, { text: youtube })).toMatchObject({ prevented: false });
  if (!headed) {
    await page.evaluate(value => navigator.clipboard.writeText(value), youtube);
    await message.press('Meta+v');
    await expect(message).toHaveValue(youtube);
  } else {
    expect(await deliver(message, { text: youtube })).toMatchObject({ prevented: false });
  }
  const beforeVideo = await workspace.state();
  expect(beforeVideo.project.id).toBe(projectId);
  expect(beforeVideo.cards).toHaveLength(3);
  expect(beforeVideo.images).toHaveLength(1);
  expect(beforeVideo.videos).toEqual([]);
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  await page.locator('.canvas').focus();
  await textPaste(youtube);
  await expect(videoNodes(page)).toHaveCount(1);
});

test('剪贴板探测期间切换研究时，晚到的普通文本不写到另一研究', async ({ page, workspace }) => {
  const pane = page.locator('.react-flow__pane');
  const before = await workspace.state();
  const clipboard = await page.evaluateHandle(() => {
    let calls = 0;
    let release!: (items: ClipboardItem[]) => void;
    const pending = new Promise<ClipboardItem[]>(resolve => { release = resolve; });
    Object.defineProperty(navigator.clipboard, 'read', { value: () => { calls++; return pending; } });
    return { calls: () => calls, release: () => release([]) };
  });
  expect(await deliver(pane, { text: youtube })).toMatchObject({ prevented: true });
  expect(await clipboard.evaluate(value => value.calls())).toBe(1);
  await createTestProject(page, '探测期间切换的研究');
  const newId = new URL(page.url()).searchParams.get('project')!;
  expect(newId).not.toBe(before.project.id);
  await clipboard.evaluate(value => value.release());
  // A second genuine input after the project switch proves the prior async path resumed.
  expect(await deliver(pane, { text: '新研究的普通文字' })).toMatchObject({ prevented: true });
  await expect.poll(async () => {
    const response = await page.request.get(workspace.origin + '/api/mapping/projects/' + newId);
    return (await response.json()).cards.map((card: { body: { blocks: { text: string }[] } }) => card.body.blocks[0]?.text);
  }).toEqual(['新研究的普通文字']);
  await saved(page);
  await expect(videoNodes(page)).toHaveCount(0);
  expect(await workspace.state()).toEqual(before);
});
