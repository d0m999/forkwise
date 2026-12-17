import { linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { DomainError, requireThat } from '../domain/errors.js';

export const backupDirectoryName = 'workspace-backups';
export const recipientPattern = /^age1[023456789acdefghjklmnpqrstuvwxyz]{58}$/;
const catalogSchema = z.object({
  recipient: z.string().regex(recipientPattern),
  records: z.array(z.object({
    id: z.uuid(), createdAt: z.iso.datetime(), expiresAt: z.iso.datetime(),
    size: z.int().positive(), kind: z.literal('manual'), verified: z.literal(false),
  })),
});
type Catalog = z.infer<typeof catalogSchema>;

export class BackupRecords {
  constructor(private readonly directory: string, private readonly configured: string | undefined) {}

  file(id: string) {
    return join(this.directory, id + '.tar.age');
  }

  read() {
    let catalog: Catalog | undefined;
    let records: Catalog['records'];
    try {
      const directory = lstatSync(this.directory, { throwIfNoEntry: false });
      if (directory) {
        if (!directory.isDirectory() || directory.uid !== process.getuid?.() || (directory.mode & 0o077)) throw new Error();
        const path = join(this.directory, 'catalog.json');
        const info = lstatSync(path, { throwIfNoEntry: false });
        if (info) {
          if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || (info.mode & 0o077)) throw new Error();
          catalog = catalogSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
        } else if (readdirSync(this.directory).length) {
          // A lost catalog must not silently reset a workspace's encryption key.
          throw new Error();
        }
      }
      records = (catalog?.records ?? []).filter(record => {
        const info = lstatSync(this.file(record.id), { throwIfNoEntry: false });
        return info?.isFile() && info.nlink === 1 && info.uid === process.getuid?.() && !(info.mode & 0o077) && info.size === record.size;
      });
    } catch {
      throw new DomainError('BACKUP_CATALOG', '无法读取本机备份记录，请检查目录权限和记录文件。', 503);
    }
    const recipient = catalog?.recipient ?? this.configured;
    const conflict = this.configured !== undefined && (this.configured !== recipient || !recipientPattern.test(this.configured));
    return { recipient, records, conflict, all: catalog?.records ?? [] };
  }

  // Keep the final read and publication synchronous within the workspace writer.
  publish(ciphertext: string, stage: string, recipient: string, first: boolean, id: string, createdAt: string, size: number) {
    const current = this.read();
    requireThat(!current.conflict && current.recipient === (first ? undefined : recipient),
      'BACKUP_CHANGED', '加密配置已变更，请重新打开备份页。', 409);
    const record: Catalog['records'][number] = {
      id, createdAt, size, kind: 'manual', verified: false,
      expiresAt: new Date(Date.parse(createdAt) + 30 * 86400000).toISOString(),
    };
    const latestFirst = (a: typeof record, b: typeof record) => b.createdAt.localeCompare(a.createdAt);
    const next = join(stage, 'catalog.json');
    writeFileSync(next, JSON.stringify({ recipient, records: [record, ...current.all].sort(latestFirst) }),
      { mode: 0o600, flag: 'wx', flush: true });
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const destination = this.file(id);
    linkSync(ciphertext, destination);
    try {
      unlinkSync(ciphertext);
      // The first recipient and its record become visible in the same rename.
      renameSync(next, join(this.directory, 'catalog.json'));
    } catch (error) {
      unlinkSync(destination);
      throw error;
    }
    return { records: [record, ...current.records].sort(latestFirst) };
  }
}
