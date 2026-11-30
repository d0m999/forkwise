import { LinkifyIt } from 'linkify-it';
import tlds from 'tlds' with { type: 'json' };
import {
  hasCompleteFinalVideoParameter, hasFinalVideoShareToken, isDirectVideoAddress,
  MAX_VIDEO_URL_LENGTH, parseVideoUrl, videoLinkSite,
} from '../../backend/src/mapping/video-link';
import { closingIndex, openWrappers, wrappers } from './video-share-delimiters';

const schemeAddress = /(?<![a-z\d+_])(?:[a-z][a-z\d+.-]*:\/\/|mailto:(?=[^\s<>@"']+@[^\s<>"']+|\?)|urn:(?=[\w-]+:[^\s<>"']+)|data:(?=[^\s<>,"']*,)|file:(?=\/)|blob:(?=null\/)|(?:view-source|microsoft-edge):(?=\S))/giu;
const bareLinks = new LinkifyIt({ fuzzyLink: true, fuzzyEmail: false }).tlds(tlds);
const possibleLinkSeparators = /\.{3,}|[／｜,;]|=/gu;
const labelledListItem = /[,;][\p{L}\p{N}_-]+=/gu;
const numberedLabel = /(?:^|[^\p{L}\p{N}_-])([\p{L}_-]+)(\d+)=\s*$/u;
const relativeAddressAfterLabel = /(?:(?<==)|(?<=:)(?<![a-z\d+.-]:))\/\//giu;
const sameLineProse = /^[\t\p{Zs}]+\S/u;
const http = /^https?:\/\//i;
const field = /^[\p{L}\p{N}_.%~\[\]:-]+=/u;
const fieldLabel = /^(?:[\p{L}_][\p{L}\p{N}_.~-]*[:：=]?)?$/u;
const fragmentPath = /^(?:[\p{L}\p{N}_.~-]+\/)+$/u;
const scopeLabel = /^\s*[\p{L}\p{N} _-]{1,30}[:：]\s*$/u;
const continuation = /^(?:[。！？；，、：,;!]\s*)*(?:[?&#=/%\\]|\.[\p{Script=Latin}\d]|[-_+][\p{L}\p{N}])/u;
const laterField = /^(?:[^\s<>"']*|[^\r\n。！？；]*\s)[?&#][\p{L}\p{N}_.%~\[\]:-]+=/u;
const sentenceMarks = /[。！？；，、：,.!?;:]+/gu;
const noteOpeners = /[（【]/gu;
const playPrompt = /^(?:请|立即|现在|然后|再|先|快来|推荐|继续|直接|[👉▶️]|\s)*(?:点击|点此|打开|查看|观看|播放|收藏)(?=$|[\s。！？；，、,.!?;（））]|此处|这里|链接|这条|视频|原视频|播放|观看|详情|YouTube|Bilibili|哔哩哔哩|App)/iu;
const copyPrompt = /^复制(?:\s*(?:这条|此|该)?(?:视频)?链接)?\s*(?:，|,|；|;|后|然后|再|\s)*打开\s*(YouTube|Bilibili|哔哩哔哩)(?=$|[\s。！？；，、,.!?;）)]|观看|播放|搜索)/iu;

function supportedVideo(raw: string) {
  const url = parseVideoUrl(raw);
  if (!url || !isDirectVideoAddress(url)) return null;
  const site = videoLinkSite(url);
  return site === 'YouTube' || site === '哔哩哔哩' ? url : null;
}

function endsWithKnownVideoField(raw: string) {
  const url = supportedVideo(raw);
  return !!url && (hasCompleteFinalVideoParameter(url) || hasFinalVideoShareToken(url, 'observed'));
}

function continuesAddress(suffix: string) {
  const tail = suffix.trimStart();
  return continuation.test(tail) || laterField.test(tail);
}

function* bareLinkPositions(text: string, offset: number) {
  for (const link of bareLinks.match(text) ?? []) {
    if (link.schema === '' || link.schema === '//') yield offset + link.index;
  }
  // Check the actual relative prefix where the library's general scan may
  // miss it. A lexical match for the primary URL cannot establish ownership.
  for (const relative of text.matchAll(relativeAddressAfterLabel)) {
    if (bareLinks.matchAtStart(text.slice(relative.index))?.schema === '//') yield offset + relative.index;
  }
}

function numberedAssignment(text: string) {
  const marker = numberedLabel.exec(text);
  return marker ? { name: marker[1]!.toLowerCase(), number: marker[2]!.replace(/^0+(?=\d)/u, '') } : null;
}

function embeddedAddressEnd(raw: string, start: number, firstItem: ReturnType<typeof numberedAssignment>) {
  const match = bareLinks.matchAtStart(raw.slice(start));
  if (!match) return start;
  // A matching numbered item can end the nested URL. An ordinary assignment
  // inside the nested path may contain letters from any language.
  if (firstItem) {
    for (const item of match.raw.matchAll(labelledListItem)) {
      const nextItem = numberedAssignment(item[0]);
      if (nextItem?.name !== firstItem.name || nextItem.number === firstItem.number) continue;
      const value = raw.slice(start + item.index + item[0].length);
      if (bareLinks.match(value)?.[0]?.index === 0) return start + item.index;
    }
  }
  return start + match.lastIndex;
}

function* independentAddressPositions(text: string, sourcePrefix?: string) {
  const insideAddress = sourcePrefix !== undefined;
  const firstItem = insideAddress ? numberedAssignment(sourcePrefix) : null;
  const nestedAddresses: { start: number; end: number }[] = [];
  const inNestedAddress = (index: number) =>
    nestedAddresses.some(range => index > range.start && index < range.end);
  const isIndependent = (index: number) =>
    !insideAddress || (index > 0 && !inNestedAddress(index) && !uriOwnsPosition(text, index));
  for (const scheme of text.matchAll(schemeAddress)) {
    if (!insideAddress) {
      yield scheme.index;
      continue;
    }
    if (scheme.index === 0 || inNestedAddress(scheme.index)) continue;
    if (!uriOwnsPosition(text, scheme.index)) {
      yield scheme.index;
      continue;
    }
    if (http.test(scheme[0])) {
      nestedAddresses.push({ start: scheme.index, end: embeddedAddressEnd(text, scheme.index, firstItem) });
    }
  }

  // A separator inside an owned URL keeps its URI meaning. In the surrounding
  // URI, a comma or semicolon only opens a new candidate range when there is
  // a complete video field or an assignment marking the following item.
  let start = 0;
  for (const separator of text.matchAll(possibleLinkSeparators)) {
    const index = separator.index;
    const after = index + separator[0].length;
    if (inNestedAddress(index)) continue;
    const needsCompleteField = separator[0] === '=' ||
      (insideAddress && /^[,;]$/u.test(separator[0]) && !field.test(text.slice(after)));
    if (needsCompleteField && !endsWithKnownVideoField(text.slice(0, index))) continue;
    for (const candidate of bareLinkPositions(text.slice(start, index), start)) {
      if (isIndependent(candidate)) yield candidate;
    }
    start = after;
  }
  for (const candidate of bareLinkPositions(text.slice(start), start)) {
    if (isIndependent(candidate)) yield candidate;
  }
}

function uriOwnsPosition(raw: string, index: number) {
  const query = raw.indexOf('?');
  const fragment = raw.indexOf('#');
  const inFragment = fragment >= 0 && fragment < index;
  const component = inFragment ? fragment : query;
  if (component < 0 || component >= index) return false;

  const before = raw.slice(component + 1, index);
  if (inFragment && fragmentPath.test(before)) return true;
  // An assigned value can contain an address or a group. The group establishes
  // the range of any prose punctuation inside the value.
  const fields = Array.from(before.matchAll(/(?:^|&)([\p{L}\p{N}_.%~\[\]:-]+=)/gu));
  for (const assignment of fields.reverse()) {
    const valueStart = component + 1 + assignment.index + assignment[0].length;
    const valuePrefix = raw.slice(valueStart, index);
    if (!valuePrefix) return true;
    if (/[:：=]$/u.test(valuePrefix) && fieldLabel.test(valuePrefix)) {
      return !endsWithKnownVideoField(raw.slice(0, index - 1));
    }
    const open = valuePrefix.search(/[([（【［「『]/u);
    if (open < 0 || !fieldLabel.test(valuePrefix.slice(0, open))) continue;
    const opener = raw[valueStart + open]!;
    const end = closingIndex(raw, valueStart + open + 1, opener, wrappers.get(opener)!);
    if (end > index) {
      return !endsWithKnownVideoField(raw.slice(0, valueStart + open).replace(/[:：=]$/u, ''));
    }
  }
  return false;
}

function attachedEnd(text: string, start: number, end: number, hasContext: boolean, explicitLiteral: boolean) {
  const token = text.slice(start, end);
  const intactUrl = supportedVideo(token);
  if (intactUrl && hasCompleteFinalVideoParameter(intactUrl)) return end;
  const rest = text.slice(end);
  const note = rest.trimStart();
  const close = wrappers.get(note[0] ?? '');
  const separateNote = close && closingIndex(note, 1, note[0]!, close) > 0;
  const hasSameLineProse = !separateNote && sameLineProse.test(rest);
  // A later marker may establish the last field, such as feature=youtu.be
  // before a confirmed copy prompt.
  let ambiguousTail = false;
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
    const atEnd = afterMark === end;
    const sentenceEnd = atEnd && (hasContext || /^[。！？]+$/u.test(mark[0]));
    const nextClause = !mark[0].startsWith('?') && attached.length > 0;
    if (!prompted && !atEnd && !nextClause) continue;
    // Keep a continuous encoded or parameterized token intact.
    if (/%|[?&#=]/u.test(attached) || continuesAddress(after)) continue;

    const raw = text.slice(start, cut);
    const url = supportedVideo(raw);
    if (!url) continue;
    const hasCompleteParameter = hasCompleteFinalVideoParameter(url);
    if (atEnd && !prompted) {
      if (!sentenceEnd) {
        if (hasCompleteParameter) return null;
        continue;
      }
      if (explicitLiteral && !hasCompleteParameter && /[?#]/u.test(raw)) continue;
    }
    const platform = copied?.[1]?.toLowerCase();
    const matchesCopy = platform === 'youtube' ? videoLinkSite(url) === 'YouTube'
      : !!platform && videoLinkSite(url) === '哔哩哔哩';
    if (copied && !matchesCopy && attached) return null;
    if (!/[?#]/u.test(raw) || hasCompleteParameter ||
        hasFinalVideoShareToken(url, matchesCopy ? 'recognizedWithPrompt' : 'observed')) {
      return nextClause && !hasContext && !prompted ? null : cut;
    }
    const hasProseTail = !mark[0].startsWith('?') &&
      (hasSameLineProse || (attached.length > 0 && /[^\x00-\x7f]/u.test(mark[0] + attached[0])));
    if (prompted ||
        (hasContext && hasProseTail && !uriOwnsPosition(token.slice(0, MAX_VIDEO_URL_LENGTH), mark.index))) ambiguousTail = true;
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
  return ambiguousTail ? null : end;
}

export function extractVideoShare(input: string, mode: 'clipboard' | 'explicit' = 'clipboard') {
  const text = input.trim();
  const first = text.matchAll(schemeAddress).next().value;
  if (!first || !http.test(first[0])) return null;
  const start = first.index;
  const prefix = text.slice(0, start);
  if (!independentAddressPositions(prefix).next().done) return null;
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
  if (!supportedVideo(originalUrl) || !independentAddressPositions(originalUrl, prefix).next().done) return null;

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
  if (!independentAddressPositions(trailingText).next().done) return null;
  return { originalUrl };
}
