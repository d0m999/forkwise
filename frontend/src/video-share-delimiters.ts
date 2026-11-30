export const wrappers = new Map([
  ['(', ')'], ['[', ']'], ['（', '）'], ['［', '］'], ['【', '】'], ['<', '>'], ['「', '」'],
  ['『', '』'], ['《', '》'], ['〈', '〉'], ['“', '”'], ['‘', '’'], ['"', '"'], ["'", "'"],
]);

export function openWrappers(prefix: string) {
  const stack: { index: number; open: string; close: string }[] = [];
  for (let index = 0; index < prefix.length; index++) {
    const open = prefix[index]!;
    if (open === "'" && /[\p{Script=Latin}\d]/u.test(prefix[index - 1] ?? '') &&
        /[\p{Script=Latin}\d]/u.test(prefix[index + 1] ?? '')) continue;
    if (stack.at(-1)?.close === open) {
      stack.pop();
      continue;
    }
    const close = wrappers.get(open);
    if (close) stack.push({ index, open, close });
  }
  return stack;
}

export function closingIndex(text: string, start: number, open: string, close: string) {
  let depth = 0;
  for (let index = start; index < text.length; index++) {
    const character = text[index];
    if (character === close) {
      if (close === "'" && /[\p{Script=Latin}\d]/u.test(text[index - 1] ?? '') &&
          /[\p{Script=Latin}\d]/u.test(text[index + 1] ?? '')) continue;
      if (depth === 0) return index;
      depth--;
    } else if (character === open) {
      depth++;
    }
  }
  return -1;
}

export function markdownTarget(text: string, open: number) {
  if (text[open] !== '(' || text[open - 1] !== ']') return null;
  const label = openWrappers(text.slice(0, open - 1)).at(-1);
  if (label?.open !== '[' || text[label.index - 1] === '\\') return null;

  const destination = text.slice(open + 1).trimStart();
  const offset = text.length - destination.length;
  const angled = destination.startsWith('<');
  const word = destination.split(/\s/u, 1)[0]!;
  // Bound the destination before looking at any title parentheses.
  const boundary = angled ? destination.indexOf('>', 1) : closingIndex(word + ')', 0, '(', ')');
  const start = offset + (angled ? 1 : 0);
  const end = offset + boundary;
  if (end <= start || (angled && /[<>\r\n]/u.test(text.slice(start, end)))) return null;

  const afterDestination = text.slice(end + (angled ? 1 : 0));
  const rest = afterDestination.trimStart();
  if (rest.startsWith(')')) return { start, end, close: text.length - rest.length };
  // CommonMark requires whitespace between the destination and a paired title.
  if (rest.length === afterDestination.length || !/^["'(]/u.test(rest)) return null;
  const titleEnd = closingIndex(rest, 1, rest[0]!, rest[0] === '(' ? ')' : rest[0]!);
  if (titleEnd < 0) return null;
  const afterTitle = rest.slice(titleEnd + 1).trimStart();
  return afterTitle.startsWith(')') ? { start, end, close: text.length - afterTitle.length } : null;
}
