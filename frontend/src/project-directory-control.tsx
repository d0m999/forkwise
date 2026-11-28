import { useEffect, useRef, useState } from "react";
import type { ProjectDirectoryStatus } from "../../backend/src/mapping/contracts";
import { api } from "./api";

export function ProjectDirectoryControl({ projectId, disabled }: { projectId: string; disabled: boolean }) {
  const [status, setStatus] = useState<ProjectDirectoryStatus>();
  const [readError, setReadError] = useState("");
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState(false);
  const mounted = useRef(false);
  const readId = useRef(0);

  async function refresh() {
    const id = ++readId.current;
    try {
      const current = await api.projectDirectory(projectId);
      if (mounted.current && id === readId.current) { setStatus(current); setReadError(""); }
    } catch (failure) {
      if (mounted.current && id === readId.current) setReadError((failure as Error).message);
    }
  }

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    return () => { mounted.current = false; window.removeEventListener("focus", onFocus); };
  }, [projectId]);

  async function choose() {
    if (!status) { await refresh(); return; }
    setChoosing(true);
    setError("");
    try {
      const { path } = await api.chooseProjectDirectory(projectId);
      if (path && mounted.current) {
        await api.execute({ projectId, commandId: crypto.randomUUID(), type: "project.directory.bind",
          expected: status.binding, payload: { path } });
      }
    } catch (failure) {
      if (mounted.current) setError((failure as Error).message);
    } finally {
      if (mounted.current) { await refresh(); setChoosing(false); }
    }
  }

  if (!status && !readError) return null;
  return <>
    {status?.state === "missing" && <span role="status">找不到工作目录</span>}
    {status?.state === "unbound" && <span>尚未绑定工作目录</span>}
    <button type="button" disabled={disabled || choosing} title={status?.binding?.path} onClick={() => void choose()}>
      {!status ? "重新读取工作目录" : status.state === "missing" ? "重新选择文件夹" :
        status.state === "unbound" ? "选择工作文件夹" : "更换工作文件夹"}
    </button>
    {(error || readError) && <span role="alert">{error || readError}</span>}
  </>;
}
