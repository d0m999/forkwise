import { workspaceError } from './workspace-error';
import { WorkspaceLanguage, useMessages } from './workspace-language';
import { DialogLanguage, useTooltips } from './workspace-appearance';
import { ProjectDirectoryField } from "./project-directory-field";
import { useContext, useEffectEvent, useLayoutEffect, useState, type FormEvent, type RefObject } from "react";
import { type Command } from "./api";

export type CreateProject = Extract<Command, { type: "project.create" }>;

// Lucide Plus, ISC/MIT attribution retained in prototype/open-canvas-r2-20261011/vendor/LICENSE-lucide.txt.
export function NewProjectIcon() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>;
}

export function NewProject({ disabled, create, retry, dialog, source, onOpen, onClose, unavailable, onUnauthorized }: {
  retry: CreateProject | undefined;
  dialog: RefObject<HTMLDialogElement | null>;
  source: HTMLButtonElement | null;
  onOpen: (source: HTMLButtonElement) => void;
  onClose: () => void;
  onUnauthorized: () => void;
  disabled: boolean;
  unavailable: boolean;
  create: (command: CreateProject) => Promise<true | string | Error>;
}) {
  const t = useMessages();
  const language = useContext(WorkspaceLanguage);
  const tooltips = useTooltips();
  const [name, setName] = useState(t.untitled);
  const [path, setPath] = useState<string | null>(null);
  const [submission, setSubmission] = useState<"idle" | "waiting" | "created">("idle");
  const waiting = submission !== "idle";
  const [error, setError] = useState<string | Error>("");
  const [choosing, setChoosing] = useState(false);
  const effectiveName = name.trim();
  // Read the pending command on open. Clearing it after a successful retry must not reopen the dialog.
  const open = useEffectEvent(() => {
    setName(retry?.payload.name ?? t.untitled);
    setPath(retry?.payload.workspaceDirectory?.mode === "existing" ? retry.payload.workspaceDirectory.path : null);
    if (!retry) setError("");
    dialog.current?.showModal();
  });
  useLayoutEffect(() => {
    if (unavailable) dialog.current?.close();
    else if (source) open();
  }, [source, unavailable, dialog]);
  useLayoutEffect(() => {
    // Close only after the workspace has re-enabled or removed the invoking button.
    if (submission !== "created" || disabled) return;
    dialog.current?.close();
    setSubmission("idle");
  }, [submission, disabled, dialog]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (waiting || choosing || disabled || unavailable || !effectiveName) return;
    const command: CreateProject = retry ?? {
      commandId: crypto.randomUUID(), projectId: crypto.randomUUID(), expected: null, type: "project.create",
      payload: { name: effectiveName, workspaceDirectory: path ? { mode: "existing", path } : { mode: "default" } },
    };
    setSubmission("waiting");
    setError("");
    try {
      const result = await create(command);
      if (result === true) {
        setSubmission("created");
        return;
      }
      setError(result);
    } catch (failure) {
      setError(failure as Error);
    }
    setSubmission("idle");
  }

  return <>
    <button type="button" className="project-create" aria-label={t.newProject} title={tooltips ? t.newProject : undefined} aria-haspopup="dialog"
      aria-disabled={unavailable || undefined} disabled={disabled}
      onClick={event => { if (!unavailable) onOpen(event.currentTarget); }}>
      <NewProjectIcon />
    </button>
    <dialog className="card-reference-dialog new-project-dialog" ref={dialog} aria-labelledby="new-project-title" onClose={onClose}
      onCancel={event => { if (waiting || choosing) event.preventDefault(); }} onKeyDown={event => event.stopPropagation()}>
      <form onSubmit={event => void submit(event)}>
        <h2 id="new-project-title">{t.createTitle}</h2>
        <label htmlFor="new-project-name">{t.projectName}</label>
        <input id="new-project-name" autoFocus required maxLength={240} value={name} readOnly={waiting || !!retry}
          onChange={event => setName(event.target.value)} />
        <ProjectDirectoryField name={effectiveName} path={path} onPath={setPath}
          disabled={waiting || !!retry} choosing={choosing} onChoosing={setChoosing} onError={setError} onUnauthorized={onUnauthorized} />
        {error && <p role="alert">{workspaceError(error, language)}</p>}
        <footer>
          <button type="button" disabled={waiting || choosing} onClick={() => dialog.current?.close()}>{t.cancel}</button>
          <button type="submit" disabled={disabled || unavailable || waiting || choosing || !effectiveName}>{retry ? t.retryCreate : t.createButton}</button>
        </footer>
        <DialogLanguage />
      </form>
    </dialog>
  </>;
}
