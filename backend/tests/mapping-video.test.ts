import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import { closeCompactFixtures, compactFixture } from './compact-fixture.js';
import { verifyPackage } from '../src/mapping/package-verify.js';
import { openMapping } from '../src/mapping/storage.js';
import { checkWorkspaceRestore, writeWorkspaceSnapshot } from '../src/mapping/workspace-backup-snapshot.js';
import { readZip, writeZip } from '../src/mapping/zip-store.js';

afterEach(closeCompactFixtures);

it('视频创建的固定快照、内容与姿态版本、幂等回执和撤销均走 Mapping', () => {
  const { mapping, human, agent } = compactFixture();
  const projectId = 'p';
  const old = mapping.read({ type: 'map', projectId, view: 'index' }, human);
  const url = 'https://www.douyin.com/video/7492939551695375668?share_source=sample#t=1m15s&return=https://example.com/feed%23clip';
  const pose = { x: 23, y: -4, width: 272, height: 172 };
  const command = { commandId: 'create-video', projectId, type: 'video.create', expected: null, payload: { id: 'video', url, pose } };
  const receipt = mapping.execute(command, human);
  const read = () => mapping.read({ type: 'project', projectId }, human);
  const video = read().videos![0]!;
  expect(video.content).toEqual({
    originalUrl: url, site: '抖音', contentId: '7492939551695375668', part: null, startSeconds: 75, title: null, coverAssetId: null,
  });
  expect(video.item.pose).toEqual(pose);
  expect(receipt.changedIds).toEqual([video.id, video.item.id]);
  expect(receipt.videoVersions).toEqual({ video: video.versionId, pose: video.item.versionId });
  expect(mapping.execute(command, human)).toEqual(receipt);
  expect(read().videos).toEqual([video]);
  expect(read().cards).toEqual([]);
  expect(() => mapping.execute({ ...command, payload: { ...command.payload, url: url + '&updated=1' } }, human))
    .toThrow(expect.objectContaining({ code: 'IDEMPOTENCY_MISMATCH' }));
  expect(() => mapping.execute({ ...command, commandId: 'unsafe-url', payload: { ...command.payload, url: 'file:///video' } }, human))
    .toThrow();
  expect(() => mapping.execute(command, agent)).toThrow();
  expect(mapping.read({ type: 'map', projectId, view: 'video-index', snapshot: old.snapshot }, human).items).toEqual([]);
  expect(mapping.read({ type: 'map', projectId, view: 'video-index' }, human).items).toEqual([video]);
  expect(mapping.read({ type: 'version', projectId, domain: 'video', id: video.id, versionId: video.versionId }, human))
    .toEqual({ id: video.id, versionId: video.versionId, content: video.content });
  expect(mapping.read({ type: 'version', projectId, domain: 'pose', id: video.item.id, versionId: video.item.versionId }, human)).toEqual(video.item);

  expect(mapping.read({ type: 'history', projectId }, human).undo.map(action => action.label)).toEqual(['video.create']);
  const undone = mapping.execute({ commandId: 'undo', projectId, type: 'history.undo', expected: receipt.revision, payload: {} }, human);
  expect(undone.deletedIds).toEqual([video.id, video.item.id]);
  expect(read().videos).toEqual([]);
  expect(() => mapping.execute({ ...command, commandId: 'reuse-video-id' }, human)).toThrow(expect.objectContaining({ code: 'ID_CONFLICT' }));
  mapping.execute({ commandId: 'redo', projectId, type: 'history.redo', expected: undone.revision, payload: {} }, human);
  const restored = read().videos![0]!;
  expect(restored).toMatchObject({ id: video.id, item: { id: video.item.id, pose }, content: video.content });
  expect(restored.versionId).not.toBe(video.versionId);
  expect(restored.item.versionId).not.toBe(video.item.versionId);
});

it.each([
  'https://youtu.be/M7lc1UVf-VE?t=75<https://youtu.be/dQw4w9WgXcQ>',
  'https://youtu.be/M7lc1UVf-VE?t=75|https://youtu.be/dQw4w9WgXcQ',
  'https://youtu.be/M7lc1UVf-VE?t=75&q=%GG',
  'https://youtu.be/M7lc1UVf-VE#t=75#https://youtu.be/dQw4w9WgXcQ',
  'https://youtu.be/M7lc1UVf-VE?t=75\u0085https://youtu.be/dQw4w9WgXcQ',
])('拒绝非法直链且不写入项目或历史 %s', url => {
  const { mapping, human } = compactFixture();
  const projectId = 'p';
  const read = () => mapping.read({ type: 'project', projectId }, human);
  const history = () => mapping.read({ type: 'history', projectId }, human);
  const before = read();
  const beforeHistory = history();
  const command = { type: 'video.create', commandId: 'create-video', projectId, expected: null,
    payload: { id: 'video', url, pose: { x: 60, y: 70, width: 272, height: 172 } } };
  expect(() => mapping.execute(command, human)).toThrow(expect.objectContaining({
    issues: [expect.objectContaining({ path: ['payload', 'url'] })],
  }));
  expect(read()).toEqual(before);
  expect(history()).toEqual(beforeHistory);
});

it('v2 兼容双缺省旧包并拒绝损坏的视频集合、共享摆放身份和版本闭合', () => {
  const { mapping, human, create } = compactFixture();
  const projectId = 'p';
  create('card');
  const entry = 'forkwise-project.json';
  const exported = () => mapping.fullPackage(projectId, human, '2026-11-29T07:00:00Z');
  const change = (bytes: Buffer, update: (map: any) => void) => {
    const entries = readZip(bytes);
    const manifest = JSON.parse(entries.get(entry)!.toString('utf8'));
    update(manifest.mapping);
    entries.set(entry, Buffer.from(JSON.stringify(manifest)));
    return writeZip([...entries].map(([name, data]) => ({ name, data })));
  };
  const empty = exported();
  expect(verifyPackage(change(empty, map => {
    delete map.videos;
    delete map.stored.videos;
  }))).toEqual([]);
  for (const update of [
    (map: any) => { delete map.videos; },
    (map: any) => { delete map.stored.videos; },
    (map: any) => { map.videos = null; map.stored.videos = null; },
  ]) {
    expect(verifyPackage(change(empty, update))).toContainEqual(expect.objectContaining({
      code: 'STORED_MISMATCH', path: 'mapping.stored.videos',
    }));
  }

  const created = mapping.execute({ commandId: 'create-video', projectId, type: 'video.create', expected: null,
    payload: { id: 'video', url: 'https://youtu.be/dQw4w9WgXcQ?t=42', pose: { x: 60, y: 70, width: 272, height: 172 } } }, human);
  const bytes = exported();
  expect(verifyPackage(bytes)).toEqual([]);
  for (const evidence of ['versions', 'history', 'videoChange', 'videoVersions']) {
    const missingCollections = change(bytes, map => {
      delete map.videos;
      delete map.stored.videos;
      map.stack = map.stack.filter((item: { kind: string }) => item.kind !== 'video');
      if (evidence !== 'versions') {
        map.versions = map.versions.filter((row: { domain: string }) => row.domain !== 'video');
        map.stored.versions = map.stored.versions.filter((row: { domain: string }) => row.domain !== 'video');
      }
      if (evidence !== 'history') map.history = { undo: [], redo: [] };
      for (const { receipt } of map.changes) {
        if (evidence !== 'videoChange') delete receipt.videoChange;
        if (evidence !== 'videoVersions') delete receipt.videoVersions;
      }
    });
    expect(verifyPackage(missingCollections)).toContainEqual(expect.objectContaining({
      code: 'STORED_MISMATCH', path: 'mapping.stored.videos',
    }));
  }
  const undone = mapping.execute({ commandId: 'undo-video', projectId, type: 'history.undo', expected: created.revision, payload: {} }, human);
  expect(undone.historyTarget).toMatchObject({ id: 'video', label: 'video.create' });
  const undonePackage = exported();
  expect(verifyPackage(undonePackage)).toEqual([]);
  expect(verifyPackage(change(undonePackage, map => {
    delete map.videos;
    delete map.stored.videos;
    map.history = { undo: [], redo: [] };
    map.versions = map.versions.filter((row: { domain: string }) => row.domain !== 'video');
    map.stored.versions = map.stored.versions.filter((row: { domain: string }) => row.domain !== 'video');
    for (const { receipt } of map.changes) {
      delete receipt.videoChange;
      delete receipt.videoVersions;
    }
    expect(map.changes.find(({ revision }: { revision: number }) => revision === undone.revision).receipt.historyTarget)
      .toEqual(undone.historyTarget);
  }))).toContainEqual(expect.objectContaining({ code: 'STORED_MISMATCH', path: 'mapping.stored.videos' }));

  const editVideo = (map: any, update: (video: any) => void) => {
    update(map.videos[0]);
    map.stored.videos[0].json = JSON.stringify(map.videos[0]);
  };
  expect(verifyPackage(change(bytes, map => {
    editVideo(map, video => { video.item.id = map.cards[0].item.id; });
  }))).toContainEqual(expect.objectContaining({ code: 'DUPLICATE_ID', path: 'mapping.videos[0].item.id' }));
  expect(verifyPackage(change(bytes, map => {
    editVideo(map, video => { delete video.item.createdOrder; });
  }))).toContainEqual(expect.objectContaining({ code: 'RECORD_FIELD', path: 'mapping.videos[0].item.createdOrder' }));
  expect(verifyPackage(change(bytes, map => {
    editVideo(map, video => { video.content.startSeconds = 12; });
  }))).toContainEqual(expect.objectContaining({ code: 'VERSION_FIELD', path: 'mapping.videos[0].content' }));
  expect(verifyPackage(change(bytes, map => {
    editVideo(map, video => { video.item.pose.x = 800; });
  }))).toContainEqual(expect.objectContaining({ code: 'VERSION_FIELD', path: 'mapping.videos[0].item' }));
  expect(verifyPackage(change(bytes, map => {
    const version = map.versions.findIndex((row: { domain: string }) => row.domain === 'video');
    map.versions.splice(version, 1);
    map.stored.versions.splice(version, 1);
  }))).toContainEqual(expect.objectContaining({ code: 'VERSION_MISSING', path: 'mapping.videos[0].versionId' }));
});

it('旧工作台备份可重开，新备份校验视频表以及当前内容和摆放版本', async () => {
  const { directory, create, mapping, human } = compactFixture();
  create('older-card');
  const restoredDirectory = join(directory, 'restore-fixture');
  mkdirSync(restoredDirectory, { mode: 0o700 });
  const path = join(restoredDirectory, 'workspace.sqlite');
  const source = new Database(join(directory, 'workspace.sqlite'), { readonly: true, fileMustExist: true });
  try {
    await writeWorkspaceSnapshot(source, path);
    const legacy = new Database(path, { fileMustExist: true });
    try {
      legacy.exec('DROP TABLE mapping_video_ids');
      expect(() => checkWorkspaceRestore(source, path)).toThrow(expect.objectContaining({ code: 'BACKUP_DATABASE_FORMAT' }));
      legacy.exec('DROP TABLE mapping_videos');
    } finally {
      legacy.close();
    }
    expect(() => checkWorkspaceRestore(source, path)).not.toThrow();
    const inventedHistory = new Database(path, { fileMustExist: true });
    try {
      const previous = inventedHistory.prepare("SELECT value FROM mapping_history WHERE project_id='p'").pluck().get() as string;
      const replace = inventedHistory.prepare("UPDATE mapping_history SET value=? WHERE project_id='p'");
      for (const marker of [{ label: 'video.create' }, { videoChange: { before: null, after: { id: 'video' } } }]) {
        replace.run(JSON.stringify({ undo: [], redo: [{ ...marker, session: '' }] }));
        expect(() => checkWorkspaceRestore(source, path)).toThrow(expect.objectContaining({
          code: 'BACKUP_DATABASE_INTEGRITY', message: expect.stringContaining('历史'),
        }));
      }
      replace.run(previous);
    } finally { inventedHistory.close(); }
    const restored = openMapping(restoredDirectory);
    try {
      const actor = restored.access.authenticate(restored.access.issue('human', ['*']));
      const state = restored.read({ type: 'project', projectId: 'p' }, actor);
      expect(state.cards.map(card => card.id)).toEqual(['older-card']);
      expect(state.videos).toEqual([]);
    } finally {
      restored.close();
    }

    mapping.execute({ commandId: 'video', projectId: 'p', type: 'video.create', expected: null,
      payload: { id: 'video', url: 'https://youtu.be/dQw4w9WgXcQ', pose: { x: 50, y: 50, width: 272, height: 172 } } }, human);
    const corruptPath = join(directory, 'corrupt-snapshot.sqlite');
    await writeWorkspaceSnapshot(source, corruptPath);
    expect(() => checkWorkspaceRestore(source, corruptPath)).not.toThrow();

    const video = mapping.read({ type: 'project', projectId: 'p' }, human).videos![0]!;
    const corrupt = new Database(corruptPath, { fileMustExist: true });
    try {
      const update = corrupt.prepare('UPDATE mapping_videos SET value=? WHERE id=?');
      const rejected = (path: string) => expect(() => checkWorkspaceRestore(source, corruptPath)).toThrow(
        expect.objectContaining({ code: 'BACKUP_DATABASE_INTEGRITY', message: expect.stringContaining(path) }),
      );
      update.run(JSON.stringify({ ...video, versionId: 'missing-video-version' }), video.id);
      rejected('mapping.videos[0].versionId');
      update.run(JSON.stringify({ ...video, content: { ...video.content, originalUrl: video.content.originalUrl + '?t=15' } }), video.id);
      rejected('mapping.videos[0].content');
      update.run(JSON.stringify({ ...video, item: { ...video.item, versionId: 'missing-pose-version' } }), video.id);
      rejected('mapping.videos[0].item');
      update.run(JSON.stringify({ ...video, item: { ...video.item, pose: { ...video.item.pose, x: 782 } } }), video.id);
      rejected('mapping.videos[0].item');
      corrupt.exec('DROP TABLE mapping_videos; DROP TABLE mapping_video_ids');
    } finally { corrupt.close(); }
    expect(() => checkWorkspaceRestore(source, corruptPath)).toThrow(expect.objectContaining({ code: 'BACKUP_DATABASE_INTEGRITY' }));
    expect(mapping.read({ type: 'project', projectId: 'p' }, human).videos).toEqual([video]);
  } finally {
    source.close();
  }
});


it('备份核对可执行视频历史的形状、版本和身份，保留重做与隔离导入', async () => {
  const { directory, mapping, human } = compactFixture();
  const pose = { x: 50, y: 50, width: 272, height: 172 };
  mapping.execute({ commandId: 'create-other-video', projectId: 'p', type: 'video.create', expected: null,
    payload: { id: 'other', url: 'https://youtu.be/M7lc1UVf-VE', pose } }, human);
  const created = mapping.execute({ commandId: 'create-video', projectId: 'p', type: 'video.create', expected: null,
    payload: { id: 'video', url: 'https://youtu.be/dQw4w9WgXcQ?t=42', pose } }, human);
  const [other, video] = mapping.read({ type: 'project', projectId: 'p' }, human).videos!;
  const undone = mapping.execute({ commandId: 'undo', projectId: 'p', type: 'history.undo', expected: created.revision, payload: {} }, human);
  expect(mapping.read({ type: 'project', projectId: 'p' }, human).videos).toEqual([other]);
  expect(mapping.read({ type: 'history', projectId: 'p' }, human).redo).toHaveLength(1);
  const source = new Database(join(directory, 'workspace.sqlite'), { readonly: true, fileMustExist: true });
  try {
    const restoreDirectory = join(directory, 'restored-undone-video');
    mkdirSync(restoreDirectory, { mode: 0o700 });
    const restoredPath = join(restoreDirectory, 'workspace.sqlite');
    await writeWorkspaceSnapshot(source, restoredPath);
    expect(() => checkWorkspaceRestore(source, restoredPath)).not.toThrow();
    const restored = openMapping(restoreDirectory);
    try {
      const actor = restored.access.authenticate(restored.access.issue('human', ['*']));
      expect(restored.read({ type: 'project', projectId: 'p' }, actor).videos).toEqual([other]);
      restored.execute({ commandId: 'redo-after-reopen', projectId: 'p', type: 'history.redo', expected: undone.revision, payload: {} }, actor);
      expect(restored.read({ type: 'project', projectId: 'p' }, actor).videos).toMatchObject([other, {
        id: video!.id, content: video!.content, item: { id: video!.item.id, pose: video!.item.pose },
      }]);
    } finally { restored.close(); }

    const path = join(directory, 'corrupt-undone-video.sqlite');
    await writeWorkspaceSnapshot(source, path);
    const damaged = new Database(path, { fileMustExist: true });
    const rejectsHistory = () => expect(() => checkWorkspaceRestore(source, path)).toThrow(expect.objectContaining({
      code: 'BACKUP_DATABASE_INTEGRITY', message: expect.stringContaining('历史'),
    }));
    try {
      const history = damaged.prepare("SELECT value FROM mapping_history WHERE project_id='p'").pluck().get() as string;
      const update = damaged.prepare("UPDATE mapping_history SET value=? WHERE project_id='p'");
      const composite = JSON.parse(history);
      composite.undo[0].groupChanges = [];
      update.run(JSON.stringify(composite));
      rejectsHistory();

      const outerRecord = JSON.parse(history);
      outerRecord.undo[0].after = other;
      update.run(JSON.stringify(outerRecord));
      rejectsHistory();

      for (const edit of [
        (after: Record<string, unknown>) => { delete after.content; },
        (after: Record<string, unknown>) => { after.versionId = 'missing-historical-version'; },
        (after: Record<string, unknown>) => { after.item = { ...video!.item, pose: { ...video!.item.pose, x: 900 } }; },
      ]) {
        const snapshot = JSON.parse(history);
        edit(snapshot.redo[0].videoChange.after);
        update.run(JSON.stringify(snapshot));
        rejectsHistory();
      }
      const snapshot = JSON.parse(history);
      snapshot.redo[0].videoChange.before = other;
      update.run(JSON.stringify(snapshot));
      rejectsHistory();
      for (const record of [other, { ...video!, item: other!.item }]) {
        const substituted = JSON.parse(history);
        substituted.redo[0].videoChange.after = record;
        update.run(JSON.stringify(substituted));
        rejectsHistory();
      }
      update.run(history);
      damaged.prepare('DELETE FROM mapping_video_ids WHERE id=? AND project_id=?').run('video', 'p');
      rejectsHistory();
    } finally { damaged.close(); }

    mapping.execute({ commandId: 'undo-other-video', projectId: 'p', type: 'history.undo', expected: undone.revision, payload: {} }, human);
    const bytes = mapping.fullPackage('p', human, '2026-11-29T07:00:00Z');
    mapping.execute({ commandId: 'import', projectId: 'copy', type: 'project.import', expected: null,
      payload: { name: '旧视频历史归档', base64: bytes.toString('base64') } }, human);
    expect(mapping.read({ type: 'history', projectId: 'copy' }, human)).toMatchObject({ undo: [], redo: [] });
    expect(source.prepare("SELECT COUNT(*) FROM mapping_video_ids WHERE project_id='copy'").pluck().get()).toBe(0);
    expect(source.prepare("SELECT COUNT(*) FROM mapping_versions WHERE project_id='copy' AND domain='video'").pluck().get()).toBe(2);
    const imported = join(directory, 'imported-video-archive.sqlite');
    await writeWorkspaceSnapshot(source, imported);
    expect(() => checkWorkspaceRestore(source, imported)).not.toThrow();
  } finally { source.close(); }
});

it('工作台备份缺少视频表时，真实撤销回执能识别新版备份', async () => {
  const { directory, mapping, human } = compactFixture();
  const created = mapping.execute({ commandId: 'create-video', projectId: 'p', type: 'video.create', expected: null,
    payload: { id: 'video', url: 'https://youtu.be/dQw4w9WgXcQ?t=42', pose: { x: 50, y: 50, width: 272, height: 172 } } }, human);
  mapping.execute({ commandId: 'undo', projectId: 'p', type: 'history.undo', expected: created.revision, payload: {} }, human);
  const source = new Database(join(directory, 'workspace.sqlite'), { readonly: true, fileMustExist: true });
  try {
    const path = join(directory, 'corrupt-video-tables.sqlite');
    await writeWorkspaceSnapshot(source, path);
    const damaged = new Database(path, { fileMustExist: true });
    try {
      // Keep the original schema except for the two video tables.
      const deleteGuard = damaged.prepare("SELECT sql FROM sqlite_schema WHERE name='mapping_versions_no_delete'").pluck().get() as string;
      damaged.exec("DROP TABLE mapping_videos; DROP TABLE mapping_video_ids; DELETE FROM mapping_history");
      damaged.exec("DROP TRIGGER mapping_versions_no_delete; DELETE FROM mapping_versions WHERE domain='video'");
      damaged.exec(deleteGuard);
      // A real undo leaves a video history target in both live receipt tables.
      for (const table of ['mapping_changes', 'mapping_receipts']) {
        damaged.exec(`UPDATE ${table} SET receipt=json_remove(receipt, '$.videoChange', '$.videoVersions')`);
        const target = damaged.prepare(`SELECT json_extract(receipt, '$.historyTarget.label') FROM ${table} WHERE json_extract(receipt, '$.commandId')='undo'`).pluck().get();
        expect(target).toBe('video.create');
      }
      expect(() => checkWorkspaceRestore(source, path)).toThrow(expect.objectContaining({ code: 'BACKUP_DATABASE_INTEGRITY' }));
      damaged.exec('DELETE FROM mapping_changes');
      expect(() => checkWorkspaceRestore(source, path)).toThrow(expect.objectContaining({ code: 'BACKUP_DATABASE_INTEGRITY' }));
    } finally { damaged.close(); }
  } finally { source.close(); }
});
