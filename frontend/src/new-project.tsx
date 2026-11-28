import { ProjectDirectoryField } from "./project-directory-field";
import { useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { type Command } from "./api";

export type CreateProject = Extract<Command, { type: "project.create" }>;

export function NewProject({ disabled, create, retry, trigger, unavailable }: {
  retry: CreateProject | undefined;
  trigger: RefObject<HTMLButtonElement | null>;
  disabled: boolean;
  unavailable: boolean;
  create: (command: CreateProject) => Promise<true | string>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("未命名研究");
  const [path, setPath] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState(false);
  const effectiveName = name.trim();
  useLayoutEffect(() => {
    if (unavailable) dialog.current?.close();
  }, [unavailable]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (waiting || choosing || disabled || unavailable || !effectiveName) return;
    const command: CreateProject = retry ?? {
      commandId: crypto.randomUUID(), projectId: crypto.randomUUID(), expected: null, type: "project.create",
      payload: { name: effectiveName, workspaceDirectory: path ? { mode: "existing", path } : { mode: "default" } },
    };
    setWaiting(true);
    setError("");
    try {
      const result = await create(command);
      if (result === true) {
        dialog.current?.close();
      } else {
        setError(result);
      }
    } catch (failure) {
      setError((failure as Error).message);
    } finally { setWaiting(false); }
  }

  return <>
    <button type="button" ref={trigger} className="project-create" aria-label="新建研究" title="新建研究" aria-haspopup="dialog" aria-disabled={unavailable || undefined} disabled={disabled} onClick={() => {
      if (unavailable) return;
      setName(retry?.payload.name ?? "未命名研究");
      setPath(retry?.payload.workspaceDirectory?.mode === "existing" ? retry.payload.workspaceDirectory.path : null);
      if (!retry) setError("");
      dialog.current?.showModal();
    }}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d="M12 5v14M5 12h14" />
      </svg>
    </button>
    <dialog className="card-reference-dialog new-project-dialog" ref={dialog} aria-labelledby="new-project-title"
      onCancel={event => { if (waiting || choosing) event.preventDefault(); }} onKeyDown={event => event.stopPropagation()}>
      <form onSubmit={event => void submit(event)}>
        <h2 id="new-project-title">创建项目</h2>
        <label htmlFor="new-project-name">项目名称</label>
        <input id="new-project-name" autoFocus required maxLength={240} value={name} readOnly={waiting || !!retry}
          onChange={event => setName(event.target.value)} />
        <ProjectDirectoryField name={effectiveName} path={path} onPath={setPath}
          disabled={waiting || !!retry} choosing={choosing} onChoosing={setChoosing} onError={setError} />
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" disabled={waiting || choosing} onClick={() => dialog.current?.close()}>取消</button>
          <button type="submit" disabled={disabled || unavailable || waiting || choosing || !effectiveName}>{retry ? "重试创建" : "创建"}</button>
        </footer>
      </form>
    </dialog>
  </>;
}
