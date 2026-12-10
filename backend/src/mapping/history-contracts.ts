import type { Change } from './contracts.js';
export const MAX_HISTORY_ACTIONS = 40;

export interface HistoryAction {
  deletedCardIds?: string[];
  restoredCardIds?: string[];
  id: string;
  label: string;
  target: { id: string; title: string };
  actor: Change['actor'];
  approvedBy?: string;
}
export interface ProjectHistory {
  revision: number;
  undo: HistoryAction[];
  redo: HistoryAction[];
}
