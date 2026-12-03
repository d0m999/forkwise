import { expect, it } from 'vitest';
import { bilibiliOriginalPage, parseVideoUrl, readDirectVideoLink, videoLinkContent, videoEmbedUrl, videoOriginalSite } from '../src/mapping/video-link.js';

const youtube = 'https://www.youtube.com/watch?v=M7lc1UVf-VE';
const bilibili = 'https://www.bilibili.com/video/BV1xx411c7mD/';
const longId = '7492939551695375668';

it.each([
  '',
  'example.com/video',
  'https://',
  'ftp://example.com/video',
  'https://user:secret@example.com/video',
  `打开(${youtube})查看`,
  `<${youtube}>`,
  `${youtube}&t=75<${bilibili}>`,
  `${youtube}&t=75备用<${bilibili}>`,
  youtube + '&q=clip>',
  youtube + '&q="clip"',
  youtube + '|' + bilibili,
  youtube + '{' + bilibili + '}',
  youtube + '\\' + bilibili,
  youtube + '^' + bilibili,
  youtube + '`' + bilibili,
  youtube + '&q=100%',
  youtube + '&q=%A',
  youtube + '&q=%GG',
  youtube + '#t=75#' + bilibili,
  'https:///www.youtube.com/watch?v=M7lc1UVf-VE',
  youtube + '&q=x\0y',
  youtube + '&q=x\x7fy',
  youtube + '\u0085' + bilibili,
  youtube + '&q=x\u009fy',
  youtube + '&q=x\ud800y',
  youtube + '&q=x\udc00y',
  youtube + '&q=x\ufdd0y',
  youtube + '&q=x\uffffy',
  youtube + '&q=x\u{10ffff}y',
  youtube + '\n',
  `${youtube} 点击播放`,
  `${youtube} ${bilibili}`,
  `${youtube}\n${bilibili}`,
])('拒绝非单条合法 HTTP(S) 地址 %s', input => {
  expect(parseVideoUrl(input)).toBeNull();
});

it.each([
  ['https://www.youtube.com/watch?v=M7lc1UVf-VE&t=unknown', 'YouTube'],
  ['https://player.bilibili.com/player.html?episodeId=232465', '哔哩哔哩'],
  ['https://www.xiaohongshu.com/explore/note', null],
  ['https://www.youtube.com.example.org/watch?v=M7lc1UVf-VE', null],
  ['https://www.bilibili.com:8000/video/BV1xx411c7mD/', null],
] as const)('旧视频无法嵌入时按原地址确认两站原页 %s', (url, site) => {
  expect(videoOriginalSite(url)).toBe(site);
});

it('沿用 4096 字符的地址长度上限', () => {
  const url = youtube.padEnd(4096, 'x');
  expect(parseVideoUrl(url)).toBeInstanceOf(URL);
  expect(parseVideoUrl(url + 'x')).toBeNull();
});

it.each([
  'http://example.com/video?q=O\'Reilly(tag)&filter=unpaired)',
  youtube + '&return=https://example.com/callback?q=two#sources/https://example.com/feed!',
  'https://web.archive.org/web/20240210213225/' + youtube,
  bilibili + '?title=%3C预告%3E（剪辑&p=2',
  'https://[2001:db8::1]/video?filter[]=test&q=%7C%7B%5C%25',
  youtube + '&return=https://example.com/预告👩‍💻&title=e\u0301&escape=%C2%85',
])('接受合法地址并在内容中保留完整原文 %s', originalUrl => {
  expect(parseVideoUrl(originalUrl)).toBeInstanceOf(URL);
  expect(videoLinkContent(originalUrl).originalUrl).toBe(originalUrl);
});

it.each([
  [youtube + '&t=1m15s', { site: 'YouTube', contentId: 'M7lc1UVf-VE', part: null, startSeconds: 75 }],
  [bilibili + '?p=2&start_progress=75000', { site: '哔哩哔哩', contentId: 'BV1xx411c7mD', part: 2, startSeconds: 75 }],
  ['https://player.bilibili.com/player.html?bvid=BV1xx411c7mD', { contentId: 'BV1xx411c7mD' }],
  ['https://player.bilibili.com/player.html?aid=' + longId, { contentId: 'av' + longId }],
  ['https://www.bilibili.com/video/av' + longId, { contentId: 'av' + longId }],
  ['https://www.douyin.com/video/' + longId + '#t=1m15s', { site: '抖音', contentId: longId, startSeconds: 75 }],
])('读取直链站点、视频编号、分 P 或播放起点 %s', (originalUrl, fields) => {
  expect(videoLinkContent(originalUrl)).toMatchObject({ originalUrl, ...fields });
});

it.each(['https://example.com/source', 'https://example.com/source%23clip'])(
  '片段内嵌套地址 %s 原样保存，并保留 75 秒起点',
  returnUrl => {
    const originalUrl = youtube + '#t=75&return=' + returnUrl;
    expect(parseVideoUrl(originalUrl)).toBeInstanceOf(URL);
    expect(videoLinkContent(originalUrl)).toMatchObject({ originalUrl, startSeconds: 75 });
  },
);

it.each([['75', 75], ['75s', 75], ['75.5', 75.5], ['1h15s', 3615]])(
  '读取起点参数 %s 的秒数',
  (start, seconds) => {
    expect(videoLinkContent(youtube + '&start=' + start).startSeconds).toBe(seconds);
  },
);

it('YouTube 播放器仅接收支持的视频身份与整秒起点', () => {
  const content = videoLinkContent(youtube + '&t=37.9&si=original-share-value');
  expect(videoEmbedUrl(content)).toBe('https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?start=37');
  expect(videoEmbedUrl(videoLinkContent(youtube))).toBe('https://www.youtube-nocookie.com/embed/M7lc1UVf-VE');
  expect(videoEmbedUrl({ ...content, contentId: 'old-record' })).toBeNull();
  expect(videoEmbedUrl({ ...content, contentId: 'abcdefghijk' })).toBeNull();
  expect(videoEmbedUrl(videoLinkContent('https://example.com/video/test'))).toBeNull();
});

it('哔哩哔哩从原链接选择 BV 或 AV、分 P 和时间，播放器链接保留明确指定的 cid', () => {
  const player = 'https://player.bilibili.com/player.html?';
  const direct = videoLinkContent(bilibili + '?p=3&start_progress=37500&share_source=copy_web');
  expect(videoEmbedUrl({ ...direct, part: 1, startSeconds: 0 })).toBe(player + 'bvid=BV1xx411c7mD&p=3&t=37.5&autoplay=0');
  expect(videoEmbedUrl({ ...direct, contentId: 'av123' })).toBeNull();
  expect(videoEmbedUrl(videoLinkContent('https://www.bilibili.com/video/av' + longId))).toBe(player + 'aid=' + longId + '&autoplay=0');
  expect(videoEmbedUrl(videoLinkContent(player + 'aid=' + longId + '&cid=12345&p=5&t=19')))
    .toBe(player + 'aid=' + longId + '&cid=12345&t=19&autoplay=0');
});

it('只有已确认的 B 站短链可使用解析后的身份、分 P 和分享起点', () => {
  const content = { ...videoLinkContent('https://b23.tv/example'), contentId: 'av' + longId, part: 4, startSeconds: 25 };
  expect(videoEmbedUrl({ ...content, shortLink: { state: 'confirmed', intent: 'paste' } }))
    .toBe('https://player.bilibili.com/player.html?aid=' + longId + '&p=4&t=25&autoplay=0');
  expect(videoEmbedUrl(content)).toBeNull();
  expect(videoEmbedUrl({ ...content, shortLink: { state: 'pending', intent: 'paste' } })).toBeNull();
});

const officialPlayer = 'https://player.bilibili.com/player.html?';
it.each([
  ['BVID=BV1qW4y1a7fU&Page=2&T=30', 'bvid=BV1qW4y1a7fU&p=2&t=30'],
  ['bvid=BV1qW4y1a7fU&p=3&page=2', 'bvid=BV1qW4y1a7fU&p=3'],
  ['bvid=BV1qW4y1a7fU&p=0&Page=2&page=3', 'bvid=BV1qW4y1a7fU&p=2'],
  ['bvid=BV1qW4y1a7fU&CID=1572017681&page=1', 'bvid=BV1qW4y1a7fU&cid=1572017681'],
  ['bvid=BV1WYJ46PE4S&AID=941747210', 'aid=941747210'],
  ['bvid=BV1qW4y1a7fU&seasonId=24388&p=2', 'bvid=BV1qW4y1a7fU&p=2'],
])('官方播放器按原有优先级选择身份与分 P：%s', (query, expected) => {
  const link = readDirectVideoLink(officialPlayer + query)!;
  expect(videoEmbedUrl(link.content)).toBe(officialPlayer + expected + '&autoplay=0');
});

it.each(['episodeId=232465', 'EpisodeId=232465&episodeid=0', 'kind=1'])(
  '带节目身份的播放器地址保留原页：%s', parameter => {
    const url = officialPlayer + 'bvid=BV1qW4y1a7fU&' + parameter;
    expect(readDirectVideoLink(url)).toBeNull();
    expect(videoEmbedUrl({ ...videoLinkContent(url), contentId: 'BV1qW4y1a7fU' })).toBeNull();
    expect(bilibiliOriginalPage(url)).toBe(url);
  });
