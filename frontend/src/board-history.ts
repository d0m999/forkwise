import { useEffect, useMemo, useRef, useState } from 'react';
import type { Card } from './api';
import type { ReadingAnchor } from './reading-anchor';

export type ReadingDirection = 'back' | 'forward';
type Stop = { id: string; anchor: ReadingAnchor | null };
type Trail = { back: Stop[]; forward: Stop[]; restore?: Stop };

export function useBoardHistory(cards: Card[], current: string | null) {
  const [trail, setTrail] = useState<Trail>({ back: [], forward: [] });
  const position = useRef<(() => ReadingAnchor | null) | null>(null);
  const following = useRef(false);
  useEffect(() => {
    if (current) return;
    following.current = false;
    setTrail({ back: [], forward: [] });
  }, [current]);
  const index = useMemo(() => new Map(cards.map(card => [card.id, card])), [cards]);
  function target(direction: ReadingDirection, available?: Card[]) {
    const byId = available ? new Map(available.map(card => [card.id, card])) : index;
    const stop = trail[direction].findLast(row => byId.has(row.id));
    return stop && byId.get(stop.id);
  }
  return {
    position, target, restore: trail.restore, back: target('back'), forward: target('forward'),
    interrupt() { following.current = false; },
    // Commit only after the normal card and project checks have succeeded.
    open(from: string | undefined, to: string, follow: boolean, direction?: ReadingDirection) {
      if (from === to && !direction) {
        following.current = false;
        setTrail(({ back, forward }) => ({ back, forward }));
        return;
      }
      const merge = follow && following.current;
      following.current = follow;
      if (!from) {
        setTrail({ back: [], forward: [] });
        return;
      }
      const left = { id: from, anchor: position.current?.() ?? null };
      setTrail(previous => {
        if (!direction) return { back: merge ? previous.back : [...previous.back, left], forward: [] };
        const stack = previous[direction];
        const index = stack.findLastIndex(row => row.id === to);
        const restore = stack[index]!;
        return direction === 'back'
          ? { back: stack.slice(0, index), forward: [...previous.forward, left], restore }
          : { back: [...previous.back, left], forward: stack.slice(0, index), restore };
      });
    },
  };
}
