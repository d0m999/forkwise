export const wrappers = new Map([
  ['(', ')'], ['[', ']'], ['（', '）'], ['［', '］'], ['【', '】'], ['<', '>'], ['「', '」'],
  ['『', '』'], ['《', '》'], ['〈', '〉'], ['“', '”'], ['‘', '’'], ['"', '"'], ["'", "'"],
]);
export const openingFor = new Map(Array.from(wrappers, ([open, close]) => [close, open]));

export function scanWrappers(text: string, lookForOwners = false) {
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

export function closingCandidates(text: string, start: number, end: number, scanEnd: number, closers: string[]) {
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
