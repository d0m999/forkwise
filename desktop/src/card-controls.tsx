import { useLayoutEffect, useRef, useState } from "react";
import { Eye, EyeOff, MessageSquarePlus, NotebookPen, Trash2 } from "lucide-react";
import type { CardIndex } from "./commands";
import type { Translate } from "./preferences";

export function CardControls({ card, interact, editing, titleLocked, paused, bounds, begin, type, done, composition, open, preview, attach, remove, t }: {
  card: CardIndex;
  interact(): void;
  editing: boolean;
  titleLocked: boolean;
  paused: boolean;
  bounds(): DOMRect | undefined;
  begin(): void;
  type(value: string, height: number): void;
  done(): void;
  composition(active: boolean): void;
  open(): void;
  preview(): void;
  attach(): void;
  remove(): void;
  t: Translate;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    let id: number;
    const place = () => {
      const rect = bounds();
      const box = bar.current;
      if (box && (!rect || !rect.width)) box.hidden = !editing;
      if (box && rect && rect.width) {
        const pane = document.querySelector(".canvas")!.getBoundingClientRect();
        const visible = rect.right >= pane.left && rect.left <= pane.right && rect.bottom >= pane.top && rect.top < pane.bottom;
        box.hidden = !visible && !editing;
        box.style.width = editing ? Math.max(96, Math.min(rect.width, pane.width - 12)) + "px" : "";
        const anchor = editing ? rect.left : rect.left + (rect.width - box.offsetWidth) / 2;
        const left = Math.max(pane.left + 4, Math.min(pane.right - box.offsetWidth - 4, anchor));
        // 只避让横向相交的控件。移动浮栏或收窄标题可视高度，不移动画布和卡片。
        let ceiling = pane.top + 4, floor = pane.bottom - 4;
        for (const control of document.querySelectorAll(".topbar > *, .topbar nav, .actions-bar, .service, .feedback")) {
          const bounds = control.getBoundingClientRect();
          if (!bounds.width || bounds.right <= left - 4 || bounds.left >= left + box.offsetWidth + 4) continue;
          if (control.closest(".topbar")) ceiling = Math.max(ceiling, bounds.bottom + 6);
          else floor = Math.min(floor, bounds.top - 6);
        }
        if (title.current) title.current.style.maxHeight = Math.min(window.innerHeight * .6, floor - ceiling) + "px";
        const above = rect.top - box.offsetHeight - 6;
        const top = editing ? rect.top : above >= ceiling ? above
          : rect.top + card.item.pose.height * rect.width / card.item.pose.width + 6;
        box.style.left = left + "px";
        box.style.top = Math.max(ceiling, Math.min(floor - box.offsetHeight, top)) + "px";
        if (!ready) setReady(true);
      }
      id = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(id);
  });
  useLayoutEffect(() => {
    if (!editing || !ready || !title.current) return;
    title.current.style.height = "auto";
    title.current.style.height = title.current.scrollHeight + "px";
    title.current.focus();
    title.current.select();
  }, [editing, ready]);
  const label = t("编辑标题", "Edit title");
  const body = t("写字板", "Writing board");
  const visible = card.appearance?.showPreview !== false;
  const toggle = visible ? t("关闭正文预览", "Hide body preview") : t("开启正文预览", "Show body preview");
  const annotation = t("添加随动批注", "Add attached annotation");
  const deletion = t("删除卡片", "Delete card");
  return <div ref={bar} onPointerDownCapture={interact} onInputCapture={interact}
    onKeyDownCapture={event => { if (event.key !== "Tab") interact(); }} className={editing ? "title-anchor" : "card-tools island"} style={{ visibility: ready ? "visible" : "hidden" }}>
    {editing ? <textarea ref={title} className="card-title-editor" rows={1} maxLength={200000}
      aria-label={label} placeholder={t("未命名卡片", "Untitled card")} defaultValue={card.title}
      onInput={event => {
        const field = event.currentTarget;
        // 屏幕上的输入框随视口缩放，持久高度取未缩放卡片内宽的排版结果。
        field.style.width = card.item.pose.width - 2 + "px";
        field.style.height = "auto";
        const necessary = field.scrollHeight + 2;
        field.style.width = "";
        field.style.height = field.scrollHeight + "px";
        type(field.value, Math.max(52, necessary));
      }} onCompositionStart={() => { composing.current = true; composition(true); }}
      onCompositionEnd={() => { composing.current = false; composition(false); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing || event.keyCode === 229 || composing.current) return;
        if (event.key === "Escape" || event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          done();
        }
      }} onBlur={event => {
        // Chromium 可在 Tab 切走焦点时只发 blur，标题框保留最后一次 input 的值。
        // 输入法候选窗暂时取得系统焦点时，文档内的活动输入框仍未改变。
        if (composing.current) {
          if (document.activeElement === event.currentTarget) return;
          composing.current = false;
          composition(false);
        }
        done();
      }} /> : <>
      <button disabled={titleLocked} onClick={begin}>{label}</button>
      <button aria-label={body} title={body} onClick={open}><NotebookPen /></button>
      <button disabled={paused} aria-label={toggle} title={toggle} onClick={preview}>{visible ? <EyeOff /> : <Eye />}</button>
      <button disabled={paused} aria-label={annotation} title={annotation} onClick={attach}><MessageSquarePlus /></button>
      <button disabled={paused} aria-label={deletion} title={deletion} onClick={remove}><Trash2 /></button>
    </>}
  </div>;
}
