import { WorkspaceLanguage, useMessages } from './workspace-language';
import { DialogLanguage } from './workspace-appearance';
import { api, MappingError } from './api';
import { workspaceError } from './workspace-error';
import { useContext, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { downloadBlob } from './download';
import './workspace-backup.css';

type BackupStatus = {
  version: string;
  needsKey: boolean;
  records: { id: string; createdAt: string; expiresAt: string; size: number; kind: 'manual'; verified: boolean }[] | null;
  backupBlockedReason: string | null;
  restoreBlockedReason: string | null;
};
type BackupPreview = { sourceVersion: string };
type RestoreResult = BackupPreview & { directory: string };
type BackupAction = 'create' | 'key' | 'check' | 'current' | 'download' | 'validate' | 'restore';
const endpoint = '/api/workspace/backup';
const progress = {
  create: '正在制作加密备份…',
  key: '正在生成恢复密钥…',
  check: '正在核对密钥…',
  current: '正在核对当前恢复密钥…',
  download: '正在读取加密文件…',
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
  prepareBackup: () => Promise<string[]>;
  onUnauthorized: () => void;
};

export function WorkspaceBackup({ prepareBackup, onUnauthorized, onBusy }: BackupProps & {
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
  const [completed, setCompleted] = useState<BackupAction | 'replaced'>();
  const [error, setError] = useState<Error | string>('');
  const [validated, setValidated] = useState<BackupPreview>();
  const [restored, setRestored] = useState<RestoreResult>();

  const [cleanupPending, setCleanupPending] = useState(false);
  const [setup, setSetup] = useState<'first' | 'manage' | 'replace'>();
  const replacing = setup === 'replace';
  const [expected, setExpected] = useState<string>();
  const [matched, setMatched] = useState(false);
  const [issues, setIssues] = useState<string[]>([]);
  const records = status?.records ?? [];
  const lastBackup = records[0] && new Date(records[0].createdAt);
  const issueLabels: Record<string, string> = en
    ? { cards: 'Card drafts or conflicts', media: 'Images or attachments', canvas: 'Canvas edits or unconfirmed operations' }
    : { cards: '卡片草稿或冲突', media: '图片或附件', canvas: '画布编辑或尚未确认的操作' };

  function cancel() {
    setSetup(undefined);
    setExpected(undefined);
    setMatched(false);
    setError('');
    setIssues([]);
    setCompleted(undefined);
  }

  async function digest(file: Blob) {
    const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  }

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

  async function run(action: BackupAction, input?: File | string) {
    if (busy || !status || (action === 'validate' && !file) || (action === 'restore' && !validated)) return;
    onBusy(true);
    setBusy(action);
    setError('');
    setCompleted(undefined);
    if (action === 'validate') {
      setValidated(undefined);
      setRestored(undefined);
    }
    let replacementSent = false;
    try {
      if (action === 'key') {
        setMatched(false);
        setExpected(undefined);
        const key = await (await backupRequest(replacing ? '/key/replace' : '/key', { method: 'POST' })).blob();
        const expectedDigest = await digest(key);
        downloadBlob(key, replacing ? 'forkwise-recovery-' + crypto.randomUUID() + '.txt' : 'forkwise-recovery.txt');
        setExpected(expectedDigest);
        setCompleted(action);
      } else if (action === 'current') {
        if (!(input instanceof File) || input.size > 16384) {
          setError('无法读取密钥文件，请重新选择。');
          return;
        }
        await backupRequest('/key/check', { method: 'POST', body: input });
        setCompleted(action);
      } else if (action === 'check') {
        setMatched(false);
        if (!(input instanceof File) || input.size > 16384 || await digest(input) !== expected) {
          setError('文件不匹配，请重新选择刚保存的恢复密钥。');
          return;
        }
        setMatched(true);
        setCompleted(action);
      } else if (action === 'create') {
        if (status.needsKey && !matched) {
          setSetup('first');
          return;
        }
        if (input !== 'saved') {
          const remaining = await prepareBackup();
          setIssues(remaining);
          if (remaining.length) return;
        }
        replacementSent = replacing;
        const response = await backupRequest(replacing ? '/create/replace' : '/create', {
          method: 'POST', headers: expected ? { 'X-Recovery-Digest': expected } : {},
        });
        const result = await response.json() as Pick<BackupStatus, 'records'> & { cleanupPending?: boolean };
        if (replacing && (!Array.isArray(result?.records) || !result.records.length)) throw new Error();
        setCleanupPending(!!result.cleanupPending);
        setStatus({ ...status, records: result.records, needsKey: false });
        cancel();
        setCompleted(replacing ? 'replaced' : action);
      } else if (action === 'download') {
        const response = await backupRequest('/records/' + input, { method: 'POST' });
        const filename = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1]
          ?? 'forkwise-workspace.tar.age';
        downloadBlob(await response.blob(), filename);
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
      else if (replacementSent && (!(failure instanceof MappingError) || failure.code.startsWith('HTTP_'))) {
        cancel();
        setError('换钥结果未确认。请保留新旧两份密钥，重新打开备份页核对当前密钥和本机记录。');
      } else if (action === 'check') setError('无法读取密钥文件，请重新选择。');
      else setError(failure instanceof Error ? failure : '本机备份服务暂时不可用，请重试。');
    } finally {
      setBusy(undefined);
      onBusy(false);
    }
  }

  const pending = en ? {
    create: 'Creating encrypted backup…',
    key: 'Generating recovery key…',
    check: 'Checking recovery key…',
    current: 'Checking current recovery key…',
    download: 'Reading encrypted file…',
    validate: 'Decrypting and checking backup…',
    restore: 'Checking again and creating an isolated copy…',
  } : progress;
  const done = en ? {
    current: 'Key matches the current workspace. No copy was created.',
    replaced: 'Encrypted backup saved locally. Future backups will use the new key.',
    create: 'Encrypted backup saved locally.',
    key: 'Key download requested. Check your browser downloads.',
    check: 'Key matches. Confirm to create the backup.',
    download: 'Download requested. Check your browser downloads.',
    validate: 'Backup verified. You can now create an isolated copy.',
    restore: 'Isolated copy created. Open it separately to check it.',
  } : {
    current: '密钥与当前工作台匹配，未创建副本。',
    replaced: '加密备份已写入本机，后续备份已更换为新密钥。',
    create: '加密备份已写入本机。',
    key: '恢复密钥已发起下载，请检查浏览器下载记录。',
    check: '密钥匹配，请确认创建备份。',
    download: '已发起下载，请在浏览器下载记录中确认是否保存。',
    validate: '校验通过。可以建立隔离恢复副本。',
    restore: '已建立隔离恢复副本，可单独打开核对。',
  };

  return <div className="workspace-backup">
    {status && <p className="workspace-backup-version">
      <strong>{en ? `${status.count} project${status.count === 1 ? '' : 's'}` : `${status.count} 项研究`}</strong>
      {' · '}{en ? 'Current version' : '当前版本'} {status.version}
    </p>}
    {status?.records && <p>{lastBackup
      ? <>{en ? 'Last successful backup' : '最近成功备份'} <time dateTime={lastBackup.toISOString()}>{lastBackup.toLocaleString(en ? 'en' : 'zh-CN')}</time></>
      : en ? 'No successful local backup recorded.' : '暂无成功备份记录。'}</p>}
    {cleanupPending && <p>{en ? 'Backup saved. The empty temporary folder could not be removed. Check folder permissions.'
      : '备份已保存，空临时目录未能清理，请检查目录权限。'}</p>}
    <div className="workspace-backup-actions">
      <button className="backup-now" type="button" disabled={!status || !!status.backupBlockedReason || !!setup || !!issues.length}
        aria-disabled={!!busy || undefined} onClick={() => void run('create')}>{en ? 'Back up now' : '立即备份'}</button>
      <button type="button" aria-expanded={scopeOpen} onClick={() => setScopeOpen(!scopeOpen)}>{en ? 'Backup scope' : '备份范围'}</button>
      <button type="button" aria-expanded={restoreOpen} disabled={!!busy} onClick={() => setRestoreOpen(!restoreOpen)}>{en ? 'Restore from file' : '从文件恢复'}</button>
      {status && !status.needsKey && !status.backupBlockedReason && !setup &&
        <button type="button" disabled={!!busy || !!issues.length} onClick={() => {
          cancel();
          setSetup('manage');
        }}>{en ? 'Manage recovery key' : '管理恢复密钥'}</button>}
    </div>
    {status?.backupBlockedReason && <p>{workspaceError(status.backupBlockedReason, language)}</p>}
    <div role="status">{busy ? pending[busy] : completed && done[completed]}</div>
    {error && <p role="alert" ref={alert} tabIndex={-1}>{workspaceError(error, language)}
      {!status && <button type="button" onClick={() => { setError(''); setAttempt(attempt + 1); }}>{t.retry}</button>}
    </p>}
    {(setup === 'manage' || replacing) && <section>
      <h4>{en ? 'Manage recovery key' : '管理恢复密钥'}</h4>
      <p>{en ? 'Old backups still require their original keys. If all copies of a key are lost, those backups cannot be decrypted. You can still set a new key for this workspace.'
        : '旧备份仍需原密钥。丢失所有对应密钥后，旧备份将无法解密。你仍可为当前工作台重新设置密钥。'}</p>
      {setup === 'manage' && <>
        <label>{en ? 'Check current recovery key' : '核对当前恢复密钥'}
          <input type="file" disabled={!!busy} onChange={event => {
            const selected = event.target.files?.[0];
            event.target.value = '';
            if (selected) void run('current', selected);
          }} />
        </label>
        <div className="workspace-backup-actions">
          <button type="button" disabled={!!busy} onClick={() => {
            cancel();
            setSetup('replace');
          }}>{en ? 'Replace recovery key' : '更换恢复密钥'}</button>
          <button type="button" disabled={!!busy} onClick={cancel}>{en ? 'Cancel' : '取消'}</button>
        </div>
      </>}
    </section>}
    {(setup === 'first' || replacing) && <section>
      <h4>{replacing ? en ? 'Only a successful new backup changes the key' : '新备份写入成功后才会更换密钥'
        : en ? 'Save your recovery key' : '首次备份需保存恢复密钥'}</h4>
      <p>{en ? 'Keep the key separate from backups in a secure location. If all copies of this key are lost, these backups cannot be decrypted.'
        : '请将恢复密钥与备份分开保管，放在自己掌控的安全位置。丢失所有对应密钥后，见岔将无法解密这些备份。'}</p>
      {!expected ? <button type="button" disabled={!!busy} onClick={() => void run('key')}>{replacing ? en ? 'Save new recovery key' : '保存新恢复密钥' : en ? 'Save recovery key' : '保存恢复密钥'}</button>
        : <label>{en ? 'Select the recovery key you just saved' : '选择刚保存的恢复密钥'}
          <input type="file" disabled={!!busy} onChange={event => {
            const selected = event.target.files?.[0];
            event.target.value = '';
            setIssues([]);
            void run('check', selected);
          }} />
        </label>}
      <div className="workspace-backup-actions">
        <button type="button" disabled={!!busy || !matched || !!issues.length} onClick={() => void run('create')}>{replacing ? en ? 'Create encrypted backup and replace key' : '创建加密备份并更换密钥' : en ? 'Create encrypted backup' : '创建加密备份'}</button>
        <button type="button" disabled={!!busy} onClick={cancel}>{en ? 'Cancel' : '取消'}</button>
      </div>
    </section>}
    {!!issues.length && <section>
      <h4>{en ? 'Unsaved changes' : '仍有未保存内容'}</h4>
      <p>{en ? 'Only saved versions will be backed up. Pending changes may be omitted.' : '备份只包含已保存版本，以下内容可能缺失本次修改。'}</p>
      <ul>{issues.map(issue => <li key={issue}>{issueLabels[issue]}</li>)}</ul>
      <div className="workspace-backup-actions">
        <button type="button" disabled={!!busy} onClick={() => void run('create')}>{en ? 'Retry saving' : '重试保存'}</button>
        <button type="button" disabled={!!busy} onClick={() => void run('create', 'saved')}>{en ? 'Back up saved content only' : '仅备份已保存内容'}</button>
        {!setup && <button type="button" disabled={!!busy} onClick={cancel}>{en ? 'Cancel' : '取消'}</button>}
      </div>
    </section>}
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
      <p>{en ? 'New backups expire after 30 days. Manage any downloaded copies yourself.' : '新备份默认 30 天到期。另存的文件由你自行管理。'}</p>
      {records.map(record => <div className="workspace-backup-result" key={record.id}>
        <strong>{en ? 'Manual backup' : '手动备份'}</strong> · {new Date(record.createdAt).toLocaleString(en ? 'en' : 'zh-CN')}
        <p>{record.size.toLocaleString()} {en ? 'bytes' : '字节'} · {en ? 'Expires' : '到期'} {new Date(record.expiresAt).toLocaleString(en ? 'en' : 'zh-CN')} · {record.verified
          ? en ? 'Verified' : '已校验' : en ? 'Not verified' : '未校验'}</p>
        <button type="button" disabled={!!busy} onClick={() => void run('download', record.id)}>{en ? 'Save encrypted copy' : '另存加密文件'}</button>
      </div>)}
    </section>
    <DialogLanguage />
  </div>;
}
