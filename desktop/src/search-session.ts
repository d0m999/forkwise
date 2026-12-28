import type { SearchConditions, SearchStateView } from "../../backend/src/mapping/search-contracts";
import type { Command, Operation } from "./commands";
import { errorCode, type SaveQueue } from "./save-queue";

type Write = Extract<Operation, { type: `search.${string}` }>;
export type SearchEdit = { [K in Write["type"]]: Omit<Extract<Write, { type: K }>, "expected"> }[Write["type"]];

function noTarget(edit: SearchEdit, state: SearchStateView) {
  return edit.type === "search.delete" && !state.history.some(row => row.id === edit.payload.id) ||
    edit.type === "search.clear" && !state.history.length ||
    edit.type === "search.restore" && state.removed?.id !== edit.payload.undoId;
}

// 与画布保存队列共享项目身份和撤权通知。搜索本身串行写入独立的版本链。
export class SearchSession {
  private tail = Promise.resolve();
  private state?: SearchStateView;
  private pending?: { request: Command; edit: SearchEdit };
  private failures = new Set<SearchEdit>();
  private readonly queued = new Set<SearchEdit | "search.clear">();
  query?: SearchConditions;
  selected = "";
  index = 0;
  listTop = 0;
  listLimit = 40;
  readingText = "";
  scroll: { top?: number } = {};
  get retry() { return this.failures.values().next().value; }

  private confirmed(edit: SearchEdit, state: SearchStateView) {
    this.state = state;
    for (const failure of this.failures) {
      // 清空、删除或新的撤销窗口可能已令先前操作满足或失效，不能让它挡住后面的重试。
      if (noTarget(failure, state)) this.failures.delete(failure);
      // 新条件可以代替旧条件保存，不能代替历史记录、删除、清空或恢复。
      if (failure === edit || failure.type === "search.save" && "query" in edit.payload ||
          failure.type === edit.type && JSON.stringify(failure.payload) === JSON.stringify(edit.payload)) this.failures.delete(failure);
    }
  }

  constructor(private q: SaveQueue) {}

  async load() {
    await this.tail;
    this.state = await window.forkwise.readResearch({ ...this.q.scope, type: "search.state" });
    for (const failure of this.failures) {
      if (failure !== this.pending?.edit && noTarget(failure, this.state)) this.failures.delete(failure);
    }
    this.query ??= this.state.current;
    return this.state;
  }

  write(edit: SearchEdit, update: (state: SearchStateView | undefined, edit: SearchEdit) => void) {
    // 连点清空不能让第二条命令将首笔可撤销内容替换为空。重复重试也复用同一在途任务。
    const key = edit.type === "search.clear" ? edit.type : edit;
    if (this.queued.has(key)) return this.tail;
    this.queued.add(key);
    const retry = this.failures.has(edit);
    const scope = this.q.scope;
    this.tail = this.tail.then(async () => {
      if (!this.state || retry && !this.failures.has(edit)) return;
      if (this.pending) {
        const pending = this.pending;
        const previous = await window.forkwise.readResearch({ ...scope, type: "receipt", request: pending.request });
        delete this.pending;
        if (previous?.searchState) {
          this.confirmed(pending.edit, previous.searchState);
          update(previous.searchState, pending.edit);
          if (pending.edit === edit) return;
        }
      }
      // 按真正轮到该命令时的历史判断，已删完不再清空，也不伪造新的撤销提示。
      if (noTarget(edit, this.state)) return;
      const request: Command = { ...scope, ...edit, commandId: crypto.randomUUID(), expected: this.state.versionId };
      this.pending = { request, edit };
      const receipt = await window.forkwise.applyCommand(request).catch(async error => {
        const saved = await window.forkwise.readResearch({ ...scope, type: "receipt", request });
        delete this.pending;
        if (!saved) throw error;
        return saved;
      });
      delete this.pending;
      if (!receipt.searchState) throw new Error("SEARCH_CONFLICT");
      this.confirmed(edit, receipt.searchState);
      update(receipt.searchState, edit);
    }).catch(error => {
      if (errorCode(error) === "DENIED") this.q.report({ status: "denied", error: "DENIED" });
      this.failures.add(edit);
      update(undefined, edit);
    }).finally(() => { this.queued.delete(key); });
    return this.tail;
  }
}
