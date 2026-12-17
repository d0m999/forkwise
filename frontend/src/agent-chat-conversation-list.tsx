import { useChatText } from './chat-language';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

const stateLabels = {
  waiting: '待批准',
  running: '生成中',
  failed: '读取失败',
  external: '外部',
  draft: '有草稿',
} as const;
type ConversationState = keyof typeof stateLabels;
export type ConversationListRow = {
  id: string;
  title: string;
  states: ConversationState[];
  approvalCount: number;
  visitApproval?: () => void;
};
export type ConversationListState = 'ready' | 'loading' | 'failed' | 'denied' | 'signed-out';
const listMessages = {
  loading: '正在读取对话列表…',
  failed: '暂时无法读取对话列表。',
  denied: '当前对话范围访问受限。',
  'signed-out': '登录 Codex 后可查看对话。',
} as const;

export function ConversationList({ id, scopeControl, focusScope, state, rows, selectedId, project, pending,
  approvalChecking, select, close }: {
  id: string; scopeControl: ReactNode; focusScope: boolean; state: ConversationListState; rows: ConversationListRow[];
  selectedId: string | undefined; project: string; pending: boolean; approvalChecking: boolean;
  select: (id: string) => void; close: () => void;
}) {
  const ui = useChatText();
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<ConversationState[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterId = useId();
  const section = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const focused = useRef<HTMLElement | null>(null);
  const keyword = query.trim().toLowerCase();
  const matching = rows.filter(row =>
    (!keyword || row.title.toLowerCase().includes(keyword) || row.id.toLowerCase().includes(keyword)) &&
    (!filters.length || row.states.some(item => filters.includes(item))));

  useLayoutEffect(() => {
    const control = focusScope ? section.current?.querySelector('select') : search.current;
    control?.focus({ preventScroll: true });
  }, [focusScope]);
  useLayoutEffect(() => {
    if (focused.current && !focused.current.isConnected && document.activeElement === document.body) {
      search.current?.focus({ preventScroll: true });
      search.current?.scrollIntoView({ block: 'nearest' });
    }
  });

  return <section id={id} ref={section} className="agent-chat-conversation-list" aria-label={ui("对话列表")}
    onFocusCapture={event => { if (event.target instanceof HTMLElement) focused.current = event.target; }}
    onKeyDown={event => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (filtersOpen) {
          setFiltersOpen(false);
          filterButton.current?.focus({ preventScroll: true });
          filterButton.current?.scrollIntoView({ block: 'nearest' });
        } else close();
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const fromSearch = event.target === search.current;
      const choices = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-conversation-id]:enabled'));
      const currentIndex = choices.findIndex(choice => choice === event.target);
      const last = choices.length - 1;
      if (last < 0 || !fromSearch && currentIndex < 0) return;
      const next = event.key === 'ArrowDown' ? (currentIndex + 1) % choices.length
        : event.key === 'ArrowUp' ? currentIndex <= 0 ? last : currentIndex - 1
        : !fromSearch && event.key === 'Home' ? 0
        : !fromSearch && event.key === 'End' ? last : undefined;
      if (next !== undefined) {
        event.preventDefault();
        choices[next]?.focus();
      }
    }}>
    <div className="agent-chat-list-controls">
      {scopeControl}
      <div className="agent-chat-list-query">
        <input ref={search} type="search" aria-label={ui("查找对话")} placeholder={ui("按名称或编号查找")}
          value={query} onChange={event => setQuery(event.target.value)} />
        <button type="button" ref={filterButton} aria-label={ui("状态筛选")} aria-expanded={filtersOpen}
          aria-controls={filterId} onClick={() => setFiltersOpen(open => !open)}>{ui("状态")}{filters.length ? ` ${filters.length}` : ''}
        </button>
        <button type="button" aria-label={ui("重置筛选")} onClick={() => {
          setQuery('');
          setFilters([]);
          setFiltersOpen(false);
          search.current?.focus({ preventScroll: true });
        }}>{ui("重置")}</button>
      </div>
      <div id={filterId} role="group" aria-label={ui("状态筛选")} className="agent-chat-list-filters" hidden={!filtersOpen}>
        {(Object.keys(stateLabels) as ConversationState[]).map(item => <label key={item}>
          <input type="checkbox" checked={filters.includes(item)} onChange={event => {
            const checked = event.target.checked;
            setFilters(previous => checked ? [...previous, item] : previous.filter(filter => filter !== item));
          }} />{ui(stateLabels[item])}
        </label>)}
      </div>
    </div>
    <div className="agent-chat-list-results">
      {state !== 'ready' ? <p className="agent-chat-session-empty" role="status">{ui(listMessages[state])}</p>
        : matching.length ? <ul role="list" aria-label={ui("会话")}>
          {matching.map(row => <li key={row.id} data-current={row.id === selectedId || undefined}>
            <button type="button" className="agent-chat-list-select" data-conversation-id={row.id}
              aria-current={row.id === selectedId || undefined} disabled={pending}
              onClick={() => select(row.id)}>
              <span className="agent-chat-session-title" title={row.title}>{row.title}</span>
              <span className="agent-chat-session-project" title={project}>{project}</span>
              {row.states.length > 0 && <span className="agent-chat-list-states">
                {row.states.map(item => <span key={item} className="agent-chat-session-state" data-state={item}>
                  <span>{item === 'waiting' && row.approvalCount ? ui("待批准 {0}", row.approvalCount) : ui(stateLabels[item])}</span>
                  {item === 'waiting' && !row.approvalCount && <span>{ui("待核验")}</span>}
                </span>)}
              </span>}
            </button>
            {row.visitApproval && <button type="button" className="agent-chat-list-approval"
              aria-label={ui("查看待批准请求 · {0}", row.title)} aria-disabled={approvalChecking || undefined}
              disabled={pending} onClick={() => { if (!approvalChecking) row.visitApproval?.(); }}>{ui("查看审批")}</button>}
          </li>)}
        </ul> : <p className="agent-chat-session-empty" role="status">
          {rows.length ? ui("没有符合筛选条件的对话。") : ui("当前范围暂无对话。")}
        </p>}
    </div>
  </section>;
}
