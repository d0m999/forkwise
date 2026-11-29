import {
  hasCompleteFinalVideoParameter, hasFinalYouTubeShareToken, isDirectVideoAddress, MAX_VIDEO_URL_LENGTH, parseVideoUrl,
} from '../../backend/src/mapping/video-link';

const wrappers = new Map([
  ['(', ')'], ['[', ']'], ['（', '）'], ['【', '】'], ['<', '>'], ['「', '」'],
  ['『', '』'], ['《', '》'], ['〈', '〉'], ['“', '”'], ['‘', '’'], ['"', '"'], ["'", "'"],
]);
const openingFor = new Map(Array.from(wrappers, ([open, close]) => [close, open]));
const protocol = /https?:\/\//i;
const addressScheme = /(^|[^a-z\d+.-])([a-z][a-z\d+.-]*:\/\/|(?:view-source|blob|data|file|mailto|urn):)/i;
const proseMark = /[，。！？；、]/u;
const queryTail = /^(?:[?&#=%]|[\w./-][\w./~!$'+,;:()\[\]-]*(?=[?&#=]))/u;
const listSeparator = /[/,;!?.，；、。！？]/u;
const wrappedListBridge = /([)）\]】>」』》〉”’"'])([,;，。！？；、]|\/(?=[\p{L}\p{N}]))[\p{L}\p{M}\p{N} ._:-：]*[(（[【<「『“‘"']+[\p{L}\p{M}\p{N} ._:-：]*$/u;
const sharePrompt = /^(?:(?:然后|再|请|快来|接着)[:：]?)?(?:点击|点此|打开|查看|观看|播放)/u;

function openWrappers(prefix: string, paired?: Set<number>) {
  const closers: string[] = [];
  for (let index = 0; index < prefix.length; index++) {
    const character = prefix[index]!;
    if (character === "'" && /[\p{Script=Latin}\d]/u.test(prefix[index - 1] ?? '') &&
        closers.at(-1) !== "'") continue;
    if (closers.at(-1) === character) {
      closers.pop();
      paired?.add(index);
    } else {
      const closer = wrappers.get(character);
      if (closer) closers.push(closer);
    }
  }
  return closers.reverse();
}

function labeledBoundary(raw: string, from: number, end: number) {
  let cursor = end - 1;
  while (cursor >= from && (wrappers.has(raw[cursor]!) || /\s/u.test(raw[cursor]!))) cursor--;
  if (raw[cursor] !== ':' && raw[cursor] !== '：') return null;
  let hasLabel = false;
  const groups: string[] = [];
  for (cursor--; cursor >= from; cursor--) {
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
      hasLabel ||= /[\p{L}\p{N}]/u.test(character);
      continue;
    }
    if (listSeparator.test(character) || wrappers.has(character)) return hasLabel ? cursor : null;
    if (!/[\p{L}\p{N}\p{M}_ -]/u.test(character)) return null;
    hasLabel ||= /[\p{L}\p{N}]/u.test(character);
  }
  return null;
}

// A raw closer can precede more of the URI, including an enclosed value with its own URL.
function continuesWrappedAddress(tail: string, close: string, paired: boolean, address: string) {
  if (tail.startsWith(close) || /^[?&#=%]/u.test(tail)) return true;
  const next = tail.search(protocol);
  if (next < 0) {
    if (queryTail.test(tail)) return true;
    if (!/^\p{Script=Han}[^?&#=]*&[^=]+=/u.test(tail)) return false;
    const full = parseVideoUrl(address + close + tail.slice(0, tail.lastIndexOf(close)));
    return !!full && hasCompleteFinalVideoParameter(full);
  }
  if (next === 0 && (address.includes('#') || (close === "'" && address.endsWith('=')))) return true;
  const bridge = tail.slice(0, next);
  const rightClose = wrappers.get(bridge.at(-1) ?? '');
  if (!rightClose) return queryTail.test(tail);
  const openers = bridge.replace(/^\/(?:[\w.-]+\/)*/, '');
  if (!paired && !Array.from(openers).every(character => wrappers.has(character))) return false;
  if (!paired && bridge === '/' + bridge.at(-1)) {
    const left = parseVideoUrl(address);
    if (left && ((!left.search && !left.hash) || hasCompleteFinalVideoParameter(left) || hasFinalYouTubeShareToken(left))) return false;
  }
  const right = tail.slice(next);
  if (address.includes('#') && bridge.startsWith('/') && right.includes('/' + bridge.at(-1))) return true;
  for (let index = right.indexOf(rightClose); index >= 0; index = right.indexOf(rightClose, index + 1)) {
    const after = right.slice(index + 1);
    if (after.startsWith(close) || queryTail.test(after)) return true;
  }
  return false;
}

function closingCandidates(text: string, start: number, end: number, scanEnd: number, closers: string[]) {
  const positions: number[] = [];
  const pairedClosers = new Set<number>();
  const close = closers[0];
  const open = openingFor.get(close!);
  let depth = 0;
  for (let index = start; index < text.length; index++) {
    const character = text[index]!;
    if (!/\s/u.test(character)) positions.push(index);
    if (index > scanEnd || open === close) continue;
    if (character === open) depth++;
    if (character === close && depth > 0) {
      depth--;
      pairedClosers.add(index);
    }
  }

  // The prefix table finds overlapping closing stacks without rescanning long runs.
  const prefix = new Uint32Array(closers.length);
  for (let index = 1, length = 0; index < closers.length; index++) {
    while (length > 0 && closers[index] !== closers[length]) length = prefix[length - 1]!;
    if (closers[index] === closers[length]) length++;
    prefix[index] = length;
  }
  const endings: { index: number; after: number; paired: boolean }[] = [];
  for (let offset = 0, length = 0; offset < positions.length; offset++) {
    const position = positions[offset]!;
    const character = text[position];
    while (length > 0 && character !== closers[length]) length = prefix[length - 1]!;
    if (character === closers[length]) length++;
    if (length !== closers.length) continue;
    const first = offset + 1 - length;
    const rawIndex = positions[first]!;
    const previous = positions[first - 1] ?? 0;
    const index = rawIndex > end && previous < end ? end : rawIndex;
    if (index > scanEnd) break;
    endings.push({ index, after: position + 1, paired: pairedClosers.has(rawIndex) });
    length = prefix[length - 1]!;
  }
  return endings;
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

function independentAddress(raw: string, wrapped: boolean, explicitAddress: boolean) {
  const paired = new Set<number>();
  if (wrapped) openWrappers(raw, paired);
  let previous = 0;
  for (const { index, 0: scheme } of raw.matchAll(/https?:\/\//gi)) {
    const from = previous;
    previous = index + scheme.length;
    if (index === 0) continue;
    const right = raw.slice(index);
    const wrappedItem = wrapped && wrappedListBridge.exec(raw.slice(from, index));
    if (wrappedItem) {
      const boundary = from + wrappedItem.index;
      if (!paired.has(boundary) && parseVideoUrl(raw.slice(0, boundary))) return true;
    }
    const label = labeledBoundary(raw, from, index);
    if (label !== null && parseVideoUrl(raw.slice(0, label))) {
      // An ASCII semicolon can occur in a query value that continues after a nested address.
      if (wrapped && raw[label] === ';' && raw.slice(0, label).includes('?') &&
          !/^[^?#)）&]+[?#]/u.test(right) && /(?:[)）]&|&t=)[^\s]*/u.test(right)) continue;
      return true;
    }
    const separator = raw[index - 1]!;
    if (proseMark.test(separator)) return true;
    if (explicitAddress || (separator !== ';' && separator !== ',')) continue;
    const before = parseVideoUrl(raw.slice(0, index - 1));
    if (before && !before.hash && (!before.search ||
      (isDirectVideoAddress(before) && (hasCompleteFinalVideoParameter(before) || hasFinalYouTubeShareToken(before))))) return true;
  }
  return false;
}

function bareEnd(text: string, start: number, end: number, scanEnd: number, mode: 'clipboard' | 'explicit') {
  const token = text.slice(start, scanEnd);
  const followingText = text.slice(end).trimStart();
  for (const { index } of token.matchAll(/[，。！？；、]|[.!?]$/gu)) {
    const suffix = token.slice(index + 1);
    // Keep punctuation in a URI that visibly continues with another field.
    if (/[?&#=]/u.test(suffix)) continue;
    const prosePunctuation = proseMark.test(token[index]!);
    if (!prosePunctuation && (scanEnd < end || (start === 0 && end === text.length))) continue;
    const raw = token.slice(0, index);
    const before = parseVideoUrl(raw);
    if (!before) continue;
    const direct = isDirectVideoAddress(before);
    const prompt = suffix || followingText;
    const followedByPrompt = start > 0 && prosePunctuation && sharePrompt.test(prompt);
    if (!before.search && !before.hash && (direct || followedByPrompt)) return start + index;
    if (!direct) continue;
    const shareTokenWithInstruction = followedByPrompt && /\p{Script=Han}{3}/u.test(prompt) && hasFinalYouTubeShareToken(before);
    if (hasCompleteFinalVideoParameter(before) || shareTokenWithInstruction) return start + index;
    // A section label can contain the same punctuation as an attached share prompt.
    if (mode === 'clipboard' && before.hash && followedByPrompt) return null;
  }
  return end;
}

export function extractVideoShare(input: string, mode: 'clipboard' | 'explicit' = 'clipboard') {
  const text = input.trim();
  const scheme = addressScheme.exec(text);
  if (!scheme || !protocol.test(scheme[2]!)) return null;
  const start = scheme.index + scheme[1]!.length;
  if (/[\p{Script=Latin}\p{N}_]/u.test(text[start - 1] ?? '')) return null;

  const whitespace = text.slice(start).search(/\s/u);
  const end = whitespace < 0 ? text.length : start + whitespace;
  const scanEnd = Math.min(end, start + MAX_VIDEO_URL_LENGTH);
  const closers = openWrappers(text.slice(0, start));
  const wrapped = wrappedEnd(text, start, end, scanEnd, closers);
  const addressEnd = wrapped ?? bareEnd(text, start, end, scanEnd, mode);
  if (addressEnd === null) return null;
  const exact = start === 0 && end === text.length && end === scanEnd;
  const explicitAddress = mode === 'explicit' && (exact || (wrapped !== null && closers[0] === '>'));
  const wholeUrl = exact && mode === 'explicit' ? parseVideoUrl(text) : null;
  const chosenEnd = wholeUrl ? end : addressEnd;
  if (chosenEnd - start > MAX_VIDEO_URL_LENGTH || addressScheme.test(text.slice(chosenEnd))) return null;
  const originalUrl = text.slice(start, chosenEnd);
  if (independentAddress(originalUrl, wrapped !== null, explicitAddress)) return null;
  const url = wholeUrl ?? parseVideoUrl(originalUrl);
  if (!url) return null;
  // Without an outer boundary, an attached protocol needs visible URI syntax.
  if (!wholeUrl && wrapped === null && Array.from(originalUrl.matchAll(/https?:\/\//gi)).some(({ index }) =>
    index !== 0 && !/[=/#?,;:]/u.test(originalUrl[index - 1] ?? ''))) return null;
  return { originalUrl, url };
}
