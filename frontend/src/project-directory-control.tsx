import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ProjectDirectoryStatus } from "../../backend/src/mapping/contracts";
import { api } from "./api";

export type ProjectDirectoryValue = {
  status: ProjectDirectoryStatus | undefined;
  readError: string;
  error: string;
  choosing: boolean;
  refresh: () => Promise<void>;
  choose: () => Promise<void>;
};

export function ProjectDirectoryControl({ projectId, disabled, children }: {
  projectId: string | undefined;
  disabled: boolean;
  children: (directory: ProjectDirectoryValue) => ReactNode;
}) {
  const [status, setStatus] = useState<ProjectDirectoryStatus>();
  const [readError, setReadError] = useState("");
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState(false);
  const mounted = useRef(false);
  const readId = useRef(0);
  const identity = useRef({ projectId, generation: 0 });
  if (identity.current.projectId !== projectId) {
    identity.current = { projectId, generation: identity.current.generation + 1 };
    readId.current = 0;
  }
  const owner = { projectId, generation: identity.current.generation };
  const isOwner = () => mounted.current && identity.current.projectId === owner.projectId &&
    identity.current.generation === owner.generation;

  async function refresh() {
    if (!owner.projectId || !isOwner()) return;
    const id = ++readId.current;
    try {
      const current = await api.projectDirectory(owner.projectId);
      if (isOwner() && id === readId.current) {
        setStatus(current);
        setReadError("");
      }
    } catch (failure) {
      if (isOwner() && id === readId.current) {
        setStatus(undefined);
        setReadError((failure as Error).message);
      }
    }
  }

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useLayoutEffect(() => {
    setStatus(undefined);
    setReadError("");
    setError("");
    setChoosing(false);
  }, [projectId]);

  useEffect(() => {
    if (!projectId) return;
    void refresh();
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [projectId]);

  async function choose() {
    if (!owner.projectId || !isOwner()) return;
    if (!status) { await refresh(); return; }
    if (disabled || choosing) return;
    setChoosing(true);
    setError("");
    try {
      const { path } = await api.chooseProjectDirectory(owner.projectId);
      if (!isOwner()) return;
      if (path) {
        await api.execute({ projectId: owner.projectId, commandId: crypto.randomUUID(), type: "project.directory.bind",
          expected: status.binding, payload: { path } });
      }
    } catch (failure) {
      if (isOwner()) setError((failure as Error).message);
    } finally {
      if (isOwner()) {
        await refresh();
        if (isOwner()) setChoosing(false);
      }
    }
  }

  return <>{children({ status, readError, error, choosing, refresh, choose })}</>;
}

export function directoryIssue(directory: ProjectDirectoryValue) {
  if (directory.error) return { label: "工作目录操作失败，查看详情", short: "目录操作失败", kind: "danger" as const };
  if (directory.readError) return { label: "工作目录状态读取失败，查看详情", short: "目录读取失败", kind: "danger" as const };
  if (directory.status?.state === "missing") return { label: "工作目录缺失，重新选择文件夹", short: "目录缺失", kind: "warning" as const };
  if (directory.status?.state === "unbound") return { label: "尚未绑定工作目录，选择工作文件夹", short: "未绑定目录", kind: "warning" as const };
  return undefined;
}
