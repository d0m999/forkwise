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
const linkify = new LinkifyIt({ fuzzyLink: true, fuzzyEmail: false, fuzzyIP: true }).tlds(tlds);
const networkStart = /https?:\/\/|(?<![\w+./-])(?:ftp:\/\/|mailto:|\/\/(?=[\p{L}\p{N}\[])|(?<ip>(?:\d{1,3}\.){3}\d{1,3}(?![\d.])|\[[\da-f:.]*:[\da-f:.]*\]))/giu;
const labelColon = /:(?=[\p{L}\p{N}])/gu;
const clearBareAddress = /(?:^www\.|[/?#]|:\d)/iu;
const relativeDecimal = /^\/\/\d+(?:\.\d+)?(?:$|[/?#])/u;
const nestedValuePrefix = /^(?:\p{Ps}(?:[\p{L}][\p{L}\p{N}_.+-]*(?:=|[:：](?!\/\/)))?|')/u;
const encodedNetworkStart = /^(https?|ftp)%3a%2f%2f/iu;
const youtubeShareTail = /(?:^|&)si=[\w-]{16}([,;\p{Script=Han}][^&]*)/u;
const bilibiliShareTail = /(?:^|&)share_source=copy_web([,;\p{Script=Han}][^&]*)/u;
// Unescaped punctuation immediately after the known, final native token may
// introduce a pasted note. Other auxiliary values remain part of the URL.
const copiedBilibiliNote = /^[^?#]+\?(?:[^&#]*&)*share_source=copy_web[，。！？；、]\p{Script=Han}[^&#]*$/u;

function addressSpans(text: string) {
  const ends = new Map<number, number>();
  const add = (index: number, raw: string) => {
    if (relativeDecimal.test(raw)) return;
    ends.set(index, Math.max(ends.get(index) ?? 0, index + raw.length));
  };
  for (const { index, raw } of linkify.match(text) ?? []) add(index, raw);

  // Validate candidates at their source offsets when a scheme or IP touches
  // other text. A local scheme-relative host needs a visible port or path.
  for (const { index, 0: origin, groups } of text.matchAll(networkStart)) {
    const candidate = text.slice(index);
    const match = linkify.matchAtStart(candidate);
    if (match) {
      add(index, match.raw);
      continue;
    }
    const relative = origin === '//';
    if (!relative && !groups?.ip) continue;
    const scheme = relative ? 'https:' : 'https://';
    const absolute = linkify.matchAtStart(scheme + candidate);
    if (!absolute || !URL.canParse(absolute.raw)) continue;
    const raw = absolute.raw.slice(scheme.length);
    const beforeQuery = raw.split(/[?#]/u, 1)[0]!;
    if (!relative || beforeQuery.includes('/', 2) || /:\d+$/u.test(beforeQuery)) add(index, raw);
  }
  return Array.from(ends).sort(([left], [right]) => left - right);
}

function titleHasAddress(title: string) {
  return addressSpans(title).length > 0 || addressSpans(title.replace(labelColon, ' ')).length > 0;
}

function hasIndependentAddress(originalUrl: string, site: string) {
  const query = originalUrl.indexOf('?');
  const fragment = originalUrl.indexOf('#');
  if (query >= 0 && (fragment < 0 || query < fragment)) {
    const rawQuery = originalUrl.slice(query + 1, fragment < 0 ? undefined : fragment);
    const shareTail = (site === 'YouTube' ? youtubeShareTail : bilibiliShareTail).exec(rawQuery)?.[1];
    if (shareTail && addressSpans(shareTail).length) return true;
  }
  let ownedThrough = 0;
  for (const [index, end] of addressSpans(originalUrl)) {
    if (index === 0 || index < ownedThrough) continue;
    if (fragment >= 0 && index > fragment) {
      if (/[#/=]/u.test(originalUrl[index - 1]!)) {
        ownedThrough = end;
        continue;
      }
    } else if (query >= 0 && index > query) {
      const fieldStart = Math.max(query, originalUrl.lastIndexOf('&', index - 1)) + 1;
      const field = originalUrl.slice(fieldStart, index);
      const equals = field.indexOf('=');
      if (equals > 0) {
        const beforeAddress = field.slice(equals + 1).replace(nestedValuePrefix, '');
        if (!beforeAddress) {
          ownedThrough = end;
          continue;
        }
        const valueStart = index - beforeAddress.length;
        const value = originalUrl.slice(valueStart);
        const expanded = value.replace(encodedNetworkStart, '$1://');
        const owner = linkify.match(expanded)?.[0];
        if (owner?.index === 0 && (owner.schema || clearBareAddress.test(owner.raw))) {
          const ownerEnd = valueStart + owner.lastIndex + value.length - expanded.length;
          // A literal comma can connect the next item in an encoded URL value.
          const encodedList = expanded !== value && originalUrl.slice(ownerEnd, index) === ',';
          if (index < ownerEnd || encodedList) {
            ownedThrough = Math.max(ownerEnd, end);
            continue;
          }
        }
      }
    }
    return true;
  }
  return false;
}

export function extractVideoShare(input: string) {
  const text = input.trim();
  const share = bilibiliShare.exec(text)?.groups;
  const originalUrl = share?.url ?? text;
  const link = readDirectVideoLink(originalUrl);
  if (!link || hasIndependentAddress(originalUrl, link.content.site)) return null;
  if (!share && link.content.site === '哔哩哔哩' && copiedBilibiliNote.test(originalUrl)) return null;
  if (share) {
    const { searchParams } = link.url;
    const sources = searchParams.getAll('share_source');
    const title = share.title!;
    if (sources.length !== 1 || sources[0] !== 'copy_web' ||
        searchParams.getAll('vd_source').some(value => !/^[\da-f]{32}$/iu.test(value)) ||
        titleHasAddress(title)) return null;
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
