import type { Card, Change } from "../../backend/src/mapping/contracts";
import { MAX_HISTORY_ACTIONS } from "../../backend/src/mapping/history-contracts";
import type { Action, Command, Drawing, Stack } from "./commands";

export type Pair = { before: Drawing | null; after: Drawing | null };
export interface DesktopChange extends Change {
  desktop: {
    type: Command["type"];
    group?: string;
    action?: string;
    revertedTitle?: true;
    drawings: Pair[];
    media: { id: string; hash: string; ticket: string; block: string; card: string }[];
    page?: [number, number];
    canvas?: [number, number];
    historyDigest: string;
  };
}

export function cardIn(value: Change["after"]): Card | null {
  return value && "body" in value ? value : null;
}

// 持久操作只引用不可变变更范围，读取旧版和截断重做互相独立。
// 准入时也从头重演每一次栈变化，核对真正可执行的动作和游标。
export function appendAction(stack: Stack, change: DesktopChange, firstTitle?: (revision: number) => string | undefined) {
  const { type, group, action } = change.desktop;
  if (type === "project.create") return;
  if (type === "history.undo" || type === "history.redo") {
    const undo = type === "history.undo";
    const current = (undo ? stack.undo : stack.redo).pop();
    if (!current || current.id !== action) throw new Error("HISTORY_CHANGED");
    (undo ? stack.redo : stack.undo).push(current);
    return;
  }
  const item = change.after ?? change.before;
  const drawing = change.desktop.drawings[0];
  const target = item?.id ?? drawing?.after?.id ?? drawing?.before?.id;
  if (!target) throw new Error("HISTORY_TARGET");
  const previous = stack.undo.at(-1);
  const last = change.revision;
  const actor = change.actor.id;
  const title = item ? ("title" in item ? item.title : item.name) : "";
  const entry: Action = { id: change.commandId, actor, target, title, type, first: last, last };
  if (group) entry.group = group;
  if (group && previous?.group === group && previous.target === target && previous.actor === actor &&
      previous.last === last - 1 && !stack.redo.length &&
      (type === previous.type && (type === "body.edit" || type === "card.title") ||
        type === "card.title" && previous.type === "card.create")) {
    // 自动保存的中间版本仍能回查。整轮回到原标题时只消去这轮标题动作，建卡动作始终保留。
    if (previous.type === "card.title" && firstTitle?.(previous.first) === title) {
      stack.undo.pop();
      return true;
    }
    previous.last = last;
    previous.title = title;
  } else {
    stack.undo.push(entry);
    if (stack.undo.length > MAX_HISTORY_ACTIONS) stack.undo.shift();
  }
  stack.redo = [];
}
