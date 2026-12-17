import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Card } from "./api";
import { bodyText, hasPreviewText } from "../../backend/src/mapping/body-text";

// Current Body adapter: full text blocks, with their boundaries. Future rich
// blocks must supply their own explicit projection here, never a second summary
// or the editor's folded/visible DOM. No HTML is interpreted as markup.
export function bodyPreviewText(body: Card["body"]) {
  const text = bodyText(body);
  return text.trim() ? text : "";
}

export function measureCardPresentation(element: HTMLElement) {
  const title = element.querySelector<HTMLElement>('.title-button,.card-title');
  if (!title) throw new Error('卡片标题尚未就绪');
  const tagHeight = element.querySelector<HTMLElement>('.card-visible-tags')?.offsetHeight ?? 0;
  const attachmentHeight = element.querySelector<HTMLElement>('.card-attachments')?.offsetHeight ?? 0;
  const style = getComputedStyle(element);
  const borders = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
  const required = title.offsetHeight + tagHeight + attachmentHeight;
  const necessaryHeight = Math.ceil(required + borders);
  const preview = element.querySelector<HTMLElement>('.preview');

  // 来源标记只占用预览空间，不能让浏览旧卡产生新的布局版本。
  const origin = element.querySelector<HTMLElement>('.card-ai-origin');
  const originHeight = origin ? origin.offsetHeight + parseFloat(getComputedStyle(origin).marginTop) : 0;
  const available = element.clientHeight - required - originHeight - 2 * parseFloat(style.getPropertyValue('--preview-inset'));
  const lineHeight = preview ? parseFloat(getComputedStyle(preview).lineHeight) : 22;
  return { necessaryHeight, lines: Math.max(0, Math.floor(available / lineHeight)) };
}

export async function measureCardTitleChange(card: Card, title: string) {
  await document.fonts.ready;
  const source = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(card.item.id)}"] .thought-card`);
  const button = source?.querySelector<HTMLButtonElement>('.title-button');
  if (!source || !button || button.textContent !== (card.title || button.dataset.untitled) ||
      Math.abs(source.offsetWidth - card.item.pose.width) > 1)
    throw new Error('请先结束目标卡片的编辑，等画布同步后再核对卡面。');
  const before = measureCardPresentation(source).necessaryHeight;
  const copy = source.cloneNode(true) as HTMLElement;
  copy.inert = true;
  copy.style.position = 'absolute';
  copy.style.inset = '0';
  copy.style.visibility = 'hidden';
  copy.querySelector<HTMLButtonElement>('.title-button')!.textContent = title || button.dataset.untitled!;
  source.after(copy);
  try {
    return { width: card.item.pose.width, poseVersion: card.item.versionId,
      cardTagsVersion: card.cardTags?.versionId ?? null, attachmentsVersion: card.attachments?.versionId ?? null,
      hasPreviewText: hasPreviewText(card.body), before, after: measureCardPresentation(copy).necessaryHeight };
  } finally { copy.remove(); }
}

// A future tag owner renders its single visible row in .card-visible-tags;
// measurement consumes that actual row, never the full tag count or demo data.
export function useCardPresentation(
  anchor: RefObject<HTMLElement | null>,
  card: Card,
  onMeasure: (card: Card, necessaryHeight: number) => void,
  enabled: boolean,
) {
  const [lines, setLines] = useState(0);
  const callback = useRef(onMeasure);
  callback.current = onMeasure;
  useLayoutEffect(() => {
    const element = anchor.current;
    if (!element) return;
    let active = true;
    function measure() {
      if (!active) return;
      const { necessaryHeight, lines: count } = measureCardPresentation(element!);
      setLines((previous) => (previous === count ? previous : count));
      if (enabled) callback.current(card, necessaryHeight);
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    const title = element.querySelector(".title-button,.card-title");
    if (title) observer.observe(title);
    const tags = element.querySelector(".card-visible-tags");
    if (tags) observer.observe(tags);
    const attachments = element.querySelector(".card-attachments");
    if (attachments) observer.observe(attachments);
    document.fonts.ready.then(measure);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [card, anchor, enabled]);
  return lines;
}
