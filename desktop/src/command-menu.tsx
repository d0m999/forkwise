import { useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

// 所有非模态菜单只认仍可见的原入口。Tab 交给浏览器从触发器接着走，外点不补发点击。
export function useMenu(active: boolean, trigger: RefObject<HTMLButtonElement | null>,
  menu: RefObject<HTMLDivElement | null>, dismiss: () => void) {
  const close = useRef(dismiss);
  close.current = dismiss;
  useLayoutEffect(() => {
    const popup = menu.current, anchor = trigger.current;
    if (!active || !popup || !anchor) return;
    const buttons = () => [...popup.querySelectorAll<HTMLButtonElement>("button:enabled")];
    const valid = () => anchor.isConnected && !anchor.disabled && !anchor.closest("[inert]") && anchor.getClientRects().length > 0;
    const stop = new AbortController();
    const options = { capture: true, signal: stop.signal };
    const inside = (event: Event) => event.composedPath().includes(popup) || event.composedPath().includes(anchor);
    const outside = (event: Event) => { if (!inside(event) && !document.querySelector("dialog:modal")) close.current(); };
    const resize = new ResizeObserver(() => { if (!valid()) close.current(); });
    resize.observe(anchor);
    const returnToTrigger = () => {
      if (valid()) {
        anchor.focus({ preventScroll: true });
        if (anchor.closest(".actions-bar")) anchor.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
      close.current();
    };
    popup.addEventListener("fw-menu-unavailable", returnToTrigger, options);
    document.addEventListener("pointerdown", outside, options);
    document.addEventListener("focusin", outside, options);
    document.addEventListener("keydown", event => {
      if (event.isComposing || event.keyCode === 229 || !inside(event) || document.querySelector("dialog:modal")) return;
      if (event.key === "Escape" || event.key === "Tab") {
        if (event.key === "Escape") event.preventDefault();
        event.stopImmediatePropagation();
        returnToTrigger();
        return;
      }
      if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const items = buttons(), count = items.length;
      if (!count) return;
      const current = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? count - 1 :
        (current + count + (event.key === "ArrowDown" ? 1 : -1)) % count;
      items[next]!.focus();
    }, options);
    if (!popup.contains(document.activeElement)) (buttons()[0] ?? popup).focus();
    return () => { stop.abort(); resize.disconnect(); };
  }, [active, trigger, menu]);
}

export function CanvasMenu({ label, name, icon, items }: {
  label: string; name: string; icon: ReactNode; items: { label: string; disabled?: boolean; run(): void }[];
}) {
  const [open, setOpen] = useState(false);
  const id = useId(), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  useMenu(open, trigger, menu, () => setOpen(false));
  useLayoutEffect(() => {
    if (open) trigger.current?.closest("main")?.querySelector(".canvas")?.dispatchEvent(new Event("fw-project-overlays"));
  }, [open]);
  return <>
    <button ref={trigger} aria-label={label} title={label} aria-expanded={open} aria-haspopup="menu"
      aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>{icon}</button>
    {open && createPortal(<div className="island canvas-menu" role="menu" aria-label={name} id={id} tabIndex={-1} ref={menu}
      onFocus={event => { if (event.target !== event.currentTarget) event.target.scrollIntoView({ block: "nearest" }); }}>
      {items.map(item => <button key={item.label} role="menuitem" disabled={item.disabled} tabIndex={-1}
        onClick={() => {
          trigger.current?.focus({ preventScroll: true });
          setOpen(false);
          item.run();
        }}>{item.label}</button>)}
    </div>, trigger.current!.closest("main")!)}
  </>;
}
