import { WorkspaceLanguage, useMessages } from './workspace-language';
import { DialogLanguage } from './workspace-appearance';
import { api, MappingError } from './api';
import { workspaceError } from './workspace-error';
import { useContext, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { downloadBlob } from './download';
import { WorkspaceRestore } from './workspace-restore';
import './workspace-backup.css';

type BackupEntry = {
  id: string;
  createdAt: string;
  expiresAt: string;
  size: number;
  kind: 'manual' | 'automatic' | 'pre-switch';
  verified: boolean;
  source: string;
  confirm: string | null;
  unknownOrigin?: boolean;
};

type BackupStatus = {
  version: string;
  needsKey: boolean;
  records: BackupEntry[] | null;
  retentionDays: number;
  lastSuccessAt: string | null;
  automatic: boolean;
  automaticError: string | null;
  canEnable: boolean;
  backupDirectory: string;
  unavailable: BackupEntry[];
  pendingCopies: string[];
  unknownCopies: string[];
  backupBlockedReason: string | null;
  restoreBlockedReason: string | null;
  selectedKeyBlockedReason?: string | null;
};
export type ProjectIdentity = { id: string; name: string; origin: string | null };
export type BackupPreview = {
  proof: string;
  sourceVersion: string;
  createdAt: string;
  projects: (ProjectIdentity & {
    relation: 'same' | 'different' | 'unknown' | 'backup-only';
    currentName?: string;
    currentOrigin?: string | null;
    originals: number;
    historyOnly: number;
    archived: number;
    gaps: { kind: 'file' | 'material'; id: string | null; name: string | null; reason: string | null; restricted: boolean }[];
  })[];
  currentOnly: ProjectIdentity[];
};
type RestoreResult = { review: string; directory: string; sourceVersion: string };
type BackupAction = 'automatic' | 'retryAutomatic' | 'copies' | 'retention' | 'remove' | 'create' | 'key' | 'check' | 'current' | 'download' | 'validate' | 'restore' | 'open';
const endpoint = '/api/workspace/backup';
const progress = {
  automatic: '正在保存自动备份设置…',
  retryAutomatic: '正在重试自动备份…',
  copies: '正在核对并清理到期副本…',
  retention: '正在保存保留期…',
  remove: '正在清理备份…',
  create: '正在制作加密备份…',
  key: '正在生成恢复密钥…',
  check: '正在核对密钥…',
  current: '正在核对当前恢复密钥…',
  download: '正在读取加密文件…',
  open: '正在核对恢复副本…',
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
  protection?: string | undefined;
  blocked: () => boolean;
  prepareBackup: () => Promise<string[]>;
  onUnauthorized: () => void;
  reviewing: (open: boolean) => void;
  onRetrieved: (projects: import('../../backend/src/mapping/contracts').Project[]) => void;
};

export function WorkspaceBackup({ protection, blocked: activationBlocked, prepareBackup, onUnauthorized, onBusy, reviewing, onRetrieved, returnToWorkspace }: BackupProps & {
  onBusy: (busy: boolean) => void;
  returnToWorkspace: () => void;
}) {
  const language = useContext(WorkspaceLanguage);
  const en = language === 'en';
  const t = useMessages();
  const requestedProtection = useRef(protection);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const restoreButton = useRef<HTMLButtonElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const [status, setStatus] = useState<BackupStatus & { count: number }>();
  const [file, setFile] = useState<File>();
  const [local, setLocal] = useState<BackupEntry>();
  const [key, setKey] = useState<File>();
  const [needsSelection, setNeedsSelection] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const keyInput = useRef<HTMLInputElement>(null);
  const validation = useRef<AbortController | null>(null);
  const zip = file?.name.toLowerCase().endsWith('.zip') || file?.type === 'application/zip';
  const blocked = status?.selectedKeyBlockedReason === undefined
    ? status?.restoreBlockedReason : status.selectedKeyBlockedReason;
  const needsKey = needsSelection || !!status?.restoreBlockedReason;
  const [busy, setBusy] = useState<BackupAction>();
  const [completed, setCompleted] = useState<Exclude<BackupAction, 'open'> | 'replaced'>();
  const [error, setError] = useState<Error | string>('');
  const [validated, setValidated] = useState<BackupPreview>();
  const [openedReview, setOpenedReview] = useState<string>();
  const [restored, setRestored] = useState<RestoreResult>();
  const reading = !!restored && openedReview === restored.review;

  useLayoutEffect(() => {
    if (!restored) return;
    const close = () => {
      void backupRequest('/review/close', { method: 'POST', keepalive: true,
        headers: { 'X-Backup-Review': restored.review } }).catch(() => {});
    };
    window.addEventListener('pagehide', close);
    return () => {
      window.removeEventListener('pagehide', close);
      close();
    };
  }, [restored]);

  const [cleanupPending, setCleanupPending] = useState(false);
  const [setup, setSetup] = useState<'first' | 'manage' | 'replace'>();
  const replacing = setup === 'replace';
  const [expected, setExpected] = useState<string>();
  const [matched, setMatched] = useState(false);
  const [issues, setIssues] = useState<string[]>([]);
  const [manage, setManage] = useState(false);
  const [removal, setRemoval] = useState<BackupEntry>();
  const [retryRemoval, setRetryRemoval] = useState(false);
  const [now, setNow] = useState(Date.now);
  const readRequest = useRef<AbortController | null>(null);
  const tick = useEffectEvent(() => {
    const time = Date.now();
    setNow(time);
    if (!reading && !busy && status?.records) {
      setAttempt(value => value + 1);
    }
  });
  useLayoutEffect(() => {
    const timer = setInterval(tick, 60_000);
    return () => clearInterval(timer);
  }, []);
  const records = (status?.records ?? []).filter(entry => Date.parse(entry.expiresAt) > now);
  const unavailable = [...status?.unavailable ?? [], ...(status?.records ?? []).filter(entry => Date.parse(entry.expiresAt) <= now)];
  const kinds = en ? { manual: 'Manual backup', automatic: 'Automatic backup', 'pre-switch': 'Pre-switch backup' }
    : { manual: '手动备份', automatic: '自动备份', 'pre-switch': '切换前备份' };
  const formatTime = (date: string) => new Date(date).toLocaleString(en ? 'en' : 'zh-CN');
  const day = 86_400_000;
  const daysLeft = removal && Math.max(0, Math.ceil((Date.parse(removal.expiresAt) - now) / day));
  const lastSuccess = status?.lastSuccessAt ?? status?.records?.[0]?.createdAt;
  const lastBackup = lastSuccess && new Date(lastSuccess);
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

  function clearPreview() {
    setValidated(undefined);
    setRestored(undefined);
    setCompleted(undefined);
    setError('');
  }

  function selectBackup(next?: File, record?: BackupEntry) {
    validation.current?.abort();
    clearPreview();
    setFile(next);
    setLocal(record);
    setKey(undefined);
    setNeedsSelection(false);
    if (keyInput.current) keyInput.current.value = '';
    if (!next && fileInput.current) fileInput.current.value = '';
  }

  useLayoutEffect(() => () => validation.current?.abort(), []);

  useLayoutEffect(() => {
    if (!local || reading) return;
    if (!status?.records?.some(entry => entry.id === local.id && entry.source === local.source && Date.parse(entry.expiresAt) > now)) {
      selectBackup();
      setError('本机备份已到期、缺失或被替换，请重选记录或使用另存的加密文件。');
    }
  }, [local, reading, status, now]);

  async function digest(file: Blob) {
    const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  }

  const revokeOnRead = useEffectEvent(onUnauthorized);
  useLayoutEffect(() => {
    const request = new AbortController();
    readRequest.current = request;
    void Promise.all([
      backupRequest('', { signal: request.signal }).then(response => response.json() as Promise<BackupStatus>),
      api.projects(),
    ]).then(([settings, projects]) => {
      if (request.signal.aborted) return;
      setStatus({ ...settings, count: projects.length });
      if (requestedProtection.current) {
        const record = settings.records?.find(entry => entry.id === requestedProtection.current);
        requestedProtection.current = undefined;
        if (record) {
          selectBackup(undefined, record);
          setRestoreOpen(true);
          requestAnimationFrame(() => keyInput.current?.focus());
        } else setError('切换前备份已过期或不可用，请检查本机备份。');
      }
      setRemoval(previous => [...settings.records ?? [], ...settings.unavailable ?? []]
        .find(entry => previous && !entry.unknownOrigin && entry.id === previous.id && entry.confirm === previous.confirm));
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
    else if (validated) {
      restoreButton.current?.focus();
      restoreButton.current?.scrollIntoView({ block: 'start' });
    }
  }, [error, restored, validated, language]);

  async function run(action: BackupAction, input?: File | string) {
    if (busy || !status || (action === 'validate' && !file && !local) || (action === 'restore' && !validated)) return;
    readRequest.current?.abort();
    onBusy(true);
    setBusy(action);
    setError('');
    setCompleted(undefined);
    if (action === 'validate' || action === 'restore') {
      if (action === 'validate') clearPreview();
      validation.current = new AbortController();
    }
    let replacementSent = false;
    try {
      if (action === 'automatic' || action === 'retryAutomatic') {
        const response = action === 'automatic'
          ? await backupRequest('/automatic', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: !status.automatic }),
          })
          : await backupRequest('/retry-automatic', { method: 'POST' });
        const next = await response.json() as BackupStatus;
        setStatus({ ...status, ...next });
        if (!next.automaticError) setCompleted(action);
      } else if (action === 'copies') {
        const response = await backupRequest('/retry-copies', { method: 'POST' });
        setStatus({ ...status, ...await response.json() });
        setCompleted(action);
      } else if (action === 'retention' || action === 'remove') {
        const path = action === 'remove' ? '/records/' + removal!.id + '/remove' : '/retention';
        const response = await backupRequest(path, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(action === 'remove' ? { confirm: removal!.confirm } : { days: Number(input) }),
        });
        setStatus({ ...status, ...await response.json() });
        setRemoval(undefined);
        setCompleted(action);
      } else if (action === 'key') {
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
        const result = await response.json() as Pick<BackupStatus, 'records' | 'lastSuccessAt'> & { cleanupPending?: boolean };
        if (replacing && (!Array.isArray(result?.records) || !result.records.length)) throw new Error();
        setCleanupPending(!!result.cleanupPending);
        setStatus({ ...status, records: result.records, lastSuccessAt: result.lastSuccessAt, needsKey: false, canEnable: true, automaticError: null });
        cancel();
        setCompleted(replacing ? 'replaced' : action);
      } else if (action === 'download') {
        const record = records.find(entry => entry.id === input)!;
        const response = await backupRequest('/records/' + record.id, { method: 'POST', headers: { 'X-Backup-Record': record.source } });
        const filename = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1]
          ?? 'forkwise-workspace.tar.age';
        downloadBlob(await response.blob(), filename);
        setCompleted(action);
      } else if (action === 'open') {
        await backupRequest('/review/open', { method: 'POST', headers: { 'X-Backup-Review': restored!.review } });
        setOpenedReview(restored!.review);
      } else {
        const signal = validation.current?.signal ?? null;
        const headers = new Headers({ 'Content-Type': 'application/octet-stream' });
        if (action === 'validate') headers.set('Accept', 'application/vnd.forkwise.backup-preview+json');
        else headers.set('X-Backup-Preview', validated!.proof);
        if (key && (!key.size || key.size > 16_384)) throw new MappingError('BACKUP_KEY_FILE', '请选择不超过 16 KiB 的 X25519 恢复密钥文件。');
        let body: Blob | undefined = file;
        if (local) {
          headers.set('X-Backup-Record', local.source);
          if (!key) headers.delete('Content-Type');
          body = key;
        } else if (key) {
          const length = new DataView(new ArrayBuffer(2));
          length.setUint16(0, key.size);
          body = new Blob([length, key, file!]);
          headers.set('Content-Type', 'application/vnd.forkwise.keyed-backup');
        }
        const path = local ? '/records/' + local.id + '/' + action : '/' + action;
        const response = await backupRequest(path, { method: 'POST', headers, body: body ?? null, signal });
        if (action === 'validate') {
          const preview = await response.json() as BackupPreview;
          if (signal?.aborted) return;
          if (!preview.proof) throw new Error('请更新并重开工作台后重新校验。');
          setValidated(preview);
          if (records.length) setAttempt(value => value + 1);
          setCompleted(action);
        } else {
          const copy = await response.json() as RestoreResult;
          if (!copy.review) throw new Error('请更新并重开工作台后重新校验。');
          if (signal?.aborted) {
            await backupRequest('/review/close', { method: 'POST', headers: { 'X-Backup-Review': copy.review } });
            return;
          }
          setRestored(copy);
          setCompleted(action);
        }
      }
    } catch (failure) {
      if (validation.current?.signal.aborted) return;
      if (local || action === 'download') setAttempt(value => value + 1);
      if (action === 'validate' || action === 'restore' || action === 'open') {
        clearPreview();
        if (key) {
          setKey(undefined);
          setNeedsSelection(true);
          if (keyInput.current) keyInput.current.value = '';
        }
      }
      if (action === 'remove') {
        setRetryRemoval(true);
        setAttempt(value => value + 1);
      }
      if (failure instanceof MappingError && failure.status === 401) onUnauthorized();
      else if (replacementSent && (!(failure instanceof MappingError) || failure.code.startsWith('HTTP_'))) {
        cancel();
        setError('换钥结果未确认。请保留新旧两份密钥，重新打开备份页核对当前密钥和本机记录。');
      } else if (action === 'check') setError('无法读取密钥文件，请重新选择。');
      else setError(failure instanceof Error ? failure : '本机备份服务暂时不可用，请重试。');
    } finally {
      validation.current = null;
      setBusy(undefined);
      onBusy(false);
    }
  }

  const pending = en ? {
    automatic: 'Saving automatic backup settings…',
    retryAutomatic: 'Retrying automatic backup…',
    copies: 'Checking and removing expired copies…',
    retention: 'Saving retention period…',
    remove: 'Removing backup…',
    create: 'Creating encrypted backup…',
    key: 'Generating recovery key…',
    check: 'Checking recovery key…',
    current: 'Checking current recovery key…',
    download: 'Reading encrypted file…',
    open: 'Checking the review copy…',
    validate: 'Decrypting and checking backup…',
    restore: 'Checking again and creating an isolated copy…',
  } : progress;
  const done = en ? {
    automatic: 'Automatic backup settings saved.',
    retryAutomatic: 'Automatic backup check complete.',
    copies: 'Finished checking expired copies.',
    retention: 'Retention period saved.',
    remove: 'Local backup removed.',
    current: 'Key matches the current workspace. No copy was created.',
    replaced: 'Encrypted backup saved locally. Future backups will use the new key.',
    create: 'Encrypted backup saved locally.',
    key: 'Key download requested. Check your browser downloads.',
    check: 'Key matches. Confirm to create the backup.',
    download: 'Download requested. Check your browser downloads.',
    validate: 'Backup verified. You can now create an isolated copy.',
    restore: 'Isolated copy created. Open it separately to check it.',
  } : {
    automatic: '自动备份设置已保存。',
    retryAutomatic: '已重新检查自动备份。',
    copies: '已重新检查到期副本。',
    retention: '已保存新备份保留期。',
    remove: '已清理本机备份。',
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
      <button type="button" aria-expanded={restoreOpen && !local} disabled={!!busy} onClick={() => {
        if (local) selectBackup();
        setRestoreOpen(!!local || !restoreOpen);
      }}>{en ? 'Restore from file' : '从文件恢复'}</button>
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
      <p>{en ? 'Verify first. Creating a copy keeps an unencrypted database next to the current data folder after review. An existing matching copy is checked and reused. The original workspace stays unchanged.'
        : '先校验再建立。未加密的恢复副本保存在当前数据目录旁，退出核对后仍会保留。已有副本核验匹配后可重新打开，不覆盖原目录。原工作台保持原样。'}</p>
      {blocked && <p>{workspaceError(blocked, language)}</p>}
      {local ? <p>{en ? 'Selected local backup' : '已选本机备份'} · {formatTime(local.createdAt)} · <code>{local.id}.tar.age</code></p>
        : <label>{en ? 'Encrypted backup file' : '加密备份文件'}
        <input ref={fileInput} type="file" accept=".age,.zip" disabled={!status || !!blocked || !!busy}
          onChange={event => selectBackup(event.target.files?.[0])} />
      </label>}
      {zip ? <p>{en ? 'For a single-project ZIP, use Project menu → Import project package.'
        : '单项目 ZIP 请前往项目菜单 → 导入项目包。'}</p> : <>
        <label>{en ? 'Recovery key file for this backup' : '本次恢复密钥文件'}
          <input ref={keyInput} type="file" disabled={(!file && !local) || !!busy || !!blocked}
            onChange={event => {
              clearPreview();
              setKey(event.target.files?.[0]);
              setNeedsSelection(true);
            }} />
        </label>
        <p>{!needsKey && !key
          ? en ? 'Uses the startup key unless you select a different file.' : '未选文件时使用启动时配置的密钥。'
          : en ? 'Choose the original key for this backup. This does not change encryption settings.' : '请选择制作这份备份时对应的密钥，不会更改当前加密设置。'}</p>
      </>}
      <div className="workspace-backup-actions">
        <button type="button" disabled={!status || !!blocked || (!file && !local) || zip || (needsKey && !key)}
          aria-disabled={!!busy || undefined} onClick={() => void run('validate')}>{en ? 'Verify backup' : '校验备份'}</button>
        <button ref={restoreButton} type="button" disabled={!validated || !!restored}
          aria-disabled={!!busy || undefined} onClick={() => void run('restore')}>{en ? 'Create isolated copy' : '建立恢复副本'}</button>
        {(file || local) && <button type="button" disabled={!!busy && busy !== 'validate' && busy !== 'restore'} onClick={() => {
          selectBackup();
          fileInput.current?.focus();
        }}>{busy === 'restore' ? en ? 'Cancel creation' : '取消建立' : validated ? en ? 'Finish verification' : '结束校验' : en ? 'Cancel verification' : '取消校验'}</button>}
      </div>
      {validated && <div className="workspace-backup-preview">
        <p>{en ? 'Backup source version' : '备份来源版本'} {validated.sourceVersion}</p>
        {validated.createdAt && <p>{en ? 'Backup time' : '备份时间'} <time dateTime={validated.createdAt}>{formatTime(validated.createdAt)}</time></p>}
        {validated.projects && <>
          <h5>{en ? 'Saved projects, versions and history' : '已保存的研究、版本与历史'} · {validated.projects.length}</h5>
          {validated.projects.map(project => <div key={project.id}>
            <strong>{project.name}</strong> · {project.id} · {project.origin ?? (en ? 'Unknown origin' : '来源未知')}
            <p>{(en ? { same: 'Same project', different: 'Same ID, different origin', unknown: 'Same ID, identity uncertain', 'backup-only': 'Only in backup' }
              : { same: '同一研究', different: '同号不同来源', unknown: '同号，无法确定是否同一研究', 'backup-only': '仅备份中有' })[project.relation]}
              {project.currentName && <> · {en ? 'Current' : '当前'} {project.currentName} · {project.currentOrigin ?? (en ? 'Unknown origin' : '来源未知')}</>}</p>
            <p>{en ? 'Current originals' : '当前原件'} {project.originals} · {en ? 'History only' : '仅历史保留'} {project.historyOnly} · {en ? 'Archived originals' : '旧归档原件'} {project.archived}</p>
            {project.gaps.map((gap, index) => <p key={index}>
              {gap.restricted ? en ? 'Restricted index' : '受限索引' : en ? 'Missing' : '缺口'} · {gap.kind === 'file' ? en ? 'File' : '文件' : en ? 'Source text' : '材料原文'}
              {' '}{gap.name} {gap.id} · {gap.reason || (en ? 'No reason recorded' : '未记录原因')}
            </p>)}
          </div>)}
          <h5>{en ? 'Only in the current workspace' : '当前工作台独有'} · {validated.currentOnly.length}</h5>
          {validated.currentOnly.map(project => <p key={project.id}>{project.name} · {project.id} · {project.origin ?? (en ? 'Unknown origin' : '来源未知')}</p>)}
          <p>{en ? 'Excludes the separate research.sqlite database, linked folders, external chats, unsaved drafts, credentials and recovery keys.'
            : '不包含独立旧库 research.sqlite、绑定的工作文件夹、外部对话、未保存草稿、登录及任务凭据和恢复密钥。'}</p>
        </>}
      </div>}
      {restored && <div ref={result} className="workspace-backup-result" tabIndex={-1}>
        <button type="button" disabled={!!busy} onClick={() => void run('open')}>{en ? 'Open copy for review' : '打开副本核对'}</button>
        <p>{en ? 'Local copy' : '本机副本'} <code>{restored.directory}</code></p>
        {reading && validated && <WorkspaceRestore blocked={activationBlocked} projects={validated.projects} createdAt={validated.createdAt}
          onRetrieved={onRetrieved}
          request={(path, signal, body) => backupRequest('/review/' + path, { method: 'POST', signal,
            headers: { 'X-Backup-Review': restored.review, ...(body && { 'Content-Type': 'application/json' }) },
            ...(body && { body: JSON.stringify(body) }) })}
          reviewing={reviewing} close={returnToWorkspace} onUnauthorized={onUnauthorized} />}
      </div>}
    </section>
    <section>
      <h4>{en ? 'Automatic backup' : '自动备份'}</h4>
      {status?.records && <>
        <p><strong>{status.automatic ? en ? 'On' : '已开启' : en ? 'Off' : '已关闭'}</strong>
          {' · '}{en ? `Keep new backups for ${status.retentionDays} days` : `新备份保留 ${status.retentionDays} 天`}
          {' · '}{en ? 'Recorded size' : '记录占用'} {[...records, ...unavailable].reduce((sum, entry) => sum + entry.size, 0).toLocaleString()} {en ? 'bytes' : '字节'}</p>
        <p>{en ? 'Local folder' : '本机位置'} <code>{status.backupDirectory}</code></p>
        <p>{en ? 'While running, the local service backs up saved changes 24 hours after the last success. Unsaved drafts are excluded. Nothing is uploaded or synced.'
          : '本机服务运行时，距上次成功满 24 小时且有已保存的更改才备份。未保存的草稿不入包，不上传或同步。'}</p>
        <p>{en ? 'The last copy is renewed from saved content within 24 hours of expiry, even without edits. Turning this off keeps existing backups until they expire.'
          : '最后一份将在 24 小时内到期时，即使没有编辑也会从已保存内容新建。关闭后，已有备份仍按原期限保留。'}</p>
        {!status.canEnable && <p>{status.needsKey
          ? en ? 'Use Back up now to verify your recovery key and create your first backup.' : '请先点「立即备份」，核对恢复密钥并完成首次备份。'
          : en ? 'Use Back up now once to start tracking changes.' : '请先点「立即备份」成功备份一次，以便判断后续更改。'}</p>}
        <button type="button" disabled={!!busy || !!setup || (!status.automatic && (!status.canEnable || !!status.backupBlockedReason))}
          onClick={() => void run('automatic')}>{status.automatic
          ? en ? 'Turn off daily automatic backup' : '关闭每日自动备份'
          : en ? 'Turn on daily automatic backup' : '开启每日自动备份'}</button>
        {status.automaticError && <div role="alert">
          <p>{en ? 'Automatic backup failed. ' : '自动备份失败。'}{workspaceError(status.automaticError, language)}</p>
          <p>{records.length ? en ? 'Local backups are still available.' : '仍有可用的本机备份。'
            : en ? 'No local backup available.' : '暂无可用的本机备份。'}</p>
          <button type="button" disabled={!!busy} onClick={() => void run('retryAutomatic')}>
            {en ? 'Retry automatic backup' : '重试自动备份'}</button>
        </div>}
      </>}
    </section>
    <section>
      <h4>{en ? 'Local backups' : '本机备份'}</h4>
      <p>{en ? 'Downloaded copies are yours to manage. Forkwise never tracks or deletes them. Local copies cannot protect against device failure. Store your backup and recovery key separately.'
        : '另存件由你自行管理，见岔不跟踪或删除。本机副本无法防止整机损坏，请分开保管加密备份和恢复密钥。'}</p>
      <p>{en ? 'Project deletion deadlines apply separately. Each affected encrypted backup or managed restore copy expires in full, including other projects inside.'
        : '研究删除期限单独生效。到期时会清理含该研究的整份受管备份和受管恢复副本，包括其中的其他研究。'}</p>
      {!!status?.unknownCopies?.length && <div className="workspace-backup-result">
        <p>{en ? 'A project deadline passed. The origin of these older projects is unknown, so the copies have been retained.'
          : '研究清理期限已到。旧研究来源无法核实，以下副本已保留。'}</p>
        {status.unknownCopies.map(path => <p key={path}><code>{path}</code></p>)}
      </div>}
      {!!status?.pendingCopies?.length && <div className="workspace-backup-result">
        <p>{en ? 'Some expired copies could not be removed. Check open files, permissions and extra contents.'
          : '部分到期副本未能清理，请检查占用、权限和额外文件。'}</p>
        {status.pendingCopies.map(path => <p key={path}><code>{path}</code></p>)}
        <button type="button" disabled={!!busy} onClick={() => void run('copies')}>
          {en ? 'Retry expired copy cleanup' : '重试清理到期副本'}
        </button>
      </div>}
      {status?.records && <>
        <p>{en ? 'Changes affect future backups only. Existing expiry dates stay the same.'
          : '调整只影响以后创建的备份，已有记录的到期日不变。'}</p>
        <label>{en ? 'Keep new backups for' : '新备份保留期'}
          <select disabled={!!busy || !!removal} value={status.retentionDays}
            onChange={event => void run('retention', event.target.value)}>
            {[7, 14, 30].map(days => <option key={days} value={days}>{days} {en ? 'days' : '天'}</option>)}
          </select>
        </label>
        <button type="button" disabled={!!busy} aria-expanded={manage} onClick={() => {
          setManage(!manage);
          setRemoval(undefined);
        }}>{en ? 'Manage storage' : '管理空间'}</button>
        {!records.length && !status.automaticError && <p>{en ? 'No local backup available.' : '暂无可用的本机备份。'}</p>}
      </>}
      {records.length === 1 && Date.parse(records[0]!.expiresAt) - now <= day && <p>
        {en ? 'The last backup expires within 24 hours. Save a copy first.' : '最后一份本机备份将在 24 小时内到期，请先另存。'}
      </p>}
      {[...records, ...unavailable].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).map(record => {
        const available = records.includes(record);
        return <div className="workspace-backup-result" key={record.id}>
          <strong>{kinds[record.kind]}</strong> · {formatTime(record.createdAt)}
          <p><code>{record.id}.tar.age</code></p>
          <p>{record.size.toLocaleString()} {en ? 'bytes' : '字节'} · {en ? 'Expires' : '到期'} {formatTime(record.expiresAt)} · {available && record.verified
            ? en ? 'Verified' : '已校验' : en ? 'Not verified' : '未校验'}</p>
          {record.unknownOrigin && <p>{en ? 'The older project origin cannot be verified. Automatic cleanup and saving a copy are disabled.'
            : '旧研究来源无法核实，未自动清理，已停止另存。'}</p>}
          {!record.unknownOrigin && !record.confirm && <p>{en ? 'Legacy identity unknown. No automatic removal. Unidentified backups cannot be saved after a project purge is due.' : '旧记录缺少文件身份，无法自动清理。研究清理到期后无法核实内容的旧包停止另存。'}</p>}
          {!available && !record.unknownOrigin && !!record.confirm && <p>{en ? 'Expired or file unavailable. Check the file and retry cleanup.' : '已到期或文件不可用，请检查文件并重试清理。'}</p>}
          <div className="workspace-backup-actions">
            {available && <button type="button" disabled={!!busy} onClick={() => {
              selectBackup(undefined, record);
              setRestoreOpen(true);
              requestAnimationFrame(() => keyInput.current?.focus());
            }}>{en ? 'View and verify' : '查看与校验'}</button>}
            {available && <button type="button" disabled={!!busy} onClick={() => void run('download', record.id)}>{en ? 'Save encrypted copy' : '另存加密文件'}</button>}
            {(manage || !available) && !record.unknownOrigin && record.confirm && !removal && <button type="button" disabled={!!busy}
              onClick={() => { setNow(Date.now()); setRemoval(record); setRetryRemoval(false); }}>
              {available ? en ? 'Delete early' : '提前删除' : en ? 'Retry cleanup' : '重试清理'}
            </button>}
          </div>
          {removal?.id === record.id && <div role="group" aria-label={en ? 'Confirm cleanup' : '确认清理'}>
            <p>{kinds[record.kind]} · {formatTime(record.createdAt)} · <code>{record.id}.tar.age</code></p>
            <p>{record.size.toLocaleString()} {en ? 'bytes' : '字节'} · {en ? `${daysLeft} days left. Removal is immediate and irreversible.` : `剩余 ${daysLeft} 天。确认后立即清理，删除后无法恢复。`}</p>
            <div className="workspace-backup-actions">
              <button type="button" disabled={!!busy} onClick={() => setRemoval(undefined)}>{en ? 'Cancel cleanup' : '取消清理'}</button>
              <button type="button" disabled={!!busy} onClick={() => void run('remove')}>
                {retryRemoval ? en ? 'Retry cleanup' : '重试清理' : en ? 'Confirm deletion' : '确认删除'}
              </button>
            </div>
          </div>}
        </div>;
      })}
    </section>
    <DialogLanguage />
  </div>;
}
