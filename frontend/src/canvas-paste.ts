import type { ClipboardEvent } from 'react';

export function canvasPasteAllowed(event: Pick<Event, 'defaultPrevented' | 'target'>): boolean {
  const editing = (element: EventTarget | null) => element instanceof Element &&
    (!!element.closest('.agent-chat, [data-chat-layout-control], .body-editor, input, textarea, dialog, [role=dialog], [role=menu]') ||
      element instanceof HTMLElement && element.isContentEditable);
  return !event.defaultPrevented && !editing(event.target) && !editing(document.activeElement);
}
export function canvasPlainText(event: ClipboardEvent<HTMLElement>): string | null {
  if (!canvasPasteAllowed(event)) return null;
  if (event.clipboardData.files.length || event.clipboardData.types.includes('text/html')) return null;
  const text = event.clipboardData.getData('text/plain');
  return text || null;
}
