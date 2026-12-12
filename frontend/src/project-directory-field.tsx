import { useId } from "react";
import { api, isWorkspaceUnauthorized } from "./api";

export function ProjectDirectoryField({ name, path, onPath, disabled, choosing, onChoosing, onError, onUnauthorized }: {
  name: string; path: string | null; onPath: (value: string | null) => void;
  disabled: boolean; choosing: boolean; onChoosing: (value: boolean) => void; onError: (value: string) => void;
  onUnauthorized?: () => void;
}) {
  const id = useId();
  async function choose() {
    onChoosing(true);
    onError("");
    try {
      const picked = await api.chooseProjectDirectory();
      if (picked.path) onPath(picked.path);
    } catch (failure) {
      if (isWorkspaceUnauthorized(failure)) onUnauthorized?.();
      onError((failure as Error).message);
    }
    finally { onChoosing(false); }
  }

  return <>
    <label htmlFor={id}>工作目录</label>
    <output id={id}>{path ?? `~/Documents/见岔/${name.trim() || "<项目名>"}`}</output>
    <div>
      <button type="button" disabled={disabled || choosing} onClick={() => void choose()}>选择或新建文件夹</button>
      {path && <button type="button" disabled={disabled || choosing} onClick={() => onPath(null)}>使用默认目录</button>}
    </div>
  </>;
}
