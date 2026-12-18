import { WorkspaceLanguage, useMessages, type Language } from './workspace-language';
import { workspaceError } from './workspace-error';
import { useTooltips } from './workspace-appearance';
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { api, isWorkspaceUnauthorized, type Project } from './api';
import { downloadBlob, exportFilename } from './download';
import { ImportPackage, type ImportNotice } from './import-package';
import type { ProjectDirectoryValue } from './project-directory-control';

type ExportKind = 'markdown' | 'image' | 'package';
type ExportAction = ExportKind | 'lightImage';
type Copy = Record<Language, string>;
export type ExportStatus = { phase: 'pending' | 'done' | 'failed'; message: Copy };

const mebibytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;

const EXPORT_STEPS: Record<ExportKind, {
  label: Copy;
  busy: Copy;
  done: Copy;
  failed: Copy;
  extension: 'md' | 'png' | 'zip';
  load: (project: Project, image: () => Promise<Blob>) => Promise<{ blob: Blob; notice?: Copy }>;
}> = {
  markdown: {
    label: { 'zh-CN': '下载可读摘要（Markdown）', en: 'Download readable summary (Markdown)' },
    busy: { 'zh-CN': '正在生成可读摘要…', en: 'Generating summary…' },
    done: { 'zh-CN': '可读摘要下载已开始', en: 'Summary download started' },
    failed: { 'zh-CN': '摘要生成失败，请重试；项目未修改', en: 'Can’t generate the summary. Retry. The project is unchanged.' },
    extension: 'md',
    load: async (project) => ({ blob: await api.readableSummary(project.id, project.revision) }),
  },
  image: {
    label: { 'zh-CN': '下载画布图像（PNG）', en: 'Download canvas image (PNG)' },
    busy: { 'zh-CN': '正在生成画布图像…', en: 'Generating canvas image…' },
    done: { 'zh-CN': '画布图像下载已开始', en: 'Canvas image download started' },
    failed: { 'zh-CN': '画布图像生成失败，请重试；项目未修改', en: 'Can’t generate the image. Retry. The project is unchanged.' },
    extension: 'png',
    load: async (_project, image) => ({ blob: await image() }),
  },
  package: {
    label: { 'zh-CN': '下载完整项目包（ZIP）', en: 'Download complete project package (ZIP)' },
    busy: { 'zh-CN': '正在生成完整项目包…', en: 'Generating project package…' },
    done: { 'zh-CN': '完整项目包下载已开始', en: 'Project package download started' },
    failed: { 'zh-CN': '完整项目包生成失败，请重试；项目未修改', en: 'Can’t generate the package. Retry. The project is unchanged.' },
    extension: 'zip',
    load: async (project) => {
      const { blob, restorable, limit } = await api.fullPackage(project.id, project.revision);
      if (restorable) return { blob };
      return {
        blob,
        notice: {
          en: `The package (${mebibytes(blob.size)}) exceeds the import limit of about ${mebibytes(limit)}. You can download it but cannot import it here.`,
          'zh-CN': `完整项目包 ${mebibytes(blob.size)}，超过本入口约 ${mebibytes(limit)} 的恢复上限；这份包能下载，但不能在这里导入恢复。`,
        },
      };
    },
  },
};

export function ProjectMenu({ project, disabled, exportDisabled, report, image, open, onOpenChange,
  trigger, onRename, onRecords, externalAccess, editInProgress, importDisabled, revoked, onUnauthorized, onImported, directory, directoryDisabled }: {
  project: Project | undefined;
  disabled: boolean;
  exportDisabled: boolean;
  report: (status: ExportStatus) => void;
  image: (light: boolean) => Promise<Blob>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: RefObject<HTMLButtonElement | null>;
  onRename: () => void;
  onRecords: (request: { projectId: string; verification?: true }) => void;
  externalAccess: { disabled: boolean; open: (projectId: string) => void } | undefined;
  editInProgress: boolean;
  importDisabled: boolean;
  revoked: boolean;
  onUnauthorized: () => void;
  onImported: (projectId: string, notice?: ImportNotice) => Promise<void>;
  directory: ProjectDirectoryValue | undefined;
  directoryDisabled: boolean;
}) {
  const t = useMessages();
  const language = useContext(WorkspaceLanguage);
  const en = language === 'en';
  const tooltips = useTooltips();
  const [view, setView] = useState<'main' | 'export'>('main');
  const previousView = useRef(view);
  const [busy, setBusy] = useState<ExportAction | null>(null);
  const exportGeneration = useRef(0);
  const pendingFocus = useRef<{ generation: number; button: HTMLButtonElement } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const exportEntry = useRef<HTMLButtonElement>(null);
  const defaultImage = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  function enabledItems() {
    return [...(root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled):not([aria-disabled="true"])') ?? [])]
      .filter(item => item.offsetParent !== null);
  }

  function focusItem(item: HTMLButtonElement | undefined) {
    if (!item) return;
    root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"][tabindex="0"]').forEach(candidate => {
      candidate.tabIndex = -1;
    });
    item.tabIndex = 0;
    item.focus({ preventScroll: true });
    item.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function closeAndFocus() {
    onOpenChange(false);
    setView('main');
    if (!editInProgress || root.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    const returning = previousView.current === 'export' && view === 'main';
    previousView.current = view;
    if (!open) return;
    // 切页与还焦在同一次提交中完成，避免下一帧覆盖用户已经移走的焦点。
    if (returning) focusItem(exportEntry.current ?? undefined);
    // Inspecting the menu with the pointer must not end the edit that blocks authorization.
    else if (view === 'export' || !editInProgress || document.activeElement === trigger.current) focusItem(enabledItems()[0]);
  }, [open, view]);

  useLayoutEffect(() => {
    if (!project) setView('main');
    setBusy(null);
    // 切走再返回同一项目时，先前的导出也不能接管当前菜单。
    return () => { exportGeneration.current++; };
  }, [project?.id]);

  // 等 React 提交按钮的启用状态再还焦，单次动画帧可能早于这次提交。
  useLayoutEffect(() => {
    if (busy || !pendingFocus.current) return;
    const { generation, button } = pendingFocus.current;
    pendingFocus.current = null;
    if (generation !== exportGeneration.current || revoked || !open || view !== 'export') return;
    if (document.activeElement !== document.body && document.activeElement !== document.documentElement) return;
    if (button.isConnected && !button.disabled && button.offsetParent !== null) focusItem(button);
  }, [busy]);

  useEffect(() => {
    if (!open) setView('main');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('dialog[open]')) return;
      if (!root.current?.contains(event.target as Node)) {
        onOpenChange(false);
        setView('main');
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (view === 'export') setView('main');
      else closeAndFocus();
    };
    document.addEventListener('pointerdown', close);
    window.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', escape, true);
    };
  }, [open, view, editInProgress]);

  async function run(kind: ExportAction) {
    if (!project || exportDisabled || busy) return;
    const generation = ++exportGeneration.current;
    const current = () => generation === exportGeneration.current;
    const step = EXPORT_STEPS[kind === 'lightImage' ? 'image' : kind];
    const returnFocus = kind === 'lightImage' ? defaultImage.current
      : document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    setBusy(kind);
    report({ phase: 'pending', message: step.busy });
    try {
      const { blob, notice } = await step.load(project, () => image(kind === 'lightImage'));
      if (!current()) return;
      if (notice) report({ phase: 'done', message: notice });
      downloadBlob(blob, exportFilename(project.name, project.revision, step.extension));
      if (!notice) report({ phase: 'done', message: step.done });
    } catch (error) {
      if (!current()) return;
      if (isWorkspaceUnauthorized(error)) return onUnauthorized();
      report({ phase: 'failed', message: error instanceof Error
        ? { 'zh-CN': error.message, en: workspaceError(error, 'en') } : step.failed });
    } finally {
      if (current()) {
        pendingFocus.current = returnFocus ? { generation, button: returnFocus } : null;
        setBusy(null);
      }
    }
  }

  const directoryLabel = en ? (!directory?.status ? 'Reload working directory' : directory.status.state === 'missing'
    ? 'Choose another folder' : directory.status.state === 'unbound' ? 'Choose working folder' : 'Change working folder')
    : !directory?.status ? '重新读取工作目录' : directory.status.state === 'missing' ? '重新选择文件夹' :
    directory.status.state === 'unbound' ? '选择工作文件夹' : '更换工作文件夹';

  return <div className="project-menu export-menu" ref={root} data-popover-root onKeyDown={event => {
    if (!open) return;
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      if (event.key === 'Enter') event.preventDefault();
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      const controls = [...document.querySelectorAll<HTMLButtonElement>('.topbar button:not(:disabled)')]
        .filter(item => item.offsetParent !== null && item.tabIndex >= 0 && getComputedStyle(item).visibility !== 'hidden' && (!root.current?.contains(item) || item === trigger.current));
      const index = controls.indexOf(trigger.current!);
      const next = controls[Math.max(0, Math.min(controls.length - 1, index + (event.shiftKey ? -1 : 1)))];
      onOpenChange(false);
      setView('main');
      next?.focus({ preventScroll: true });
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const items = enabledItems();
    if (!items.length) return;
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : event.key === 'ArrowDown' ? (index + 1 + items.length) % items.length : (index <= 0 ? items.length : index) - 1;
    focusItem(items[next]);
  }}>
    <button ref={trigger} type="button" className="project-menu-trigger" aria-label={t.projectMenu} title={tooltips ? t.projectMenu : undefined} aria-haspopup="menu"
      onMouseDown={event => { if (editInProgress) event.preventDefault(); }}
      aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => onOpenChange(!open)}>
      <span>{t.project}</span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    <div id={menuId} className="project-menu-popover export-popover" hidden={!open}>
      <div role="menu" aria-label={view === 'export' ? (en ? 'Export current project' : '导出当前项目') : t.projectMenu} hidden={view !== 'main'}>
        {project && <section className="project-menu-section" data-project-action aria-label={en ? 'Current project' : '当前项目'}>
          <h2>{en ? 'Current project' : '当前项目'}</h2>
          <p className="project-menu-project-name" title={project.name}>{project.name}</p>
          <button type="button" role="menuitem" tabIndex={-1} aria-label={en ? 'Rename current project' : '重命名当前项目'} aria-disabled={disabled || undefined} onClick={() => {
            if (disabled) return;
            onOpenChange(false);
            onRename();
          }}>{en ? 'Rename' : '重命名'}</button>
        </section>}
        {project && <section className="project-menu-section" data-project-action aria-label={en ? 'Research records' : '研究记录'}>
          <h2>{en ? 'Research records' : '研究记录'}</h2>
          <button type="button" role="menuitem" tabIndex={-1} disabled={disabled} aria-haspopup="dialog"
            onClick={event => {
              focusItem(event.currentTarget);
              onRecords({ projectId: project.id });
            }}>{en ? 'AI organization records' : 'AI 整理记录'}</button>
          <button type="button" role="menuitem" tabIndex={-1} disabled={disabled} aria-haspopup="dialog"
            onClick={event => {
              focusItem(event.currentTarget);
              onRecords({ projectId: project.id, verification: true });
            }}>{en ? 'Public verification records' : '公开查证记录'}</button>
        </section>}
        <section className="project-menu-section" aria-label={en ? 'Data' : '数据'}>
          <h2>{en ? 'Data' : '数据'}</h2>
          <ImportPackage disabled={importDisabled} revoked={revoked} onUnauthorized={onUnauthorized}
            onImported={onImported} menuItem returnFocus={trigger} onOpen={() => onOpenChange(false)} />
          {project && <button ref={exportEntry} data-project-action type="button" role="menuitem" tabIndex={-1}
            onClick={() => setView('export')}>{en ? 'Export…' : '导出…'}</button>}
        </section>
        {project && directory && <section className="project-menu-section project-menu-directory" data-project-action aria-label={en ? 'Working directory' : '工作目录'}>
          <h2>{en ? 'Working directory' : '工作目录'}</h2>
          {directory.status?.binding?.path && <p className="project-directory-path" title={directory.status.binding.path}>{directory.status.binding.path}</p>}
          {directory.status?.state === 'missing' && <p className="project-directory-warning">{en ? 'The linked working directory is missing. Choose another folder.' : '找不到已绑定的工作目录，可重新选择文件夹。'}</p>}
          {directory.status?.state === 'unbound' && <p className="project-directory-warning">{en ? 'Project sessions will use this folder as their working directory.' : '项目会话将使用所选文件夹作为工作目录。'}</p>}
          {(directory.error || directory.readError) && <p className="project-directory-warning">{directory.error || directory.readError}</p>}
          <button type="button" role="menuitem" tabIndex={-1} disabled={directoryDisabled}
            aria-disabled={directory.choosing || undefined} onClick={() => {
              if (!directory.choosing) void directory.choose();
            }}>
            {directory.choosing ? (en ? 'Choosing…' : '正在选择…') : directoryLabel}
          </button>
        </section>}
        {project && externalAccess && <section className="project-menu-section" data-project-action aria-label={en ? 'External access' : '外部访问'}>
          <h2>{en ? 'External access' : '外部访问'}</h2>
          <button type="button" role="menuitem" tabIndex={-1} data-workspace-external-access aria-haspopup="dialog"
            disabled={externalAccess.disabled} onClick={event => {
              focusItem(event.currentTarget);
              externalAccess.open(project.id);
            }}>{en ? 'External Agent permissions' : '外部 Agent 授权'}</button>
        </section>}
      </div>
      {project && <div role="menu" data-project-action aria-busy={!!busy} aria-label={en ? 'Export current project' : '导出当前项目'} hidden={view !== 'export'}>
        <section className="project-menu-section export-description" aria-label={en ? 'Export details' : '导出说明'}>
          <h2>{en ? 'Export current project' : '导出当前项目'}</h2>
          <p>{en ? 'Exports include only saved data. Unsaved drafts are excluded.' : '只导出当前已保存状态；未保存草稿不包含在内。'}</p>
          <p>{en ? 'The summary omits recovery data and original files. The image shows the canvas without full card text. Neither is a backup.' : '摘要是可读文本，不含完整恢复数据或原件；图像呈现画布，不含完整正文，也不是备份。'}</p>
          <p>{en ? 'The complete package includes saved data and resources readable on other devices. It is unencrypted. Import creates a separate project.' : '完整项目包包含已保存的数据和资源文件，可离开本机读取；它不是加密备份，导入时会新建一份独立研究。'}</p>
          {exportDisabled && <p role="note">{en ? 'Finish saving before exporting. Only saved data is included.' : '当前有未保存内容，请先完成保存；导出只读取已保存状态。'}</p>}
        </section>
        {(['markdown', 'image', 'lightImage', 'package'] as ExportAction[]).map(kind => <button
          ref={kind === 'image' ? defaultImage : undefined}
          className={kind === 'lightImage' ? 'export-light-image' : undefined}
          onBlur={event => {
            if (kind === 'lightImage' && document.documentElement.dataset.colorScheme === 'light' && defaultImage.current?.offsetParent)
              focusItem(defaultImage.current);
          }}
          key={kind} type="button" role="menuitem" tabIndex={-1}
          disabled={exportDisabled || !!busy} onClick={() => void run(kind)}>
          {kind === 'lightImage' ? (busy === kind ? EXPORT_STEPS.image.busy[language] : en ? 'Download in light mode this time (PNG)' : '仅本次下载浅色版（PNG）')
            : busy === kind ? EXPORT_STEPS[kind].busy[language] : EXPORT_STEPS[kind].label[language]}
        </button>)}
        <button type="button" role="menuitem" tabIndex={-1} onClick={() => setView('main')}>{en ? 'Back to project menu' : '返回项目菜单'}</button>
      </div>}
    </div>
  </div>;
}
