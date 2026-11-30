import type { Locator, Page } from '@playwright/test';
import type { ProjectHistory } from '../../backend/src/mapping/history-contracts';
import { CANVAS_CLIPBOARD_TYPE } from '../src/canvas-snapshot';
import { createTestProject } from './project-fixture';
import { expect, place, test } from './writing-board-fixture';

const youtube = 'https://youtu.be/M7lc1UVf-VE?t=75';
const youtubeShare = youtube + '&si=QqipewDsWGYCPwku';
const bili = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&start_progress=75000';
const biliShare = bili + '&share_source=copy_web';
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
  const share = `【研究片段-哔哩哔哩】 ${biliShare}，打开哔哩哔哩观看`;
  const embedded = youtube + '&return=(preview:https://example.com/clip?token=abc)&lang=zh';
  const encoded = youtube + '&return=https%3A%2F%2Fexample.org%2Fcallback%3Fsection%3D2';
  const callback = youtube + '&ref=https://example.org/a,b?redirect=//www.other.org/path';
  const pairedCallback = youtube + '&ref=https://example.org/oauth/authorize?items=（one）;redirect_uri=https://example.net/callback';
  const oauthRedirect = bili + '&ref=https://example.org/oauth/authorize?client_id=1;redirect_uri=https://example.net/callback';
  const samples = [
    [youtube, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`请看这段：${youtubeShare}。打开 YouTube 观看`, youtubeShare, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`资料清单（视频：${youtube}，供参考）`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`[观看视频](${youtube} "周会材料")`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`[附录](#appendix)\n视频：${bili}`, bili, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [`[目录](#https://example.org/path)\n视频：${youtube}`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${bili}\n[目录](README&period;md)`, bili, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [`[估值 P/E < 10](#readme.md)\n\n视频：<${youtube}>`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`[查看 (${bili})](#notes)`, bili, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [`[查看 (${bili}) 参数说明 ?page=2](#notes)`, bili, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [String.raw`[查看 \(${youtube}\)](#notes)`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`[查看 "<${bili}>"](#notes)`, bili, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [`[研究（参见 <${youtube}> 的业绩说明）](#notes)`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`[观看 ${youtube}。 # 重点](#notes)`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${youtube}；[附录](#manual "有说明，?sort=author")`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [String.raw`[看\[视频](${youtube} "周会\"材料")`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${youtube}.5。2分钟后讨论`, youtube + '.5', 'YouTube', 'M7lc1UVf-VE', 75.5, null],
    [`视频：${youtube}\n备注附在 report.pdf`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`参见：${youtube}&lang=en-US,zh-CN\n请先看原链接`, youtube + '&lang=en-US,zh-CN', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${youtube}&feature=youtu.be。复制链接，然后打开 YouTube 播放。`, youtube + '&feature=youtu.be',
      'YouTube', 'M7lc1UVf-VE', 75, null],
    [`来源：<${embedded}> 研究会上看`, embedded, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [encoded, encoded, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [callback, callback, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频1：<${pairedCallback}>`, pairedCallback, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频1：${oauthRedirect}`, oauthRedirect, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [youtube + '&utm_source=blog.www.example.org', youtube + '&utm_source=blog.www.example.org', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [bili, bili, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [`视频：${bili}&is_story_h5=false。复制链接后打开哔哩哔哩观看。`, bili + '&is_story_h5=false',
      '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [av, av, '哔哩哔哩', avId, 76, 4],
    [share, biliShare, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [share, biliShare, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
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
  await expect(videoNodes(page).getByText(biliShare, { exact: true })).toHaveCount(2);
  expect(identity((await workspace.state()).videos!)).toEqual(identity(videos));
  expect(external).toEqual([]);
  await info.attach('video-paste-reopen', { body: JSON.stringify({ how, build: build.version, projectId: state.project.id,
    identities: identity(videos), externalRequests: external.length }), contentType: 'application/json' });
  if (headed) await info.attach('video-paste-reopen-canvas', { body: await page.screenshot(), contentType: 'image/png' });
});

test('多网址、歧义和非两站视频保留原文及显式输入', async ({ page, workspace }, info) => {
  const textPaste = await makeTextPaste(page, info.project.use.headless === false);
  const notes = [
    `  主视频：${youtube}\n备用：${bili}\n仍待研究  `,
    `视频1=${youtube}／参考2=${article}`,
    `视频1=${youtube};视频2=www.bilibili.com/video/BV1xx411c7mD?p=2`,
    `视频1=${youtube}&ref=https://example.org/a,b?redirect=//www.other.org/path;视频2=www.bilibili.com/video/BV1xx411c7mD?p=2`,
    `Video1=${bili}&ref=https://example.org/a,b?redirect=//www.other.org/path;Video2=www.bilibili.com/video/BV1xx411c7mD?p=2`,
    `视频１：${youtube}&ref=https://example.org/clip;参考２=www.bilibili.com/video/BV1xx411c7mD?p=2`,
    `Main: ${youtube}&ref=https://example.org/clip;Backup=${bili}`,
    `视频１：<${bili}&ref=https://example.org/clip;参考２=${youtube}>`,
    `主视频：${youtube}&ref=https://example.org/clip;备用视频=[${bili}]`,
    `视频１：${bili}&ref=https://example.org/clip;视频２＝${youtube}`,
    `视频1：${youtube}&ref=https://example.org/clip;参考2＝//www.bilibili.com/video/BV1xx411c7mD?p=2`,
    `视频1：${bili}&ref=https://example.org/clip;配套资料2=https://www.iana.org/domains/example`,
    `链接1：${bili}&ref=https://example.org/clip;配套资料2=https://www.iana.org/domains/example`,
    `备用视频：${youtube}&ref=https://example.org/clip;视频2=${bili}`,
    `主视频：${youtube}&ref=https://example.org/clip;配套资料=https://www.iana.org/domains/example`,
    `视频1：${bili}&ref=https://example.org/clip;视频1=${youtube}`,
    `参考视频：${youtube}&ref=https://example.org/clip;主视频=${bili}`,
    `视频1：<${youtube}&ref=https://example.org/clip;资料2=${article}>`,
    `Video1: <${bili}&ref=https://example.org/clip;Article2=https://www.sec.gov/edgar/search/>`,
    `视频1：<${bili}&ref=https://example.org/oauth/authorize?items=（one）;视频2=${youtube}>`,
    `视频1：<${youtube}&ref=https://example.org/oauth/authorize?items=（one）;${bili}>`,
    `视频1：<${bili}&ref=https://example.org/oauth/authorize?items=（one）,https://www.iana.org/domains/example>`,
    `视频1：<${bili}&ref=https://example.org/oauth/authorize?items=（one）,www.iana.org/domains/example>`,
    `视频1：<${youtube}&ref=https://example.org/oauth/authorize?items=（one）;(${bili})>`,
    `视频1：<${bili}&ref=https://example.org/oauth/authorize?items=（one）;ftp://example.org/clip>`,
    `视频1：<${youtube}&ref=https://example.org/oauth/authorize?items=（one）;(ftp://example.org/clip)>`,
    `视频1：<${bili}&ref=https://example.org/oauth/authorize?items=（one）;参考2=[sftp://example.org/clip]>`,
    `主视频：${youtube}&ref=https://example.org/oauth/authorize?items=（one）;备份=(mailto:editor@example.org)`,
    `视频1：${youtube}&ref=https://example.org/oauth/authorize?items=（one）;[原文](ftp://example.org/clip)`,
    `[观看视频](<${bili}> "参考 https://www.sec.gov/a")`,
    `[观看视频](${bili}\u00a0"周会材料")`,
    `视频1：${bili}&ref=ftp://archive.example.org/assets;[原文](https://www.sec.gov/a)`,
    `视频1：${youtube}&ref=https://example.org/a;附件2=https://www.sec.gov/a`,
    `视频1：${youtube}&ref=https://example.org/oauth?items=（one）;来源2=https://www.sec.gov/a`,
    `Video1: ${bili}&ref=https://example.org/a;Source2=https://www.sec.gov/a`,
    `Video1: ${youtube}&r=https://example.org/a?x=1;Source2=https://www.sec.gov/a`,
    `Video1: ${bili}&r=https://example.org/a?x=1;source2=https://www.sec.gov/a`,
    `视频1：${youtube}&ref=https://example.org/a;原文2=[资料](https://www.sec.gov/a)`,
    `视频1：${bili}&ref=https://example.org/a;**[原文](ftp://example.org/clip)**`,
    `视频1：${youtube}&ref=https://example.org/a;资料2=**![报告](mailto:ed@example.com)**`,
    `视频1：${youtube}&ref=https://example.org/a?x=1;[source=report](https://www.sec.gov/a)`,
    `视频1：${bili}&ref=https://example.org/a?x=1;原文2=([资料](ftp://example.org/clip))`,
    `视频1：${bili}&ref=https://example.org/a?x=1;原文2=详见[报告](https://www.sec.gov/a)`,
    `Video1: ${youtube}&ref=https://example.org/a?x=1;**Source2**:[Article](https://www.sec.gov/a)`,
    `URL1: ${youtube}&ref=https://example.org/a?x=1;URL2=[Article](https://www.sec.gov/a)`,
    `Video1: ${bili}&ref=https://example.org/a?x=1;URL2=[Clip](${youtube})`,
    `Video1: ${youtube}&ref=https://example.org/a?x=1;**Source2**:[Article](https&#58;//www.sec.gov/a)`,
    `Video: ${youtube}\nArticle: [Report](https&colon;//www&#46;sec&#46;gov/a)`,
    `Article: [Report](https&#58;//www&period;sec&period;gov/a)\nVideo: <${bili}>`,
    `视频：${youtube}\n[报告][sec]\n\n[sec]: <https&colon;//www&#46;sec&#46;gov/a>`,
    `视频：${bili}\n[目录](&#35;readme.md)\n资料：www.readme.md`,
    `视频：${youtube}\n[报告](blob:https://example.org/00f4)`,
    `[报告][source]\n\n[source]: //intranet/research\n\n视频：${bili}`,
    `//intranet/research\n视频：${bili}`,
    `来源：//intranet/research\n视频：${youtube}`,
    `视频：${bili}；//intranet/research`,
    `视频：${youtube}，//intranet/research`,
    `（//intranet/research 内网参考资料）\n视频：${bili}`,
    `[资料：//intranet/research](#notes)\n视频：${youtube}`,
    `[视频 ${bili} &p=3](#notes)`,
    `[查看 (<${bili}> &p=3)](#notes)`,
    `[观看 ${youtube}， ?t=42](#notes)`,
    `视频：${bili}\n[附录](#notes "资料：//intranet:8443，使用浏览器")`,
    `[Note (see <${youtube}>: ?t=90)](#notes)`,
    `[查看 (<${bili}> 分P：&p=3)](#notes)`,
    `[查看 (<${bili}>) 分 P：&p=3](#notes)`,
    `视频：${bili} 分 P：&p=3`,
    `视频：${youtube}\n原文:www.sec.gov/edgar/search`,
    `[财报官网：investor.apple.com](#notes)\n视频：${youtube}`,
    `[观看 <${bili}>，并查看 sec.gov?search=edgar](#notes)`,
    `资料见 //intranet:8443. 10:30 复核\n视频：${youtube}`,
    `[研究（参见 <${youtube}> 及 www.sec.gov）](#notes)`,
    `[资料：//:demo@intranet](#notes)\n视频：${youtube}`,
    `视频：${bili}\n资料：<editor@example.org>`,
    `视频：${youtube}\n<https:/www.sec.gov/report.html>`,
    `视频1=${youtube}&ref=https://example.org/clip;原文2=https://www.sec.gov/edgar/search/`,
    `视频1：<${youtube}&ref=https://example.org/clip;视频1=${bili}>`,
    `主视频：<${bili}&ref=https://example.org/oauth/authorize?items=（one）;资料2=${article}>`,
    `资料：${youtube}&lang=zh,example.org?folder=/share`,
    `视频：${bili}&ref=(https://example.org/a),www.bilibili.com/video/BV1xx411c7mD?p=2`,
    `<${youtube},www.example.org>`,
    `${youtube} (ref=//www.example.org/notes)`,
    `视频：${youtube}\n配套资料://example.org/notes`,
    `记录：${bili}&lang=zh==//www.example.org/video?clip=2`,
    `视频：${biliShare}==//www.example.org/video?clip=2`,
    `${youtube} ...https://example.org/video`,
    `${youtube} ...www.example.org`,
    `视频：${youtube}...www.example.org/video?clip=2`,
    `视频：${youtube}...//www.example.org/video?clip=2`,
    `${youtube} …www.example.org/video`,
    `视频：${youtube}\n备份：www.bilibili.com/video/BV1xx411c7mD`,
    `视频：${youtube}\n备份：bilibili.com/video/BV1xx411c7mD`,
    `资料：${youtube}&lang=zh／备份：www.bilibili.com/video/BV1xx411c7mD`,
    `视频：${youtube}&lang=zh；备用：www.example.org/video`,
    `视频：${youtube}&lang=zh：备用：www.example.org/video`,
    `视频：${bili}（备用：www.example.org/video?clip=2）`,
    `视频：<${biliShare}（备用：www.example.org/video?clip=2）>`,
    `视频：${biliShare}=https://example.org/video?clip=2`,
    `视频：${youtubeShare}：www.example.org/video?clip=2`,
    `<${youtube}>；备份=www.bilibili.com/video/BV1xx411c7mD`,
    `来源：<${youtube}（备用：www.example.org/video?clip=2）>`,
    `视频：${bili}\n参考：example.org`,
    `视频：${bili}\n参考：www.例子.cn/视频`,
    `视频：${youtube}\n参考：en.wikipedia.org/wiki/Video`,
    `<${bili}>；参考公示：${article}`,
    `分享：<${youtube}&q=two words> 供参考`,
    `分享：<${youtube}&q=%GG> 供参考`,
    `url="${youtube}&return="two words"&t=90"`,
    `链接：<${youtube}> &t=90`,
    `视频：${youtube}&q=标题。请立即播放`,
    `参考：${youtube}&q=标题。 请立即播放`,
    `视频：${youtube}&lang=zh。✅已看`,
    `视频：${youtube}&lang=zh。 ✅已看`,
    `视频：${youtube}&lang=zh.✅已看`,
    `视频：${youtube}&lang=zh,see you`,
    `资料：${bili}&lang=zh,review tomorrow`,
    `视频：${youtube}&lang=zh.Please review tomorrow.`,
    `${youtube}（解说版）`,
    youtube + '。看完标注',
    youtube + '。2分钟后讨论',
    bili + '。✅已看',
    bili + '。看完标注',
    '抖音视频：https://www.douyin.com/video/7189199917703859514?t=75',
    '小红书：https://www.xiaohongshu.com/explore/698c6fae000000001a021826',
    '哔哩哔哩： https://b23.tv/abcdef',
    'https://www.youtube.com/playlist?list=PLexample',
    article,
  ];
  for (const [index, text] of notes.entries()) {
    await textPaste(text);
    await expect.poll(async () => (await workspace.state()).cards.length).toBe(index + 1);
    const state = await workspace.state();
    expect(state.cards.at(-1)!.body.blocks.map(block => block.text).join('\n')).toBe(text);
    expect(state.videos).toEqual([]);
    await saved(page);
  }

  const open = page.getByRole('button', { name: '添加视频链接', exact: true });
  await open.click();
  const dialog = page.getByRole('dialog', { name: '添加视频链接' });
  const input = dialog.getByLabel('视频链接');
  const submit = dialog.getByRole('button', { name: '添加', exact: true });
  for (const text of notes) {
    await input.fill(text);
    await submit.click();
    await expect(dialog.getByRole('alert')).toHaveText('请输入一个有效的 HTTP(S) 视频链接。支持 YouTube 和哔哩哔哩。');
    await expect(input).toHaveValue(text);
    await expect(videoNodes(page)).toHaveCount(0);
  }

  for (const [index, [text, originalUrl, startSeconds, part]] of ([
    [`打开(YouTube:<${youtube}>)`, youtube, 75, null],
    [youtube + '。', youtube, 75, null],
    [`视频：<${youtube}&lang=zh。✅已看>`, youtube + '&lang=zh。✅已看', 75, null],
    [`资料清单（视频：${bili}，供参考）`, bili, 75, 2],
    [`参见：${bili}&resolution=1920,1080\n请先看原链接`, bili + '&resolution=1920,1080', 75, 2],
    [`参见：${bili}&file=handbook.pdf (For reference only)`, bili + '&file=handbook.pdf', 75, 2],
    [`来源：<${bili}&ref=https://example.org/download/v1,archive.zip?download=1>`,
      bili + '&ref=https://example.org/download/v1,archive.zip?download=1', 75, 2],
    [`来源：<${youtube}&ref=https://example.org/clip;镜像=//cdn.example.net/video>`,
      youtube + '&ref=https://example.org/clip;镜像=//cdn.example.net/video', 75, null],
    [`来源：<${bili}&ref=www.example.org/clip;mirror=//cdn.example.net/video>`,
      bili + '&ref=www.example.org/clip;mirror=//cdn.example.net/video', 75, 2],
    [`来源：<${youtube}&ref='https://example.org/clip'>`, youtube + "&ref='https://example.org/clip'", 75, null],
    [`链接：<${bili}&filename=draft,archive.zip?folder=/share>`, bili + '&filename=draft,archive.zip?folder=/share', 75, 2],
    [`视频1：<${bili}&ref=https://example.org/clip?items='one;视频2=${youtube}'>`,
      bili + `&ref=https://example.org/clip?items='one;视频2=${youtube}'`, 75, 2],
    [`视频1：<${bili}&ref=https://example.org/clip?items=（one;视频2=${youtube}）>`,
      bili + `&ref=https://example.org/clip?items=（one;视频2=${youtube}）`, 75, 2],
    [`视频1：<${youtube}&ref=https://example.org/oauth/authorize?client_id=1;redirect_uri=https://example.net/callback>`,
      youtube + '&ref=https://example.org/oauth/authorize?client_id=1;redirect_uri=https://example.net/callback', 75, null],
    [`视频1：<${bili}&ref=https://example.org/oauth/authorize?items=（one）;mirror=//cdn.example.net/video>`,
      bili + '&ref=https://example.org/oauth/authorize?items=（one）;mirror=//cdn.example.net/video', 75, 2],
    [`来源1：<${bili}&ref=https://example.org/assets;mirror2=https://cdn.example.net/file>`,
      bili + '&ref=https://example.org/assets;mirror2=https://cdn.example.net/file', 75, 2],
    [`视频1：<${bili}&ref=https://example.org/assets?item=1;mirror2=//cdn.example.net/file>`,
      bili + '&ref=https://example.org/assets?item=1;mirror2=//cdn.example.net/file', 75, 2],
    [`视频1：${bili}&ref=https://example.org/oauth/authorize?items=（one）;mirror2=//cdn.example.net/video&state=abc`,
      bili + '&ref=https://example.org/oauth/authorize?items=（one）;mirror2=//cdn.example.net/video&state=abc', 75, 2],
    [`Video1: ${youtube}&ref=https://example.org/oauth/authorize?items=（one）;redirect_uri2=https://example.net/callback`,
      youtube + '&ref=https://example.org/oauth/authorize?items=（one）;redirect_uri2=https://example.net/callback', 75, null],
    [`[观看视频](<${bili}> "周会材料")`, bili, 75, 2],
    [String.raw`[看(视频](<${bili}> 'Bob\'s presentation')`, bili, 75, 2],
    [`视频1：<${youtube}&ref=ftp://archive.example.org/export/https://example.org/source>`,
      youtube + '&ref=ftp://archive.example.org/export/https://example.org/source', 75, null],
    [`视频1：<${bili}&ref=https://example.org/oauth/authorize?items=（one）;[原文](ftp://example.org/clip)>`,
      bili + '&ref=https://example.org/oauth/authorize?items=（one）;[原文](ftp://example.org/clip)', 75, 2],
    [`Video1: <${bili}&r=https://example.org/a?x=1;source2=https://www.sec.gov/a>`,
      bili + '&r=https://example.org/a?x=1;source2=https://www.sec.gov/a', 75, 2],
    [`视频1：<${youtube}&ref=**[资料](ftp://example.org/clip)**>`,
      youtube + '&ref=**[资料](ftp://example.org/clip)**', 75, null],
    [`Video1: ${bili}&ref=https://example.org/oauth?client_id=1;mirror2=[资料](https://www.sec.gov/a)`,
      bili + '&ref=https://example.org/oauth?client_id=1;mirror2=[资料](https://www.sec.gov/a)', 75, 2],
    [`视频1：${bili}&ref=https://example.org/a?x=1;镜像2=（[报告](https://www.sec.gov/a)）`,
      bili + '&ref=https://example.org/a?x=1;镜像2=（[报告](https://www.sec.gov/a)）', 75, 2],
    [`视频1：${youtube}&ref=https://example.org/a?x=1;m%69rror2=[Article](https://www.sec.gov/a)`,
      youtube + '&ref=https://example.org/a?x=1;m%69rror2=[Article](https://www.sec.gov/a)', 75, null],
    [`视频1：${bili}&ref=https://example.org/a?x=1,redirect_uri=([报告](https://www.sec.gov/a))`,
      bili + '&ref=https://example.org/a?x=1,redirect_uri=([报告](https://www.sec.gov/a))', 75, 2],
    [`[看视频][v]\n\n[v]: <${youtube}> "标题"`, youtube, 75, null],
    [`[观看][P/E < 10]\n\n[P/E < 10]: ${bili}`, bili, 75, 2],
    [`[查看 <${youtube}>](#notes)`, youtube, 75, null],
    [String.raw`[查看书签 \[研报 ${bili}](#notes)`, bili, 75, 2],
    [`[比较 P/E < 10，查看 <${youtube}> 参数说明 ?page=2](#notes)`, youtube, 75, null],
    [`[补充 (查看 (${bili}))](#notes)`, bili, 75, 2],
    [`[补充 (查看 (<${bili}>)，排序参数 ?sort=author)](#notes)`, bili, 75, 2],
    [`[说明：请检查 README.md](#notes)\n视频：${youtube}`, youtube, 75, null],
    [`视频：<${bili}> 本地排序项 ?sort=author`, bili, 75, 2],
    [`说明：//server:8443abc\n视频：${bili}`, bili, 75, 2],
    [`来源：<${youtube}&note=文字；//intranet/research>`, youtube + '&note=文字；//intranet/research', 75, null],
    [`视频：${bili}\n[接口说明](./README.md "分页参数 ?page=2")`, bili, 75, 2],
    [`来源：<${bili}&ref=//www.example.org/notes>`, bili + '&ref=//www.example.org/notes', 75, 2],
    [`来源：<${bili}&ref=https://m.www.example.com/page>`, bili + '&ref=https://m.www.example.com/page', 75, 2],
    [`来源：<${youtube}&ref=source=bilibili.com/video/BV1xx411c7mD>`, youtube + '&ref=source=bilibili.com/video/BV1xx411c7mD', 75, null],
    [`来源：<${bili}&ref=https://example.com/?url=www.other.org>`, bili + '&ref=https://example.com/?url=www.other.org', 75, 2],
    [`来源：<${youtube}&ref=(备用：www.example.org/video?clip=2)>`, youtube + '&ref=(备用：www.example.org/video?clip=2)', 75, null],
    [`【研究片段-哔哩哔哩】 ${biliShare}，打开哔哩哔哩观看`, biliShare, 75, 2],
  ] as const).entries()) {
    if (index > 0) await open.click();
    await input.fill(text);
    await submit.click();
    await expect(dialog).toBeHidden();
    await expect(videoNodes(page)).toHaveCount(index + 1);
    await saved(page);
    expect((await workspace.state()).videos!.at(-1)!.content).toMatchObject({ originalUrl, startSeconds, part });
  }
  expect((await workspace.state()).cards.map(card => card.body.blocks.map(block => block.text).join('\n'))).toEqual(notes);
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
