import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { CardChip } from "../../backend/src/agent-chat/card-context";

export type DraftPart = string | CardChip;
type DraftSelection = { anchor: number; focus: number };
type DraftEdit = { parts: DraftPart[]; selection: DraftSelection };
export type ChatDraft = DraftEdit & { undo: DraftEdit[]; redo: DraftEdit[] };

const initialSelection = { anchor: 0, focus: 0 };
const historyLimit = 100;
export const emptyDraft: ChatDraft = { parts: [], selection: initialSelection, undo: [], redo: [] };

function length(part: DraftPart) {
  return typeof part === "string" ? part.length : 1;
}

function slice(parts: DraftPart[], start: number, end: number) {
  let offset = 0;
  return parts.flatMap(part => {
    const from = offset;
    offset += length(part);
    if (offset <= start || from >= end) return [];
    return [typeof part === "string" ? part.slice(Math.max(start - from, 0), end - from) : part];
  });
}

export function editDraft(draft: ChatDraft, edit: DraftEdit): ChatDraft {
  const { parts, selection } = draft;
  return { ...edit, undo: [...draft.undo, { parts, selection }].slice(-historyLimit), redo: [] };
}

export function insertDraft(draft: ChatDraft, parts: DraftPart[], preserveSelection = false) {
  const { anchor, focus } = draft.selection;
  const start = Math.min(anchor, focus);
  const end = preserveSelection ? start : Math.max(anchor, focus);
  const after = parts.reduce((offset, part) => offset + length(part), start);
  return editDraft(draft, {
    parts: [...slice(draft.parts, 0, start), ...parts, ...slice(draft.parts, end, Infinity)],
    selection: { anchor: after, focus: after },
  });
}

type EditorPoint = [node: Node, offset: number];
type EditorUnit = { part: DraftPart; before: EditorPoint; after: EditorPoint; text?: Text; blockGap?: EditorPoint };

function isInlineCard(node: Node | null | undefined): node is HTMLElement {
  return node instanceof HTMLElement && node.dataset.chatCard !== undefined && node.contentEditable === "false";
}

function editorUnits(root: Node, cards: readonly CardChip[]) {
  const units: EditorUnit[] = [];
  function visit(parent: Node) {
    for (const [index, node] of Array.from(parent.childNodes).entries()) {
      if (node instanceof Text) {
        if (node.length) units.push({ part: node.data, before: [node, 0], after: [node, node.length], text: node });
      } else if (node instanceof HTMLElement) {
        const before: EditorPoint = [parent, index];
        const after: EditorPoint = [parent, index + 1];
        const cardKey = node.dataset.chatCard;
        const card = cardKey === undefined ? undefined : cards[Number(cardKey)];
        if (card) units.push({ part: card, before, after });
        else if (node.tagName === "BR") {
          if (node.nextSibling) units.push({ part: "\n", before, after });
        } else {
          // Native multiline text (including IME) can produce block children.
          const previous = node.previousSibling;
          if (node.matches("div,p") && previous && !(previous instanceof HTMLBRElement)) {
            if (previous instanceof HTMLElement && previous.matches("div,p")) {
              const end = previous.childNodes.length - (previous.lastChild instanceof HTMLBRElement ? 1 : 0);
              // A point between block siblings types on the next line in Chromium.
              units.push({ part: "\n", before: [previous, end], after: [node, 0], blockGap: before });
            } else {
              const lineEnd: EditorPoint = previous instanceof Text ? [previous, previous.length] : before;
              units.push({ part: "\n", before: lineEnd, after: [node, 0] });
            }
          }
          visit(node);
        }
      }
    }
  }
  visit(root);
  return units;
}

function selectionIn(root: HTMLElement, units: EditorUnit[]): DraftSelection | undefined {
  const selection = window.getSelection();
  if (!selection?.anchorNode || !selection.focusNode ||
    !root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return;
  function offset(node: Node, index: number) {
    const range = document.createRange();
    range.setStart(node, index);
    range.collapse(true);
    let position = 0;
    for (const { part, after, text, blockGap } of units) {
      if (node === text) return position + index;
      const atBlockGap = node === blockGap?.[0] && index === blockGap[1];
      if (!atBlockGap && range.comparePoint(...after) > 0) break;
      position += length(part);
    }
    return position;
  }
  return { anchor: offset(selection.anchorNode, selection.anchorOffset), focus: offset(selection.focusNode, selection.focusOffset) };
}

function restoreSelection(root: HTMLElement, units: EditorUnit[], selection: DraftSelection) {
  function point(position: number): EditorPoint {
    for (const { part, before, after, text } of units) {
      if (position === 0) return before;
      const size = length(part);
      if (position <= size) return text ? [text, position] : after;
      position -= size;
    }
    return [root, root.childNodes.length];
  }
  const nativeSelection = window.getSelection();
  if (!nativeSelection) return;
  const anchor = point(selection.anchor);
  const [node, offset] = anchor;
  if (selection.anchor === selection.focus && node instanceof HTMLElement && node.isContentEditable &&
      node.childNodes[offset - 1] instanceof HTMLBRElement) {
    const next = node.childNodes[offset];
    const emptySpan = next instanceof HTMLSpanElement && next.dataset.chatCaret !== undefined &&
      next.isContentEditable && !next.textContent ? next : undefined;
    const card = emptySpan ? emptySpan.nextSibling : next;
    if (isInlineCard(card)) {
      // Native insertion at the bare DOM boundary can land before the preceding break.
      const target = emptySpan ?? document.createElement("span");
      if (!emptySpan) {
        target.dataset.chatCaret = "";
        node.insertBefore(target, card);
      }
      nativeSelection.collapse(target, 0);
      return;
    }
  }
  nativeSelection.setBaseAndExtent(...anchor, ...point(selection.focus));
}

const caretSpanDeletionTypes = new Set([
  "deleteContentBackward", "deleteContentForward",
  "deleteWordBackward", "deleteWordForward",
  "deleteSoftLineBackward", "deleteSoftLineForward", "deleteEntireSoftLine",
  "deleteHardLineBackward", "deleteHardLineForward",
]);

function caretSpanDeletion(event: InputEvent, units: EditorUnit[]) {
  if (!caretSpanDeletionTypes.has(event.inputType)) return;
  const ranges = event.getTargetRanges();
  if (ranges.length !== 1) return;
  const { startContainer: text, endContainer, startOffset, endOffset } = ranges[0]!;
  if (!(text instanceof Text) || !text.length || text !== endContainer || startOffset !== 0 || endOffset !== text.length) return;
  const span = text.parentElement;
  if (!(span instanceof HTMLSpanElement) || span.dataset.chatCaret === undefined || span.childNodes.length !== 1 ||
      !(span.previousSibling instanceof HTMLBRElement) || !isInlineCard(span.nextSibling)) return;
  // Chromium removes the span when its last text is erased and moves the caret to the preceding line.
  const index = units.findIndex(unit => unit.text === text);
  if (index < 0) return;
  const start = units.slice(0, index).reduce((offset, unit) => offset + length(unit.part), 0);
  return { start, end: start + text.length };
}

function cardDeletion(inputType: string, parts: DraftPart[], selection: DraftSelection) {
  const backward = inputType === "deleteContentBackward";
  if (!backward && inputType !== "deleteContentForward") return;
  let start = Math.min(selection.anchor, selection.focus);
  let end = Math.max(selection.anchor, selection.focus);
  if (start === end) {
    if (backward) start = Math.max(0, start - 1);
    else end++;
  }
  const deleting = slice(parts, start, end);
  const lineBreakBeforeCard = !backward && selection.anchor === selection.focus && deleting[0] === "\n" &&
    typeof slice(parts, end, end + 1)[0] === "object";
  // Chromium can combine a line break and adjacent card when deleting either.
  if (lineBreakBeforeCard || deleting.some(part => typeof part !== "string")) return { start, end };
}

export function ChatDraftEditor({ editor, draft, getDraft, change, remember, readOnly, placeholder, onSend }: {
  editor: RefObject<HTMLDivElement | null>;
  draft: ChatDraft;
  getDraft: () => ChatDraft;
  change: (next: ChatDraft) => void;
  remember: (selection: DraftSelection) => void;
  readOnly: boolean;
  placeholder: string;
  onSend: () => void;
}) {
  const rendered = useRef<DraftPart[] | undefined>(undefined);
  const cards = useRef<CardChip[]>([]);
  const beforeInput = useRef<DraftSelection | undefined>(undefined);
  const beforeComposition = useRef<DraftSelection | undefined>(undefined);
  const latest = useRef({ getDraft, change, remember, readOnly });
  latest.current = { getDraft, change, remember, readOnly };

  useLayoutEffect(() => {
    const root = editor.current;
    if (!root || rendered.current === draft.parts) return;
    rendered.current = draft.parts;
    cards.current = [];
    const children: Node[] = [];
    for (const part of draft.parts) {
      if (typeof part === "string") {
        for (const [index, line] of part.split("\n").entries()) {
          if (index > 0) children.push(document.createElement("br"));
          if (line) children.push(document.createTextNode(line));
        }
      } else {
        const chip = document.createElement("span");
        chip.dataset.chatCard = String(cards.current.push(part) - 1);
        chip.className = "agent-chat-inline-card";
        chip.contentEditable = "false";
        chip.textContent = part.title || "未命名卡片";
        children.push(chip);
      }
    }
    // The last break is a DOM placeholder. It keeps the caret on the empty final line.
    if (children.at(-1) instanceof HTMLBRElement) children.push(document.createElement("br"));
    root.replaceChildren(...children);
    if (document.activeElement === root) restoreSelection(root, editorUnits(root, cards.current), draft.selection);
  }, [draft, editor]);

  useEffect(() => {
    const root = editor.current;
    if (!root) return;
    function rememberSelection() {
      if (document.activeElement !== root) return;
      const selection = selectionIn(root!, editorUnits(root!, cards.current));
      if (selection) latest.current.remember(selection);
    }
    function handleBeforeInput(event: InputEvent) {
      if (latest.current.readOnly || event.isComposing) return;
      if (event.inputType === "historyUndo" || event.inputType === "historyRedo") {
        event.preventDefault();
        travel(event.inputType === "historyRedo");
      } else if ((event.inputType === "insertParagraph" || event.inputType === "insertLineBreak") && event.cancelable) {
        event.preventDefault();
        changeText("\n");
      } else if (!beforeComposition.current) {
        const units = editorUnits(root!, cards.current);
        const selection = selectionIn(root!, units);
        if (selection && event.cancelable) {
          const draft = latest.current.getDraft();
          const deletion = caretSpanDeletion(event, units) ?? cardDeletion(event.inputType, draft.parts, selection);
          if (deletion) {
            const { start, end } = deletion;
            event.preventDefault();
            latest.current.change(editDraft({ ...draft, selection }, {
              parts: [...slice(draft.parts, 0, start), ...slice(draft.parts, end, Infinity)],
              selection: { anchor: start, focus: start },
            }));
            return;
          }
        }
        beforeInput.current = selection;
      }
    }
    document.addEventListener("selectionchange", rememberSelection);
    root.addEventListener("beforeinput", handleBeforeInput);
    return () => {
      document.removeEventListener("selectionchange", rememberSelection);
      root.removeEventListener("beforeinput", handleBeforeInput);
    };
  }, [editor]);

  function changeText(value: string) {
    const { getDraft, change } = latest.current;
    const draft = getDraft();
    const root = editor.current!;
    const selection = selectionIn(root, editorUnits(root, cards.current)) ?? draft.selection;
    change(insertDraft({ ...draft, selection }, [value]));
  }

  function travel(forward: boolean) {
    const { getDraft, change } = latest.current;
    const draft = getDraft();
    const { parts, selection, undo, redo } = draft;
    const previous = (forward ? redo : undo).at(-1);
    if (!previous) return;
    const current = { parts, selection };
    change(forward
      ? { ...previous, undo: [...undo, current], redo: redo.slice(0, -1) }
      : { ...previous, undo: undo.slice(0, -1), redo: [...redo, current] });
  }

  function commitInput(root: HTMLDivElement) {
    const draft = getDraft();
    const units = editorUnits(root, cards.current);
    const parts: DraftPart[] = [];
    for (const { part } of units) {
      const previous = parts.at(-1);
      if (typeof part === "string" && typeof previous === "string") parts[parts.length - 1] = previous + part;
      else parts.push(part);
    }
    const selection = selectionIn(root, units) ?? draft.selection;
    const previous = beforeComposition.current ?? beforeInput.current ?? draft.selection;
    beforeComposition.current = beforeInput.current = undefined;
    if (parts.length === draft.parts.length && parts.every((part, index) => part === draft.parts[index])) {
      remember(selection);
      return;
    }
    rendered.current = parts;
    change(editDraft({ ...draft, selection: previous }, { parts, selection }));
  }

  return <div ref={editor} id="agent-chat-message" className="agent-chat-draft" role="textbox" tabIndex={0}
    aria-labelledby="agent-chat-message-label" aria-multiline="true" aria-readonly={readOnly} aria-placeholder={placeholder}
    data-placeholder={placeholder} data-empty={draft.parts.length === 0 || undefined}
    contentEditable={!readOnly} spellCheck={false}
    onFocus={event => {
      const root = event.currentTarget;
      restoreSelection(root, editorUnits(root, cards.current), getDraft().selection);
    }}
    onBlur={event => {
      const root = event.currentTarget;
      const selection = selectionIn(root, editorUnits(root, cards.current));
      if (selection) remember(selection);
    }}
    onCompositionStart={event => {
      const root = event.currentTarget;
      beforeComposition.current = selectionIn(root, editorUnits(root, cards.current));
    }}
    onCompositionEnd={event => commitInput(event.currentTarget)}
    onInput={event => {
      if (!(event.nativeEvent as InputEvent).isComposing) commitInput(event.currentTarget);
    }}
    onPaste={event => {
      if (readOnly) return;
      event.preventDefault();
      const value = event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
      if (value) changeText(value);
    }}
    onDrop={event => {
      // Pasted or dropped rich HTML cannot manufacture an inline reference.
      if (event.dataTransfer.types.includes("text/html")) event.preventDefault();
    }}
    onKeyDown={event => {
      if (readOnly || event.nativeEvent.isComposing || event.keyCode === 229 || !(event.metaKey || event.ctrlKey)) return;
      if (event.key === "Enter") {
        event.preventDefault();
        onSend();
      } else if (event.key.toLowerCase() === "z" || event.key.toLowerCase() === "y") {
        event.preventDefault();
        travel(event.shiftKey || event.key.toLowerCase() === "y");
      }
    }} />;
}
