import { useEffect, useEffectEvent, useState } from 'react';
import { api, MappingError, type Card } from './api';

type Preference = { manual: boolean; ids: string[] };

export function useBoardOrder(projectId: string, cards: Card[], visible: boolean, revoke: () => void) {
  const key = 'forkwise:board-order:' + projectId;
  const [preference, setPreference] = useState<Preference>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (typeof saved?.manual === 'boolean' && Array.isArray(saved.ids) &&
          saved.ids.every((id: unknown) => typeof id === 'string')) return saved;
    } catch { /* Unavailable preferences use the default order. */ }
    return { manual: false, ids: [] };
  });
  const [unsaved, setUnsaved] = useState(false);
  function save(next: Preference) {
    setPreference(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setUnsaved(false);
    } catch { setUnsaved(true); }
  }
  const [recent, setRecent] = useState<string[] | null>();
  const [attempt, setAttempt] = useState(0);
  const onRevoked = useEffectEvent(revoke);
  const versions = visible && !preference.manual
    ? JSON.stringify(cards.map(c => [c.id, c.versionId, c.body.versionId])) : null;
  useEffect(() => {
    if (!versions) return;
    let active = true;
    setRecent(undefined);
    // Empty search already ranks all cards by persisted content edits, including imports.
    api.search(projectId, { text: '' }).then(result => {
      if (active) setRecent(result.state === 'failed' ? null : result.results.map(row => row.cardId));
    }, error => {
      if (error instanceof MappingError && ['UNAUTHORIZED', 'PROJECT_FORBIDDEN', 'UNTRUSTED_PRINCIPAL'].includes(error.code)) onRevoked();
      else if (active) setRecent(null);
    });
    return () => { active = false; };
  }, [projectId, versions, attempt]);

  const byId = new Map(cards.map(card => [card.id, card]));
  const ids = new Set(preference.manual ? preference.ids : recent);
  for (const id of byId.keys()) ids.add(id);
  const rows = Array.from(ids).flatMap(id => byId.get(id) ?? []);
  return {
    rows, loading: recent === undefined && !preference.manual, manual: preference.manual, unsaved,
    failed: recent === null && !preference.manual,
    retry: () => setAttempt(value => value + 1),
    change: (manual: boolean) => save({ manual, ids: preference.ids.length ? preference.ids : [...ids] }),
    move(from: string, to: string) {
      if (from === to || !byId.has(from)) return;
      const order = [...ids];
      const target = order.indexOf(to);
      order.splice(order.indexOf(from), 1);
      order.splice(target, 0, from);
      save({ manual: true, ids: order });
    },
  };
}
