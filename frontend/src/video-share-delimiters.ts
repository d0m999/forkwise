import { parse, postprocess, preprocess } from 'micromark';

const possibleAutolink = /<(?:[A-Za-z][A-Za-z\d+.-]{1,31}:[^\u0000-\u0020<>]*|[^\s<>@]+@[^\s<>@]+)>/u;

export const wrappers = new Map([
  ['(', ')'], ['[', ']'], ['（', '）'], ['［', '］'], ['【', '】'], ['<', '>'], ['「', '」'],
  ['『', '』'], ['《', '》'], ['〈', '〉'], ['“', '”'], ['‘', '’'], ['"', '"'], ["'", "'"],
]);

export function openWrappers(prefix: string, onClose?: (open: number, close: number) => void) {
  const stack: { index: number; open: string; close: string }[] = [];
  for (let index = 0; index < prefix.length; index++) {
    const open = prefix[index]!;
    if (open === "'" && /[\p{Script=Latin}\d]/u.test(prefix[index - 1] ?? '') &&
        /[\p{Script=Latin}\d]/u.test(prefix[index + 1] ?? '')) continue;
    if (stack.at(-1)?.close === open) {
      const paired = stack.pop()!;
      onClose?.(paired.index, index);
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

export function markdownParts(text: string) {
  const targets: { valueStart: number; start: number; end: number; email?: true;
    resource?: { labelStart: number; open: number; close: number } }[] = [];
  const prose: { start: number; end: number }[] = [];
  const identifiers: { start: number; end: number }[] = [];
  const escapes: { start: number; end: number }[] = [];
  if (!text.includes('](') && !text.includes(']:') && !possibleAutolink.test(text)) return { targets, prose, identifiers, escapes };

  const containers: { labelStart: number; valueStart: number; resource?: { open: number; close: number } }[] = [];
  const emphasis: { start: number; contentStart?: number }[] = [];
  // Use source offsets only. Rendering would normalize the address we need to preserve.
  const events = postprocess(parse().document().write(preprocess()(text, undefined, true)));
  for (const [phase, token] of events) {
    if (token.type === 'emphasis' || token.type === 'strong') {
      if (phase === 'enter') emphasis.push({ start: token.start.offset });
      else emphasis.pop();
      continue;
    }
    if (phase !== 'enter') {
      if (token.type === 'link' || token.type === 'image') containers.pop();
      continue;
    }
    if (token.type === 'autolinkEmail') {
      targets.push({ valueStart: token.start.offset, start: token.start.offset, end: token.end.offset, email: true });
      continue;
    }
    if (token.type === 'definitionDestinationString' || token.type === 'autolinkProtocol') {
      targets.push({ valueStart: token.start.offset, start: token.start.offset, end: token.end.offset });
      continue;
    }
    if (token.type === 'labelText' || token.type === 'resourceTitleString' || token.type === 'definitionTitleString') {
      prose.push({ start: token.start.offset, end: token.end.offset });
      continue;
    }
    if (token.type === 'referenceString' || token.type === 'definitionLabelString') {
      identifiers.push({ start: token.start.offset, end: token.end.offset });
      continue;
    }
    if (token.type === 'characterEscape') {
      escapes.push({ start: token.start.offset, end: token.end.offset });
      continue;
    }
    if (token.type === 'emphasisText' || token.type === 'strongText') {
      emphasis.at(-1)!.contentStart = token.start.offset;
      continue;
    }
    if (token.type === 'link' || token.type === 'image') {
      const labelStart = token.start.offset;
      let valueStart = labelStart;
      for (let index = emphasis.length - 1; index >= 0; index--) {
        const wrapper = emphasis[index]!;
        if (wrapper.contentStart !== valueStart) break;
        valueStart = wrapper.start;
      }
      containers.push({ labelStart, valueStart });
      continue;
    }
    const container = containers.at(-1);
    if (!container) continue;
    if (token.type === 'resource') {
      container.resource = { open: token.start.offset, close: token.end.offset - 1 };
    } else if (token.type === 'resourceDestinationString' && container.resource) {
      targets.push({ valueStart: container.valueStart, start: token.start.offset, end: token.end.offset,
        resource: { labelStart: container.labelStart, ...container.resource } });
    }
  }
  return { targets, prose, identifiers, escapes };
}
