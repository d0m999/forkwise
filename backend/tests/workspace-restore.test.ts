import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { openMapping } from '../src/mapping/storage.js';
import { OrganizeStore } from '../src/mapping/organize-store.js';
import { startRetrievalSizeCheck } from '../src/mapping/full-package.js';
import { readZip } from '../src/mapping/zip-store.js';
import { PACKAGE_MAX_BYTES } from '../src/mapping/http.js';
import { packageCopy } from '../src/mapping/workspace-restore.js';

it('只读取回先拦截大原件和变更历史，完整包恰好达到上限仍可读', () => {
  const directory = mkdtempSync(join(tmpdir(), 'retrieve-limit-'));
  const mapping = openMapping(directory);
  const dbPath = join(directory, 'workspace.sqlite');
  const db = new Database(dbPath);
  try {
    const actor = mapping.access.authenticate(mapping.access.issue('human', ['*']));
    const createdAt = '2026-12-18T00:00:00.000Z';
    for (const id of ['asset', 'history', 'exact']) mapping.execute({
      type: 'project.create', expected: null, projectId: id, commandId: id, payload: { name: id },
    }, actor);
    const read = (id: string) => packageCopy(dbPath, id, createdAt, mapping.access, PACKAGE_MAX_BYTES);
    const insert = db.prepare('INSERT INTO mapping_assets VALUES(?,?,?)');
    const base64 = Buffer.alloc(1024 * 1024).toString('base64');
    for (let i = 0; i < 16; i++) insert.run('asset', String(i), JSON.stringify({ id: String(i), mime: 'text/plain', base64 }));
    expect(() => read('asset')).toThrow(expect.objectContaining({ code: 'BACKUP_PACKAGE_LIMIT' }));
    const change = db.prepare('INSERT INTO mapping_changes VALUES(?,?,?)');
    for (let n = 2; n <= 30; n++) change.run('history', n, JSON.stringify({ description: base64 }));
    expect(() => read('history')).toThrow(expect.objectContaining({ code: 'BACKUP_PACKAGE_LIMIT' }));
    db.prepare('INSERT INTO mapping_import_archive VALUES(?,?,?,?,?)')
      .run('exact', 'null', '{"undo":[],"redo":[]}', '[]', '{"data":""}');
    const length = mapping.fullPackage('exact', actor, createdAt).length;
    db.prepare('UPDATE mapping_import_archive SET extensions=? WHERE project_id=?')
      .run(JSON.stringify({ data: 'x'.repeat(PACKAGE_MAX_BYTES - length) }), 'exact');
    expect(read('exact')).toHaveLength(PACKAGE_MAX_BYTES);
  } finally {
    db.close();
    mapping.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 30_000);

it.each(['extensions', 'assets'])('取回保留超过 SQLite JSON 深度限制的 %s 厂商内容', kind => {
  const directory = mkdtempSync(join(tmpdir(), 'retrieve-deep-'));
  const mapping = openMapping(directory);
  const dbPath = join(directory, 'workspace.sqlite');
  const db = new Database(dbPath);
  try {
    const actor = mapping.access.authenticate(mapping.access.issue('human', ['*']));
    mapping.execute({ type: 'project.create', expected: null, projectId: 'p', commandId: 'p', payload: { name: 'p' } }, actor);
    const createdAt = '2026-12-18T00:00:00.000Z';
    const vendor = JSON.parse('['.repeat(1100) + '"厂商内容"' + ']'.repeat(1100));
    if (kind === 'extensions') db.prepare('INSERT INTO mapping_import_archive VALUES(?,?,?,?,?)')
      .run('p', 'null', '{"undo":[],"redo":[]}', '[]', JSON.stringify({ vendor }));
    else db.prepare('INSERT INTO mapping_assets VALUES(?,?,?)').run('p', 'a', JSON.stringify({
      id: 'a', name: 'a.txt', mime: 'text/plain', kind: 'file', base64: 'YQ==', vendor,
      hash: 'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb',
    }));
    const original = mapping.fullPackage('p', actor, createdAt);
    expect(mapping.previewImport(original.toString('base64'), actor).failures).toEqual([]);
    expect(packageCopy(dbPath, 'p', createdAt, mapping.access, original.length)).toEqual(original);
    expect(() => packageCopy(dbPath, 'p', createdAt, mapping.access, original.length - 1))
      .toThrow(expect.objectContaining({ code: 'BACKUP_PACKAGE_LIMIT' }));
  } finally {
    db.close();
    mapping.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('只读取回按备份时间投影整理任务，按导出内容累计到超限即停止', () => {
  const directory = mkdtempSync(join(tmpdir(), 'retrieve-organize-'));
  const mapping = openMapping(directory);
  const dbPath = join(directory, 'workspace.sqlite');
  const db = new Database(dbPath);
  try {
    const actor = mapping.access.authenticate(mapping.access.issue('human', ['*']));
    mapping.execute({ type: 'project.create', expected: null, projectId: 'p', commandId: 'p', payload: { name: 'p' } }, actor);
    const createdAt = '2025-12-18T00:00:00.000Z';
    const read = () => packageCopy(dbPath, 'p', createdAt, mapping.access, PACKAGE_MAX_BYTES);
    const store = new OrganizeStore(db);
    const add = (id: string) => store.create('p', id, {
      id, cardId: id, mode: 'simulate', model: null, candidateId: id, deadline: Date.parse(createdAt) + 1000,
      input: { cardId: id, thoughtVersionId: 't', bodyVersionId: 'b', title: null, omittedBlockCount: 0,
        blocks: [{ id: 'block', text: '研'.repeat(24_000) }] },
      state: 'running', createdAt, updatedAt: createdAt, error: null, attempt: 1, output: null, outputAttempt: null,
      usage: null, applied: false,
      attempts: [{ number: 1, state: 'running', requestedAt: createdAt, finishedAt: null, usage: null, output: null, error: null }],
    });
    add('first');
    const bytes = read();
    expect(mapping.previewImport(bytes.toString('base64'), actor).failures).toEqual([]);
    const manifest = JSON.parse(readZip(bytes).get('forkwise-project.json')!.toString());
    expect(manifest.extensions.forkwiseOrganize[0].tasks[0].state).toBe('running');
    db.transaction(() => { for (let i = 1; i <= 530; i++) add(String(i)); })();
    expect(read).toThrow(expect.objectContaining({ code: 'BACKUP_PACKAGE_LIMIT' }));
  } finally {
    db.close();
    mapping.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 30_000);

it.each(['research', 'extensions'])('取回估算包含 %s 中的长键名和结构字节', field => {
  const directory = mkdtempSync(join(tmpdir(), 'retrieve-archive-'));
  const mapping = openMapping(directory);
  const dbPath = join(directory, 'workspace.sqlite');
  const db = new Database(dbPath);
  try {
    const actor = mapping.access.authenticate(mapping.access.issue('human', ['*']));
    mapping.execute({ type: 'project.create', expected: null, projectId: 'p', commandId: 'p', payload: { name: 'p' } }, actor);
    const vendor = { ['键'.repeat(1024)]: Array(2048).fill(null) };
    const research = field === 'research' ? { format: 'forkwise-project', schemaVersion: 1, project: { id: 'p' }, vendor } : null;
    const extensions = field === 'extensions' ? { vendor } : {};
    db.prepare('INSERT INTO mapping_import_archive VALUES(?,?,?,?,?)')
      .run('p', JSON.stringify(research), '{"undo":[],"redo":[]}', '[]', JSON.stringify(extensions));
    const createdAt = '2026-12-18T00:00:00.000Z';
    const original = mapping.fullPackage('p', actor, createdAt);
    expect(mapping.previewImport(original.toString('base64'), actor).failures).toEqual([]);
    expect(() => packageCopy(dbPath, 'p', createdAt, mapping.access, 4096))
      .toThrow(expect.objectContaining({ code: 'BACKUP_PACKAGE_LIMIT' }));
    expect(packageCopy(dbPath, 'p', createdAt, mapping.access, original.length)).toEqual(original);
  } finally {
    db.close();
    mapping.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it.each(['assets', 'research'])('取回预检逐项计入 %s 深层元数据与含空白的原件，跳过未附原件', kind => {
  const directory = mkdtempSync(join(tmpdir(), 'retrieve-original-'));
  const mapping = openMapping(directory);
  const db = new Database(join(directory, 'workspace.sqlite'));
  try {
    const actor = mapping.access.authenticate(mapping.access.issue('human', ['*']));
    mapping.execute({ type: 'project.create', expected: null, projectId: 'p', commandId: 'p', payload: { name: 'p' } }, actor);
    const vendor = JSON.parse('['.repeat(1100) + JSON.stringify('厂'.repeat(4096)) + ']'.repeat(1100));
    const bytes = Buffer.alloc(8192);
    const file = { id: 'a', mime: 'text/plain', base64: bytes.toString('base64').replace(/.{2}/g, '$&\n  '), vendor };
    const omitted = { id: 'b', mime: 'text/plain' };
    let minimum: number;
    if (kind === 'assets') {
      const insert = db.prepare('INSERT INTO mapping_assets VALUES(?,?,?)');
      insert.run('p', 'a', JSON.stringify(file));
      insert.run('p', 'b', JSON.stringify(omitted));
      minimum = Buffer.byteLength(JSON.stringify(file)) + Buffer.byteLength(JSON.stringify(omitted)) + bytes.length;
    } else {
      const research = JSON.stringify({ files: [file, omitted] });
      db.prepare('INSERT INTO mapping_import_archive VALUES(?,?,?,?,?)').run('p', research, '{}', '[]', '{}');
      minimum = Buffer.byteLength(research) + bytes.length;
    }
    expect(() => startRetrievalSizeCheck(db, 'p', minimum - 1)).toThrow(expect.objectContaining({ code: 'BACKUP_PACKAGE_LIMIT' }));
    const createdAt = '2026-12-18T00:00:00.000Z';
    const original = mapping.fullPackage('p', actor, createdAt);
    expect(packageCopy(join(directory, 'workspace.sqlite'), 'p', createdAt, mapping.access, original.length)).toEqual(original);
  } finally {
    db.close();
    mapping.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
