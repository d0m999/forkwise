import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";

export type ChatMentionCandidate = { cardId: string; title: string; summary: string };

export function ChatMentionPicker({ anchor, listId, options, active, search, onSearch, onKeyDown, onCompositionEnd, onPick, onDismiss }: {
  anchor: RefObject<HTMLDivElement | null>;
  listId: string;
  options: ChatMentionCandidate[];
  active: number;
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
  }, [active, options]);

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
      {options.map(({ cardId, title, summary }, index) =>
        <div key={cardId} id={listId + "-" + index} role="option" aria-selected={active === index} onClick={() => onPick(cardId)}>
          <strong>{title}</strong><span>{summary || "正文为空"}</span>
        </div>)}
    </div>
    {!options.length && <p role="status">没有匹配的卡片</p>}
  </div>, document.body);
}
