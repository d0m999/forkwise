import { LinkifyIt, type Match } from 'linkify-it';
import { decodeString } from 'micromark-util-decode-string';
import tlds from 'tlds' with { type: 'json' };
import {
  hasCompleteFinalVideoParameter, hasFinalVideoShareToken, isDirectVideoAddress,
  MAX_VIDEO_URL_LENGTH, parseVideoUrl, videoLinkSite,
} from '../../backend/src/mapping/video-link';
import { closingIndex, markdownParts, openWrappers, wrappers } from './video-share-delimiters';

const schemeAddress = /(?<![a-z\d+_])(?:[a-z][a-z\d+.-]*:\/\/|mailto:(?=[^\s<>@"']+@[^\s<>"']+|\?)|urn:(?=[\w-]+:[^\s<>"']+)|data:(?=[^\s<>,"']*,)|file:(?=\/)|blob:(?=null\/)|(?:view-source|microsoft-edge):(?=\S))/giu;
const uriAddressOrigins = new RegExp(schemeAddress.source + '|=', 'giu');
const bareLinks = new LinkifyIt({ fuzzyLink: true, fuzzyEmail: false }).tlds(tlds);
const possibleLinkSeparators = /\.{3,}|[／｜,;=＝]/gu;
const shareSeparator = /[,;]/u;
const shareListItem = new RegExp(shareSeparator.source + /(?:([\p{L}\p{N}_-]+)[=:：＝])?/u.source, 'gu');
const trailingItemLabel = /(?:^|[^\p{L}\p{N}_-])([\p{L}\p{N}_-]+)[=:：＝]\s*$/u;
const numberedColumn = /^([\p{L}_-]+)\d+$/u;
const ordinalColumn = /^\d+号([\p{L}_-]+)$/u;
const hanColumn = /^\p{Script=Han}+$/u;
const videoHeading = /^(?:视频(?:地址|链接)?|主视频|参考视频|备(?:份|用|选)(?:视频|地址|链接)?|video|main|backup)$/u;
const referenceHeading = /^(?:参考(?:资料|地址|链接)?|(?:配套)?资料|原文|文章|reference|article)$/u;
const numberedProseReference = /^(?:来源|链接|附件|原文地址|source)$/u;
const relativeAddressAfterLabel = /(?:(?<=[=＝：])|(?<=:)(?<![a-z\d+.-]:))\/\//giu;
const proseAddressLabel = /(?<![\p{L}\p{N}_.@/=&?#:-])([\p{L}_][\p{L}\p{N}_-]*)[=:：＝](?=[^\s/])/gu;
const sameLineProse = /^[\t\p{Zs}]+\S/u;
const http = /https?:\/\//i;
const uriSchemePrefix = /^[A-Za-z][A-Za-z\d+.-]*:/u;
const bareNetworkOrigin = /\/{2,}(?=[^\s<>"'])/gu;
const wrapperMarks = new Set([...wrappers.keys(), ...wrappers.values()]);
const field = /^[\p{L}\p{N}_.%~\[\]:-]+=/u;
const fieldLabel = /^(?:[\p{L}_][\p{L}\p{N}_.~-]*[:：=]?)?$/u;
const fuzzyAssignment = /^[^/?#]*=/u;
const nestedFieldAssignment = new RegExp(shareSeparator.source + /((?:[\p{L}\p{N}_.~\[\]:-]|%[\da-f]{2})+)=/u.source, 'giu');
const fragmentPath = /^(?:[\p{L}\p{N}_.~-]+\/)+$/u;
const scopeLabel = /^\s*[\p{L}\p{N} _-]{1,30}[:：]\s*$/u;
const sentenceMark = /[。！？；，、：,.!?;:…‥]/u;
const sentenceMarks = new RegExp(sentenceMark.source + '+', 'gu');
const continuationPunctuation = new RegExp('^(?:(?:(?![?.:])' + sentenceMark.source + '|[.:](?=\\s|[?&#=]))\\s*)*', 'u');
const continuation = /^(?:(?!(?:\/\/|#)(?:\s|$))[?&#=/%\\]|\.[\p{Script=Latin}\d]|[-_+][\p{L}\p{N}])/u;
const playbackCue = /^(?:(?:起播(?:点|时间|参数)?|播放(?:起点|时间|参数)|分\s*p(?:参数)?)|(?:playback start|start time|playback offset|part)(?:\s+parameter)?)(?:\s*[:：]\s*|\s+)/iu;
const playbackParameter = /(?:t|start|start_progress|p)=/u;
const playbackField = new RegExp('^[?&#]?' + playbackParameter.source, 'u');
const attachedField = /^[^\s<>"']*[?&#][\p{L}\p{N}_.%~\[\]:-]+=/u;
const laterPlaybackField = new RegExp(/^[^\r\n。！？；]*[^\S\r\n][?&#]/u.source + playbackParameter.source, 'u');
const authorityPunctuation = new RegExp('^(?![.:])' + sentenceMarks.source + '$', 'u');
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

function startsAddressContinuation(tail: string, allowAssignment = false) {
  const body = tail.trimStart().replace(continuationPunctuation, '');
  return continuation.test(body) || (allowAssignment && field.test(body)) ||
    playbackField.test(body.replace(playbackCue, ''));
}

function continuesAddress(suffix: string) {
  const tail = suffix.trimStart();
  return startsAddressContinuation(tail) || attachedField.test(tail) || laterPlaybackField.test(tail);
}

function isNetworkAddress(value: string) {
  return value.startsWith('//') && URL.canParse(value, 'https://example.invalid/');
}

function* bareLinkPositions(text: string, offset: number, prose: boolean) {
  // An independent prose label ends where its value starts. Keep the original
  // offsets and the spelling of any address elsewhere.
  const source = prose ? text.replace(proseAddressLabel, '$1 ') : text;
  for (const link of bareLinks.match(source) ?? []) {
    // A conventional README filename is local prose. Other .md hosts can be websites.
    if (link.schema === '//' || (link.schema === '' &&
        (!prose || (!fuzzyAssignment.test(link.raw) && link.raw !== 'README.md')))) {
      yield offset + link.index;
    }
  }
  // Check the actual relative prefix where the library's general scan may
  // miss it. A lexical match for the primary URL cannot establish ownership.
  for (const relative of text.matchAll(relativeAddressAfterLabel)) {
    if (bareLinks.matchAtStart(text.slice(relative.index))?.schema === '//') yield offset + relative.index;
  }
}

function hasDefiniteBareShape(authorityAndPath: string) {
  return /^www\./iu.test(authorityAndPath) || authorityAndPath.includes('/');
}

function hasBareAddressInProse(text: string, prose: readonly { start: number; end: number }[], start: number, end: number) {
  const containsAddress = (value: string) => !bareLinkPositions(value, 0, true).next().done;
  return prose.some(range => containsAddress(text.slice(range.start, Math.min(start, range.end))) ||
    containsAddress(text.slice(Math.max(end, range.start), range.end)));
}

function* networkLinkPositions(text: string, insideAddress: boolean) {
  const labelAddresses = new Set(Array.from(text.matchAll(relativeAddressAfterLabel), match => match.index));
  const sentenceEnds = new Map(Array.from(text.matchAll(sentenceMarks), match => [match.index + match[0].length, match.index]));
  const ipLiteral = /\[[\da-f:.]+\]/iy;
  let paired: Set<number> | undefined;
  for (const relative of text.matchAll(bareNetworkOrigin)) {
    const previous = text[relative.index - 1];
    const separator = previous !== ':' ? sentenceEnds.get(relative.index) : undefined;
    const before = insideAddress && separator !== undefined ? text.slice(0, separator) : null;
    const sentenceBreak = separator !== undefined && (before === null || endsWithKnownVideoField(before) ||
      (!/[?#]/u.test(before) && !!supportedVideo(before)));
    const separated = !previous || /\s/u.test(previous) || labelAddresses.has(relative.index) || sentenceBreak;
    const close = previous ? wrappers.get(previous) : undefined;
    if (!separated && !close) continue;
    if (!separated) {
      if (!paired) {
        paired = new Set();
        openWrappers(text, open => paired!.add(open));
      }
      if (!paired.has(relative.index - 1)) continue;
    }
    // Read only the authority. Paths and surrounding prose cannot establish it.
    const authority = relative.index + relative[0].length;
    let end = authority;
    if (text[end] === '[') {
      ipLiteral.lastIndex = end;
      if (!ipLiteral.exec(text)) continue;
      end = ipLiteral.lastIndex;
    }
    while (text[end] && !/[\s/?#]/u.test(text[end]!) && !wrapperMarks.has(text[end]!) &&
        !authorityPunctuation.test(text[end]!)) end++;
    const address = text.slice(relative.index, end);
    // Read a sentence-ending period separately from the authority. Leave
    // punctuation before a path/query/fragment and invalid port text intact.
    const bounded = /[/?#]/u.test(text[end] ?? '') ? address : address.replace(/\.+$/u, '');
    if (isNetworkAddress(bounded)) yield relative.index;
  }
}

function addressAtStart(text: string) {
  const match = bareLinks.matchAtStart(text) ?? bareLinks.match(text)?.[0];
  // Fuzzy matches can include assignment text before the actual authority.
  if (match?.schema === '' && fuzzyAssignment.test(match.raw)) return null;
  return match?.index === 0 ? match : null;
}

type ShareItem = { column: string; numbered: boolean; kind: 'video' | 'reference' | null };

function shareItem(label: string, soft?: boolean): ShareItem | null {
  const normalized = label.normalize('NFKC').toLowerCase();
  const numbered = numberedColumn.exec(normalized) ?? ordinalColumn.exec(normalized);
  const column = numbered?.[1] ?? normalized;
  const reference = referenceHeading.test(column) || (soft && numbered && numberedProseReference.test(column));
  const kind = videoHeading.test(column) ? 'video' : reference ? 'reference' : null;
  return kind || numbered ? { column, numbered: !!numbered, kind } : null;
}

function unwrapItemValue(value: string, stopAt = Infinity) {
  let text = value;
  let offset = 0;
  while (text && offset < stopAt) {
    const open = text[0]!;
    const closer = wrappers.get(open);
    if (!closer) break;
    const end = closingIndex(text, 1, open, closer);
    if (end < 0) return null;
    text = text.slice(1, end);
    offset++;
  }
  return text ? { text, offset } : null;
}

function itemAddress(value: string) {
  const unwrapped = unwrapItemValue(value);
  if (!unwrapped) return null;
  const { text, offset } = unwrapped;
  const address = addressValue(text);
  return address && { ...address, offset };
}

function addressValue(text: string) {
  const address = addressAtStart(text);
  if (!address && text.matchAll(schemeAddress).next().value?.index !== 0) return null;
  return { address };
}

function markdownAddresses(text: string) {
  const { targets, prose, identifiers, escapes } = markdownParts(text);
  const destinations = targets.map(target => {
    const raw = text.slice(target.start, target.end);
    const destination = target.email ? 'mailto:' + raw : decodeString(raw);
    const external = uriSchemePrefix.test(destination) || isNetworkAddress(destination);
    const value = external ? { address: addressAtStart(destination) } : null;
    return { ...target, value };
  });
  return { destinations, prose, identifiers, escapes };
}

function maskAddressRanges(text: string, ranges: readonly { start: number; end: number }[]) {
  if (!ranges.length) return text;
  const spans: string[] = [];
  let start = 0;
  for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
    if (range.end <= start) continue;
    const from = Math.max(start, range.start);
    spans.push(text.slice(start, from), ' '.repeat(range.end - from));
    start = range.end;
  }
  return spans.join('') + text.slice(start);
}

type AddressScope = ReturnType<typeof openWrappers>[number] & { openEnd?: number; end?: number; closeEnd?: number };

function visibleAddressScopes(text: string, visible: { start: number; end: number },
    escapes: readonly { start: number; end: number }[], body: { start: number; end: number }) {
  const spans: string[] = [];
  const escapedEnds = new Map<number, number>();
  let cursor = visible.start;
  for (const escape of escapes) {
    if (escape.start < cursor || escape.end > visible.end) continue;
    spans.push(text.slice(cursor, escape.start), text[escape.end - 1]!, ' '.repeat(escape.end - escape.start - 1));
    escapedEnds.set(escape.start - visible.start, escape.end - visible.start);
    cursor = escape.end;
  }
  const source = spans.join('') + text.slice(cursor, visible.end);
  const bodyStart = body.start - visible.start;
  const bodyEnd = body.end - visible.start;
  const scopes: AddressScope[] = [];
  const nextCloser = new Map<string, number>();
  let boundary = bodyStart;
  let unclosed = false;
  for (const scope of openWrappers(source.slice(0, bodyStart)).reverse()) {
    const openEnd = escapedEnds.get(scope.index) ?? scope.index + 1;
    // A comparison angle can only be a wrapper if it touches the address or its wrapper.
    if (scope.open === '<' && openEnd !== boundary) continue;
    if (scope.open !== '(' && scope.open !== '（') {
      const gap = source.slice(openEnd, boundary);
      if (gap.trim() && !scopeLabel.test(gap)) break;
    }
    const end = closingIndex(source, nextCloser.get(scope.open) ?? bodyEnd, scope.open, scope.close);
    // Equal delimiters consume successive closers. A closer cannot close two scopes.
    nextCloser.set(scope.open, end < 0 ? source.length : end + 1);
    if (end >= 0) {
      scopes.push({ ...scope, index: visible.start + scope.index, openEnd: visible.start + openEnd,
        end: visible.start + end, closeEnd: visible.start + (escapedEnds.get(end) ?? end + 1) });
      boundary = scope.index;
    } else if (openEnd === boundary) {
      unclosed = true;
    }
  }
  return { scopes: scopes.reverse(), unclosed };
}

function isShareColumn(firstItem: ShareItem | null, nextItem: ShareItem, address: Match | null, prose: boolean) {
  if (!firstItem) return !!nextItem.kind;
  const numberedPair = firstItem.numbered && nextItem.numbered;
  if (firstItem.kind !== 'video' && !numberedPair) return false;
  const prosePair = prose && hanColumn.test(firstItem.column) && hanColumn.test(nextItem.column);
  if (nextItem.kind || (numberedPair && (firstItem.column === nextItem.column || prosePair))) return true;
  if (!address) return false;
  const explicit = address.schema === '' ? 'https://' + address.raw
    : address.schema === '//' ? 'https:' + address.raw : address.raw;
  return !!supportedVideo(explicit);
}

function nestedAddressEnd(raw: string, start: number, match: Match) {
  const nested = raw.slice(start);
  let candidate = nested;
  let end = match.lastIndex;
  while (end < nested.length) {
    const open = nested[end]!;
    const close = wrappers.get(open);
    if (!close || nested[end - 1] !== '=' || !uriOwnership(nested, end)) break;
    const pairedEnd = closingIndex(nested, end + 1, open, close);
    if (pairedEnd < 0) break;
    const afterGroup = pairedEnd + 1;
    // Retry the same address across the verified group with unchanged indices.
    // Column detection and the saved address still use the source text.
    candidate = candidate.slice(0, end) + 'a'.repeat(afterGroup - end) + candidate.slice(afterGroup);
    end = Math.max(afterGroup, addressAtStart(candidate)?.lastIndex ?? 0);
  }
  return start + end;
}

type MarkdownRange = { valueStart: number; start: number; end: number; value: ReturnType<typeof addressValue> };
type ShareSource = { prefix: string; soft: boolean; markdown: readonly MarkdownRange[] };

function nestedOwnsMarkdown(nested: string, valueStart: number, targetEnd: number, lexicalEnd: number,
    firstItem: ShareItem | null, address: Match | null, soft: boolean) {
  const ownership = uriOwnership(nested, valueStart);
  if (ownership && targetEnd <= (ownership.end ?? lexicalEnd)) return true;

  const prefix = nested.slice(0, valueStart);
  const component = prefix.search(/[?#]/u);
  if (component < 0) return false;
  const assignment = Array.from(prefix.matchAll(nestedFieldAssignment)).at(-1);
  if (!assignment || assignment.index <= component) return false;
  const assignedStart = assignment.index + assignment[0].length;
  if (assignedStart > lexicalEnd) return false;
  const nextItem = shareItem(assignment[1]!, soft);
  if (nextItem && isShareColumn(firstItem, nextItem, address, false)) return false;

  const wrappersLength = valueStart - assignedStart;
  const value = unwrapItemValue(nested.slice(assignedStart), wrappersLength);
  // Only a balanced assigned wrapper can extend past the lexical URI boundary.
  return !!value && value.offset === wrappersLength && value.text.length >= targetEnd - valueStart &&
    (wrappersLength > 0 || targetEnd <= lexicalEnd);
}

function followingShareAddress(raw: string, start: number, end: number, firstItem: ShareItem | null, soft: boolean) {
  const nested = raw.slice(start);
  const componentStart = nested.search(/[?#]/u);
  for (const item of nested.matchAll(shareListItem)) {
    const index = item.index;
    if (start + index > end) break;
    const label = item[1];
    const group = uriOwnership(nested, index);
    if (group && group.end !== null) continue;
    // An unlabelled address after a closed value can be an independent item even
    // when the lexical matcher consumed the separator as part of the URI.
    const itemStart = start + index + 1;
    if (uriOwnership(nested, index - 1)?.end === index - 1 && !field.test(raw.slice(itemStart))) {
      const value = itemAddress(raw.slice(itemStart));
      if (value) return itemStart + value.offset;
    }
    if (!label || !firstItem) continue;
    const nextItem = shareItem(label, soft);
    if (!nextItem) continue;
    const valueStart = start + index + item[0].length;
    const value = itemAddress(raw.slice(valueStart));
    // Two prose headings can establish columns before an embedded URI's own query or fragment.
    if (value && isShareColumn(firstItem, nextItem, value.address, soft && (componentStart < 0 || index < componentStart))) {
      return valueStart + value.offset;
    }
  }
  return null;
}

function* independentAddressPositions(text: string, source?: ShareSource, bareText = text) {
  const insideAddress = !!source;
  const label = source && trailingItemLabel.exec(source.prefix)?.[1];
  const firstItem = label ? shareItem(label) : null;
  const markdown = source?.markdown ?? [];
  const ownedMarkdown = new Set(markdown.filter(target => uriOwnership(text, target.valueStart)));
  const nestedAddresses = Array.from(ownedMarkdown, target => ({ start: target.valueStart, end: target.end }));
  const inNestedAddress = (index: number) =>
    nestedAddresses.some(range => index >= range.start && index < range.end);
  const isIndependent = (index: number) =>
    !insideAddress || (index > 0 && !inNestedAddress(index) && !uriOwnership(text, index));
  for (const origin of text.matchAll(insideAddress ? uriAddressOrigins : schemeAddress)) {
    if (!insideAddress) {
      yield origin.index;
      continue;
    }
    const assigned = origin[0] === '=';
    const index = origin.index + (assigned ? 1 : 0);
    if (index === 0 || inNestedAddress(index)) continue;
    const ownership = uriOwnership(text, index);
    if (!ownership) {
      if (!assigned) yield index;
      continue;
    }
    if (assigned || http.exec(origin[0])?.index === 0) {
      const link = addressAtStart(text.slice(index));
      if (link) {
        const scopeEnd = ownership.end ?? text.length;
        const end = Math.min(scopeEnd, nestedAddressEnd(text, index, link));
        if (ownership.end === null) {
          const following = followingShareAddress(text, index, end, firstItem, source?.soft ?? false);
          if (following !== null) {
            yield following;
            return;
          }
        }
        for (const target of markdown) {
          if (!target.value || ownedMarkdown.has(target) || target.valueStart <= index || target.end > scopeEnd) continue;
          if (nestedOwnsMarkdown(text.slice(index, scopeEnd), target.valueStart - index, target.end - index, end - index,
              firstItem, target.value.address, source?.soft ?? false)) {
            ownedMarkdown.add(target);
            nestedAddresses.push({ start: target.valueStart, end: target.end });
          }
        }
        nestedAddresses.push({ start: index, end });
      }
    }
  }

  if (source?.soft) {
    for (const target of markdown) {
      if (target.value && !ownedMarkdown.has(target)) yield target.start;
    }
  }
  for (const candidate of networkLinkPositions(text, insideAddress)) {
    if (isIndependent(candidate)) yield candidate;
  }

  // A separator inside an owned URL keeps its URI meaning. In the surrounding
  // URI, the preceding field or the shape of the next item can make a comma
  // or semicolon a candidate boundary.
  let start = 0;
  for (const separator of bareText.matchAll(possibleLinkSeparators)) {
    const index = separator.index;
    const after = index + separator[0].length;
    if (inNestedAddress(index)) continue;
    let needsCompleteField = /^[=＝]$/u.test(separator[0]);
    if (insideAddress && shareSeparator.test(separator[0])) {
      const next = text.slice(after);
      const link = addressAtStart(next);
      const authorityAndPath = link?.raw.split(/[?#]/u, 1)[0] ?? '';
      const queryInProse = source?.soft && link && authorityAndPath.length < link.raw.length;
      needsCompleteField = !field.test(next) &&
        (!link || (link.schema === '' && !hasDefiniteBareShape(authorityAndPath) && !queryInProse));
    }
    if (needsCompleteField && !endsWithKnownVideoField(text.slice(0, index))) continue;
    for (const candidate of bareLinkPositions(bareText.slice(start, index), start, !insideAddress)) {
      if (isIndependent(candidate)) yield candidate;
    }
    start = after;
  }
  for (const candidate of bareLinkPositions(bareText.slice(start), start, !insideAddress)) {
    if (isIndependent(candidate)) yield candidate;
  }
}

function uriOwnership(raw: string, index: number): { end: number | null } | null {
  const query = raw.indexOf('?');
  const fragment = raw.indexOf('#');
  const inFragment = fragment >= 0 && fragment < index;
  const component = inFragment ? fragment : query;
  if (component < 0 || component >= index) return null;

  const before = raw.slice(component + 1, index);
  if (inFragment && fragmentPath.test(before)) return { end: null };
  // An assigned value can contain an address or a group. The group establishes
  // the range of any prose punctuation inside the value.
  const fields = Array.from(before.matchAll(/(?:^|&)([\p{L}\p{N}_.%~\[\]:-]+=)/gu));
  for (const assignment of fields.reverse()) {
    const valueStart = component + 1 + assignment.index + assignment[0].length;
    const valuePrefix = raw.slice(valueStart, index);
    if (!valuePrefix) return { end: null };
    if (/[:：=]$/u.test(valuePrefix) && fieldLabel.test(valuePrefix)) {
      return endsWithKnownVideoField(raw.slice(0, index - 1)) ? null : { end: null };
    }
    const open = valuePrefix.split('').findIndex(character => wrappers.has(character));
    if (open < 0 || !fieldLabel.test(valuePrefix.slice(0, open))) continue;
    const opener = raw[valueStart + open]!;
    const end = closingIndex(raw, valueStart + open + 1, opener, wrappers.get(opener)!);
    if (end >= index) {
      return endsWithKnownVideoField(raw.slice(0, valueStart + open).replace(/[:：=]$/u, '')) ? null : { end };
    }
  }
  return null;
}

function attachedEnd(text: string, scan: string, start: number, end: number, hasContext: boolean, explicitLiteral: boolean) {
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
    const attached = scan.slice(afterMark, end);
    const after = text.slice(afterMark).trimStart();
    const copied = copyPrompt.exec(after);
    const prompted = !!copied || playPrompt.test(after);
    const atEnd = afterMark === end;
    const sentenceEnd = atEnd && (hasContext || /^[。！？]+$/u.test(mark[0]));
    const nextClause = !mark[0].startsWith('?') && attached.length > 0;
    if (!prompted && !atEnd && !nextClause) continue;
    // Keep a continuous encoded or parameterized token intact.
    if (/%|[?&#=]/u.test(attached) || continuesAddress(scan.slice(afterMark))) continue;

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
        (hasContext && hasProseTail && !uriOwnership(token.slice(0, MAX_VIDEO_URL_LENGTH), mark.index))) ambiguousTail = true;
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
    if (/[?&#=%]/u.test(scan.slice(open + 1, close)) || continuesAddress(scan.slice(close + 1))) {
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
  if (!http.test(text)) return null;
  const { destinations, prose, identifiers, escapes } = markdownAddresses(text);
  const scan = maskAddressRanges(text, [...identifiers, ...destinations.filter(target => !target.value)]);
  const bareScan = maskAddressRanges(scan, prose);
  const first = scan.matchAll(schemeAddress).next().value;
  if (!first || http.exec(first[0])?.index !== 0) return null;
  const start = first.index;
  const prefix = text.slice(0, start);
  if (!independentAddressPositions(scan.slice(0, start), undefined, bareScan.slice(0, start)).next().done) return null;
  const markdown = destinations.find(target => target.start === start);
  const resource = markdown?.resource;
  const visible = resource ? undefined : prose.filter(range => range.start <= start && start < range.end).at(-1);
  const scopes: AddressScope[] = openWrappers(bareScan.slice(0, resource?.labelStart ?? start));
  let unclosedVisibleScope = false;
  if (visible) {
    const autolink = markdown && text[start - 1] === '<' && text[markdown.end] === '>'
      ? { index: start - 1, open: '<', close: '>', end: markdown.end, closeEnd: markdown.end + 1 }
      : null;
    if (autolink || !markdown) {
      const body = autolink ? { start: autolink.index, end: autolink.closeEnd } : { start, end: start };
      const visibleWrappers = visibleAddressScopes(scan, visible, escapes, body);
      scopes.push(...visibleWrappers.scopes);
      unclosedVisibleScope = visibleWrappers.unclosed;
      if (autolink) scopes.push(autolink);
    }
  }
  if (resource) scopes.push({ index: resource.open, open: '(', close: ')' });
  const envelope = scopes.at(-1);
  const literal = !!markdown || (!!envelope && !prefix.slice(envelope.openEnd ?? envelope.index + 1).trim());
  const scopeEnd = resource?.close ?? envelope?.end ?? (envelope ? closingIndex(text, start, envelope.open, envelope.close) : text.length);
  if (scopeEnd < 0) return null;

  const whitespace = text.slice(start, scopeEnd).search(/\s/u);
  const tokenEnd = whitespace < 0 ? scopeEnd : start + whitespace;
  const wholeInput = start === 0 && tokenEnd === text.length;
  const candidateScan = visible ? bareScan.slice(0, start) + scan.slice(start, tokenEnd) + bareScan.slice(tokenEnd) : bareScan;
  const end = markdown?.end ?? (literal ? scopeEnd
    : attachedEnd(text, candidateScan, start, tokenEnd, !wholeInput, mode === 'explicit' && wholeInput));
  if (end === null || end - start > MAX_VIDEO_URL_LENGTH) return null;
  const originalUrl = text.slice(start, end);
  if (!supportedVideo(originalUrl)) return null;
  if (hasBareAddressInProse(scan, prose, start, end)) return null;
  let labelEnd = prefix.length;
  for (let layer = scopes.length - 1; layer >= 0; layer--) {
    const scope = scopes[layer]!;
    if (prefix.slice(scope.openEnd ?? scope.index + 1, labelEnd).trim()) break;
    labelEnd = scope.index;
  }
  const soft = !literal && !wholeInput;
  const embeddedMarkdown: MarkdownRange[] = [];
  for (const target of destinations) {
    if (target === markdown) continue;
    if (target.valueStart > start && target.end <= end) {
      embeddedMarkdown.push({ valueStart: target.valueStart - start, start: target.start - start,
        end: target.end - start, value: target.value });
    } else if (target.value) {
      return null;
    }
  }
  // A Markdown autolink hides its internals. In a literal address, only use
  // those recovered targets to establish which values the URI already owns.
  const addressMarkdown = literal && !embeddedMarkdown.length ? markdownAddresses(originalUrl).destinations : embeddedMarkdown;
  if (!independentAddressPositions(originalUrl, { prefix: prefix.slice(0, labelEnd), soft, markdown: addressMarkdown }).next().done) return null;

  let suffixStart = envelope ? envelope.closeEnd ?? scopeEnd + 1 : end;
  if (envelope) {
    for (let layer = scopes.length - 2; layer >= 0; layer--) {
      const outer = scopes[layer]!;
      if (outer.end !== undefined && outer.closeEnd !== undefined) {
        const afterAddress = scan.slice(suffixStart, outer.end);
        if (suffixStart > outer.end || startsAddressContinuation(afterAddress, true)) return null;
        suffixStart = outer.closeEnd;
        continue;
      }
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

  const afterToken = visible && end === tokenEnd
    ? scan.slice(tokenEnd, Math.min(scopeEnd, visible.end))
    : bareScan.slice(tokenEnd, scopeEnd);
  if ((!markdown && continuesAddress(afterToken)) || (envelope && continuesAddress(bareScan.slice(suffixStart)))) return null;
  if (visible && !markdown && end < tokenEnd &&
      startsAddressContinuation(scan.slice(end, Math.min(scopeEnd, visible.end)), true)) return null;
  if (visible && (envelope || unclosedVisibleScope) && continuesAddress(scan.slice(suffixStart, visible.end))) return null;
  if (!literal && end === tokenEnd && field.test(afterToken.trimStart())) return null;
  const trailingText = scan.slice(end);
  if (!independentAddressPositions(trailingText, undefined, bareScan.slice(end)).next().done) return null;
  return { originalUrl };
}
