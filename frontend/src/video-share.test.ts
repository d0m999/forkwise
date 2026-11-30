import { describe, expect, it } from 'vitest';
import { videoLinkContent } from '../../backend/src/mapping/video-link';
import { extractVideoShare } from './video-share';

const youtube = 'https://youtu.be/M7lc1UVf-VE?t=75';
const youtubeShare = youtube + '&si=QqipewDsWGYCPwku';
const bili = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&start_progress=75000';
const biliShare = bili + '&share_source=copy_web';
const longId = '7189199917703859514';
const other = 'https://example.com/article?chapter=1';
const modes = ['clipboard', 'explicit'] as const;

describe.each(modes)('视频分享 %s', mode => {
  it.each([
    [youtubeShare, 'YouTube', 'M7lc1UVf-VE', 75, null],
    ['https://www.youtube.com/watch?v=M7lc1UVf-VE&list=PLexample&t=1m15s', 'YouTube', 'M7lc1UVf-VE', 75, null],
    ['https://m.youtube.com/shorts/M7lc1UVf-VE', 'YouTube', 'M7lc1UVf-VE', null, null],
    ['https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?start=19', 'YouTube', 'M7lc1UVf-VE', 19, null],
    ['https://www.youtube.com/live/M7lc1UVf-VE#t=20', 'YouTube', 'M7lc1UVf-VE', 20, null],
    [biliShare, '哔哩哔哩', 'BV1xx411c7mD', 75, 2],
    [`https://www.bilibili.com/video/av${longId}/?p=4&t=22`, '哔哩哔哩', 'av' + longId, 22, 4],
    [`https://player.bilibili.com/player.html?aid=${longId}&p=3`, '哔哩哔哩', 'av' + longId, null, 3],
    [`https://player.bilibili.com/player.html?bvid=BV1xx411c7mD&t=30`, '哔哩哔哩', 'BV1xx411c7mD', 30, null],
  ])('保留原始地址 %s、平台、视频 ID、起播点和分 P', (originalUrl, site, contentId, startSeconds, part) => {
    const share = extractVideoShare(`  ${originalUrl}\n`, mode);
    expect(share?.originalUrl).toBe(originalUrl);
    expect(videoLinkContent(share!.originalUrl)).toMatchObject({ originalUrl, site, contentId, startSeconds, part });
  });

  // YouTube Help (57741) documents copying a link with a start time. Historic share query
  // values appear in the NIFC IROC workshop PDF and the user report yt-dlp/yt-dlp#12139.
  it.each([
    [`这是周会材料：${youtubeShare}\n请先看这段。`, youtubeShare],
    [`【研究片段-哔哩哔哩】 ${biliShare}`, biliShare],
    [`来源："${youtubeShare}"（供参考）`, youtubeShare],
    [`打开(YouTube:<${youtube}>)`, youtube],
    [`链接：<${biliShare}&note=first%20part> 请观看`, biliShare + '&note=first%20part'],
    [`请看这段：${youtube}。立即播放`, youtube],
    [`视频：${youtube}.5， 点击播放`, youtube + '.5'],
    [`视频：${youtube}.5。2分钟后讨论`, youtube + '.5'],
    [youtube + '。', youtube],
    [youtube + '.5。', youtube + '.5'],
    [`${youtubeShare}。打开 YouTube 观看`, youtubeShare],
    [`视频：${biliShare}，打开哔哩哔哩观看`, biliShare],
    [`分享：${youtube}。下次讨论这个片段`, youtube],
    [`资料清单（视频：${youtube}，供参考）`, youtube],
    [`资料清单（视频：${bili}，供参考）`, bili],
    [`视频：${youtube}；配套资料随后给出`, youtube],
    [`他写道：“请先看这里 ${youtube}”`, youtube],
    [`视频：${youtube}&feature=youtu.be。复制链接，然后打开 YouTube 播放。`, youtube + '&feature=youtu.be'],
    [`视频：${bili}&is_story_h5=false。复制链接后打开哔哩哔哩观看。`, bili + '&is_story_h5=false'],
    [`推荐：${biliShare}（中文字幕 含片段），打开观看`, biliShare],
    [`分享（视频：${youtube}。请继续播放）`, youtube],
    [`视频：<${youtube}&lang=zh。✅已看>`, youtube + '&lang=zh。✅已看'],
    [`视频：${youtube}&ref=(说明；备份：www.example.org/video)`, youtube + '&ref=(说明；备份：www.example.org/video)'],
    [`视频：${youtube}&label=chapter.2`, youtube + '&label=chapter.2'],
    [`视频：${youtube}\n备注附在 report.pdf`, youtube],
  ])('从边界清楚的说明保留原地址 %s', (text, originalUrl) => {
    expect(extractVideoShare(text, mode)?.originalUrl).toBe(originalUrl);
  });

  it.each([
    youtube + '&note=hello!',
    youtube + '&title=第一部分。章节：二',
    youtube + '&return=https://example.com/callback?t=second&lang=zh',
    youtube + '&website=www.example.org/notes',
    youtube + '&utm_source=blog.www.example.org',
    youtube + '&ref=https://m.www.example.com/page',
    bili + '&utm_source=blog.www.example.org',
    bili + '&ref=https://m.www.example.com/page',
    youtube + '&ref=bilibili.com/video/BV1xx411c7mD',
    youtube + '&ref=source=bilibili.com/video/BV1xx411c7mD',
    youtube + '&ref=(说明／备份：www.bilibili.com/video/BV1xx411c7mD)',
    youtube + '&ref=(说明；备份：www.bilibili.com/video/BV1xx411c7mD)',
    youtube + '&ref=(备用：www.example.org/video?clip=2)',
    youtube + '.5',
    'https://youtu.be/M7lc1UVf-VE?autoplay',
    youtube + '&q=标题。看完标注',
    youtube + '&q=标题。✅已看',
    youtube + '&return=(preview:https://example.com/clip?token=abc)&lang=zh',
    youtube + '&return=【标签，https://example.com/clip?token=abc】',
    youtube + '&return=(镜像／备用视频【https://example.com/clip】)&lang=zh',
    youtube + '&q=片段（字幕）&lang=zh',
    youtube + '。点击播放?继续%20播放',
    biliShare + "&q=O'Reilly(tag)&filter[]=unpaired)&label=%3C预告👩‍💻%3E#sources/https://example.com/feed%23clip!",
  ])('保留 URI 中的参数、标点和有归属的内嵌地址 %s', originalUrl => {
    expect(extractVideoShare(originalUrl, mode)?.originalUrl).toBe(originalUrl);
    expect(extractVideoShare(`来源：<${originalUrl}> 供参考`, mode)?.originalUrl).toBe(originalUrl);
  });

  it.each([
    `  主视频：${youtube}\n备用：${bili}\n仍待研究  `,
    `视频1=${youtube}／参考2=${bili}`,
    `分享（主视频：${youtube}；备用视频【${bili}】）`,
    `<${youtube}>；参考网页：${other}`,
    `<${youtube}，${other}>`,
    `参考网页：${other}。视频：${youtube}`,
    `${youtube} ...https://example.org/video`,
    `${youtube} ...www.example.org`,
    `视频：${youtube}...www.example.org/video?clip=2`,
    `视频：${youtube}...//www.example.org/video?clip=2`,
    `视频：${bili}...www.example.org/video?clip=2`,
    `${youtube} ／www.example.org/video`,
    `${youtube} ｜www.example.org/video`,
    `${youtube} …www.example.org/video`,
    `<${youtube}> ［www.example.org/video］`,
    `<${youtube}>；备份=www.bilibili.com/video/BV1xx411c7mD`,
    `来源：<${youtube}（备用：www.example.org/video?clip=2）>`,
    `“${youtube}；备用：www.example.org/video?clip=2”`,
    `来源：<${bili}（备用：www.example.org/video?clip=2）>`,
    `“${bili}；备用：www.example.org/video?clip=2”`,
    `${youtube} ...${bili}`,
    `视频：${youtube}\n备份：www.bilibili.com/video/BV1xx411c7mD`,
    `视频：${youtube}\n备份：...www.bilibili.com/video/BV1xx411c7mD`,
    `视频：${youtube}／备份：www.bilibili.com/video/BV1xx411c7mD`,
    `资料：${youtube}&lang=zh／备份：www.bilibili.com/video/BV1xx411c7mD`,
    `视频：${youtube}&lang=zh；备用：www.example.org/video`,
    `视频：${youtube}&lang=zh，备用：www.example.org/video`,
    `视频：${youtube}&lang=zh：备用：www.example.org/video`,
    `视频：${youtube}；参考：bilibili.com/read/cv12345678?page=1`,
    `视频：${youtube}：参考：bilibili.com/read/cv12345678?page=1`,
    `视频：${youtube}（备用：www.example.org/video?clip=2）`,
    `视频：${bili}（备用：www.example.org/video?clip=2）`,
    `视频：${youtubeShare}（备用：www.example.org/video?clip=2）`,
    `视频：<${youtubeShare}（备用：www.example.org/video?clip=2）>`,
    `视频：${biliShare}（备用：www.example.org/video?clip=2）`,
    `视频：<${biliShare}（备用：www.example.org/video?clip=2）>`,
    `视频：${youtube}\n备份：bilibili.com/video/BV1xx411c7mD`,
    `视频：${youtube}\n备份：bilibili.com`,
    `视频：${bili}\n参考：example.org`,
    `视频：${bili}\n参考：example.video`,
    `视频：${bili}\n参考：例子.中国`,
    `视频：${youtube}\n参考：www.例子.cn/视频`,
    `视频：${bili}\n备份：youtu.be/M7lc1UVf-VE`,
    `视频：${bili}\n备份：youtu.be/M7lc1UVf-VE.`,
    `视频：${youtube}\n参考：bilibili.com/read/cv12345678`,
    `参考：en.wikipedia.org/wiki/Video\n视频：${youtube}`,
    `视频：${youtube}&return=(${other})；备用视频：${bili}`,
    `视频：${youtube}（精校）【参考链接=${other}】`,
    `${youtube} mailto:desk@example.com`,
    `ftp://archive.example/file/${youtube}`,
    `view-source:${youtube}`,
    `分享：<${youtube}&q=%GG> 供参考`,
    `分享：<${youtube}&q=two words> 供参考`,
    `分享：<${youtube}`,
    `地址："${youtube} &t=90"`,
    `url="${youtube}&return="two words"&t=90"`,
    `url="${youtube}&return=" two words "&t=90"`,
    `url="${youtube}".mp4&t=90`,
    `url="${youtube}"。draft&t=90`,
    `链接：<${youtube}> &t=90`,
    `链接：${youtube} &t=90`,
    `链接：${youtube}（字幕 内嵌）&t=90`,
    `链接：${youtube}（字幕`,
    `${youtube}（解说版）`,
    youtube + '；配套资料随后给出',
    youtube + '，供参考',
    youtube + '。看完标注',
    youtube + '。2分钟后讨论',
    youtube + '.',
    youtube + '。✅已看',
    youtube + '：看完标注',
    youtube + '、讨论',
    youtube + ',2分钟',
    bili + '。看完标注',
    bili + '。✅已看',
    'https://www.bilibili.com/video/BV1xx411c7mD/?p=2：第二段留到下周',
    `视频：${youtube}&q=标题。请立即播放`,
    `参考：${youtube}&q=标题。 请立即播放`,
    `视频：${youtube}&lang=zh。✅已看`,
    `视频：${youtube}&lang=zh。 ✅已看`,
    `视频：${youtube}&lang=zh,✅已看`,
    `视频：${youtube}&lang=zh.✅已看`,
    `资料：${bili}&title=片段；下次讨论`,
    `视频1：${youtube}/reference2:${other}`,
    `视频：${youtube}。点击播放?继续%GG`,
    `https://www.douyin.com/video/${longId}?t=75`,
    `抖音视频：https://www.douyin.com/video/${longId}?t=75`,
    'https://www.xiaohongshu.com/explore/698c6fae000000001a021826',
    'https://b23.tv/BV1xx411c7mD',
    'https://www.youtube.com/playlist?list=PLexample',
    'www.bilibili.com/video/BV1xx411c7mD',
    'https://www.youtube.com/watch?v=short',
    'https://youtu.be.evil.example/M7lc1UVf-VE',
    'https://www.youtube.com@evil.example/watch?v=M7lc1UVf-VE',
    'https://www.youtube.com:4321/watch?v=M7lc1UVf-VE',
    'https:///youtu.be/M7lc1UVf-VE',
    'https://player.bilibili.com/feed?bvid=BV1xx411c7mD',
    other,
  ])('不创建视频，保留交给入口处理的原文 %s', text => {
    expect(extractVideoShare(text, mode)).toBeNull();
  });
});
