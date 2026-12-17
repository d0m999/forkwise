import { WorkspaceLanguage, useMessages } from './workspace-language';
import { DialogLanguage } from './workspace-appearance';
import { api, MappingError } from './api';
import { workspaceError } from './workspace-error';
import { useContext, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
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

async function backupRequest(path: string, options?: RequestInit) {
  const response = await fetch(endpoint + path, { credentials: 'same-origin', ...options });
  if (!response.ok) {
    const failure = await response.json().catch(() => ({})) as { message?: string; code?: string };
    throw new MappingError(failure.code ?? 'HTTP_' + response.status, failure.message ?? '本机备份服务暂时不可用，请重试。', undefined, response.status);
  }
  return response;
}

export type BackupProps = {
  lastBackup: Date | undefined;
  onCreated: (time: Date) => void;
  onUnauthorized: () => void;
};

export function WorkspaceBackup({ lastBackup, onCreated, onUnauthorized, onBusy }: BackupProps & {
  onBusy: (busy: boolean) => void;
}) {
  const language = useContext(WorkspaceLanguage);
  const en = language === 'en';
  const t = useMessages();
  const [scopeOpen, setScopeOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const restoreButton = useRef<HTMLButtonElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const [status, setStatus] = useState<BackupStatus & { count: number }>();
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState<BackupAction>();
  const [completed, setCompleted] = useState<BackupAction>();
  const [error, setError] = useState<Error | string>('');
  const [validated, setValidated] = useState<BackupPreview>();
  const [restored, setRestored] = useState<RestoreResult>();

  const revokeOnRead = useEffectEvent(onUnauthorized);
  useLayoutEffect(() => {
    const request = new AbortController();
    void Promise.all([
      backupRequest('', { signal: request.signal }).then(response => response.json() as Promise<BackupStatus>),
      api.projects(),
    ]).then(([settings, projects]) => {
      if (!request.signal.aborted) setStatus({ ...settings, count: projects.length });
    }, failure => {
      if (request.signal.aborted) return;
      if (failure instanceof MappingError && failure.status === 401) revokeOnRead();
      else setError(failure instanceof Error ? failure : '无法读取备份设置。');
    });
    return () => request.abort();
  }, [attempt]);

  useLayoutEffect(() => {
    if (error) alert.current?.focus();
    else if (restored) result.current?.focus();
    else if (validated) restoreButton.current?.focus();
  }, [error, restored, validated, language]);

  async function run(action: BackupAction) {
    if (busy || (action !== 'download' && !file) || (action === 'restore' && !validated)) return;
    onBusy(true);
    setBusy(action);
    setError('');
    setCompleted(undefined);
    if (action === 'validate') {
      setValidated(undefined);
      setRestored(undefined);
    }
    try {
      if (action === 'download') {
        const response = await backupRequest('/download', { method: 'POST' });
        const filename = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1]
          ?? 'forkwise-workspace.tar.age';
        downloadBlob(await response.blob(), filename);
        onCreated(new Date());
        setCompleted(action);
      } else {
        const response = await backupRequest('/' + action, {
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
      if (failure instanceof MappingError && failure.status === 401) onUnauthorized();
      else setError(failure instanceof Error ? failure : '本机备份服务暂时不可用，请重试。');
    } finally {
      setBusy(undefined);
      onBusy(false);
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

  return <div className="workspace-backup">
    {status && <p className="workspace-backup-version">
      <strong>{en ? `${status.count} project${status.count === 1 ? '' : 's'}` : `${status.count} 项研究`}</strong>
      {' · '}{en ? 'Current version' : '当前版本'} {status.version}
    </p>}
    <p>{lastBackup
      ? <>{en ? 'Last encrypted backup generated in this tab' : '本次打开工作台后最近生成加密备份的时间'} <time dateTime={lastBackup.toISOString()}>{lastBackup.toLocaleString(en ? 'en' : 'zh-CN')}</time></>
      : en ? 'No successful backup recorded in this tab.' : '本次打开工作台后暂无成功备份记录。'}</p>
    <p>{en ? 'Check your browser downloads to confirm the file was saved.' : '请在浏览器下载记录中确认文件是否已保存。'}</p>
    <div className="workspace-backup-actions">
      <button className="backup-now" type="button" disabled={!status || !!status.backupBlockedReason}
        aria-disabled={!!busy || undefined} onClick={() => void run('download')}>{en ? 'Back up now' : '立即备份'}</button>
      <button type="button" aria-expanded={scopeOpen} onClick={() => setScopeOpen(!scopeOpen)}>{en ? 'Backup scope' : '备份范围'}</button>
      <button type="button" aria-expanded={restoreOpen} disabled={!!busy} onClick={() => setRestoreOpen(!restoreOpen)}>{en ? 'Restore from file' : '从文件恢复'}</button>
    </div>
    {status?.backupBlockedReason && <p>{workspaceError(status.backupBlockedReason, language)}</p>}
    <div role="status">{busy ? pending[busy] : completed && done[completed]}</div>
    {error && <p role="alert" ref={alert} tabIndex={-1}>{workspaceError(error, language)}
      {!status && <button type="button" onClick={() => { setError(''); setAttempt(attempt + 1); }}>{t.retry}</button>}
    </p>}
    {scopeOpen && <section>
      <h4>{en ? 'Backup scope' : '备份范围'}</h4>
      <p>{en ? 'Includes all saved projects, versions, history and eligible original files. Export just the current project from its project menu.' : '包含所有已保存的研究、版本、操作历史和可备份原件。单项目导出位于项目菜单，只包含当前研究。'}</p>
      <p>{en ? 'Gaps: restricted materials retain only an index and omission notes. Missing required originals block backup or verification.' : '资料缺口：受限材料只保留索引和省略说明。缺少必要原件时，备份或校验会停止。'}</p>
      <p>{en ? 'Excludes the separate research.sqlite database, external working directories and conversations, unsaved drafts, access and task credentials, and recovery keys.' : '不包含独立旧库 research.sqlite、外部工作目录、外部对话、未保存草稿、访问凭据、任务凭据和恢复密钥。'}</p>
    </section>}
    <section hidden={!restoreOpen} aria-labelledby="workspace-backup-restore">
      <h4 id="workspace-backup-restore">{en ? 'Verify and restore separately' : '校验与隔离恢复'}</h4>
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
    <section>
      <h4>{en ? 'Automatic backup' : '自动备份'}</h4>
      <p>{en ? 'Unavailable in this version. Back up manually.' : '当前版本暂不支持自动备份，请手动备份。'}</p>
    </section>
    <section>
      <h4>{en ? 'Local backups' : '本机备份'}</h4>
      <p>{en ? 'This version does not keep local backup records. Manage downloaded files yourself.' : '当前版本不保留本机备份记录，请自行保管下载的加密文件。'}</p>
    </section>
    <DialogLanguage />
  </div>;
}
