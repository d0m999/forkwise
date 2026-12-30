import { useLayoutEffect, useRef } from "react";
import { Eye, EyeOff, MessageSquarePlus, NotebookPen, Pin, Quote, Trash2 } from "lucide-react";
import type { CardIndex } from "./commands";
import { revealCardTool } from "./canvas-overlays";
import type { Translate } from "./preferences";

function titleHeight(ruler: HTMLTextAreaElement, value: string, width: number) {
  ruler.style.width = width - 2 + "px";
  ruler.value = value;
  return Math.max(52, ruler.scrollHeight + 2);
}

// 恢复草稿时原编辑器可能已经卸载，复用输入时的排版，避免依赖当前选区。
export function measureTitle(value: string, width: number, placeholder: string) {
  const anchor = document.createElement("div");
  anchor.className = "title-anchor";
  const ruler = document.createElement("textarea");
  ruler.className = "card-title-measure";
  ruler.rows = 1;
  ruler.inert = true;
  ruler.placeholder = placeholder;
  anchor.append(ruler);
  document.body.append(anchor);
  try {
    return titleHeight(ruler, value, width);
  } finally {
    anchor.remove();
  }
}

export function CardControls({ card, interact, editing, titleLocked, paused, begin, titleWidth, type, done, composition, open, preview, attach, include, remove, t }: {
  card: CardIndex;
  interact(): void;
  editing: boolean;
  titleLocked: boolean;
  paused: boolean;
  begin(): void;
  titleWidth(): number;
  type(value: string, height: number, width: number): void;
  done(): void;
  composition(active: boolean): void;
  open(): void;
  preview(): void;
  attach(): void;
  include(pin: boolean): void;
  remove(): void;
  t: Translate;
}) {
  const title = useRef<HTMLTextAreaElement>(null);
  const measure = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const field = title.current;
    if (!editing || !field) return;
    field.focus();
    field.select();
  }, [editing]);
  const label = t("编辑标题", "Edit title");
  const body = t("写字板", "Writing board");
  const visible = card.appearance?.showPreview !== false;
  const toggle = visible ? t("关闭正文预览", "Hide body preview") : t("开启正文预览", "Show body preview");
  const annotation = t("添加随动批注", "Add attached annotation");
  const deletion = t("删除卡片", "Delete card");
  const quote = t("加入本次提问", "Add to this question"), pin = t("固定到本对话", "Pin to this chat");
  return <div data-for-card={card.id} onPointerDownCapture={interact} onInputCapture={interact}
    onFocus={event => {
      if (event.target instanceof HTMLButtonElement) revealCardTool(event.currentTarget, event.target);
    }}
    onKeyDownCapture={event => { if (event.key !== "Tab") interact(); }} className={editing ? "title-anchor" : "card-tools island"}>
    {editing ? <textarea ref={title} className="card-title-editor" rows={1} maxLength={200000}
      aria-label={label} placeholder={t("未命名卡片", "Untitled card")} defaultValue={card.title}
      onInput={event => {
        // 调宽回执可能尚未返回。每次输入按当帧模型宽度测量，不改变正在输入的编辑框。
        const value = event.currentTarget.value;
        const width = titleWidth();
        type(value, titleHeight(measure.current!, value, width), width);
      }} onCompositionStart={event => { event.currentTarget.dataset.composing = ""; composition(true); }}
      onCompositionEnd={event => { delete event.currentTarget.dataset.composing; composition(false); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing || event.keyCode === 229 || event.currentTarget.dataset.composing !== undefined) return;
        if (event.key === "Escape" || event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          done();
        }
      }} onBlur={event => {
        // Chromium 可在 Tab 切走焦点时只发 blur，标题框保留最后一次 input 的值。
        // 输入法候选窗暂时取得系统焦点时，文档内的活动输入框仍未改变。
        if (event.currentTarget.dataset.composing !== undefined) {
          if (document.activeElement === event.currentTarget) return;
          delete event.currentTarget.dataset.composing;
          composition(false);
        }
        done();
      }} /> : <>
      <button disabled={titleLocked} onClick={begin}>{label}</button>
      <button aria-label={body} title={body} onClick={open}><NotebookPen /></button>
      <button disabled={paused} aria-label={toggle} title={toggle} onClick={preview}>{visible ? <EyeOff /> : <Eye />}</button>
      <button disabled={paused} aria-label={annotation} title={annotation} onClick={attach}><MessageSquarePlus /></button>
      <button disabled={paused} aria-label={quote} title={quote} onClick={() => include(false)}><Quote /></button>
      <button disabled={paused} aria-label={pin} title={pin} onClick={() => include(true)}><Pin /></button>
      <button disabled={paused} aria-label={deletion} title={deletion} onClick={remove}><Trash2 /></button>
    </>}
    {editing && <textarea ref={measure} className="card-title-measure" rows={1} inert aria-hidden="true"
      placeholder={t("未命名卡片", "Untitled card")} style={{ width: card.item.pose.width - 2 }} />}
  </div>;
}
