import { expect, it } from 'vitest';
import { videoLinkContent } from '../../backend/src/mapping/video-link';
import { extractVideoShare } from './video-share';

const videoId = 'M7lc1UVf-VE';
const youtube = 'https://youtu.be/' + videoId + '?t=75';
const youtubeShare = youtube + '&si=QqipewDsWGYCPwku';
const biliId = 'BV1xx411c7mD';
const bili = 'https://www.bilibili.com/video/' + biliId + '/?p=2&start_progress=75000';
const biliShare = bili + '&share_source=copy_web';
const avId = '7189199917703859514';
const biliWebUrl = 'https://www.bilibili.com/video/' + biliId + '/?p=2&share_source=copy_web';
const biliWebTracking = '&vd_source=0123456789abcdef0123456789abcdef';
const biliWebTitle = '【【系列】测试视频（第 2 集）】';
const youtubeCopy = 'https://youtu.be/fNk_zzaMoSs?si=sHaR3T0k3nABCD12';

it.each([
  [youtube, 'YouTube', videoId, 75, null],
  [youtubeShare, 'YouTube', videoId, 75, null],
  [`https://www.youtube.com/watch?v=${videoId}&list=PLexample&index=2&t=1m15s`, 'YouTube', videoId, 75, null],
  [`https://m.youtube.com/watch?v=${videoId}#t=1m15s`, 'YouTube', videoId, 75, null],
  [`https://music.youtube.com/watch?v=${videoId}&t=75`, 'YouTube', videoId, 75, null],
  [`https://m.youtube.com/shorts/${videoId}`, 'YouTube', videoId, null, null],
  [`https://www.youtube-nocookie.com/embed/${videoId}?start=19`, 'YouTube', videoId, 19, null],
  [`https://www.youtube.com/live/${videoId}#t=20`, 'YouTube', videoId, 20, null],
  [biliShare, '哔哩哔哩', biliId, 75, 2],
  [`https://m.bilibili.com/video/av${avId}/?p=4&t=22`, '哔哩哔哩', 'av' + avId, 22, 4],
  [`https://www.bilibili.com/en/video/${biliId}/?p=2&t=75&share_source=sample!`, '哔哩哔哩', biliId, 75, 2],
  [`https://www.bilibili.com/zh-Hant/video/av${avId}/?p=4&t=22`, '哔哩哔哩', 'av' + avId, 22, 4],
  [`https://player.bilibili.com/player.html?aid=${avId}&p=3`, '哔哩哔哩', 'av' + avId, null, 3],
  [`https://player.bilibili.com/player.html?bvid=${biliId}&t=30`, '哔哩哔哩', biliId, 30, null],
])('读取两站直链 %s 的原始地址、视频 ID、起播点和分 P', (originalUrl, site, contentId, startSeconds, part) => {
  expect(extractVideoShare(`  ${originalUrl}\n`)).toEqual({ originalUrl });
  expect(videoLinkContent(originalUrl)).toMatchObject({ originalUrl, site, contentId, startSeconds, part });
});

it.each([
  youtube + '.5',
  youtube + '&return=https://example.org/clip?token=abc&lang=zh',
  youtube + '&return=https%3A%2F%2Fexample.org%2Fcallback%3Fsection%3D2',
  youtube + '&ref=https://example.org/a,b?redirect=//www.other.org/path',
  youtube + '&return=(preview:https://example.org/clip?token=abc)&lang=zh',
  youtube + '&utm_source=blog.www.example.org',
  youtube + '&ref=https://m.www.example.com/page',
  youtube + '&title=第一部分。章节：二',
  youtube + '&si=test.with~punctuation!&feature=fixture!',
  bili + '&share_source=sample!&vd_source=opaque%2Fvalue',
  bili + '&share_source=copy_web%EF%BC%8C说明',
  biliWebUrl + biliWebTracking + 'aF09',
  youtubeCopy + '-extra',
  biliWebUrl + biliWebTracking + '%E3%80%82%E7%9C%8B%E5%AE%8C%E6%A0%87%E6%B3%A8',
  youtubeCopy + '&custom=0123456789abcdef0123456789abcdef。看完标注',
  bili + '&return=https://example.org/?share_source=copy_web，说明',
  youtubeCopy + '&return=' + biliWebUrl,
  biliWebUrl + '&return=' + youtubeCopy,
  youtubeCopy + '&return=(preview:' + biliWebUrl + ')',
  youtubeCopy + '&return=(https://example.org/doc)',
  biliWebUrl + '&return=//intranet:8443/report',
  youtubeCopy + '&return=192.0.2.1/docs',
  youtubeCopy + '#sources/https://example.org/chapter',
  youtubeCopy + '&ref=(mirror=//cdn.example.org/notes;part=2)',
  biliWebUrl + '&ref=(sftp://example.org/clip)',
  youtubeCopy + '&return=\'' + biliWebUrl + '\'',
  youtubeCopy + '&return=https://example.org/a,https://example.org/b',
  youtubeCopy + '&return=www.example.org/a,https://example.org/b',
  youtubeCopy + '&return=https%3A%2F%2Fexample.org,https://example.org/b',
  youtubeCopy + '&return=https%3A%2F%2Fwww.example.org%2Freturn%3Fnext%3Dhttps://www.example.net/',
  youtubeCopy + '&return=https://www.example.org/return?next=https://www.example.net/',
  youtubeCopy + '&ref=https://example.org/clip;镜像=//cdn.example.net/video',
  biliWebUrl + '&ref=(https://example.org/a;视频2=//cdn.example.org/a)',
  youtubeCopy + '&utm_content=version:1.2.3.4',
  biliWebUrl + '&q=version:1.2.3.4',
  youtubeCopy + '&filename=draft,archive.zip',
  youtubeCopy + '#sources/https://example.org/chapter,https://example.org/notes',
  biliShare + "&q=O'Reilly(tag)&filter[]=unpaired)&label=%3C预告👩‍💻%3E#sources/https://example.com/feed%23clip!",
])('逐字保留合法直链的参数、标点和嵌套地址 %s', originalUrl => {
  expect(extractVideoShare(originalUrl)).toEqual({ originalUrl });
});

// Bilibili's video page bundle defines handleShareLink and formats the optional
// precise jump from the same integer seconds that it includes in the copied URL.
// https://s1.hdslb.com/bfs/static/jinkela/video/video.1c844672f6c28a9d90567bb0d4993ae0069bda16.js
it.each([
  [`${biliWebTitle} ${biliWebUrl}`, biliWebUrl, null],
  [`【Python 的 9//2 为什么等于 4？】 ${biliWebUrl}`, biliWebUrl, null],
  [`【Python 整除：a//b 和 17 //5】 ${biliWebUrl}`, biliWebUrl, null],
  [`【Python 整除：9 //2.0】 ${biliWebUrl}`, biliWebUrl, null],
  [`${biliWebTitle} ${biliWebUrl}${biliWebTracking}`, biliWebUrl + biliWebTracking, null],
  [`${biliWebTitle} ${biliWebUrl.replace('/video/', '/en/video/')}`, biliWebUrl.replace('/video/', '/en/video/'), null],
  [`${biliWebTitle} 【精准空降到 01:15】${biliWebUrl}&t=75`, biliWebUrl + '&t=75', 75],
  [`${biliWebTitle} 【精準空降到 1:02:03】${biliWebUrl}&t=3723`, biliWebUrl + '&t=3723', 3723],
])('保留哔哩哔哩网页原生分享地址 %s 及精准空降时间', (input, originalUrl, startSeconds) => {
  expect(extractVideoShare(input)).toEqual({ originalUrl });
  expect(videoLinkContent(originalUrl)).toMatchObject({ originalUrl, startSeconds, part: 2 });
});

it.each([
  ['YouTube si', youtubeCopy, youtubeCopy],
  ['哔哩哔哩 share_source 直链', biliWebUrl, biliWebUrl],
  ['哔哩哔哩 share_source 原生文案', `${biliWebTitle} ${biliWebUrl}`, biliWebUrl],
  ['哔哩哔哩 vd_source 直链', biliWebUrl + biliWebTracking, biliWebUrl + biliWebTracking],
  ['哔哩哔哩 vd_source 原生文案', `${biliWebTitle} ${biliWebUrl}${biliWebTracking}`, biliWebUrl + biliWebTracking],
])('保留完整的 %s，附带官网或说明时交给入口保留全文', (_name, input, originalUrl) => {
  expect(extractVideoShare(input)).toEqual({ originalUrl });
  expect(extractVideoShare(input + '&utm_content=version:1.2.3.4')).toEqual({
    originalUrl: originalUrl + '&utm_content=version:1.2.3.4',
  });
  for (const note of [
    ',另见www.sec.gov', '；另见sec.gov', '。看完标注', ';看完标注',
    '。12月复盘时用', '。TODO：补笔记', '（看完补笔记）', '(review)', '[メモ]', '【ملاحظة】', '()', '。', '。%E6%B3%A8',
  ]) {
    expect(extractVideoShare(input + note), note).toBeNull();
  }
});

it.each([
  ['ar', '\u200f【الهبوط الدقيق إلى 01:15】'],
  ['en', '【Precision jump to 01:15】'],
  ['es', '【Aterrizaje preciso en 01:15】'],
  ['id', '【Lompat tepat ke 01:15】'],
  ['ja', '【正確に01:15にジャンプ】'],
  ['ms', '【Lompat tepat ke 01:15】'],
  ['pt', '【Pouso preciso em 01:15】'],
  ['ru', '【Точный прыжок на 01:15】'],
  ['th', '【กระโดดตรงไปที่ 01:15】'],
  ['tr', '【Tam zamanlı atlama 01:15】'],
  ['vi', '【Nhảy chính xác đến 01:15】'],
  ['zh-Hans', '【精准空降到 01:15】'],
  ['zh-Hant', '【精準空降到 01:15】'],
])('读取 %s 站点路径和官方精准空降标记', (locale, marker) => {
  const originalUrl = biliWebUrl.replace('/video/', `/${locale}/video/`) + '&t=75';
  expect(extractVideoShare(`${biliWebTitle} ${marker}${originalUrl}`)).toEqual({ originalUrl });
  expect(videoLinkContent(originalUrl)).toMatchObject({ originalUrl, contentId: biliId, startSeconds: 75, part: 2 });
});

it.each([
  `这是周会材料：${youtubeShare}\n请先看这段。`,
  `请看这段：${youtubeShare}。打开 YouTube 观看`,
  `【研究片段-哔哩哔哩】 ${biliShare}，打开哔哩哔哩观看`,
  `[观看视频](${youtube} "周会材料")`,
  `[观看][v]\n\n[v]: <${bili}>`,
  `[文件名：readme.md](#notes)\n视频：${youtube}`,
  `[文件名：CONTRIBUTING.md](#notes)\n视频：${youtube}`,
  `[财报官网：investor.apple.com](#notes)\n视频：${youtube}`,
  `[观看 <${bili}>，并查看 sec.gov?search=edgar](#notes)`,
  `${youtube}\n原文 2:www.sec.gov/edgar/search`,
  `${youtube}\nSource 2:sec.gov:8443`,
  `视频：${youtube}\n参考 2:www.bilibili.com/video/BV1xx411c7mD?p=2`,
  `视频：${bili}\n原文: www.sec.gov:443/edgar/search`,
  `资料见 //intranet:8443. 10:30 复核\n视频：${youtube}`,
  `说明：//server:8443abc. 10:30 复核\n视频：${bili}`,
  `[查看 (<${bili}>) 分 P：&p=3](#notes)`,
  `视频：<${bili}> 分 P（&p=3）`,
  `视频：${youtube}。起播参数（?t=42）`,
  '视频：https://www.youtube.com/watch?v=fNk_zzaMoSs 播放列表参数 &list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi&index=1',
  `${bili}（分 P：&p=3）`,
  `${youtube}（播放列表：&list=PLexample&index=2）`,
  `视频：${bili} 分 P：&p=3`,
  `视频：<${bili}> 本地排序项 ?sort=author`,
  `  主视频：${youtube}\n备用：${bili}\n仍待研究  `,
  `${youtube} https://example.org/video`,
  ...['、', '，', ',', '；', ';', '：', ''].flatMap(separator => [
    youtubeCopy + separator + biliWebUrl,
    biliWebUrl + separator + youtubeCopy,
  ]),
  youtubeCopy + '。另见https://www.sec.gov/edgar/search',
  biliWebUrl + '。另见https://www.sec.gov/edgar/search',
  youtubeCopy + '。另见//www.sec.gov/edgar/search',
  youtube + '&ref=(说明；备份：www.bilibili.com/video/BV1xx411c7mD)',
  biliWebUrl + biliWebTracking + ',另见www.sec.gov/edgar',
  `${biliWebTitle} ${biliWebUrl}${biliWebTracking},另见www.sec.gov/edgar`,
  ...[youtubeCopy, biliWebUrl].flatMap(url => [
    url + '。另见www.sec.gov/edgar/search',
    url + '。另见sec.gov/edgar/search',
    url + ',另见www.sec.gov/edgar/search',
    url + '另见sec.gov/edgar/search',
    url + '。另见//192.0.2.1/docs',
    url + '。另见192.0.2.1/docs',
    url + '&return=(https://example.org/doc)。另见https://www.sec.gov/edgar/search',
    url + '&return=(https://example.org/doc),https://www.sec.gov/edgar/search',
    url + '&ref=//intranet/docs,另见https://www.sec.gov',
    url + '#sources/https://example.org/chapter。另见https://www.sec.gov/edgar/search',
  ]),
  `${biliWebTitle} ${biliWebUrl}、${youtubeCopy}`,
  youtube + '。看完标注',
  youtubeCopy + '。看完标注',
  youtubeShare + '。打开 YouTube',
  biliShare + '，打开哔哩哔哩观看',
  `${biliWebTitle} ${biliWebUrl}${biliWebTracking}。补充说明`,
  `${biliWebTitle} ${youtube}`,
  `${biliWebTitle} ${bili}`,
  `${biliWebTitle} 【精准空降到 01:16】${biliWebUrl}&t=75`,
  `${biliWebTitle} 【精准空降到 01:15】${biliWebUrl}`,
  `【参考 https://example.org/video】 ${biliWebUrl}`,
  `【另见 www.sec.gov/edgar/search】 ${biliWebUrl}`,
  `【另见 ftp://ftp.gnu.org/gnu/】 ${biliWebUrl}`,
  `【另见 //www.sec.gov/edgar/search】 ${biliWebUrl}`,
  `【另见 //192.0.2.1/docs】 ${biliWebUrl}`,
  `【资料：//intranet:8443/report】 ${biliWebUrl}`,
  `【资料：//intranet/report】 ${biliWebUrl}`,
  `【网址:sec.gov:443】 ${biliWebUrl}`,
  `${biliWebTitle} 【正確に01:16にジャンプ】${biliWebUrl}&t=75`,
  `${biliWebTitle} 【Jump to 01:15】${biliWebUrl}&t=75`,
  `${biliWebTitle} ${biliWebUrl.replace('/video/', '/fr/video/')}`,
  `${biliWebTitle} ${biliWebUrl}\n补充：待研究`,
  youtube + '&return=malformed%GG',
  `https://www.douyin.com/video/${avId}?t=75`,
  'https://www.xiaohongshu.com/explore/698c6fae000000001a021826',
  '普通笔记 https://b23.tv/5x4wy5f',
  '【参考 www.sec.gov-哔哩哔哩】 https://b23.tv/5x4wy5f',
  'https://www.bilibili.com/read/cv12345678',
  'https://www.youtube.com/playlist?list=PLexample',
  'https://example.org/video',
  'www.bilibili.com/video/BV1xx411c7mD',
  'https://www.youtube.com/watch?v=short',
  `https://youtube.com.evil.example/watch?v=${videoId}`,
  `https://youtube.com@evil.example/watch?v=${videoId}`,
  `https://www.youtube.com:4321/watch?v=${videoId}`,
  `https:///youtu.be/${videoId}`,
  `https://player.bilibili.com/feed?bvid=${biliId}`,
])('交给入口完整保留说明、笔记、歧义或非直链输入 %s', input => {
  expect(extractVideoShare(input)).toBeNull();
});

it.each(['https://b23.tv/5x4wy5f', '【【官方 MV】Never Gonna Give You Up - Rick Astley-哔哩哔哩】 https://b23.tv/5x4wy5f'])(
  '接收待识别的短链和移动端原生分享 %s', input => expect(extractVideoShare(input)).toEqual({ originalUrl: 'https://b23.tv/5x4wy5f' }));

it('保留 App 标记点，拒绝与明示起点冲突的文案', () => {
  const sample = '【LOSER｜俄语翻唱｜Sati Akura-哔哩哔哩】【视频标记点 00:15】 https://b23.tv/F996Mn3';
  expect(extractVideoShare(sample)).toEqual({ originalUrl: 'https://b23.tv/F996Mn3', markerSeconds: 15 });
  expect(extractVideoShare(sample + '?t=30')).toBeNull();
});
