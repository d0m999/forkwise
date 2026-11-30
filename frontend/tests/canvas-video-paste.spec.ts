import type { Locator, Page } from '@playwright/test';
import type { ProjectHistory } from '../../backend/src/mapping/history-contracts';
import { CANVAS_CLIPBOARD_TYPE } from '../src/canvas-snapshot';
import { createTestProject } from './project-fixture';
import { expect, place, test } from './writing-board-fixture';

const youtube = 'https://youtu.be/M7lc1UVf-VE?t=75';
const other = 'https://youtu.be/dQw4w9WgXcQ';
const bv = 'https://www.bilibili.com/video/BV1xx411c7mD/?share_source=note）en&p=2&start_progress=75000&title=（剪辑';
const biliShareToken = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&t=75&vd_source=0123456789abcdef0123456789abcdef';
const longId = '7189199917703859514';
const av = 'https://www.bilibili.com/video/av' + longId + '/?p=4&t=76&share_source=copy_web';
const douyinPath = 'https://www.douyin.com/video/' + longId;
const douyin = douyinPath + '?share_token=clip%2Fone#t=1m15s';
const biliPart = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2';
const malformedQuotedShare = 'Source:"https://youtu.be/M7lc1UVf-VE?feature=shared &t=75"';
const malformedNestedShare = 'Source:"(https://youtu.be/M7lc1UVf-VE?feature=shared &t=75)"';
const rawQuotedField = `Source:"(${youtube}&return="foo"&t=90)"`;
const rawQuotedLastField = `Source:"${youtube}&return="two words""`;
const rawQuotedEmptyField = `Source:"${youtube}&return=""&lang=zh"`;
const rawQuotedFieldPadding = `url="${youtube}&return="foo" "`;
const rawQuotedFieldResume = `url="${youtube}&return="foo".mp4&t=90"`;
const rawQuotedFieldPath = `url="${youtube}&return="foo".mp4"`;
const rawQuotedFieldBrokenTail = `url="${youtube}&return="foo"&lang=zh X"`;
const rawQuotedFieldSuffixedPath = `url="${youtube}&return="x"-final.mp4"`;
const rawQuotedFieldUnderscoredPath = `url="${youtube}&return="x"_final.mp4"`;
const rawQuotedFieldInlineTail = `url="${youtube}&return="x"-final"`;
const rawQuotedFieldUnicodeTail = `url="${youtube}&return="x"-最终版"`;
const rawQuotedFieldPlusTail = `url="${youtube}&return="x"-final+draft"`;
const rawQuotedFieldLooksLikeProse = `url="${youtube}&return=" foo!" "`;
const rawQuotedFieldLooksLikeNote = `url="${youtube}&return=",foo "&lang=zh"`;
const rawQuotedFieldMalformedTail = `url="${youtube}&return="foo"-final%GG"`;
const rawQuotedFieldWithAside = `url="${youtube}&return=" 文件（补充说明）"&lang=zh"`;
const rawQuotedFieldLeadingMark = `url="${youtube}&return="。draft"&lang=zh"`;
const rawQuotedFieldSpacedTail = `url="${youtube}&return=" file 2" %zz"`;
const rawQuotedFieldContinuedBracket = 'url="https://www.youtube.com/watch?v=M7lc1UVf-VE&t=75&return="[draft"&lang=zh"]&t=75"';
const rawQuotedFieldWithPrefix = `url="${youtube}&return=pre"[draft"&lang=zh"]&t=92"`;
const rawQuotedFieldBeforeClosingProse = 'url="https://youtu.be/M7lc1UVf-VE?return=pre"。draft"&t=90" 这是刚复制的链接';
const rawQuotedFieldBeforePunctuatedProse = 'url="https://youtu.be/M7lc1UVf-VE?return=pre"。draft"&t=90"。这是刚复制的链接';
const ambiguousQuotedFields = [
  `url="${youtube}&return=" Paris, France "&t=90"`,
  `url="${biliPart}&return=" 上海，中国 "&t=90"`,
  `url="${douyinPath}?share_token=clip&return=pre"。draft"&t=90"这是刚复制的链接，请打开。`,
  `url="${biliPart}"&start_progress=90000`,
  'url="https://youtu.be/M7lc1UVf-VE?return="&t=90',
  `url="${youtube}&return="。文档中的 "&lang=zh" 表示界面语言。&t=90"`,
  `url="${youtube}&return="。文档中的 "&lang=zh" 表示界面语言。\t&t=90"`,
  `url="${youtube}".mp4&t=90`,
  `url="${youtube}"。紧贴&t=90`,
  `url="${youtube}"。draft&build=rc1。`,
  `url="${youtube}"。draft&title=测试&category=其他。`,
  `url="${youtube}"。draft%GG&t=90&lang=zh。`,
  `url="${biliPart}"。draft&p=3&start_progress=90000。`,
  `url="${youtube}&return="。文档中的 "&lang=zh" 表示界面语言。%20&t=90"`,
  `url="${youtube}&return="。文档中的 "&lang=zh" 表示界面语言。（起点）%GG"`,
  `url="${youtube}&return="。文档中的 "&lang=zh" 表示界面语言。&t=90（起点）"`,
  `url="${biliPart}&return="。文档中的 "&lang=zh" 表示界面语言。 &p=2&start_progress=90000&note=two words"`,
];
const rawQuotedFieldWithTitle = `url="${youtube}&return=" Annual financial report "&lang=zh"`;
const rawQuotedFieldContinuedAfterMark = `url="${youtube}&return="。draft"&lang=zh"。&t=75"`;
const rawQuotedFieldAmbiguousAside = `url="${youtube}&return=" 文件（补充说明） "&lang=zh"`;
const quotedEmptyFieldAndExample = `原链接是 "${youtube}&return="，参数示例见 "&lang=zh 表示界面语言"`;
const quotedExampleWithAside = `链接是 "${youtube}&return="，以下是参数示例："&lang=zh"（供参考）`;
const quotedExampleAfterSentence = `链接是 "${youtube}&return="。参数示例是"&lang=zh"。`;
const markedExampleAfterSentence = `url="${youtube}&return="。备注中举了一个参数例子 "&lang=zh"`;
const quotedExampleInOuterAside = `url="${youtube}&return="（参数示例："&lang=zh"）`;
const quotedExampleAfterExplanation = `url="${youtube}&return=" 补充说明，以下仅为参数示例 "&lang=zh"`;
const quotedExampleAfterShortExplanation = `url="${youtube}&return=" 下面这一项是参数示例 "&lang=zh"`;
const quotedExampleWithinExplanation = `url="${youtube}&return=pre"；文档中的"&lang=zh"表示界面语言，而本条视频链接已经完整。`;
const quotedExampleWithoutComma = `url="${youtube}&return="。文档中的 "&lang=zh" 表示界面语言。`;
const quotedParameterExamples = [
  `url="${youtube}&return="。参数示例为 "&lang=zh"。`,
  `url="${youtube}&return=". Example parameter: "&lang=zh".`,
  `url="${youtube}&return="。这里是说明，请注意 "&lang=zh" 表示界面语言。`,
  `url="${youtube}&return="。这里是说明。帮助文档中的 "&lang=zh" 表示界面语言。`,
  `${quotedExampleWithoutComma}另一个参数示例是 "&t=90"。`,
  `${quotedExampleWithoutComma}另记 M&A=并购。`,
  `${quotedExampleWithoutComma}示例格式是 foo?lang=zh，含义是中文。`,
  quotedExampleWithoutComma + '另一个代码示例是 ``x`&flag=on``。',
];
const quotedExampleWithinUnpunctuatedExplanation = `url="${youtube}&return=annual-report"。查看"附注"以了解详情`;
const quotedExampleBeforeSpacedPeriod = `url="${youtube}&return="。参数示例是"&lang=zh" 。`;
const quotedCopyExample = `url="${youtube}"，点击"复制链接"后可发给同事`;
const sharesWithProse = [
  `url="${youtube}"。下一步是什么? 点击播放。`,
  `url="${youtube}"。说明：M&A=并购。`,
  `url="${youtube}"。说明：M&A=并购。请继续观看`,
  `url="${youtube}"。补充M&A=并购和R&D=研发。`,
  `url="${youtube}"。例句A&B=C。`,
  `url="${youtube}"。这是我做的笔记（指标=净利润&口径=单季度&单位=亿元）。`,
  `视频：${youtube}。说明：Q&A=YouTube’s Video。请继续观看`,
  `url="${youtube}"。下一步是什么?点击播放。`,
  `url="${youtube}"，分辨率=高清。`,
  `【视频】${youtube}。下一步是什么?点击播放。`,
  `视频：${youtube}。点击播放?是的！`,
  `视频：${youtube}。点击播放?进度100%。`,
  `视频：${youtube}。说明：M&A=并购。请继续观看`,
  `视频：${youtube}。说明：Q&A=Questions and Answers。请继续观看`,
];
const descriptiveFeatureAddress = youtube + '&feature=youtu.be';
const slashVideoLists = [
  `主视频：${youtube}／备用视频：${biliPart}`,
  `两条视频：${youtube}／（${biliPart}）`,
  `${youtube}/备用视频【${biliPart}】`,
  `视频：${youtube}／备用视频=（${biliPart}）`,
  `视频1：${youtube}／视频2：${biliPart}`,
  `视频1：${youtube}／视频2=${biliPart}`,
  `视频１＝${youtube}&lang=zh／视频3=${biliPart}&t=30`,
  `视频1：${youtube}&lang=zh／视频2【${biliPart}】&t=30`,
  `视频1：${descriptiveFeatureAddress}／视频2：${biliPart}`,
  `视频：<${youtube}/视频2：${biliPart}>`,
  `两条视频：${youtube}&lang=zh／备用视频【${biliPart}】&t=90`,
  `视频：${youtube}/补充视频：${biliPart}`,
  `视频：${youtube}／备用视频=${biliPart}`,
];
const encodedProseAddress = youtube + '。点击播放?继续%20播放';
const malformedEncodedProse = `视频：${youtube}。点击播放?继续%GG。`;
const slashInQueryValue = `${youtube}&return=(镜像／备用视频【${biliPart}】)&lang=zh`;
const wrappedSlashQueryValue = `${youtube}&return=镜像／备用视频【${biliPart}】&lang=zh`;
const incompleteEscapeInProse = `视频：${youtube}。点击播放?继续%G。`;
const indexedPlaylist = 'https://www.youtube.com/watch?v=C492xfaOqzg&list=RDMM&index=2';
const nestedCallback = youtube + '&return=original/callback:https://example.com/clip&lang=zh';
const nestedCallbackQuery = youtube + '&return=original/callback:https://example.com/clip?token=abc&lang=zh';
const chapterTitleBili = 'https://www.bilibili.com/video/BV1xx411c7mD/?title=第一部分。章节：二&p=2&start_progress=75000';
const chapterTitleYouTube = 'https://youtu.be/M7lc1UVf-VE?title=第一部分。章节：二&t=75&feature=youtu.be';
const describedChapter = `视频：${chapterTitleYouTube}。说明：YouTube’s Video。请继续观看`;
const historicalStatistics = youtube + '&feature=youtu.be。播放%20次数统计';
const malformedHistoricalPrompt = `视频：${youtube}&feature=youtu.be。点击播放。%GG`;
const historicalPromptedShares = [
  [youtube + '&feature=youtu.be', 'YouTube', 'M7lc1UVf-VE', 75, null],
  [biliPart + '&is_story_h5=false', '哔哩哔哩', 'BV1xx411c7mD', null, 2],
  [douyinPath + '?t=75&from_aid=6383', '抖音', longId, 75, null],
] as const;
const quotedDescription = `"${youtube} 这是我们周会上提到的片段，请先看完再讨论。"`;
const quotedNestedDescription = `"(${youtube}) 这是周会材料"`;
const quotedWithContext = `"文章里转发的是 (${youtube}) 这是周会材料"`;
const quotedWithParameterExample = `朋友转发说:"${youtube} 链接里的「?t=75」是起播点。"`;
const quotedWithTopic = `"${youtube} 这段是周会材料，请在笔记里搜索 #项目=估值"`;
const quotedSentence = `"${youtube}。 这是周会材料"`;
const quotedTopicPair = `"${youtube} #投研 #视频"`;
const quotedTopicLine = `"${youtube}\n#投研 | 本周必看"`;
const quotedCompactTopicLine = `朋友说:"${youtube}\n#周会｜本周必看"`;
const quotedSeparateTopicLine = `朋友说:"${youtube}\n#投研\n本周必看"`;
const quotedDecoratedTopicLine = `朋友说:"${youtube}\n#投研\n📌 本周必看"`;
const quotedTopicDate = `朋友说:"${youtube}\n#投研\n👩‍💻 2026-11-30"`;
const quotedTopicEmoji = `朋友说:"${youtube}\n#投研\n👍🏽"`;
const quotedTopicCheck = `朋友说:"${youtube}\n#投研\n✓"`;
const quotedTopicEllipsis = `朋友说:"${youtube}\n#投研\n……"`;
const decimalStart = youtube + '.5';
const quotedReport = `同事在周报里写道:"${decimalStart} 这是我们周会上提到的片段，请先看完再讨论。"`;
const assignedFragment = biliPart + '。请立即播放，#t=90';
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

test('画布粘贴三站分享，独立身份在撤销、重做和同库重开后可读回', async ({ page, workspace }, info) => {
  const headed = info.project.use.headless === false;
  const textPaste = await makeTextPaste(page, headed);
  const external: string[] = [];
  await page.route(url => /^https?:$/.test(url.protocol) && url.origin !== workspace.origin, route => {
    external.push(route.request().url()); return route.abort();
  });
  const how = headed ? 'isolated DataTransfer and denied async clipboard fallback' : 'Chromium memory clipboard and trusted keyboard paste';
  const build = await (await page.request.get(workspace.origin + '/api/workspace/backup')).json();
  const share = `9.12 复制这条视频分享：（${bv}）。打开哔哩哔哩查看`;
  const encodedStart = 'https://youtu.be/M7lc1UVf-VE?t=%37%35';
  const opaqueQuery = youtube + '&q=流程，查看细节';
  const unrelatedParameter = youtube + '&p=2。';
  const hostedDouyin = 'https://www.douyin.com/video/' + longId + '?from=web';
  const encodedPart = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=%32';
  const opaqueAsciiQuery = youtube + '&q=clip。';
  const nestedReturn = 'https://youtu.be/M7lc1UVf-VE?return=预览；备用视频【https://example.com/clip】&t=75';
  const pairedReturn = youtube + '&return=【标签，https://example.com/clip?token=abc】';
  const bareReturn = 'https://youtu.be/M7lc1UVf-VE?return=预览：https://example.com/clip?q=123&t=75';
  const parenthesizedReturn = 'https://youtu.be/M7lc1UVf-VE?return=preview(origin:https://example.com/clip?token=abc)&t=75';
  const mailReturn = youtube + '&return=(mailto:?subject=Video)';
  const dataReturn = youtube + '&return=data:text/plain,url:https://example.com/clip';
  const captionReturn = youtube + '&return=data:text/plain,content;caption:(https://example.com/clip)';
  const markedReturn = 'https://youtu.be/M7lc1UVf-VE?return=source;origin=(https://example.com/clip)&t=75';
  const wrappedReturn = 'https://youtu.be/M7lc1UVf-VE?return=(archive;备用链接=https://example.com/clip)&t=75';
  const finalReturn = youtube + '&return=(archive;备用链接=https://example.com/clip)';
  const archiveReturn = youtube + '&return=archive[uri=https://example.com/clip]';
  const archiveTail = archiveReturn + ';lang=zh';
  const mirrorReturn = 'https://youtu.be/M7lc1UVf-VE?return=preview｜镜像：【https://example.com/clip】&t=90';
  const embeddedAlternate = `https://youtu.be/M7lc1UVf-VE?desc=demo[备用视频链接：${biliPart}]&t=90`;
  const continuedNote = youtube + '（章节）;lang=zh&cc_load_policy=1';
  const continuedTrack = 'https://youtu.be/M7lc1UVf-VE?si=QqipewDsWGYCPwku（章节）；lang=zh&t=90';
  const continuedField = 'https://youtu.be/M7lc1UVf-VE?si=QqipewDsWGYCPwku（章节）；language[cc]=zh&t=90';
  const continuedLocale = 'https://youtu.be/M7lc1UVf-VE?si=QqipewDsWGYCPwku（章节）;language[cc:locale]=zh&t=90';
  const afterPeriod = 'https://youtu.be/M7lc1UVf-VE?si=QqipewDsWGYCPwku（章节）。&t=90';
  const localizedTail = 'https://youtu.be/M7lc1UVf-VE?si=QqipewDsWGYCPwku（章节）语言=zh&t=90';
  const previewTail = 'https://youtu.be/M7lc1UVf-VE?si=QqipewDsWGYCPwku（章节）预览&t=90';
  const escapedTail = 'https://youtu.be/M7lc1UVf-VE?si=QqipewDsWGYCPwku（章节）%21&t=90';
  const escapedSpace = 'https://youtu.be/M7lc1UVf-VE?si=abc%20def&t=90';
  const encodedQuotedField = 'https://youtu.be/M7lc1UVf-VE?return=%22foo%22&t=90';
  const closedField = 'https://youtu.be/M7lc1UVf-VE?si=abc)portal=share&t=90';
  const closedPlaylist = youtube + '&si=abc)portal=share&list=PL123&lang=zh';
  const playlist = 'https://www.youtube.com/watch?v=M7lc1UVf-VE&list=PLexample';
  const radioList = 'https://www.youtube.com/watch?v=M7lc1UVf-VE&list=RDM7lc1UVf-VE';
  const mix = 'https://www.youtube.com/watch?v=C492xfaOqzg&list=RDMM';
  const hardShareText = youtube + '。请立即播放';
  const opaqueShareText = youtube + '&q=标题。请立即播放';
  const annotatedFeature = youtube + '&feature=shared';
  const sources = 'https://youtu.be/M7lc1UVf-VE?sources=[https://example.com/clip];[https://example.org/alt]&t=75';
  const shareToken = 'https://youtu.be/M7lc1UVf-VE?t=75&si=QqipewDsWGYCPwku';
  const samples = [
    [youtube + '。', youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    ['视频见 https://www.youtube.com/watch?v=M7lc1UVf-VE&list=PLexample&t=1m15s.',
      'https://www.youtube.com/watch?v=M7lc1UVf-VE&list=PLexample&t=1m15s', 'YouTube', 'M7lc1UVf-VE', 75, null],
    ['https://www.youtube.com/shorts/M7lc1UVf-VE', 'https://www.youtube.com/shorts/M7lc1UVf-VE', 'YouTube', 'M7lc1UVf-VE', null, null],
    ['https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?start=35',
      'https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?start=35', 'YouTube', 'M7lc1UVf-VE', 35, null],
    ['分享 ' + encodedStart + '。', encodedStart, 'YouTube', 'M7lc1UVf-VE', 75, null],
    ['推荐：' + opaqueQuery, opaqueQuery, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [unrelatedParameter, unrelatedParameter, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [youtube + ', 点击播放', youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [encodedPart + ', 点击播放', encodedPart, '哔哩哔哩', 'BV1xx411c7mD', null, 2],
    [youtube + '; 点击播放', youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`推荐：${youtube};点击播放`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [encodedPart + '： 点击播放', encodedPart, '哔哩哔哩', 'BV1xx411c7mD', null, 2],
    ['https://www.douyin.com/video/' + longId + ': 点击播放',
      'https://www.douyin.com/video/' + longId, '抖音', longId, null, null],
    [`推荐：${opaqueAsciiQuery} 点击查看详情`, opaqueAsciiQuery, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`分享「${hostedDouyin}」。 点击播放`, hostedDouyin, '抖音', longId, null, null],
    [`【YouTube:原版】${youtube}`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`【视频来源 YouTube:原版】${youtube}`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`分享 <${nestedReturn}>`, nestedReturn, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [pairedReturn, pairedReturn, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [bareReturn, bareReturn, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`分享 <${parenthesizedReturn}>`, parenthesizedReturn, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [mailReturn, mailReturn, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [dataReturn, dataReturn, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${captionReturn}`, captionReturn, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`分享（视频：${captionReturn}）`, captionReturn, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`分享（视频：${markedReturn}）`, markedReturn, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`分享（视频：${wrappedReturn}）`, wrappedReturn, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${finalReturn}`, finalReturn, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${archiveReturn}`, archiveReturn, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${archiveTail}`, archiveTail, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`分享 <${mirrorReturn}>`, mirrorReturn, 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`分享（${embeddedAlternate}）`, embeddedAlternate, 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`分享（主视频：${embeddedAlternate}）`, embeddedAlternate, 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`视频：${continuedNote}`, continuedNote, 'YouTube', 'M7lc1UVf-VE', null, null],
    [`分享（视频：${continuedTrack}）`, continuedTrack, 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`分享（视频：${continuedField}）`, continuedField, 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`分享（视频：${continuedLocale}）`, continuedLocale, 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`视频：${afterPeriod}`, afterPeriod, 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`分享（视频：${localizedTail}）`, localizedTail, 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`分享（视频：${previewTail}）`, previewTail, 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`视频：${escapedTail}`, escapedTail, 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`分享 <${escapedSpace}>`, escapedSpace, 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`分享 <[${escapedSpace}]>`, escapedSpace, 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`分享 (${closedField})`, closedField, 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`分享 (${closedField}&lang=zh)`, closedField + '&lang=zh', 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`分享 (${closedField}#chapter)`, closedField + '#chapter', 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`分享 (${closedField}&t=120)`, closedField + '&t=120', 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`分享 (${closedPlaylist})`, closedPlaylist, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${playlist}。 点击播放`, playlist, 'YouTube', 'M7lc1UVf-VE', null, null],
    [`视频：${radioList}。立即播放`, radioList, 'YouTube', 'M7lc1UVf-VE', null, null],
    [`视频：${playlist}&index=2。 立即播放`, playlist + '&index=2', 'YouTube', 'M7lc1UVf-VE', null, null],
    [`视频：${playlist}.立即播放`, playlist, 'YouTube', 'M7lc1UVf-VE', null, null],
    [`视频：${mix}。 点击播放`, mix, 'YouTube', 'C492xfaOqzg', null, null],
    [`视频：${mix}&index=2。 点击播放`, mix + '&index=2', 'YouTube', 'C492xfaOqzg', null, null],
    [`分享（视频：${sources}）`, sources, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${shareToken}，打开 YouTube 观看`, shareToken, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`${shareToken}，打开YouTube观看`, shareToken, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`复制后打开 YouTube:${shareToken}`, shareToken, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`YouTube:${shareToken}`, shareToken, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`YouTube:链接:${shareToken}`, shareToken, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`Video: YouTube: ${shareToken}`, shareToken, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`Watch:<${youtube}>`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`Source:"${biliPart}"`, biliPart, '哔哩哔哩', 'BV1xx411c7mD', null, 2],
    [`Watch:<${hardShareText}>`, hardShareText, 'YouTube', 'M7lc1UVf-VE', null, null],
    [`url="${hardShareText}"`, hardShareText, 'YouTube', 'M7lc1UVf-VE', null, null],
    [`Source:"${escapedSpace}" 请查看`, escapedSpace, 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`Source:"(${escapedSpace})" 请查看`, escapedSpace, 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`Source:"(${encodedQuotedField})"`, encodedQuotedField, 'YouTube', 'M7lc1UVf-VE', 90, null],
    [`url="${youtube}&return=%22x%22-final"`, youtube + '&return=%22x%22-final', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`url="${youtube}&return=%22x%22-最终版+终稿"`, youtube + '&return=%22x%22-最终版+终稿', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`url="${youtube}&return=%22foo%22-final%25GG"`, youtube + '&return=%22foo%22-final%25GG', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`Source:"${youtube}&return=" "另一个段落"`, youtube + '&return=', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`Source:"${youtube}&return=" 备注："&lang=zh 是语言示例"`, youtube + '&return=', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`Source:"${youtube}&return=" 备注："&lang=zh"`, youtube + '&return=', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedEmptyFieldAndExample, youtube + '&return=', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedExampleWithAside, youtube + '&return=', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedExampleAfterSentence, youtube + '&return=', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [markedExampleAfterSentence, youtube + '&return=', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedExampleInOuterAside, youtube + '&return=', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedExampleAfterExplanation, youtube + '&return=', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedExampleAfterShortExplanation, youtube + '&return=', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedExampleWithinExplanation, youtube + '&return=pre', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedExampleWithoutComma, youtube + '&return=', 'YouTube', 'M7lc1UVf-VE', 75, null],
    ...quotedParameterExamples.map(share => [share, youtube + '&return=', 'YouTube', 'M7lc1UVf-VE', 75, null] as const),
    [quotedExampleWithinUnpunctuatedExplanation, youtube + '&return=annual-report', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedExampleBeforeSpacedPeriod, youtube + '&return=', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedCopyExample, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    ...sharesWithProse.map(share => [share, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null] as const),
    [`视频：${descriptiveFeatureAddress}。想了解10%回报?点击播放。`,
      descriptiveFeatureAddress, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${other}。点击播放?是的！`, other, 'YouTube', 'dQw4w9WgXcQ', null, null],
    [`视频：${encodedProseAddress}`, encodedProseAddress, 'YouTube', 'M7lc1UVf-VE', null, null],
    [`视频：${slashInQueryValue}`, slashInQueryValue, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：<${wrappedSlashQueryValue}>`, wrappedSlashQueryValue, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${indexedPlaylist}。点击播放?是的！`, indexedPlaylist, 'YouTube', 'C492xfaOqzg', null, null],
    [`视频１：<${nestedCallback}>`, nestedCallback, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [describedChapter, chapterTitleYouTube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${historicalStatistics}`, historicalStatistics, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${chapterTitleBili}。点击播放?是的！`, chapterTitleBili, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    ...historicalPromptedShares.map(([address, site, id, start, part]) =>
      [`视频：${address}${site === '抖音' ? '，复制打开抖音' : '。点击播放。'}`, address, site, id, start, part] as const),
    [`Source:"${youtube}&return="\n以上为完整视频链接，备注里提到英文空字符串 ""。`, youtube + '&return=', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`Source:"${youtube}&return=" 备注中举了一个参数例子 "&lang=zh"。`, youtube + '&return=', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`url="${youtube}&return="\n"&lang=zh"`, youtube + '&return=', 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`"分享链接：${hardShareText}，跟着看"`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedDescription, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedNestedDescription, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedWithContext, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedWithParameterExample, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedWithTopic, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedSentence, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedTopicPair, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedTopicLine, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedCompactTopicLine, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedSeparateTopicLine, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedDecoratedTopicLine, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedTopicDate, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedTopicEmoji, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedTopicCheck, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [quotedTopicEllipsis, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`"${biliPart}。 这是周会材料"`, biliPart, '哔哩哔哩', 'BV1xx411c7mD', null, 2],
    [`"${mix}&index=2。 这是周会材料"`, mix + '&index=2', 'YouTube', 'C492xfaOqzg', null, null],
    [quotedReport, decimalStart, 'YouTube', 'M7lc1UVf-VE', 75.5, null],
    [`分享（视频：${opaqueShareText}）`, opaqueShareText, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`分享（视频：${youtube}。请立即播放）`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`分享「${biliPart}.请立即播放」`, biliPart, '哔哩哔哩', 'BV1xx411c7mD', null, 2],
    [`分享（视频：${mix}&index=2。立即播放）`, mix + '&index=2', 'YouTube', 'C492xfaOqzg', null, null],
    [`分享（视频：${youtube}。👉点击播放）`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`分享「${biliPart}。▶️点击播放」`, biliPart, '哔哩哔哩', 'BV1xx411c7mD', null, 2],
    [`分享（视频：${youtube}。请立即播放，有声音吗?）`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`分享（视频：${mix}&index=2。打开App观看|#投研）`, mix + '&index=2', 'YouTube', 'C492xfaOqzg', null, null],
    [`视频：${decimalStart}。请立即播放，有声音吗?!`, decimalStart, 'YouTube', 'M7lc1UVf-VE', 75.5, null],
    [`分享（视频：${biliPart}&t=75.5.请立即播放）`, biliPart + '&t=75.5', '哔哩哔哩', 'BV1xx411c7mD', 75.5, 2],
    [`分享（视频：${mix}&index=2。打开App观看｜#投研）`, mix + '&index=2', 'YouTube', 'C492xfaOqzg', null, null],
    [`分享（视频：${decimalStart}。打开App观看，#投研|#视频）`, decimalStart, 'YouTube', 'M7lc1UVf-VE', 75.5, null],
    [`视频：${decimalStart}。打开App观看#投研 #估值`, decimalStart, 'YouTube', 'M7lc1UVf-VE', 75.5, null],
    [`分享（视频：${decimalStart}。打开App观看#投研 | #视频）`, decimalStart, 'YouTube', 'M7lc1UVf-VE', 75.5, null],
    [`分享（视频：${decimalStart}。打开App观看，#话题=投研 | #视频）`, decimalStart, 'YouTube', 'M7lc1UVf-VE', 75.5, null],
    [`分享（视频：${assignedFragment}）`, assignedFragment, '哔哩哔哩', 'BV1xx411c7mD', 90, null],
    [`分享（视频：${assignedFragment} | #视频）`, assignedFragment, '哔哩哔哩', 'BV1xx411c7mD', 90, null],
    [`分享（视频：${assignedFragment}。 | #视频）`, assignedFragment, '哔哩哔哩', 'BV1xx411c7mD', 90, null],
    [`分享（视频：${assignedFragment}？！ | #视频）`, assignedFragment, '哔哩哔哩', 'BV1xx411c7mD', 90, null],
    [`（Bilibili:${biliShareToken}）`, biliShareToken, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [`抖音:${douyin}`, douyin, '抖音', longId, 75, null],
    [`原视频来自抖音：${youtube}`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${youtube}（来源：YouTube）`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${shareToken}（来源：YouTube）。`, shareToken, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${youtube}【中文字幕 含片段】，打开观看`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${youtube}【中文字幕 含片段】打开观看`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${youtube}（中文字幕）立即观看`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${youtube}（字幕）！100%推荐观看`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`分享（视频：${youtube}（中文字幕）清晰度=高清）`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${youtube.split('?')[0]}（字幕）请点击播放/收藏`, youtube.split('?')[0], 'YouTube', 'M7lc1UVf-VE', null, null],
    [`${youtube.split('?')[0]}，打开观看`, youtube.split('?')[0], 'YouTube', 'M7lc1UVf-VE', null, null],
    [`视频：${annotatedFeature}【中文字幕 含片段】👉立即观看`, annotatedFeature, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`分享（视频：${annotatedFeature}【中文字幕 含片段】）。`, annotatedFeature, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${youtube}【中文字幕 含片段】5分钟看懂`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`分享（视频：${youtube}（中文字幕）（精校版），打开观看）`, youtube, 'YouTube', 'M7lc1UVf-VE', 75, null],
    [`视频：${douyinPath}【字幕】`, douyinPath, '抖音', longId, null, null],
    [`视频：${biliPart}（中文字幕版）`, biliPart, '哔哩哔哩', 'BV1xx411c7mD', null, 2],
    [`视频：${biliPart}&share_source=copy_web【中文字幕 含片段】打开观看`, biliPart + '&share_source=copy_web', '哔哩哔哩', 'BV1xx411c7mD', null, 2],
    [`视频：${biliShareToken}，打开 哔哩哔哩 观看`, biliShareToken, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [`视频：${biliShareToken}。`, biliShareToken, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [`视频：${biliShareToken}。 推荐收藏`, biliShareToken, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [`视频：${biliShareToken}。推荐收藏`, biliShareToken, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [`${biliShareToken}。推荐收藏`, biliShareToken, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [`${biliShareToken}。`, biliShareToken, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [`视频：${biliShareToken}，先收藏`, biliShareToken, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [av, av, '哔哩哔哩', 'av' + longId, 76, 4],
    [`复制打开抖音，看看这条视频「${douyin}」！`, douyin, '抖音', longId, 75, null],
    [share, bv, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [share, bv, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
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
  expect(history.undo.map(({ label, target }) => [label, target.id]))
    .toEqual(videos.slice(-40).map(video => ['video.create', video.id]));

  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(videoNodes(page)).toHaveCount(samples.length - 1);
  expect((await workspace.state()).videos!.map(value => [value.id, value.item.id])).toEqual(videos.slice(0, -1).map(value => [value.id, value.item.id]));
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expect(videoNodes(page)).toHaveCount(samples.length);
  const identity = (values: typeof videos) => values.map(({ id, item, content }) => ({ id, itemId: item.id, pose: item.pose, content }));
  expect(identity((await workspace.state()).videos!)).toEqual(identity(videos));

  await workspace.restart();
  await workspace.open(page);
  await expect(videoNodes(page)).toHaveCount(samples.length);
  await expect(videoNodes(page).getByText(bv, { exact: true })).toHaveCount(2);
  expect(identity((await workspace.state()).videos!)).toEqual(identity(videos));
  expect(external).toEqual([]);
  await info.attach('video-paste-reopen', { body: JSON.stringify({ how, build: build.version, projectId: state.project.id,
    identities: identity(videos), externalRequests: external.length }), contentType: 'application/json' });
  if (headed) await info.attach('video-paste-reopen-canvas', { body: await page.screenshot(), contentType: 'image/png' });
});

test('多地址及待识别链接保留原文，显式输入接受单分享并拒绝双地址', async ({ page, workspace }, info) => {
  const textPaste = await makeTextPaste(page, info.project.use.headless === false);
  const alternateWithoutMarker = '分享（主视频：https://www.bilibili.com/video/BV1xx411c7mD/?p=2&vd_source=abc；备用链接https://example.com/clip&t=75）';
  const notes = [
    `  主视频：${youtube}&si=abc；备用：${other}?q=filter）&t=30\n仍待研究  `,
    `(${youtube})。(${other}?q=filter)&t=30 )`,
    `主视频：${youtube}。备用[HD]:${other}?p=2`,
    `主视频：${youtube}；备选【高清】:${other}`,
    `主视频：${youtube}；🔗备用→:${other}`,
    `（${youtube}；备用视频【${other}】）`,
    `<mailto:desk@example.com> ${youtube}`,
    `${youtube} [mailto:desk@example.com]`,
    `${youtube} blob:null/7af23baf-02e8-46a0-b7f7-b098a0ce0bc1`,
    `mailto:?subject=Video ${youtube}`,
    `视频 <${youtube}>，邮箱：mailto:?subject=Video`,
    `视频 <${youtube}>，联系mailto:desk@example.com`,
    `视频：${youtube}&return=(mailto:?subject=Video)；备用链接：https://example.com/clip`,
    `分享（主视频：${youtube}&return=data:text/plain,url:https://example.com/clip;备用链接：【${other}】）`,
    `分享（主视频：${youtube}&return=data:text/plain,hello;备用链接：${other}）`,
    `分享（主视频：${youtube}&return=file:/notes;备用链接：${other}）`,
    `分享（主视频：${youtube}；ftp://example.com/notes.pdf）`,
    `分享（主视频：${av}&vd_source=abc；另一个链接${other}）`,
    '分享（主视频：https://www.bilibili.com/video/BV1xx411c7mD/?p=2&vd_source=abc；备用链接：【https://example.com/clip】&t=75）',
    '分享（主视频：https://www.bilibili.com/video/BV1xx411c7mD/?p=2&vd_source=abc；备用链接【https://example.com/clip】&t=75）',
    '分享（主视频：https://www.bilibili.com/video/BV1xx411c7mD/?p=2&vd_source=abc；备用链接：https://example.com/clip&t=75）',
    alternateWithoutMarker,
    `视频：${youtube}；备用链接=https://example.com/clip`,
    `主视频：${youtube},参考链接=https://example.com/clip`,
    `视频：${youtube}：备用：${other}`,
    `视频：${youtube}【备用链接=${other}】`,
    `视频：${youtube}&from=web【备用链接=${other}】`,
    `${youtube}【备用链接${other}】`,
    `视频：${youtube}（精校）【备用链接=${other}】`,
    `视频：${youtube}&from=web【参考链接：${other}】`,
    `视频：${youtube}（精校）【第二个链接=${other}】`,
    `视频：${youtube}【参考链接：${other}】&lang=zh`,
    `分享（视频：${youtube}&feature=shared｜参考视频：${other}）`,
    `两条视频（${youtube}&feature=shared｜${biliShareToken}）`,
    `两条视频（${youtube}&feature=shared;${biliShareToken}）`,
    `两条视频（链接：${youtube}&feature=shared;${biliShareToken}）`,
    `两条视频（${youtube}&feature=shared｜https://example.com/clip&t=90）`,
    `视频列表：<${youtube}&feature=shared;${biliShareToken}>`,
    `两条视频（「链接：${youtube}&feature=shared;${biliShareToken}」）`,
    `链接列表：<链接：${youtube}&feature=shared;参考视频：[${biliShareToken}]>`,
    `视频列表：YouTube：${youtube}&feature=shared;${biliShareToken}`,
    `两条视频（链接：YouTube：${youtube}&feature=shared;${biliShareToken}）`,
    `视频列表：YouTube：<链接：『${youtube}&feature=shared;${biliShareToken}』>`,
    `视频列表:YouTube:<链接:『${youtube}&feature=shared;${biliShareToken}』>`,
    `视频列表：<https://b23.tv/abc?share_source=copy_web;${biliShareToken}>`,
    `视频：${youtube}｜备用链接【${biliShareToken}】`,
    `分享（主视频：${youtube}&feature=shared(备用视频：${other})）`,
    `分享（主视频：https://youtu.be/M7lc1UVf-VE?feature=shared[备用视频链接：${biliPart}]&t=90）`,
    `主视频：https://youtu.be/M7lc1UVf-VE?feature=shared[备用视频链接：Bilibili：${biliPart}]&t=90`,
    `分享（主视频：https://youtu.be/M7lc1UVf-VE?feature=shared[备用视频链接：(Bilibili：${biliPart})]&t=90）`,
    `分享（视频：${youtube}&feature=shared[备用视频：${other}]）`,
    `分享（${youtube}&feature=shared(备用视频链接：${other})）`,
    '视频：https://youtu.be/M7lc1UVf-VE?si=QqipewDsWGYCPwku【中文字幕 含片段】&t=90',
    `视频：${youtube}【中文字幕 含片段&cc=zh】&t=90`,
    '分享 <https://youtu.be/M7lc1UVf-VE?si=abc def&t=90>',
    '分享 <[https://youtu.be/M7lc1UVf-VE?si=abc def&t=90]>',
    malformedQuotedShare,
    malformedNestedShare,
    rawQuotedField,
    rawQuotedLastField,
    rawQuotedEmptyField,
    rawQuotedFieldPadding,
    rawQuotedFieldResume,
    rawQuotedFieldPath,
    rawQuotedFieldBrokenTail,
    rawQuotedFieldSuffixedPath,
    rawQuotedFieldUnderscoredPath,
    rawQuotedFieldInlineTail,
    rawQuotedFieldUnicodeTail,
    rawQuotedFieldPlusTail,
    rawQuotedFieldLooksLikeProse,
    rawQuotedFieldLooksLikeNote,
    rawQuotedFieldMalformedTail,
    rawQuotedFieldWithAside,
    rawQuotedFieldLeadingMark,
    rawQuotedFieldSpacedTail,
    rawQuotedFieldContinuedBracket,
    rawQuotedFieldWithPrefix,
    rawQuotedFieldBeforeClosingProse,
    rawQuotedFieldBeforePunctuatedProse,
    ...ambiguousQuotedFields,
    ...slashVideoLists,
    malformedEncodedProse,
    incompleteEscapeInProse,
    malformedHistoricalPrompt,
    rawQuotedFieldWithTitle,
    rawQuotedFieldContinuedAfterMark,
    rawQuotedFieldAmbiguousAside,
    `分享（视频：${youtube}。请立即播放，有声音吗?；备用：${other}）`,
    '视频：https://youtu.be/M7lc1UVf-VE(trailer).mp4',
    '视频：https://youtu.be/M7lc1UVf-VE(trailer) 点击查看',
    '分享（视频：https://youtu.be/M7lc1UVf-VE（预告）正片.mp4）查看',
    '分享（视频：https://youtu.be/M7lc1UVf-VE（预告）full+audio.mp4）查看',
    '视频：https://youtu.be/M7lc1UVf-VE（预告）/正片',
    '视频：https://youtu.be/M7lc1UVf-VE（预告）正片/2',
    '视频：https://youtu.be/M7lc1UVf-VE（预告）/播放列表/2',
    'https://youtu.be/M7lc1UVf-VE（字幕）/观看/预告',
    'https://youtu.be/M7lc1UVf-VE，预告/第二集',
    `视频：${biliShareToken};(${other})`,
    `视频：${biliShareToken}；备用链接=${other}`,
    `视频：${biliShareToken};${other}`,
    `视频：${biliShareToken},备用链接=【${other}】`,
    `主视频：${biliShareToken};[${other}]`,
    `分享（主视频：${biliShareToken};(${other})）`,
    `分享（视频：${biliShareToken};备用链接=${other}）`,
    `分享（视频：${youtube}&return=data:text/plain,hello;备用链接：${other}）`,
    `分享（主视频：https://www.bilibili.com/video/BV1xx411c7mD/?p=2;备用链接=${other}）`,
    `分享（主视频：https://www.bilibili.com/video/BV1xx411c7mD/?p=2&share_source=copy_web；备用链接=${other}）`,
    `视频：https://youtu.be/M7lc1UVf-VE?from=web；备用链接=【${douyin}】`,
    `视频：${youtube}&return=mailto:?subject=Video;Backup:https://example.com/clip`,
    '分享（主视频：https://youtu.be/M7lc1UVf-VE?t=75；另一个链接https://example.com/clip）',
    'microsoft-edge:' + youtube,
    'view-source:YouTube:链接:' + youtube,
    `Douyin:${youtube}`,
    `https://youtu.be/M7lc1UVf-VE?t=%37%35;${other}`,
    `分享 ${youtube}&return=https://example.com/callback?q=two#p!，查看`,
    'ftp://archive.example/snapshots/' + youtube,
    'https://example.com/video/M7lc1UVf-VE',
    'https://b23.tv/video/BV1xx411c7mD',
    `https://v.douyin.com/share/video/${longId}/`,
    'https://player.bilibili.com/feed?bvid=BV1xx411c7mD',
    'https://www.xiaohongshu.com/explore/698c6fae000000001a021826',
  ];
  for (const [index, text] of notes.entries()) {
    await textPaste(text);
    await expect.poll(async () => (await workspace.state()).cards.length).toBe(index + 1);
    const state = await workspace.state();
    expect(state.cards.at(-1)!.body.blocks.map(block => block.text).join('\n')).toBe(text);
    expect(state.videos).toEqual([]);
    await saved(page);
  }
  await page.getByRole('button', { name: '添加视频链接', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '添加视频链接' });
  const input = dialog.getByLabel('视频链接');
  const submit = dialog.getByRole('button', { name: '添加', exact: true });
  for (const note of [notes[0]!, alternateWithoutMarker, malformedQuotedShare, malformedNestedShare,
    rawQuotedField, rawQuotedLastField, rawQuotedEmptyField, rawQuotedFieldPadding, rawQuotedFieldResume,
    rawQuotedFieldPath, rawQuotedFieldBrokenTail, rawQuotedFieldSuffixedPath, rawQuotedFieldUnderscoredPath,
    rawQuotedFieldInlineTail, rawQuotedFieldUnicodeTail, rawQuotedFieldPlusTail, rawQuotedFieldLooksLikeProse,
    rawQuotedFieldLooksLikeNote, rawQuotedFieldMalformedTail, rawQuotedFieldWithAside,
    rawQuotedFieldLeadingMark, rawQuotedFieldSpacedTail, rawQuotedFieldContinuedBracket, rawQuotedFieldWithPrefix, rawQuotedFieldBeforeClosingProse,
    rawQuotedFieldBeforePunctuatedProse, rawQuotedFieldWithTitle, rawQuotedFieldContinuedAfterMark, rawQuotedFieldAmbiguousAside,
    ...ambiguousQuotedFields, ...slashVideoLists, malformedEncodedProse, incompleteEscapeInProse, malformedHistoricalPrompt]) {
    await input.fill(note);
    await submit.click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    await expect(videoNodes(page)).toHaveCount(0);
  }
  const unknown = 'https://example.com/watch?q=source%23tag&return=https://example.net/callback';
  await input.fill(`查看这条分享「${unknown}」`);
  await submit.click();
  await expect(dialog).toBeHidden();
  await expect(videoNodes(page)).toHaveCount(1);
  expect((await workspace.state()).videos![0]!.content.originalUrl).toBe(unknown);
  await page.getByRole('button', { name: '添加视频链接', exact: true }).click();
  await input.fill('https://example.com/article。 点击查看详情');
  await submit.click();
  await expect(dialog).toBeHidden();
  await expect(videoNodes(page)).toHaveCount(2);
  expect((await workspace.state()).videos![1]!.content.originalUrl).toBe('https://example.com/article');
  await page.getByRole('button', { name: '添加视频链接', exact: true }).click();
  await input.fill(`打开(YouTube:<${youtube}>)`);
  await submit.click();
  await expect(dialog).toBeHidden();
  await expect(videoNodes(page)).toHaveCount(3);
  expect((await workspace.state()).videos![2]!.content.originalUrl).toBe(youtube);
  for (const [index, [share, originalUrl, startSeconds]] of ([
    [`url="${youtube}。请立即播放"`, youtube + '。请立即播放', null],
    [`分享（视频：${youtube}。请立即播放，有声音吗?）`, youtube, 75],
    [`分享（视频：${youtube}。打开App观看|#投研）`, youtube, 75],
    [`分享（视频：${decimalStart}。请立即播放，有声音吗?!）`, decimalStart, 75.5],
    [`分享（视频：${decimalStart}。打开App观看，#投研  #估值）`, decimalStart, 75.5],
    [quotedDescription, youtube, 75],
    [quotedNestedDescription, youtube, 75],
    [quotedReport, decimalStart, 75.5],
    [quotedWithParameterExample, youtube, 75],
    [quotedWithContext, youtube, 75],
    [`视频：${youtube}。打开App观看，#话题=投研 | #视频`, youtube, 75],
    [`分享（视频：${youtube}。打开App观看#投研 / #视频）`, youtube, 75],
    [`分享（视频：${assignedFragment}）`, assignedFragment, 90],
    [quotedSentence, youtube, 75],
    [quotedTopicPair, youtube, 75],
    [quotedTopicLine, youtube, 75],
    [quotedCompactTopicLine, youtube, 75],
    [quotedSeparateTopicLine, youtube, 75],
    [quotedEmptyFieldAndExample, youtube + '&return=', 75],
    [quotedExampleWithAside, youtube + '&return=', 75],
    [quotedExampleAfterSentence, youtube + '&return=', 75],
    [markedExampleAfterSentence, youtube + '&return=', 75],
    [quotedExampleInOuterAside, youtube + '&return=', 75],
    [quotedExampleAfterExplanation, youtube + '&return=', 75],
    [quotedExampleAfterShortExplanation, youtube + '&return=', 75],
    [quotedExampleWithinExplanation, youtube + '&return=pre', 75],
    [quotedExampleWithoutComma, youtube + '&return=', 75],
    ...quotedParameterExamples.map(share => [share, youtube + '&return=', 75] as const),
    [quotedExampleWithinUnpunctuatedExplanation, youtube + '&return=annual-report', 75],
    [quotedExampleBeforeSpacedPeriod, youtube + '&return=', 75],
    [quotedCopyExample, youtube, 75],
    ...sharesWithProse.map(share => [share, youtube, 75] as const),
    [`视频：${descriptiveFeatureAddress}。想了解10%回报?点击播放。`, descriptiveFeatureAddress, 75],
    [`视频：${other}。点击播放?是的！`, other, null],
    [`视频：${encodedProseAddress}`, encodedProseAddress, null],
    [`视频：${slashInQueryValue}`, slashInQueryValue, 75],
    [`视频：<${wrappedSlashQueryValue}>`, wrappedSlashQueryValue, 75],
    [`视频：${indexedPlaylist}。点击播放?是的！`, indexedPlaylist, null],
    [`视频1：<${nestedCallbackQuery}>`, nestedCallbackQuery, 75],
    [describedChapter, chapterTitleYouTube, 75],
    [`视频：${historicalStatistics}`, historicalStatistics, 75],
    [`视频：${chapterTitleBili}。想了解10%回报?点击播放。`, chapterTitleBili, 75],
    ...historicalPromptedShares.map(([address, site, , start]) =>
      [`视频：${address}${site === '抖音' ? '。 复制打开抖音' : '。 点击播放'}`, address, start] as const),
    [quotedDecoratedTopicLine, youtube, 75],
    [quotedTopicDate, youtube, 75],
    [quotedTopicEmoji, youtube, 75],
    [quotedTopicCheck, youtube, 75],
    [quotedTopicEllipsis, youtube, 75],
    [`分享（视频：${assignedFragment} | #视频）`, assignedFragment, 90],
    [`分享（视频：${assignedFragment}。 | #视频）`, assignedFragment, 90],
    [`分享（视频：${assignedFragment}?! | #视频）`, assignedFragment, 90],
  ] as const).entries()) {
    await page.getByRole('button', { name: '添加视频链接', exact: true }).click();
    await input.fill(share);
    await submit.click();
    await expect(dialog).toBeHidden();
    await expect(videoNodes(page)).toHaveCount(index + 4);
    expect((await workspace.state()).videos!.at(-1)!.content).toMatchObject({ originalUrl, startSeconds });
  }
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
