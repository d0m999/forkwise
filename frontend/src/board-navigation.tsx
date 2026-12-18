import type { ReadingDirection } from './board-history';
import { useContext, useEffect, useRef, useState } from 'react';
import { WorkspaceLanguage, useMessages } from './workspace-language';
import { useTooltips } from './workspace-appearance';
import { DEFAULT_CONNECTOR_STYLE, endpointKind, type CanvasConnector } from '../../backend/src/mapping/connector-contracts';
import { useBoardOrder } from './board-order';
import type { Card } from './api';

function neighbors(origin: Card | undefined, connectors: CanvasConnector[], byItem: Map<string, Card>) {
  const result = new Map<string, CanvasConnector[]>();
  if (!origin) return result;
  const itemId = origin.item.id;
  for (const line of connectors) {
    const { start, end } = line;
    if (start.kind !== 'bound' || end.kind !== 'bound' || endpointKind(start) !== 'item' || endpointKind(end) !== 'item') continue;
    if (start.itemId !== itemId && end.itemId !== itemId) continue;
    const other = byItem.get(start.itemId === itemId ? end.itemId : start.itemId);
    if (!other || other.id === origin.id) continue;
    const lines = result.get(other.id) ?? [];
    lines.push(line);
    result.set(other.id, lines);
  }
  return result;
}

export function BoardNavigation({ back, forward, projectId, revoke, create, cards, connectors, current, floating, visible, navigate }: {
  back: Card | undefined;
  forward: Card | undefined;
  projectId: string;
  revoke: () => void;
  create: (() => void) | undefined;
  cards: Card[];
  connectors: CanvasConnector[];
  current: string;
  floating: boolean;
  visible: boolean;
  navigate: (card: Card, locate: boolean, direction?: ReadingDirection) => Promise<boolean>;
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
  const [originId, setOriginId] = useState<string>();
  const [filter, setFilter] = useState('');
  const origin = cards.find(row => row.id === originId);
  const byItem = new Map(cards.map(row => [row.item.id, row]));
  const direct = neighbors(card, connectors, byItem);
  const links = origin === card ? direct : neighbors(origin, connectors, byItem);
  const markers = useMessages().markers;
  const unnamed = english ? 'Untitled' : '未命名卡片';
  const names = new Set<string>(), repeated = new Set<string>();
  for (const row of cards) {
    const name = row.title || unnamed;
    if (names.has(name)) repeated.add(name);
    names.add(name);
  }
  const display = (row: Card) => {
    const name = row.title || unnamed;
    return repeated.has(name) ? name + ' · ' + row.id.slice(-8) : name;
  };
  const order = useBoardOrder(projectId, cards, open && visible && !origin, revoke);
  const drag = useRef<string | null>(null);
  const draggable = !origin && order.manual;
  const query = filter.trim().toLowerCase();
  const rows = origin ? cards.filter(row => {
    const lines = links.get(row.id);
    return lines && (display(row).toLowerCase().includes(query) ||
      lines.some(line => line.label?.text.toLowerCase().includes(query)));
  }) : order.rows;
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
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <rect x="2" y="3" width="16" height="14" rx="2"/><path d="M8 3v14M4 7h2m-2 3h2"/>
        </svg>
      </button>
      {(['back', 'forward'] as const).map(direction => {
        const previous = direction === 'back';
        const target = previous ? back : forward;
        const name = previous ? (english ? 'Back' : '后退') : (english ? 'Forward' : '前进');
        return <button key={direction} type="button" disabled={!target} aria-label={name}
          title={tips ? name : undefined} onClick={() => { if (target) void navigate(target, false, direction); }}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d={previous ? 'M10 3 5 8l5 5' : 'm6 3 5 5-5 5'}/>
          </svg>
        </button>;
      })}
      <button type="button" aria-label={locate} title={tips ? locate : undefined} disabled={!card}
        onClick={() => { if (card) void navigate(card, true); }}>
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <circle cx="10" cy="10" r="6"/><circle cx="10" cy="10" r="2"/><path d="M10 1v4m0 10v4M1 10h4m10 0h4"/>
        </svg>
      </button>
      {card && <button type="button" onClick={() => {
        if (originId !== current) setFilter('');
        setOriginId(current);
        setOpen(true);
      }}>{english ? 'Connected (' + direct.size + ')' : '相连 ' + direct.size + ' 张'}</button>}
    </div>
    {open && <nav className="board-list" data-floating={floating} ref={menu} aria-label={origin ? (english ? 'Connected cards' : '相连卡片') : all}
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          setOpen(false);
          trigger.current?.focus();
        }
      }}>
      <button type="button" disabled={!create} onClick={() => {
        if (floating) setOpen(false);
        create?.();
      }}>{english ? '＋ New card' : '＋ 新建卡片'}</button>
      {origin ? <>
        <button type="button" onClick={() => { setOriginId(undefined); setFilter(''); }}>{all}</button>
        <strong>{display(origin)}</strong>
        <input type="search" aria-label={english ? 'Filter by title or line text' : '查找标题或连线文字'}
          placeholder={english ? 'Title or line text' : '标题或连线文字'} value={filter} onChange={e => setFilter(e.target.value)} />
        {!rows.length && <span>{english ? 'No matches' : '未找到卡片'}</span>}
      </> : <>
        <strong>{all}</strong>
        <select aria-label={english ? 'Sort by' : '排序方式'} value={order.manual ? 'manual' : 'recent'}
          onChange={event => order.change(event.target.value === 'manual')}>
          <option value="recent">{english ? 'Recently edited' : '最近编辑'}</option>
          <option value="manual">{english ? 'Manual order' : '手动排序'}</option>
        </select>
        {order.manual && <small>{english ? 'Drag or press Alt + ↑ / ↓' : '拖动或按 Alt + ↑ / ↓ 调整顺序'}</small>}
        {order.loading && <span>{english ? 'Sorting…' : '正在排序…'}</span>}
        {order.failed && <button type="button" onClick={order.retry}>{english ? 'Order unavailable · Retry' : '暂时无法排序，重试'}</button>}
        {order.unsaved && <span role="status">{english ? 'Order not saved' : '未能记住排序'}</span>}
      </>}
      {rows.map((row, index) => {
        const lines = origin && links.get(row.id);
        return <div key={row.id}>
          <button type="button" aria-current={row.id === current} draggable={draggable}
            aria-keyshortcuts={draggable ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
            onKeyDown={event => {
              if (!draggable || !event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
              event.preventDefault();
              event.stopPropagation();
              const target = rows[index + (event.key === 'ArrowUp' ? -1 : 1)];
              if (target) order.move(row.id, target.id);
            }}
            onDragStart={event => {
              drag.current = row.id;
              event.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={event => { if (draggable && drag.current) event.preventDefault(); }}
            onDrop={event => {
              if (!draggable || !drag.current) return;
              event.preventDefault();
              event.stopPropagation();
              order.move(drag.current, row.id);
              drag.current = null;
            }}
            onDragEnd={() => { drag.current = null; }}
            onClick={async () => {
              if (!(await navigate(row, false))) return;
              if (floating) { setOpen(false); trigger.current?.focus({ preventScroll: true }); }
            }}>{display(row)}</button>
          {origin && lines && <details key={origin.id}>
            <summary>{english ? lines.length + (lines.length === 1 ? ' line' : ' lines') : lines.length + ' 条线'}</summary>
            <ul>{lines.map(line => {
              const forward = line.start.kind === 'bound' && line.start.itemId === origin.item.id;
              const style = line.style ?? DEFAULT_CONNECTOR_STYLE;
              return <li key={line.id}>
                <div>{english ? 'Start ' : '起点 '}{display(forward ? origin : row)}（{markers[style.startMarker]}）</div>
                <div>{english ? 'End ' : '终点 '}{display(forward ? row : origin)}（{markers[style.endMarker]}）</div>
                <div>{line.label?.text || (english ? 'No text' : '无文字')}</div>
              </li>;
            })}</ul>
          </details>}
        </div>;
      })}
    </nav>}
  </>;
}
