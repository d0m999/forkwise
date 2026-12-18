import { createHash } from 'node:crypto';
import { linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import {
  BackupRetention, deadline, hashFile, identity, requireAllowed, retentionFile, snapshotMembers, unknownOriginDue, writeIndex,
} from './workspace-backup-retention.js';
import { join } from 'node:path';
import { z } from 'zod';
import { DomainError, requireThat } from '../domain/errors.js';

export const backupDirectoryName = 'workspace-backups';
export const recipientPattern = /^age1[023456789acdefghjklmnpqrstuvwxyz]{58}$/;
export const retentionDays = z.literal([7, 14, 30]);

const catalogSchema = z.object({
  recipient: z.string().regex(recipientPattern).nullable(),
  retentionDays: retentionDays.default(30),
  automatic: z.boolean().default(false),
  lastSuccess: z.object({ at: z.iso.datetime(), fingerprint: z.hash('sha256') }).optional(),
  replenish: z.boolean().optional(),
  skipExpiring: z.uuid().optional(),
  replacedStartup: z.string().regex(recipientPattern).optional(),
  records: z.array(z.object({
    id: z.uuid(), createdAt: z.iso.datetime(), expiresAt: z.iso.datetime(),
    size: z.int().positive(), kind: z.enum(['manual', 'automatic', 'pre-switch']), verified: z.boolean(),
    members: snapshotMembers.optional(),
    stamp: z.string().optional(),
    removing: z.boolean().optional(), identity: z.string().optional(), sha256: z.hash('sha256').optional(),
  })),
});
type Catalog = z.infer<typeof catalogSchema>;
type Entry = Catalog['records'][number];
type Visible = Entry & { fileIdentity: string; digest: string };

function listed(entry: Visible, only: boolean) {
  // Unlike cleanup confirmation, this binding survives changes to other records.
  const source = createHash('sha256').update(JSON.stringify([
    entry.id, entry.createdAt, entry.fileIdentity, entry.digest,
  ])).digest('hex');
  return { ...display(entry, only), source };
}

function stamp(path: string) {
  const { ctimeNs, mtimeNs } = lstatSync(path, { bigint: true });
  return [identity(path), ctimeNs, mtimeNs].join('/');
}

export function display({ id, createdAt, expiresAt, size, kind, verified, sha256, identity }: Entry, only = false) {
  const lastExpiring = only && Date.parse(expiresAt) - Date.now() <= 86_400_000;
  const confirm = identity && sha256 ? createHash('sha256').update(JSON.stringify(
    [id, createdAt, expiresAt, kind, size, identity, sha256, lastExpiring])).digest('hex') : null;
  return { id, createdAt, expiresAt, size, kind, confirm, verified: verified && !!sha256 };
}

export class BackupRecords {
  readonly retention: BackupRetention;

  constructor(private readonly directory: string, private readonly configured: string | undefined) {
    this.retention = new BackupRetention(directory);
  }

  file(id: string) {
    return join(this.directory, id + '.tar.age');
  }

  selected(id: string, source?: string, digest?: string) {
    const { records, visible } = this.read();
    const entry = visible.find(record => record.id === id);
    requireThat(entry, 'BACKUP_MISSING', '本机备份已到期、缺失或被替换，请重选记录或使用另存的加密文件。', 404);
    requireThat((source === undefined || records.some(row => row.id === id && row.source === source)) &&
      (!digest || entry.digest === digest),
      'BACKUP_CHANGED', '本机备份已变化，请重选记录并重新校验。', 409);
    return entry;
  }

  private inspect(record: Entry, full = false): Visible | undefined {
    const path = this.file(record.id);
    try {
      const info = lstatSync(path);
      if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || (info.mode & 0o077) ||
          info.size !== record.size) return;
      const fileIdentity = identity(path);
      if (record.identity && record.identity !== fileIdentity) return;
      const digest = !full && record.sha256 && record.stamp === stamp(path) ? record.sha256 : hashFile(path);
      if (record.sha256 && record.sha256 !== digest) return;
      // Legacy verification stored a stamp, never ownership for automatic deletion.
      const verified = record.verified && !!record.sha256 &&
        (!!record.identity || !!record.stamp?.startsWith(fileIdentity + '/'));
      return { ...record, fileIdentity, digest, verified };
    } catch {
      return undefined;
    }
  }

  read(list = true) {
    const { deadlines } = this.retention.read();
    let catalog: Catalog | undefined;
    const unknown = new Set<string>();
    let records: Visible[];
    try {
      const directory = lstatSync(this.directory, { throwIfNoEntry: false });
      if (directory) {
        if (!directory.isDirectory() || directory.uid !== process.getuid?.() || (directory.mode & 0o077)) throw new Error();
        const path = join(this.directory, 'catalog.json');
        const info = lstatSync(path, { throwIfNoEntry: false });
        if (info) {
          if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || (info.mode & 0o077)) throw new Error();
          catalog = catalogSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
        } else if (readdirSync(this.directory).some(name => name !== retentionFile)) {
          // A lost catalog must not silently reset a workspace's encryption key.
          throw new Error();
        }
      }
      const all = catalog?.records ?? [];
      if (new Set(all.map(r => r.id)).size !== all.length) throw new Error();
      const purgeDue = deadlines.some(item => Date.parse(item.purgeAfter) <= Date.now());
      for (const entry of all) {
        const due = deadline(entry.members ?? [], deadlines);
        if (due < Date.parse(entry.expiresAt)) entry.expiresAt = new Date(due).toISOString();
        if (purgeDue && (!entry.members || (!entry.removing && Date.parse(entry.expiresAt) > Date.now() &&
            unknownOriginDue(entry.members, deadlines)))) unknown.add(entry.id);
      }
      records = list ? all.filter(r => !r.removing && Date.parse(r.expiresAt) > Date.now() &&
        !unknown.has(r.id)).map(r => this.inspect(r)).filter(r => r !== undefined)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)) : [];
    } catch {
      throw new DomainError('BACKUP_CATALOG', '无法读取本机备份记录，请检查目录权限和记录文件。', 503);
    }
    const recipient = catalog?.recipient ?? this.configured;
    const replacedStartup = catalog?.replacedStartup;
    const conflict = this.configured !== undefined && (!recipientPattern.test(this.configured) ||
      (this.configured !== recipient && this.configured !== replacedStartup));
    return { recipient, unknown, visible: records, records: records.map(record => listed(record, records.length === 1)), conflict, replacedStartup, hasRecipient: !!catalog?.recipient,
      data: catalog ?? ({ recipient: this.configured ?? null, retentionDays: 30, automatic: false, records: [] } as Catalog),
      all: catalog?.records ?? [] };
  }

  setAutomatic(enabled: boolean) {
    const { data, conflict } = this.read(false);
    requireThat(!enabled || (!conflict && data.recipient && data.lastSuccess),
      'BACKUP_CHANGED', '请先成功创建一次本机备份。', 409);
    if (enabled === data.automatic) return;
    data.automatic = enabled;
    delete data.skipExpiring;
    writeIndex(this.directory, 'catalog.json', data);
  }

  setRetention(days: z.infer<typeof retentionDays>) {
    const { data, conflict } = this.read(false);
    requireThat(!conflict, 'BACKUP_CHANGED', '加密配置已变更，请重新打开备份页。', 409);
    writeIndex(this.directory, 'catalog.json', { ...data, retentionDays: days });
  }

  verified(id: string, digest: string, protectionFingerprint?: string) {
    const { data, unknown } = this.read(false);
    const entry = data.records.find(r => r.id === id);
    if (!entry || entry.removing || unknown.has(id) || Date.parse(entry.expiresAt) <= Date.now()) return;
    const file = this.inspect(entry, true);
    if (file && !file.verified && file.digest === digest) {
      // A matching upload proves integrity, never ownership of a legacy file.
      entry.sha256 = digest;
      entry.stamp = stamp(this.file(id));
      entry.verified = true;
      if (protectionFingerprint) {
        data.lastSuccess = { at: new Date().toISOString(), fingerprint: protectionFingerprint };
        delete data.replenish;
        delete data.skipExpiring;
      }
      writeIndex(this.directory, 'catalog.json', data);
    }
  }

  private clear(entry: Entry) {
    try {
      const path = this.file(entry.id);
      if (!lstatSync(path, { throwIfNoEntry: false })) return !!entry.removing;
      if (!entry.identity || !entry.sha256 || !this.inspect(entry, true)) return false;
      unlinkSync(path);
      return true;
    } catch {
      return false;
    }
  }

  remove(id: string, confirm: string) {
    const { data, records, unknown } = this.read();
    const entry = data.records.find(r => r.id === id);
    const message = '本机备份清理失败，请检查文件身份和目录权限后重试。';
    const current = records.find(record => record.id === id);
    requireThat(!unknown.has(id) && (!current || current.confirm === confirm),
      'BACKUP_CHANGED', '本机备份或剩余份数已变更，请重新核对后确认。', 409);
    requireThat(entry && (current || (display(entry).confirm === confirm && (entry.removing || this.inspect(entry)))),
      'BACKUP_CLEANUP', message, 409);
    // Persist intent before unlink so an interrupted catalog update can be retried.
    if (!entry.removing) {
      if (current) {
        const remaining = records.filter(record => record !== current);
        if (data.automatic && remaining.length === 1 && Date.parse(remaining[0]!.expiresAt) - Date.now() <= 86400000)
          data.skipExpiring = remaining[0]!.id;
        delete data.replenish;
      }
      entry.removing = true;
      writeIndex(this.directory, 'catalog.json', data);
    }
    requireThat(this.clear(entry), 'BACKUP_CLEANUP', message, 503);
    writeIndex(this.directory, 'catalog.json', { ...data, records: data.records.filter(r => r !== entry) });
  }

  expire(current = this.read()) {
    const { data, records } = current;
    const due = data.records.filter(r => Date.parse(r.expiresAt) <= Date.now() && r.identity);
    if (!due.length) return current;
    if (due.some(entry => !entry.removing)) {
      // Keep the catch-up obligation even if cleanup succeeds and the next write fails.
      if (data.automatic && !records.length) data.replenish = true;
      for (const entry of due) entry.removing = true;
      writeIndex(this.directory, 'catalog.json', data);
    }
    const removed = new Set(due.filter(entry => this.clear(entry)));
    if (removed.size) writeIndex(this.directory, 'catalog.json', { ...data, records: data.records.filter(entry => !removed.has(entry)) });
    return this.read();
  }

  // Keep the final read and publication synchronous within the workspace writer.
  publish(ciphertext: string, stage: string, recipient: string, previous: string | undefined, id: string, createdAt: string, size: number, sha256: string, members: NonNullable<Entry['members']>, kind: Entry['kind'], fingerprint: string) {
    const current = this.read();
    requireThat(!current.conflict && current.recipient === previous,
      'BACKUP_CHANGED', '加密配置已变更，请重新打开备份页。', 409);
    const { deadlines } = this.retention.read();
    requireAllowed(members, deadlines);
    const record: Catalog['records'][number] = {
      id, createdAt, size, members, kind, verified: false, identity: identity(ciphertext), sha256,
      expiresAt: new Date(Math.min(deadline(members, deadlines), Date.parse(createdAt) + current.data.retentionDays * 86400000)).toISOString(),
    };
    const latestFirst = (a: { createdAt: string }, b: { createdAt: string }) => b.createdAt.localeCompare(a.createdAt);
    const next = join(stage, 'catalog.json');
    // Only an explicitly superseded startup value may coexist with the new recipient.
    const replacedStartup = this.configured && this.configured !== recipient ? this.configured : current.replacedStartup;
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    if (previous && previous !== recipient && !current.hasRecipient) {
      // A crash after linking the ciphertext must leave a readable startup key.
      const initial = join(stage, 'previous.json');
      writeFileSync(initial, JSON.stringify({ ...current.data, recipient: previous }),
        { mode: 0o600, flag: 'wx', flush: true });
      renameSync(initial, join(this.directory, 'catalog.json'));
    }
    const destination = this.file(id);
    const lastSuccessAt = new Date(Date.now()).toISOString();
    linkSync(ciphertext, destination);
    try {
      unlinkSync(ciphertext);
      record.stamp = stamp(destination);
      const data = current.data;
      // A protection file counts only after a full restore check.
      if (kind !== 'pre-switch') {
        delete data.replenish;
        delete data.skipExpiring;
        data.lastSuccess = { at: lastSuccessAt, fingerprint };
      }
      writeFileSync(next, JSON.stringify({ ...data, recipient, replacedStartup, records: [record, ...current.all].sort(latestFirst) }),
        { mode: 0o600, flag: 'wx', flush: true });
      // The recipient and its record become visible in the same rename.
      renameSync(next, join(this.directory, 'catalog.json'));
    } catch (error) {
      unlinkSync(destination);
      throw error;
    }
    const visible = [{ ...record, fileIdentity: record.identity!, digest: sha256 }, ...current.visible].sort(latestFirst);
    return { lastSuccessAt, records: visible.map(entry => listed(entry, visible.length === 1)) };
  }
}
