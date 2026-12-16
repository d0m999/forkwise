import { useContext, useEffect, useRef, useState } from 'react';
import { WorkspaceLanguage } from './workspace-language';
import { useTooltips } from './workspace-appearance';
import type { Card } from './api';

export function BoardNavigation({ cards, current, floating, visible, navigate }: {
  cards: Card[];
  current: string;
  floating: boolean;
  visible: boolean;
  navigate: (card: Card, locate: boolean) => Promise<boolean>;
}) {
  const english = useContext(WorkspaceLanguage) === 'en';
  const tips = useTooltips();
  const label = english ? 'Card list' : '卡片列表';
  const locate = english ? 'Locate on canvas' : '在画布中定位';
  const all = english ? 'All cards' : '全部卡片';
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLElement>(null);
  const card = cards.find(row => row.id === current);
  useEffect(() => {
    if (!visible) setOpen(false);
    if (!open || !floating) return;
    const dismiss = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss, true);
    return () => document.removeEventListener('pointerdown', dismiss, true);
  }, [open, floating, visible]);
  return <>
    <div className="board-navigation">
      <button type="button" ref={trigger} aria-label={label} title={tips ? label : undefined}
        aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <rect x="2" y="3" width="16" height="14" rx="2"/><path d="M8 3v14M4 7h2m-2 3h2"/>
        </svg>
      </button>
      <button type="button" aria-label={locate} title={tips ? locate : undefined} disabled={!card}
        onClick={() => { if (card) void navigate(card, true); }}>
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <circle cx="10" cy="10" r="6"/><circle cx="10" cy="10" r="2"/><path d="M10 1v4m0 10v4M1 10h4m10 0h4"/>
        </svg>
      </button>
    </div>
    {open && <nav className="board-list" data-floating={floating} ref={menu} aria-label={all}
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          setOpen(false);
          trigger.current?.focus();
        }
      }}>
      <strong>{all}</strong>
      {cards.map(row => <button type="button" key={row.id} aria-current={row.id === current}
        onClick={async () => {
          if (!(await navigate(row, false))) return;
          if (floating) { setOpen(false); trigger.current?.focus({ preventScroll: true }); }
        }}>{row.title || (english ? 'Untitled' : '未命名卡片')}</button>)}
    </nav>}
  </>;
}
