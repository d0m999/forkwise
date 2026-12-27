import type { Card, Change } from "../../backend/src/mapping/contracts";
import { MAX_HISTORY_ACTIONS } from "../../backend/src/mapping/history-contracts";
import type { Action, Command, Drawing, Stack } from "./commands";

export type Pair = { before: Drawing | null; after: Drawing | null };
export interface PoseChange {
  id: string; title: string;
  body: Pick<Card["body"], "id" | "versionId">;
  before: Card["item"]; after: Card["item"];
}
export interface DesktopChange extends Change {
  desktop: {
    type: Command["type"];
    group?: string;
    action?: string;
    revertedTitle?: true;
    displacedTitle?: Stack;
    poseChange?: PoseChange;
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
export function appendAction(stack: Stack, change: DesktopChange, firstChange?: (revision: number) => DesktopChange):
  Pick<DesktopChange["desktop"], "revertedTitle" | "displacedTitle"> | undefined {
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
  const target = change.desktop.poseChange?.id ?? item?.id ?? change.tagChange?.after.id ?? change.cardChanges?.[0]?.after.id ?? drawing?.after?.id ?? drawing?.before?.id;
  if (!target) throw new Error("HISTORY_TARGET");
  const previous = stack.undo.at(-1);
  const last = change.revision;
  const actor = change.actor.id;
  const title = item ? ("title" in item ? item.title : item.name) : change.desktop.poseChange?.title ?? change.tagChange?.after.name ?? change.cardChanges?.[0]?.after.title ?? "";
  const entry: Action = { id: change.commandId, actor, target, title, type, first: last, last };
  if (group) entry.group = group;
  if (group && previous?.group === group && previous.target === target && previous.actor === actor &&
      previous.last === last - 1 && !stack.redo.length &&
      (type === previous.type && (type === "body.edit" || type === "card.title") ||
        type === "card.title" && previous.type === "card.create")) {
    // 自动保存的中间版本仍能回查。整轮回到原标题时只消去这轮标题动作，建卡动作始终保留。
    const first = previous.type === "card.title" ? firstChange?.(previous.first) : undefined;
    if (first && cardIn(first.before)?.title === title) {
      stack.undo.pop();
      const displaced = first.desktop.displacedTitle;
      if (displaced) {
        stack.undo.unshift(...displaced.undo);
        stack.redo = displaced.redo;
      }
      return { revertedTitle: true };
    }
    previous.last = last;
    previous.title = title;
    return;
  }
  stack.undo.push(entry);
  const evicted = stack.undo.length > MAX_HISTORY_ACTIONS ? stack.undo.shift() : undefined;
  const redo = stack.redo;
  stack.redo = [];
  // 暂存只影响独立标题的首笔变更。引用保存在不可变记录里，不嵌入后续动作或活动栈。
  if (type === "card.title" && (evicted || redo.length)) {
    return { displacedTitle: { undo: evicted ? [evicted] : [], redo } };
  }
}
