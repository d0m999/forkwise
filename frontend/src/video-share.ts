import { LinkifyIt } from 'linkify-it';
import tlds from 'tlds' with { type: 'json' };
import { readDirectVideoLink } from '../../backend/src/mapping/video-link';

// Bilibili's handleShareLink emits: 【title】 + space + optional marker + URL.
// These are the distinct messageJumpToTimestamp strings in that player bundle.
const bilibiliShare = /^【(?<title>[^\r\n]+)】 (?<marker>\u200f?【[^】\r\n]+】)?(?<url>https:\/\/www\.bilibili\.com\/\S+)$/u;
const jumpMarkers = new Set([
  '\u200f【الهبوط الدقيق إلى {$0}】',
  '【Precision jump to {$0}】',
  '【Aterrizaje preciso en {$0}】',
  '【Lompat tepat ke {$0}】',
  '【正確に{$0}にジャンプ】',
  '【Pouso preciso em {$0}】',
  '【Точный прыжок на {$0}】',
  '【กระโดดตรงไปที่ {$0}】',
  '【Tam zamanlı atlama {$0}】',
  '【Nhảy chính xác đến {$0}】',
  '【精准空降到 {$0}】',
  '【精準空降到 {$0}】',
]);
const jumpTime = /(?:[1-9]\d*:)?[0-5]\d:[0-5]\d/u;
const titleLinkify = new LinkifyIt({ fuzzyLink: true, fuzzyEmail: false, fuzzyIP: true }).tlds(tlds);
const explicitNetworkAddress = /\/\/(?=[\p{L}\p{N}\[])/u;
const titleLabelColon = /:(?=[\p{L}\p{N}])/gu;
// Unescaped punctuation immediately after the known, final native token may
// introduce a pasted note. Other auxiliary values remain part of the URL.
const copiedBilibiliNote = /^[^?#]+\?(?:[^&#]*&)*share_source=copy_web[，。！？；、]\p{Script=Han}[^&#]*$/u;

export function extractVideoShare(input: string) {
  const text = input.trim();
  const share = bilibiliShare.exec(text)?.groups;
  const originalUrl = share?.url ?? text;
  const link = readDirectVideoLink(originalUrl);
  if (!link) return null;
  if (!share && link.content.site === '哔哩哔哩' && copiedBilibiliNote.test(originalUrl)) return null;
  if (share) {
    const { searchParams } = link.url;
    const sources = searchParams.getAll('share_source');
    const title = share.title!;
    if (sources.length !== 1 || sources[0] !== 'copy_web' ||
        searchParams.getAll('vd_source').some(value => !/^[\da-f]{32}$/iu.test(value)) ||
        explicitNetworkAddress.test(title) || titleLinkify.test(title) ||
        titleLinkify.test(title.replace(titleLabelColon, ' '))) return null;
    if (share.marker) {
      const timestamp = jumpTime.exec(share.marker)?.[0];
      if (!timestamp || !jumpMarkers.has(share.marker.replace(timestamp, '{$0}'))) return null;
      const seconds = timestamp.split(':').reduce((total, unit) => total * 60 + Number(unit), 0);
      const times = searchParams.getAll('t');
      if (times.length !== 1 || times[0] !== String(seconds)) return null;
    }
  }
  return { originalUrl };
}
