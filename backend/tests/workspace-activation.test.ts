import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { linkSync, symlinkSync, writeFileSync, readFileSync, mkdirSync, mkdtempSync, rmSync, renameSync, copyFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { hashFile, identity } from '../src/mapping/workspace-backup-retention.js';
import { writeWorkspaceSnapshot } from '../src/mapping/workspace-backup-snapshot.js';
import { OrganizeStore } from '../src/mapping/organize-store.js';
import { openDatabase, openMapping } from '../src/mapping/storage.js';

it.each(['admission', 'lease'])('另一进程短暂独占 %s 时，普通打开只等待入口锁', async name => {
  const root = mkdtempSync(join(tmpdir(), 'activation-admission-'));
  try {
    const initial = openMapping(root);
    const path = join(initial.activation!.folder, name);
    await initial.close();
    // openMapping 是同步操作，必须由另一个进程独立释放锁。
    const holder = spawn(process.execPath, ['-e', `
      const Database = require('better-sqlite3');
      const lock = new Database(process.argv[1], { fileMustExist: true });
      lock.exec('BEGIN EXCLUSIVE');
      const fallback = setTimeout(() => process.exit(1), 3000);
      process.once('message', delay => {
        clearTimeout(fallback);
        setTimeout(() => lock.close(), delay);
      });
      process.send('locked');
    `, path], { cwd: new URL('../', import.meta.url), stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    const closed = once(holder, 'close');
    try {
      expect(await Promise.race([once(holder, 'message'), closed])).toContain('locked');
      if (name === 'admission') {
        holder.send(250);
        await openMapping(root).close();
      } else {
        try {
          expect(() => openMapping(root).close()).toThrow(expect.objectContaining({ code: 'WORKSPACE_OCCUPIED', status: 409 }));
        } finally { holder.send(0); }
      }
    } finally {
      expect(await closed).toEqual([0, null]);
    }
    await openMapping(root).close();
  } finally { rmSync(root, { recursive: true }); }
});

it('新装资格跟随工作台身份，其他连接、外观写入或复制来的空库均不能直接启用', () => {
  const root = mkdtempSync(join(tmpdir(), 'activation-'));
  const path = join(root, 'new');
  const one = openMapping(path);
  try {
    expect(one.canActivate()).toBe(true);
    const other = openMapping(path);
    try {
      expect(() => one.activation!.exclusive()).toThrow(/占用/);
      expect(other.canActivate()).toBe(true);
    } finally { other.close(); }
    one.activation!.exclusive();
    expect(() => openMapping(path)).toThrow(/占用/);
    one.activation!.release();
    const db = new Database(join(path, 'workspace.sqlite'));
    try { db.exec("INSERT INTO workspace_guide VALUES (1,'skipped')"); } finally { db.close(); }
    expect(one.canActivate()).toBe(false);
    one.close();
    const two = openMapping(join(root,'copy'));
    two.close();
    copyFileSync(join(path,'workspace.sqlite'),join(root,'unregistered'));
    renameSync(join(root,'unregistered'),join(root,'copy','workspace.sqlite'));
    const replaced = openMapping(join(root,'copy'));
    try { expect(replaced.canActivate()).toBe(false); } finally { replaced.close(); }
  } finally {
    if (existsSync(path) && !one.activation?.closed) one.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it.each(['copy','gap','installed','journal','opened','active'])('空白启用 %s 阶段中断，确认成功前回原，已完成保留历史且不恢复任务', async phase => {
  const root = mkdtempSync(join(tmpdir(), 'activation-stage-'));
  const path = join(root, 'new');
  const backup = join(root, 'snapshot');
  const source = openMapping(join(root, 'source'));
  const when = new Date().toISOString();
  const original = openMapping(path);
  const control = original.activation!;
  try {
    const actor = source.access.authenticate(source.access.issue('human', ['*']));
    source.execute({ type: 'project.create', projectId: 'p', commandId: 'p', expected: null, payload: { name: '来源' } }, actor);
    source.execute({ type: 'thought.create', projectId: 'p', commandId: 'a', expected: null, payload: { id: 'a', title: 'a', text: 'a', x: 0, y: 0 } }, actor);
    const card = source.read({ type: 'project', projectId: 'p' }, actor).cards[0]!;
    source.execute({ type: 'body.edit', projectId: 'p', commandId: 'body', expected: card.body.versionId,
      payload: { id: 'a', blocks: [...card.body.blocks, {
        id: 'insert', type: 'imageTask', ticket: 'ticket1', name: '原图.png', mime: 'image/png',
        base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
        byteLength: 70, width: 320, height: 180, status: 'queued',
      }] } }, actor);
    new OrganizeStore(source.access.db).create('p', 'scope', {
      id: 'task', cardId: 'a', mode: 'simulate', model: null, candidateId: 'candidate', deadline: Date.now() + 60000,
      input: { cardId: 'a', thoughtVersionId: 't', bodyVersionId: 'b', title: null, omittedBlockCount: 0, blocks: [{ id: 'block', text: '研究' }] },
      state: 'running', createdAt: when, updatedAt: when, error: null, attempt: 1, output: null, outputAttempt: null,
      usage: null, applied: false, attempts: [{ number: 1, state: 'running', requestedAt: when, finishedAt: null, usage: null, output: null, error: null }],
    });
    await writeWorkspaceSnapshot(source.access.db, backup);
    const digest = hashFile(backup);
    const live = control.live;
    const prior = identity(live);
    control.exclusive();
    await original.close(true);
    if (phase === 'copy') expect(() => control.install(backup, 'mismatch', when)).toThrow(/不匹配/);
    else control.install(backup, digest, when);
    const stage = join(control.folder, readdirSync(control.folder).find(name => name.length === 36)!);
    if (phase === 'gap') renameSync(live, join(stage, 'target'));
    if (phase === 'journal') {
      const db = new Database(live);
      try {
        db.exec("BEGIN; UPDATE mapping_projects SET name='中断'");
        copyFileSync(live + '-journal', join(root, 'journal'));
        db.exec('ROLLBACK');
      } finally { db.close(); }
      renameSync(join(root, 'journal'), live + '-journal');
    }
    if (phase === 'opened' || phase === 'active') {
      const candidate = openDatabase(path, {}, control);
      if (phase === 'active') control.complete();
      await candidate.close(true);
    }
    control.close();
    const reopened = openMapping(path);
    try {
      const owner = reopened.access.authenticate(reopened.access.issue('human', ['*']));
      const active = phase === 'active';
      expect(reopened.activation?.active?.createdAt).toBe(active ? when : undefined);
      expect(reopened.activation?.recovered).toBe(!active);
      expect(identity(live) === prior).toBe(!active);
      if (active) expect(identity(join(stage,'original'))).toBe(prior);
      else expect(existsSync(stage)).toBe(false);
      expect(hashFile(backup)).toBe(digest);
      expect(reopened.read({ type: 'projects' }, owner)).toHaveLength(active ? 1 : 0);
      if (active) {
        expect(reopened.read({ type: 'project', projectId: 'p' }, owner).cards[0]!.body.blocks[1]).toMatchObject({ status: 'failed' });
        expect(new OrganizeStore(reopened.access.db).get('p','task')).toMatchObject({ state: 'interrupted', attempts: [{ state: 'interrupted' }] });
        expect(reopened.read({ type: 'history', projectId: 'p' }, owner).undo).toHaveLength(2);
      }
    } finally { reopened.close(); }
  } finally {
    source.close();
    if (!control.closed) control.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('切换记录无法发布时回收本次空暂存，保留冲突条目和原库', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'activation-record-'));
  const workspace = openMapping(directory);
  const control = workspace.activation!;
  try {
    control.exclusive();
    await workspace.close(true);
    const state = join(control.folder, 'state.json');
    renameSync(state, join(control.folder, 'prior'));
    mkdirSync(state);
    const entries = readdirSync(control.folder);
    const original = identity(control.live);
    expect(() => control.install(control.live, '', new Date().toISOString())).toThrow();
    expect(identity(control.live)).toBe(original);
    expect(readdirSync(control.folder)).toEqual(entries);
  } finally {
    control.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('受保护切回在移动原库后中断，重启仍保留上次启用批次、保护入口和可写的研究', async () => {
  const root = mkdtempSync(join(tmpdir(), 'switch-back-'));
  const path = join(root, 'work');
  const initial = openMapping(path);
  const control = initial.activation!;
  try {
    const snapshot = join(root, 'copy');
    await writeWorkspaceSnapshot(initial.access.db, snapshot);
    const digest = hashFile(snapshot);
    const when = new Date().toISOString();
    control.exclusive();
    await initial.close(true);
    const protection = '00000000-0000-4000-8000-000000000203';
    control.install(snapshot, digest, when, protection);
    const current = openDatabase(path, {}, control);
    control.complete();
    const generation = control.active!.generation;
    const owner = current.access.authenticate(current.access.issue('human', ['*']));
    current.execute({ type: 'project.create', projectId: 'p', commandId: 'p', expected: null, payload: { name: '当前' } }, owner);
    await current.close(true);
    control.install(snapshot, digest, when, protection);
    const stage = readdirSync(control.folder).find(name => name.length === 36 && name !== generation)!;
    renameSync(control.live, join(control.folder, stage, 'target'));
    control.close();
    const reopened = openMapping(path);
    try {
      expect(reopened.activation?.active).toMatchObject({ generation, createdAt: when, protection });
      expect(reopened.activation?.recovered).toBe(true);
      const actor = reopened.access.authenticate(reopened.access.issue('human', ['*']));
      expect(reopened.read({ type: 'projects' }, actor)).toMatchObject([{ name: '当前' }]);
      reopened.execute({ type: 'project.create', projectId: 'q', commandId: 'q', expected: null, payload: { name: '继续' } }, actor);
    } finally { reopened.close(); }
  } finally {
    if (!control.closed) control.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('保护暂存中断后只清理本次已登记文件，不碰替换、链接或额外条目', async () => {
  const root = mkdtempSync(join(tmpdir(), 'protection-stage-'));
  const path = join(root, 'work');
  const mapping = openMapping(path);
  const control = mapping.activation!;
  try {
    control.exclusive();
    const stage = control.protectionStage();
    const archive = join(stage, 'workspace.tar');
    const database = join(stage, 'workspace.sqlite');
    const manifest = join(stage, 'manifest.json');
    const extra = join(stage, 'unexpected');
    writeFileSync(extra, '未登记');
    renameSync(archive, join(root, 'moved'));
    symlinkSync(extra, archive);
    linkSync(database, join(root, 'linked'));
    renameSync(manifest, join(root, 'manifest'));
    writeFileSync(manifest, '替换文件');
    await mapping.close();
    const reopened = openMapping(path);
    try {
      expect(readdirSync(stage).sort()).toEqual(['manifest.json', 'unexpected', 'workspace.sqlite', 'workspace.tar']);
      expect(readFileSync(extra, 'utf8')).toBe('未登记');
      expect(readFileSync(manifest, 'utf8')).toBe('替换文件');
      expect(identity(database)).toBe(identity(join(root, 'linked')));
    } finally { reopened.close(); }
  } finally {
    if (!control.closed) await mapping.close();
    rmSync(root, { recursive: true, force: true });
  }
});
