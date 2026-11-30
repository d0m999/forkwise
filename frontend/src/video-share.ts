import {
  hasCompleteFinalVideoParameter, hasFinalVideoShareToken, isDirectVideoAddress, MAX_VIDEO_URL_LENGTH, parseVideoUrl,
  videoLinkSite,
} from '../../backend/src/mapping/video-link';
import { closingCandidates, openingFor, scanWrappers, wrappers } from './video-share-delimiters';

const protocol = /https?:\/\//i;
const hierarchicalScheme = /[a-z][a-z\d+.-]*:\/\//i;
const schemeBoundary = '(?<![a-z\\d+.-])';
const addressScheme = new RegExp(schemeBoundary + hierarchicalScheme.source, 'iu');
// Verify opaque payloads without consuming them before the next scheme scan.
const opaqueScheme = /mailto:(?=[^\s<>@"\[\]:,;]+@[^\s<>"\[\],;]+|\?[^\s?&#=<>":]+=[^\s<>"\[\]]*)|blob:(?=null\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})|urn:(?=[\w-]+:[^\s<>"\[\]]+)|data:(?=[^\s,<>":]*,[^\s<>"]+)|file:(?=\/[^\s<>"]+)/iu;
const separateOpaqueAddress = new RegExp(schemeBoundary + '(?:' + opaqueScheme.source + ')', 'iu');
const startsOpaqueAddress = new RegExp('^(?:' + opaqueScheme.source + ')', 'iu');
const candidateAddresses = new RegExp(schemeBoundary + '(?:' + hierarchicalScheme.source + '|' + opaqueScheme.source + ')', 'giu');
const listMark = /[，。！？；、｜]/u;
const sentenceMark = /[,:;.!?，。！？；、：]/u;
const queryStart = /^(?:[?&#=]|%[\da-f]{2})/iu;
const queryContinuation = /^(?:[\p{P}\p{S}][^\s?&#=<>"()（）]*(?=[?&#=]|%[\da-f]{2})|[\w./-][\w./~!$'+,;:()\[\]-]*(?=[?&#]))/iu;
const assignedQueryField = /^[^\s?&#<>"()（）]+[?&#][^\s?&#=<>"()（）]+=/u;
const uriFields = /[?&]([^\s?&#=<>"|｜／]+)(=|(?=$|[&#]))/gu;
const uriFlagName = /[\p{L}\p{N}]|%[\da-f]{2}/iu;
const uriAssignments = /([?&#])([^\s?&#=<>"|｜／]+)=([^?&#]*)/gu;
const percentEscapeShape = /%[a-z\d]|(?<!\d)%/iu;
const assignedFragment = /^[^\s?&#=<>"|｜／]+=/u;
const uriFieldBeforeClose = /[?&#][^\s?&#=<>"|]+=[^\s&#<>"]*$/u;
const topicSeparator = /[|｜／,，、\s]/u;
const followingTopic = /^(?:#\S|[|｜／/]\s*\S)/u;
const newLine = /^[^\S\r\n]*[\r\n]/u;
const listSeparator = /[/,;!?.，；、。！？：｜]/u;
const wrappedListBridge = /([)）\]］】>」』》〉”’"'])([,;，。！？；、｜]|\/(?=[\p{L}\p{N}]))[\p{L}\p{M}\p{N} ._:-：]*[(（[［【<「『“‘"']+[\p{L}\p{M}\p{N} ._:-：]*$/u;
const sharePrompt = /^(?:(?:然后|再|先|请|快来|接着|继续|立即)[:：]?\s*)*(?:点击|点此|打开|查看|观看|播放|收藏)/u;
const proseDecoration = /(?:[0-9#*][\uFE0E\uFE0F]?\u20E3|[\s\p{P}\p{S}\p{Variation_Selector}\p{Join_Control}])/u;
const proseDecorations = new RegExp(proseDecoration.source + '+', 'gu');
const leadingProse = new RegExp('^(?:' + proseDecoration.source + '|\\p{N})+', 'u');
const firstAddressLabel = /(?:(主)(?:视频|链接|地址)|(main|primary)(?:\s+(?:video|link|address))?|视频|链接|地址|video|link|address)\s*[:：]\s*$/iu;
const addressListLabel = /(?:(?:两|多|[2-9]|[1-9]\d+)(?:条|个)(?:视频|链接|地址)|(?:视频|链接|地址)列表)\s*[:：]?\s*$/u;
const alternateAddressLabel = /^(?:(?:备用|备选|另一个)(?:视频)?(?:链接|地址)?|(?:backup|alternate)(?:\s+(?:video|link|address))?)(?=\s*(?:[:：=(（[［【]|$))/iu;
const brandLabel = /(?<![\p{Script=Latin}\d+_.-])(YouTube|Bilibili|哔哩哔哩|Douyin|抖音)[:：]\s*$/iu;
const exampleIntroduction = /(?:参数(?:示例|例子)(?:是|为|见|如下)?|\b(?:example\s+(?:parameter|field)|(?:parameter|(?:quoted\s+)?field)(?:\s+is\s+an?)?\s+example)(?:\s+(?:is|follows))?)\s*[:：]?$/iu;
const exampleReference = /(?:(?:文档|指南|手册)[中里]的?|(?:^|[，。！？；,.!?;]\s*)请注意[:：]?)$/u;

type AddressContext = 'primary' | 'description' | 'list' | null;
type AddressOrdinal = { stem: string; number: string };

function normalizeOrdinal(number: string) {
  return number.replace(/[０-９]/gu, digit => String(digit.charCodeAt(0) - 0xff10)).replace(/^0+(?=\d)/u, '');
}

function trailingItemLabel(text: string) {
  const match = firstAddressLabel.exec(text);
  const preceding = text[(match?.index ?? 0) - 1] ?? '';
  return match && (!preceding || wrappers.has(preceding) || /[\s:：]/u.test(preceding)) ? match : null;
}

function consumeAddressLabels(text: string, from = 0, end = text.length, pairedOpeners?: ReadonlyMap<number, number>) {
  let before = end;
  let context: AddressContext = null;
  let ordinal: AddressOrdinal | null = null;
  let wrapper: string | null = null;
  let ownerBrand: string | null = null;
  let ownershipBroken = false;
  while (before > from) {
    let trimmed = before;
    while (trimmed > from && /\s/u.test(text[trimmed - 1]!)) trimmed--;
    ownershipBroken ||= trimmed < before;

    const openerIndex = trimmed - 1;
    const opener = text[openerIndex] ?? '';
    if (openerIndex >= from && wrappers.has(opener) &&
        (!pairedOpeners || (pairedOpeners.get(openerIndex) ?? -1) > end)) {
      wrapper ??= opener;
      ownershipBroken ||= opener === '<' || opener === '"';
      before = openerIndex;
      continue;
    }

    const remaining = text.slice(from, trimmed);
    if (addressListLabel.test(remaining)) {
      context = 'list';
      break;
    }

    const numbered = /(?<![\p{L}\p{M}\p{N}_])([\p{L}\p{M}]+)([0-9０-９]+)\s*[:：=＝]\s*$/u.exec(remaining);
    if (numbered) {
      ordinal ??= { stem: numbered[1]!, number: normalizeOrdinal(numbered[2]!) };
      before = from + numbered.index;
      continue;
    }

    const item = trailingItemLabel(remaining);
    if (item) {
      if (item[1] || item[2]) context = 'primary';
      else context ??= 'description';
      before = from + item.index;
      continue;
    }
    const brand = brandLabel.exec(remaining);
    if (!brand) break;
    if (!ownershipBroken && brand[0].endsWith(':')) ownerBrand ??= brand[1]!;
    before = from + brand.index;
  }
  return { before, context, ordinal, ownerBrand, wrapper, ownershipBroken };
}

type AddressLabel = { index: number; marker: ':' | '=' | null; wrapper: string | null; slash?: 'declared' | 'labeled' | 'numbered' };
function labeledBoundary(
  raw: string, from: number, end: number, pairedOpeners: ReadonlyMap<number, number>,
  firstLabel: AddressContext, firstOrdinal: AddressOrdinal | null,
): AddressLabel | null {
  let cursor = end - 1;
  while (cursor >= from && /\s/u.test(raw[cursor]!)) cursor--;
  let wrapper = pairedOpeners.has(cursor) ? raw[cursor]! : null;
  while (cursor >= from && (wrappers.has(raw[cursor]!) || /\s/u.test(raw[cursor]!))) cursor--;
  const trailing = consumeAddressLabels(raw, from, end, pairedOpeners);
  let beforeQualifier = trailing.before - 1;
  while (beforeQualifier >= from && /\s/u.test(raw[beforeQualifier]!)) beforeQualifier--;
  if (beforeQualifier >= from && /[:：=]/u.test(raw[beforeQualifier]!)) {
    cursor = beforeQualifier;
    wrapper ??= trailing.wrapper;
  }
  const terminal = raw[cursor];
  const marker = terminal === ':' || terminal === '：' ? ':' : terminal === '=' ? '=' : null;
  const ordinalAssignment = terminal === '＝';
  const labelEnd = marker ? cursor : cursor + 1;
  if (marker) cursor--;
  let hasLabel = false;
  const groups: string[] = [];
  for (; cursor >= from; cursor--) {
    const character = raw[cursor]!;
    if (groups.at(-1) === character) {
      groups.pop();
      continue;
    }
    const opener = openingFor.get(character);
    if (opener) {
      groups.push(opener);
      continue;
    }
    if (groups.length > 0) {
      hasLabel ||= /\S/u.test(character);
      continue;
    }
    if (character === '/' || character === '／') {
      const rightLabel = raw.slice(cursor + 1, labelEnd);
      if (firstOrdinal && (marker || wrapper || ordinalAssignment)) {
        const ordinalLabel = ordinalAssignment ? rightLabel.slice(0, -1) : rightLabel;
        const rightOrdinal = /^([\p{L}\p{M}]+)([0-9０-９]+)$/u.exec(ordinalLabel);
        if (rightOrdinal && rightOrdinal[1] === firstOrdinal.stem && normalizeOrdinal(rightOrdinal[2]!) !== firstOrdinal.number) {
          return { index: cursor, marker: ordinalAssignment ? '=' : marker, wrapper, slash: 'numbered' };
        }
      }
      const alternate = alternateAddressLabel.test(raw.slice(cursor + 1, end));
      if ((alternate && (marker === ':' || wrapper)) || (firstLabel === 'list' && marker !== '=')) {
        return { index: cursor, marker, wrapper, slash: 'declared' };
      }
      if ((marker === ':' || (marker === '=' ? alternate : wrapper)) &&
          /^[\p{L}\p{N}][\p{L}\p{M}\p{N}_-]{0,15}$/u.test(rightLabel)) {
        return { index: cursor, marker, wrapper, slash: 'labeled' };
      }
    }
    if (listSeparator.test(character) || wrappers.has(character)) {
      if (marker) return hasLabel ? { index: cursor, marker, wrapper } : null;
      if (hasLabel && (pairedOpeners.get(cursor) ?? -1) > end) return { index: cursor, marker, wrapper };
      return (wrapper || hasLabel) && (listMark.test(character) || /[,;]/u.test(character))
        ? { index: cursor, marker, wrapper } : null;
    }
    if (/[?&#=%:：\p{Cc}]/u.test(character)) return null;
    hasLabel ||= /\S/u.test(character);
  }
  return null;
}

function shareProse(tail: string) {
  return tail.replace(leadingProse, '');
}

function hasConfirmedPlaybackPrompt(tail: string, address: URL) {
  const text = tail.trimStart();
  const boundary = /[。！？；，、\r\n\u2028\u2029]|[,.!?;](?=\s|$)/u.exec(text);
  if (boundary && !/\s/u.test(boundary[0]) && /^[。！？；，、,.!?;]*%/u.test(text.slice(boundary.index + 1))) return false;
  const clause = text.slice(0, boundary?.index ?? text.length).trimEnd();
  const copying = /^复制(?:后|然后)?\s*打开\s*/u.exec(clause);
  const action = copying ?? sharePrompt.exec(clause);
  if (!action) return false;
  const target = clause.slice(action[0].length).trim();
  if (!copying && /^(?:(?:播放|观看|打开)\s*)?(?:(?:原|这|这个|该|此|本)?(?:视频|链接))?$/u.test(target)) return true;
  const site = videoLinkSite(address);
  const platform = target.replace(/(?:播放|观看)$/u, '').trim().toLowerCase();
  return platform !== '' && (platform === site?.toLowerCase() || (platform === 'bilibili' && site === '哔哩哔哩'));
}

function terminalSentenceMark(text: string) {
  let start = text.length;
  while (start > 0 && sentenceMark.test(text[start - 1]!)) start--;
  return start === text.length ? null : start;
}

function lastUriContinuation(token: string, followingText = '', addressPrefix = '') {
  let lastField = -1;
  for (const field of token.matchAll(uriFields)) {
    if (field[2] || uriFlagName.test(field[1]!)) lastField = field.index;
  }
  const fragment = token.indexOf('#');
  if (fragment <= lastField || fragment !== token.lastIndexOf('#')) return lastField;
  const following = followingText.trimStart();
  if (followingTopic.test(following) || (newLine.test(followingText) && /\S/u.test(following))) {
    const mark = terminalSentenceMark(token);
    const address = parseVideoUrl(addressPrefix + (mark === null ? token : token.slice(0, mark)));
    return address && hasCompleteFinalVideoParameter(address) ? fragment : lastField;
  }
  const fragmentText = token.slice(fragment + 1);
  // A written fragment assignment identifies URI content even after punctuation.
  if (assignedFragment.test(fragmentText) || (/^\S/u.test(fragmentText) &&
      !topicSeparator.test(token[fragment - 1] ?? ''))) return fragment;
  return lastField;
}

function startsUriContinuation(tail: string, addressPrefix: string) {
  const text = tail.trimStart();
  // A topic next to a caption can meet its column separator without an intervening space.
  const adjacent = /^(?:#[^\s|｜／]*|\S+)/u.exec(text)?.[0] ?? '';
  return queryStart.test(adjacent) && (adjacent.startsWith('%') ||
    lastUriContinuation(adjacent, text.slice(adjacent.length), addressPrefix) >= 0);
}

function continuesVideoPath(tail: string) {
  const token = /^[^\s?&#<>"()（）\]］】」』》〉”’]+/u.exec(tail)?.[0] ?? '';
  return /^\/[^/]|\/[^/]+\/[^/]/u.test(token) || /\.[\p{L}\p{M}\p{N}]+(?=$|[\p{P}\p{S}])/u.test(token) ||
    (!sharePrompt.test(shareProse(tail)) && (/\/[^/]/u.test(token) ||
      (/^[\w./~%-]+(?=$|[\s)）\]］】>」』》〉”’])/u.test(tail) && !/^[.!?]+(?=$|[\s)）\]])/u.test(tail))));
}

function continuesQuery(tail: string, insideAddress = false) {
  return queryStart.test(tail) || queryContinuation.test(tail) || (insideAddress && assignedQueryField.test(tail));
}

// A raw closer can precede more of the URI, including an enclosed value with its own URL.
function continuesWrappedAddress(tail: string, close: string, paired: boolean, address: string) {
  if (tail.startsWith(close) || queryStart.test(tail)) return true;
  const next = tail.search(protocol);
  if (next < 0) {
    if (continuesQuery(tail, paired) || (paired && !/[?#]/u.test(address) && continuesVideoPath(tail))) return true;
    if (!assignedQueryField.test(tail)) return false;
    const { paired: tailPairs } = scanWrappers(tail);
    const tailDelimiters = new Set([...tailPairs.keys(), ...tailPairs.values()]);
    // A delimiter belonging to a separate annotation cannot close the existing URI range.
    for (let end = tail.lastIndexOf(close); end >= 0; end = end > 0 ? tail.lastIndexOf(close, end - 1) : -1) {
      if (!tailDelimiters.has(end) && parseVideoUrl(address + close + tail.slice(0, end))) return true;
    }
    return false;
  }
  if (next === 0 && (address.includes('#') || (close === "'" && address.endsWith('=')))) return true;
  const bridge = tail.slice(0, next);
  const rightClose = wrappers.get(bridge.at(-1) ?? '');
  if (!rightClose) return continuesQuery(tail);
  const openers = bridge.replace(/^\/(?:[\w.-]+\/)*/, '');
  if (!paired && !Array.from(openers).every(character => wrappers.has(character))) return false;
  if (!paired && bridge === '/' + bridge.at(-1)) {
    const left = parseVideoUrl(address);
    if (left && !/[?&#=]$/u.test(address) &&
        (!/[?#]/u.test(address) || hasCompleteFinalVideoParameter(left) || hasFinalVideoShareToken(left))) return false;
  }
  const right = tail.slice(next);
  if (address.includes('#') && bridge.startsWith('/') && right.includes('/' + bridge.at(-1))) return true;
  for (let index = right.indexOf(rightClose); index >= 0; index = right.indexOf(rightClose, index + 1)) {
    const after = right.slice(index + 1);
    if (after.startsWith(close) || continuesQuery(after)) return true;
  }
  return false;
}

function wrappedEnd(text: string, start: number, end: number, scanEnd: number, closers: string[]) {
  const close = closers[0];
  if (!close) return null;
  const endings = closingCandidates(text, start, end, scanEnd, closers);
  for (const [position, { index, after, paired }] of endings.entries()) {
    const tail = text.slice(after, Math.min(end, after + MAX_VIDEO_URL_LENGTH));
    if ((position < endings.length - 1 || end > scanEnd) &&
        (continuesWrappedAddress(tail, close, paired, text.slice(start, index)) ||
          (close === "'" && /^[a-z]+['(]/i.test(tail)))) continue;
    // A quote still closes the share when a resumed query uses the inner closer as data.
    return paired && position > 0 && closers[1] === "'" ? index + 1 : index;
  }
  return null;
}

function separateNote(before: string, quoted: string, after: string, marked: boolean, attachedField = false) {
  if (newLine.test(before)) return true;
  const note = before.trim();
  const startsWithGap = /^\s/u.test(before);
  if ((!startsWithGap && !sentenceMark.test(note[0] ?? '')) || !/\p{L}/u.test(note)) return false;
  const afterQuote = after.trimStart();
  const last = note.length - 1;
  const closesNote = openingFor.has(note[last]!) && scanWrappers(note).paired.has(last);
  if (attachedField) {
    // A quote followed by URI syntax needs its own introduction, not prose beyond that quote.
    const introduced = exampleIntroduction.test(note) || /^(?:[，。！？；,.!?;]\s*)?备注[:：]$/u.test(note);
    const explained = exampleReference.test(note) && /^[\t\p{Zs}]*表示[\t\p{Zs}]*\p{L}/u.test(after);
    const noteAside = closesNote && /^备注/u.test(note) && (!marked || (
      wrappers.has(afterQuote[0] ?? '') && Array.from(scanWrappers(afterQuote).paired.values()).includes(0)
    ));
    return introduced || explained || noteAside;
  }

  const beginsSentence = /^(?:[。！？；]|[.!?;]\s+)/u.test(note);
  const beginsList = listMark.test(note[0]!);
  const rightBoundary = sentenceMark.test(afterQuote[0] ?? '') || wrappers.has(afterQuote[0] ?? '');
  const followingProse = /^\p{L}/u.test(shareProse(after));
  const spacedProse = startsWithGap && (!closesNote || rightBoundary);
  return /[:：]$/u.test(note) ||
    (/\s$/u.test(before) && (spacedProse || rightBoundary || beginsList || beginsSentence)) ||
    (beginsList && rightBoundary && !continuesQuery(quoted, true)) ||
    (sentenceMark.test(note[0]!) && followingProse) ||
    (beginsSentence && (!marked || rightBoundary)) ||
    (closesNote && (!marked || rightBoundary)) || (!marked && terminalSentenceMark(note) !== null);
}

type QuotedAddressBoundary = { close: number; noteEnd?: number };

function quotedFieldBoundary(text: string, close: number, marked: boolean, paired: ReadonlyMap<number, number>): QuotedAddressBoundary | null {
  const valueClose = text.indexOf('"', close + 1);
  if (valueClose < 0) return { close };
  const enclosingClose = text.indexOf('"', valueClose + 1);
  const beforeValueClose = text.slice(close + 1, valueClose);
  if (enclosingClose < 0) return separateNote(beforeValueClose, '', '', marked) ? { close } : null;

  let noteClose = -1;
  for (const [closer, opener] of paired) {
    if (opener > close && opener < valueClose && closer > enclosingClose) noteClose = closer;
  }
  const noteEnd = Math.max(enclosingClose, noteClose);
  const tail = text.slice(noteEnd + 1);
  const afterValueClose = text.slice(valueClose + 1, enclosingClose);
  const resumed = afterValueClose.trim();
  const adjacent = /^\S+/u.exec(resumed)?.[0] ?? '';
  const resumesField = continuesQuery(adjacent, true) && (adjacent.startsWith('%') || lastUriContinuation(adjacent) >= 0);
  const attachedField = /^\S/u.test(afterValueClose) && resumesField;
  if (noteClose >= 0 || separateNote(beforeValueClose, resumed, tail, marked, attachedField)) return { close, noteEnd };
  if (!resumed) return { close: enclosingClose };
  const hasValue = /\S/u.test(beforeValueClose);
  const inline = /^\S/u.test(afterValueClose) && (!/^\s/u.test(beforeValueClose) || /^[^\p{L}\p{N}]/u.test(adjacent));
  const resumesAddress = (marked && hasValue) || inline || (/[./]/u.test(adjacent) && continuesVideoPath(adjacent)) || resumesField;
  if (resumesAddress) return { close: enclosingClose };
  // A gap followed by its own paired quote can carry ordinary text after a literal empty field.
  return /^\s+$/u.test(beforeValueClose) ? { close, noteEnd } : null;
}

function writtenUriAssignments(text: string) {
  return [...text.matchAll(uriAssignments)].filter(field => {
    if (field[1] !== '&' || !/^[A-Z]$/u.test(field[2]!)) return true;
    let begin = field.index;
    while (/[A-Z]/u.test(text[begin - 1] ?? '')) begin--;
    // A single capital after an ampersand can complete an uppercase word in prose.
    return begin === field.index || /[A-Za-z\d_]/u.test(text[begin - 1] ?? '');
  });
}

function asciiUriAssignment(field: RegExpMatchArray) {
  return /^(?:[A-Za-z\d_.-]|%[\da-fA-F]{2})+$/u.test(field[2]!) && /^[\x21-\x7e]*$/u.test(field[3]!);
}

function adjacentUriToken(token: string) {
  const marker = token.search(/[?&#=%]/u);
  if (marker < 0 || (marker > 0 && !continuesQuery(token, true))) return false;
  const continuation = token.slice(marker);
  // Malformed encodings or assignments can still belong to the untrimmed source URI.
  return /^(?:[%=].|[?&#]=)/u.test(continuation) || lastUriContinuation(continuation) >= 0;
}

function quotedClause(tail: string) {
  const line = /^[^\r\n\u2028\u2029]*/u.exec(tail)![0];
  const closerByOpener = new Map(Array.from(scanWrappers(line).paired, ([close, open]) => [open, close]));
  const parts: string[] = [];
  let from = 0;
  let marked = false;
  let end = 1;
  for (; end < line.length; end++) {
    const character = line[end]!;
    if (/[\s"<>]/u.test(character)) break;
    const closer = closerByOpener.get(end);
    if (closer !== undefined) {
      parts.push(line.slice(from, end));
      from = closer + 1;
      end = closer;
      continue;
    }
    if (/[，。！？；、]/u.test(character) || (!marked && /[:：]/u.test(character))) {
      parts.push(line.slice(from, end));
      return { parts, bounded: true };
    }
    marked ||= /[?&#%]/u.test(character);
  }
  parts.push(line.slice(from, end));
  return { parts, bounded: false };
}

function hasAdjacentQuotedContinuation(tail: string, address = '') {
  if (!/^[，。！？；、：]/u.test(tail)) return adjacentUriToken(/^[^\s"<>]+/u.exec(tail)?.[0] ?? '');
  const { parts, bounded } = quotedClause(tail);
  if (!bounded) return parts.some(adjacentUriToken);

  // Only fields in the visible clause can extend the original address.
  const fields = parts.flatMap(writtenUriAssignments);
  if (fields.length > 1 || fields.some(asciiUriAssignment) ||
      (fields.length > 0 && parts.some(part => /%(?![\da-f]{2})/iu.test(part)))) return true;
  const owner = fields.length > 0 ? parseVideoUrl(address) : null;
  if (!owner || !isDirectVideoAddress(owner)) return false;
  return fields.some(field => {
    // Check each written value in isolation so an existing same-name field cannot mask it.
    const parameter = field[2]! + '=' + field[3]!;
    owner.search = field[1] === '#' ? '' : parameter;
    owner.hash = field[1] === '#' ? parameter : '';
    return hasCompleteFinalVideoParameter(owner) || hasFinalVideoShareToken(owner, 'observed');
  });
}

function noteContinuesAddress(text: string, start: number, paired: ReadonlyMap<number, number>) {
  const lineBreak = text.slice(start).search(/[\r\n\u2028\u2029]/u);
  const limit = lineBreak < 0 ? text.length : start + lineBreak;
  const closerByOpener = new Map(Array.from(paired, ([close, open]) => [open, close]));
  const codeEnds = new Map<number, number>();
  // A CommonMark code span closes at the next backtick run of the same length.
  for (const { 0: run, index } of Array.from(text.slice(start, limit).matchAll(/`+/gu)).reverse()) {
    const opener = start + index;
    const end = codeEnds.get(run.length);
    if (end !== undefined && text[opener - 1] !== '\\') closerByOpener.set(opener, end);
    codeEnds.set(run.length, opener + run.length - 1);
  }

  const visibleRanges: { start: number; end: number }[] = [];
  let from = start;
  for (let index = start; index <= limit; index++) {
    const closer = closerByOpener.get(index);
    if (closer !== undefined && closer < limit) {
      visibleRanges.push({ start: from, end: index });
      // A complete same-level quotation or code span has its own parameter text.
      from = closer + 1;
      index = closer;
      continue;
    }
    if (index !== limit && text[index] !== '"') continue;
    if (/[?&#=%]/u.test(text[start] ?? '') && hasAdjacentQuotedContinuation(text.slice(start, index))) return true;
    if (index < limit) {
      // A possible outer close anchors fields found before later asides or within a spaced value.
      visibleRanges.push({ start: from, end: index });
      for (const range of visibleRanges) {
        const segment = text.slice(range.start, range.end);
        for (const field of segment.matchAll(/(?:^|(?<=[\t\p{Zs}，。！？；、：.!?;`]))[?&#%][^\s"<>]*/gu)) {
          if (hasAdjacentQuotedContinuation(field[0])) return true;
        }
      }
      return false;
    }

    const visible = text.slice(from, index).trimEnd();
    const token = /(?<!\S)\S+$/u.exec(visible);
    if (!token) return false;
    // Without an outer close, only a field attached at the final clause boundary can resume the URI.
    const field = token[0].search(/(?<=[。！？；.!?;])[?&#]/u);
    return (field >= 0 && hasAdjacentQuotedContinuation(token[0].slice(field))) ||
      (token.index === 0 && hasAdjacentQuotedContinuation(token[0]));
  }
  return false;
}

function quotedAddressClose(text: string, start: number, open: number, closers: string[], marked: boolean): number | null | undefined {
  const { paired } = scanWrappers(text);
  let close = -1;
  for (const [closer, opener] of paired) {
    if (opener !== open) continue;
    close = closer;
    break;
  }
  if (close < 0) {
    // Soft marks inside a literal URI can be unpaired. Match the open wrappers outside the URI.
    const ending = closingCandidates(text, start, text.length, text.length, closers)[0];
    if (!ending) return undefined;
    close = ending.after - 1;
  }

  const boundary = uriFieldBeforeClose.test(text.slice(start, close)) ? quotedFieldBoundary(text, close, marked, paired) : { close };
  if (!boundary) return null;
  // The first candidate can have an attached field even when there is no later quote.
  if (hasAdjacentQuotedContinuation(text.slice(close + 1), text.slice(start, close))) return null;
  if (boundary.noteEnd !== undefined) {
    if (noteContinuesAddress(text, boundary.noteEnd + 1, paired)) return null;
  } else if (boundary.close !== close && hasAdjacentQuotedContinuation(text.slice(boundary.close + 1))) {
    return null;
  }
  return boundary.close;
}

function fieldOwnership(raw: string, closerByOpener: ReadonlyMap<number, number>) {
  const owner = new Uint16Array(raw.length);
  const wrappedValue = new Uint8Array(raw.length);
  let fieldStart = -1;
  let valueStart = -1;
  let close = -1;
  const firstField = raw.search(/[?#]/u);
  for (let index = firstField; index >= 0 && index < raw.length; index++) {
    if (index <= close) {
      owner[index] = valueStart + 1;
      wrappedValue[index] = 1;
      continue;
    }
    const character = raw[index]!;
    if (index === firstField || /[&#]/u.test(character)) {
      fieldStart = index + 1;
      valueStart = -1;
    } else if (character !== '｜' && listMark.test(character)) {
      valueStart = -1;
    } else if (character === '=' && fieldStart >= 0) {
      valueStart = index > fieldStart ? index + 1 : -1;
      fieldStart = -1;
    }
    if (valueStart >= 0) {
      close = closerByOpener.get(index) ?? -1;
      owner[index] = valueStart + 1;
      if (close >= index) wrappedValue[index] = 1;
    }
  }
  return { owner, wrappedValue };
}

function independentAddress(
  raw: string, wrapperClose: string | null, range: Exclude<ShareRange, { kind: 'ambiguous' }>, explicit: boolean,
  literal: boolean, labels: ReturnType<typeof consumeAddressLabels>, entireInput: boolean,
) {
  const { context: firstLabel, ordinal: firstOrdinal } = labels;
  const hardWrapper = range.kind === 'literal';
  const explicitAddress = literal || (explicit && hardWrapper);
  const { paired } = scanWrappers(raw);
  const closerByOpener = new Map(Array.from(paired, ([close, open]) => [open, close]));
  const { owner, wrappedValue } = fieldOwnership(raw, closerByOpener);
  let previous = 0;
  let opaqueOwner = -1;
  let opaqueProtocol = '';
  let dataSeparator = -1;
  for (const { index, 0: scheme } of raw.matchAll(candidateAddresses)) {
    const from = previous;
    previous = index + scheme.length;
    if (index === 0) continue;
    if (owner[index] === index + 1 && startsOpaqueAddress.test(raw.slice(index))) {
      opaqueOwner = index + 1;
      opaqueProtocol = scheme.toLowerCase();
      dataSeparator = opaqueProtocol === 'data:' ? raw.indexOf(',', previous) : -1;
      continue;
    }
    const inOpaqueValue = owner[index] === opaqueOwner;
    const wrappedItem = !literal && wrappedListBridge.exec(raw.slice(from, index));
    const foundWrapper = wrappedItem ? from + wrappedItem.index : -1;
    const label = labeledBoundary(raw, from, index, closerByOpener, firstLabel, firstOrdinal);
    const separator = raw[index - 1]!;
    const closedLeft = foundWrapper >= 0 && !paired.has(foundWrapper);
    const boundary = closedLeft ? foundWrapper
      : label?.index ?? (listMark.test(separator) ? index - 1 : null);
    if (boundary !== null) {
      const boundaryMark = raw[boundary]!;
      const listLabel = label?.index === boundary ? label : null;
      const asciiListSeparator = /[,;]/u.test(boundaryMark);
      const valueStart = owner[index]! - 1;
      const valueClose = closerByOpener.get(valueStart);
      if (valueClose !== undefined && boundary >= valueStart && index < valueClose &&
          (valueClose === raw.length - 1 || continuesQuery(raw.slice(valueClose + 1), true))) continue;
      const alternateLabel = listLabel && alternateAddressLabel.test(raw.slice(boundary + 1, index));
      const pairedLabels = firstLabel && alternateLabel;
      // Adjacent wrapped addresses can both belong to the same URI field.
      if (asciiListSeparator && listLabel && !listLabel.marker && !pairedLabels && paired.has(boundary - 1) &&
          owner[index] && owner[index] === owner[boundary - 1]) continue;
      // Parentheses and apostrophes also occur inside URI values.
      const ownWrapper = listLabel?.wrapper && !/[(']/u.test(listLabel.wrapper);
      const labeledOrWrappedItem = listLabel && (hardWrapper
        ? listMark.test(boundaryMark) && listLabel.marker === ':' && listLabel.wrapper
        : listMark.test(boundaryMark) || (asciiListSeparator && (pairedLabels || ownWrapper) && !literal));
      // The comma before a data URI payload always belongs to the field.
      // A raw slash cannot be part of a mailto header value (RFC 6068).
      const opaqueListItem = inOpaqueValue && !hardWrapper && !literal && boundary > dataSeparator &&
        asciiListSeparator && listLabel &&
        (pairedLabels || (wrapperClose && (opaqueProtocol === 'data:' ? ownWrapper : listLabel.wrapper || listLabel.marker === ':')) ||
          (opaqueProtocol === 'mailto:' && listLabel.marker === ':' && scheme.endsWith('://') &&
            raw.slice(opaqueOwner - 1, boundary).includes('?')));
      if (inOpaqueValue && !closedLeft && !opaqueListItem) continue;
      const left = raw.slice(0, boundary);
      const first = parseVideoUrl(left);
      if (!first) continue;
      const complete = hasCompleteFinalVideoParameter(first) || hasFinalVideoShareToken(first);
      if (listLabel?.slash && !complete && wrappedValue[index] && owner[index] === owner[boundary]) {
        let fieldEnd = -1;
        // A value may have text before the enclosing group or before the nested address's wrapper.
        for (const [closer, opener] of paired) {
          if (opener >= valueStart && opener < index && index < closer && owner[opener] === owner[index] &&
              (opener <= boundary || (firstLabel !== 'list' && listLabel.slash !== 'numbered' && raw[opener] === listLabel.wrapper))) fieldEnd = Math.max(fieldEnd, closer);
        }
        if (fieldEnd >= 0 && startsUriContinuation(raw.slice(fieldEnd + 1), raw.slice(0, fieldEnd + 1))) continue;
      }
      if (listLabel?.slash === 'labeled' && boundaryMark === '/' && firstLabel !== 'list' &&
          valueStart >= 0 && owner[index] === owner[boundary] && !listLabel.wrapper &&
          /^[A-Za-z\d._~%/-]+$/u.test(raw.slice(valueStart, boundary)) &&
          /^[A-Za-z\d._~%-]+:$/u.test(raw.slice(boundary + 1, index))) {
        if ((hardWrapper || entireInput) && parseVideoUrl(raw.slice(index))) continue;
        const delimiter = raw.slice(index + scheme.length).search(/[?&#]/u);
        const at = index + scheme.length + delimiter;
        // Only a field after the nested path can resume the original URI.
        if (delimiter >= 0 && raw[at] === '&' && parseVideoUrl(raw.slice(index, at)) &&
            startsUriContinuation(raw.slice(at), raw.slice(0, at))) continue;
      }
      if (listLabel?.slash === 'labeled' || listLabel?.slash === 'numbered') {
        const expectedClose = range.kind === 'narrative' ? range.closers[0] : undefined;
        const closedFirst = left.at(-1) === expectedClose && !paired.has(boundary - 1);
        const firstAddress = closedFirst ? parseVideoUrl(left.slice(0, -1)) : first;
        if (!firstAddress || !isDirectVideoAddress(firstAddress)) continue;
      }
      const dividerValueClose = closerByOpener.get(index - 1);
      if (boundaryMark === '｜' && !complete && firstLabel !== 'list' && !pairedLabels && wrappedValue[index] &&
          owner[index] === owner[boundary] && dividerValueClose !== undefined &&
          ((hardWrapper && dividerValueClose === raw.length - 1) || continuesQuery(raw.slice(dividerValueClose + 1), true))) continue;
      const labelClose = closerByOpener.get(boundary);
      const enclosedLabel = labelClose !== undefined && index < labelClose;
      const declaredAlternate = !hardWrapper && firstLabel === 'list' && alternateLabel;
      // A wrapper can be part of a literal field value, including after an unwrapped prefix.
      if (enclosedLabel && !complete && !declaredAlternate && wrappedValue[index] && owner[index] === owner[boundary] &&
          /[(['"]/u.test(boundaryMark) && (continuesQuery(raw.slice(labelClose + 1), true) ||
            (labelClose === raw.length - 1 && !(pairedLabels || (alternateLabel && !literal && !hardWrapper))))) continue;
      if (enclosedLabel && !hardWrapper && (!literal || complete)) return true;
      const afterKnownField = complete && !literal && !hardWrapper && listLabel &&
        ((listLabel.marker && (asciiListSeparator || boundaryMark === '：' || enclosedLabel)) ||
          (firstLabel && asciiListSeparator && listLabel.wrapper));
      const declaredListItem = firstLabel === 'list' && (listMark.test(boundaryMark) || asciiListSeparator);
      const separateListItem = labeledOrWrappedItem || afterKnownField || declaredListItem || listLabel?.slash;
      const resumesField = wrapperClose && /^[^?#&]*&[^?&#=]+=/u.test(raw.slice(index));
      if (!complete && asciiListSeparator && !closedLeft && resumesField) {
        const nextField = raw.indexOf('&', index);
        if (raw[nextField - 1] === wrapperClose && !paired.has(nextField - 1)) continue;
      }
      if (opaqueListItem) return true;
      if (wrappedValue[index] && !closedLeft && !complete && !separateListItem) continue;
      if (listLabel?.marker === '=' && !declaredListItem && !listLabel.slash && (literal || hardWrapper || !separateListItem)) continue;
      if (listLabel && asciiListSeparator && !listLabel.marker && !separateListItem) continue;
      if (literal && listLabel && !listLabel.marker && !listLabel.wrapper) continue;
      // A nested address without a query of its own can be followed by the first URI's field.
      if (resumesField && !separateListItem && !complete && /[?&#][^?&#=]+=[^?&#]*$/u.test(left)) continue;
      return true;
    }
    if (inOpaqueValue || wrappedValue[index] || (owner[index] && separator === '：')) continue;
    if (!explicitAddress && !wrapperClose && !/[=/#?,;:]/u.test(separator)) return true;
    if ((explicitAddress && firstLabel !== 'list') || (separator !== ';' && separator !== ',')) continue;
    const beforeRaw = raw.slice(0, index - 1);
    if (/[?&#=]$/u.test(beforeRaw)) continue;
    const before = parseVideoUrl(beforeRaw);
    if (before && (firstLabel === 'list' || !/[?#]/u.test(beforeRaw) ||
      (isDirectVideoAddress(before) && (hasCompleteFinalVideoParameter(before) || hasFinalVideoShareToken(before))))) return true;
  }
  return false;
}

function addressEndBeforeProse(text: string, start: number, end: number, scanEnd: number, mode: 'clipboard' | 'explicit', wrapped: boolean) {
  const token = text.slice(start, scanEnd);
  const followingText = text.slice(end).trimStart();
  const lastDelimiter = Math.max(...Array.from('?&#=', delimiter => token.lastIndexOf(delimiter)));
  const tail = token.slice(lastDelimiter + 1);
  const firstMark = tail.search(listMark);
  const lastContinuation = lastUriContinuation(token, followingText);

  if (!wrapped) {
    // A label outside the address can own its same-line explanation past lexical whitespace.
    const proseLabel = /[。！？][\p{L}\p{M}\p{N}_-]{1,16}[:：]/u;
    const labeled = proseLabel.exec(token);
    let labelBarrier = labeled?.index ?? -1;
    let proseStart = -1;
    let prose = '';
    if (labeled) {
      const noteStart = labeled.index + labeled[0].length;
      const note = /^(?:[^\r\n\u2028\u2029"'“”‘’「」『』《》〈〉<>`]|(?<=[\p{Script=Latin}\d])['’])*/u.exec(text.slice(start + noteStart))![0];
      let lastWritten = Math.max(note.lastIndexOf('#'), writtenUriAssignments(note).at(-1)?.index ?? -1);
      for (const flag of note.matchAll(uriFields)) {
        if (!flag[2] && /^[\w.%~-]+(?=$|[，。！？；、：])/u.test(flag[1]!)) lastWritten = Math.max(flag.index, lastWritten);
      }
      if (lastWritten < 0) {
        proseStart = labeled.index;
        prose = note;
      } else {
        labelBarrier = noteStart + lastWritten;
        // A label inside a URI value cannot own the later address fields or a subsequent note.
        const later = proseLabel.exec(note.slice(lastWritten + 1));
        if (later) {
          const at = lastWritten + 1 + later.index;
          if (noteStart + at < token.length) {
            proseStart = noteStart + at;
            prose = note.slice(at + later[0].length);
          }
        }
      }
    }
    if (proseStart < 0 && token.includes('?')) {
      // A question in the prose can look like a flag. Keep written fields and fragments as URI evidence.
      let lastWritten = token.lastIndexOf('#');
      for (const field of token.matchAll(uriFields)) {
        if (field[2] || /^[\w.%~-]+(?=$|[，。！？；、：])/u.test(field[1]!)) lastWritten = Math.max(lastWritten, field.index);
      }
      const mark = /[。！？]/u.exec(token.slice(lastWritten + 1));
      const index = mark ? lastWritten + 1 + mark.index : -1;
      if (index > labelBarrier && index < lastContinuation && token.indexOf('?', index + 1) >= 0) {
        proseStart = index;
        prose = token.slice(index + 1);
      }
    }
    if (proseStart >= 0 && !percentEscapeShape.test(prose) &&
        prose.split(/[:：?。！？]/u).some(clause => sharePrompt.test(shareProse(clause)))) {
      const raw = token.slice(0, proseStart);
      const before = parseVideoUrl(raw);
      if (before && isDirectVideoAddress(before)) {
        const lastField = [...raw.matchAll(uriAssignments)].at(-1);
        const completeAssignment = lastField && lastField.index + lastField[0].length === raw.length && asciiUriAssignment(lastField);
        if (!/[?#]/u.test(raw) || completeAssignment ||
            hasCompleteFinalVideoParameter(before) || hasFinalVideoShareToken(before, 'observed')) {
          return { end: start + proseStart, url: before };
        }
      }
    }
  }

  const candidates = new Set<number>();
  if (firstMark >= 0) candidates.add(lastDelimiter + 1 + firstMark);
  for (const lead of token.matchAll(proseDecorations)) {
    const mark = lead[0].search(sentenceMark);
    if (mark < 0 || !sharePrompt.test(token.slice(lead.index + lead[0].length))) continue;
    const index = lead.index + mark;
    if (token[index] === '?' || index <= lastContinuation) continue;
    candidates.add(index);
    break;
  }
  const terminal = terminalSentenceMark(token);
  if (scanEnd === end && terminal !== null) candidates.add(terminal);

  for (const index of [...candidates].sort((left, right) => left - right)) {
    const suffix = token.slice(index + 1);
    const attachedPrompt = sharePrompt.test(shareProse(suffix));
    if (!listMark.test(token[index]!) && !attachedPrompt && (scanEnd < end || (start === 0 && end === text.length))) continue;
    const raw = token.slice(0, index);
    // URL may hide a written empty query, fragment or field separator.
    if (/[?&#=]$/u.test(raw)) continue;
    const before = parseVideoUrl(raw);
    if (!before) continue;
    const direct = isDirectVideoAddress(before);
    const endsAtSentence = !suffix || index === terminal;
    const separatedPrompt = endsAtSentence && end < text.length && sharePrompt.test(shareProse(followingText));
    const instruction = separatedPrompt || attachedPrompt;
    const confirmedPrompt = hasConfirmedPlaybackPrompt(suffix, before) ||
      (endsAtSentence && end < text.length && hasConfirmedPlaybackPrompt(followingText, before));
    if (wrapped && !instruction && !confirmedPrompt) continue;
    if (!/[?#]/u.test(raw) && (direct || separatedPrompt || attachedPrompt) &&
        !continuesVideoPath(token.slice(index))) return { end: start + index, url: direct ? before : null };
    if (!direct) continue;
    if (hasCompleteFinalVideoParameter(before)) return { end: start + index, url: before };
    const mark = token[index]!;
    const endsSentence = scanEnd === end && (/[。！？]/u.test(mark) ||
      (endsAtSentence && (start > 0 || followingText) && /[.!?]/u.test(mark)));
    const format = confirmedPrompt ? 'recognizedWithPrompt' : instruction ? 'recognized' : 'observed';
    if ((confirmedPrompt || instruction || endsSentence) && hasFinalVideoShareToken(before, format)) {
      return { end: start + index, url: before };
    }
    // A section label can contain the same punctuation as an attached share prompt.
    if (!wrapped && mode === 'clipboard' && before.hash && (separatedPrompt || (start > 0 && attachedPrompt))) return null;
  }
  return { end, url: null };
}

function attachedShareNote(text: string, start: number, addressEnd: number) {
  const raw = text.slice(start, start + MAX_VIDEO_URL_LENGTH);
  const closerByOpener = new Map(Array.from(scanWrappers(raw).paired, ([close, open]) => [open, close]));
  for (const [open, close] of closerByOpener) {
    if (start + open >= addressEnd) continue;
    const before = raw.slice(0, open);
    if (/[?&#=]$/u.test(before)) continue;
    const url = parseVideoUrl(before);
    const plainPath = !/[?#]/u.test(before);
    if (!url || !isDirectVideoAddress(url)) continue;
    const complete = plainPath || hasCompleteFinalVideoParameter(url) || hasFinalVideoShareToken(url, 'observed');

    let noteClose = close;
    for (let nextClose = closerByOpener.get(noteClose + 1); nextClose !== undefined; nextClose = closerByOpener.get(noteClose + 1)) {
      noteClose = nextClose;
    }
    let after = noteClose + 1;
    while (openingFor.has(raw[after] ?? '')) after++;
    const tail = raw.slice(after);
    const note = raw.slice(open + 1, noteClose);
    if (continuesQuery(tail, true)) {
      // A URI continuation beyond whitespace inside the note cannot be retained as one URL.
      if (addressEnd <= start + noteClose && /\s/u.test(note)) return null;
      continue;
    }
    if (!/\p{L}/u.test(note) || /[?&#][^\s?&#=]+=/u.test(note) ||
        addressScheme.test(note) || separateOpaqueAddress.test(note)) continue;
    if (plainPath && /^[\x21-\x7e]+$/u.test(raw.slice(open, noteClose + 1))) continue;
    const prose = shareProse(tail);
    if (!complete && (addressEnd > start + noteClose || !/\s/u.test(note))) continue;
    if (after === noteClose + 1 && tail) {
      if (plainPath && continuesVideoPath(tail)) continue;
      if (!/^\s/u.test(tail) && !sentenceMark.test(tail[0]!) && !/^\p{L}/u.test(prose)) continue;
    }
    return { end: start + open, url };
  }
  return undefined;
}

type ShareRange = { kind: 'literal'; end: number; close: string } |
  { kind: 'narrative'; end: number; closers: string[] } | { kind: 'ambiguous' };

function shareRange(text: string, start: number, prefix: string, openWrappers: ReturnType<typeof scanWrappers>['openWrappers']): ShareRange {
  const closers = openWrappers.map(scope => scope.close);
  let innerOpen = start;
  let directlyWrapped = true;
  const hasAngle = closers.includes('>');
  const scopeLayer = openWrappers.findIndex(({ close, open }) => {
    directlyWrapped &&= !/\S/u.test(prefix.slice(open + 1, innerOpen));
    innerOpen = open;
    return close === '>' || (close === '"' && (directlyWrapped || !hasAngle));
  });
  const scope = openWrappers[scopeLayer];
  if (!scope) return { kind: 'narrative', end: text.length, closers };
  const marked = scope.close === '"' && /=\s*$/u.test(prefix.slice(0, scope.open));
  const scopeClose = scope.close === '>' ? text.indexOf('>', start)
    : quotedAddressClose(text, start, scope.open, closers.slice(0, scopeLayer + 1), marked);
  if (scopeClose === null) return { kind: 'ambiguous' };
  if (scopeClose === undefined || scopeClose < 0) {
    return marked ? { kind: 'ambiguous' } : { kind: 'narrative', end: text.length, closers };
  }

  let bounded = text.slice(start, scopeClose).trimEnd();
  for (let layer = scopeLayer - 1; layer >= 0 && bounded.endsWith(closers[layer]!); layer--) {
    bounded = bounded.slice(0, -1).trimEnd();
  }
  const gap = bounded.search(/\s/u);
  if (scope.close === '>' || (directlyWrapped && (marked || gap < 0))) {
    return { kind: 'literal', end: start + bounded.length, close: scope.close };
  }
  if (directlyWrapped) {
    const beforeGap = bounded.slice(0, gap);
    if (beforeGap.includes('"') || startsUriContinuation(bounded.slice(gap), beforeGap)) {
      return { kind: 'literal', end: start + bounded.length, close: scope.close };
    }
  }
  return { kind: 'narrative', end: scopeClose, closers: closers.slice(0, scopeLayer) };
}

function narrativeAddress(text: string, start: number, range: Extract<ShareRange, { kind: 'narrative' }>, mode: 'clipboard' | 'explicit') {
  const scoped = text.slice(0, range.end);
  const whitespace = scoped.slice(start).search(/\s/u);
  const end = whitespace < 0 ? scoped.length : start + whitespace;
  const scanEnd = Math.min(end, start + MAX_VIDEO_URL_LENGTH);
  const exact = start === 0 && end === text.length && end === scanEnd;
  if (exact && mode === 'explicit') {
    const url = parseVideoUrl(text);
    if (url) return { end, close: null, exact: true, url };
  }

  const wrapped = wrappedEnd(scoped, start, end, scanEnd, range.closers);
  const close = wrapped === null ? null : range.closers[0]!;
  const rangeEnd = wrapped ?? end;
  const candidate = addressEndBeforeProse(scoped, start, rangeEnd, Math.min(rangeEnd, start + MAX_VIDEO_URL_LENGTH), mode, wrapped !== null);
  if (!candidate) return null;
  if (candidate.url) return { ...candidate, close, exact: false };
  const note = attachedShareNote(scoped, start, candidate.end);
  if (note === null) return null;
  return { end: note?.end ?? candidate.end, close, exact: false, url: note?.url ?? null };
}

export function extractVideoShare(input: string, mode: 'clipboard' | 'explicit' = 'clipboard') {
  const text = input.trim();
  const scheme = addressScheme.exec(text);
  if (!scheme || !protocol.test(scheme[0])) return null;
  const start = scheme.index;
  if (/[\p{Script=Latin}\p{N}_]/u.test(text[start - 1] ?? '')) return null;
  const prefix = text.slice(0, start);
  const labels = consumeAddressLabels(prefix);
  if (!labels.ownershipBroken && scanWrappers(prefix.slice(0, labels.before), true).addressOwned) return null;
  if (separateOpaqueAddress.test(prefix)) return null;
  const range = shareRange(text, start, prefix, scanWrappers(prefix).openWrappers);
  if (range.kind === 'ambiguous') return null;
  const chosen = range.kind === 'literal'
    ? { end: range.end, close: range.close, exact: false, url: null }
    : narrativeAddress(text, start, range, mode);
  if (!chosen) return null;
  const originalUrl = text.slice(start, chosen.end);
  const url = chosen.url ?? parseVideoUrl(originalUrl);
  if (!url) return null;
  const suffix = text.slice(chosen.end);
  if (addressScheme.test(suffix) || separateOpaqueAddress.test(suffix)) return null;
  const entireInput = start === 0 && chosen.end === text.length;
  if (independentAddress(originalUrl, chosen.close, range, mode === 'explicit', chosen.exact, labels, entireInput)) return null;
  if (labels.ownerBrand) {
    const label = labels.ownerBrand.toLowerCase();
    const expected = label === 'youtube' ? 'YouTube'
      : label === 'bilibili' ? '哔哩哔哩' : label === 'douyin' ? '抖音' : label;
    if (videoLinkSite(url) !== expected) return null;
  }
  return { originalUrl, url };
}
