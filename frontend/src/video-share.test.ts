import { describe, expect, it } from 'vitest';
import { isDirectVideoAddress, parseVideoUrl, videoLinkContent } from '../../backend/src/mapping/video-link';
import { extractVideoShare } from './video-share';

const youtube = 'https://youtu.be/M7lc1UVf-VE?t=75&si=abc';
const other = 'https://youtu.be/dQw4w9WgXcQ';
const bili = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&start_progress=75000';
const longId = '7189199917703859514';
const youtubeTracked = 'https://youtu.be/M7lc1UVf-VE?t=75&si=QqipewDsWGYCPwku';
const biliTracked = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&t=75&vd_source=0123456789abcdef0123456789abcdef';

describe('单网址视频分享', () => {
  it.each([
    [youtube, youtube],
    [`复制这条分享：${youtube} ，打开 YouTube`, youtube],
    [`打开（${bili}&title=（剪辑）。`, bili + '&title=（剪辑'],
    [`打开(${youtube}&q=tag)en/US&filter:clip=(take)查看`, youtube + '&q=tag)en/US&filter:clip=(take'],
    [`打开'${youtube}&q=tag'en&label='phone' 查看`, youtube + "&q=tag'en&label='phone"],
    [`打开(${youtube}&q=filter)(${other})&keep=one)查看`, youtube + `&q=filter)(${other})&keep=one`],
    [`（主视频：https://youtu.be/M7lc1UVf-VE?q=share;备用：${other}）&t=75）查看`,
      `https://youtu.be/M7lc1UVf-VE?q=share;备用：${other}）&t=75`],
    [`「${bili}&return=https://example.com/callback%3Fq%3Dtwo#sources/https://example.com/feed」`,
      bili + '&return=https://example.com/callback%3Fq%3Dtwo#sources/https://example.com/feed'],
    [`YouTube:<${youtube}>`, youtube],
    [`打开(YouTube:<${youtube}>)`, youtube],
    [`【YouTube:原版】${youtube}`, youtube],
    [`[YouTube:原版](${youtube})`, youtube],
    [`【视频来源 YouTube:原版】${youtube}`, youtube],
    [`[视频来源 YouTube:原版](${youtube})`, youtube],
    [`[Director's:原版](${youtube})`, youtube],
    ['打开(https://media.example.com/v/(trailer)for(https://video.example/clip).mp4?t=75)查看',
      'https://media.example.com/v/(trailer)for(https://video.example/clip).mp4?t=75'],
  ])('在两个入口保留 %s 的地址原字节', (text, expected) => {
    expect(extractVideoShare(text)?.originalUrl).toBe(expected);
    expect(extractVideoShare(text, 'explicit')?.originalUrl).toBe(expected);
  });

  it.each([
    ` ${youtube}\n${other} `,
    `主视频：${youtube};备用：${other}`,
    `（主视频：${youtube}；备用：${other}?q=filter）&t=30）查看`,
    `(${youtube})，(${other}?q=filter)&t=30 )`,
    `(${youtube})/(${other})`,
    `(${youtube}),(${other}?t=30)`,
    `(${youtube})。(${other}?q=filter)&t=30 )`,
    `<${youtube}；备用：${other}>`,
    `主视频:${youtube}。备用:${other}?p=2`,
    `主视频：${youtube}！备用：${other}?p=2`,
    `主视频：${youtube}；备用[HD]:${other}?p=2`,
    `主视频：${youtube}；备选【高清】:${other}`,
    `主视频：${youtube}；备选［高清］:${other}`,
    `主视频：${youtube}；*备用*:${other}`,
    `主视频：${youtube}；🔗备用→:${other}`,
    `主视频：${youtube}；备用链接（高清，带字幕）:${other}`,
    `上一条：${youtube}（另一条视频：${other}）`,
    `（${youtube}；备用视频【${other}】）`,
    `（${youtube}；【${other}】）`,
    `${youtube} mailto:desk@example.com`,
    `${youtube} urn:example:original`,
    `mailto:desk@example.com ${youtube}`,
    `<mailto:desk@example.com> ${youtube}`,
    `[mailto:desk@example.com] ${youtube}`,
    `${youtube} <mailto:desk@example.com>`,
    `${youtube} [mailto:desk@example.com]`,
    `${youtube} blob:null/7af23baf-02e8-46a0-b7f7-b098a0ce0bc1`,
    `blob:null/7af23baf-02e8-46a0-b7f7-b098a0ce0bc1 ${youtube}`,
    `${youtube} mailto:?subject=Video`,
    `mailto:?subject=Video ${youtube}`,
    `视频 <${youtube}>，邮箱：mailto:?subject=Video`,
    `${youtube} 邮箱：mailto:?subject=Video`,
    `${youtube} 本地视频：blob:null/7af23baf-02e8-46a0-b7f7-b098a0ce0bc1`,
    `视频 <${youtube}>，联系mailto:desk@example.com`,
    `视频 <${youtube}>，本地视频blob:null/7af23baf-02e8-46a0-b7f7-b098a0ce0bc1`,
    '分享（主视频：https://youtu.be/M7lc1UVf-VE?t=75；另一个链接https://example.com/clip）',
    `分享（主视频：${youtube}；另一个链接${other}）`,
    `分享（主视频：${youtube.split('?')[0]}；另一个链接${other}）`,
    '分享（主视频：https://www.bilibili.com/video/BV1xx411c7mD/?p=2&vd_source=abc；备用链接：【https://example.com/clip】&t=75）',
    '分享（主视频：https://www.bilibili.com/video/BV1xx411c7mD/?p=2&vd_source=abc；备用链接【https://example.com/clip】&t=75）',
    '分享（主视频：https://www.bilibili.com/video/BV1xx411c7mD/?p=2&vd_source=abc；备用链接：https://example.com/clip&t=75）',
    '分享（主视频：https://www.bilibili.com/video/BV1xx411c7mD/?p=2&vd_source=abc；备用链接https://example.com/clip&t=75）',
    '视频：https://youtu.be/M7lc1UVf-VE?t=75；备用链接=https://example.com/clip',
    `分享（主视频：${youtube}&return=data:text/plain,url:https://example.com/clip;备用链接：【${other}】）`,
    `分享（主视频：${youtube}&return=file:/notes;备用链接：${other}）`,
    `分享（主视频：${youtube}&return=data:text/plain,url:https://example.com/clip,备用链接：【${other}】）`,
    `视频：${biliTracked}；备用链接=${other}`,
    `视频：${biliTracked};${other}`,
    `视频：${biliTracked},${other}`,
    `(${biliTracked})/(${other}?q=filter)&keep=one)`,
    `主视频：${biliTracked};[${other}]`,
    `分享（主视频：${youtubeTracked};(${other})）`,
    `视频：https://www.bilibili.com/video/BV1xx411c7mD/?p=2;(${other})`,
    `分享（视频：https://www.bilibili.com/video/BV1xx411c7mD/?p=2;(${other})）`,
    `主视频：https://youtu.be/M7lc1UVf-VE?t=75,参考链接=${other}`,
    `视频：https://youtu.be/M7lc1UVf-VE?t=75：备用：${other}`,
    `视频：https://youtu.be/M7lc1UVf-VE?t=75【备用链接=${other}】`,
    `视频：https://youtu.be/M7lc1UVf-VE?t=75&from=web【备用链接=${other}】`,
    `https://youtu.be/M7lc1UVf-VE?t=75【备用链接${other}】`,
    `视频：https://youtu.be/M7lc1UVf-VE?t=75（精校）【备用链接=${other}】`,
    `视频：https://youtu.be/M7lc1UVf-VE?t=75&from=web【参考链接：${other}】`,
    `视频：https://youtu.be/M7lc1UVf-VE?t=75（精校）【参考链接：${other}】`,
    `视频：https://youtu.be/M7lc1UVf-VE?t=75（精校）【第二个链接=${other}】`,
    `视频：https://youtu.be/M7lc1UVf-VE?t=75【参考链接：${other}】&lang=zh`,
    `视频：https://youtu.be/M7lc1UVf-VE?t=75&feature=shared｜参考视频：${other}`,
    `分享（视频：https://youtu.be/M7lc1UVf-VE?t=75&feature=shared｜参考视频：${other}）`,
    `分享（视频：${youtubeTracked};备用链接=${other}）`,
    `分享（视频：${youtubeTracked}&return=data:text/plain,hello;备用链接：${other}）`,
    `视频：https://youtu.be/M7lc1UVf-VE?from=web；备用链接=【${other}】`,
    `视频：${youtubeTracked}&return=mailto:?subject=Video;Backup:https://example.com/clip`,
    `(${youtube.split('?')[0]}#t=75)/(${other})`,
    `(${youtube.split('?')[0]}#t=75)/(${other}?q=filter)&keep=one)`,
  ])('两个入口都拒绝明示的多个地址 %s', text => {
    expect(extractVideoShare(text)).toBeNull();
    expect(extractVideoShare(text, 'explicit')).toBeNull();
  });

  it.each([
    biliTracked,
    'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&share_source=copy_web',
    'https://www.bilibili.com/video/BV1xx411c7mD/',
  ])('同级列表识别有无标记和有无内包装的第二网址 %s', first => {
    for (const marker of ['：', '=', '']) {
      for (const suffix of [other, `【${other}】`]) {
        const text = `分享（主视频：${first}；备用链接${marker}${suffix}）`;
        expect(extractVideoShare(text), text).toBeNull();
        expect(extractVideoShare(text, 'explicit'), text).toBeNull();
      }
      for (const separator of [';', ',']) {
        const text = `视频：${first}${separator}备用链接${marker}【${other}】`;
        expect(extractVideoShare(text), text).toBeNull();
        expect(extractVideoShare(text, 'explicit'), text).toBeNull();
        const listing = `分享（主视频：${first}${separator}备用链接${marker}${other}）`;
        expect(extractVideoShare(listing), listing).toBeNull();
        expect(extractVideoShare(listing, 'explicit'), listing).toBeNull();
      }
    }
  });

  it.each([
    youtubeTracked,
    'https://youtu.be/M7lc1UVf-VE?t=75&feature=shared',
    'https://youtu.be/M7lc1UVf-VE',
  ])('全角分栏识别带标签与直接出现的第二网址 %s', first => {
    for (const second of [biliTracked, `备用链接【${biliTracked}】`, `参考：${biliTracked}`, `【${biliTracked}】`]) {
      for (const text of [`视频：${first}｜${second}`, `两条视频（${first}｜${second}）`]) {
        expect(extractVideoShare(text), text).toBeNull();
        expect(extractVideoShare(text, 'explicit'), text).toBeNull();
      }
    }
    const opaque = first.includes('?') ? first + '&q=词｜备注' : first + '?q=词｜备注';
    expect(extractVideoShare(`视频：${opaque}`)?.originalUrl).toBe(opaque);
  });

  it.each(['(', '['])('主视频和备用链接的外部标签可分清 %s 包装的第二地址', open => {
    const close = open === '(' ? ')' : ']';
    for (const label of ['主视频：', '视频：', '']) {
      for (const alternate of ['备用视频：', '备用视频链接：']) {
        const text = `分享（${label}https://youtu.be/M7lc1UVf-VE?t=75&feature=shared${open}${alternate}${other}${close}）`;
        expect(extractVideoShare(text), text).toBeNull();
        expect(extractVideoShare(text, 'explicit'), text).toBeNull();
      }
    }
  });

  it('明确的多地址标题覆盖第一项的包装和可选标签', () => {
    const primary = 'https://youtu.be/M7lc1UVf-VE?t=75&feature=shared';
    for (const text of [`两条视频（${primary};${biliTracked}）`, `两条视频（链接：${primary};${biliTracked}）`,
      `视频列表：<${primary};${biliTracked}>`, `视频列表：<[链接：${primary};${biliTracked}]>`,
      `两条视频「${primary};${biliTracked}」`, `两条视频《链接：${primary};${biliTracked}》`,
      `两条视频（「链接：${primary};${biliTracked}」）`, `视频列表：YouTube：${primary};${biliTracked}`,
      `链接列表：<链接：${primary};参考视频：[${biliTracked}]>`,
      `视频列表：<https://b23.tv/abc?share_source=copy_web;${biliTracked}>`,
      `两条视频（链接：YouTube：${primary};${biliTracked}）`,
      `两条视频（YouTube：链接：${primary};${biliTracked}）`,
      `视频列表：YouTube：<链接：『${primary};${biliTracked}』>`,
      `视频列表:YouTube:<链接:『${primary};${biliTracked}』>`,
      `两条视频（${primary}｜https://example.com/clip&t=90）`]) {
      expect(extractVideoShare(text), text).toBeNull();
      expect(extractVideoShare(text, 'explicit'), text).toBeNull();
    }
  });

  it('外部的主视频和备用视频标签不被尾部 URI 字段覆盖', () => {
    const alternate = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2';
    for (const item of [alternate, `Bilibili：${alternate}`, `Bilibili:${alternate}`, `链接：Bilibili：${alternate}`,
      `(Bilibili：${alternate})`, `（Bilibili：${alternate}）`, `(链接:Bilibili:${alternate})`, `(链接: Bilibili: ${alternate})`]) {
      const share = `分享（主视频：https://youtu.be/M7lc1UVf-VE?feature=shared[备用视频链接：${item}]&t=90）`;
      expect(extractVideoShare(share), share).toBeNull();
      expect(extractVideoShare(share, 'explicit'), share).toBeNull();
    }
    for (const mode of ['clipboard', 'explicit'] as const) {
      for (const field of ['desc=demo', 'feature=custom']) {
        for (const item of [`Bilibili：${alternate}`, `(Bilibili：${alternate})`]) {
          const owned = `https://youtu.be/M7lc1UVf-VE?${field}[备用视频链接：${item}]&t=90`;
          expect(extractVideoShare(`分享（主视频：${owned}）`, mode)?.originalUrl).toBe(owned);
        }
      }
      expect(extractVideoShare(`custom:YouTube:${youtubeTracked}`, mode)).toBeNull();
    }
  });

  it('消费首项叠标签后再验证非 HTTP 前缀', () => {
    for (const mode of ['clipboard', 'explicit'] as const) {
      for (const label of ['YouTube:链接:', 'Video:YouTube:', 'YouTube：链接：', 'Video：YouTube：',
        'YouTube: 链接: ', 'Video: YouTube: ', 'Video: (YouTube:']) {
        const text = label.endsWith('(YouTube:') ? `${label}${youtubeTracked})` : label + youtubeTracked;
        expect(extractVideoShare(text, mode)?.originalUrl, text).toBe(youtubeTracked);
      }
      expect(extractVideoShare(`custom:Video:YouTube:${youtubeTracked}`, mode)).toBeNull();
      expect(extractVideoShare(`view-source:YouTube:链接:${youtubeTracked}`, mode)).toBeNull();
      expect(extractVideoShare(`Video:YouTube:${biliTracked}`, mode)).toBeNull();
      for (const text of [`Watch:<${youtubeTracked}>`, `Source:"${youtubeTracked}"`, `Source: ${youtubeTracked}`]) {
        expect(extractVideoShare(text, mode)?.originalUrl, text).toBe(youtubeTracked);
      }
    }
  });

  it('裸字符串含附着协议且边界不明确时只支持显式地址输入', () => {
    const ambiguous = youtube + '备用' + other;
    expect(extractVideoShare(ambiguous)).toBeNull();
    expect(extractVideoShare(ambiguous, 'explicit')?.originalUrl).toBe(ambiguous);
    const semicolon = `${youtube};${other}`;
    expect(extractVideoShare(`<${semicolon}>`)).toBeNull();
    expect(extractVideoShare(`<${semicolon}>`, 'explicit')?.originalUrl).toBe(semicolon);
    const possibleList = `${youtube}&q=tag;[${other}]`;
    expect(extractVideoShare(possibleList)).toBeNull();
    expect(extractVideoShare(possibleList, 'explicit')?.originalUrl).toBe(possibleList);
  });

  it('按确定的视频字段识别句尾并保留自定义字段的末尾标点', () => {
    const address = 'https://youtu.be/M7lc1UVf-VE?t=75';
    const pathOnly = 'https://youtu.be/M7lc1UVf-VE';
    expect(extractVideoShare(address + '。')?.originalUrl).toBe(address);
    expect(extractVideoShare('视频见 ' + pathOnly + '.')?.originalUrl).toBe(pathOnly);
    expect(extractVideoShare(address + '。', 'explicit')?.originalUrl).toBe(address + '。');
    expect(extractVideoShare('打开 ' + youtube + '。 查看')?.originalUrl).toBe(youtube);
    expect(extractVideoShare('打开 ' + youtube + '。 附注')?.originalUrl).toBe(youtube + '。');
    expect(extractVideoShare('打开 ' + address + '&q=猫，狗。 查看')?.originalUrl).toBe(address + '&q=猫，狗。');
    const encoded = pathOnly + '?t=%37%35';
    expect(extractVideoShare('分享 ' + encoded + '。')?.originalUrl).toBe(encoded);
    expect(extractVideoShare('分享 ' + encoded + '.')?.originalUrl).toBe(encoded);
    expect(extractVideoShare('推荐：' + youtube + '。然后查看评论')?.originalUrl).toBe(youtube);
    for (const tail of ['&q=流程，查看细节', '&title=片段。播放说明', '#section，查看细节']) {
      expect(extractVideoShare(address + tail)?.originalUrl).toBe(address + tail);
      expect(extractVideoShare('推荐：' + address + tail, 'explicit')?.originalUrl).toBe(address + tail);
    }
  });

  it.each(['https://example.com', 'https://example.com/article'])('显式输入从分享提示中提取原网页 %s', raw => {
    expect(extractVideoShare(`推荐阅读：${raw}。点击查看详情`, 'explicit')?.originalUrl).toBe(raw);
    expect(extractVideoShare(`推荐阅读：${raw}。 点击查看详情`, 'explicit')?.originalUrl).toBe(raw);
  });

  it('原始 token 的协议必须是 HTTP 或 HTTPS', () => {
    for (const outer of ['ftp://archive.example/snapshots/', 'blob:', 'view-source:', 'microsoft-edge:', 'feed:',
      'custom:resource/', 'custom:resource/(版本)/']) {
      const raw = outer + youtube;
      expect(extractVideoShare(raw)).toBeNull();
      expect(extractVideoShare(raw, 'explicit')).toBeNull();
      expect(extractVideoShare('打开 ' + raw)).toBeNull();
    }
    expect(extractVideoShare('Video: ' + youtube)?.originalUrl).toBe(youtube);
    const https = 'https://archive.example/snapshots/' + youtube;
    expect(extractVideoShare(https, 'explicit')?.originalUrl).toBe(https);
  });

  it.each([
    ['YouTube', youtubeTracked],
    ['Bilibili', biliTracked],
    ['哔哩哔哩', biliTracked],
    ['Douyin', `https://www.douyin.com/video/${longId}`],
    ['抖音', `https://www.douyin.com/video/${longId}`],
  ])('说明里的 %s 标签须与真实站点匹配', (label, address) => {
    const unrelated = label === 'YouTube' ? biliTracked : youtubeTracked;
    const narrowScheme = /^[a-z]+$/iu.test(label);
    for (const mode of ['clipboard', 'explicit'] as const) {
      for (const text of [`${label}:${address}`, `复制后打开 ${label}:${address}`, `（${label}:${address}）`]) {
        expect(extractVideoShare(text, mode)?.originalUrl, text).toBe(address);
      }
      if (narrowScheme) {
        expect(extractVideoShare(`${label}:https://example.com/clip`, mode)).toBeNull();
        expect(extractVideoShare(`${label}:${unrelated}`, mode)).toBeNull();
      }
      for (const text of [`原视频来自${label}：${unrelated}`, `原视频来自 ${label}: ${unrelated}`]) {
        expect(extractVideoShare(text, mode)?.originalUrl, text).toBe(unrelated);
      }
      expect(extractVideoShare(`复制后打开 microsoft-edge:${label}:${address}`, mode)).toBeNull();
      expect(extractVideoShare(`feed:(${label}:${address})`, mode)).toBeNull();
      expect(extractVideoShare(`${label}:${address.replace('https:', 'ftp:')}`, mode)).toBeNull();
    }
  });

  it('超过 URI 长度的连续闭符回退，外注后的另一个地址仍可识别', () => {
    const long = ')x&x='.repeat(8000);
    expect(extractVideoShare(`打开(${youtube}&q=value${long})查看`)).toBeNull();
    const note = '注'.repeat(8000);
    expect(extractVideoShare(`打开(${youtube})${note}`)?.originalUrl).toBe(youtube);
    expect(extractVideoShare(`打开(${youtube})${note} 备用：${other}`)).toBeNull();
  });

  it('保留该站点、位置或优先级下未生效的末参数', () => {
    const path = 'https://youtu.be/M7lc1UVf-VE';
    for (const suffix of ['?t=75&p=2。', '#start=%37%35。', '?t=75&t=76。', '?t=75#t=76。']) {
      const raw = path + suffix;
      expect(extractVideoShare(raw)?.originalUrl).toBe(raw);
    }
    const part = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=%32';
    expect(extractVideoShare(part + '。')?.originalUrl).toBe(part);
    expect(extractVideoShare(path + '?t=%37%35;' + other)).toBeNull();
    expect(extractVideoShare('推荐：' + youtube + '。 点击查看详情')?.originalUrl).toBe(youtube);
  });

  it('保留不透明片段与紧连外注之间存在歧义的原始输入', () => {
    const original = youtube + '&return=https://example.com/callback?q=two#p!，查看';
    expect(extractVideoShare('分享 ' + original)).toBeNull();
    expect(extractVideoShare('分享 ' + original, 'explicit')?.originalUrl).toBe(original);
  });

  it('保留长地址中的内嵌协议与大量原样闭符', () => {
    const embedded = 'https://youtu.be/M7lc1UVf-VE?q=' + 'a.'.repeat(1000) + 'a=' + 'https://a.b/'.repeat(158);
    expect(extractVideoShare(embedded)?.originalUrl).toBe(embedded);
    const manyClosers = youtube + '&q=' + ')'.repeat(4000);
    const wrapped = '('.repeat(32000) + manyClosers + ')'.repeat(32000);
    expect(extractVideoShare(wrapped)?.originalUrl).toBe(manyClosers);
    const punctuation = 'https://youtu.be/M7lc1UVf-VE?q=' + '甲，'.repeat(2000);
    expect(extractVideoShare(punctuation)?.originalUrl).toBe(punctuation);
  });

  it('保留空查询、空片段和字段间分隔符后的原始 URI 字节', () => {
    const path = 'https://youtu.be/M7lc1UVf-VE';
    for (const suffix of ['#，第一章', '?，标签', '?t=75&。标签']) {
      const raw = path + suffix;
      expect(extractVideoShare(raw)?.originalUrl).toBe(raw);
      expect(extractVideoShare(raw, 'explicit')?.originalUrl).toBe(raw);
    }
    expect(extractVideoShare(path + '#t=75;' + other)).toBeNull();
    const opaque = path + '#source=clip;' + other;
    expect(extractVideoShare(opaque)?.originalUrl).toBe(opaque);
  });

  it.each([
    'https://youtu.be/M7lc1UVf-VE?t=75',
    'https://www.bilibili.com/video/BV1xx411c7mD/?p=2',
    `https://www.douyin.com/video/${longId}`,
  ])('在明确分隔的外注前剥离已知地址 %s 的句尾标点', raw => {
    for (const punctuation of [',', ';', '；', ':', '：']) {
      for (const prefix of ['', '推荐：']) {
        const text = prefix + raw + punctuation + ' 点击播放';
        expect(extractVideoShare(text)?.originalUrl).toBe(raw);
        expect(extractVideoShare(text, 'explicit')?.originalUrl).toBe(raw);
      }
      expect(extractVideoShare(raw + punctuation, 'explicit')?.originalUrl).toBe(raw + punctuation);
    }
    for (const punctuation of [';', ':']) {
      expect(extractVideoShare(`推荐：${raw}${punctuation}点击播放`)?.originalUrl).toBe(raw);
      expect(extractVideoShare(`推荐：${raw}${punctuation}点击播放`, 'explicit')?.originalUrl).toBe(raw);
    }
  });

  it.each([
    'return=预览：https://example.com/clip&t=75',
    'return=预览；备用视频【https://example.com/clip】&t=75',
    'return=【标签，https://example.com/clip】&t=75',
  ])('原样保留包装中由首地址查询字段继续拥有的内嵌地址 %s', query => {
    const raw = 'https://youtu.be/M7lc1UVf-VE?' + query;
    expect(extractVideoShare(`分享 <${raw}>`)?.originalUrl).toBe(raw);
    expect(extractVideoShare(`分享 <${raw}>`, 'explicit')?.originalUrl).toBe(raw);
    expect(videoLinkContent(raw).startSeconds).toBe(75);
  });

  it.each([
    'return=【标签，https://example.com/clip】&t=75',
    'return=【标签，https://example.com/clip?token=abc】&t=75',
    't=75&return=【标签，https://example.com/clip】',
    't=75&return=【标签，https://example.com/clip?token=abc】',
  ])('原样保留 URL 字段拥有的配对内嵌地址 %s', query => {
    const raw = 'https://youtu.be/M7lc1UVf-VE?' + query;
    for (const text of [raw, `分享 <${raw}>`]) {
      expect(extractVideoShare(text)?.originalUrl).toBe(raw);
      expect(extractVideoShare(text, 'explicit')?.originalUrl).toBe(raw);
    }
    expect(videoLinkContent(raw).startSeconds).toBe(75);
  });

  it.each([
    'return=预览：https://example.com/clip&t=75',
    'return=预览：https://example.com/clip?q=123&t=75',
    'return=preview(origin:https://example.com/clip?token=abc)&t=75',
    'return=ftp://example.com/notes.pdf&t=75',
  ])('普通粘贴和显式输入都保留由字段拥有的地址 %s', query => {
    const raw = 'https://youtu.be/M7lc1UVf-VE?' + query;
    for (const text of [raw, `分享 <${raw}>`]) {
      expect(extractVideoShare(text)?.originalUrl).toBe(raw);
      expect(extractVideoShare(text, 'explicit')?.originalUrl).toBe(raw);
    }
    expect(videoLinkContent(raw).startSeconds).toBe(75);
  });

  it('识别内嵌的 mailto 之后仍继续查找真正的第二地址', () => {
    const primary = 'https://youtu.be/M7lc1UVf-VE?return=mailto:?subject=Video';
    for (const text of [
      `分享（主视频：${primary}；备用：https://example.com/clip）`,
      `分享（主视频：${primary}；另一条链接https://example.com/clip）`,
      `视频：${youtube}&return=(mailto:?subject=Video)；备用链接：https://example.com/clip`,
    ]) {
      expect(extractVideoShare(text)).toBeNull();
      expect(extractVideoShare(text, 'explicit')).toBeNull();
    }
    for (const raw of [primary, youtube + '&return=(mailto:?subject=Video)']) {
      expect(extractVideoShare(raw)?.originalUrl).toBe(raw);
      expect(extractVideoShare(raw, 'explicit')?.originalUrl).toBe(raw);
    }
  });

  it.each([
    'data:text/plain,url:https://example.com/clip',
    'data:text/plain,原文：https://example.com/clip',
    'file:///research/source:https://example.com/clip',
    'urn:example:source,link:https://example.com/clip',
  ])('保留字段值内的不透明地址及其同一值中的协议 %s', field => {
    const raw = youtube + '&return=' + field;
    for (const text of [raw, `分享 <${raw}>`]) {
      expect(extractVideoShare(text)?.originalUrl).toBe(raw);
      expect(extractVideoShare(text, 'explicit')?.originalUrl).toBe(raw);
    }
    const two = `分享（主视频：${raw}；备用链接：${other}）`;
    expect(extractVideoShare(two)).toBeNull();
    expect(extractVideoShare(two, 'explicit')).toBeNull();
  });

  it('ASCII 单词内的伪协议不计为第二条地址', () => {
    const share = `视频 <${youtube}>，contactmailto:desk@example.com and inlineblob:null/7af23baf-02e8-46a0-b7f7-b098a0ce0bc1`;
    expect(extractVideoShare(share)?.originalUrl).toBe(youtube);
    expect(extractVideoShare(share, 'explicit')?.originalUrl).toBe(youtube);
  });

  it.each([
    bili + '&share_source=copy_web',
    bili + '&vd_source=abc',
    youtube + '&feature=shared',
    `https://www.douyin.com/video/${longId}?from=web`,
  ])('带未解释尾字段的两条明示分享仍保全文 %s', raw => {
    const address = raw + '；另一个链接' + other;
    const share = `分享（主视频：${address}）`;
    expect(extractVideoShare(address)).toBeNull();
    expect(extractVideoShare(share)).toBeNull();
    expect(extractVideoShare(share, 'explicit')).toBeNull();
    expect(extractVideoShare(address, 'explicit')?.originalUrl).toBe(address);
  });

  it.each([
    'ftp://example.com/notes.pdf',
    'file:///Users/research/notes.pdf',
    'blob:null/7af23baf-02e8-46a0-b7f7-b098a0ce0bc1',
    'mailto:?subject=Video',
  ])('同级分隔后独立的 %s 也计为第二条地址', otherAddress => {
    const share = `分享（主视频：${youtube}；${otherAddress}）`;
    expect(extractVideoShare(share)).toBeNull();
    expect(extractVideoShare(share, 'explicit')).toBeNull();
  });

  it('仅在 YouTube 的已知 si 字段和明确提示前识别句尾', () => {
    expect(extractVideoShare(youtube + '。 点击查看详情')?.originalUrl).toBe(youtube);
    const shareToken = 'https://youtu.be/M7lc1UVf-VE?t=75&si=QqipewDsWGYCPwku';
    const share = `视频：${shareToken}，打开 YouTube 观看`;
    expect(extractVideoShare(share)?.originalUrl).toBe(shareToken);
    expect(extractVideoShare(share, 'explicit')?.originalUrl).toBe(shareToken);
    const unrelated = bili + '&si=abc。';
    expect(extractVideoShare(unrelated + ' 点击查看详情')?.originalUrl).toBe(unrelated);
  });

  it.each([
    [youtubeTracked, '打开YouTube观看'],
    [biliTracked, '打开 哔哩哔哩 观看'],
  ])('明确分享提示与有效的末尾跟踪参数分开 %s', (raw, prompt) => {
    const pasted = `${raw}，${prompt}`;
    expect(extractVideoShare(pasted)?.originalUrl).toBe(raw);
    expect(extractVideoShare(`视频：${pasted}`, 'explicit')?.originalUrl).toBe(raw);
    const urlWithLiteralSuffix = raw + '，打开观看';
    expect(extractVideoShare(urlWithLiteralSuffix, 'explicit')?.originalUrl).toBe(urlWithLiteralSuffix);
    const unknown = raw.replace(/[&](si|vd_source)=/u, '&q=');
    expect(extractVideoShare(unknown + '，打开观看')?.originalUrl).toBe(unknown + '，打开观看');
  });

  it.each([youtubeTracked, biliTracked])('保留分享跟踪参数并移除前缀文案中的句号 %s', raw => {
    for (const suffix of ['。', '。 推荐收藏', '。推荐收藏']) {
      const share = `视频：${raw}${suffix}`;
      expect(extractVideoShare(share)?.originalUrl).toBe(raw);
      expect(extractVideoShare(share, 'explicit')?.originalUrl).toBe(raw);
    }
    expect(extractVideoShare(raw + '。', 'explicit')?.originalUrl).toBe(raw + '。');
    expect(extractVideoShare(raw + '。')?.originalUrl).toBe(raw);
    expect(extractVideoShare(`视频：${raw}，先收藏`)?.originalUrl).toBe(raw);
    expect(extractVideoShare(`视频：${raw}，先收藏`, 'explicit')?.originalUrl).toBe(raw);
    expect(extractVideoShare(raw + '。推荐收藏')?.originalUrl).toBe(raw);
    expect(extractVideoShare(raw + '。 推荐收藏')?.originalUrl).toBe(raw);
    expect(extractVideoShare(raw + '。推荐收藏', 'explicit')?.originalUrl).toBe(raw + '。推荐收藏');
    const unknown = raw.replace(/[&](si|vd_source)=/u, '&q=');
    expect(extractVideoShare(unknown + '。推荐收藏')?.originalUrl).toBe(unknown + '。推荐收藏');
  });

  it('按外层地址范围原样保留 data 内容和显式输入的 mailto 内容', () => {
    const mail = youtubeTracked + '&return=mailto:?subject=Video;Backup:https://example.com/clip';
    for (const payload of ['link:https://example.com/clip', 'caption:(https://example.com/clip)']) {
      const data = `${youtubeTracked}&return=data:text/plain,content;${payload}`;
      for (const text of [data, `视频：${data}`, `视频 <${data}>`, `分享（视频：${data}）`]) {
        expect(extractVideoShare(text)?.originalUrl).toBe(data);
        expect(extractVideoShare(text, 'explicit')?.originalUrl).toBe(data);
      }
    }
    for (const text of [mail, `视频 <${mail}>`]) {
      expect(extractVideoShare(text, 'explicit')?.originalUrl).toBe(mail);
    }
    expect(extractVideoShare(`视频：${youtube}。 附注`)?.originalUrl).toBe(youtube + '。');
  });

  it('同级说明和 URI 字段对半角分隔的地址分别保全文或原地址', () => {
    const primary = 'https://youtu.be/M7lc1UVf-VE?t=75';
    const data = primary + '&return=data:text/plain,hello';
    const link = 'https://example.com/clip';
    const note = `分享（主视频：${data};备用链接：${link}）`;
    const embedded = [
      `https://youtu.be/M7lc1UVf-VE?return=source;origin=(${link})&t=75`,
      `https://youtu.be/M7lc1UVf-VE?return=(archive;备用链接=${link})&t=75`,
      `${primary}&return=(archive;备用链接=${link})`,
      `${primary}&return=(archive;备用链接=${link})&lang=zh`,
      `${primary}&return=archive[uri=${link}]`,
      `${primary}&return=archive[uri=${link}];lang=zh`,
      'https://youtu.be/M7lc1UVf-VE?desc=demo[备用视频链接：https://www.bilibili.com/video/BV1xx411c7mD/?p=2]&t=90',
      `https://youtu.be/M7lc1UVf-VE?return=预览：${link}&t=75`,
      `${primary}&q=one;presentation=(${link})`,
    ];
    for (const mode of ['clipboard', 'explicit'] as const) {
      expect(extractVideoShare(note, mode)).toBeNull();
      for (const address of embedded) {
        expect(extractVideoShare(`分享（视频：${address}）`, mode)?.originalUrl).toBe(address);
      }
      for (const separator of [',', ';']) {
        const sources = `https://youtu.be/M7lc1UVf-VE?sources=[${link}]${separator}[${other}]&t=75#scene`;
        expect(extractVideoShare(`[${sources}]`, mode)?.originalUrl).toBe(sources);
        expect(extractVideoShare(`分享（视频：${sources}）`, mode)?.originalUrl).toBe(sources);
      }
    }
  });

  it.each(['镜像：', ''])('字段内的全角竖线和已配对的候选地址保留原字节 %s', label => {
    const raw = `https://youtu.be/M7lc1UVf-VE?return=preview｜${label}【https://example.com/clip】&t=90`;
    for (const mode of ['clipboard', 'explicit'] as const) {
      expect(extractVideoShare(`视频：${raw}`, mode)?.originalUrl).toBe(raw);
      expect(extractVideoShare(`分享 <${raw}>`, mode)?.originalUrl).toBe(raw);
    }
  });

  it.each([
    ['https://youtu.be/M7lc1UVf-VE?t=75', '（来源：YouTube）', 75, null],
    ['https://www.bilibili.com/video/BV1xx411c7mD/?p=2', '（中文字幕版）', null, 2],
    [youtubeTracked, '（来源：YouTube）', 75, null],
    [biliTracked, '「中文字幕 含片段」', 75, 2],
    ['https://www.bilibili.com/video/BV1xx411c7mD/?p=2&share_source=copy_web', '【中文字幕 含片段】', null, 2],
    ['https://youtu.be/M7lc1UVf-VE?t=75', '【中文字幕】', 75, null],
    ['https://youtu.be/M7lc1UVf-VE?t=75', '（中文字幕 含片段）', 75, null],
    [`https://www.douyin.com/video/${longId}`, '【字幕】', null, null],
  ])('成对括注与生效播放字段分开 %s', (raw, note, startSeconds, part) => {
    for (const mode of ['clipboard', 'explicit'] as const) {
      for (const tail of [note, note + '。', note + '，打开观看', note + '打开观看', note + '立即观看',
        note + '👉立即观看', note + '5分钟看懂', note + '（精校版），打开观看']) {
        for (const text of [`视频：${raw}${tail}`, `分享（视频：${raw}${tail}）`, `分享（视频：${raw}${note}）。`]) {
          const proof = extractVideoShare(text, mode);
          expect(proof?.originalUrl, text).toBe(raw);
          expect(videoLinkContent(proof!.originalUrl)).toMatchObject({ startSeconds, part });
        }
      }
      expect(extractVideoShare(`视频：${raw}&q=片段（来源说明）`, mode)?.originalUrl).toBe(`${raw}&q=片段（来源说明）`);
      for (const fields of ['&q=followup', ';lang=zh&cc_load_policy=1', '；lang=zh&cc_load_policy=1', '；字幕=zh&cc_load_policy=1']) {
        const continued = `${raw}（章节）${fields}`;
        expect(extractVideoShare(`视频：${continued}`, mode)?.originalUrl).toBe(continued);
        expect(extractVideoShare(`分享（视频：${continued}）`, mode)?.originalUrl).toBe(continued);
      }
    }
    if (!note.includes(' ')) {
      expect(extractVideoShare(raw + note, 'explicit')?.originalUrl).toBe(raw + note);
      expect(extractVideoShare(`视频 <${raw}${note}>`, 'explicit')?.originalUrl).toBe(raw + note);
    }
  });

  it('括号后的真实参数与完整路径保留原样', () => {
    const primary = 'https://youtu.be/M7lc1UVf-VE?si=QqipewDsWGYCPwku（章节）';
    for (const mode of ['clipboard', 'explicit'] as const) {
      for (const separator of [',', ';', '，', '；', '。', '！', '!', '；lang=zh', '；language[cc]=zh', ';language[cc:locale]=zh', '语言=zh', '预览']) {
        const raw = `${primary}${separator}&t=90`;
        for (const text of [`视频：${raw}`, `分享（视频：${raw}）`]) {
          expect(extractVideoShare(text, mode)?.originalUrl, text).toBe(raw);
          expect(videoLinkContent(raw).startSeconds).toBe(90);
        }
      }
      for (const suffix of ['(trailer).mp4', '(trailer)clip', '(trailer)', '(trailer)épisode.mp4', '（预告）正片.mp4',
        '(trailer)e\u0301pisode.mp4', '（预告）full+audio.mp4', '（预告）/正片', '（预告）正片/2', '（预告）full+audio/2']) {
        const path = 'https://youtu.be/M7lc1UVf-VE' + suffix;
        for (const text of [`视频：${path}`, `视频：${path} 点击查看`, `分享（视频：${path}）查看`]) {
          const address = extractVideoShare(text, mode);
          expect(address?.originalUrl).toBe(path);
          expect(isDirectVideoAddress(address!.url)).toBe(false);
        }
      }
    }
  });

  it('未知尾字段后的完整括注和观看文字原样保留参数', () => {
    const raw = 'https://youtu.be/M7lc1UVf-VE?t=75&feature=shared';
    for (const mode of ['clipboard', 'explicit'] as const) {
      for (const tail of ['', '。', '。推荐收藏', '立即观看', '👉立即观看']) {
        const share = `${raw}【中文字幕 含片段】${tail}`;
        for (const text of [`视频：${share}`, `分享（视频：${share}）`]) {
          expect(extractVideoShare(text, mode)?.originalUrl, text).toBe(raw);
        }
      }
      const opaque = raw + '【字幕预览】';
      expect(extractVideoShare(`视频：${opaque}`, mode)?.originalUrl).toBe(opaque);
    }
  });

  it('括注的外部百分号和实际 URI 百分号转义分开判断', () => {
    const raw = 'https://youtu.be/M7lc1UVf-VE?t=75';
    const escaped = raw + '（字幕）%21&t=90';
    for (const mode of ['clipboard', 'explicit'] as const) {
      for (const text of [`视频：${raw}（字幕）！100%推荐观看`, `分享（视频：${raw}（字幕）！100%推荐观看）`]) {
        expect(extractVideoShare(text, mode)?.originalUrl).toBe(raw);
      }
      expect(extractVideoShare(`视频：${escaped}`, mode)?.originalUrl).toBe(escaped);
    }
  });

  it('括注内空白后还有 URI 参数时，拒绝存入半个地址', () => {
    const primary = 'https://youtu.be/M7lc1UVf-VE?si=QqipewDsWGYCPwku';
    for (const mode of ['clipboard', 'explicit'] as const) {
      for (const note of ['【中文字幕 含片段】', '【中文字幕 含片段&cc=zh】']) {
        const raw = primary + note + '&t=90';
        for (const text of [`视频：${raw}`, `分享（视频：${raw}）`, `分享 <${raw}>`]) {
          expect(extractVideoShare(text, mode), text).toBeNull();
        }
      }
    }
  });

  it('硬包装保留编码空格，并拒绝原始空格之前的半段地址', () => {
    const primary = 'https://youtu.be/M7lc1UVf-VE?si=abc';
    const escaped = primary + '%20def&t=90';
    for (const mode of ['clipboard', 'explicit'] as const) {
      expect(extractVideoShare(`分享 <${primary} def&t=90>`, mode)).toBeNull();
      expect(extractVideoShare(`分享 <[${primary} def&t=90]>`, mode)).toBeNull();
      expect(extractVideoShare(`分享 <${escaped}>`, mode)?.originalUrl).toBe(escaped);
      expect(extractVideoShare(`分享 <[${escaped}]>`, mode)?.originalUrl).toBe(escaped);
    }
  });

  it.each([youtube, bili, `https://www.douyin.com/video/${longId}?t=75`])(
    '直双引号内紧贴的查询字段只由局部说明界定 %s', raw => {
      for (const mode of ['clipboard', 'explicit'] as const) {
        const address = raw + '&return=';
        for (const text of [
          `url="${address}" Paris, France "&t=90"`,
          `url="${address}" 上海，中国 "&t=90"`,
          `url="${address}" 参数示例，上海，中国 "&t=90"`,
          `url="${address}" file: "&t=90"`,
          `url="${address}pre"。draft"&t=90"这是刚复制的链接，请打开。`,
          `url="${address}"。文档中的"&lang=zh"表示界面语言。&t=90"`,
          `url="${address}"。文档中的"&lang=zh"\n表示界面语言。`,
        ]) {
          expect(extractVideoShare(text, mode), text).toBeNull();
        }

        for (const note of [
          '。文档中的"&lang=zh"表示界面语言。',
          '。文档中的 "&lang=zh" 表示界面语言。',
          '。参数示例是"&lang=zh" 。',
          ' 补充说明，以下仅为参数示例 "&lang=zh"',
          '（参数示例："&lang=zh"）',
          '\n"&lang=zh"',
        ]) {
          const text = `url="${address}"${note}`;
          expect(extractVideoShare(text, mode)?.originalUrl, text).toBe(address);
        }
      }
    },
  );

  it.each([
    [youtube, '&t=90'],
    [bili, '&start_progress=90000'],
    [`https://www.douyin.com/video/${longId}?share_token=clip`, '#t=90'],
  ])('直双引号续参按原文范围判断 %s', (raw, field) => {
    for (const mode of ['clipboard', 'explicit'] as const) {
      const address = raw + '&return=';
      const reference = '。文档中的 "&lang=zh" 表示界面语言。';
      for (const text of [
        `url="${raw}"${field}`,
        ...['%GG', '%zz', '&=bad', '?=bad', '.mp4&t=90', '/playlist?t=90', 'portal=share&lang=zh']
          .map(continuation => `url="${raw}"${continuation}`),
        ...['。draft&t=90', '。draft&lang=zh', '；draft&t=90', '。紧贴&t=90', '。draft&lang=zh 说明', '。draft&lang=zh\t说明']
          .map(continuation => `url="${raw}"${continuation}`),
        `url="${raw}"。draft${field}。`,
        `url="${raw}"。draft${field}&lang=zh。`,
        `url="${raw}"。draft&note=预告：正片${field}。`,
        `url="${raw}"。draft%GG${field}。`,
        `url="${raw}"。draft&device=mobile&lang=zh。`,
        `url="${raw}"。draft&title=测试&category=其他。`,
        ...['si=ABCDEFGHIJKLMNOP', 'lang=zh', 'build=rc1', '%62uild=%72c1'].map(assignment => `url="${raw}"。draft&${assignment}。`),
        `url="${raw}"。draft&p=3&start_progress=90000。`,
        `url="${address}"${field}`,
        `url="${address}"${reference}${field}"`,
        `url="${address}"${reference}${field}（起点）"`,
        `url="${address}"${reference}%20${field}"`,
        `url="${address}"${reference}（起点）%GG"`,
        `url="${address}"${reference} ${field}&note=two words"`,
        `url="${address}"${reference}${field}（开始） 附注"`,
        ...[' ', '   ', '\t', '\u00a0'].map(gap => `url="${address}"${reference}${gap}${field}"`),
        `url="${address}"${reference}${field}`,
        `url="${address}"。参数示例是 "&lang=zh" 附注。${field}"`,
        `url="${address}"${reference}另一个参数示例是 "&lang=zh"。${field}"`,
        `url="${address}"${reference}说明。\`${field}"`,
      ]) {
        expect.soft(extractVideoShare(text, mode), text).toBeNull();
      }
      for (const note of [
        '。参数示例为 "&lang=zh"。',
        '. Example parameter: "&lang=zh".',
        '。这里是说明，请注意 "&lang=zh" 表示界面语言。',
        '。这里是说明。帮助文档中的 "&lang=zh" 表示界面语言。',
        reference + '另一个参数示例是 "&t=90"。',
        reference + '标签 #语言=中文。',
        reference + '另一个代码示例为 `&t=90`。',
        reference + '另一个代码示例为 ``#t=90``。',
        reference + '另一个代码示例是 ``x`&flag=on``。',
        reference + '另记 M&A=并购。',
        reference + '示例格式是 foo?lang=zh，含义是中文。',
        reference + '标签 #语言=中文，再补一句。',
        reference + '另一个例子为 "%20"，代码示例为 `%GG`。',
        reference + '另一个例子为 "%20"，代码示例为 `%GG`。"',
        reference + '\n另一行。#语言=中文',
      ]) {
        const text = `url="${address}"${note}`;
        expect.soft(extractVideoShare(text, mode)?.originalUrl, text).toBe(address);
      }
      for (const note of [
        '。M&A=并购。', '。说明：M&A=并购。', '。说明：M&A=并购。请继续观看',
        '。补充M&A=并购和R&D=研发。',
        '。例句A&B=C。',
        '。这是我做的笔记（指标=净利润&口径=单季度&单位=亿元）。',
        '。这是表格（指标=净利润&口径=单 季度&单位=亿元）。',
        '。说明:例子foo&a=一&b=二。请继续观看',
        '。下一步是什么?点击播放。', '，分辨率=高清。', '。下一步是什么? 点击播放。',
      ]) {
        const text = `url="${raw}"${note}`;
        expect.soft(extractVideoShare(text, mode)?.originalUrl, text).toBe(raw);
      }
      expect(extractVideoShare(`url="${raw}${field}"`, mode)?.originalUrl).toBe(raw + field);
    }
  });

  it.each([
    ['https://youtu.be/M7lc1UVf-VE?t=75', 75, null],
    ['https://www.bilibili.com/video/BV1xx411c7mD/?p=2', null, 2],
    [`https://www.douyin.com/video/${longId}?t=75`, 75, null],
  ] as const)('裸分享先识别完整参数前缀，再区分播放正文 %s', (raw, startSeconds, part) => {
    for (const mode of ['clipboard', 'explicit'] as const) {
      for (const [label, note] of [
        ['【视频】', '。下一步是什么?点击播放。'],
        ['视频：', '。点击播放?是的！'],
        ['视频：', '。点击播放?进度100%。'],
        ['视频：', '。想了解10%回报?点击播放。'],
        ['视频：', '。说明：M&A=并购。请继续观看'],
        ['视频：', '。说明：Q&A=Questions and Answers。请继续观看'],
      ]) {
        const text = label + raw + note;
        const result = extractVideoShare(text, mode);
        expect.soft(result?.originalUrl, text).toBe(raw);
        if (result) expect.soft(videoLinkContent(result.originalUrl), text).toMatchObject({ startSeconds, part });
      }
      const labeled = '视频：' + raw + '。说明：Q&A=Questions and Answers。';
      for (const ending of ['', '\n请继续观看', '“请继续观看”', "'请继续观看'"]) {
        expect.soft(extractVideoShare(labeled + ending, mode)?.originalUrl, labeled + ending).not.toBe(raw);
      }
      for (const title of ["Today's Answers", "YouTube’s Video"]) {
        const apostrophe = '视频：' + raw + '。说明：Q&A=' + title + '。请继续观看';
        expect.soft(extractVideoShare(apostrophe, mode)?.originalUrl, apostrophe).toBe(raw);
      }
      const separator = raw.indexOf('?');
      const path = raw.slice(0, separator);
      const playback = part === 2 ? '&p=2&start_progress=75000' : '&t=75';
      const withChapterLabel = path + '?title=第一部分。章节：二' + playback;
      for (const caption of ['。点击播放?是的！', '。想了解10%回报?点击播放。']) {
        const text = '视频：' + withChapterLabel + caption;
        expect.soft(extractVideoShare(text, mode)?.originalUrl, text).toBe(withChapterLabel);
      }
      const featureAfterChapter = withChapterLabel + '&feature=youtu.be';
      const labeledAfterFeature = '视频：' + featureAfterChapter + '。说明：YouTube’s Video。请继续观看';
      expect.soft(extractVideoShare(labeledAfterFeature, mode)?.originalUrl, labeledAfterFeature).toBe(featureAfterChapter);
      for (const tail of ['。立即播放?autoplay', '。立即播放&语言=中文', '。立即播放#t=90', '&title=片段。播放说明']) {
        const literal = raw + tail;
        expect.soft(extractVideoShare('视频：' + literal, mode)?.originalUrl, literal).toBe(literal);
      }
      expect(extractVideoShare(`url="${raw}。点击播放?是的！"`, mode)?.originalUrl).toBe(raw + '。点击播放?是的！');
      for (const escape of ['%GG', '%G', '%2', '%']) {
        const malformed = '视频：' + raw + '。点击播放?继续' + escape + '。';
        expect.soft(extractVideoShare(malformed, mode), malformed).toBeNull();
      }
      const unknown = raw + '&feature=youtu.be';
      const questionAfterUnknown = '视频：' + unknown + '。想了解10%回报?点击播放。';
      expect.soft(extractVideoShare(questionAfterUnknown, mode)?.originalUrl, questionAfterUnknown).toBe(unknown);
      const fieldProse = raw + '。draft:clip&title=第2%集。点击播放';
      expect.soft(extractVideoShare('视频：' + fieldProse, mode), fieldProse).toBeNull();
      const encodedField = fieldProse.replace('%集', '%20集');
      expect.soft(extractVideoShare('视频：' + encodedField, mode)?.originalUrl, encodedField).toBe(encodedField);
      const encoded = raw + '。点击播放?继续%20播放';
      expect.soft(extractVideoShare('视频：' + encoded, mode)?.originalUrl).toBe(encoded);
      expect.soft(extractVideoShare('视频：' + path + '。点击播放?是的！', mode)?.originalUrl).toBe(path);
    }
  });

  it.each(['/', '／'])('斜线分隔明确备用项或多地址，保留配对查询值 %s', divider => {
    const primary = 'https://youtu.be/M7lc1UVf-VE?t=75';
    const alternate = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2';
    for (const mode of ['clipboard', 'explicit'] as const) {
      for (const prefix of ['', '视频：', '主视频：', '两条视频：']) {
        for (const item of [`备用视频：${alternate}`, `备用视频【${alternate}】`, `备用视频=（${alternate}）`]) {
          const text = prefix + primary + divider + item;
          expect.soft(extractVideoShare(text, mode), text).toBeNull();
        }
        for (const field of [`镜像${divider}备用视频【${alternate}】`, `镜像${divider}key=(${alternate})`]) {
          const embedded = primary + `&return=(${field})&lang=zh`;
          expect.soft(extractVideoShare(prefix + embedded, mode)?.originalUrl, embedded).toBe(embedded);
        }
      }
      for (const text of [
        `视频1：${primary}${divider}视频2：${alternate}`,
        `视频1：${primary}${divider}视频2=${alternate}`,
        `视频1=${primary}${divider}视频2=${alternate}`,
        `视频１：${primary}${divider}视频２=${alternate}&t=30`,
        `视频１＝${primary}${divider}视频2=${alternate}`,
        `视频1：${primary}${divider}视频３＝${alternate}&t=30`,
        `视频1：${primary}&lang=zh${divider}视频3=${alternate}`,
        `视频1：${primary}&lang=zh${divider}视频3【${alternate}】&t=30`,
        `视频1：${primary}&lang=zh${divider}视频2【${alternate}】&t=30`,
        `视频1：${primary}&feature=youtu.be${divider}视频2：${alternate}`,
        `视频：${primary}&lang=zh${divider}补充视频：${alternate}`,
        `视频：<${primary}${divider}视频2：${alternate}>`,
        `视频：${primary}&lang=zh${divider}备用视频=${alternate}`,
        `两条视频：${primary}&lang=zh${divider}备用视频【${alternate}】&t=90`,
        `视频：${primary}${divider}补充视频：${alternate}`,
        `视频：${primary}${divider}补充视频【${alternate}】`,
        `视频：${primary}${divider}备用视频=${alternate}`,
        `可选视频：(主视频(${primary}&si=abc)${divider}备选-高清：${alternate})`,
      ]) {
        expect.soft(extractVideoShare(text, mode), text).toBeNull();
      }
      const scopedValue = primary + `&return=镜像${divider}备用视频【${alternate}】&lang=zh`;
      const nestedQueryOnly = scopedValue.slice(0, scopedValue.lastIndexOf('&'));
      expect.soft(extractVideoShare(`视频：<${nestedQueryOnly}>`, mode), nestedQueryOnly).toBeNull();
      const nestedValue = primary + `&return=prefix(镜像${divider}备用视频【${alternate}】)&lang=zh`;
      for (const [text, expected] of [
        [`视频：<${scopedValue}>`, scopedValue],
        [`url="${scopedValue}"`, scopedValue],
        [`视频：${nestedValue}`, nestedValue],
      ] as const) {
        expect.soft(extractVideoShare(text, mode)?.originalUrl, text).toBe(expected);
      }
      for (const item of [alternate, `（${alternate}）`]) {
        const text = '两条视频：' + primary + divider + item;
        expect.soft(extractVideoShare(text, mode), text).toBeNull();
      }
      const ambiguous = primary + `&return=镜像${divider}key=(${alternate})&lang=zh`;
      expect.soft(extractVideoShare('视频：' + ambiguous, mode)?.originalUrl, ambiguous).toBe(ambiguous);
      const callback = primary + '&return=original/callback:https://example.com/clip';
      for (const tail of ['&lang=zh', '', '?token=abc', '?token=abc&lang=zh', '#entry']) {
        const address = callback + tail;
        for (const text of [address, `视频：<${address}>`, `url="${address}"`]) {
          expect.soft(extractVideoShare(text, mode)?.originalUrl, text).toBe(address);
        }
      }
      const callbackWithField = callback + '&lang=zh';
      for (const text of [`视频1：<${callbackWithField}>`, `视频１：${callbackWithField}`]) {
        expect.soft(extractVideoShare(text, mode)?.originalUrl, text).toBe(callbackWithField);
      }
      for (const text of [`视频：${callback}`, `${callback} 这是说明`]) {
        expect.soft(extractVideoShare(text, mode), text).toBeNull();
      }
    }
  });

  it.each([
    ['https://youtu.be/M7lc1UVf-VE?t=75', 'feature', 'youtu.be', 'other'],
    ['https://www.bilibili.com/video/BV1xx411c7mD/?p=2', 'is_story_h5', 'false', 'true'],
    [`https://www.douyin.com/video/${longId}?t=75`, 'from_aid', '6383', '6384'],
  ])('明确播放说明保留已确认平台分享字段 %s', (raw, key, value, unknown) => {
    const address = raw + '&' + key + '=' + value;
    for (const mode of ['clipboard', 'explicit'] as const) {
      for (const note of ['。点击播放。', '。点击播放', '。 点击播放']) {
        expect.soft(extractVideoShare('视频：' + address + note, mode)?.originalUrl).toBe(address);
      }
      for (const note of ['。点击率=14%25', '。播放次数统计', '。播放%20次数统计']) {
        const literal = address + note;
        expect.soft(extractVideoShare('视频：' + literal, mode)?.originalUrl, literal).toBe(literal);
      }
      expect.soft(extractVideoShare('视频：' + address + '。点击播放%GG', mode)).toBeNull();
      const encodedTail = address + '。点击播放。%20';
      expect.soft(extractVideoShare('视频：' + encodedTail, mode)?.originalUrl).toBe(encodedTail);
      expect.soft(extractVideoShare('视频：' + address + '。点击播放。%GG', mode)).toBeNull();
      expect.soft(extractVideoShare('视频：' + address + '。点击播放。进度100%。', mode)?.originalUrl).toBe(address);
      expect.soft(extractVideoShare('视频：' + address + '。 点击播放\n%另一段说明', mode)?.originalUrl).toBe(address);
      for (const note of ['，复制打开抖音', '。 复制打开抖音']) {
        const result = extractVideoShare('视频：' + address + note, mode)?.originalUrl;
        if (key === 'from_aid') expect.soft(result).toBe(address);
        else if (!note.includes(' ')) expect.soft(result).toBe(address + note);
      }
      expect.soft(extractVideoShare('视频：' + address + '。附注', mode)?.originalUrl).toBe(address + '。附注');
      for (const suffix of ['&' + key + '=' + unknown, '&' + key + '=' + value + '&' + key + '=' + value]) {
        const literal = raw + suffix + '。点击播放。';
        expect.soft(extractVideoShare('视频：' + literal, mode)?.originalUrl).toBe(literal);
      }
      const literal = address + ';尾部';
      expect.soft(extractVideoShare('视频：<' + literal + '>', mode)?.originalUrl).toBe(literal);
    }
  });

  it.each(['硬边界', '引用说明'])('直双引号按内容区分 %s', kind => {
    const raw = 'https://youtu.be/M7lc1UVf-VE?t=75';
    const literal = raw + '。请立即播放';
    const escaped = raw + '&feature=shared%20clip&t=90';
    const malformed = 'https://youtu.be/M7lc1UVf-VE?feature=shared &t=75';
    for (const mode of ['clipboard', 'explicit'] as const) {
      for (const [text, expected] of (kind === '硬边界' ? [
        [`url="${literal}"`, literal],
        [`Source:"${malformed}"`, null],
        [`Source:"(${malformed})"`, null],
        [`"${raw} &t=90"`, null],
        [`url="${raw} 这是周会材料"`, null],
        [`Source:"(${raw}&return="foo"&t=90)"`, null],
        [`Source:"${raw}&return="foo"&t=90"`, null],
        ...['', ' ', ' two words', 'foo'].flatMap(value => [
          [`Source:"${raw}&return="${value}""`, null],
          [`Source:"${raw}&return="${value}"&lang=zh"`, null],
          [`url="${raw}&return="${value}" "`, null],
          [`url="${raw}&return="${value}".mp4&lang=zh"`, null],
          [`url="${raw}&return="${value}".mp4"`, null],
          [`url="${raw}&return="${value}"-final.mp4"`, null],
          [`url="${raw}&return="${value}"_final.mp4"`, null],
          [`url="${raw}&return="${value}"-final"`, null],
          [`url="${raw}&return="${value}"_final"`, null],
          [`url="${raw}&return="${value}"-最终版"`, null],
          [`url="${raw}&return="${value}"-final+draft"`, null],
          [`url="${raw}&return="${value}"+suffix"`, null],
          [`url="${raw}&return="${value}"-final%GG"`, null],
          [`url="${raw}&return="${value}"%zz"`, null],
          [`url="${raw}&return="${value}"%"`, null],
          [`url="${raw}&return="${value}";v2(foo)"`, null],
          [`url="${raw}&return="${value}"&lang=zh X"`, null],
        ] as const),
        [`Source:"(${raw}&return=%22foo%22&t=90)"`, `${raw}&return=%22foo%22&t=90`],
        [`Source:"${raw}&return=%22foo%22"`, `${raw}&return=%22foo%22`],
        [`url="${raw}&return=%22x%22-final"`, `${raw}&return=%22x%22-final`],
        [`url="${raw}&return=%22x%22_final"`, `${raw}&return=%22x%22_final`],
        [`url="${raw}&return=%22x%22-最终版"`, `${raw}&return=%22x%22-最终版`],
        [`url="${raw}&return=%22x%22-final+draft"`, `${raw}&return=%22x%22-final+draft`],
        [`url="${raw}&return=%22x%22-final%25GG"`, `${raw}&return=%22x%22-final%25GG`],
        [`url="${raw}&return=" foo!" "`, null],
        [`url="${raw}&return=",foo "&lang=zh"`, null],
        [`url="${raw}&return=" file (v2)"&lang=zh"`, null],
        [`url="${raw}&return=" 文件（补充说明）"&lang=zh"`, null],
        [`url="${raw}&return="。draft"&lang=zh"`, null],
        [`url="${raw}&return="！foo"+100%"`, null],
        [`url="${raw}&return=" file 2" %zz"`, null],
        [`url="https://www.youtube.com/watch?v=M7lc1UVf-VE&t=75&return="[draft"&lang=zh"]&t=75"`, null],
        [`url="${raw}&return=pre"[draft"&lang=zh"]&t=92"`, null],
        [`url="${raw}&return=pre"。draft"&lang=zh"。&t=75"`, null],
        [`url="https://youtu.be/M7lc1UVf-VE?return=pre"。draft"&t=90"`, null],
        [`url="https://youtu.be/M7lc1UVf-VE?return=pre"。draft"&t=90" 这是刚复制的链接`, null],
        [`url="https://youtu.be/M7lc1UVf-VE?return=pre"。draft"&t=90"\n这是刚复制的链接`, null],
        ...['。这是刚复制的链接', '，这是刚复制的链接', '；这是刚复制的链接', '。'].map(after =>
          [`url="https://youtu.be/M7lc1UVf-VE?return=pre"。draft"&t=90"${after}`, null] as const),
        [`url="${raw}&return="。draft"&lang=zh"。&t=75"`, null],
        [`url="${raw}&return=" 文件（补充说明） "&lang=zh"`, null],
        [`url="${raw}&return="Annual report"&lang=zh"`, null],
        [`url="${raw}&return=" Annual report "&lang=zh"`, null],
        [`url="${raw}&return=" Annual financial report "&lang=zh"`, null],
        [`url="${raw}&return="。Annual financial report"&lang=zh"`, null],
        [`url="${raw}&return=" Annual report"&lang=zh"。这是附注`, null],
        [`url="${raw}&return=" 年报预览 "&lang=zh"]&t=92"`, null],
        [`url="${raw}&return=%22。draft%22&lang=zh"`, `${raw}&return=%22。draft%22&lang=zh`],
        [`Source:"${raw}&return=" "另一个段落"`, `${raw}&return=`],
        [`url="${raw}&return=" "An independent English note"`, `${raw}&return=`],
        [`Source:"${raw}&return=" 备注："&lang=zh 是语言示例"`, `${raw}&return=`],
        [`Source:"${raw}&return=" 备注："&lang=zh"`, `${raw}&return=`],
        [`原链接是 "${raw}&return="，参数示例见 "&lang=zh 表示界面语言"`, `${raw}&return=`],
        [`Source:"${raw}&return="\n以上为完整视频链接，备注里提到英文空字符串 ""。`, `${raw}&return=`],
        [`Source:"${raw}&return=" 备注中举了一个参数例子 "&lang=zh"。`, `${raw}&return=`],
        [`Source:"${raw}&return=" 备注中举了一个参数例子 "&lang=zh"`, `${raw}&return=`],
        [`Source:"${raw}&return=" 备注（供参考）"&lang=zh"`, `${raw}&return=`],
        [`链接是 "${raw}&return="，以下是参数示例："&lang=zh"（供参考）`, `${raw}&return=`],
        [`链接是 "${raw}&return="。参数示例是"&lang=zh"。`, `${raw}&return=`],
        [`链接是 "${raw}&return="。参数示例是"&lang=zh"`, `${raw}&return=`],
        [`url="${raw}&return="。备注中举了一个参数例子 "&lang=zh"`, `${raw}&return=`],
        [`url="${raw}&return="，下面是参数示例 "&lang=zh"`, `${raw}&return=`],
        [`url="${raw}&return=" 补充说明，以下仅为参数示例 "&lang=zh"`, `${raw}&return=`],
        [`url="${raw}&return=" 下面这一项是参数示例 "&lang=zh"`, `${raw}&return=`],
        [`url="${raw}&return="。参数示例是"&lang=zh" 。`, `${raw}&return=`],
        [`url="${raw}&return="；文档中的"&lang=zh"表示界面语言，而本条视频链接已经完整。`, `${raw}&return=`],
        [`url="${raw}&return=pre"；文档中的"&lang=zh"表示界面语言，而本条视频链接已经完整。`, `${raw}&return=pre`],
        [`点击"${raw}"，选择"复制链接"。`, raw],
        [`url="${raw}"，选择"复制链接"。`, raw],
        [`url="${raw}&return=annual-report"。查看"附注"以了解详情`, `${raw}&return=annual-report`],
        [`url="${raw}"，点击"复制链接"后可发给同事`, raw],
        [`url="https://www.youtube.com/watch?v=M7lc1UVf-VE&t=75&return="。参数示例是"&lang=zh"。`,
          'https://www.youtube.com/watch?v=M7lc1UVf-VE&t=75&return='],
        [`url="${raw}&return="（参数示例："&lang=zh"）`, `${raw}&return=`],
        [`Source:"${raw}&return="【参数示例："&lang=zh"】`, `${raw}&return=`],
        [`url="${raw}&return="\n"&lang=zh"`, `${raw}&return=`],
        [`Source:"${raw}&return="`, `${raw}&return=`],
        [`Source:"${escaped}" 请查看`, escaped],
        [`Source:"(${escaped})" 请查看`, escaped],
        [`分享（Source:"${escaped}" 请查看）`, escaped],
        [`Source: "${raw}"`, raw],
        [`Source: '${raw}&q=tag'en'`, `${raw}&q=tag'en`],
        [`Source:"${raw}&q=director's-cut"`, `${raw}&q=director's-cut`],
      ] as const : [
        [`"分享链接：${literal}，跟着看"`, raw],
        [`"${raw} 这是我们周会上提到的片段，请先看完再讨论。"`, raw],
        [`同事在周报里写道:"${raw}.5 这是我们周会上提到的片段，请先看完再讨论。"`, `${raw}.5`],
        [`"(${raw}) 这是周会材料"`, raw],
        [`"文章里转发的是 (${raw}) 这是周会材料"`, raw],
        [`朋友转发说:"${raw} 链接里的「?t=75」是起播点。"`, raw],
        [`"${raw} 这段是周会材料，请在笔记里搜索 #项目=估值"`, raw],
        [`"${raw}。 这是周会材料"`, raw],
        [`"${raw} #投研 #视频"`, raw],
        [`"${raw}\n#投研 | 本周必看"`, raw],
        [`朋友说:"${raw}\n#周会｜本周必看"`, raw],
        [`朋友说:"${raw}\n#投研\n本周必看"`, raw],
        ...['✅ 本周必看', '- 本周必看', '【本周必看】', '📌 本周必看'].map(note => [`朋友说:"${raw}\n#投研\n${note}"`, raw] as const),
        ...['👩‍💻 本周必看', '1️⃣ 本周必看', '2026-11-30', '📌 2026-11-30'].map(note => [`朋友说:"${raw}\n#投研\n${note}"`, raw] as const),
        ...['📌', '👍🏽', '1️⃣', '✓', '……'].map(note => [`朋友说:"${raw}\n#投研\n${note}"`, raw] as const),
        [`朋友说:"https://www.bilibili.com/video/BV1xx411c7mD/?p=2\n#周会｜本周必看"`, 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2'],
        [`朋友说:"https://www.youtube.com/watch?v=C492xfaOqzg&list=RDMM&index=2\n#周会|本周必看"`,
          'https://www.youtube.com/watch?v=C492xfaOqzg&list=RDMM&index=2'],
        [`"${raw} &autoplay"`, null],
        [`"https://www.bilibili.com/video/BV1xx411c7mD/?p=2 #t=90 #视频"`, null],
        [`"https://www.bilibili.com/video/BV1xx411c7mD/?p=2\n#t=90｜本周必看"`, null],
        [`"(${raw}&si=abc)portal=share&lang=zh) 这是周会材料"`, `${raw}&si=abc)portal=share&lang=zh`],
      ] as const)) {
        expect(extractVideoShare(text, mode)?.originalUrl ?? null, text).toBe(expected);
      }
    }
  });

  it.each(['https://youtu.be/M7lc1UVf-VE?t=75', 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2'])('有等号的说明不改变原播放参数 %s', raw => {
    for (const mode of ['clipboard', 'explicit'] as const) {
      const annotated = `${raw}（中文字幕）清晰度=高清`;
      expect(extractVideoShare(`视频：${annotated}`, mode)?.originalUrl).toBe(raw);
      expect(extractVideoShare(`分享（视频：${annotated}）`, mode)?.originalUrl).toBe(raw);
    }
  });

  it('无查询的视频链接与含斜线的明确播放提示分开', () => {
    const raw = 'https://youtu.be/M7lc1UVf-VE';
    for (const mode of ['clipboard', 'explicit'] as const) {
      for (const tail of ['请点击播放/收藏', '点此观看/收藏']) {
        expect(extractVideoShare(`视频：${raw}（字幕）${tail}`, mode)?.originalUrl).toBe(raw);
        expect(extractVideoShare(`分享（视频：${raw}（字幕）${tail}）`, mode)?.originalUrl).toBe(raw);
      }
    }
  });

  it('路径起始和明确的连续路径段不受播放词影响', () => {
    const primary = 'https://youtu.be/M7lc1UVf-VE';
    for (const mode of ['clipboard', 'explicit'] as const) {
      for (const suffix of ['（预告）/播放列表/2', '（预告）/收藏/2', '（字幕）/观看/预告', '（预告）观看/播放列表/2']) {
        const raw = primary + suffix;
        const share = extractVideoShare(`视频：${raw}`, mode);
        expect(share?.originalUrl).toBe(raw);
        expect(isDirectVideoAddress(share!.url)).toBe(false);
      }
    }
  });

  it('有后续字段和外部闭符时，原始闭括号仍属于地址', () => {
    for (const mode of ['clipboard', 'explicit'] as const) {
      for (const suffix of ['', '&lang=zh', '#chapter', '&t=120']) {
        const raw = 'https://youtu.be/M7lc1UVf-VE?si=abc)portal=share&t=90' + suffix;
        const share = extractVideoShare(`分享 (${raw})`, mode);
        expect(share?.originalUrl).toBe(raw);
        expect(videoLinkContent(share!.originalUrl).startSeconds).toBe(90);
      }
      const list = 'https://youtu.be/M7lc1UVf-VE?t=75&si=abc)portal=share&list=PL123&lang=zh';
      const share = extractVideoShare(`分享 (${list})`, mode);
      expect(share?.originalUrl).toBe(list);
      expect(videoLinkContent(share!.originalUrl).startSeconds).toBe(75);
    }
  });

  it('可信的 YouTube 播放列表在中文问句前保原地址', () => {
    const raw = 'https://www.youtube.com/watch?v=C492xfaOqzg&list=RDMM&index=2';
    for (const mode of ['clipboard', 'explicit'] as const) {
      expect.soft(extractVideoShare(`视频：${raw}。点击播放?是的！`, mode)?.originalUrl).toBe(raw);
      const uri = raw + '。立即播放?autoplay';
      expect.soft(extractVideoShare(`视频：${uri}`, mode)?.originalUrl).toBe(uri);
    }
  });

  it('已知 YouTube 播放列表字段和明确播放说明分开', () => {
    const video = 'https://www.youtube.com/watch?v=M7lc1UVf-VE&';
    for (const mode of ['clipboard', 'explicit'] as const) {
      for (const fields of ['list=PLexample', 'list=RDM7lc1UVf-VE', 'list=PLexample&index=2']) {
        const raw = video + fields;
        for (const tail of ['。 点击播放', '。立即播放', '。 立即播放', '.立即播放', ',立即播放', '，立即播放']) {
          expect(extractVideoShare(`视频：${raw}${tail}`, mode)?.originalUrl).toBe(raw);
        }
        expect(extractVideoShare(raw + '。', 'explicit')?.originalUrl).toBe(raw + '。');
      }
      for (const fields of ['list=generic', 'list=generic&index=2', 'list=RDabc', 'list=RDMM2', 'list=PLexample&index=bad', 'q=PLexample', 'index=2']) {
        const unread = video + fields;
        expect(extractVideoShare(`视频：${unread}。 点击播放`, mode)?.originalUrl).toBe(unread + '。');
      }
    }
  });

  it('已知 Mix 播放列表的 index 原样保留', () => {
    const mix = 'https://www.youtube.com/watch?v=C492xfaOqzg&list=RDMM';
    for (const mode of ['clipboard', 'explicit'] as const) {
      for (const raw of [mix, mix + '&index=2']) {
        expect(extractVideoShare(`视频：${raw}。 点击播放`, mode)?.originalUrl).toBe(raw);
        expect(extractVideoShare(`视频：${raw}.立即播放`, mode)?.originalUrl).toBe(raw);
      }
    }
    expect(extractVideoShare(mix + '&index=2。', 'explicit')?.originalUrl).toBe(mix + '&index=2。');
  });

  it.each([
    ['https://youtu.be/M7lc1UVf-VE?t=75', 75, null],
    ['https://youtu.be/M7lc1UVf-VE?t=75.5', 75.5, null],
    ['https://www.bilibili.com/video/BV1xx411c7mD/?p=2', null, 2],
    ['https://www.bilibili.com/video/BV1xx411c7mD/?p=2&t=75.5', 75.5, 2],
    ['https://www.youtube.com/watch?v=C492xfaOqzg&list=RDMM&index=2', null, null],
  ])('裸链与软包装共用已知字段后的播放说明边界 %s', (raw, startSeconds, part) => {
    for (const tail of ['。立即播放', '。请立即播放', '.请立即播放', '。 请立即播放', '。👉点击播放', '.▶️点击播放']) {
      for (const mode of ['clipboard', 'explicit'] as const) {
        for (const text of [`视频：${raw}${tail}`, `分享（视频：${raw}${tail}）`, `分享「${raw}${tail}」`]) {
          const share = extractVideoShare(text, mode);
          expect(share?.originalUrl, text).toBe(raw);
          expect(videoLinkContent(share!.originalUrl)).toMatchObject({ startSeconds, part });
        }
      }
    }
    const literal = raw + '。请立即播放';
    expect(extractVideoShare(literal, 'explicit')?.originalUrl).toBe(literal);
    expect(extractVideoShare(`Watch:<${literal}>`, 'explicit')?.originalUrl).toBe(literal);
    expect(extractVideoShare(`Watch:<${literal}>`)?.originalUrl).toBe(literal);
    const unknown = raw + '&q=标题。请立即播放';
    expect(extractVideoShare(`分享（视频：${unknown}）`)?.originalUrl).toBe(unknown);
    for (const continuation of ['&lang=zh', '?lang=zh', '&autoplay', '?autoplay', '&语言=中文', '&%6Cang=zh',
      '#chapter-1', `&return=(archive;备用链接=${other})`]) {
      const continued = raw + '。立即播放' + continuation;
      expect(extractVideoShare(`分享（视频：${continued}）`)?.originalUrl).toBe(continued);
    }
  });

  it.each(['。请立即播放，有声音吗?', '。请立即播放，有声音吗?!', '。打开App观看|#投研', '。打开App观看｜#投研',
    '。打开App观看，#投研|#视频', '。打开App观看#投研#估值', '。打开App观看，#投研  #估值',
    '。打开App观看#投研 | #视频', '。打开App观看#投研 / #视频',
    '。打开App观看，#话题=投研 | #视频'])('明确的播放说明可以用标点和话题收尾 %s', note => {
    for (const raw of ['https://youtu.be/M7lc1UVf-VE?t=75', 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2',
      'https://www.youtube.com/watch?v=C492xfaOqzg&list=RDMM&index=2']) {
      for (const mode of ['clipboard', 'explicit'] as const) {
        expect(extractVideoShare(`视频：${raw}${note}`, mode)?.originalUrl).toBe(raw);
        expect(extractVideoShare(`分享（视频：${raw}${note}）`, mode)?.originalUrl).toBe(raw);
        expect(extractVideoShare(`分享（视频：${raw}${note}；备用：${other}）`, mode)).toBeNull();
      }
    }
  });

  it('带赋值的唯一 URI 片段保留原字节和播放起点', () => {
    const raw = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2。请立即播放，#t=90';
    for (const mode of ['clipboard', 'explicit'] as const) {
      for (const text of [`视频：${raw}`, `分享（视频：${raw}）`, `视频：${raw} | #视频`, `分享（视频：${raw} | #视频）`,
        `视频：${raw}。 | #视频`, `分享（视频：${raw}。 | #视频）`,
        `视频：${raw}？！ | #视频`, `分享（视频：${raw}?! | #视频）`]) {
        const share = extractVideoShare(text, mode);
        expect(share?.originalUrl).toBe(raw);
        expect(videoLinkContent(share!.originalUrl).startSeconds).toBe(90);
      }
    }
  });

  it('裸标点后的连续路径和观看说明按同一规则分开', () => {
    const primary = 'https://youtu.be/M7lc1UVf-VE';
    for (const mode of ['clipboard', 'explicit'] as const) {
      const raw = primary + '，预告/第二集';
      const share = extractVideoShare(`视频：${raw}`, mode);
      expect(share?.originalUrl).toBe(raw);
      expect(isDirectVideoAddress(share!.url)).toBe(false);
      expect(extractVideoShare(`视频：${primary}，打开观看`, mode)?.originalUrl).toBe(primary);
    }
    expect(extractVideoShare(primary + '，预告/第二集')?.originalUrl).toBe(primary + '，预告/第二集');
    expect(extractVideoShare(primary + '，打开观看')?.originalUrl).toBe(primary);
  });

  it.each([
    youtube + '&q=clip',
    `https://www.douyin.com/video/${longId}?from=web`,
    bili + '&vd_source=abcd%31',
  ])('标点没有明确包在地址外时保留 %s 的不透明尾字段', raw => {
    for (const text of [`推荐：${raw}。然后点击播放`, `推荐：${raw}。 点击查看详情`]) {
      const expected = text.includes('。然后') ? raw + '。然后点击播放' : raw + '。';
      expect(extractVideoShare(text)?.originalUrl).toBe(expected);
      expect(extractVideoShare(text, 'explicit')?.originalUrl).toBe(expected);
    }
    expect(extractVideoShare(`推荐「${raw}」。 点击查看详情`)?.originalUrl).toBe(raw);
  });

  it('识别未知站的明确外注并保留带实际文字的参数', () => {
    const raw = 'https://example.com/article';
    expect(extractVideoShare(raw + '。 点击查看详情', 'explicit')?.originalUrl).toBe(raw);
    const withTitle = youtube + '&title=片段。';
    expect(extractVideoShare(withTitle + ' 点击查看详情')?.originalUrl).toBe(withTitle);
    const encodedQuery = youtube + '&q=%E4%B8%AD。';
    expect(extractVideoShare(encodedQuery + ' 点击查看详情')?.originalUrl).toBe(encodedQuery);
    const withPeriod = bili + '&share_source=sample.';
    expect(extractVideoShare('查看 ' + withPeriod + ' 查看')?.originalUrl).toBe(withPeriod);
  });
});

describe('无需联网即可判断的视频地址', () => {
  it.each([
    [youtube, 'M7lc1UVf-VE', 75, null],
    ['https://www.youtube.com/watch?v=M7lc1UVf-VE&list=PLexample&t=1m15s', 'M7lc1UVf-VE', 75, null],
    ['https://m.youtube.com/shorts/M7lc1UVf-VE', 'M7lc1UVf-VE', null, null],
    ['https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?start=19', 'M7lc1UVf-VE', 19, null],
    ['https://www.youtube.com/live/M7lc1UVf-VE#t=20', 'M7lc1UVf-VE', 20, null],
    [bili, 'BV1xx411c7mD', 75, 2],
    [`https://www.bilibili.com/video/av${longId}/?p=4&t=22`, 'av' + longId, 22, 4],
    [`https://player.bilibili.com/player.html?aid=${longId}&p=3`, 'av' + longId, null, 3],
    [`https://www.douyin.com/video/${longId}#t=1m15s`, longId, 75, null],
    [`https://www.iesdouyin.com/share/video/${longId}/?from=web`, longId, null, null],
  ])('识别 %s 并保留内容 ID、起点、分 P 和原链接', (raw, contentId, startSeconds, part) => {
    expect(isDirectVideoAddress(parseVideoUrl(raw)!)).toBe(true);
    expect(videoLinkContent(raw)).toMatchObject({ originalUrl: raw, contentId, startSeconds, part });
  });

  it.each([
    'https://www.youtube.com/playlist?list=PLexample',
    'https://www.youtube.com/watch?v=short',
    'https://youtu.be.evil.example/M7lc1UVf-VE',
    'https://www.youtube-nocookie.com/watch?v=M7lc1UVf-VE',
    'https://www.bilibili.com/video/BV1xx411c7mD/comments',
    'https://player.bilibili.com/feed?bvid=BV1xx411c7mD',
    'https://b23.tv/video/BV1xx411c7mD',
    `https://v.douyin.com/share/video/${longId}/`,
    `https://www.douyin.com/video/${longId}/comments`,
    `https://www.douyin.com/note/${longId}`,
    `https://www.douyin.com/discover?modal_id=${longId}`,
    'https://www.xiaohongshu.com/explore/698c6fae000000001a021826',
    'https://example.com/video/M7lc1UVf-VE',
  ])('普通画布粘贴不能把 %s 自动确认为视频', raw => {
    expect(isDirectVideoAddress(parseVideoUrl(raw)!)).toBe(false);
    expect(extractVideoShare(raw, 'explicit')?.originalUrl).toBe(raw);
  });
});
