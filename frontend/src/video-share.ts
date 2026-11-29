import {
  hasCompleteFinalVideoParameter, hasFinalYouTubeShareToken, isDirectVideoAddress, MAX_VIDEO_URL_LENGTH, parseVideoUrl,
} from '../../backend/src/mapping/video-link';

const wrappers = new Map([
  ['(', ')'], ['[', ']'], ['（', '）'], ['［', '］'], ['【', '】'], ['<', '>'], ['「', '」'],
  ['『', '』'], ['《', '》'], ['〈', '〉'], ['“', '”'], ['‘', '’'], ['"', '"'], ["'", "'"],
]);
const openingFor = new Map(Array.from(wrappers, ([open, close]) => [close, open]));
const protocol = /https?:\/\//i;
const addressScheme = /(^|[^a-z\d+.-])([a-z][a-z\d+.-]*:\/\/)/i;
const listMark = /[，。！？；、]/u;
const sentenceMark = /[,:;.!?，。！？；、：]/u;
const queryTail = /^(?:[?&#=%]|[\w./-][\w./~!$'+,;:()\[\]-]*(?=[?&#=]))/u;
const listSeparator = /[/,;!?.，；、。！？]/u;
const wrappedListBridge = /([)）\]］】>」』》〉”’"'])([,;，。！？；、]|\/(?=[\p{L}\p{N}]))[\p{L}\p{M}\p{N} ._:-：]*[(（[［【<「『“‘"']+[\p{L}\p{M}\p{N} ._:-：]*$/u;
const sharePrompt = /^(?:(?:然后|再|请|快来|接着)[:：]?)?(?:点击|点此|打开|查看|观看|播放)/u;
const promptMark = new RegExp(sentenceMark.source + '(?=' + sharePrompt.source.slice(1) + ')', 'u');

function scanWrappers(text: string, lookForOwners = false) {
  const schemes = lookForOwners
    ? new Set(Array.from(text.matchAll(/(?:^|[^a-z\d+.-])[a-z][a-z\d+.-]*:/gi), match => match.index + match[0].length - 1))
    : undefined;
  const scopes = [{ close: '', open: -1, owner: -1 }];
  const paired = new Map<number, number>();
  let boundary = -1;
  for (let index = 0; index < text.length; index++) {
    const character = text[index]!;
    // Whitespace and hard delimiters end a raw URI without ending an open label.
    if (schemes?.size && /[\s<>"]/u.test(character)) boundary = index;
    const scope = scopes.at(-1)!;
    if (schemes?.has(index)) scope.owner = index;
    if (character === "'" && /[\p{Script=Latin}\d]/u.test(text[index - 1] ?? '') && scope.close !== "'") continue;
    if (scope.close === character) {
      scopes.pop();
      paired.set(index, scope.open);
    } else {
      const close = wrappers.get(character);
      if (close) scopes.push({ close, open: index, owner: -1 });
    }
  }
  return {
    closers: scopes.slice(1).reverse().map(scope => scope.close),
    paired,
    addressOwned: scopes.some(scope => scope.owner > boundary),
  };
}

function hasSeparateOpaqueAddress(text: string) {
  const opaqueAddress = /mailto:(?:[^\s<>@"\[\]:,;]+@[^\s<>"\[\],;]+|\?[^\s?&#=<>":]+=[^\s<>"\[\]]*)|blob:null\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}|urn:[\w-]+:[^\s<>"\[\]]+|data:[^\s,<>":]*,[^\s<>"]+|file:\/[^\s<>"]+/giu;
  for (const { index } of text.matchAll(opaqueAddress)) {
    const previous = text[index - 1];
    if (!previous || /[\s,;，；。]/u.test(previous) || wrappers.has(previous)) return true;
  }
  return false;
}

function labeledBoundary(raw: string, from: number, end: number, pairedOpeners: ReadonlyMap<number, number>) {
  let cursor = end - 1;
  while (cursor >= from && /\s/u.test(raw[cursor]!)) cursor--;
  const wrappedAddress = pairedOpeners.has(cursor);
  while (cursor >= from && (wrappers.has(raw[cursor]!) || /\s/u.test(raw[cursor]!))) cursor--;
  const colon = raw[cursor] === ':' || raw[cursor] === '：';
  if (colon) cursor--;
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
    if (listSeparator.test(character) || wrappers.has(character)) {
      if (colon) return hasLabel ? { index: cursor, needsCompleteAddress: false } : null;
      // The second address has its own matched wrapper in the same list.
      if (wrappedAddress && (listMark.test(character) || (hasLabel && /[,;]/u.test(character)))) {
        return { index: cursor, needsCompleteAddress: false };
      }
      return hasLabel && listMark.test(character) ? { index: cursor, needsCompleteAddress: true } : null;
    }
    if (/[?&#=%:：\p{Cc}]/u.test(character)) return null;
    hasLabel ||= /\S/u.test(character);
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
    if (left && !/[?&#=]$/u.test(address) &&
        (!/[?#]/u.test(address) || hasCompleteFinalVideoParameter(left) || hasFinalYouTubeShareToken(left))) return false;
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
  const { paired } = scanWrappers(raw);
  const closerByOpener = new Map(Array.from(paired, ([close, open]) => [open, close]));
  const fields: { open: number; close: number }[] = [];
  let fieldStart = -1;
  for (let index = raw.search(/[?#]/u); index >= 0 && index < raw.length; index++) {
    if (/[?&#]/u.test(raw[index]!)) fieldStart = index + 1;
    else if (raw[index] === '=' && fieldStart >= 0) {
      const open = index + 1;
      const close = closerByOpener.get(open);
      if (index > fieldStart && close !== undefined) {
        fields.push({ open, close });
        index = close;
      }
      fieldStart = -1;
    }
  }
  let previous = 0;
  let field = 0;
  for (const { index, 0: scheme } of raw.matchAll(/https?:\/\//gi)) {
    const from = previous;
    previous = index + scheme.length;
    if (index === 0) continue;
    while (fields[field] && index > fields[field]!.close) field++;
    if (fields[field] && index > fields[field]!.open) continue;
    const wrappedItem = wrapped && wrappedListBridge.exec(raw.slice(from, index));
    const foundWrapper = wrappedItem ? from + wrappedItem.index : -1;
    const label = labeledBoundary(raw, from, index, closerByOpener);
    const separator = raw[index - 1]!;
    const boundary = foundWrapper >= 0 && !paired.has(foundWrapper) ? foundWrapper
      : label?.index ?? (listMark.test(separator) ? index - 1 : null);
    if (boundary !== null) {
      const left = raw.slice(0, boundary);
      const first = parseVideoUrl(left);
      if (!first) continue;
      const complete = isDirectVideoAddress(first) && (!/[?#]/u.test(left) ||
        hasCompleteFinalVideoParameter(first) || hasFinalYouTubeShareToken(first));
      if (label?.needsCompleteAddress && label.index === boundary && !complete) continue;
      // A nested address without a query of its own can be followed by the first URI's field.
      if (wrapped && /[?&#][^?&#=]+=[^?&#]*$/u.test(left) &&
          !hasCompleteFinalVideoParameter(first) && !hasFinalYouTubeShareToken(first) &&
          /^[^?#&]*&[^?&#=]+=/u.test(raw.slice(index))) continue;
      return true;
    }
    if (!explicitAddress && !wrapped && !/[=/#?,;:]/u.test(separator)) return true;
    if (explicitAddress || (separator !== ';' && separator !== ',')) continue;
    const beforeRaw = raw.slice(0, index - 1);
    if (/[?&#=]$/u.test(beforeRaw)) continue;
    const before = parseVideoUrl(beforeRaw);
    if (before && (!/[?#]/u.test(beforeRaw) ||
      (isDirectVideoAddress(before) && (hasCompleteFinalVideoParameter(before) || hasFinalYouTubeShareToken(before))))) return true;
  }
  return false;
}

function bareEnd(text: string, start: number, end: number, scanEnd: number, mode: 'clipboard' | 'explicit') {
  const token = text.slice(start, scanEnd);
  const followingText = text.slice(end).trimStart();
  const lastDelimiter = Math.max(...Array.from('?&#=', delimiter => token.lastIndexOf(delimiter)));
  const tail = token.slice(lastDelimiter + 1);
  const firstMark = tail.search(listMark);
  const instructionMark = tail.search(promptMark);
  const candidates = new Set<number>();
  if (firstMark >= 0) candidates.add(lastDelimiter + 1 + firstMark);
  if (instructionMark >= 0) candidates.add(lastDelimiter + 1 + instructionMark);
  if (scanEnd === end && sentenceMark.test(token.at(-1) ?? '')) candidates.add(token.length - 1);

  for (const index of candidates) {
    const suffix = token.slice(index + 1);
    const attachedPrompt = sharePrompt.test(suffix);
    if (!listMark.test(token[index]!) && !attachedPrompt && (scanEnd < end || (start === 0 && end === text.length))) continue;
    const raw = token.slice(0, index);
    // URL may hide a written empty query, fragment or field separator.
    if (/[?&#=]$/u.test(raw)) continue;
    const before = parseVideoUrl(raw);
    if (!before) continue;
    const direct = isDirectVideoAddress(before);
    const prompt = suffix || followingText;
    const separatedPrompt = !suffix && end < text.length && sharePrompt.test(prompt);
    if (!/[?#]/u.test(raw) && (direct || separatedPrompt || attachedPrompt)) return start + index;
    if (!direct) continue;
    if (hasCompleteFinalVideoParameter(before)) return start + index;
    const followingInstruction = attachedPrompt && /^(?:然后|再|请|快来|接着)/u.test(prompt);
    if ((separatedPrompt || followingInstruction) && hasFinalYouTubeShareToken(before)) return start + index;
    // A section label can contain the same punctuation as an attached share prompt.
    if (mode === 'clipboard' && before.hash && (separatedPrompt || (start > 0 && attachedPrompt))) return null;
  }
  return end;
}

export function extractVideoShare(input: string, mode: 'clipboard' | 'explicit' = 'clipboard') {
  const text = input.trim();
  const scheme = addressScheme.exec(text);
  if (!scheme || !protocol.test(scheme[2]!)) return null;
  const start = scheme.index + scheme[1]!.length;
  if (/[\p{Script=Latin}\p{N}_]/u.test(text[start - 1] ?? '')) return null;
  const prefix = text.slice(0, start);
  const { addressOwned, closers } = scanWrappers(prefix, true);
  if (addressOwned || hasSeparateOpaqueAddress(prefix)) return null;

  const whitespace = text.slice(start).search(/\s/u);
  const end = whitespace < 0 ? text.length : start + whitespace;
  const scanEnd = Math.min(end, start + MAX_VIDEO_URL_LENGTH);
  const wrapped = wrappedEnd(text, start, end, scanEnd, closers);
  const addressEnd = wrapped ?? bareEnd(text, start, end, scanEnd, mode);
  if (addressEnd === null) return null;
  const exact = start === 0 && end === text.length && end === scanEnd;
  const wholeUrl = exact && mode === 'explicit' ? parseVideoUrl(text) : null;
  const explicitAddress = wholeUrl !== null || (mode === 'explicit' && wrapped !== null && closers[0] === '>');
  const chosenEnd = wholeUrl ? end : addressEnd;
  const suffix = text.slice(chosenEnd);
  if (chosenEnd - start > MAX_VIDEO_URL_LENGTH || addressScheme.test(suffix) || hasSeparateOpaqueAddress(suffix)) return null;
  const originalUrl = text.slice(start, chosenEnd);
  if (independentAddress(originalUrl, wrapped !== null, explicitAddress)) return null;
  const url = wholeUrl ?? parseVideoUrl(originalUrl);
  if (!url) return null;
  return { originalUrl, url };
}
