import { WorkspaceLanguage, useMessages } from './workspace-language';
import { useContext, useId } from "react";
import { api, isWorkspaceUnauthorized } from "./api";

export function ProjectDirectoryField({ name, path, onPath, disabled, choosing, onChoosing, onError, onUnauthorized }: {
  name: string; path: string | null; onPath: (value: string | null) => void;
  disabled: boolean; choosing: boolean; onChoosing: (value: boolean) => void; onError: (value: Error | "") => void;
  onUnauthorized?: () => void;
}) {
  const id = useId();
  const t = useMessages();
  const language = useContext(WorkspaceLanguage);
  async function choose() {
    onChoosing(true);
    onError("");
    try {
      const picked = await api.chooseProjectDirectory(language);
      if (picked.path) onPath(picked.path);
    } catch (failure) {
      if (isWorkspaceUnauthorized(failure)) onUnauthorized?.();
      onError(failure as Error);
    }
    finally { onChoosing(false); }
  }

  return <>
    <label htmlFor={id}>{t.directory}</label>
    <output id={id}>{path ?? `~/Documents/见岔/${name.trim() || `<${t.projectName}>`}`}</output>
    <div>
      <button type="button" disabled={disabled || choosing} onClick={() => void choose()}>{t.chooseDirectory}</button>
      {path && <button type="button" disabled={disabled || choosing} onClick={() => onPath(null)}>{t.defaultDirectory}</button>}
    </div>
  </>;
}
