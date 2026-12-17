import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, constants, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync,
  readFileSync, readSync, renameSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { DomainError, requireThat } from '../domain/errors.js';
import { WORKSPACE_DATABASE_FILENAME } from './workspace-storage-contract.js';

export function hashFile(path: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(256 * 1024);
    let length;
    while ((length = readSync(fd, buffer))) hash.update(buffer.subarray(0, length));
    return hash.digest('hex');
  } finally {
    closeSync(fd);
  }
}

export function identity(path: string) {
  const file = lstatSync(path, { bigint: true });
  return [file.dev, file.ino, file.birthtimeNs].join('/');
}

export function writeIndex(directory: string, name: string, data: unknown) {
  const path = join(directory, randomUUID() + '.json');
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const fd = openSync(path, 'wx', 0o600);
    try {
      writeFileSync(fd, JSON.stringify(data));
      fsyncSync(fd);
      renameSync(path, join(directory, name));
    } catch (error) {
      unlinkSync(path);
      throw error;
    } finally {
      closeSync(fd);
    }
  } catch {
    throw new DomainError('BACKUP_WRITE', '无法写入本机备份，请检查目录权限和磁盘空间后重试。', 503);
  }
}

export const retentionFile = 'retention.json';
// A pre-history project can be opened and edited by newer workspaces. Never
// manufacture a creation identity from the mutable current version.
export const snapshotMembers = z.array(z.union([
  z.object({ id: z.string(), origin: z.uuid() }),
  z.object({ id: z.string(), origin: z.null(), legacy: z.literal(1) }),
]));
export type Members = z.infer<typeof snapshotMembers>;
const purge = z.strictObject({ id: z.string().min(1), origin: z.uuid(), purgeAfter: z.iso.datetime({ offset: true }) });
export type ProjectPurge = z.infer<typeof purge>;
const state = z.object({
  deadlines: z.array(purge),
  copies: z.array(z.object({
    id: z.uuid(), directory: z.string(), file: z.string(), sha256: z.hash('sha256'), members: snapshotMembers,
  })),
});

export function deadline(members: Members, deadlines: ProjectPurge[]) {
  let earliest = Infinity;
  for (const event of deadlines) {
    if (members.some(member => member.id === event.id && member.origin === event.origin))
      earliest = Math.min(earliest, Date.parse(event.purgeAfter));
  }
  return earliest;
}

export function unknownOriginDue(members: Members, deadlines: ProjectPurge[]) {
  return members.some(member => member.origin === null &&
    deadlines.some(event => event.id === member.id && Date.parse(event.purgeAfter) <= Date.now()));
}

export function requireAllowed(members: Members, deadlines: ProjectPurge[]) {
  requireThat(!unknownOriginDue(members, deadlines) && deadline(members, deadlines) > Date.now(), 'BACKUP_PURGED',
    '包含已到研究清理期限的数据，无法继续备份或恢复。', 409);
}

function requireUnused(...paths: string[]) {
  const usage = spawnSync('/usr/sbin/lsof', ['-nP', '-t', '--', ...paths], { timeout: 3000 });
  if (usage.status !== 1 || usage.stdout.length || usage.stderr.length) throw new Error();
}

export class BackupRetention {
  constructor(private readonly directory: string) {}

  read(): z.infer<typeof state> {
    try {
      const folder = lstatSync(this.directory, { throwIfNoEntry: false });
      if (folder && (!folder.isDirectory() || folder.uid !== process.getuid?.() || (folder.mode & 0o077))) throw new Error();
      const path = join(this.directory, retentionFile);
      const info = lstatSync(path, { throwIfNoEntry: false });
      if (!info) return { deadlines: [], copies: [] };
      if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || (info.mode & 0o077)) throw new Error();
      return state.parse(JSON.parse(readFileSync(path, 'utf8')));
    } catch {
      throw new DomainError('BACKUP_CATALOG', '无法读取本机备份记录，请检查目录权限和记录文件。', 503);
    }
  }

  schedule(input: ProjectPurge) {
    const event = purge.parse(input);
    const data = this.read();
    const prior = data.deadlines.find(item => item.id === event.id && item.origin === event.origin);
    if (!prior) data.deadlines.push(event);
    else if (Date.parse(prior.purgeAfter) > Date.parse(event.purgeAfter)) prior.purgeAfter = event.purgeAfter;
    else return;
    writeIndex(this.directory, retentionFile, data);
  }

  register(id: string, directory: string, database: string, sha256: string, members: Members) {
    const data = this.read();
    requireAllowed(members, data.deadlines);
    data.copies = data.copies.filter(copy => copy.id !== id);
    data.copies.push({ id, directory: identity(directory), file: identity(database), sha256, members });
    writeIndex(this.directory, retentionFile, data);
  }

  copies(clean: boolean) {
    const data = this.read();
    const pendingCopies: string[] = [];
    const unknownCopies: string[] = [];
    const remaining = data.copies.filter(copy => {
      const path = join(dirname(dirname(this.directory)), 'forkwise-restored-' + copy.id);
      const due = deadline(copy.members, data.deadlines) <= Date.now();
      if (!due && !unknownOriginDue(copy.members, data.deadlines)) return true;
      const file = join(path, WORKSPACE_DATABASE_FILENAME);
      if (clean || !due) {
        try {
          const folder = lstatSync(path, { throwIfNoEntry: false });
          if (!folder) return false;
          if (!folder.isDirectory() || folder.uid !== process.getuid?.() || (folder.mode & 0o077) ||
              identity(path) !== copy.directory) throw new Error();
          const entries = readdirSync(path);
          if (due && !entries.length) {
            // An earlier unlink succeeded but rmdir did not finish.
            requireUnused(path);
            if (identity(path) !== copy.directory || readdirSync(path).length) throw new Error();
            rmdirSync(path);
            return false;
          }
          const info = lstatSync(file);
          if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || (info.mode & 0o077) ||
              identity(file) !== copy.file) throw new Error();
          const digest = due || entries.includes('local-access.json') ? hashFile(file) : undefined;
          // Opening a separate workspace switches its database to WAL and
          // creates both private launch artifacts. Never read its credentials.
          if (digest !== copy.sha256 && entries.includes('local-access.json') && entries.includes('agent-chat')) {
            const access = lstatSync(join(path, 'local-access.json'));
            const chat = lstatSync(join(path, 'agent-chat'));
            if (chat.isDirectory() && chat.uid === process.getuid?.() && !(chat.mode & 0o077) &&
                access.isFile() && access.nlink === 1 && access.size > 0 && access.uid === process.getuid?.() &&
                !(access.mode & 0o077)) return false;
          }
          if (!due) {
            unknownCopies.push(path);
            return true;
          }
          if (entries.length !== 1 || entries[0] !== WORKSPACE_DATABASE_FILENAME || digest !== copy.sha256)
            throw new Error();
          requireUnused(path, file);
          if (identity(path) !== copy.directory || readdirSync(path).length !== 1 ||
              identity(file) !== copy.file || lstatSync(file).nlink !== 1 || hashFile(file) !== copy.sha256) throw new Error();
          unlinkSync(file);
          rmdirSync(path);
          return false;
        } catch {
          // Unknown contents and busy copies stay on disk for explicit retry.
        }
      }
      (due ? pendingCopies : unknownCopies).push(path);
      return true;
    });
    if (clean && remaining.length !== data.copies.length) writeIndex(this.directory, retentionFile, { ...data, copies: remaining });
    return { pendingCopies, unknownCopies };
  }
}
