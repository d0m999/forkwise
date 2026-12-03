import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import { closeCompactFixtures, compactFixture } from './compact-fixture.js';
import { verifyPackage } from '../src/mapping/package-verify.js';
import { openMapping } from '../src/mapping/storage.js';
import { checkWorkspaceRestore, writeWorkspaceSnapshot } from '../src/mapping/workspace-backup-snapshot.js';
import { readZip, writeZip } from '../src/mapping/zip-store.js';
import { captureOptionalContainerEndpoints } from '../src/mapping/container-endpoints.js';
import { CanvasClipboardSchema } from '../src/mapping/snapshot-contracts.js';
import { cardExtension, extendVideoPackage, videoExtension, videoPoseExtension } from './video-package-fixture.js';

afterEach(closeCompactFixtures);

it('视频创建的固定快照、内容与姿态版本、幂等回执和撤销均走 Mapping', () => {
  const { mapping, human, agent } = compactFixture();
  const projectId = 'p';
  const old = mapping.read({ type: 'map', projectId, view: 'index' }, human);
  const url = 'https://www.bilibili.com/en/video/av7492939551695375668/?p=2&share_source=sample!#t=1m15s&return=https://example.com/feed%23clip';
  const pose = { x: 23, y: -4, width: 272, height: 172 };
  const command = { commandId: 'create-video', projectId, type: 'video.create', expected: null, payload: { id: 'video', url, pose } };
  const receipt = mapping.execute(command, human);
  const read = () => mapping.read({ type: 'project', projectId }, human);
  const video = read().videos![0]!;
  expect(video.content).toEqual({
    originalUrl: url, site: '哔哩哔哩', contentId: 'av7492939551695375668', part: 2, startSeconds: 75, title: null, coverAssetId: null,
  });
  expect(video.item.pose).toEqual({ ...pose, autoFit: true });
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

it.each([
  'https://www.douyin.com/video/7492939551695375668',
  'https://www.xiaohongshu.com/explore/698c6fae000000001a021826',
  'https://b23.tv/not/a/shortlink',
  'https://example.org/video',
])('新建视频拒绝暂未支持的地址 %s，项目与历史保持原样', url => {
  const { mapping, human } = compactFixture();
  const projectId = 'p';
  const before = mapping.read({ type: 'project', projectId }, human);
  const history = mapping.read({ type: 'history', projectId }, human);
  expect(() => mapping.execute({ type: 'video.create', commandId: 'create-video', projectId, expected: null,
    payload: { id: 'video', url, pose: { x: 60, y: 70, width: 272, height: 172 } } }, human))
    .toThrow(expect.objectContaining({ code: 'VIDEO_LINK_UNSUPPORTED' }));
  expect(mapping.read({ type: 'project', projectId }, human)).toEqual(before);
  expect(mapping.read({ type: 'history', projectId }, human)).toEqual(history);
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
  const invalidManual = change(bytes, map => {
    map.videos[0].item.pose.manualSize = 'false';
    map.stored.videos[0].json = JSON.stringify(map.videos[0]);
  });
  expect(verifyPackage(invalidManual)).toContainEqual(expect.objectContaining({ path: 'mapping.videos[0].item.pose.manualSize' }));
  const source = mapping.read({ type: 'project', projectId }, human).videos![0]!;
  expect(CanvasClipboardSchema.safeParse({ kind: 'forkwise-canvas-snapshot', version: 1, connectors: [],
    objects: [{ sourceId: source.id, itemId: source.item.id, kind: 'video', stack: 0, content: source.content,
      pose: { ...source.item.pose, manualSize: 'false' } }] }).success).toBe(false);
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
      update.run(JSON.stringify({ ...video, item: { ...video.item, pose: { ...video.item.pose, manualSize: 'false' } } }), video.id);
      rejected('mapping.videos[0].item.pose.manualSize');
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

it('视频几何与混合叠放只写摆放版本，混合删选一次恢复视频、卡片和普通连线', () => {
  const { mapping, human, create } = compactFixture();
  const projectId = 'p';
  const read = () => mapping.read({ type: 'project', projectId }, human);
  const travel = (type: 'history.undo' | 'history.redo') => mapping.execute(
    { commandId: crypto.randomUUID(), projectId, type, expected: read().project.revision, payload: {} }, human);
  const pose = { x: 60, y: 70, width: 272, height: 172 };
  create('card');
  mapping.execute({ commandId: 'create-video', projectId, type: 'video.create', expected: null,
    payload: { id: 'video', url: 'https://youtu.be/dQw4w9WgXcQ?t=42', pose } }, human);
  const before = read(), card = before.cards[0]!, video = before.videos![0]!;
  const moved = mapping.execute({ type: 'canvas.move', commandId: 'move-both', projectId,
    expected: { [card.item.id]: card.item.versionId, [video.item.id]: video.item.versionId },
    payload: { targets: [
      { kind: 'card', id: card.id, itemId: card.item.id, x: 90, y: 80 },
      { kind: 'video', id: video.id, itemId: video.item.id, x: 180, y: 165 },
    ] } }, human);
  const movedVideo = read().videos![0]!;
  expect(moved.itemPoseVersions?.[video.item.id]).toBe(movedVideo.item.versionId);
  expect(movedVideo.versionId).toBe(video.versionId);
  const delta = mapping.observe({ projectId, afterRevision: before.project.revision }, human).changes[0]!;
  expect(delta.domains).toEqual(expect.arrayContaining([{ domain: 'pose', id: video.item.id }, { domain: 'pose', id: card.item.id }]));
  expect(delta.domains).not.toContainEqual({ domain: 'video', id: video.id });
  travel('history.undo');
  expect(read().cards[0]!.item.pose).toEqual(card.item.pose);
  expect(read().videos![0]).toMatchObject({ versionId: video.versionId, item: { id: video.item.id, pose } });
  travel('history.redo');
  expect(read().videos![0]!.item.pose).toEqual(movedVideo.item.pose);

  const resized = { ...movedVideo.item.pose, width: 408, height: 241 };
  mapping.execute({ type: 'video.resize', commandId: 'resize', projectId,
    expected: read().videos![0]!.item.versionId, payload: { id: video.id, pose: resized } }, human);
  travel('history.undo');
  expect(read().videos![0]!.item.pose).toEqual(movedVideo.item.pose);
  travel('history.redo');
  const ready = read(), readyVideo = ready.videos![0]!, readyCard = ready.cards[0]!;
  expect(readyVideo).toMatchObject({ versionId: video.versionId, item: { id: video.item.id, pose: resized } });
  mapping.execute({ type: 'canvas.layer', commandId: 'place-behind', projectId,
    expected: { [card.item.id]: readyCard.item.versionId, [video.item.id]: readyVideo.item.versionId },
    payload: { itemIds: [video.item.id], operation: 'back' } }, human);
  expect(read().videos![0]!.item.createdOrder).toBeLessThan(read().cards[0]!.item.createdOrder!);
  travel('history.undo');
  expect(read().videos![0]!.item.createdOrder).toBeGreaterThan(read().cards[0]!.item.createdOrder!);
  travel('history.redo');
  const line = { id: 'video-card', path: 'straight', start: { kind: 'bound', itemId: video.item.id, side: 'left' },
    end: { kind: 'bound', itemId: card.item.id, side: 'right' } };
  mapping.execute({ type: 'connector.create', commandId: 'connect', projectId, expected: null, payload: line }, human);
  const live = read(), connected = live.connectors![0]!, placed = live.videos![0]!, selected = live.cards[0]!;
  expect(verifyPackage(mapping.fullPackage(projectId, human, '2026-11-29T08:00:00Z'))).toEqual([]);

  const deletion = mapping.execute({ type: 'canvas.delete-selection', commandId: 'delete-both', projectId,
    expected: { groups: {}, containment: { [selected.item.id]: null, [placed.item.id]: null }, connectors: { [line.id]: connected.versionId },
      items: {
        [placed.item.id]: { kind: 'video', video: placed.versionId, pose: placed.item.versionId },
        [selected.item.id]: { kind: 'card', thought: selected.versionId, body: selected.body.versionId, pose: selected.item.versionId,
          appearance: selected.appearance?.versionId ?? null, cardTags: selected.cardTags?.versionId ?? null },
      } },
    payload: { groupIds: [], directItemIds: [selected.item.id, placed.item.id] } }, human);
  expect(deletion.deletedIds).toEqual(expect.arrayContaining([video.id, video.item.id, connected.id, card.id, card.item.id]));
  expect(read()).toMatchObject({ videos: [], cards: [], connectors: [] });
  travel('history.undo');
  const restored = read();
  expect(restored.videos![0]).toMatchObject({ id: video.id, content: video.content, item: { id: video.item.id, pose: resized, createdOrder: placed.item.createdOrder } });
  expect(restored.cards[0]).toMatchObject({ id: card.id, item: { id: card.item.id, pose: selected.item.pose } });
  expect(restored.connectors![0]).toMatchObject(line);
  travel('history.redo');
  expect(read()).toMatchObject({ videos: [], cards: [], connectors: [] });
});

it('复制视频需本人授权，备份可重放批量视频历史并拒绝损坏的姿态快照', async () => {
  const { directory, mapping, human } = compactFixture();
  const agent = mapping.access.authenticate(mapping.access.issue('agent', ['p'], undefined, undefined, ['p']));
  const projectId = 'p', pose = { x: 50, y: 50, width: 272, height: 172 };
  const read = () => mapping.read({ type: 'project', projectId }, human);
  mapping.execute({ type: 'video.create', commandId: 'create', projectId, expected: null,
    payload: { id: 'video', url: 'https://www.bilibili.com/video/BV1xx411c7mD/?p=3&t=75', pose } }, human);
  const video = read().videos![0]!;
  const duplicate = { type: 'canvas.duplicate', commandId: 'duplicate', projectId,
    expected: { cards: {}, texts: {}, shapes: {}, images: {}, strokes: {}, connectors: {}, anchors: {},
      videos: { [video.id]: { content: video.versionId, pose: video.item.versionId } } },
    payload: { objects: [{ kind: 'video', id: video.id, copyId: 'copy' }], connectors: [] } };
  const paste = { type: 'canvas.paste', commandId: 'paste', projectId, expected: null,
    payload: { objects: [{ kind: 'video', copyId: 'pasted', stack: 1, content: video.content, pose }],
      translation: { x: 90, y: 100 }, connectors: [] } };
  for (const command of [duplicate, paste]) expect(() => mapping.execute(command, agent)).toThrow(expect.objectContaining({ code: 'HUMAN_REQUIRED' }));
  expect(read().videos).toEqual([video]);
  mapping.execute(duplicate, human);
  mapping.execute(paste, human);
  const [original, copied, pasted] = read().videos!;
  expect(new Set([original!.item.id, copied!.item.id, pasted!.item.id]).size).toBe(3);
  expect(copied).toMatchObject({ id: 'copy', content: video.content });
  expect(pasted).toMatchObject({ id: 'pasted', content: video.content, item: { pose: { ...pose, x: 140, y: 150 } } });
  mapping.execute({ type: 'video.resize', commandId: 'resize', projectId, expected: copied!.item.versionId,
    payload: { id: copied!.id, pose: { ...copied!.item.pose, width: 408, height: 241 } } }, human);
  const sourceDb = new Database(join(directory, 'workspace.sqlite'), { readonly: true, fileMustExist: true });
  const destination = join(directory, 'restored-videos');
  mkdirSync(destination, { mode: 0o700 });
  const path = join(destination, 'workspace.sqlite');
  try {
    await writeWorkspaceSnapshot(sourceDb, path);
    expect(() => checkWorkspaceRestore(sourceDb, path)).not.toThrow();
    const corruptPath = join(directory, 'corrupt-video-history.sqlite');
    await writeWorkspaceSnapshot(sourceDb, corruptPath);
    const db = new Database(corruptPath, { fileMustExist: true });
    try {
      const readStack = db.prepare('SELECT value FROM mapping_history WHERE project_id=?').pluck();
      const writeStack = db.prepare('UPDATE mapping_history SET value=? WHERE project_id=?');
      const original = String(readStack.get(projectId));
      for (const extras of [
        { cut: { cutId: 'missing-cut', state: 'eligible', revision: 0 } },
        { frameChanges: [{ before: null, after: { id: 'invented-frame' } }] },
        { assetChanges: [] },
      ]) {
        const stack = JSON.parse(original);
        Object.assign(stack.undo.at(-1), extras);
        writeStack.run(JSON.stringify(stack), projectId);
        expect(() => checkWorkspaceRestore(sourceDb, corruptPath)).toThrow(expect.objectContaining({
          code: 'BACKUP_DATABASE_INTEGRITY', message: expect.stringContaining('历史'),
        }));
      }
      const stack = JSON.parse(original);
      stack.undo.at(-1).videoChanges[0].before.item.pose.x += 50;
      writeStack.run(JSON.stringify(stack), projectId);
    } finally { db.close(); }
    expect(() => checkWorkspaceRestore(sourceDb, corruptPath)).toThrow(expect.objectContaining({
      code: 'BACKUP_DATABASE_INTEGRITY', message: expect.stringContaining('videoChanges[0].before.item'),
    }));
    const restored = openMapping(destination);
    try {
      const actor = restored.access.authenticate(restored.access.issue('human', ['*']));
      const height = () => restored.read({ type: 'project', projectId }, actor).videos![1]!.item.pose.height;
      expect(height()).toBe(241);
      for (const [type, expected] of [['history.undo', 172], ['history.redo', 241]] as const) {
        const { revision } = restored.read({ type: 'project', projectId }, actor).project;
        restored.execute({ type, commandId: crypto.randomUUID(), projectId, expected: revision, payload: {} }, actor);
        expect(height()).toBe(expected);
      }
    } finally { restored.close(); }
  } finally { sourceDb.close(); }
});

it('复制选中连线时把未选视频端点冻结为世界坐标，复制两个端点时重绑副本', () => {
  const { mapping, human, create } = compactFixture();
  const projectId = 'p', pose = { x: 540, y: 210, width: 272, height: 172 };
  const read = () => mapping.read({ type: 'project', projectId }, human);
  create('card');
  mapping.execute({ type: 'video.create', commandId: 'video', projectId, expected: null,
    payload: { id: 'video', url: 'https://youtu.be/dQw4w9WgXcQ?t=42', pose } }, human);
  const state = read(), card = state.cards[0]!, video = state.videos![0]!;
  const start = { kind: 'bound', itemId: card.item.id, side: 'right' };
  const end = { kind: 'bound', itemId: video.item.id, side: 'left' };
  const lineCommand = { type: 'connector.create', commandId: 'line', projectId, expected: null,
    payload: { id: 'line', path: 'straight', start, end } };
  mapping.execute(lineCommand, human);
  const line = read().connectors![0]!;
  const base = { cards: { [card.id]: { thought: card.versionId, body: card.body.versionId, pose: card.item.versionId,
    appearance: null, cardTags: null } }, texts: {}, shapes: {}, images: {}, strokes: {}, connectors: { [line.id]: line.versionId } };
  mapping.execute({ type: 'canvas.duplicate', commandId: 'duplicate-card-line', projectId,
    expected: { ...base, anchors: { ['item:' + video.item.id]: video.item.versionId } },
    payload: { objects: [{ kind: 'card', id: card.id, copyId: 'card-mixed' }], connectors: [{ id: line.id, copyId: 'line-free' }] } }, human);
  const mixed = read(), cardCopy = mixed.cards.find(value => value.id === 'card-mixed')!;
  expect(mixed.connectors!.find(value => value.id === 'line-free')).toMatchObject({
    start: { ...start, itemId: cardCopy.item.id }, end: { kind: 'free', point: { x: pose.x + 24, y: pose.y + pose.height / 2 + 24 } },
  });
  mapping.execute({ type: 'canvas.duplicate', commandId: 'duplicate-both', projectId,
    expected: { ...base, videos: { [video.id]: { content: video.versionId, pose: video.item.versionId } }, anchors: {} },
    payload: { objects: [{ kind: 'card', id: card.id, copyId: 'new-card' }, { kind: 'video', id: video.id, copyId: 'new-video' }],
      connectors: [{ id: line.id, copyId: 'new-line' }] } }, human);
  const full = read();
  expect(full.connectors!.find(value => value.id === 'new-line')).toMatchObject({
    start: { ...start, itemId: full.cards.find(value => value.id === 'new-card')!.item.id },
    end: { ...end, itemId: full.videos!.find(value => value.id === 'new-video')!.item.id },
  });
  expect(full.connectors!.find(value => value.id === line.id)).toEqual(line);
  mapping.execute({ type: 'project.create', commandId: 'foreign-project', projectId: 'foreign', expected: null,
    payload: { name: '隔离项目' } }, human);
  expect(() => mapping.execute({ ...lineCommand, projectId: 'foreign', commandId: 'foreign-endpoint', payload: {
    ...lineCommand.payload, id: 'foreign-line', start: { kind: 'free', point: { x: 0, y: 0 } },
  } }, human)).toThrow(expect.objectContaining({ code: 'INVALID_ENDPOINT' }));
});

it('宽写委托不能直接或间接更改视频，原有无视频写入仍可用', () => {
  const { mapping, human, create } = compactFixture();
  const projectId = 'p';
  const agent = mapping.access.authenticate(mapping.access.issue('agent', [projectId], undefined, undefined, [projectId]));
  const read = () => mapping.read({ type: 'project', projectId }, human);
  const history = () => mapping.read({ type: 'history', projectId }, human);
  create('card');
  mapping.execute({ type: 'video.create', commandId: 'video', projectId, expected: null,
    payload: { id: 'video', url: 'https://youtu.be/dQw4w9WgXcQ?t=42',
      pose: { x: 70, y: 20, width: 272, height: 172 } } }, human);
  const { cards: [card], videos: [video] = [] } = read();
  const cardTarget = { kind: 'card', id: card!.id, itemId: card!.item.id, x: 15, y: 25 };
  mapping.execute({ type: 'canvas.move', commandId: 'agent-card-move', projectId,
    expected: { [card!.item.id]: card!.item.versionId }, payload: { targets: [cardTarget] } }, agent);
  const movedCard = read().cards[0]!;
  expect(movedCard.item.pose).toMatchObject({ x: 15, y: 25 });
  const videoTarget = { kind: 'video', id: video!.id, itemId: video!.item.id, x: 90, y: 40 };
  const poses = { [movedCard.item.id]: movedCard.item.versionId, [video!.item.id]: video!.item.versionId };
  mapping.execute({ type: 'connector.create', commandId: 'line', projectId, expected: null,
    payload: { id: 'line', path: 'straight', start: { kind: 'bound', itemId: video!.item.id, side: 'right' },
      end: { kind: 'bound', itemId: movedCard.item.id, side: 'left' } } }, human);
  const before = read(), beforeHistory = history();
  const containment = { [movedCard.item.id]: null, [video!.item.id]: null };
  const denied = [
    { type: 'canvas.move', payload: { targets: [{ ...cardTarget, x: 45 }, videoTarget] }, expected: poses },
    { type: 'canvas.move-selection', payload: { groupIds: [], directItemIds: Object.keys(poses), dx: 10, dy: 20 },
      expected: { groups: {}, containment, poses } },
    { type: 'canvas.layer', payload: { itemIds: [movedCard.item.id], operation: 'front' }, expected: poses },
    { type: 'canvas.delete-selection', payload: { groupIds: [], directItemIds: Object.keys(poses) },
      expected: { groups: {}, containment, connectors: { line: before.connectors![0]!.versionId }, items: {
        [video!.item.id]: { kind: 'video', video: video!.versionId, pose: video!.item.versionId },
        [movedCard.item.id]: { kind: 'card', thought: movedCard.versionId, body: movedCard.body.versionId,
          pose: movedCard.item.versionId, appearance: null, cardTags: null },
      } } },
  ];
  for (const [index, change] of denied.entries()) {
    expect(() => mapping.execute({ ...change, projectId, commandId: 'denied-' + index }, agent))
      .toThrow(expect.objectContaining({ code: 'HUMAN_REQUIRED' }));
    expect(read()).toEqual(before);
    expect(history()).toEqual(beforeHistory);
    expect(mapping.observe({ projectId, afterRevision: before.project.revision }, human).changes).toEqual([]);
  }
  // A video present in the workspace doesn't change permissions for old no-op commands.
  const noop = mapping.execute({ type: 'canvas.layer', commandId: 'agent-layer-noop', projectId, expected: poses,
    payload: { itemIds: [movedCard.item.id], operation: 'back' } }, agent);
  expect(noop.revision).toBe(before.project.revision);
});

it('视频的快照、备份与重放保留未知内容及同一动作中的分区、连线和库记录', async () => {
  const { mapping, directory, human } = compactFixture();
  const projectId = 'p';
  const read = () => mapping.read({ type: 'project', projectId }, human);
  const url = 'https://youtu.be/dQw4w9WgXcQ?t=42';
  const content = { originalUrl: url, site: 'YouTube', contentId: 'dQw4w9WgXcQ',
    part: null, startSeconds: 42, title: null, coverAssetId: null, vendorExtension: { notes: ['原始', 2], intact: true } };
  const pose = { x: 500, y: 100, width: 272, height: 172 };
  const clipboard = CanvasClipboardSchema.parse({ kind: 'forkwise-canvas-snapshot', version: 1, connectors: [],
    objects: [{ kind: 'video', sourceId: 'foreign-video', itemId: 'foreign-item', stack: 1, content, pose }] });
  const videoObject = clipboard.objects.find(value => value.kind === 'video')!;
  expect(videoObject.content).toEqual(content);
  mapping.execute({ type: 'canvas.paste', commandId: 'mixed-paste', projectId, expected: null, payload: {
    version: 2, roots: ['frame', 'video'], containment: [{ copyId: 'card', parentCopyId: 'frame' }], translation: { x: 0, y: 0 },
    objects: [
      { kind: 'video', copyId: 'video', stack: 1, content: videoObject.content, pose },
      { kind: 'frame', copyId: 'frame', stack: 2, name: '分区', background: null, pose: { x: 0, y: 0, width: 440, height: 340 } },
      { kind: 'card', copyId: 'card', stack: 3, title: '卡片', blocks: [{ id: 'text', type: 'text', text: 'Synthetic' }],
        pose: { x: 30, y: 50, width: 280, height: 160 }, appearance: null, tagIds: ['label'],
        attachments: [{ id: 'attachment', assetId: 'file', name: 'sample.txt' }] },
    ],
    library: { tags: [{ id: 'label', name: '标记', color: '#d9e7f1' }],
      assets: [{ id: 'file', name: 'sample.txt', kind: 'file', mime: 'text/plain', base64: Buffer.from('synthetic').toString('base64') }] },
    connectors: [{ copyId: 'line', path: 'straight', start: { kind: 'bound', copyId: 'frame', targetKind: 'frame', side: 'right' },
      end: { kind: 'bound', copyId: 'video', side: 'left' } }],
  } }, human);
  const before = read(), card = before.cards[0]!, video = before.videos![0]!, line = before.connectors![0]!, frame = before.frames![0]!;
  expect(video.content).toEqual(content);
  expect(before.tags).toHaveLength(1);
  const assetId = card.attachments!.items[0]!.assetId;
  const itemIds = [card.item.id, video.item.id];
  const membership = before.containment!.find(row => row.id === card.item.id)!;
  const travel = (type: 'history.undo' | 'history.redo') => mapping.execute(
    { type, commandId: crypto.randomUUID(), projectId, expected: read().project.revision, payload: {} }, human);
  mapping.execute({ type: 'canvas.move-selection', commandId: 'mixed-move', projectId,
    expected: { groups: {}, containment: { [card.item.id]: membership.versionId, [video.item.id]: null },
      poses: { [card.item.id]: card.item.versionId, [video.item.id]: video.item.versionId } },
    payload: { groupIds: [], directItemIds: itemIds, dx: 1000, dy: 0 } }, human);
  expect(read().containment!.find(row => row.id === card.item.id)?.parent).toBeNull();
  travel('history.undo');
  const ready = read();
  expect(ready.videos![0]!.item.pose).toEqual(pose);
  expect(ready.containment!.find(row => row.id === card.item.id)?.parent).toEqual(membership.parent);
  mapping.execute({ type: 'canvas.delete-selection', commandId: 'mixed-delete', projectId,
    expected: { groups: {}, frames: { [frame.id]: frame.versionId },
      containment: { [video.item.id]: null, [card.item.id]: ready.containment!.find(row => row.id === card.item.id)!.versionId },
      connectors: { [line.id]: line.versionId }, endpoints: captureOptionalContainerEndpoints(ready, [`frame:${frame.id}`]),
      items: { [video.item.id]: { kind: 'video', video: video.versionId, pose: ready.videos![0]!.item.versionId } } },
    payload: { groupIds: [], directItemIds: [video.item.id], frameIds: [frame.id] } }, human);
  expect(read()).toMatchObject({ videos: [], frames: [], connectors: [] });
  const db = new Database(join(directory, 'workspace.sqlite'), { readonly: true, fileMustExist: true });
  try {
    const path = join(directory, 'mixed-backup.sqlite');
    await writeWorkspaceSnapshot(db, path);
    expect(() => checkWorkspaceRestore(db, path)).not.toThrow();
  } finally { db.close(); }
  travel('history.undo');
  expect(read().videos![0]!.content).toEqual(content);
  expect(read().frames![0]).toMatchObject({ id: frame.id, pose: frame.pose });
  expect(read().connectors![0]).toMatchObject({ id: line.id, start: line.start, end: line.end });
  travel('history.undo');
  expect(read()).toMatchObject({ videos: [], frames: [], cards: [], connectors: [] });
  travel('history.redo');
  expect(read().videos![0]!.content).toEqual(content);
  expect(read().cards[0]!.attachments!.items[0]!.assetId).toBe(assetId);
});

it('混合卡片视频历史须有完整原摆放，备份拒绝坏记录并保留合法测量及媒体完成', async () => {
  const { mapping, directory, human, create } = compactFixture();
  const projectId = 'p';
  const run = (command: Record<string, unknown>) => mapping.execute({ commandId: crypto.randomUUID(), projectId, ...command }, human);
  const read = () => mapping.read({ type: 'project', projectId }, human);
  create('card');
  const base64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
  run({ type: 'asset.save', expected: null, payload: { id: 'photo', name: 'photo.png', mime: 'image/png', base64 } });
  run({ type: 'body.edit', expected: read().cards[0]!.body.versionId, payload: { id: 'card',
    blocks: [{ id: 'photo-task', type: 'imageTask', name: 'photo.png', mime: 'image/png', base64, byteLength: Buffer.from(base64, 'base64').length,
      width: 40, height: 20, ticket: 'finish-photo', status: 'queued' }, { id: 'neighbor', type: 'text', text: 'A' }] } });
  run({ type: 'video.create', expected: null, payload: { id: 'video', url: 'https://youtu.be/dQw4w9WgXcQ',
    pose: { x: 220, y: 210, width: 272, height: 172 } } });
  const { cards: [card], videos: [video] = [] } = read();
  const move = run({ type: 'canvas.move', expected: { [card!.item.id]: card!.item.versionId, [video!.item.id]: video!.item.versionId },
    payload: { targets: [
      { kind: 'card', id: card!.id, itemId: card!.item.id, x: 20, y: 30 },
      { kind: 'video', id: video!.id, itemId: video!.item.id, x: 280, y: 190 },
    ] } });
  const moved = read().cards[0]!;
  run({ type: 'card.layout', expected: { thought: moved.versionId, body: moved.body.versionId, pose: moved.item.versionId, appearance: null },
    payload: { id: moved.id, necessaryHeight: 74 } });
  run({ type: 'media.fail', expected: 'finish-photo', payload: { id: moved.id, blockId: 'photo-task', reason: '暂时失败' } });
  run({ type: 'media.retry', expected: 'finish-photo', payload: { id: moved.id, blockId: 'photo-task', ticket: 'retry-photo' } });
  run({ type: 'media.finish', expected: 'retry-photo', payload: { id: moved.id, blockId: 'photo-task', assetId: 'photo' } });
  const completed = read().cards[0]!.body;
  expect(completed.blocks[0]).toMatchObject({ type: 'image', assetId: 'photo' });
  run({ type: 'body.edit', expected: completed.versionId, payload: { id: moved.id,
    blocks: [{ ...completed.blocks[0] }, { id: 'neighbor', type: 'text', text: 'B' }] } });
  const neighborEdit = read().cards[0]!.body;
  const db = new Database(join(directory, 'workspace.sqlite'), { readonly: true, fileMustExist: true });
  try {
    const snapshot = (name: string) => {
      const folder = join(directory, name);
      mkdirSync(folder, { mode: 0o700 });
      return { folder, path: join(folder, 'workspace.sqlite') };
    };
    const good = snapshot('good-history'), bad = snapshot('bad-history');
    await writeWorkspaceSnapshot(db, good.path);
    await writeWorkspaceSnapshot(db, bad.path);
    const damaged = new Database(bad.path, { fileMustExist: true });
    try {
      const history = JSON.parse(String(damaged.prepare('SELECT value FROM mapping_history WHERE project_id=?').pluck().get(projectId)));
      const action = history.undo.find((entry: { id: string }) => entry.id === move.commandId);
      expect(action.id).toBe(move.commandId);
      expect(action.lastRevision).toBeGreaterThan(move.revision);
      expect(action.cardChanges[0].before.body.versionId).not.toBe(card!.body.versionId);
      const write = damaged.prepare('UPDATE mapping_history SET value=? WHERE project_id=?');
      const completedBody = action.cardChanges[0].before.body;
      for (const wrongBody of [card!.body, neighborEdit]) {
        action.cardChanges[0].before.body = wrongBody;
        write.run(JSON.stringify(history), projectId);
        expect(() => checkWorkspaceRestore(db, bad.path)).toThrow(expect.objectContaining({
          code: 'BACKUP_DATABASE_INTEGRITY', message: expect.stringContaining('cardChanges[0].before.body'),
        }));
      }
      action.cardChanges[0].before.body = completedBody;
      const videoChanges = action.videoChanges;
      delete action.videoChanges;
      write.run(JSON.stringify(history), projectId);
      expect(() => checkWorkspaceRestore(db, bad.path)).toThrow(expect.objectContaining({ code: 'BACKUP_DATABASE_INTEGRITY' }));
      action.videoChanges = videoChanges;
      const originalItem = structuredClone(action.cardChanges[0].before.item);
      action.cardChanges[0].before.item.pose.x += 10;
      write.run(JSON.stringify(history), projectId);
      expect(() => checkWorkspaceRestore(db, bad.path)).toThrow(expect.objectContaining({
        code: 'BACKUP_DATABASE_INTEGRITY', message: expect.stringContaining('cardChanges[0].before.item'),
      }));
      action.cardChanges[0].before.item = originalItem;
      delete action.cardChanges[0].before.item;
      write.run(JSON.stringify(history), projectId);
    } finally { damaged.close(); }
    expect(() => checkWorkspaceRestore(db, bad.path)).toThrow(expect.objectContaining({
      code: 'BACKUP_DATABASE_INTEGRITY', message: expect.stringContaining('cardChanges[0].before.item'),
    }));
    expect(() => checkWorkspaceRestore(db, good.path)).not.toThrow();
    for (const [folder, corrupt] of [[good.folder, false], [bad.folder, true]] as const) {
      const restored = openMapping(folder);
      try {
        const actor = restored.access.authenticate(restored.access.issue('human', ['*']));
        const state = () => restored.read({ type: 'project', projectId }, actor);
        const undo = () => restored.execute({ type: 'history.undo', commandId: crypto.randomUUID(), projectId,
          expected: state().project.revision, payload: {} }, actor);
        undo();
        const before = state();
        if (corrupt) {
          expect(undo).toThrow(expect.objectContaining({ code: 'HISTORY_CORRUPT' }));
          expect(state()).toEqual(before);
        } else {
          undo();
          expect(state().cards[0]!.item.pose).toMatchObject({ x: card!.item.pose.x, y: card!.item.pose.y });
          expect(state().cards[0]!.body.blocks).toEqual(completed.blocks);
          expect(state().videos![0]!.item.pose).toEqual(video!.item.pose);
        }
      } finally { restored.close(); }
    }
  } finally { db.close(); }
});

it.each([{ shortText: false }, { runs: 0 }])('视频扩展字段 %j 原样保留，几何历史用站点作标题并可备份往返', async extension => {
  const { mapping, directory, human, create } = compactFixture();
  const projectId = 'p';
  const run = (command: Record<string, unknown>) => mapping.execute({ commandId: crypto.randomUUID(), projectId, ...command }, human);
  const read = () => mapping.read({ type: 'project', projectId }, human);
  create('card');
  const content = { originalUrl: 'https://youtu.be/dQw4w9WgXcQ?t=42', site: 'YouTube', contentId: 'dQw4w9WgXcQ',
    part: null, startSeconds: 42, title: null, coverAssetId: null, ...extension };
  const pose = { x: 220, y: 210, width: 272, height: 172 };
  run({ type: 'canvas.paste', expected: null, payload: { translation: { x: 0, y: 0 }, connectors: [],
    objects: [{ kind: 'video', copyId: 'video', stack: 1, content, pose }] } });
  const video = () => read().videos![0]!;
  run({ type: 'canvas.move', expected: { [video().item.id]: video().item.versionId }, payload: { targets: [{
    kind: 'video', id: video().id, itemId: video().item.id, x: 250, y: 240,
  }] } });
  const moved = video();
  run({ type: 'video.resize', expected: moved.item.versionId,
    payload: { id: moved.id, pose: { ...moved.item.pose, width: 408, height: 241 } } });
  const resized = video(), card = read().cards[0]!;
  run({ type: 'canvas.layer', expected: { [card.item.id]: card.item.versionId, [resized.item.id]: resized.item.versionId },
    payload: { itemIds: [resized.item.id], operation: 'back' } });
  const labels = mapping.read({ type: 'history', projectId }, human).undo.slice(-4);
  expect(labels.map(action => action.target.title)).toEqual(Array(4).fill('YouTube'));
  const latest = video();
  for (let step = 0; step < 3; step++) run({ type: 'history.undo', expected: read().project.revision, payload: {} });
  expect(video()).toMatchObject({ content, item: { pose } });
  for (let step = 0; step < 3; step++) run({ type: 'history.redo', expected: read().project.revision, payload: {} });
  expect(video()).toMatchObject({ content, item: { pose: latest.item.pose, createdOrder: latest.item.createdOrder } });
  const folder = join(directory, 'restored-extension');
  mkdirSync(folder, { mode: 0o700 });
  const path = join(folder, 'workspace.sqlite');
  const db = new Database(join(directory, 'workspace.sqlite'), { readonly: true, fileMustExist: true });
  try { await writeWorkspaceSnapshot(db, path); expect(() => checkWorkspaceRestore(db, path)).not.toThrow(); }
  finally { db.close(); }
  const restored = openMapping(folder);
  try {
    const actor = restored.access.authenticate(restored.access.issue('human', ['*']));
    expect(restored.read({ type: 'project', projectId }, actor).videos).toEqual([video()]);
  } finally { restored.close(); }
});

it('混删卡片和视频的历史不能用同一正文的其他真实旧版本替换删除前内容', async () => {
  const { mapping, directory, human, create } = compactFixture();
  const projectId = 'p';
  const run = (command: Record<string, unknown>) => mapping.execute({ commandId: crypto.randomUUID(), projectId, ...command }, human);
  const read = () => mapping.read({ type: 'project', projectId }, human);
  create('card', 'A');
  const old = read().cards[0]!.body;
  run({ type: 'body.edit', expected: old.versionId, payload: { id: 'card', blocks: [{ id: 'text', type: 'text', text: 'B' }] } });
  run({ type: 'video.create', expected: null, payload: { id: 'video', url: 'https://youtu.be/dQw4w9WgXcQ',
    pose: { x: 230, y: 120, width: 272, height: 172 } } });
  const { cards: [card], videos: [video] = [] } = read();
  const ids = [card!.item.id, video!.item.id];
  run({ type: 'canvas.delete-selection', expected: { groups: {}, containment: Object.fromEntries(ids.map(id => [id, null])), connectors: {},
    items: {
      [card!.item.id]: { kind: 'card', thought: card!.versionId, body: card!.body.versionId, pose: card!.item.versionId, appearance: null, cardTags: null },
      [video!.item.id]: { kind: 'video', video: video!.versionId, pose: video!.item.versionId },
    } }, payload: { groupIds: [], directItemIds: ids } });
  const source = new Database(join(directory, 'workspace.sqlite'), { readonly: true, fileMustExist: true });
  const path = join(directory, 'tampered-body.sqlite');
  try {
    await writeWorkspaceSnapshot(source, path);
    expect(() => checkWorkspaceRestore(source, path)).not.toThrow();
    const backup = new Database(path, { fileMustExist: true });
    try {
      const stack = JSON.parse(String(backup.prepare('SELECT value FROM mapping_history WHERE project_id=?').pluck().get(projectId)));
      stack.undo.at(-1).cardLifecycleChanges[0].before.body = old;
      backup.prepare('UPDATE mapping_history SET value=? WHERE project_id=?').run(JSON.stringify(stack), projectId);
    } finally { backup.close(); }
    expect(() => checkWorkspaceRestore(source, path)).toThrow(expect.objectContaining({
      code: 'BACKUP_DATABASE_INTEGRITY', message: expect.stringContaining('cardLifecycleChanges[0].before.body'),
    }));
  } finally { source.close(); }
  run({ type: 'history.undo', expected: read().project.revision, payload: {} });
  expect(read().cards[0]!.body.blocks).toEqual(card!.body.blocks);
  expect(read().videos![0]!.item.id).toBe(video!.item.id);
});

it('合法项目包的未知视频顶层字段跨导入、几何历史、复制和删除恢复保持原意', async () => {
  const { mapping, directory, human, create } = compactFixture();
  const run = (projectId: string, command: Record<string, unknown>) =>
    mapping.execute({ commandId: crypto.randomUUID(), projectId, ...command }, human);
  const read = (projectId: string) => mapping.read({ type: 'project', projectId }, human);
  const exportedAt = '2026-11-29T12:00:00Z', importedId = 'imported';
  create('card');
  const videoPose = { x: 230, y: 120, width: 272, height: 172 };
  run('p', { type: 'video.create', expected: null, payload: { id: 'video', url: 'https://youtu.be/dQw4w9WgXcQ?t=75', pose: videoPose } });
  const source = read('p'), original = source.videos![0]!;
  run('p', { type: 'connector.create', expected: null, payload: { id: 'line', path: 'straight',
    start: { kind: 'bound', itemId: original.item.id, side: 'right' }, end: { kind: 'bound', itemId: source.cards[0]!.item.id, side: 'left' } } });
  const entries = readZip(mapping.fullPackage('p', human, exportedAt));
  const manifest = JSON.parse(entries.get('forkwise-project.json')!.toString('utf8'));
  const extension = { title: false, body: false, vendorExtension: { nested: [1, '内容'] } };
  Object.assign(manifest.mapping.videos[0], extension);
  manifest.mapping.stored.videos[0].json = JSON.stringify(manifest.mapping.videos[0]);
  entries.set('forkwise-project.json', Buffer.from(JSON.stringify(manifest)));
  const packageBytes = writeZip([...entries].map(([name, data]) => ({ name, data })));
  expect(verifyPackage(packageBytes)).toEqual([]);
  run(importedId, { type: 'project.import', expected: null, payload: { name: '导入视频', base64: packageBytes.toString('base64') } });
  const current = () => read(importedId), video = () => current().videos!.find(row => row.item.id === original.item.id)!;
  const history = () => mapping.read({ type: 'history', projectId: importedId }, human);
  const travel = (type: 'history.undo' | 'history.redo') => run(importedId, { type, expected: current().project.revision, payload: {} });
  const imported = video(), line = current().connectors![0]!, card = current().cards[0]!;
  expect(imported).toMatchObject(extension);
  expect(imported.id).not.toBe(original.id);
  run(importedId, { type: 'canvas.move', expected: { [imported.item.id]: imported.item.versionId }, payload: { targets: [
    { kind: 'video', id: imported.id, itemId: imported.item.id, x: 320, y: 165 },
  ] } });
  expect(history().undo.at(-1)?.target.title).toBe(imported.content.site);
  const moved = video(), pose = { ...moved.item.pose, width: 408, height: 241 };
  run(importedId, { type: 'video.resize', expected: moved.item.versionId, payload: { id: moved.id, pose } });
  run(importedId, { type: 'canvas.layer', expected: { [card.item.id]: card.item.versionId, [moved.item.id]: video().item.versionId },
    payload: { itemIds: [moved.item.id], operation: 'back' } });
  for (let step = 0; step < 3; step++) travel('history.undo');
  expect(video()).toMatchObject({ ...extension, id: imported.id, content: original.content, item: { pose: videoPose } });
  for (let step = 0; step < 3; step++) travel('history.redo');
  const placed = video();
  expect(placed).toMatchObject({ ...extension, id: imported.id, content: original.content, item: { pose } });
  run(importedId, { type: 'canvas.duplicate', expected: { cards: {}, texts: {}, shapes: {}, images: {}, strokes: {}, connectors: {}, anchors: {},
    videos: { [placed.id]: { content: placed.versionId, pose: placed.item.versionId } } },
    payload: { objects: [{ kind: 'video', id: placed.id, copyId: 'copy' }], connectors: [] } });
  expect(current().videos!.find(row => row.id === 'copy')).toMatchObject({ content: placed.content });
  expect(current().connectors).toEqual([line]);
  run(importedId, { type: 'canvas.delete-selection', expected: { groups: {}, containment: { [placed.item.id]: null }, connectors: { [line.id]: line.versionId },
    items: { [placed.item.id]: { kind: 'video', video: placed.versionId, pose: placed.item.versionId } } },
    payload: { groupIds: [], directItemIds: [placed.item.id] } });
  expect(history().undo.at(-1)?.target.title).toBe(imported.content.site);
  expect(current().connectors).toEqual([]);
  travel('history.undo');
  expect(video()).toMatchObject({ ...extension, id: imported.id, content: original.content, item: { id: imported.item.id, pose, createdOrder: placed.item.createdOrder } });
  expect(current().connectors![0]).toMatchObject({ id: line.id, start: line.start, end: line.end });
  expect(read('p').videos).toEqual([original]);

  const reopened = openMapping(directory);
  try {
    const actor = reopened.access.authenticate(reopened.access.issue('human', ['*']));
    expect(reopened.read({ type: 'project', projectId: importedId }, actor).videos).toEqual(current().videos);
    const reexported = reopened.fullPackage(importedId, actor, exportedAt);
    expect(verifyPackage(reexported)).toEqual([]);
    const table = JSON.parse(readZip(reexported).get('forkwise-project.json')!.toString('utf8')).mapping;
    expect(table.videos.find((row: { id: string }) => row.id === imported.id)).toMatchObject(extension);
    const stored = table.stored.videos.map((row: { json: string }) => JSON.parse(row.json));
    expect(stored.find((row: { id: string }) => row.id === imported.id)).toMatchObject(extension);
  } finally { reopened.close(); }
});

it.each(['layer', 'move', 'delete', 'duplicate', 'paste', 'resize'] as const)('合法包的卡片和视频扩展经过 %s 及历史旅行', operation => {
  const { mapping, human, create } = compactFixture();
  const importedId = 'imported';
  const run = (projectId: string, type: string, expected: unknown, payload: unknown) =>
    mapping.execute({ commandId: crypto.randomUUID(), projectId, type, expected, payload }, human);
  const read = (projectId: string) => mapping.read({ type: 'project', projectId }, human);
  const history = (projectId: string) => mapping.read({ type: 'history', projectId }, human);
  create('card');
  run('p', 'video.create', null, { id: 'video', url: 'https://youtu.be/dQw4w9WgXcQ', pose: { x: 230, y: 120, width: 272, height: 172 } });
  const { cards: [sourceCard], videos: [sourceVideo] = [] } = read('p');
  run('p', 'connector.create', null, { id: 'line', path: 'straight',
    start: { kind: 'bound', itemId: sourceVideo!.item.id, side: 'right' }, end: { kind: 'bound', itemId: sourceCard!.item.id, side: 'left' } });
  if (operation === 'layer') run('p', 'canvas.layer', {
    [sourceCard!.item.id]: sourceCard!.item.versionId, [sourceVideo!.item.id]: sourceVideo!.item.versionId,
  }, { itemIds: [sourceVideo!.item.id], operation: 'back' });
  const source = read('p'), sourceHistory = history('p'), exportedAt = '2026-11-29T12:00:00Z';
  const bytes = extendVideoPackage(mapping.fullPackage('p', human, exportedAt));
  expect(verifyPackage(bytes)).toEqual([]);
  run(importedId, 'project.import', null, { name: '导入扩展', base64: bytes.toString('base64') });
  const current = () => read(importedId);
  const { cards: [card], videos: [video] = [], connectors: [line] = [] } = current();
  const cardId = card!.item.id, videoId = video!.item.id;
  const poseVersions = { [cardId]: card!.item.versionId, [videoId]: video!.item.versionId };
  const cardVersion = { thought: card!.versionId, body: card!.body.versionId, pose: card!.item.versionId, appearance: null, cardTags: null };
  const expectOriginal = (cardPose = card!.item.pose, videoPose = video!.item.pose) => {
    expect(current().cards.find(value => value.item.id === cardId)).toMatchObject({ ...cardExtension, id: card!.id,
      title: card!.title, body: { id: card!.body.id, blocks: card!.body.blocks }, item: { id: cardId, pose: cardPose } });
    expect(current().videos!.find(value => value.item.id === videoId)).toMatchObject({ ...videoExtension, id: video!.id,
      content: video!.content, item: { id: videoId, pose: { ...videoPose, ...videoPoseExtension } } });
    expect(current().connectors!.find(value => value.id === line!.id)).toMatchObject({ start: line!.start, end: line!.end });
  };
  expectOriginal();
  let expectedTarget = { id: card!.id, title: card!.title };
  let expectApplied: () => void;
  switch (operation) {
    case 'layer': {
      run(importedId, 'canvas.layer', poseVersions, { itemIds: [cardId], operation: 'back' });
      expectApplied = () => {
        expectOriginal();
        const { cards: [layeredCard], videos: [layeredVideo] = [] } = current();
        expect(layeredCard!.item.createdOrder).toBe(1);
        expect(layeredVideo!.item.createdOrder).toBe(2);
        expect(layeredCard!.item.versionId).not.toBe(card!.item.versionId);
        expect(layeredVideo!.item.versionId).not.toBe(video!.item.versionId);
      };
      break;
    }
    case 'move': {
      const cardPose = { ...card!.item.pose, x: 55, y: 82 }, videoPose = { ...video!.item.pose, x: 275, y: 182 };
      run(importedId, 'canvas.move', poseVersions, { targets: [
        { kind: 'card', id: card!.id, itemId: cardId, x: cardPose.x, y: cardPose.y },
        { kind: 'video', id: video!.id, itemId: videoId, x: videoPose.x, y: videoPose.y },
      ] });
      expectApplied = () => expectOriginal(cardPose, videoPose);
      break;
    }
    case 'delete': {
      run(importedId, 'canvas.delete-selection', { groups: {}, containment: { [cardId]: null, [videoId]: null },
        connectors: { [line!.id]: line!.versionId }, items: { [cardId]: { kind: 'card', ...cardVersion },
          [videoId]: { kind: 'video', video: video!.versionId, pose: video!.item.versionId } } },
      { groupIds: [], directItemIds: [cardId, videoId] });
      expectApplied = () => expect(current()).toMatchObject({ cards: [], videos: [], connectors: [] });
      break;
    }
    case 'duplicate': {
      run(importedId, 'canvas.duplicate', { cards: { [card!.id]: cardVersion }, texts: {}, shapes: {}, images: {}, strokes: {}, anchors: {},
        videos: { [video!.id]: { content: video!.versionId, pose: video!.item.versionId } }, connectors: { [line!.id]: line!.versionId } },
      { objects: [{ kind: 'card', id: card!.id, copyId: 'card-copy' }, { kind: 'video', id: video!.id, copyId: 'video-copy' }],
        connectors: [{ id: line!.id, copyId: 'line-copy' }] });
      expectApplied = () => {
        expectOriginal();
        const copy = current().videos!.find(value => value.id === 'video-copy')!;
        const cardCopy = current().cards.find(value => value.id === 'card-copy')!;
        expect(copy.item.pose).toMatchObject(videoPoseExtension);
        expect(cardCopy.title).toBe(card!.title);
        expect(current().connectors!.find(value => value.id === 'line-copy')).toMatchObject({
          start: { kind: 'bound', itemId: copy.item.id }, end: { kind: 'bound', itemId: cardCopy.item.id } });
      };
      expectedTarget = { id: 'card-copy', title: card!.title };
      break;
    }
    case 'paste': {
      const object = { kind: 'video', stack: 1, content: video!.content, pose: video!.item.pose };
      run(importedId, 'canvas.paste', null, { translation: { x: 30, y: 40 }, objects: [{ ...object, copyId: 'video-copy' }], connectors: [] });
      const clipboard = CanvasClipboardSchema.parse({ kind: 'forkwise-canvas-snapshot', version: 1,
        objects: [{ ...object, sourceId: video!.id, itemId: videoId }], connectors: [] });
      expect(clipboard.objects[0]!.pose).toEqual(object.pose);
      expectApplied = () => {
        expectOriginal();
        const copy = current().videos!.find(value => value.id === 'video-copy')!;
        expect(copy.item.pose).toEqual({ ...video!.item.pose, x: video!.item.pose.x + 30, y: video!.item.pose.y + 40 });
      };
      expectedTarget = { id: 'video-copy', title: video!.content.site };
      break;
    }
    case 'resize': {
      const pose = { x: 230, y: 120, width: 408, height: 241 };
      expect(() => run(importedId, 'video.resize', video!.item.versionId, { id: video!.id, pose: { ...pose, ...videoPoseExtension } })).toThrow();
      run(importedId, 'video.resize', video!.item.versionId, { id: video!.id, pose });
      expectApplied = () => expectOriginal(card!.item.pose, pose);
      expectedTarget = { id: video!.id, title: video!.content.site };
      break;
    }
  }
  expectApplied();
  expect(history(importedId).undo.at(-1)?.target).toEqual(expectedTarget);
  run(importedId, 'history.undo', current().project.revision, {});
  expectOriginal();
  expect(current().cards[0]!.item.createdOrder).toBe(card!.item.createdOrder);
  expect(current().videos![0]!.item.createdOrder).toBe(video!.item.createdOrder);
  expect(current().connectors).toHaveLength(1);
  run(importedId, 'history.redo', current().project.revision, {});
  expectApplied();
  expect(verifyPackage(mapping.fullPackage(importedId, human, exportedAt))).toEqual([]);
  expect(read('p')).toEqual(source);
  expect(history('p')).toEqual(sourceHistory);
});
