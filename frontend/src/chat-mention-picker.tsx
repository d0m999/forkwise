import { chatText, useChatText } from "./chat-language";
import type { Language } from "./workspace-language";
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";

export type ChatMentionCandidate = { cardId: string; title: string; body: string; reading: boolean; selected: boolean };
type ChatMentionOption = Omit<ChatMentionCandidate, "body"> & { summary: string; showIdentity: boolean; status: string };
type MentionRow = { body: string; option: ChatMentionOption };

function bodyFragment(body: string, start: number, limit: RegExp) {
  if (/[\uDC00-\uDFFF]/u.test(body.charAt(start)) && /[\uD800-\uDBFF]/u.test(body.charAt(start - 1))) start--;
  return { start, text: body.slice(start).match(limit)![0] };
}

function bodyExcerpt(body: string, empty: string, offset = 0) {
  const { start, text: excerpt } = bodyFragment(body, offset, /^.{0,96}/u);
  return (start ? "…" : "") + excerpt + (start + excerpt.length < body.length ? "…" : "") || empty;
}

function commonPrefix(left: string, right: string) {
  let end = 0;
  while (end < left.length && left[end] === right[end]) end++;
  return end;
}

function groupRows(rows: MentionRow[], keyFor: (row: MentionRow) => string) {
  const groups = new Map<string, MentionRow[]>();
  for (const row of rows) {
    const key = keyFor(row);
    const peers = groups.get(key) ?? [];
    peers.push(row);
    groups.set(key, peers);
  }
  return groups;
}

function includeEarlierText(peers: MentionRow[], ui: ReturnType<typeof chatText>) {
  const textRows = peers.filter(row => row.body);
  if (!textRows.length) return;
  if (textRows.length !== peers.length) {
    for (const { option } of textRows) option.summary = ui("正文摘录「{0}」", option.summary);
  }
  const bodies = [...new Set(textRows.map(row => row.body))].sort();
  if (bodies.length < 2) return;
  const fork = commonPrefix(bodies[0]!, bodies.at(-1)!);
  const groups = groupRows(textRows, row => bodyFragment(row.body, Math.max(0, fork - 8), /^.{0,24}/u).text);
  // This window contains the first differing character, so every subgroup is smaller.
  for (const [fragment, group] of groups) {
    for (const { option } of group) option.summary = "「" + fragment + "」 · " + option.summary;
    if (group.length > 1) includeEarlierText(group, ui);
  }
}

function optionName({ title, summary, cardId, showIdentity, status }: ChatMentionOption, card: string) {
  return (title + " " + status + " " + summary + (showIdentity ? " " + card + " " + cardId : "")).replace(/\s+/g, " ").trim();
}

export function matchingChatMentions(cards: ChatMentionCandidate[], query: string, language: Language): ChatMentionOption[] {
  const ui = chatText(language);
  const rows = cards.map(({ cardId, title, body, reading, selected }) => ({
    body, option: { cardId, title: title || ui("未命名卡片"), reading: !query && reading, selected: !query && selected, summary: bodyExcerpt(body, ui("正文为空")), showIdentity: false, status: "" },
  }));
  const initialLabels = groupRows(rows, ({ option }) => JSON.stringify([option.title.replace(/\s+/g, " ").trim(), option.summary]));
  for (const peers of initialLabels.values()) {
    if (peers.length < 2) continue;
    const byBody = groupRows(peers, row => row.body);
    const bodies = [...byBody.keys()].sort();
    for (const [index, body] of bodies.entries()) {
      // The closest earlier and later text share the longest prefixes in this group.
      const boundary = Math.max(commonPrefix(body, bodies[index - 1] ?? ""), commonPrefix(body, bodies[index + 1] ?? ""));
      const summary = bodyExcerpt(body, ui("正文为空"), Math.max(0, boundary - 12));
      for (const row of byBody.get(body)!) row.option.summary = summary;
    }
  }

  for (const peers of groupRows(rows, ({ option }) => optionName(option, ui("卡片"))).values()) {
    if (peers.length > 1) includeEarlierText(peers, ui);
  }
  // 同名同文保留身份行，再复查状态文字与另一张卡正文拼成同名的情况。
  for (const peers of groupRows(rows, ({ option }) => optionName(option, ui("卡片"))).values()) {
    if (peers.length > 1) for (const { option } of peers) option.showIdentity = true;
  }
  const english = language === "en";
  const readingLabel = english ? "Reading" : "正在读";
  const selectedLabel = english ? "Selected on canvas" : "画布选中";
  const bothLabel = english ? "Reading · Selected" : "正在读 · 已选中";
  for (const { option } of rows) {
    if (option.reading) option.status = option.selected ? bothLabel : readingLabel;
    else if (option.selected) option.status = selectedLabel;
  }
  // Recheck the actual names because a body can contain the same words as an identity line.
  while (true) {
    const sharedNames = [...groupRows(rows, ({ option }) => optionName(option, ui("卡片"))).values()];
    const unresolved = sharedNames.flatMap(peers => peers.length > 1 ? peers.filter(({ option }) => !option.showIdentity) : []);
    if (!unresolved.length) break;
    for (const { option } of unresolved) option.showIdentity = true;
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
  const ui = useChatText();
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
    {assisted && <input ref={input} role="combobox" aria-label={ui("搜索引用卡片")} aria-expanded="true" aria-controls={listId}
      aria-autocomplete="list" aria-activedescendant={active < 0 ? undefined : listId + "-" + active}
      value={search} placeholder={ui("搜索卡片")} onChange={event => onSearch(event.target.value)}
      onKeyDown={onKeyDown} onCompositionEnd={onCompositionEnd} onBlur={onDismiss} />}
    <div ref={list} id={listId} className="agent-chat-mention-options" role="listbox" aria-label={ui("引用项目卡片")}
      onMouseDown={event => event.preventDefault()}>
      {options.map(({ cardId, title, summary, showIdentity, status }, index) =>
        <div key={cardId} id={listId + "-" + index} role="option" aria-selected={active === index} onClick={() => onPick(cardId)}>
          <strong>{title}</strong>
          {status && <span>{status}</span>}
          <span>{summary}</span>
          {showIdentity && <span>{ui("卡片")} {cardId}</span>}
        </div>)}
    </div>
    {!options.length && <p role="status">{ui("没有匹配的卡片")}</p>}
  </div>, document.body);
}
