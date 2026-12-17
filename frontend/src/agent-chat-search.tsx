import { useChatText } from './chat-language';
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { CardIcon } from './card-icons';

export type ChatSearchState = 'loading' | 'failed' | 'ready';

const searchableParts = '[data-chat-search-part]';
const roleLabels = { user: '你的消息', assistant: 'AI 回答', tool: '工具记录' } as const;

type SearchMessage = { id: string; role: keyof typeof roleLabels; parts: string[] };
type SearchHit = { id: string; role: SearchMessage['role']; count: number; context: [string, string, string] };

function foldEnglish(text: string) {
  return text.replace(/[A-Z]/g, letter => letter.toLowerCase());
}

function readSearchParts(article: HTMLElement) {
  return Array.from(article.querySelectorAll(searchableParts), field => field.textContent ?? '');
}

export function chatMessageMatchesSearch(article: HTMLElement, keyword: string) {
  return keyword !== '' && readSearchParts(article).some(part => foldEnglish(part).includes(keyword));
}

function findHits(messages: SearchMessage[], keyword: string) {
  const hits: SearchHit[] = [];
  if (!keyword) return hits;
  for (const { id, role, parts } of messages) {
    let count = 0;
    let context: SearchHit['context'] | undefined;
    for (const part of parts) {
      const folded = foldEnglish(part);
      for (let index = folded.indexOf(keyword); index !== -1; index = folded.indexOf(keyword, index + keyword.length)) {
        count++;
        if (context) continue;
        const matchedEnd = index + keyword.length;
        const start = Math.max(0, index - 24);
        const end = Math.min(part.length, matchedEnd + 40);
        context = [`${start ? '…' : ''}${part.slice(start, index)}`, part.slice(index, matchedEnd),
          `${part.slice(matchedEnd, end)}${end < part.length ? '…' : ''}`];
      }
    }
    if (context) hits.push({ id, role, count, context });
  }
  return hits;
}

export function ChatConversationSearch({ state, transcript, scope, input, locatedId, invalidateLocation, close, locate }: {
  state: ChatSearchState;
  transcript: RefObject<HTMLDivElement | null>;
  scope: string;
  input: RefObject<HTMLInputElement | null>;
  locatedId: string | undefined;
  invalidateLocation: () => void;
  close: () => void;
  locate: (article: HTMLElement, keyword: string) => void;
}) {
  const ui = useChatText();
  const [messages, setMessages] = useState<SearchMessage[]>([]);
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState<string | null>();
  const composing = useRef(false);
  const lastCompositionEnd = useRef(-Infinity);
  const resultList = useRef<HTMLDivElement>(null);
  const listId = useId();
  const feedbackId = useId();
  const keyword = foldEnglish(query.trim());
  const hits = state === 'ready' ? findHits(messages, keyword) : [];
  const activeIndex = hits.findIndex(hit => hit.id === activeId);
  const activeOption = activeIndex < 0 ? undefined : `${listId}-${activeIndex}`;
  const locationLost = locatedId !== undefined && !hits.some(hit => hit.id === locatedId);

  useLayoutEffect(() => { input.current?.focus({ preventScroll: true }); }, [input]);
  useLayoutEffect(() => {
    const log = transcript.current;
    if (state !== 'ready' || log?.dataset.searchScope !== scope) {
      setMessages([]);
      return;
    }
    const readVisibleParts = () => {
      // Only designated leaves of the current rendering contribute text. Expansion mounts
      // citation titles, while tool output, source bodies and metadata are never designated.
      const messages: SearchMessage[] = [];
      for (const article of log.querySelectorAll<HTMLElement>(':scope > article[data-message-id]')) {
        const { messageId, role } = article.dataset;
        if (messageId === undefined || !(role === 'user' || role === 'assistant' || role === 'tool')) continue;
        const parts = readSearchParts(article);
        if (parts.length) messages.push({ id: messageId, role, parts });
      }
      setMessages(messages);
    };
    readVisibleParts();
    const watcher = new MutationObserver(readVisibleParts);
    watcher.observe(log, { childList: true, characterData: true, subtree: true });
    return () => watcher.disconnect();
  }, [scope, state, transcript]);
  useLayoutEffect(() => {
    if (locationLost) invalidateLocation();
  }, [invalidateLocation, locationLost]);
  useLayoutEffect(() => {
    if (activeId === undefined && hits[0]) setActiveId(hits[0].id);
    else if (typeof activeId === 'string' && activeIndex < 0) setActiveId(null);
  }, [activeId, activeIndex, hits[0]?.id]);
  useEffect(() => {
    if (!activeOption) return;
    resultList.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeOption]);

  function goTo(id: string) {
    const log = transcript.current;
    if (state !== 'ready' || log?.dataset.searchScope !== scope) return;
    const target = log.querySelector<HTMLElement>(`:scope > article[data-message-id="${CSS.escape(id)}"]`);
    // A stream can replace the displayed text before the projection observer runs.
    if (!target || !chatMessageMatchesSearch(target, keyword)) return;
    setActiveId(id);
    locate(target, keyword);
  }

  return <section role="search" aria-label={ui("搜索本对话")} className="agent-chat-search"
    onKeyDown={event => {
      if (event.defaultPrevented) return;
      if (event.nativeEvent.isComposing || event.keyCode === 229 || composing.current) {
        event.stopPropagation();
        return;
      }
      if (event.key === 'Escape') { event.preventDefault(); close(); return; }
      if (event.target !== input.current) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        const justComposed = performance.now() - lastCompositionEnd.current < 40;
        lastCompositionEnd.current = -Infinity;
        if (!justComposed && activeIndex >= 0) goTo(hits[activeIndex]!.id);
      } else if (hits.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault();
        const next = event.key === 'ArrowDown' ? (activeIndex + 1) % hits.length
          : activeIndex <= 0 ? hits.length - 1 : activeIndex - 1;
        setActiveId(hits[next]!.id);
      }
    }}>
    <div className="agent-chat-search-bar">
      <input ref={input} type="search" aria-label={ui("搜索本对话")} placeholder={ui("搜索本对话")} autoComplete="off"
        aria-controls={hits.length ? listId : undefined} aria-activedescendant={activeOption} aria-describedby={feedbackId}
        value={query} onChange={event => {
          const next = event.currentTarget.value;
          if (foldEnglish(next.trim()) !== keyword) {
            invalidateLocation();
            setActiveId(undefined);
          }
          setQuery(next);
        }}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; lastCompositionEnd.current = performance.now(); }} />
      <button className="agent-chat-search-close" type="button" aria-label={ui("关闭对话搜索")} onClick={close}><CardIcon name="关闭" /></button>
    </div>
    <p id={feedbackId} role="status">
      {state === 'loading' ? ui("正在读取对话历史…")
        : state === 'failed' ? ui("暂时无法读取对话历史。")
        : hits.length ? ui("{0} 条消息，共 {1} 处命中", hits.length, hits.reduce((sum, hit) => sum + hit.count, 0))
        : keyword ? ui("已读取的消息里没有匹配。") : ui("输入要查找的文字。")}
    </p>
    {!!hits.length && <div id={listId} ref={resultList} className="agent-chat-search-results" role="listbox" aria-label={ui("搜索结果")}>
      {hits.map(({ id, role, count, context: [before, match, after] }, index) =>
        <button type="button" role="option" tabIndex={-1} key={id} id={`${listId}-${index}`} aria-selected={id === activeId}
          onClick={() => goTo(id)}>
          <span className="agent-chat-search-result-meta"><span>{ui(roleLabels[role])}</span><span>{count} {ui("处")}</span></span>
          <span>{before}<mark>{match}</mark>{after}</span>
        </button>)}
    </div>}
  </section>;
}
