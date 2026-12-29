import { useLayoutEffect, useRef } from "react";
import { Eye, EyeOff, MessageSquarePlus, NotebookPen, Pin, Quote, Trash2 } from "lucide-react";
import type { CardIndex } from "./commands";
import type { Translate } from "./preferences";

export function CardControls({ card, interact, editing, titleLocked, paused, begin, type, done, composition, open, preview, attach, include, remove, t }: {
  card: CardIndex;
  interact(): void;
  editing: boolean;
  titleLocked: boolean;
  paused: boolean;
  begin(): void;
  type(value: string, height: number): void;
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
    onKeyDownCapture={event => { if (event.key !== "Tab") interact(); }} className={editing ? "title-anchor" : "card-tools island"}>
    {editing ? <textarea ref={title} className="card-title-editor" rows={1} maxLength={200000}
      aria-label={label} placeholder={t("未命名卡片", "Untitled card")} defaultValue={card.title}
      onInput={event => {
        // 按原卡内宽排版，避免临时拉宽正在输入的标题，打断原生光标滚动。
        const value = event.currentTarget.value;
        const ruler = measure.current!;
        ruler.value = value;
        type(value, Math.max(52, ruler.scrollHeight + 2));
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
