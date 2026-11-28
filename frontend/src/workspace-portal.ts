import { createContext, useContext } from "react";

// Floating tools escape the canvas transform but keep their owner's visibility and inert state.
export const WorkspacePortal = createContext<HTMLElement | null>(null);
export function useWorkspacePortal() {
  return useContext(WorkspacePortal) ?? document.body;
}
