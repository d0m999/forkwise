import { WorkspaceLanguage, useMessages } from './workspace-language';
import { DialogLanguage } from './workspace-appearance';
import { MappingError } from './api';
import { workspaceError } from './workspace-error';
import { useContext, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { downloadBlob } from './download';
import './workspace-backup.css';

type BackupStatus = {
  version: string;
  backupBlockedReason: string | null;
  restoreBlockedReason: string | null;
};
type BackupPreview = { sourceVersion: string };
type RestoreResult = BackupPreview & { directory: string };
type BackupAction = 'download' | 'validate' | 'restore';
const endpoint = '/api/workspace/backup';
const progress = {
  download: '正在制作加密备份…',
  validate: '正在解密和校验备份…',
  restore: '正在重新校验并建立隔离恢复副本…',
};

async function backupRequest(path: string, onUnauthorized: () => void, options?: RequestInit) {
  const response = await fetch(endpoint + path, { credentials: 'same-origin', ...options });
  if (!response.ok) {
    if (response.status === 401) onUnauthorized();
    const failure = await response.json().catch(() => ({})) as { message?: string; code?: string };
    throw new MappingError(failure.code ?? 'HTTP_' + response.status, failure.message ?? '本机备份服务暂时不可用，请重试。', undefined, response.status);
  }
  return response;
}

export function WorkspaceBackup({ dialog, close, onUnauthorized }: {
  dialog: RefObject<HTMLDialogElement | null>;
  close: () => void;
  onUnauthorized: () => void;
}) {
  const language = useContext(WorkspaceLanguage);
  const en = language === 'en';
  const t = useMessages();
  const closeButton = useRef<HTMLButtonElement>(null);
  const restoreButton = useRef<HTMLButtonElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const [status, setStatus] = useState<BackupStatus>();
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState<BackupAction>();
  const [completed, setCompleted] = useState<BackupAction>();
  const [error, setError] = useState<Error | string>('');
  const [validated, setValidated] = useState<BackupPreview>();
  const [restored, setRestored] = useState<RestoreResult>();

  const revokeOnRead = useEffectEvent(onUnauthorized);
  useLayoutEffect(() => {
    const element = dialog.current;
    const request = new AbortController();
    element?.showModal();
    closeButton.current?.focus();
    void backupRequest('', revokeOnRead, { signal: request.signal })
      .then(response => response.json() as Promise<BackupStatus>)
      .then(setStatus, failure => {
        if (!request.signal.aborted) setError(failure instanceof Error ? failure : '无法读取备份设置。');
      });
    return () => { request.abort(); element?.close(); };
  }, [dialog]);

  useLayoutEffect(() => {
    if (error) alert.current?.focus();
    else if (restored) result.current?.focus();
    else if (validated) restoreButton.current?.focus();
  }, [error, restored, validated]);

  function requestClose() {
    if (busy) return;
    dialog.current?.close();
    close();
  }

  async function run(action: BackupAction) {
    if (busy || (action !== 'download' && !file) || (action === 'restore' && !validated)) return;
    setBusy(action);
    setError('');
    setCompleted(undefined);
    if (action === 'validate') {
      setValidated(undefined);
      setRestored(undefined);
    }
    try {
      if (action === 'download') {
        const response = await backupRequest('/download', onUnauthorized, { method: 'POST' });
        const filename = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1]
          ?? 'forkwise-workspace.tar.age';
        downloadBlob(await response.blob(), filename);
        setCompleted(action);
      } else {
        const response = await backupRequest('/' + action, onUnauthorized, {
          method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file!,
        });
        if (action === 'validate') {
          setValidated(await response.json() as BackupPreview);
          setCompleted(action);
        } else {
          setRestored(await response.json() as RestoreResult);
          setCompleted(action);
        }
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure : '本机备份服务暂时不可用，请重试。');
    } finally {
      setBusy(undefined);
    }
  }

  const pending = en ? {
    download: 'Creating encrypted backup…',
    validate: 'Decrypting and checking backup…',
    restore: 'Checking again and creating an isolated copy…',
  } : progress;
  const done = en ? {
    download: 'Encrypted backup created. Download started.',
    validate: 'Backup verified. You can now create an isolated copy.',
    restore: 'Isolated copy created. Open it separately to check it.',
  } : {
    download: '加密备份已生成，下载已开始。',
    validate: '校验通过。可以建立隔离恢复副本。',
    restore: '已建立隔离恢复副本，可单独打开核对。',
  };

  return <dialog ref={dialog} className="workspace-backup" data-project-navigation aria-labelledby="workspace-backup-title"
    onCancel={event => {
      // The file chooser reports cancellation through the input.
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      requestClose();
    }}>
    <header>
      <h2 id="workspace-backup-title">{t.backup}</h2>
      <button ref={closeButton} type="button" aria-disabled={!!busy || undefined} onClick={requestClose}>{t.close}</button>
    </header>
    {status && <p className="workspace-backup-version">{en ? 'Current version' : '当前版本'} {status.version}</p>}
    <div role="status">{busy ? pending[busy] : completed && done[completed]}</div>
    {error && <p role="alert" ref={alert} tabIndex={-1}>{workspaceError(error, language)}</p>}
    <section aria-labelledby="workspace-backup-download">
      <h3 id="workspace-backup-download">{en ? 'Back up workspace' : '备份工作台'}</h3>
      <p>{en ? 'Encrypted backups include all projects, original files and saved history. Export from the project menu at the top to save only the current project.' : '加密备份包含所有研究项目、原件和已保存的操作历史。单项目导出位于项目顶部，只包含当前研究。'}</p>
      {status?.backupBlockedReason && <p>{workspaceError(status.backupBlockedReason, language)}</p>}
      <button type="button" disabled={!status || !!status.backupBlockedReason}
        aria-disabled={!!busy || undefined} onClick={() => void run('download')}>{en ? 'Download encrypted backup' : '下载加密备份'}</button>
    </section>
    <section aria-labelledby="workspace-backup-restore">
      <h3 id="workspace-backup-restore">{en ? 'Verify and restore separately' : '校验与隔离恢复'}</h3>
      <p>{en ? 'Choose and verify a file before creating an isolated copy next to the current data folder. The original workspace stays unchanged.' : '先选文件并校验，再决定是否在当前数据目录旁建立新的恢复副本。原工作台的数据保持原样。'}</p>
      {status?.restoreBlockedReason && <p>{workspaceError(status.restoreBlockedReason, language)}</p>}
      <label>{en ? 'Encrypted backup file' : '加密备份文件'}
        <input type="file" accept=".age" disabled={!status || !!status.restoreBlockedReason || !!busy}
          onChange={event => {
            setFile(event.target.files?.[0]);
            setValidated(undefined);
            setRestored(undefined);
            setCompleted(undefined);
            setError('');
          }} />
      </label>
      <div className="workspace-backup-actions">
        <button type="button" disabled={!status || !!status.restoreBlockedReason || !file}
          aria-disabled={!!busy || undefined} onClick={() => void run('validate')}>{en ? 'Verify backup' : '校验备份'}</button>
        <button ref={restoreButton} type="button" disabled={!validated || !!restored}
          aria-disabled={!!busy || undefined} onClick={() => void run('restore')}>{en ? 'Create isolated copy' : '建立隔离恢复副本'}</button>
      </div>
      {validated && <p>{en ? 'Backup source version' : '备份来源版本'} {validated.sourceVersion}</p>}
      {restored && <div ref={result} className="workspace-backup-result" tabIndex={-1}>
        <p>{en ? <>Run this command in <code>backend</code> to open the copy separately. If port 8791 is busy, use an available port.</>
          : <>在 <code>backend</code> 目录运行下面的命令可单独打开副本。若 8791 已被占用，请改用空闲端口。</>}</p>
        <code>FORKWISE_DATA_DIR={'\'' + restored.directory.replaceAll("'", "'\\''") + '\''} FORKWISE_PORT=8791 npm run start:workspace</code>
        <p>{en ? <>Open the URL in <code>local-access.json</code> in the new folder to check projects and original files.</>
          : <>打开新目录下 <code>local-access.json</code> 里的网址，核对项目和原件。</>}</p>
      </div>}
    </section>
    <DialogLanguage />
  </dialog>;
}
