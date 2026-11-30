import {
  hasCompleteFinalVideoParameter, hasFinalVideoShareToken, isDirectVideoAddress,
  MAX_VIDEO_URL_LENGTH, parseVideoUrl, videoLinkSite,
} from '../../backend/src/mapping/video-link';
import { closingIndex, openWrappers, wrappers } from './video-share-delimiters';

const schemeAddress = /(?<![a-z\d+_])(?:[a-z][a-z\d+.-]*:\/\/|mailto:(?=[^\s<>@"']+@[^\s<>"']+|\?)|urn:(?=[\w-]+:[^\s<>"']+)|data:(?=[^\s<>,"']*,)|file:(?=\/)|blob:(?=null\/)|(?:view-source|microsoft-edge):(?=\S))/giu;
// Bare hosts count only from a boundary in surrounding text. Keep URI
// component punctuation out of that boundary, including dots within a host.
const bareAddress = /(?:^|(?<=[\s\p{P}\p{S}])(?<![./_@=%+?&#-]))(?:[\p{L}\p{N}_-]+=\s*)?(?:\.{2,})?(?:www\.(?:[a-z\d-]+\.)+[a-z]{2,}\b|(?:[a-z\d-]+\.)+[a-z]{2,}\/)/iu;
const http = /^https?:\/\//i;
const field = /^[\p{L}\p{N}_.%~\[\]:-]+=/u;
const fieldLabel = /^(?:[\p{L}_][\p{L}\p{N}_.~-]*[:：]?)?$/u;
const fragmentPath = /^(?:[\p{L}\p{N}_.~-]+\/)+$/u;
const scopeLabel = /^\s*[\p{L}\p{N} _-]{1,30}[:：]\s*$/u;
const continuation = /^(?:[。！？；，、：,;!]\s*)*(?:[?&#=/%\\]|\.[\p{Script=Latin}\d]|[-_+][\p{L}\p{N}])/u;
const laterField = /^(?:[^\s<>"']*|[^\r\n。！？；]*\s)[?&#][\p{L}\p{N}_.%~\[\]:-]+=/u;
const sentenceMarks = /[。！？；，、：,.!?;:]+/gu;
const inlineDividers = /[／｜。；，、！？,;]+|\.{2,}|…+/gu;
const noteOpeners = /[（【]/gu;
const playPrompt = /^(?:请|立即|现在|然后|再|先|快来|推荐|继续|直接|[👉▶️]|\s)*(?:点击|点此|打开|查看|观看|播放|收藏)(?=$|[\s。！？；，、,.!?;（））]|此处|这里|链接|这条|视频|原视频|播放|观看|详情|YouTube|Bilibili|哔哩哔哩|App)/iu;
const copyPrompt = /^复制(?:\s*(?:这条|此|该)?(?:视频)?链接)?\s*(?:，|,|；|;|后|然后|再|\s)*打开\s*(YouTube|Bilibili|哔哩哔哩)(?=$|[\s。！？；，、,.!?;）)]|观看|播放|搜索)/iu;

function supportedVideo(raw: string) {
  const url = parseVideoUrl(raw);
  if (!url || !isDirectVideoAddress(url)) return null;
  const site = videoLinkSite(url);
  return site === 'YouTube' || site === '哔哩哔哩' ? url : null;
}

function continuesAddress(suffix: string) {
  const tail = suffix.trimStart();
  return continuation.test(tail) || laterField.test(tail);
}

function hasIndependentAddress(raw: string) {
  const query = raw.indexOf('?');
  const fragment = raw.indexOf('#');
  for (const next of raw.matchAll(schemeAddress)) {
    if (next.index === 0) continue;
    const inFragment = fragment >= 0 && fragment < next.index;
    const component = inFragment ? fragment : query;
    if (component < 0 || component >= next.index) return true;

    const before = raw.slice(component + 1, next.index);
    if (inFragment && fragmentPath.test(before)) continue;
    // An address can be a query value or be inside a group that starts in that value.
    // Punctuation alone does not establish ownership of another address.
    const fields = Array.from(raw.slice(component + 1, next.index).matchAll(/(?:^|&)([\p{L}\p{N}_.%~\[\]:-]+=)/gu));
    let owned = false;
    for (const assignment of fields.reverse()) {
      const valueStart = component + 1 + assignment.index + assignment[0].length;
      const valuePrefix = raw.slice(valueStart, next.index);
      if (!valuePrefix || (valuePrefix.endsWith(':') || valuePrefix.endsWith('：')) && fieldLabel.test(valuePrefix)) {
        owned = true;
        break;
      }
      const open = valuePrefix.search(/[([（【［「『]/u);
      if (open < 0 || !fieldLabel.test(valuePrefix.slice(0, open))) continue;
      const opener = raw[valueStart + open]!;
      const end = closingIndex(raw, valueStart + open + 1, opener, wrappers.get(opener)!);
      if (end > next.index) {
        owned = true;
        break;
      }
    }
    if (!owned) return true;
  }
  return false;
}

function attachedEnd(text: string, start: number, end: number, hasContext: boolean, explicitLiteral: boolean) {
  const token = text.slice(start, end);
  const dividers = Array.from(token.matchAll(inlineDividers));
  for (const [index, divider] of dividers.entries()) {
    const following = token.slice(divider.index + divider[0].length, dividers[index + 1]?.index);
    if (bareAddress.test(following) && openWrappers(token.slice(0, divider.index)).length === 0) return null;
  }
  const intactUrl = supportedVideo(token);
  if (intactUrl && hasCompleteFinalVideoParameter(intactUrl)) return end;
  for (const mark of token.matchAll(sentenceMarks)) {
    if (mark.index <= 8) continue;
    if (mark.index > MAX_VIDEO_URL_LENGTH) break;
    // A dot between digits may still belong to a fractional playback value.
    if (mark[0] === '.' && /\d\.\d/u.test(token.slice(mark.index - 1, mark.index + 2))) continue;
    const cut = start + mark.index;
    const afterMark = cut + mark[0].length;
    const attached = text.slice(afterMark, end);
    const after = text.slice(afterMark).trimStart();
    const copied = copyPrompt.exec(after);
    const prompted = !!copied || playPrompt.test(after);
    const sentenceEnd = afterMark === end && (hasContext || /^[。！？]+$/u.test(mark[0]));
    const nextClause = !mark[0].startsWith('?') && attached.length > 0;
    if (!prompted && !sentenceEnd && !nextClause) continue;
    // Keep a continuous encoded or parameterized token intact.
    if (/%|[?&#=]/u.test(attached) || continuesAddress(after)) continue;

    const raw = text.slice(start, cut);
    if (explicitLiteral && sentenceEnd && !prompted && /[?#]/u.test(raw)) continue;
    const url = supportedVideo(raw);
    if (!url) continue;
    const platform = copied?.[1]?.toLowerCase();
    const matchesCopy = platform === 'youtube' ? videoLinkSite(url) === 'YouTube'
      : !!platform && videoLinkSite(url) === '哔哩哔哩';
    if (copied && !matchesCopy && attached) return null;
    if (!/[?#]/u.test(raw) || hasCompleteFinalVideoParameter(url) ||
        hasFinalVideoShareToken(url, matchesCopy ? 'recognizedWithPrompt' : 'observed')) {
      return nextClause && !hasContext && !prompted ? null : cut;
    }
    if (prompted) return null;
  }

  for (const match of token.matchAll(noteOpeners)) {
    if (match.index > MAX_VIDEO_URL_LENGTH) break;
    const open = start + match.index;
    const raw = text.slice(start, open);
    const url = supportedVideo(raw);
    if (!url || (/[?#]/u.test(raw) && !hasCompleteFinalVideoParameter(url) &&
        !hasFinalVideoShareToken(url, 'observed'))) continue;
    const close = closingIndex(text, open + 1, match[0], wrappers.get(match[0])!);
    if (close < 0) return null;
    const note = text.slice(open + 1, close);
    const suffix = text.slice(close + 1);
    if (/[?&#=%]/u.test(note) || continuesAddress(suffix)) {
      if (close >= end) return null;
      continue;
    }
    if (/\p{L}/u.test(note)) {
      return start === 0 && close + 1 === text.length ? null : open;
    }
  }
  return end;
}

export function extractVideoShare(input: string, mode: 'clipboard' | 'explicit' = 'clipboard') {
  const text = input.trim();
  const first = text.matchAll(schemeAddress).next().value;
  if (!first || !http.test(first[0])) return null;
  const start = first.index;
  const prefix = text.slice(0, start);
  if (bareAddress.test(prefix)) return null;
  const scopes = openWrappers(prefix);
  const envelope = scopes.at(-1);
  const literal = !!envelope && !prefix.slice(envelope.index + 1).trim();
  const scopeEnd = envelope ? closingIndex(text, start, envelope.open, envelope.close) : text.length;
  if (scopeEnd < 0) return null;

  const whitespace = text.slice(start, scopeEnd).search(/\s/u);
  const tokenEnd = whitespace < 0 ? scopeEnd : start + whitespace;
  const wholeInput = start === 0 && tokenEnd === text.length;
  const end = literal ? scopeEnd
    : attachedEnd(text, start, tokenEnd, !wholeInput, mode === 'explicit' && wholeInput);
  if (end === null || end - start > MAX_VIDEO_URL_LENGTH) return null;
  const originalUrl = text.slice(start, end);
  if (!supportedVideo(originalUrl) || hasIndependentAddress(originalUrl)) return null;

  let suffixStart = envelope ? scopeEnd + 1 : end;
  if (envelope) {
    for (let layer = scopes.length - 2; layer >= 0; layer--) {
      const outer = scopes[layer]!;
      const gap = prefix.slice(outer.index + 1, scopes[layer + 1]!.index);
      const remaining = text.slice(suffixStart).trimStart();
      if (!remaining.startsWith(outer.close)) {
        if (!gap.trim() || scopeLabel.test(gap)) return null;
        break;
      }
      suffixStart = text.length - remaining.length + outer.close.length;
    }
  }
  const suffix = text.slice(suffixStart);
  if (envelope && (/^[\p{Script=Latin}\d"'”’)>\]]/u.test(suffix) ||
      (envelope.open === '"' && originalUrl.endsWith('=') && /^\s+[^。！？；，、,.!?;]*"/u.test(suffix)))) return null;

  const afterToken = text.slice(tokenEnd, scopeEnd);
  if (continuesAddress(afterToken) || (envelope && continuesAddress(suffix))) return null;
  if (!literal && end === tokenEnd && field.test(afterToken.trimStart())) return null;
  const trailingText = text.slice(end);
  if (bareAddress.test(trailingText) || !trailingText.matchAll(schemeAddress).next().done) return null;
  return { originalUrl };
}
