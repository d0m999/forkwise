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

export function insertDraft(draft: ChatDraft, part: DraftPart, preserveSelection = false) {
  const { anchor, focus } = draft.selection;
  const start = Math.min(anchor, focus);
  const end = preserveSelection ? start : Math.max(anchor, focus);
  const after = start + length(part);
  return editDraft(draft, {
    parts: [...slice(draft.parts, 0, start), part, ...slice(draft.parts, end, Infinity)],
    selection: { anchor: after, focus: after },
  });
}

function readEditor(root: Node, cards: readonly CardChip[]): DraftPart[] {
  const parts: DraftPart[] = [];
  function append(value: DraftPart) {
    const previous = parts.at(-1);
    if (typeof value === "string" && typeof previous === "string") parts[parts.length - 1] = previous + value;
    else if (value !== "") parts.push(value);
  }
  function visit(parent: Node) {
    for (const node of parent.childNodes) {
      if (node instanceof Text) append(node.data);
      else if (node instanceof HTMLElement) {
        const index = node.dataset.chatCard;
        const card = index === undefined ? undefined : cards[Number(index)];
        if (card) append(card);
        else if (node.tagName === "BR") {
          if (node.nextSibling) append("\n");
        } else {
          // Native line breaks can introduce block children on mobile.
          if (node.matches("div,p") && node.previousSibling) append("\n");
          visit(node);
        }
      }
    }
  }
  visit(root);
  return parts;
}

function selectionIn(root: HTMLElement, cards: readonly CardChip[]): DraftSelection | undefined {
  const selection = window.getSelection();
  if (!selection?.anchorNode || !selection.focusNode ||
    !root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return;
  function offset(node: Node, index: number) {
    const range = document.createRange();
    range.setStart(root, 0);
    range.setEnd(node, index);
    return readEditor(range.cloneContents(), cards).reduce((sum, part) => sum + length(part), 0);
  }
  return { anchor: offset(selection.anchorNode, selection.anchorOffset), focus: offset(selection.focusNode, selection.focusOffset) };
}

function restoreSelection(root: HTMLElement, selection: DraftSelection) {
  function point(position: number): [Node, number] {
    for (const [index, node] of Array.from(root.childNodes).entries()) {
      if (node instanceof Text) {
        if (position <= node.length) return [node, position];
        position -= node.length;
      } else if (node instanceof HTMLElement && node.dataset.chatCard !== undefined) {
        if (!position) return [root, index];
        position--;
      }
    }
    return [root, root.childNodes.length];
  }
  window.getSelection()?.setBaseAndExtent(...point(selection.anchor), ...point(selection.focus));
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
    root.replaceChildren(...draft.parts.map(part => {
      if (typeof part === "string") return document.createTextNode(part);
      const chip = document.createElement("span");
      chip.dataset.chatCard = String(cards.current.push(part) - 1);
      chip.className = "agent-chat-inline-card";
      chip.contentEditable = "false";
      chip.textContent = part.title || "未命名卡片";
      return chip;
    }));
    if (document.activeElement === root) restoreSelection(root, draft.selection);
  }, [draft, editor]);

  useEffect(() => {
    const root = editor.current;
    if (!root) return;
    function rememberSelection() {
      if (document.activeElement !== root) return;
      const selection = selectionIn(root!, cards.current);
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
        beforeInput.current = selectionIn(root!, cards.current);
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
    const selection = selectionIn(editor.current!, cards.current) ?? draft.selection;
    change(insertDraft({ ...draft, selection }, value));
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
    const parts = readEditor(root, cards.current);
    const selection = selectionIn(root, cards.current) ?? draft.selection;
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
    onFocus={event => restoreSelection(event.currentTarget, getDraft().selection)}
    onBlur={event => {
      const selection = selectionIn(event.currentTarget, cards.current);
      if (selection) remember(selection);
    }}
    onCompositionStart={event => {
      beforeComposition.current = selectionIn(event.currentTarget, cards.current);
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
