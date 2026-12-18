import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { closeSync, constants, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { DomainError, requireThat } from '../domain/errors.js';
import { hashFile, identity, writeIndex } from './workspace-backup-retention.js';
import { WORKSPACE_DATABASE_FILENAME } from './workspace-storage-contract.js';

export const controlName = 'workspace-activation';
// The online backup opens a rollback journal before copying its first page.
// Register that empty file too. SQLite removes it once the copy commits.
const protectionNames = [WORKSPACE_DATABASE_FILENAME, 'workspace.sqlite-journal', 'workspace.tar', 'workspace.tar.age', 'manifest.json'] as const;
const temporary = z.strictObject({
  id: z.uuid(), directory: z.string(),
  files: z.array(z.strictObject({
    name: z.enum(protectionNames),
    identity: z.string(),
  })),
});
const stable = z.object({
  protection: z.uuid().optional(), interrupted: z.boolean().optional(),
  original: z.string(), phase: z.enum(['new','pending','restored','active']),
  stage: z.string().optional(), target: z.string().optional(), createdAt: z.iso.datetime().optional(), generation: z.uuid().optional(),
});
const record = stable.extend({ previous: stable.optional() });
type Record = z.infer<typeof record>;
const occupied = () => new DomainError('WORKSPACE_OCCUPIED', '工作台仍被其他服务或工具占用。请关闭其他入口后重试。', 409);
function sync(path: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function lock(path: string, timeout: number) {
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file) closeSync(openSync(path,'wx',0o600));
  else requireThat(file.isFile() && file.nlink === 1 && file.uid === process.getuid?.() && !(file.mode & 0o077),
    'WORKSPACE_LOCK', '工作台锁文件不安全。');
  return new Database(path, { timeout, fileMustExist: true });
}

// Every Mapping holds a SQLite read transaction for its entire lifetime.
// A short second lock serializes admission with upgrading/downgrading that
// transaction. OS locks disappear on a crash, unlike PID or marker files.
export class WorkspaceActivation {
  readonly folder: string;
  readonly live: string;
  private readonly gate: Database.Database;
  private readonly lease: Database.Database;
  private state?: Record;
  private exclusiveHeld = false;
  get closed() { return !this.lease.open; }
  get active() { return this.state?.phase === 'active' ? this.state : undefined; }
  get chatGeneration() { return this.state?.protection ? this.state.generation : undefined; }
  get pending() { return this.state?.phase === 'pending'; }
  get recovered() { return this.state?.phase === 'restored' || !!this.state?.interrupted; }
  constructor(readonly directory: string) {
    this.folder = join(directory, controlName);
    this.live = join(directory, WORKSPACE_DATABASE_FILENAME);
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    // 允许并发打开在入口短暂排队，切换与使用中的工作台冲突仍立即拒绝。
    this.gate = lock(join(this.folder, 'admission'), 1000);
    try {
      this.lease = lock(join(this.folder, 'lease'), 0);
      try {
        this.gate.exec('BEGIN EXCLUSIVE');
        this.lease.exec('BEGIN; SELECT * FROM sqlite_schema');
        this.gate.exec('ROLLBACK');
        if (lstatSync(join(this.folder, 'protection.json'), { throwIfNoEntry: false })) {
          this.exclusive();
          this.clearProtection();
          this.release();
        }
        const path = join(this.folder, 'state.json');
        const file = lstatSync(path, { throwIfNoEntry: false });
        if (file) {
          requireThat(file.isFile() && file.nlink === 1 && file.uid === process.getuid?.() && !(file.mode & 0o077),
            'WORKSPACE_STATE', '工作台切换记录不安全。');
          this.state = record.parse(JSON.parse(readFileSync(path, 'utf8')));
          if (this.state.phase === 'pending') {
            this.exclusive();
            this.restore();
            this.release();
          }
          if (this.active) requireThat(this.active.target === identity(this.live) && this.active.createdAt && this.active.generation,
            'WORKSPACE_CHANGED', '启用后的主库身份不匹配，原工作台已保留。');
        }
      } catch (error) {
        this.lease.close();
        throw error;
      }
    } catch (error) {
      this.gate.close();
      if ((error as { code?: string }).code === 'SQLITE_BUSY') throw occupied();
      throw error;
    }
  }
  exclusive() {
    try {
      this.gate.exec('BEGIN EXCLUSIVE');
      this.lease.exec('ROLLBACK');
      try { this.lease.exec('BEGIN EXCLUSIVE'); }
      catch (error) {
        this.lease.exec('BEGIN; SELECT * FROM sqlite_schema');
        throw error;
      } finally { this.gate.exec('ROLLBACK'); }
      this.exclusiveHeld = true;
    } catch { throw occupied(); }
  }
  release() {
    this.gate.exec('BEGIN EXCLUSIVE');
    try {
      this.lease.exec('ROLLBACK; BEGIN; SELECT * FROM sqlite_schema');
      this.exclusiveHeld = false;
    } finally { this.gate.exec('ROLLBACK'); }
  }
  close() {
    this.lease.close();
    this.gate.close();
  }
  private save(next: Record) {
    writeIndex(this.folder, 'state.json', next);
    this.state = next;
    sync(this.folder);
  }
  // Record private, empty files before any plaintext is written. On restart
  // reclaim only the identities this workspace owns, even for partial copies.
  protectionStage() {
    requireThat(this.exclusiveHeld, 'WORKSPACE_OCCUPIED', '工作台未暂停。');
    const id = randomUUID();
    const directory = join(this.folder, 'protection-' + id);
    mkdirSync(directory, { mode: 0o700 });
    const files = protectionNames.map(name => {
      const file = join(directory, name);
      closeSync(openSync(file, 'wx', 0o600));
      return { name, identity: identity(file) };
    });
    sync(directory);
    writeIndex(this.folder, 'protection.json', { id, directory: identity(directory), files });
    sync(this.folder);
    return directory;
  }

  clearProtection() {
    const path = join(this.folder, 'protection.json');
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info) return;
    requireThat(this.exclusiveHeld && info.isFile() && info.uid === process.getuid?.() && info.nlink === 1 && !(info.mode & 0o077),
      'WORKSPACE_STATE', '切换暂存记录不可用。');
    const entry = temporary.parse(JSON.parse(readFileSync(path, 'utf8')));
    const directory = join(this.folder, 'protection-' + entry.id);
    if (lstatSync(directory, { throwIfNoEntry: false })?.isDirectory() && identity(directory) === entry.directory) {
      for (const file of entry.files) {
        const target = join(directory, file.name);
        const current = lstatSync(target, { throwIfNoEntry: false });
        if (current?.isFile() && current.nlink === 1 && identity(target) === file.identity) unlinkSync(target);
      }
      sync(directory);
      if (!readdirSync(directory).length) rmdirSync(directory);
    }
    unlinkSync(path);
    sync(this.folder);
  }

  register() { this.save({ phase: 'new', original: identity(this.live) }); }
  fresh() {
    return !!this.state && ['new','restored'].includes(this.state.phase) && this.state.original === identity(this.live) &&
      !lstatSync(join(this.directory, 'agent-chat', 'conversations.json'), { throwIfNoEntry: false });
  }
  // Called only after the HTTP listener, background jobs and database have closed.
  install(source: string, digest: string, createdAt: string, protection?: string) {
    requireThat(this.exclusiveHeld && (protection || this.fresh()) && !readdirSync(this.directory).some(name => name.startsWith(WORKSPACE_DATABASE_FILENAME + '-')),
      'WORKSPACE_CHANGED', '工作台仍在写入或已变化。');
    const generation = randomUUID();
    const stage = join(this.folder, generation);
    mkdirSync(stage, { mode: 0o700 });
    const target = join(stage, 'target');
    const stageId = identity(stage);
    let targetId: string | undefined;
    let output: number | undefined;
    try {
      output = openSync(target, 'wx', 0o600);
      targetId = identity(target);
      // Register the empty file before writing plaintext so interrupted copies
      // can be reclaimed by identity even when their digest is incomplete.
      sync(stage);
      this.save({ phase: 'pending', original: identity(this.live), stage: stageId, target: targetId, createdAt, generation, protection,
        previous: this.active });
    } catch (error) {
      if (output !== undefined) closeSync(output);
      if (!this.pending && identity(stage) === stageId) {
        const file = lstatSync(target, { throwIfNoEntry: false });
        if (file?.isFile() && !file.size && file.nlink === 1 && identity(target) === targetId) unlinkSync(target);
        if (!readdirSync(stage).length) rmdirSync(stage);
      }
      throw error;
    }
    try {
      const input = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const chunk = Buffer.allocUnsafe(256 * 1024);
        let size;
        while ((size = readSync(input, chunk))) writeFileSync(output, chunk.subarray(0, size));
      } finally { closeSync(input); }
      fsyncSync(output);
    } finally { closeSync(output); }
    requireThat(hashFile(target) === digest, 'BACKUP_COPY_CHANGED', '待启用副本内容不匹配。');
    renameSync(this.live, join(stage, 'original'));
    sync(stage);
    sync(this.directory);
    renameSync(target, this.live);
    sync(this.directory);
    sync(stage);
    requireThat(identity(this.live) === this.state?.target && hashFile(this.live) === digest,
      'BACKUP_COPY_CHANGED', '启用时副本身份或内容不匹配。');
  }
  complete() {
    requireThat(this.exclusiveHeld && this.state?.phase === 'pending' && identity(this.live) === this.state.target,
      'WORKSPACE_CHANGED', '启用时主库身份不匹配。');
    this.save({ ...this.state, previous: undefined, phase: 'active' });
  }
  restore() {
    if (this.state?.phase !== 'pending') {
      this.state = this.active ? { ...this.active, interrupted: true } : { original: identity(this.live), phase: 'restored' };
      return;
    }
    const { generation, original, target } = this.state;
    requireThat(this.exclusiveHeld && generation && target, 'WORKSPACE_STATE', '切换记录不完整。');
    const stage = join(this.folder, generation);
    requireThat(lstatSync(stage).isDirectory() && identity(stage) === this.state.stage, 'WORKSPACE_STATE', '切换目录不可用。');
    const prior = join(stage, 'original');
    if (lstatSync(prior, { throwIfNoEntry: false })) {
      requireThat(identity(prior) === original, 'WORKSPACE_CHANGED', '原工作台身份不匹配。');
      const live = lstatSync(this.live, { throwIfNoEntry: false });
      if (live) {
        requireThat(live.isFile() && live.nlink === 1 && identity(this.live) === target,
          'WORKSPACE_CHANGED', '切换目标身份不匹配。');
        // SQLite owns the sidecars. Let it recover and checkpoint before
        // removing only this attempt's verified disposable working file.
        if (['-wal','-shm','-journal'].some(suffix => lstatSync(this.live + suffix, { throwIfNoEntry: false }))) {
          const db = new Database(this.live, { fileMustExist: true });
          try {
            db.pragma('journal_mode = WAL');
            db.pragma('wal_checkpoint(TRUNCATE)');
          } finally { db.close(); }
        }
        requireThat(!readdirSync(this.directory).some(name => name.startsWith(WORKSPACE_DATABASE_FILENAME + '-')),
          'WORKSPACE_CHANGED', '切换目标仍被占用，原工作台已保留。');
        unlinkSync(this.live);
      }
      sync(stage);
      sync(this.directory);
      renameSync(prior, this.live);
    }
    requireThat(identity(this.live) === original, 'WORKSPACE_CHANGED', '原工作台身份不匹配。');
    const copy = join(stage, 'target');
    const file = lstatSync(copy, { throwIfNoEntry: false });
    if (file?.isFile() && file.nlink === 1 && identity(copy) === target) unlinkSync(copy);
    sync(this.directory);
    sync(stage);
    this.save(this.state.previous ? { ...this.state.previous, interrupted: true } : { original, phase: 'restored' });
    if (!readdirSync(stage).length) rmdirSync(stage);
  }
}
