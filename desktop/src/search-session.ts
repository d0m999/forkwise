import type { SearchConditions, SearchStateView } from "../../backend/src/mapping/search-contracts";
import type { Command, Operation } from "./commands";
import { errorCode, type SaveQueue } from "./save-queue";

type Write = Extract<Operation, { type: `search.${string}` }>;
export type SearchEdit = { [K in Write["type"]]: Omit<Extract<Write, { type: K }>, "expected"> }[Write["type"]];

// 与画布保存队列共享项目身份和撤权通知。搜索本身串行写入独立的版本链。
export class SearchSession {
  private tail = Promise.resolve();
  private state?: SearchStateView;
  private pending?: Command;
  query?: SearchConditions;
  selected = "";
  index = 0;
  listTop = 0;
  scroll: { top?: number } = {};
  retry?: SearchEdit;

  constructor(private q: SaveQueue) {}

  async load() {
    await this.tail;
    this.state = await window.forkwise.readResearch({ ...this.q.scope, type: "search.state" });
    this.query ??= this.state.current;
    return this.state;
  }

  write(edit: SearchEdit, update: (state?: SearchStateView) => void) {
    const scope = this.q.scope;
    this.tail = this.tail.then(async () => {
      if (!this.state) return;
      if (this.pending) {
        const previous = await window.forkwise.readResearch({ ...scope, type: "receipt", request: this.pending });
        delete this.pending;
        if (previous?.searchState) {
          this.state = previous.searchState;
          if (this.retry === edit) { delete this.retry; update(this.state); return; }
        }
      }
      const request: Command = { ...scope, ...edit, commandId: crypto.randomUUID(), expected: this.state.versionId };
      this.pending = request;
      const receipt = await window.forkwise.applyCommand(request).catch(async error => {
        const saved = await window.forkwise.readResearch({ ...scope, type: "receipt", request });
        delete this.pending;
        if (!saved) throw error;
        return saved;
      });
      delete this.pending;
      if (!receipt.searchState) throw new Error("SEARCH_CONFLICT");
      this.state = receipt.searchState;
      delete this.retry;
      update(this.state);
    }).catch(error => {
      if (errorCode(error) === "DENIED") this.q.report({ status: "denied", error: "DENIED" });
      this.retry = edit;
      update();
    });
    return this.tail;
  }
}
