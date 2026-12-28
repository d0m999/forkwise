import type { Receipt } from "../../backend/src/mapping/contracts";
import type { CacheInfo } from "./preview-slice";
import type { CacheCommand, Command, LayoutCommand, Query, QueryResults } from "./commands";

export const entry = "fw://app/index.html";
export type ServiceStatus = "starting" | "ready" | "offline" | "unavailable";
export type Travel = "undo" | "redo";
export const MAX_COMMAND = 48 * 1024 * 1024;
export interface DesktopBridge {
  getServiceStatus(): Promise<ServiceStatus>;
  retryService(): Promise<ServiceStatus>;
  readResearch<Q extends Query>(query: Q): Promise<QueryResults[Q["type"]]>;
  applyCommand(request: LayoutCommand): Promise<true>;
  applyCommand(request: Command): Promise<Receipt>;
  applyCommand(request: Extract<CacheCommand, { type: "preview.thumbnail" }>): Promise<string>;
  applyCommand(request: Exclude<CacheCommand, { type: "preview.thumbnail" }>): Promise<CacheInfo>;
  onHistory(callback: (direction: Travel) => void): () => void;
  onClosing(callback: () => Promise<boolean>): () => void;
}
