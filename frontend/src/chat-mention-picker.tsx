import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";

export type ChatMentionCandidate = { cardId: string; title: string; body: string };
type ChatMentionOption = Omit<ChatMentionCandidate, "body"> & { summary: string; showIdentity: boolean };

function bodyExcerpt(body: string, start = 0) {
  if (/[\uDC00-\uDFFF]/u.test(body.charAt(start)) && /[\uD800-\uDBFF]/u.test(body.charAt(start - 1))) start--;
  const excerpt = body.slice(start).match(/^.{0,96}/u)![0];
  return (start ? "…" : "") + excerpt + (start + excerpt.length < body.length ? "…" : "") || "正文为空";
}

function commonPrefix(left: string, right: string) {
  let end = 0;
  while (end < left.length && left[end] === right[end]) end++;
  return end;
}

export function matchingChatMentions(cards: ChatMentionCandidate[], query: string): ChatMentionOption[] {
  const rows = cards.map(({ cardId, title, body }) => ({
    body, option: { cardId, title, summary: bodyExcerpt(body), showIdentity: false },
  }));
  const initialLabels = new Map<string, typeof rows>();
  for (const row of rows) {
    const { title, summary } = row.option;
    const key = JSON.stringify([title.replace(/\s+/g, " ").trim(), summary]);
    const peers = initialLabels.get(key) ?? [];
    peers.push(row);
    initialLabels.set(key, peers);
  }
  for (const peers of initialLabels.values()) {
    if (peers.length < 2) continue;
    const byBody = new Map<string, typeof rows>();
    for (const row of peers) {
      const sameBody = byBody.get(row.body) ?? [];
      sameBody.push(row);
      byBody.set(row.body, sameBody);
    }
    const bodies = [...byBody.keys()].sort();
    for (const [index, body] of bodies.entries()) {
      // The closest earlier and later text share the longest prefixes in this group.
      const boundary = Math.max(commonPrefix(body, bodies[index - 1] ?? ""), commonPrefix(body, bodies[index + 1] ?? ""));
      const summary = bodyExcerpt(body, Math.max(0, boundary - 12));
      for (const row of byBody.get(body)!) row.option.summary = summary;
    }
  }

  // A later excerpt can match another excerpt, and the empty label is also valid body text.
  const finalLabels = new Map<string, ChatMentionOption[]>();
  for (const { option } of rows) {
    const label = (option.title + " " + option.summary).replace(/\s+/g, " ").trim();
    const peers = finalLabels.get(label) ?? [];
    peers.push(option);
    finalLabels.set(label, peers);
  }
  for (const peers of finalLabels.values()) {
    if (peers.length > 1) for (const option of peers) option.showIdentity = true;
  }
  return rows.flatMap(({ body, option }) =>
    !query || [option.title, body].some(value => value.toLocaleLowerCase().includes(query)) ? [option] : []);
}

export function ChatMentionPicker({ anchor, listId, options, active, query, search, onSearch, onKeyDown, onCompositionEnd, onPick, onDismiss }: {
  anchor: RefObject<HTMLDivElement | null>;
  listId: string;
  options: ChatMentionOption[];
  active: number;
  query: string;
  search: string | undefined;
  onSearch: (query: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  onCompositionEnd: () => void;
  onPick: (cardId: string) => void;
  onDismiss: () => void;
}) {
  const popup = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const assisted = search !== undefined;
  const activeId = options[active]?.cardId;

  useLayoutEffect(() => {
    if (assisted) input.current?.focus({ preventScroll: true });
  }, [assisted]);

  useLayoutEffect(() => {
    const panel = popup.current, composer = anchor.current;
    if (!panel || !composer) return;
    const viewport = window.visualViewport;
    function position() {
      const field = composer!.getBoundingClientRect();
      const left = (viewport?.offsetLeft ?? 0) + 8;
      const top = (viewport?.offsetTop ?? 0) + 8;
      const width = (viewport?.width ?? window.innerWidth) - 16;
      const bottom = top + (viewport?.height ?? window.innerHeight) - 16;
      const upperEdge = Math.max(top, Math.min(field.top - 4, bottom));
      const lowerEdge = Math.max(top, Math.min(field.bottom + 4, bottom));
      const above = upperEdge - top, below = bottom - lowerEdge;
      const placeAbove = below < 288 && above > below;
      const panelWidth = Math.min(field.width, width, 360);
      Object.assign(panel!.style, {
        width: panelWidth + "px",
        maxHeight: Math.min(288, placeAbove ? above : below) + "px",
        left: Math.max(left, Math.min(field.left, left + width - panelWidth)) + "px",
        top: (placeAbove ? upperEdge : lowerEdge) + "px",
        transform: placeAbove ? "translateY(-100%)" : "",
      });
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(composer);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, { capture: true, passive: true });
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
    };
  }, [anchor]);

  useLayoutEffect(() => {
    const box = list.current, row = box?.children[active];
    if (!box || !row) return;
    const bounds = box.getBoundingClientRect(), rect = row.getBoundingClientRect();
    if (rect.bottom > bounds.bottom) box.scrollTop += rect.bottom - bounds.bottom;
    else if (rect.top < bounds.top) box.scrollTop += rect.top - bounds.top;
  }, [active, activeId, query]);

  useEffect(() => {
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !popup.current?.contains(event.target) && !anchor.current?.contains(event.target)) onDismiss();
    }
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [anchor, onDismiss]);

  return createPortal(<div ref={popup} className="agent-chat-mention-picker" data-chat-layout-control>
    {assisted && <input ref={input} role="combobox" aria-label="搜索引用卡片" aria-expanded="true" aria-controls={listId}
      aria-autocomplete="list" aria-activedescendant={active < 0 ? undefined : listId + "-" + active}
      value={search} placeholder="搜索卡片" onChange={event => onSearch(event.target.value)}
      onKeyDown={onKeyDown} onCompositionEnd={onCompositionEnd} onBlur={onDismiss} />}
    <div ref={list} id={listId} className="agent-chat-mention-options" role="listbox" aria-label="引用项目卡片"
      onMouseDown={event => event.preventDefault()}>
      {options.map(({ cardId, title, summary, showIdentity }, index) =>
        <div key={cardId} id={listId + "-" + index} role="option" aria-selected={active === index} onClick={() => onPick(cardId)}>
          <strong>{title}</strong><span>{summary}</span>
          {showIdentity && <span>卡片 {cardId}</span>}
        </div>)}
    </div>
    {!options.length && <p role="status">没有匹配的卡片</p>}
  </div>, document.body);
}
