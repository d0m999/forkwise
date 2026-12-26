import type { Receipt } from "../../backend/src/mapping/contracts";
import type { Command, Query, QueryResults } from "./commands";

export const entry = "fw://app/index.html";
export type ServiceStatus = "starting" | "ready" | "offline" | "unavailable";
export type Travel = "undo" | "redo";
export const MAX_COMMAND = 48 * 1024 * 1024;
export interface DesktopBridge {
  getServiceStatus(): Promise<ServiceStatus>;
  retryService(): Promise<ServiceStatus>;
  readResearch<Q extends Query>(query: Q): Promise<QueryResults[Q["type"]]>;
  applyCommand(request: Command): Promise<Receipt>;
  onHistory(callback: (direction: Travel) => void): () => void;
  onClosing(callback: () => Promise<boolean>): () => void;
}
