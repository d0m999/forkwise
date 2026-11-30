import { parse, postprocess, preprocess } from 'micromark';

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

export function markdownTargets(text: string) {
  const targets: { labelStart: number; open: number; start: number; end: number; close: number }[] = [];
  if (!text.includes('](')) return targets;

  const containers: { labelStart: number; resource?: { open: number; close: number } }[] = [];
  // Use source offsets only. Rendering would normalize the address we need to preserve.
  const events = postprocess(parse().document().write(preprocess()(text, undefined, true)));
  for (const [phase, token] of events) {
    if (token.type === 'link' || token.type === 'image') {
      if (phase === 'enter') containers.push({ labelStart: token.start.offset });
      else containers.pop();
      continue;
    }
    const container = containers.at(-1);
    if (!container || phase !== 'enter') continue;
    if (token.type === 'resource') {
      container.resource = { open: token.start.offset, close: token.end.offset - 1 };
    } else if (token.type === 'resourceDestinationString' && container.resource) {
      targets.push({ labelStart: container.labelStart, ...container.resource, start: token.start.offset, end: token.end.offset });
    }
  }
  return targets;
}
