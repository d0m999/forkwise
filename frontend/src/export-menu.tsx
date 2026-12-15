import { useMessages } from './workspace-language';
import { useTooltips } from './workspace-appearance';
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { api, type Project } from './api';
import { downloadBlob, exportFilename } from './download';
import { ImportPackage } from './import-package';
import type { ProjectDirectoryValue } from './project-directory-control';

type ExportKind = 'markdown' | 'image' | 'package';
type ExportAction = ExportKind | 'lightImage';
export type ExportStatus = { phase: 'pending' | 'done' | 'failed'; message: string };

const mebibytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;

const EXPORT_STEPS: Record<ExportKind, {
  label: string;
  busy: string;
  done: string;
  failed: string;
  extension: 'md' | 'png' | 'zip';
  load: (project: Project, image: () => Promise<Blob>) => Promise<{ blob: Blob; notice?: string }>;
}> = {
  markdown: {
    label: '下载可读摘要（Markdown）',
    busy: '正在生成可读摘要…',
    done: '可读摘要下载已开始',
    failed: '摘要生成失败，请重试；项目未修改',
    extension: 'md',
    load: async (project) => ({ blob: await api.readableSummary(project.id, project.revision) }),
  },
  image: {
    label: '下载画布图像（PNG）',
    busy: '正在生成画布图像…',
    done: '画布图像下载已开始',
    failed: '画布图像生成失败，请重试；项目未修改',
    extension: 'png',
    load: async (_project, image) => ({ blob: await image() }),
  },
  package: {
    label: '下载完整项目包（ZIP）',
    busy: '正在生成完整项目包…',
    done: '完整项目包下载已开始',
    failed: '完整项目包生成失败，请重试；项目未修改',
    extension: 'zip',
    load: async (project) => {
      const { blob, restorable, limit } = await api.fullPackage(project.id, project.revision);
      if (restorable) return { blob };
      return {
        blob,
        notice: `完整项目包 ${mebibytes(blob.size)}，超过本入口约 ${mebibytes(limit)} 的恢复上限；这份包能下载，但不能在这里导入恢复。`,
      };
    },
  },
};

export function ProjectMenu({ project, disabled, exportDisabled, report, image, open, onOpenChange,
  trigger, onRename, onRecords, externalAccess, editInProgress, importDisabled, onImported, directory, directoryDisabled }: {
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
  onImported: (projectId: string, notice?: string) => Promise<void>;
  directory: ProjectDirectoryValue | undefined;
  directoryDisabled: boolean;
}) {
  const t = useMessages();
  const tooltips = useTooltips();
  const [view, setView] = useState<'main' | 'export'>('main');
  const previousView = useRef(view);
  const [busy, setBusy] = useState<ExportAction | null>(null);
  const exportGeneration = useRef(0);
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
      if (current()) report({ phase: 'failed', message: error instanceof Error ? error.message : step.failed });
    } finally {
      if (current()) {
        setBusy(null);
        requestAnimationFrame(() => {
          if (current() && (document.activeElement === document.body || document.activeElement === document.documentElement) && returnFocus?.isConnected && returnFocus.offsetParent !== null)
            focusItem(returnFocus);
        });
      }
    }
  }

  const directoryLabel = !directory?.status ? '重新读取工作目录' : directory.status.state === 'missing' ? '重新选择文件夹' :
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
      <span>{t.project}</span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    <div id={menuId} className="project-menu-popover export-popover" hidden={!open}>
      <div role="menu" aria-label={view === 'export' ? '导出当前项目' : t.projectMenu} hidden={view !== 'main'}>
        {project && <section className="project-menu-section" data-project-action aria-label="当前项目">
          <h2>当前项目</h2>
          <p className="project-menu-project-name" title={project.name}>{project.name}</p>
          <button type="button" role="menuitem" tabIndex={-1} aria-label="重命名当前项目" aria-disabled={disabled || undefined} onClick={() => {
            if (disabled) return;
            onOpenChange(false);
            onRename();
          }}>重命名</button>
        </section>}
        {project && <section className="project-menu-section" data-project-action aria-label="研究记录">
          <h2>研究记录</h2>
          <button type="button" role="menuitem" tabIndex={-1} disabled={disabled} aria-haspopup="dialog"
            onClick={event => {
              focusItem(event.currentTarget);
              onRecords({ projectId: project.id });
            }}>AI 整理记录</button>
          <button type="button" role="menuitem" tabIndex={-1} disabled={disabled} aria-haspopup="dialog"
            onClick={event => {
              focusItem(event.currentTarget);
              onRecords({ projectId: project.id, verification: true });
            }}>公开查证记录</button>
        </section>}
        <section className="project-menu-section" aria-label="数据">
          <h2>数据</h2>
          <ImportPackage disabled={importDisabled} onImported={onImported} menuItem returnFocus={trigger} onOpen={() => onOpenChange(false)} />
          {project && <button ref={exportEntry} data-project-action type="button" role="menuitem" tabIndex={-1}
            onClick={() => setView('export')}>导出…</button>}
        </section>
        {project && directory && <section className="project-menu-section project-menu-directory" data-project-action aria-label="工作目录">
          <h2>工作目录</h2>
          {directory.status?.binding?.path && <p className="project-directory-path" title={directory.status.binding.path}>{directory.status.binding.path}</p>}
          {directory.status?.state === 'missing' && <p className="project-directory-warning">找不到已绑定的工作目录，可重新选择文件夹。</p>}
          {directory.status?.state === 'unbound' && <p className="project-directory-warning">项目会话将使用所选文件夹作为工作目录。</p>}
          {(directory.error || directory.readError) && <p className="project-directory-warning">{directory.error || directory.readError}</p>}
          <button type="button" role="menuitem" tabIndex={-1} disabled={directoryDisabled}
            aria-disabled={directory.choosing || undefined} onClick={() => {
              if (!directory.choosing) void directory.choose();
            }}>
            {directory.choosing ? '正在选择…' : directoryLabel}
          </button>
        </section>}
        {project && externalAccess && <section className="project-menu-section" data-project-action aria-label="外部访问">
          <h2>外部访问</h2>
          <button type="button" role="menuitem" tabIndex={-1} data-workspace-external-access aria-haspopup="dialog"
            disabled={externalAccess.disabled} onClick={event => {
              focusItem(event.currentTarget);
              externalAccess.open(project.id);
            }}>外部 Agent 授权</button>
        </section>}
      </div>
      {project && <div role="menu" data-project-action aria-label="导出当前项目" hidden={view !== 'export'}>
        <section className="project-menu-section export-description" aria-label="导出说明">
          <h2>导出当前项目</h2>
          <p>只导出当前已保存状态；未保存草稿不包含在内。</p>
          <p>摘要是可读文本，不含完整恢复数据或原件；图像呈现画布，不含完整正文，也不是备份。</p>
          <p>完整项目包包含已保存的数据和资源文件，可离开本机读取；它不是加密备份，导入时会新建一份独立研究。</p>
          {exportDisabled && <p role="note">当前有未保存内容，请先完成保存；导出只读取已保存状态。</p>}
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
          {kind === 'lightImage' ? (busy === kind ? EXPORT_STEPS.image.busy : '仅本次下载浅色版（PNG）')
            : busy === kind ? EXPORT_STEPS[kind].busy : EXPORT_STEPS[kind].label}
        </button>)}
        <button type="button" role="menuitem" tabIndex={-1} onClick={() => setView('main')}>返回项目菜单</button>
      </div>}
    </div>
  </div>;
}
