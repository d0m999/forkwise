import { useMessages } from './workspace-language';
import { useTooltips } from './workspace-appearance';
import { useEffect, useId, useRef } from 'react';

export type TopbarContextAction = { id: string; label: string; shortLabel?: string; run: () => void | Promise<void> };

export function TopbarContext({ actions, open, onOpenChange }: {
  actions: TopbarContextAction[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useMessages();
  const tooltips = useTooltips();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const primaryButton = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const primary = actions[0];
  const rest = actions.slice(1);

  useEffect(() => {
    if (!open) return;
    const first = root.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)');
    first?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) onOpenChange(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onOpenChange(false);
      trigger.current?.focus({ preventScroll: true });
    };
    document.addEventListener('pointerdown', outside);
    window.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('keydown', escape, true);
    };
  }, [open]);

  if (!primary) return null;

  async function activate(action: TopbarContextAction) {
    onOpenChange(false);
    try {
      await action.run();
    } finally {
      requestAnimationFrame(() => {
        const active = document.activeElement;
        const targetVisible = active instanceof HTMLElement && active !== document.body && active !== document.documentElement &&
          active.isConnected && active.getClientRects().length > 0 && getComputedStyle(active).visibility !== 'hidden' &&
          !active.closest('[hidden], [inert]');
        const fallback = trigger.current ?? primaryButton.current;
        if (!targetVisible) fallback?.focus({ preventScroll: true });
      });
    }
  }

  return <div className="topbar-context" ref={root} data-popover-root onKeyDown={event => {
    if (!open) return;
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      if (event.key === 'Enter') event.preventDefault();
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      onOpenChange(false);
      const controls = [...document.querySelectorAll<HTMLButtonElement>('.topbar button:not(:disabled)')]
        .filter(item => item.offsetParent !== null && item.tabIndex >= 0 && getComputedStyle(item).visibility !== 'hidden' && !item.closest('[role="menu"]'));
      const index = controls.indexOf(trigger.current!);
      controls[Math.max(0, Math.min(controls.length - 1, index + (event.shiftKey ? -1 : 1)))]?.focus({ preventScroll: true });
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const items = [...(root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
      event.key === 'ArrowDown' ? (index + 1 + items.length) % items.length : (index <= 0 ? items.length : index) - 1;
    items.forEach((item, itemIndex) => { item.tabIndex = itemIndex === next ? 0 : -1; });
    items[next]?.focus({ preventScroll: true });
  }}>
    <button ref={primaryButton} type="button" className="topbar-context-primary" aria-label={primary.label}
      title={tooltips ? primary.label : undefined} onClick={() => { onOpenChange(false); void primary.run(); }}>
      {primary.shortLabel ? <><span className="topbar-full-label">{primary.label}</span><span className="topbar-short-label">{primary.shortLabel}</span></> : primary.label}
    </button>
    {!!rest.length && <>
      <button ref={trigger} type="button" className="topbar-context-more" aria-label={t.context} aria-haspopup="menu"
        aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => onOpenChange(!open)}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
      </button>
      <div id={menuId} className="topbar-context-menu" role="menu" aria-label={t.context} hidden={!open}>
        {rest.map((action, index) => <button key={action.id} type="button" role="menuitem" tabIndex={index ? -1 : 0} onClick={() => { void activate(action); }}>{action.label}</button>)}
      </div>
    </>}
  </div>;
}
