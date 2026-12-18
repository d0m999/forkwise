import type { WorkspaceActivation } from './workspace-activation.js';
import type Database from 'better-sqlite3';
import { execFile, execFileSync } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import {
  accessSync, constants, closeSync, createWriteStream, fstatSync, linkSync, mkdirSync,
  openSync, readFileSync, realpathSync, rmdirSync, statSync, unlinkSync,
} from 'node:fs';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { z } from 'zod';
import { DomainError, requireThat } from '../domain/errors.js';
import type { AccessService, Principal } from '../services/access.js';
import { checkWorkspaceRestore, compareProjects, currentArchiveGaps, projectIdentities, savedFingerprint, workspaceFileDigest, writeWorkspaceSnapshot } from './workspace-backup-snapshot.js';
import { BACKUP_MANIFEST, unpackWorkspaceBackup } from './workspace-backup-tar.js';
import { WORKSPACE_DATABASE_FILENAME, WORKSPACE_DATABASE_VERSION } from './workspace-storage-contract.js';

import { requireAllowed, type ProjectPurge, type Members } from './workspace-backup-retention.js';
import { display, BackupRecords, backupDirectoryName, recipientPattern } from './workspace-backup-records.js';
import { checkedCopy, packageCopy, readCopy, type ReviewCopy } from './workspace-restore.js';

type EncryptedResult<T> = (path: string, stage: string, id: string, createdAt: string, members: Members, fingerprint: string) => Promise<T>;
const identityPattern = /^AGE-SECRET-KEY-1[023456789ACDEFGHJKLMNPQRSTUVWXYZ]{58}$/;
const manifestSchema = z.object({
  format: z.literal('forkwise-workspace-backup'),
  version: z.literal(1),
  backupId: z.uuid(),
  createdAt: z.iso.datetime(),
  sourceVersion: z.string().regex(/^\d+\.\d+\.\d+ \([a-f0-9]{12}\)$/),
  databaseVersion: z.literal(WORKSPACE_DATABASE_VERSION),
  database: z.object({ bytes: z.number().int().positive(), sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
}).strict();

type BackupManifest = z.infer<typeof manifestSchema>;

export interface WorkspaceBackupSettings {
  version: string;
  recipient: string | undefined;
  identityFile: string | undefined;
}

function findAge(name = 'age') {
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(directory)) continue;
    const executable = join(directory, name);
    try {
      accessSync(executable, constants.X_OK);
      if (statSync(executable).isFile()) return executable;
    } catch { /* Continue through PATH. */ }
  }
}

type LocalSource = { id: string; source: string; key?: string };
type Upload = { local?: LocalSource; selected: boolean; signal: AbortSignal; preview?: boolean; proof?: string | undefined };

function nativeKeys(input: string) {
  const keys = input.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  return keys.length && keys.every(key => identityPattern.test(key)) ? keys.join('\n') + '\n' : undefined;
}

// Keyed uploads carry a two-byte big-endian length, the native identity file,
// then the ciphertext. Only ciphertext may reach the staging writer.
async function receiveBackup(input: ReadableStream<Uint8Array>, path: string, { selected, signal }: Upload) {
  const source = Readable.fromWeb(input as unknown as NodeReadableStream<Uint8Array>);
  let identity: string | undefined;
  async function* ciphertext(chunks: AsyncIterable<Buffer>) {
    const prefix = Buffer.alloc(2 + 16_384);
    let offset = 0;
    let end = 2;
    const message = '请选择不超过 16 KiB 的 X25519 恢复密钥文件。';
    for await (const chunk of chunks) {
      let start = 0;
      while (selected && !identity && start < chunk.length) {
        const size = chunk.copy(prefix, offset, start, start + end - offset);
        start += size;
        offset += size;
        if (offset !== end) continue;
        if (end === 2) {
          end += prefix.readUInt16BE();
          requireThat(end > 2 && end <= prefix.length, 'BACKUP_KEY_FILE', message, 400);
        } else {
          identity = nativeKeys(prefix.toString('utf8', 2, end));
          requireThat(identity, 'BACKUP_KEY_FILE', message, 400);
        }
      }
      if (start < chunk.length) yield chunk.subarray(start);
    }
    requireThat(!selected || identity, 'BACKUP_KEY_FILE', message, 400);
  }
  try {
    await pipeline(source, ciphertext, createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal });
    return identity;
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new DomainError('BACKUP_UPLOAD', '备份文件未传输完成，请检查磁盘空间后重试。');
  }
}

function readIdentity(path: string | undefined) {
  requireThat(path && isAbsolute(path), 'BACKUP_CONFIG', '请在本机启动时设置 FORKWISE_BACKUP_IDENTITY 为 age 私钥文件的绝对路径。', 503);
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0 ||
          info.size === 0 || info.size > 16_384) throw new Error('invalid identity file');
      const identity = nativeKeys(readFileSync(fd, 'utf8'));
      requireThat(identity, 'BACKUP_CONFIG', '请使用 age-keygen 生成的本机 X25519 私钥。', 503);
      return identity;
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new DomainError('BACKUP_CONFIG', 'age 私钥文件不可读或权限不安全。请使用当前账户独占、无链接的私钥文件（0600）。', 503);
  }
}

function runTool(
  executable: string,
  args: string[],
  step: 'pack' | 'encrypt' | 'decrypt',
  identity?: string,
  upload?: Upload,
) {
  return new Promise<void>((resolve, reject) => {
    const child = execFile(executable, args, { env: {}, encoding: 'utf8' }, (error, _stdout, stderr) => {
      upload?.signal.removeEventListener('abort', stop);
      if (!error) return resolve();
      if (step === 'pack') return reject(new DomainError('BACKUP_TAR', '无法创建 tar 归档，请检查可用磁盘空间。', 503));
      if (step === 'encrypt') return reject(new DomainError('BACKUP_ENCRYPT', 'age 无法加密，请检查备份公钥和可用磁盘空间。', 503));
      if (stderr.includes('no identity matched'))
        return reject(new DomainError('BACKUP_WRONG_KEY', upload?.selected
          ? '恢复密钥与此备份不匹配，请重新选择对应的密钥文件。' : '所配置的 age 私钥与此备份不匹配。'));
      if (/truncat|unexpected EOF|failed to decrypt|authentication failed|parsing .*(header|stanza)/i.test(stderr))
        return reject(new DomainError('BACKUP_CIPHERTEXT', '备份密文不完整或损坏。'));
      reject(new DomainError('BACKUP_DECRYPT', 'age 无法解密此备份，请检查文件格式、私钥和可用磁盘空间。'));
    });
    // Wait for the close callback even after cancellation so cleanup never races age.
    const stop = () => { child.kill(); };
    upload?.signal.addEventListener('abort', stop, { once: true });
    child.stdin?.on('error', () => { /* Command failure is reported above. */ });
    child.stdin?.end(identity);
  });
}

async function makeStage(parent: string, operation: 'backup' | 'restore') {
  try {
    return await mkdtemp(join(parent, `.forkwise-${operation}-`));
  } catch {
    const action = operation === 'backup' ? '备份' : '恢复';
    throw new DomainError('BACKUP_STAGING', `无法在工作台数据目录旁创建私有${action}临时目录，请检查上级目录权限和可用空间。`, 503);
  }
}

export class WorkspaceBackup {
  constructor(
    private readonly db: Database.Database,
    private readonly access: AccessService,
    private readonly settings: WorkspaceBackupSettings,
    deferStart = false,
  ) {
    if (!deferStart) this.start();
  }

  private paused = false;

  async pause() {
    this.paused = true;
    await Promise.allSettled(this.active);
  }

  resume() { this.paused = false; }

  start() {
    const expire = () => {
      if (this.paused) return;
      for (const [id, entry] of this.reviews) if (entry.expires <= Date.now()) this.reviews.delete(id);
      try {
        this.catalog.retention.copies(true);
      } catch {
        // The next tick retries the independent copy ledger.
      }
      void this.checkAutomatic();
    };
    expire();
    this.timer = setInterval(expire, 60_000).unref();
  }

  private timer?: NodeJS.Timeout;

  private closed = false;
  private readonly active = new Set<Promise<unknown>>();
  private generation = 0;
  private failure?: { baseline: string; message: string; retryAfter: number };
  private unchanged?: string;

  get busy() { return this.active.size > 0; }

  close() {
    this.closed = true;
    this.reviews.clear();
    clearInterval(this.timer);
    if (this.active.size) return Promise.allSettled(this.active);
  }

  setAutomatic(actor: Principal, enabled: boolean) {
    this.authorize(actor);
    this.updateCatalog(catalog => catalog.setAutomatic(enabled));
    if (!enabled) {
      this.generation++;
      delete this.failure;
    } else void this.checkAutomatic();
    return this.status(actor);
  }

  async retryAutomatic(actor: Principal) {
    this.authorize(actor);
    requireThat(this.catalog.read(false).data.automatic, 'BACKUP_CHANGED', '自动备份已关闭。', 409);
    await this.checkAutomatic(true);
    return this.status(actor);
  }

  private async checkAutomatic(retry = false) {
    if (this.closed || this.paused) return;
    const generation = this.generation;
    let baseline: string | undefined;
    try {
      const { data, records, recipient, conflict } = this.updateCatalog(catalog => {
        const current = catalog.read();
        if (current.data.automatic) baseline = current.data.lastSuccess?.at;
        return catalog.expire(current);
      });
      if (this.active.size || !data.automatic || !data.lastSuccess) return;
      if (this.failure?.baseline !== baseline) delete this.failure;
      if (!retry && this.failure && Date.now() < this.failure.retryAfter) return;
      const last = records.length === 1 ? records[0] : undefined;
      const day = 86400000;
      if (!data.replenish && !(last && last.id !== data.skipExpiring && Date.parse(last.expiresAt) - Date.now() <= day)) {
        if (Date.now() - Date.parse(data.lastSuccess.at) < day) return;
        // Avoid rescanning the saved workspace on idle minutes. A restart always compares actual content.
        const changes = this.db.prepare('SELECT total_changes()').pluck().get() + '/' + this.db.pragma('data_version', { simple: true });
        if (changes === this.unchanged) return;
        if (savedFingerprint(this.db) === data.lastSuccess.fingerprint) {
          this.unchanged = changes;
          delete this.failure;
          return;
        }
      }
      requireThat(recipient && !conflict, 'BACKUP_CHANGED', '请检查当前工作台的加密配置。', 409);
      await this.saveManaged(recipient, recipient, () => {
        const current = this.catalog.read(false).data;
        requireThat(generation === this.generation && current.automatic &&
          current.lastSuccess?.at === data.lastSuccess?.at && current.records.length === data.records.length &&
          current.records.every((entry, i) => entry.id === data.records[i]?.id && entry.removing === data.records[i]?.removing),
          'BACKUP_CANCELLED', '自动备份已取消。', 409);
      }, 'automatic');
    } catch (error) {
      if (!baseline || generation !== this.generation || this.closed || (error instanceof DomainError && error.code === 'BACKUP_CANCELLED')) return;
      const message = error instanceof DomainError ? error.message : '请检查磁盘空间和目录权限后重试。';
      this.failure = { baseline, message, retryAfter: Date.now() + 3600000 };
    }
  }

  // Internal project lifecycle input only. Never infer deletion from absence or a UI action.
  scheduleProjectPurge(event: ProjectPurge) {
    const catalog = this.catalog;
    this.updateCatalog(current => current.retention.schedule(event));
    catalog.retention.copies(true);
    this.updateCatalog(current => current.expire());
  }

  retryCopies(actor: Principal) {
    this.authorize(actor);
    this.catalog.retention.copies(true);
    return this.status(actor);
  }

  remove(actor: Principal, id: string, confirm: string) {
    this.authorize(actor);
    this.updateCatalog(catalog => catalog.remove(id, confirm));
    this.generation++;
    return this.status(actor);
  }

  setRetention(actor: Principal, days: 7 | 14 | 30) {
    this.authorize(actor);
    this.updateCatalog(catalog => catalog.setRetention(days));
    return this.status(actor);
  }

  private authorize(actor: Principal) {
    this.access.validate(actor);
    this.access.human(actor);
    this.access.project(actor, '*');
  }

  private pending?: { previous: string | undefined; recipient: string; digest: string };

  private get catalog() {
    return new BackupRecords(join(dirname(realpathSync(this.db.name)), backupDirectoryName), this.settings.recipient);
  }

  // Multiple local ports can share a workspace. Keep only synchronous index mutations
  // under the SQLite writer lock, never snapshotting, encryption or network I/O.
  private updateCatalog<T>(write: (catalog: BackupRecords) => T) {
    return this.db.transaction(() => write(this.catalog)).immediate();
  }

  checkKey(actor: Principal, input: string) {
    this.authorize(actor);
    const { recipient, conflict } = this.catalog.read(false);
    requireThat(recipient && !conflict, 'BACKUP_CHANGED', '加密配置已变更，请重新打开备份页。', 409);
    const keygen = findAge('age-keygen');
    requireThat(keygen, 'BACKUP_CONFIG', '请安装 age 和 age-keygen 后重开工作台。', 503);
    const identity = Buffer.byteLength(input) <= 16_384 && nativeKeys(input);
    if (identity) {
      try {
        const output = execFileSync(keygen, ['-y'], {
          input: identity, env: {}, encoding: 'utf8', stdio: 'pipe',
        });
        if (output.trim().split(/\r?\n/).includes(recipient)) return { matches: true };
      } catch { /* Never expose keygen diagnostics or the private input. */ }
    }
    throw new DomainError('BACKUP_KEY_MISMATCH', '密钥与当前工作台不匹配，请重新选择。', 409);
  }

  generateKey(actor: Principal, replace: boolean) {
    this.authorize(actor);
    const { recipient, conflict } = this.catalog.read(false);
    requireThat(!!recipient === replace && !conflict, 'BACKUP_CHANGED', '加密配置已变更，请重新打开备份页。', 409);
    const keygen = findAge('age-keygen');
    requireThat(keygen && findAge(), 'BACKUP_CONFIG', '请安装 age 和 age-keygen 后重开工作台。', 503);
    try {
      const options = { env: {}, stdio: 'pipe' as const };
      const key = execFileSync(keygen, ['-pq=false'], options);
      const publicKey = execFileSync(keygen, ['-y'], { ...options, input: key, encoding: 'utf8' }).trim();
      if (!recipientPattern.test(publicKey)) throw new Error();
      this.pending = { previous: recipient, recipient: publicKey, digest: createHash('sha256').update(key).digest('hex') };
      return key;
    } catch {
      throw new DomainError('BACKUP_KEYGEN', '无法生成恢复密钥，请检查 age-keygen 版本并重试。', 503);
    }
  }

  status(actor: Principal) {
    this.authorize(actor);
    const version = this.settings.version;
    const missingAge = findAge() ? null : '找不到 age。安装后请通过 PATH 提供 age，再重开工作台。';
    let restoreBlockedReason = missingAge;
    if (!missingAge) {
      try {
        readIdentity(this.settings.identityFile);
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
        restoreBlockedReason = error.message;
      }
    }
    try {
      const { recipient, records, conflict, data, unknown } = this.catalog.read();
      const backupBlockedReason = missingAge ?? (conflict ? '启动公钥无效或与本机备份配置不一致，请检查原配置。'
        : !recipient && !findAge('age-keygen') ? '请安装 age 和 age-keygen 后重开工作台。' : null);
      const available = new Set(records.map(record => record.id));
      const unavailable = data.records.filter(record => !available.has(record.id))
        .map(record => ({ ...display(record), verified: false, unknownOrigin: unknown.has(record.id) }));
      return { version, records, unavailable, ...this.catalog.retention.copies(false),
        lastSuccessAt: data.lastSuccess?.at ?? null,
        automatic: data.automatic, canEnable: !!data.lastSuccess,
        automaticError: data.automatic && this.failure && this.failure.baseline === data.lastSuccess?.at ? this.failure.message : null,
        backupDirectory: join(dirname(realpathSync(this.db.name)), backupDirectoryName),
        retentionDays: data.retentionDays, needsKey: recipient === undefined, backupBlockedReason, restoreBlockedReason, selectedKeyBlockedReason: missingAge };
    } catch (error) {
      if (!(error instanceof DomainError) || error.code !== 'BACKUP_CATALOG') throw error;
      return { version, records: null, needsKey: false, backupBlockedReason: error.message, restoreBlockedReason, selectedKeyBlockedReason: missingAge };
    }
  }

  async save(actor: Principal, digest: string | undefined, replace: boolean, signal: AbortSignal) {
    this.authorize(actor);
    const catalog = this.catalog;
    const current = catalog.read(false);
    const pending = this.pending;
    const change = !current.recipient || replace;
    requireThat(!current.conflict && (!replace || current.recipient) && (change
      ? pending && pending.previous === current.recipient && pending.digest === digest
      : digest === undefined), 'BACKUP_CHANGED', '密钥不匹配或配置已变更，请重新打开备份页。', 409);
    const recipient = change ? pending!.recipient : current.recipient!;
    this.generation++;
    const result = await this.saveManaged(recipient, current.recipient, () => {
      this.authorize(actor);
      requireThat(!replace || !signal.aborted, 'BACKUP_CHANGED', '加密配置已变更，请重新打开备份页。', 409);
    }, 'manual');
    if (change && this.pending === pending) delete this.pending;
    const { id: _id, fingerprint: _fingerprint, ...saved } = result;
    return saved;
  }

  private async saveManaged(recipient: string, previous: string | undefined, authorize: () => void, kind: 'manual' | 'automatic' | 'pre-switch', control?: WorkspaceActivation) {
    let committed: (ReturnType<BackupRecords['publish']> & { id: string; fingerprint: string }) | undefined;
    try {
      return await this.encrypt(recipient, async (path, stage, id, createdAt, members, fingerprint) => {
        const file = await open(path, 'r');
        let size: number;
        try {
          await file.chmod(0o600);
          await file.sync();
          size = (await file.stat()).size;
          requireThat(size > 0, 'BACKUP_ENCRYPT', '未生成加密文件，请重试。', 503);
        } finally {
          await file.close();
        }
        const { sha256 } = await workspaceFileDigest(path);
        requireThat(!this.closed, 'BACKUP_CHANGED', '工作台正在关闭。', 409);
        committed = this.updateCatalog(catalog => {
          authorize();
          return { ...catalog.publish(path, stage, recipient, previous, id, createdAt, size, sha256, members, kind, fingerprint), id, fingerprint };
        });
        if (!control) {
          delete this.failure;
          delete this.unchanged;
        }
        return committed;
      }, control);
    } catch (error) {
      // Once published, only the empty staging directory remains to be removed.
      if (committed && !control) return { ...committed, cleanupPending: true };
      if (error instanceof DomainError) throw error;
      if ((error as NodeJS.ErrnoException).code === 'ENOSPC')
        throw new DomainError('BACKUP_SPACE', '磁盘空间不足，请释放空间后重试。已有备份不会自动删除。', 503);
      throw new DomainError('BACKUP_WRITE', '无法写入本机备份，请检查目录权限和磁盘空间后重试。', 503);
    }
  }

  async download(actor: Principal, id: string, source?: string) {
    this.authorize(actor);
    const catalog = this.catalog;
    const record = catalog.selected(id, source);
    return this.stream(catalog.file(id), id, record.createdAt);
  }

  async create(actor: Principal) {
    this.authorize(actor);
    const { recipient, conflict } = this.catalog.read(false);
    requireThat(recipient && !conflict, 'BACKUP_CONFIG', '请先核对恢复密钥。', 503);
    return this.encrypt(recipient, (path, _stage, id, createdAt) => this.stream(path, id, createdAt));
  }

  private async stream(path: string, id: string, createdAt: string) {
    const encrypted = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const { size } = await encrypted.stat();
      const filename = `forkwise-workspace-${createdAt.slice(0, 10)}-${id}.tar.age`;
      const body = Readable.toWeb(encrypted.createReadStream()) as unknown as ReadableStream<Uint8Array>;
      return { body, size, filename };
    } catch (error) {
      await encrypted.close();
      throw error;
    }
  }

  private async encrypt<T>(recipient: string, complete: EncryptedResult<T>, control?: WorkspaceActivation) {
    requireThat(!this.closed, 'BACKUP_CHANGED', '工作台正在关闭。', 409);
    return this.track(this.writeEncrypted(recipient, complete, control));
  }

  private async track<T>(operation: Promise<T>) {
    this.active.add(operation);
    try {
      return await operation;
    } finally {
      this.active.delete(operation);
    }
  }

  private async writeEncrypted<T>(recipient: string, complete: EncryptedResult<T>, control?: WorkspaceActivation) {
    const version = this.settings.version;
    const age = findAge();
    requireThat(age, 'BACKUP_CONFIG', '找不到 age，请安装并重开工作台。', 503);
    const parent = dirname(dirname(realpathSync(this.db.name)));
    const stage = control?.protectionStage() ?? await makeStage(parent, 'backup');
    try {
      const database = join(stage, WORKSPACE_DATABASE_FILENAME);
      let snapshot;
      try {
        snapshot = await writeWorkspaceSnapshot(this.db, database, !!control);
      } catch (error) {
        if (error instanceof DomainError) throw error;
        throw new DomainError('BACKUP_SNAPSHOT', '无法生成工作台快照，请检查数据库和可用磁盘空间。', 503);
      }
      const { members, fingerprint } = snapshot;
      const backupId = randomUUID();
      const createdAt = new Date(Date.now()).toISOString();
      const manifest: BackupManifest = {
        format: 'forkwise-workspace-backup', version: 1, backupId, createdAt, sourceVersion: version,
        databaseVersion: WORKSPACE_DATABASE_VERSION, database: await workspaceFileDigest(database),
      };
      await writeFile(join(stage, BACKUP_MANIFEST), JSON.stringify(manifest) + '\n', { mode: 0o600, flag: control ? 'r+' : 'wx' });
      const archive = join(stage, 'workspace.tar');
      const ciphertext = join(stage, 'workspace.tar.age');
      await runTool('/usr/bin/tar', ['--format', 'ustar', '-cf', archive, '-C', stage, BACKUP_MANIFEST, WORKSPACE_DATABASE_FILENAME], 'pack');
      await runTool(age, ['-r', recipient, '-o', ciphertext, archive], 'encrypt');
      if (!control) {
        await rm(archive);
        await rm(database);
        await rm(join(stage, BACKUP_MANIFEST));
      }
      requireAllowed(members, this.catalog.retention.read().deadlines);
      return await complete(ciphertext, stage, backupId, createdAt, members, fingerprint);
    } finally {
      // An open descriptor can serve the ciphertext after unlink on macOS.
      if (control) control.clearProtection();
      else await rm(stage, { recursive: true, force: true });
    }
  }

  private readonly proofKey = randomBytes(32);
  private readonly reviews = new Map<string, ReviewCopy & { source: string | undefined; createdAt: string; owner: string; expires: number }>();

  private currentReview(actor: Principal, token: string, closing = false) {
    this.authorize(actor);
    const copy = this.reviews.get(token);
    requireThat(copy && copy.owner === actor.tokenHash && copy.expires > Date.now(),
      'BACKUP_REVIEW_EXPIRED', '核对已结束，请重新校验备份。', 403);
    if (!closing && copy.source) this.catalog.selected(copy.id, copy.source);
    return copy;
  }

  openReview(actor: Principal, token: string) {
    const copy = this.currentReview(actor, token);
    checkedCopy(copy, this.catalog.retention);
    copy.expires = Date.now() + 30 * 60_000;
  }

  async protect(actor: Principal, key: string, signal: AbortSignal, control: WorkspaceActivation) {
    const { recipient } = this.catalog.read(false);
    requireThat(recipient, 'BACKUP_CONFIG', '请先完成首次备份设置。', 409);
    const { id, records, fingerprint } = await this.saveManaged(recipient, recipient, () => {
      signal.throwIfAborted();
      this.authorize(actor);
    }, 'pre-switch', control);
    const { source } = records.find(entry => entry.id === id)!;
    // Verify the published file via the same path as an explicit local restore.
    await this.track(this.withValidatedSnapshot(actor, null, { selected: true, signal, preview: true, local: { id, source, key } },
      () => undefined, { control, fingerprint }));
    delete this.failure;
    delete this.unchanged;
    requireThat(this.catalog.selected(id, source).verified, 'BACKUP_CHANGED', '无法登记校验结果，请重选本机记录。', 409);
    return id;
  }

  activation(actor: Principal, token: string) {
    const copy = this.currentReview(actor, token);
    const source = checkedCopy(copy, this.catalog.retention);
    const backup = checkWorkspaceRestore(this.db, source);
    const comparison = this.db.transaction(() => ({
      ...compareProjects(this.db, backup),
      currentCount: projectIdentities(this.db).length,
      currentGaps: currentArchiveGaps(this.db),
      fingerprint: savedFingerprint(this.db),
    }))();
    const { fingerprint, ...summary } = comparison;
    const { recipient } = this.catalog.read(false);
    const proof = createHmac('sha256', this.proofKey).update('activate').update(token).update(copy.sha256)
      .update(fingerprint).update(recipient ?? '').digest('hex');
    return { source, digest: copy.sha256, preview: { ...summary, needsKey: !recipient, proof, createdAt: copy.createdAt, now: new Date().toISOString() } };
  }

  retrieve(actor: Principal, token: string, projectId: string, limit: number) {
    const copy = this.currentReview(actor, token);
    const path = checkedCopy(copy, this.catalog.retention);
    copy.expires = Date.now() + 30 * 60_000;
    const archive = packageCopy(path, projectId, copy.createdAt, this.access, limit);
    const digest = createHash('sha256').update(JSON.stringify([copy.sha256, projectId, copy.createdAt])).digest('hex');
    const proof = createHmac('sha256', this.proofKey).update(token).update(digest).update(archive).digest('hex');
    return { archive, digest, proof, currentProjects: () => this.db.transaction(() => projectIdentities(this.db))() };
  }

  review(actor: Principal, token: string, projectId?: string, attachment?: { cardId: string; assetId: string }) {
    const copy = this.currentReview(actor, token, projectId === undefined);
    if (projectId === undefined) {
      this.reviews.delete(token);
      return;
    }
    const path = checkedCopy(copy, this.catalog.retention);
    copy.expires = Date.now() + 30 * 60_000;
    return readCopy(path, projectId, attachment);
  }

  validate(actor: Principal, input: ReadableStream<Uint8Array> | null, upload: Upload) {
    return this.track(this.withValidatedSnapshot(actor, input, upload, ({ sourceVersion, createdAt }, _db, _parent, backup, proof) =>
      upload.preview ? { sourceVersion, createdAt, proof, ...compareProjects(this.db, backup) } : { sourceVersion }));
  }

  restore(actor: Principal, input: ReadableStream<Uint8Array> | null, upload: Upload) {
    return this.track(this.withValidatedSnapshot(actor, input, upload, (manifest, database, parent, { members }, proof) => {
      const directory = join(parent, `forkwise-restored-${manifest.backupId}`);
      const copy = { directory, members, id: manifest.backupId, sha256: manifest.database.sha256 };
      const deliver = () => {
        if (upload.proof === undefined) return { directory, sourceVersion: manifest.sourceVersion };
        checkedCopy(copy, this.catalog.retention);
        const review = randomUUID();
        this.reviews.set(review, { ...copy, source: upload.local?.source, createdAt: manifest.createdAt, owner: actor.tokenHash, expires: Date.now() + 30 * 60_000 });
        return { directory, sourceVersion: manifest.sourceVersion, review };
      };
      try {
        mkdirSync(directory, { mode: 0o700 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST' && upload.proof !== undefined) return deliver();
        if ((error as NodeJS.ErrnoException).code === 'EEXIST')
          throw new DomainError('BACKUP_TARGET_EXISTS', '此备份的恢复目录已存在，请检查先前恢复的副本。', 409);
        throw new DomainError('BACKUP_TARGET', '无法在工作台旁创建恢复目录，请检查目录权限和可用空间。', 503);
      }
      try {
        this.catalog.retention.register(manifest.backupId, directory, database, manifest.database.sha256, members);
        linkSync(database, join(directory, WORKSPACE_DATABASE_FILENAME));
      } catch (error) {
        rmdirSync(directory);
        if (error instanceof DomainError) throw error;
        throw new DomainError('BACKUP_TARGET', '无法交付已校验的数据库，请检查目录权限和可用空间。', 503);
      }
      unlinkSync(database);
      return deliver();
    }));
  }

  private async withValidatedSnapshot<Result>(
    actor: Principal,
    input: ReadableStream<Uint8Array> | null,
    upload: Upload,
    read: (manifest: BackupManifest, database: string, parent: string, backup: ReturnType<typeof checkWorkspaceRestore>, proof: string) => Result,
    protection?: { control: WorkspaceActivation; fingerprint: string },
  ) {
    this.authorize(actor);
    const age = findAge();
    requireThat(age, 'BACKUP_CONFIG', '找不到 age，请安装并重开工作台。', 503);
    const configured = upload.selected ? undefined : readIdentity(this.settings.identityFile);
    upload.signal.throwIfAborted();
    const { local } = upload;
    const dataDirectory = dirname(realpathSync(this.db.name));
    const parent = dirname(dataDirectory);
    const control = protection?.control;
    const stage = control?.protectionStage() ?? await makeStage(parent, 'restore');
    try {
      const ciphertext = join(stage, 'workspace.tar.age');
      const archive = join(stage, 'workspace.tar');
      let selected: string | undefined;
      if (local) {
        if (upload.selected) {
          selected = nativeKeys(local.key ?? '');
          requireThat(selected, 'BACKUP_KEY_FILE', '请选择对应的 X25519 恢复密钥文件。', 400);
        }
        const catalog = this.catalog;
        catalog.selected(local.id, local.source);
        try {
          const encrypted = await open(catalog.file(local.id), constants.O_RDONLY | constants.O_NOFOLLOW);
          await pipeline(encrypted.createReadStream(),
            createWriteStream(ciphertext, { flags: control ? 'r+' : 'wx', mode: 0o600 }), { signal: upload.signal });
        } catch {
          throw new DomainError('BACKUP_UPLOAD', '无法暂存本机备份，请检查文件和可用空间后重试。');
        }
      } else {
        requireThat(input, 'BACKUP_FILE_REQUIRED', '请先选择一个已加密的工作台备份。', 400);
        selected = await receiveBackup(input, ciphertext, upload);
      }
      upload.signal.throwIfAborted();
      await runTool(age, ['-d', '-i', '-', '-o', archive, ciphertext], 'decrypt', selected ?? configured, upload);
      upload.signal.throwIfAborted();
      const database = join(stage, WORKSPACE_DATABASE_FILENAME);
      let json: string;
      try {
        json = await unpackWorkspaceBackup(archive, database, upload.signal, !!control);
      } catch (error) {
        if (error instanceof DomainError) throw error;
        throw new DomainError('BACKUP_RESTORE_STAGING', '无法在私有临时目录写入恢复数据库，请检查磁盘空间和目录权限。', 503);
      }
      let manifest: BackupManifest;
      try {
        manifest = manifestSchema.parse(JSON.parse(json));
      } catch {
        throw new DomainError('BACKUP_MANIFEST', '备份清单格式无效，或版本不受此工作台支持。');
      }
      const actual = await workspaceFileDigest(database, upload.signal);
      requireThat(
        actual.bytes === manifest.database.bytes && actual.sha256 === manifest.database.sha256,
        'BACKUP_HASH', '数据库字节数或 SHA-256 与备份清单不符。',
      );
      upload.signal.throwIfAborted();
      let backup;
      try {
        backup = checkWorkspaceRestore(this.db, database);
      } catch (error) {
        if (error instanceof DomainError) throw error;
        throw new DomainError('BACKUP_DATABASE_INTEGRITY', '无法读取或校验备份数据库。');
      }
      const digest = await workspaceFileDigest(ciphertext, upload.signal);
      control?.clearProtection();
      return this.updateCatalog(catalog => {
        upload.signal.throwIfAborted();
        requireThat(!this.closed, 'BACKUP_CHANGED', '工作台正在关闭。', 409);
        this.authorize(actor);
        requireAllowed(backup.members, catalog.retention.read().deadlines);
        if (local) {
          const entry = catalog.selected(local.id, local.source, digest.sha256);
          requireThat(entry.id === manifest.backupId && entry.createdAt === manifest.createdAt,
            'BACKUP_CHANGED', '备份清单与本机记录不符，请重选记录或使用另存的加密文件。', 409);
        }
        const proof = createHmac('sha256', this.proofKey)
          .update(JSON.stringify([actor.tokenHash, local?.source, digest.sha256, upload.selected, selected ?? configured])).digest('hex');
        requireThat(upload.preview || (!local && upload.proof === undefined) || proof === upload.proof,
          'BACKUP_CHANGED', '备份、密钥或会话已变化，请重新校验。', 409);
        if (local) {
          catalog.verified(manifest.backupId, digest.sha256, protection?.fingerprint);
          requireThat(catalog.selected(local.id, local.source, digest.sha256).verified,
            'BACKUP_CHANGED', '无法登记校验结果，请重选本机记录。', 409);
          return read(manifest, database, parent, backup, proof);
        }
        const result = read(manifest, database, parent, backup, proof);
        try {
          catalog.verified(manifest.backupId, digest.sha256);
        } catch (error) {
          // A broken local index must not block an independently verified file.
          if (!(error instanceof DomainError)) throw error;
        }
        return result;
      });
    } finally {
      if (control) control.clearProtection();
      else await rm(stage, { recursive: true, force: true });
    }
  }
}
