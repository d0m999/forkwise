import { useEffect, useRef, useState } from 'react';
import { api, type Card } from './api';
import { bodyPreviewText } from './card-presentation';

export function BoardEntry({ projectId, cards, recent, english, choose, close }: {
  projectId: string;
  cards: Card[];
  recent: string[];
  english: boolean;
  choose: (id: string) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<string[] | null>();
  const [composing, setComposing] = useState(false);
  const text = query.trim();
  useEffect(() => {
    dialog.current!.showModal();
  }, []);
  useEffect(() => {
    if (!text || composing) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const result = await api.search(projectId, { text });
        if (active) setMatches(result.state === 'failed' ? null : result.results.map(row => row.cardId));
      } catch {
        if (active) setMatches(null);
      }
    }, 150);
    return () => { active = false; clearTimeout(timer); };
  }, [projectId, text, composing]);
  const byId = new Map(cards.map(card => [card.id, card]));
  const rows = (text ? matches ?? [] : recent).flatMap(id => byId.get(id) ?? []);
  const label = english ? 'Choose a card' : '选择卡片';
  const empty = !cards.length ? (english ? 'No cards in this project' : '当前研究暂无卡片')
    : !text ? (english ? 'No recently used cards' : '暂无最近使用')
    : matches === null ? (english ? 'Search unavailable' : '暂时无法搜索')
    : !matches ? (english ? 'Searching…' : '正在查找…')
    : english ? 'No matches' : '未找到卡片';
  return <dialog ref={dialog} className="board-entry" aria-label={label} onClose={close}
    onCancel={event => { if (composing) event.preventDefault(); }}
    onClick={event => { if (event.target === event.currentTarget) dialog.current!.close(); }}
    onKeyDown={event => {
      event.stopPropagation();
      if (composing || event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.currentTarget.close();
        return;
      }
      const target = event.target as HTMLElement;
      if (event.key === 'Enter' && target.tagName === 'INPUT' && rows[0]) {
        event.preventDefault();
        choose(rows[0].id);
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input, [data-card]'));
        items[items.indexOf(target) + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
      }
    }}>
    <div>
      <input type="search" autoFocus maxLength={10000} value={query}
        aria-label={english ? 'Search this project' : '搜索当前研究'} placeholder={english ? 'Search this project' : '搜索当前研究'}
        onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
        onChange={event => {
          if (event.target.value.trim() !== text) setMatches(undefined);
          setQuery(event.target.value);
        }} />
      <button type="button" onClick={() => dialog.current!.close()}>{english ? 'Cancel' : '取消'}</button>
      <strong>{text ? (english ? 'Results' : '查找结果') : (english ? 'Recently used' : '最近使用')}</strong>
      {!rows.length && <p aria-live="polite">{empty}</p>}
      {rows.map(card => <button type="button" key={card.id} data-card={card.id} onClick={() => choose(card.id)}>
        {card.title || (english ? 'Untitled' : '未命名卡片')}
        <small>{bodyPreviewText(card.body).slice(0, 48)} · {card.id.slice(-8)}</small>
      </button>)}
    </div>
  </dialog>;
}
