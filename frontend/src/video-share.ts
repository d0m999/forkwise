import { LinkifyIt } from 'linkify-it';
import tlds from 'tlds' with { type: 'json' };
import { readBilibiliShortLink, readDirectVideoLink } from '../../backend/src/mapping/video-link';

// Bilibili's handleShareLink emits: 【title】 + space + optional marker + URL.
// These are the distinct messageJumpToTimestamp strings in that player bundle.
const bilibiliShare = /^【(?<title>[^\r\n]+)】 (?<marker>\u200f?【[^】\r\n]+】)?(?<url>https:\/\/www\.bilibili\.com\/\S+)$/u;
// Bilibili's mobile share response wraps the title and its site suffix.
const bilibiliAppShare = /^【(?<title>[^\r\n]+)-哔哩哔哩】(?:【视频标记点 (?<time>(?:[1-9]\d*:)?[0-5]\d:[0-5]\d)】)? (?<url>https:\/\/b23\.tv\/\S+)$/u;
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
const networkStart = /https?:\/\/|(?<![\w+./-])(?:ftp:\/\/|mailto:|\/\/(?=[\p{L}\p{N}\[])|(?<ip>(?:\d{1,3}\.){3}\d{1,3}(?![\d.])|\[[\da-f:.]*:[\da-f:.]*\])(?=(?::\d+)?\/))/giu;
const labelColon = /:(?=[\p{L}\p{N}])/gu;
const clearBareAddress = /(?:^www\.|[/?#]|:\d)/iu;
const relativeDecimal = /^\/\/\d+(?:\.\d+)?(?:$|[/?#])/u;
const nestedValuePrefix = /^(?:\p{Ps}(?:[\p{L}][\p{L}\p{N}_.+-]*(?:=|[:：](?!\/\/)))?|')/u;
const encodedNetworkStart = /^(https?|ftp)%3a%2f%2f/iu;
const nestedAddressBoundary = /(?:[/,]|[?&;][\p{L}\p{N}_.%~-]+=)$/u;
const bilibiliTrackingToken = /^[\da-f]{32}/iu;
const shareTokenSuffix = /^[\w-]*[^%\w-]/u;
const copiedTokens = new Map([
  ['YouTube:si', { token: /^[\w-]{16}/u, rawSuffix: shareTokenSuffix }],
  ['哔哩哔哩:share_source', { token: /^copy_web/u, rawSuffix: shareTokenSuffix }],
  ['哔哩哔哩:vd_source', { token: bilibiliTrackingToken, rawSuffix: /^[\da-f]*[^%\da-f]/iu }],
]);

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

function hasUnexpectedCopiedTokenSuffix(site: string, name: string, value: string) {
  const rule = copiedTokens.get(`${site}:${name}`);
  const token = rule?.token.exec(value)?.[0];
  // A percent escape at the boundary is explicit parameter data. The URL
  // parser has already verified the escape's spelling.
  return !!rule && !!token && rule.rawSuffix.test(value.slice(token.length));
}

function hasIndependentAddress(originalUrl: string, site: string) {
  const query = originalUrl.indexOf('?');
  const fragment = originalUrl.indexOf('#');
  const addresses = new Map(addressSpans(originalUrl));
  if (query >= 0 && (fragment < 0 || query < fragment)) {
    const rawQuery = originalUrl.slice(query + 1, fragment < 0 ? undefined : fragment);
    // Scan each original value too: the outer URL match can consume a bare
    // address following a short scalar value such as a tracking token.
    for (const { index, 0: field, 1: name, 2: value } of rawQuery.matchAll(/(?:^|&)([^=&]+)=([^&]*)/gu)) {
      if (hasUnexpectedCopiedTokenSuffix(site, name!, value!)) return true;
      const valueStart = query + 1 + index + field.length - value!.length;
      for (const match of linkify.match(value!) ?? []) {
        if (!match.schema && (!clearBareAddress.test(match.raw.split(/[?#]/u, 1)[0]!) ||
            /%(?:[\da-f])?$/iu.test(value!.slice(0, match.index)))) continue;
        const offset = valueStart + match.index;
        addresses.set(offset, Math.max(addresses.get(offset) ?? 0, valueStart + match.lastIndex));
      }
    }
  }
  let ownedThrough = 0;
  for (const [index, end] of Array.from(addresses).sort(([left], [right]) => left - right)) {
    const before = originalUrl.slice(0, index);
    if (index === 0 || (index < ownedThrough && nestedAddressBoundary.test(before))) continue;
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
        let prefix = beforeAddress;
        if (encodedNetworkStart.test(prefix)) {
          try {
            prefix = decodeURIComponent(prefix);
          } catch {
            return true;
          }
        }
        if (nestedAddressBoundary.test(prefix)) {
          const owner = linkify.match(prefix + originalUrl.slice(index))?.[0];
          const encodedList = prefix !== beforeAddress && prefix.slice(owner?.lastIndex) === ',';
          if (owner?.index === 0 && (owner.schema || clearBareAddress.test(owner.raw)) &&
              (prefix.length < owner.lastIndex || encodedList)) {
            ownedThrough = Math.max(end, index + owner.lastIndex - prefix.length);
            continue;
          }
        }
      }
    }
    return true;
  }
  return false;
}

export type VideoShare = { originalUrl: string; markerSeconds?: number };
export function extractVideoShare(input: string): VideoShare | null {
  const text = input.trim();
  const mobile = bilibiliAppShare.exec(text)?.groups;
  if (mobile && titleHasAddress(mobile.title!)) return null;
  const share = bilibiliShare.exec(text)?.groups;
  const originalUrl = mobile?.url ?? share?.url ?? text;
  const link = readDirectVideoLink(originalUrl) ?? readBilibiliShortLink(originalUrl);
  if (!link || hasIndependentAddress(originalUrl, link.content.site)) return null;
  if (share) {
    const { searchParams } = link.url;
    const sources = searchParams.getAll('share_source');
    const title = share.title!;
    if (sources.length !== 1 || sources[0] !== 'copy_web' ||
        searchParams.getAll('vd_source').some(value => bilibiliTrackingToken.exec(value)?.[0] !== value) ||
        titleHasAddress(title)) return null;
    if (share.marker) {
      const timestamp = jumpTime.exec(share.marker)?.[0];
      if (!timestamp || !jumpMarkers.has(share.marker.replace(timestamp, '{$0}'))) return null;
      const seconds = timestamp.split(':').reduce((total, unit) => total * 60 + Number(unit), 0);
      const times = searchParams.getAll('t');
      if (times.length !== 1 || times[0] !== String(seconds)) return null;
    }
  }
  if (mobile?.time) {
    const markerSeconds = mobile.time.split(':').reduce((seconds, unit) => seconds * 60 + Number(unit), 0);
    if (!Number.isSafeInteger(markerSeconds) || link.content.startSeconds !== null && link.content.startSeconds !== markerSeconds) return null;
    return { originalUrl, markerSeconds };
  }
  return { originalUrl };
}
