import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { checkWorkspaceRestore } from '../src/mapping/workspace-backup-snapshot.js';
import { expect, it } from 'vitest';
import { createWorkspaceApp } from '../src/mapping/http.js';
import { openMapping } from '../src/mapping/storage.js';

it('创建在正常收据事务内绑定真实目录，路径别名、目录移动与旧收据都保留身份', async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'forkwise-directory-'));
  const database = join(root, 'workspace');
  const parent = join(root, 'documents', '见岔');
  const legacy = openMapping(database);
  const token = legacy.access.issue('human', ['*']);
  const actor = legacy.access.authenticate(token);
  const old = { type: 'project.create', projectId: 'old', commandId: 'old-create', expected: null, payload: { name: '旧研究' } };
  const oldReceipt = legacy.execute(old, actor);
  const base64 = legacy.fullPackage('old', actor, '2026-11-28T00:00:00.000Z').toString('base64');
  const oldImport = { ...old, type: 'project.import', projectId: 'old-import', payload: { name: '旧归档', base64 } };
  const oldImportReceipt = legacy.execute(oldImport, actor);
  legacy.close();
  const mapping = openMapping(database, { defaultProjectParent: parent });
  try {
    expect(mapping.execute(old, actor)).toEqual(oldReceipt);
    expect(mapping.projectDirectory('old')).toBeNull();
    expect(mapping.execute(oldImport, actor)).toEqual(oldImportReceipt);
    expect(mapping.projectDirectory('old-import')).toBeNull();
    expect(() => mapping.execute({ ...old, projectId: 'unbound' }, actor)).toThrow(expect.objectContaining({ code: 'PROJECT_DIRECTORY_REQUIRED' }));
    const create = { ...old, projectId: 'id-a', commandId: 'create-a', payload: { name: '研究', workspaceDirectory: { mode: 'default' } } };
    const receipt = mapping.execute(create, actor);
    const bound = mapping.projectDirectory(create.projectId)!;
    expect(bound.path).toBe(join(parent, '研究'));
    mapping.execute({ type: 'project.rename', projectId: create.projectId, commandId: 'rename', expected: mapping.read({ type: 'project', projectId: create.projectId }, actor).project.versionId,
      payload: { name: '新名称' } }, actor);
    expect(mapping.projectDirectory(create.projectId)).toEqual(bound);
    const alias = join(root, 'alias');
    symlinkSync(bound.path, alias);
    const existing = { ...create, projectId: 'id-b', payload: { name: '研究二', workspaceDirectory: { mode: 'existing', path: alias } } };
    expect(() => mapping.execute(existing, actor)).toThrow(expect.objectContaining({ code: 'PROJECT_DIRECTORY_CONFLICT' }));
    expect(mapping.read({ type: 'projects' }, actor).map(p => p.id)).toEqual(['old', 'old-import', 'id-a']);
    renameSync(bound.path, join(root, 'moved'));
    expect(mapping.execute(create, actor)).toEqual(receipt);
    expect(existsSync(bound.path)).toBe(false);
    expect(() => mapping.execute({ ...create, projectId: 'id-c' }, actor)).toThrow(expect.objectContaining({ code: 'PROJECT_DIRECTORY_CONFLICT' }));
    expect(existsSync(bound.path)).toBe(false);
    const sameIdentity = { ...existing, payload: { ...existing.payload, workspaceDirectory: { mode: 'existing', path: join(root, 'moved') } } };
    expect(() => mapping.execute(sameIdentity, actor)).toThrow(expect.objectContaining({ code: 'PROJECT_DIRECTORY_CONFLICT' }));
    const selected = join(root, 'existing');
    mkdirSync(selected);
    const changed = { ...existing.payload, workspaceDirectory: { mode: 'existing', path: selected } };
    expect(() => mapping.execute({ ...create, payload: changed }, actor)).toThrow(expect.objectContaining({ code: 'IDEMPOTENCY_MISMATCH' }));
    mapping.execute({ ...existing, payload: changed }, actor);
    expect(mapping.projectDirectory('id-b')?.path).toBe(selected);
    const imported = { ...oldImport, commandId: 'import-c', projectId: 'id-c', payload: { ...oldImport.payload, ...changed } };
    expect(() => mapping.execute(imported, actor)).toThrow(expect.objectContaining({ code: 'PROJECT_DIRECTORY_CONFLICT' }));
    const importDefault = { ...imported, payload: { ...imported.payload, workspaceDirectory: { mode: 'default' } } };
    const importReceipt = mapping.execute(importDefault, actor);
    expect(mapping.projectDirectory('id-c')?.path).toBe(join(parent, changed.name));
    expect(mapping.execute(importDefault, actor)).toEqual(importReceipt);
    const origin = 'http://127.0.0.1:4321';
    const app = createWorkspaceApp(mapping, origin, () => new Response(''));
    const conflict = await app.request(origin + '/api/mapping/execute', {
      method: 'POST', headers: { Origin: origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...imported, commandId: 'changed-after-lost-ack' }),
    });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({
      code: 'ID_CONFLICT', details: { priorImport: { projectId: 'id-c', name: changed.name, workspaceDirectory: join(parent, changed.name) } },
    });
    expect(() => mapping.execute(imported, actor)).toThrow(expect.objectContaining({ code: 'IDEMPOTENCY_MISMATCH' }));
    expect(() => mapping.execute({ ...create, projectId: 'bad', payload: { ...create.payload, name: '../outside' } }, actor))
      .toThrow(expect.objectContaining({ code: 'INVALID_PROJECT_DIRECTORY' }));
  } finally {
    mapping.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('旧工作台备份缺少目录表时可恢复，其他结构差异仍拒绝', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'forkwise-legacy-binding-'));
  const current = join(root, 'current');
  openMapping(current).close();
  const source = new Database(join(current, 'workspace.sqlite'), { readonly: true });
  const oldPath = join(root, 'old.sqlite');
  const old = new Database(oldPath);
  try {
    for (const pragma of ['user_version', 'application_id'])
      old.pragma(pragma + ' = ' + source.pragma(pragma, { simple: true }));
    const definitions = source.prepare("SELECT sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND name NOT IN ('mapping_project_directories','workspace_chat_layout','workspace_appearance') ORDER BY rowid")
      .all() as { sql: string }[];
    for (const { sql } of definitions) old.exec(sql);
    old.prepare('INSERT INTO mapping_projects VALUES(?,?,?,1)').run('older', '旧项目', 'old-version');
    expect(() => checkWorkspaceRestore(source, oldPath)).not.toThrow();
    const bindingTable = source.prepare("SELECT sql FROM sqlite_schema WHERE name='mapping_project_directories'").get() as { sql: string };
    old.exec(bindingTable.sql);
    old.prepare('INSERT INTO mapping_project_directories VALUES(?,?,?)').run('older', '/synthetic', '1/2');
    expect(() => checkWorkspaceRestore(source, oldPath)).not.toThrow();
    const chatTable = source.prepare("SELECT sql FROM sqlite_schema WHERE name='workspace_chat_layout'").get() as { sql: string };
    old.exec(chatTable.sql);
    expect(() => checkWorkspaceRestore(source, oldPath)).not.toThrow();
    old.exec("CREATE TABLE workspace_appearance(slot INTEGER PRIMARY KEY CHECK(slot=1), theme TEXT NOT NULL CHECK(theme IN ('apricot','mist','pine')), tooltips INTEGER NOT NULL CHECK(tooltips IN (0,1)))");
    old.exec("INSERT INTO workspace_appearance VALUES(1,'pine',0)");
    expect(() => checkWorkspaceRestore(source, oldPath)).not.toThrow();
    old.exec("ALTER TABLE workspace_appearance ADD COLUMN mode TEXT NOT NULL DEFAULT 'light' CHECK(mode IN ('light','dark','system'))");
    expect(() => checkWorkspaceRestore(source, oldPath)).not.toThrow();
    old.exec("ALTER TABLE workspace_appearance ADD COLUMN language TEXT CHECK(language IN ('zh-CN','en'))");
    expect(() => checkWorkspaceRestore(source, oldPath)).not.toThrow();
    old.exec('DROP TABLE workspace_appearance');
    old.exec('CREATE TABLE workspace_appearance (value TEXT)');
    expect(() => checkWorkspaceRestore(source, oldPath)).toThrow(expect.objectContaining({ code: 'BACKUP_DATABASE_FORMAT' }));
    old.exec('DROP TABLE workspace_appearance');
    old.exec('CREATE TABLE unexpected (value TEXT)');
    expect(() => checkWorkspaceRestore(source, oldPath)).toThrow(expect.objectContaining({ code: 'BACKUP_DATABASE_FORMAT' }));
  } finally {
    old.close();
    source.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('目录换绑按项目和本人授权，重放旧回执保留最新绑定和原画布历史', async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'forkwise-rebind-'));
  const database = join(root, 'workspace');
  const parent = join(root, 'projects');
  const legacy = openMapping(database);
  const ownerToken = legacy.access.issue('human', ['*']);
  const actor = legacy.access.authenticate(ownerToken);
  const projectId = 'research';
  legacy.execute({ projectId, type: 'project.create', commandId: 'old', expected: null, payload: { name: '旧研究' } }, actor);
  legacy.close();
  let mapping = openMapping(database, { defaultProjectParent: parent });
  try {
    const origin = 'http://127.0.0.1:4321';
    const app = createWorkspaceApp(mapping, origin, () => new Response(''));
    const token = mapping.access.issue('human', [projectId]);
    const otherToken = mapping.access.issue('human', ['other']);
    const agent = mapping.access.issue('agent', [projectId], 60000, undefined, [projectId]);
    const request = (path: string, auth: string, body?: object) => app.request(origin + '/api/mapping/' + path, {
      method: body ? 'POST' : 'GET', headers: { Origin: origin, Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const status = 'projects/' + projectId + '/directory';
    expect(await (await request(status, token)).json()).toEqual({ binding: null, state: 'unbound' });
    for (const unauthorized of [agent, otherToken]) {
      expect((await request(status, unauthorized)).status).toBe(403);
      expect((await request('project-directory/choose', unauthorized, { projectId })).status).toBe(403);
    }
    for (const body of [{ projectId, language: 'fr' }, { projectId, language: 'en', prompt: 'unexpected' }]) {
      expect((await request('project-directory/choose', token, body)).status).toBe(400);
    }
    const pathA = join(root, 'A'), pathB = join(root, 'B'), pathC = join(root, 'C');
    for (const path of [pathA, pathB, pathC]) mkdirSync(path);
    mapping.execute({ projectId: 'other', commandId: 'other', type: 'project.create', expected: null,
      payload: { name: '另一项目', workspaceDirectory: { mode: 'existing', path: pathB } } }, actor);
    const command = { projectId, type: 'project.directory.bind', commandId: 'first', expected: null, payload: { path: pathA } };
    const history = mapping.read({ type: 'history', projectId }, actor);
    for (const denied of [agent, otherToken]) expect((await request('execute', denied, command)).status).toBe(403);
    const first = await request('execute', token, command);
    expect(first.status).toBe(200);
    const oldReceipt = await first.json();
    const original = mapping.projectDirectory(projectId)!;
    const moved = join(root, 'A moved');
    renameSync(pathA, moved);
    expect(await (await request(status, token)).json()).toEqual({ binding: original, state: 'missing' });
    mkdirSync(pathA);
    expect(mapping.projectDirectoryStatus(actor, projectId).state).toBe('missing');
    const bind = (path: string, commandId: string, expected = original) =>
      ({ ...command, commandId, expected, payload: { path } });
    const aliasB = join(root, 'aliasB');
    symlinkSync(pathB, aliasB);
    for (const path of [aliasB, join(root, 'absent'), 'relative']) {
      expect((await request('execute', token, bind(path, path))).status).toBe(path === 'relative' ? 400 : 409);
      expect(mapping.projectDirectory(projectId)).toEqual(original);
    }
    const selectMoved = bind(moved, 'select-moved');
    const movedResponse = await request('execute', token, selectMoved);
    expect(movedResponse.status).toBe(200);
    const movedReceipt = await movedResponse.json();
    expect(mapping.projectDirectoryStatus(actor, projectId)).toEqual({ binding: { path: moved, identity: original.identity }, state: 'available' });
    expect(await (await request('execute', token, bind(pathC, 'stale'))).json()).toMatchObject({ code: 'VERSION_CONFLICT' });
    expect((await request('execute', token, bind(pathC, 'select-c', mapping.projectDirectory(projectId)!))).status).toBe(200);
    expect(await (await request('execute', token, selectMoved)).json()).toEqual(movedReceipt);
    expect(await (await request('execute', token, command)).json()).toEqual(oldReceipt);
    expect(mapping.read({ type: 'history', projectId }, actor)).toEqual(history);
    mapping.close();
    mapping = openMapping(database, { defaultProjectParent: parent });
    expect(mapping.projectDirectoryStatus(actor, projectId)).toMatchObject({ binding: { path: pathC }, state: 'available' });
  } finally {
    mapping.close();
    rmSync(root, { recursive: true, force: true });
  }
});
