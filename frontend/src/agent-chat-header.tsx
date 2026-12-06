import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { CardIcon } from './card-icons';

type ConversationRow = {
  id: string;
  title: string;
  project: string;
  status?: { kind: 'waiting' | 'running' | 'failed' | 'external'; text: string };
  select: () => void;
};
type MenuAction = { label: string; run: () => void; disabled?: boolean; hint?: string; danger?: boolean };
type Popup = 'conversations' | 'more' | { diagnosticScope: string };

// Lucide outlines. See prototype/open-canvas-r2-20261011/vendor/LICENSE-lucide.txt.
function HeaderIcon({ name }: { name: 'chat' | 'down' | 'new' | 'expand' | 'restore' | 'waiting' | 'running' | 'failed' | 'external' }) {
  const paths = {
    chat: 'M7.9 20A9 9 0 1 0 4 16.1L2 22Z',
    down: 'm6 9 6 6 6-6',
    new: 'M5 12h14m-7-7v14',
    expand: 'M15 3h6v6m0-6-7 7M9 21H3v-6m0 6 7-7',
    restore: 'M21 3l-7 7m0-6v6h6M3 21l7-7m-6 0h6v6',
    waiting: 'M12 22s7-3 7-9V6l-7-4-7 4v7c0 6 7 9 7 9Zm0-14v4m0 4h.01',
    running: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-14v4l3 2',
    failed: 'M10.3 3.9 2.2 18a2 2 0 0 0 1.7 3h16.2a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0ZM12 9v4m0 4h.01',
    external: 'M15 3h6v6m0-6-9 9m5 0v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h7',
  };
  const size = name === 'new' || name === 'expand' || name === 'restore' ? 20 : 16;
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

function movePopupFocus(event: KeyboardEvent, items: HTMLButtonElement[]) {
  if (!items.length || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const index = items.indexOf(document.activeElement as HTMLButtonElement);
  const last = items.length - 1;
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? last :
    event.key === 'ArrowDown' ? (index + 1) % items.length : index <= 0 ? last : index - 1;
  items[next]?.focus();
}

export function ChatHeader({ open, title, project, selectedId, scopeControl, scopeReady, rows, approvalCount, hasUnverifiedApproval,
  pending, create, createDisabled, actions, diagnostics, full, toggleFull, close, conversationTrigger, moreTrigger }: {
  open: boolean; title: string; project: string; selectedId: string | undefined; scopeControl: ReactNode; scopeReady: boolean;
  rows: ConversationRow[]; approvalCount: number; hasUnverifiedApproval: boolean; pending: boolean;
  create: () => void; createDisabled: boolean; actions: MenuAction[]; full: boolean; toggleFull: () => void; close: () => void;
  diagnostics: { scope: string; render: (visible: boolean) => ReactNode } | undefined;
  conversationTrigger: RefObject<HTMLButtonElement | null>; moreTrigger: RefObject<HTMLButtonElement | null>;
}) {
  const [popup, setPopup] = useState<Popup>();
  const [activeOption, setActiveOption] = useState<string>();
  const [compact, setCompact] = useState(false);
  const header = useRef<HTMLElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const focusedPopupControl = useRef<HTMLElement | null>(null);
  const fullButton = useRef<HTMLButtonElement>(null);
  const restoreFullFocus = useRef(false);
  const listId = useId();
  const menuId = useId();
  const diagnosticsId = useId();
  const diagnosticsTitleId = useId();
  const detailsId = useId();
  const approvalStatusId = useId();
  const fullLabel = full ? '还原侧栏' : '占满内容区';
  const popupTrigger = popup === 'conversations' ? conversationTrigger : moreTrigger;
  const showingDiagnostics = open && typeof popup === 'object' && popup.diagnosticScope === diagnostics?.scope;
  const activeId = rows.some(row => row.id === activeOption) ? activeOption : selectedId ?? rows[0]?.id;
  const hasApproval = approvalCount > 0 || hasUnverifiedApproval;

  function dismiss(restoreFocus = false) {
    focusedPopupControl.current = null;
    if (restoreFocus) popupTrigger.current?.focus({ preventScroll: true });
    setPopup(undefined);
  }

  useLayoutEffect(() => {
    const element = header.current;
    if (!open || !element) { setPopup(undefined); return; }
    const measure = () => {
      const next = element.getBoundingClientRect().width <= 340;
      if (next && document.activeElement === fullButton.current) moreTrigger.current?.focus({ preventScroll: true });
      setCompact(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [open, moreTrigger]);

  useLayoutEffect(() => {
    if (!open || !popup) return;
    if (typeof popup === 'object' && !showingDiagnostics) {
      if (document.activeElement === document.body || focusedPopupControl.current)
        moreTrigger.current?.focus({ preventScroll: true });
      setPopup(undefined);
      return;
    }
    const element = popover.current;
    const first = popup === 'conversations'
      ? element?.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]:enabled') ??
        element?.querySelector<HTMLElement>('[role="option"]:enabled, select')
      : element?.querySelector<HTMLElement>(showingDiagnostics ? 'h3' : 'button:enabled');
    first?.focus();
  }, [open, popup, showingDiagnostics, moreTrigger]);

  useLayoutEffect(() => {
    const previous = focusedPopupControl.current;
    if (!open || !popup) { focusedPopupControl.current = null; return; }
    if (!previous || previous.isConnected || document.activeElement !== document.body) return;
    focusedPopupControl.current = null;
    const selected = popover.current?.querySelector<HTMLElement>(showingDiagnostics ? 'h3' : '[role="option"][aria-selected="true"]:enabled');
    (selected ?? popupTrigger.current)?.focus({ preventScroll: true });
    selected?.scrollIntoView({ block: 'nearest' });
  });

  useLayoutEffect(() => {
    if (!restoreFullFocus.current) return;
    const stillCompact = (header.current?.getBoundingClientRect().width ?? 0) <= 340;
    if (!stillCompact && !fullButton.current) return;
    restoreFullFocus.current = false;
    (stillCompact ? moreTrigger.current : fullButton.current)?.focus({ preventScroll: true });
  }, [compact, full, moreTrigger]);

  useEffect(() => {
    if (!popup) return;
    const clickAway = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || header.current?.contains(target)) return;
      const startedInside = popover.current?.contains(document.activeElement);
      const anchor = popupTrigger.current;
      setPopup(undefined);
      if (startedInside) window.requestAnimationFrame(() => {
        if (document.activeElement === document.body && anchor?.isConnected) anchor.focus({ preventScroll: true });
      });
    };
    document.addEventListener('pointerdown', clickAway, true);
    return () => document.removeEventListener('pointerdown', clickAway, true);
  }, [popup, popupTrigger]);

  return <header className="agent-chat-header" ref={header}
    onFocusCapture={event => {
      focusedPopupControl.current = event.target instanceof HTMLElement && popover.current?.contains(event.target) ? event.target : null;
    }}
    onBlur={event => {
      if (!popup || event.relatedTarget === popupTrigger.current ||
        (event.relatedTarget instanceof Node && popover.current?.contains(event.relatedTarget))) return;
      if (event.relatedTarget) dismiss();
    }}
    onKeyDown={event => {
      if (popup && event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); dismiss(true); }
    }}>
    <h2 id="agent-chat-title" className="agent-chat-live-status">Codex 对话</h2>
    <button type="button" className="agent-chat-switcher" aria-label="对话列表" aria-describedby={hasApproval ? `${detailsId} ${approvalStatusId}` : detailsId}
      aria-haspopup="listbox" aria-expanded={popup === 'conversations'} aria-controls={popup === 'conversations' ? listId : undefined}
      data-conversation-id={selectedId} ref={conversationTrigger} disabled={!scopeReady}
      onClick={() => {
        setActiveOption(selectedId ?? rows[0]?.id);
        setPopup(popup === 'conversations' ? undefined : 'conversations');
      }}>
      <HeaderIcon name="chat" />
      <span id={detailsId} className="agent-chat-switcher-copy">
        <span className="agent-chat-switcher-title" title={title}>{title}</span>
        <span className="agent-chat-switcher-project" title={project}>{project}</span>
      </span>
      {hasApproval && <BackgroundApprovalStatus count={approvalCount} unverified={hasUnverifiedApproval} descriptionId={approvalStatusId} />}
      <HeaderIcon name="down" />
    </button>
    <div className="agent-chat-header-actions">
      <button type="button" aria-label="新建对话" title="新建对话" disabled={createDisabled} onClick={() => { dismiss(); create(); }}>
        <HeaderIcon name="new" />
      </button>
      <button type="button" aria-label="更多对话操作" title="更多对话操作" ref={moreTrigger}
        aria-haspopup={showingDiagnostics ? 'dialog' : 'menu'} aria-expanded={popup === 'more' || showingDiagnostics}
        aria-controls={showingDiagnostics ? diagnosticsId : popup === 'more' ? menuId : undefined}
        onClick={() => {
          if (popup === 'more' || showingDiagnostics) dismiss(true);
          else setPopup('more');
        }}><CardIcon name="更多" /></button>
      {!compact && <button type="button" data-chat-layout-control ref={fullButton} aria-label={fullLabel} title={fullLabel}
        aria-pressed={full} onClick={toggleFull}><HeaderIcon name={full ? 'restore' : 'expand'} /></button>}
      <button type="button" data-chat-layout-control data-chat-close aria-label="关闭对话面板" title="关闭对话面板"
        onClick={close}><CardIcon name="关闭" /></button>
    </div>
    {popup === 'conversations' && <div className="agent-chat-header-popover agent-chat-session-popup" ref={popover}>
      {scopeControl && <div className="agent-chat-scope">{scopeControl}</div>}
      <div id={listId} className="agent-chat-session-options" role="listbox" aria-label="对话列表"
        onKeyDown={event => movePopupFocus(event, Array.from(event.currentTarget.querySelectorAll('button:enabled')))}>
        {rows.map(row => <button role="option" type="button" key={row.id} data-conversation-id={row.id}
          aria-selected={row.id === selectedId} tabIndex={row.id === activeId ? 0 : -1} disabled={pending}
          onFocus={() => setActiveOption(row.id)} onClick={() => { dismiss(true); row.select(); }}>
          <span className="agent-chat-session-top"><span title={row.title}>{row.title}</span>
            {row.status && <span className="agent-chat-session-state" data-state={row.status.kind}>
              <HeaderIcon name={row.status.kind} />{row.status.text}
            </span>}
          </span>
          <span className="agent-chat-session-project">{row.project}</span>
        </button>)}
      </div>
      {!rows.length && <p className="agent-chat-session-empty">暂无对话</p>}
    </div>}
    {popup === 'more' && <div id={menuId} className="agent-chat-header-popover agent-chat-more-menu" role="menu"
      aria-label="更多对话操作" ref={popover}
      onKeyDown={event => movePopupFocus(event, Array.from(event.currentTarget.querySelectorAll('button:enabled')))}>
      {compact && <button type="button" role="menuitemcheckbox" aria-checked={full} tabIndex={-1} onClick={() => {
        dismiss(true);
        restoreFullFocus.current = true;
        toggleFull();
      }}><HeaderIcon name={full ? 'restore' : 'expand'} />{fullLabel}</button>}
      {actions.map(action => <button type="button" role="menuitem" tabIndex={-1} key={action.label} title={action.hint}
        data-danger={action.danger || undefined} disabled={action.disabled} onClick={() => { dismiss(true); action.run(); }}>
        {action.label}
      </button>)}
      {diagnostics && <button type="button" role="menuitem" aria-haspopup="dialog" tabIndex={-1} className="agent-chat-diagnostics-entry"
        onClick={() => setPopup({ diagnosticScope: diagnostics.scope })}>诊断信息</button>}
    </div>}
    {diagnostics && <div id={diagnosticsId} className="agent-chat-header-popover agent-chat-diagnostics" role="dialog"
      aria-labelledby={diagnosticsTitleId} hidden={!showingDiagnostics} ref={showingDiagnostics ? popover : undefined}>
      {showingDiagnostics && <h3 id={diagnosticsTitleId} tabIndex={-1}>诊断信息</h3>}
      {diagnostics.render(showingDiagnostics)}
    </div>}
  </header>;
}

export function BackgroundApprovalStatus({ count, unverified, descriptionId }: {
  count: number; unverified: boolean; descriptionId: string;
}) {
  return <>
    {(count > 0 || unverified) && <span className="agent-chat-session-state" data-state="waiting" aria-hidden="true">
      <HeaderIcon name="waiting" />
      <span className="agent-chat-session-badge-text">
        <span>{count ? `${count} 待批准` : '待批准'}</span>
        {count > 0 && unverified && <span>待核验</span>}
      </span>
    </span>}
    <span id={descriptionId} className="agent-chat-live-status">
      {count > 0 && `后台有 ${count} 项待批准。`}{unverified && ' 后台有待批准请求，详情待核验。'}
    </span>
  </>;
}

export function RemoveConversationDialog({ title, project, canRemove, keep, remove }: {
  title: string; project: string; canRemove: boolean; keep: () => void; remove: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    keepButton.current?.focus();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="agent-chat-remove-dialog" aria-labelledby={titleId} aria-describedby={descriptionId}
    onCancel={event => { event.preventDefault(); keep(); }}>
    <h3 id={titleId}>从见岔列表移除对话</h3>
    <div id={descriptionId}>
      <p>将移除「{title}」（{project}）的见岔入口。</p>
      <p>原始会话文件和画布卡片会保留。</p>
      {!canRemove && <p>当前会话暂时无法移除。</p>}
    </div>
    <div className="agent-chat-remove-actions">
      <button type="button" ref={keepButton} onClick={keep}>保留会话</button>
      <button type="button" disabled={!canRemove} onClick={remove}>从见岔列表移除</button>
    </div>
  </dialog>;
}
