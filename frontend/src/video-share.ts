import { isCompleteVideoParameter, isDirectVideoAddress, MAX_VIDEO_URL_LENGTH, parseVideoUrl } from '../../backend/src/mapping/video-link';

const wrappers = new Map([
  ['(', ')'], ['[', ']'], ['（', '）'], ['【', '】'], ['<', '>'], ['「', '」'],
  ['『', '』'], ['《', '》'], ['〈', '〉'], ['“', '”'], ['‘', '’'], ['"', '"'], ["'", "'"],
]);
const protocol = /https?:\/\//i;
const addressScheme = /(^|[^a-z\d+.-])([a-z][a-z\d+.-]*:\/\/|(?:blob|data|file|mailto|urn):)/i;
const proseMark = /[，。！？；、]/u;
const queryTail = /^(?:[?&#=%]|[\w./-][\w./~!$'+,;:()\[\]-]*(?=[?&#=]))/u;
const listLabel = /([/,;!?.，；、。！？])\s*[\p{L}\p{N}][\p{L}\p{N}\p{M} _.-]*(?:(?:\(|（|\[)[\p{L}\p{N} /_-]+(?:\)|）|\]))?[:：][(（[【<「『“‘"']*$/u;
const wrappedListBridge = /([)）\]】>」』》〉”’"'])([,;，。！？；、]|\/(?=[\p{L}\p{N}]))[\p{L}\p{M}\p{N} ._:-：]*[(（[【<「『“‘"']+[\p{L}\p{M}\p{N} ._:-：]*$/u;
const sharePrompt = /^(?:(?:然后|再|请|快来|接着)[:：]?)?(?:点击|点此|打开|查看|观看|播放)/u;

function openWrappers(prefix: string) {
  const closers: string[] = [];
  for (let index = 0; index < prefix.length; index++) {
    const character = prefix[index]!;
    if (character === "'" && /[\p{Script=Latin}\d]/u.test(prefix[index - 1] ?? '') &&
        closers.at(-1) !== "'") continue;
    if (closers.at(-1) === character) closers.pop();
    else {
      const closer = wrappers.get(character);
      if (closer) closers.push(closer);
    }
  }
  return closers.reverse();
}

function afterClosers(text: string, index: number, closers: string[]) {
  for (const closer of closers) {
    while (/\s/u.test(text[index] ?? '')) index++;
    if (text[index] !== closer) return null;
    index++;
  }
  return index;
}

// A raw closer can precede more of the URI, including an enclosed value with its own URL.
function continuesWrappedAddress(tail: string, close: string, paired: boolean, address: string) {
  if (tail.startsWith(close) || /^[?&#=%]/u.test(tail)) return true;
  const next = tail.search(protocol);
  if (next < 0) {
    if (queryTail.test(tail)) return true;
    if (!/^\p{Script=Han}[^?&#=]*&[^=]+=/u.test(tail)) return false;
    const field = Array.from(new URLSearchParams(tail.slice(0, tail.lastIndexOf(close)))).at(-1);
    return !!field && isCompleteVideoParameter(...field);
  }
  if (next === 0 && (address.includes('#') || (close === "'" && address.endsWith('=')))) return true;
  const bridge = tail.slice(0, next);
  const rightClose = wrappers.get(bridge.at(-1) ?? '');
  if (!rightClose) return queryTail.test(tail);
  const openers = bridge.replace(/^\/(?:[\w.-]+\/)*/, '');
  if (!paired && !Array.from(openers).every(character => wrappers.has(character))) return false;
  const right = tail.slice(next).split(/\s/u, 1)[0]!;
  if (address.includes('#') && bridge.startsWith('/') && right.includes('/' + bridge.at(-1))) return true;
  for (let index = right.indexOf(rightClose); index >= 0; index = right.indexOf(rightClose, index + 1)) {
    const after = right.slice(index + 1);
    if (after.startsWith(close) || queryTail.test(after)) return true;
  }
  return false;
}

function wrappedEnd(text: string, start: number, end: number, scanEnd: number, closers: string[]) {
  const close = closers[0];
  if (!close) return null;
  const open = [...wrappers].find(([, closer]) => closer === close)?.[0];
  const endings: { index: number; after: number; paired: boolean }[] = [];
  let depth = 0;
  for (let index = start; index <= scanEnd; index++) {
    if (open !== close && text[index] === open) depth++;
    if (index !== end && text[index] !== close) continue;
    const paired = text[index] === close && depth > 0;
    if (paired) depth--;
    const after = afterClosers(text, index, closers);
    if (after !== null) endings.push({ index, after, paired });
  }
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
  for (const { index } of raw.matchAll(/https?:\/\//gi)) {
    if (index === 0) continue;
    const left = raw.slice(0, index);
    const right = raw.slice(index);
    const wrappedItem = wrapped && wrappedListBridge.exec(left);
    if (wrappedItem) {
      const firstAddress = left.slice(0, wrappedItem.index);
      if (openWrappers(firstAddress)[0] !== wrappedItem[1] && parseVideoUrl(firstAddress)) return true;
    }
    const label = listLabel.exec(left);
    if (label && parseVideoUrl(left.slice(0, label.index))) {
      // An ASCII semicolon can occur in a query value that continues after a nested address.
      if (wrapped && label[1] === ';' && left.slice(0, label.index).includes('?') &&
          !/^[^?#)）&]+[?#]/u.test(right) && /(?:[)）]&|&t=)[^\s]*/u.test(right)) continue;
      return true;
    }
    const separator = left.at(-1)!;
    if (proseMark.test(separator)) return true;
    if (explicitAddress || (separator !== ';' && separator !== ',')) continue;
    const before = parseVideoUrl(left.slice(0, -1));
    if (before && !before.hash && (!before.search ||
      (isDirectVideoAddress(before) && /[?&](?:v|bvid|aid|t|start|start_progress|p|si)=[\w.-]+$/u.test(left.slice(0, -1))))) return true;
  }
  return false;
}

function bareEnd(text: string, start: number, end: number, scanEnd: number) {
  const token = text.slice(start, scanEnd);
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
    const followedByPrompt = start > 0 && prosePunctuation && sharePrompt.test(suffix);
    if (!before.search && !before.hash && (direct || followedByPrompt)) return start + index;
    if (!direct) continue;
    const field = Array.from(before.hash ? new URLSearchParams(before.hash.slice(1)) : before.searchParams).at(-1);
    if (field && (isCompleteVideoParameter(...field) ||
        (followedByPrompt && !before.hash && /^(?:youtu\.be|(?:www\.|m\.|music\.)?youtube\.com)$/u.test(before.hostname) &&
          field[0] === 'si' && /^[\w-]+$/u.test(field[1])))) return start + index;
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
  const addressEnd = wrapped ?? bareEnd(text, start, end, scanEnd);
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
