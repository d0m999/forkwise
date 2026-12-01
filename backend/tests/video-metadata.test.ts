import Database from 'better-sqlite3';
import { createCanvas } from '@napi-rs/canvas';
import { join } from 'node:path';
import { copyFileSync, mkdirSync } from 'node:fs';
import { openMapping } from '../src/mapping/storage.js';
import { checkWorkspaceRestore, writeWorkspaceSnapshot } from '../src/mapping/workspace-backup-snapshot.js';
import { CoverLicense, VideoContentImportCheck, VideoSnapshotContent } from '../src/mapping/video-contracts.js';
import { afterEach, expect, it, vi } from 'vitest';
import * as systemNetwork from '../src/mapping/youtube-system-proxy.js';
import * as siteNetwork from '../src/mapping/bilibili-short-link.js';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo, Socket } from 'node:net';
import { closeCompactFixtures, compactFixture } from './compact-fixture.js';
import { fetchVideoMetadata } from '../src/mapping/video-metadata.js';
import type { BilibiliTransport } from '../src/mapping/bilibili-short-link.js';
import { extendVideoPackage } from './video-package-fixture.js';
import { readZip, writeZip } from '../src/mapping/zip-store.js';
import { previewImport } from '../src/mapping/package-import.js';
import { inspectPackage } from '../src/mapping/package-verify.js';
import { readDirectVideoLink } from '../src/mapping/video-link.js';

afterEach(closeCompactFixtures);
const id = 'BV1xx411c7mD', url = 'https://www.bilibili.com/video/' + id + '/?p=2&t=75';
const pose = { x: 10, y: 20, width: 270, height: 180 };
function reply(body: unknown, type = 'application/json', status = 200) {
  return { status, headers: new Headers({ 'content-type': type }), close() {},
    body: (async function* () { yield Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)); })() };
}
const bili = (title = '两段视频') => reply({ code: 0, data: { bvid: id, state: 0, title, pages: [
  { page: 1, dimension: { width: 1920, height: 1080 } }, { page: 2, dimension: { width: 640, height: 360, rotate: 1 } },
] } });
const command = (version: string, field = 'missing') => ({ type: 'video.metadata', expected: version, commandId: crypto.randomUUID(),
  projectId: 'p', payload: { id: 'v', field } });
const signal = new AbortController().signal;

it('按链接实际选择的 CID 或页码补画幅，旧字段与缺失的 CID 不触发第一 P 回退', async () => {
  const player = 'https://player.bilibili.com/player.html?bvid=' + id;
  const cid = '9007199254740993';
  const pages = '{"code":0,"data":{"bvid":"' + id + '","state":0,"pages":[{"page":1,"cid":9007199254740992,' +
    '"dimension":{"width":1920,"height":1080}},{"page":2,"cid":' + cid + ',"dimension":{"width":360,"height":640}}]}}';
  for (const [selector, oldPart] of [['&cid=' + cid + '&page=1', 1], ['&cid=' + cid, null], ['&page=2', null]] as const) {
    const content = readDirectVideoLink(player + selector)!.content;
    expect(content.part).toBe(selector.startsWith('&cid') ? null : 2);
    const actual = await fetchVideoMetadata({ ...content, part: oldPart }, 'aspect', signal, async () => reply(pages));
    expect(actual.result.aspect).toEqual({ width: 360, height: 640 });
  }
  const unknown = readDirectVideoLink(player + '&cid=12345&p=1')!.content;
  const single = { code: 0, data: { bvid: id, state: 0, title: '仍可补标题', dimension: { width: 320, height: 180 },
    pages: [{ cid: 67890, page: 1 }] } };
  const missing = await fetchVideoMetadata(unknown, 'missing', signal, async () => reply(single));
  expect(missing.result).toEqual({ title: '仍可补标题' });
});

it.each(['move', 'resize'] as const)('等待期间 %s 后按最新中心和手调外框投影，撤销仍是用户动作', async action => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const { mapping, human, agent } = compactFixture({ metadataTransport: async () => { await gate; return bili(); } });
  const run = (type: string, expected: unknown, payload: unknown) => mapping.execute({ commandId: crypto.randomUUID(), type, expected, projectId: 'p', payload }, human);
  const state = () => mapping.read({ type: 'project', projectId: 'p' }, human);
  const video = () => state().videos![0]!;
  const travel = (type: string) => run('history.' + type, state().project.revision, {});
  run('video.create', null, { id: 'v', url, pose });
  const first = video(), pending = command(first.versionId);
  await expect(mapping.resolveVideoMetadata(pending, agent, signal)).rejects.toThrow();
  expect(() => mapping.execute(pending, human)).toThrow();
  const result = mapping.resolveVideoMetadata(pending, human, signal);
  if (action === 'move') run('canvas.move', { [first.item.id]: first.item.versionId }, { targets: [{ kind: 'video', id: first.id, itemId: first.item.id, x: 100, y: 80 }] });
  else run('video.resize', first.item.versionId, { id: 'v', pose: { ...pose, width: 360, height: 250 } });
  const placed = video().item.pose;
  release();
  await result;
  const after = video();
  expect(after.content).toMatchObject({ title: '两段视频', aspect: { width: 360, height: 640 }, coverAssetId: null, part: 2, startSeconds: 75 });
  expect(after.item.pose.x + after.item.pose.width / 2).toBe(placed.x + placed.width / 2);
  expect(after.item.pose.y + after.item.pose.height / 2).toBe(placed.y + placed.height / 2);
  expect(after.item.pose).toEqual(placed);
  expect(mapping.read({ type: 'history', projectId: 'p' }, human).undo.map(a => a.label)).toEqual(['video.create', action === 'resize' ? 'video.resize' : 'canvas.move']);
  travel('undo');
  expect(video().item.pose).toEqual(action === 'move' ? first.item.pose : { ...first.item.pose, height: 514, y: -147 });
  travel('undo');
  expect(state().videos).toEqual([]);
  travel('redo');
  expect(video().content).toEqual(after.content);
  travel('redo');
  expect(video().item.pose).toEqual(after.item.pose);
});

it.each(['canvas.move', 'canvas.move-selection'] as const)('仅标题成功后 %s，下一请求补齐比例仍保留摆放和撤销', async type => {
  const { mapping, human } = compactFixture({ metadataTransport: async () => bili() });
  const run = (type: string, expected: unknown, payload: unknown) => mapping.execute({ commandId: crypto.randomUUID(), type, expected, projectId: 'p', payload }, human);
  const state = () => mapping.read({ type: 'project', projectId: 'p' }, human);
  const read = () => state().videos![0]!;
  run('video.create', null, { id: 'v', url, pose });
  await mapping.resolveVideoMetadata(command(read().versionId, 'title'), human, signal);
  const first = read(), item = first.item;
  expect(first.content.aspect).toBeUndefined();
  const targets = [{ kind: 'video', id: first.id, itemId: item.id, x: pose.x + 50, y: pose.y + 20 }];
  if (type === 'canvas.move') run(type, { [item.id]: item.versionId }, { targets });
  else run(type, { groups: {}, containment: { [item.id]: null }, poses: { [item.id]: item.versionId } },
    { groupIds: [], directItemIds: [item.id], dx: 50, dy: 20 });
  const moved = read().item;
  await mapping.resolveVideoMetadata(command(read().versionId, 'aspect'), human, signal);
  expect(read().item).toEqual(moved);
  expect(read().content).toMatchObject({ title: '两段视频', aspect: { width: 360, height: 640 } });
  run('history.undo', state().project.revision, {});
  expect(read().item.pose).toEqual(first.item.pose);
  run('history.redo', state().project.revision, {});
  expect(read().item.pose).toEqual(moved.pose);
});

it('直链的外框或封面许可不一致时指出相应字段', () => {
  const direct = readDirectVideoLink(url)!.content;
  for (const schema of [VideoContentImportCheck, VideoSnapshotContent]) {
    for (const [field, patch] of [['preserveFrame', { preserveFrame: true }], ['coverLicense', { coverAssetId: 'cover' }]] as const) {
      const parsed = schema.safeParse({ ...direct, ...patch });
      expect(parsed.error?.issues.map(issue => issue.path)).toEqual([[field]]);
    }
  }
});

it('笔迹等复合选择的相对移动使用按下时视频外框，与卡片共同撤销、重做', async () => {
  const { mapping, human, create, directory } = compactFixture({ metadataTransport: async () => bili() });
  const run = (type: string, expected: unknown, payload: unknown) => mapping.execute({ commandId: crypto.randomUUID(), type, expected, projectId: 'p', payload }, human);
  const state = () => mapping.read({ type: 'project', projectId: 'p' }, human);
  create('card');
  run('video.create', null, { id: 'v', url, pose });
  const start = state(), card = start.cards[0]!, video = start.videos![0]!;
  await mapping.resolveVideoMetadata(command(video.versionId), human, signal);
  const fitted = state().videos![0]!.item.pose;
  expect(fitted.height).toBe(514);
  run('canvas.move-selection', { groups: {}, containment: { [card.item.id]: null, [video.item.id]: null },
    poses: { [card.item.id]: card.item.versionId, [video.item.id]: video.item.versionId } },
    { groupIds: [], directItemIds: [card.item.id, video.item.id], dx: 25, dy: 15 });
  const final = state(), moved = { ...video.item.pose, x: pose.x + 25, y: pose.y + 15, manualPosition: true };
  expect(final.videos![0]!.item.pose).toEqual(moved);
  expect(final.cards[0]!.item.pose).toEqual({ ...card.item.pose, x: card.item.pose.x + 25, y: card.item.pose.y + 15 });
  run('history.undo', final.project.revision, {});
  expect(state().videos![0]!.item.pose).toEqual(fitted);
  expect(state().cards[0]!.item.pose).toEqual(card.item.pose);
  run('history.redo', state().project.revision, {});
  expect(state().videos![0]!.item.pose).toEqual(moved);
  const db = new Database(join(directory, 'workspace.sqlite'), { readonly: true, fileMustExist: true });
  try {
    const path = join(directory, 'gesture.sqlite');
    await writeWorkspaceSnapshot(db, path);
    expect(() => checkWorkspaceRestore(db, path)).not.toThrow();
  } finally { db.close(); }
});

// Exercise both package generations through their normal import/export and metadata entry points.
it.each([
  ['legacy-auto', true, false, 1], ['legacy-manual', true, true, 2],
  ['new-auto', false, false, 2], ['new-manual', false, true, 1],
] as const)('%s 项目包跨代保留版本、扩展及外框策略', async (_name, legacy, resized, part) => {
  const { mapping, human, create, directory } = compactFixture({ metadataTransport: async () => bili() });
  const run = (projectId: string, type: string, expected: unknown, payload: unknown) =>
    mapping.execute({ commandId: crypto.randomUUID(), type, projectId, expected, payload }, human);
  const read = (projectId: string) => mapping.read({ type: 'project', projectId }, human).videos![0]!;
  const pack = (projectId: string) => mapping.fullPackage(projectId, human, '2026-12-01T00:00:00Z');
  create('card');
  run('p', 'video.create', null, { id: 'v', url: url.replace('p=2', 'p=' + part), pose });
  if (resized) run('p', 'video.resize', read('p').item.versionId, { id: 'v', pose: { ...pose, width: 360, height: 250 } });
  const entries = readZip(extendVideoPackage(pack('p'), { beforeManualFlag: legacy }));
  const entry = 'forkwise-project.json';
  const manifest = JSON.parse(entries.get(entry)!.toString());
  const original = manifest.mapping.videos[0];
  manifest.extensions.otherVendor = { nested: ['保留'] };
  if (legacy) manifest.extensions.forkwiseVideoPlacement = [{ itemId: original.item.id, currentVersionId: original.item.versionId,
    versions: [[original.item.versionId, 'auto']] }];
  entries.set(entry, Buffer.from(JSON.stringify(manifest)));
  let bytes = writeZip([...entries].map(([name, data]) => ({ name, data })));
  let archive;
  for (const projectId of ['generation-one', 'generation-two']) {
    run(projectId, 'project.import', null, { name: projectId, base64: bytes.toString('base64') });
    const video = read(projectId);
    expect(video.item.pose).toEqual(original.item.pose);
    expect(mapping.videoClipboardPose(projectId, video.item.id, video.item.versionId, human)).toEqual(original.item.pose);
    bytes = pack(projectId);
    const exported = JSON.parse(readZip(bytes).get(entry)!.toString());
    expect(exported.extensions).toEqual(manifest.extensions);
    const poses = (data: typeof manifest) => data.mapping.versions.filter((v: {domain: string}) => v.domain === 'pose');
    expect(poses(exported)).toHaveLength(poses(manifest).length);
    expect(poses(exported)).toEqual(expect.arrayContaining(poses(manifest)));
    if (archive) expect(exported.mapping.archive).toEqual(archive);
    archive = exported.mapping.archive;
    expect(previewImport(bytes.toString('base64')).gaps).toContain('本版不解释这些扩展：otherVendor。扩展内容原样保留。');
    if (legacy) {
      const broken = readZip(bytes);
      exported.extensions.forkwiseVideoPlacement[0].versions[0][0] = 'missing';
      broken.set(entry, Buffer.from(JSON.stringify(exported)));
      expect(inspectPackage(writeZip([...broken].map(([name, data]) => ({ name, data })))).failures)
        .toContainEqual(expect.objectContaining({ code: 'VIDEO_PLACEMENT' }));
    }
    await mapping.resolveVideoMetadata({ ...command(video.versionId), projectId, payload: { id: video.id, field: 'missing' } }, human, signal);
    const filled = read(projectId);
    expect(filled.content).toMatchObject({ title: '两段视频', aspect: part === 2 ? { width: 360, height: 640 } : { width: 1920, height: 1080 } });
    expect(filled.item.pose).toEqual(legacy || resized ? video.item.pose : { ...video.item.pose, height: 514, y: -147 });
  }
  const db = new Database(join(directory, 'workspace.sqlite'), { readonly: true });
  try {
    const path = join(directory, 'generations.sqlite');
    await writeWorkspaceSnapshot(db, path);
    expect(() => checkWorkspaceRestore(db, path)).not.toThrow();
  } finally { db.close(); }
});

const originalFitDatabase = process.env.FORKWISE_LEGACY_VIDEO_FIT_DATABASE;
it.skipIf(!originalFitDatabase).each(['fit', 'move-title', 'move-cover', 'recreated', 'recreated-move', 'deleted-restored', 'moved-undone', 'pasted', 'duplicated'])(
  '#92 旧库 %s 撤销重做仍保留已提交的比例、外框及后续内容', async projectId => {
    const { directory } = compactFixture();
    const restored = join(directory, 'restored');
    mkdirSync(restored, { mode: 0o700 });
    const dbPath = join(restored, 'workspace.sqlite');
    copyFileSync(originalFitDatabase!, dbPath);
    const image = createCanvas(16, 9).toBuffer('image/png'), picture = 'https://i0.hdslb.com/bfs/archive/abcd.png';
    const mapping = openMapping(restored, { metadataTransport: async target => target.href === picture
      ? { status: 200, headers: new Headers({ 'content-type': 'image/png', link: '<' + CoverLicense + '>; rel="license"' }),
        body: (async function* () { yield image; })(), close() {} }
      : reply({ code: 0, data: { bvid: id, state: 0, title: '后补标题', pic: picture, pages: [{ page: 1 }] } }) });
    const db = new Database(dbPath, { readonly: true });
    try {
      checkWorkspaceRestore(db, originalFitDatabase!);
      const human = mapping.access.authenticate(mapping.access.issue('human', ['*']));
      const state = () => mapping.read({ type: 'project', projectId }, human);
      const first = state().videos!.at(-1)!;
      const video = () => state().videos!.find(v => v.id === first.id);
      const start = projectId === 'duplicated' ? { x: 34, y: -123 } : { x: 10, y: -147 };
      expect(first.item.pose).toEqual({ ...start, width: 270, height: 514 });
      const run = (type: string, expected: unknown, payload: unknown) =>
        mapping.execute({ commandId: crypto.randomUUID(), type, projectId, expected, payload }, human);
      const travel = (direction: string) => run('history.' + direction, state().project.revision, {});
      if (projectId === 'deleted-restored' || projectId === 'moved-undone') {
        travel('redo');
        if (projectId === 'deleted-restored') expect(video()).toBeUndefined();
        else expect(video()!.item.pose).toMatchObject({ x: 100, y: 120, height: 180 });
        travel('undo');
        expect(video()!.item.pose).toEqual(first.item.pose);
      }
      if (['move-title', 'move-cover', 'recreated-move'].includes(projectId)) {
        run('canvas.move', { [first.item.id]: first.item.versionId },
          { targets: [{ kind: 'video', id: first.id, itemId: first.item.id, x: 92, y: 120 }] });
        const field = projectId === 'move-cover' ? 'cover' : 'title';
        await mapping.resolveVideoMetadata({ type: 'video.metadata', projectId, commandId: crypto.randomUUID(),
          expected: first.versionId, payload: { id: first.id, field } }, human, signal);
        const filled = state().videos![0]!.content;
        if (field === 'cover') expect(filled.coverLicense).toBe(CoverLicense);
        else expect(filled.title).toBe('后补标题');
        travel('undo');
        expect(state().videos![0]!.item.pose).toEqual(first.item.pose);
      }
      const content = video()!.content;
      travel('undo');
      expect(video()).toBeUndefined();
      travel('redo');
      expect(video()).toMatchObject({ content, item: { id: first.item.id, pose: first.item.pose } });
      const backup = join(directory, 'verified.sqlite');
      await writeWorkspaceSnapshot(db, backup);
      checkWorkspaceRestore(db, backup);
    } finally { db.close(); mapping.close(); }
  });

const preUpgradeTravel = process.env.FORKWISE_LEGACY_VIDEO_PRETRAVEL_DATABASE;
it.skipIf(!preUpgradeTravel).each(['deleted-saved', 'moved-saved', 'two-moves-saved'])(
  '#92 已保存旅行后的 %s 首次撤销恢复原版的 514 高度', projectId => {
    const { directory } = compactFixture();
    const restored = join(directory, 'previous-stack');
    mkdirSync(restored, { mode: 0o700 });
    copyFileSync(preUpgradeTravel!, join(restored, 'workspace.sqlite'));
    const mapping = openMapping(restored);
    try {
      const human = mapping.access.authenticate(mapping.access.issue('human', ['*']));
      const state = () => mapping.read({ type: 'project', projectId }, human);
      const saved = state().videos!.map(v => v.item.pose);
      expect(saved).toEqual(projectId === 'deleted-saved' ? [] : [{ x: 100, y: 120, width: 270, height: 180, manualPosition: true }]);
      const travel = (type: string) => mapping.execute({ type, projectId, commandId: crypto.randomUUID(), expected: state().project.revision, payload: {} }, human);
      travel('history.undo');
      expect(state().videos![0]!.item.pose).toEqual({ x: 10, y: -147, width: 270, height: 514 });
      travel('history.redo');
      expect(state().videos!.map(v => v.item.pose)).toEqual(saved);
    } finally { mapping.close(); }
  });

it.skipIf(!preUpgradeTravel)('缺少一次旧移动回执时保留该动作自身存下的外框', () => {
  const { directory } = compactFixture();
  const restored = join(directory, 'incomplete-stack');
  mkdirSync(restored, { mode: 0o700 });
  const path = join(restored, 'workspace.sqlite');
  copyFileSync(preUpgradeTravel!, path);
  const projectId = 'two-moves-saved';
  const copy = new Database(path);
  try {
    const removed = copy.prepare(`DELETE FROM mapping_changes WHERE project_id=? AND revision=(
      SELECT max(c.revision) FROM mapping_changes c JOIN mapping_receipts r
        ON r.project_id=c.project_id AND c.receipt ->> '$.commandId'=r.command_id
      WHERE c.project_id=? AND r.request ->> '$.type'='canvas.move')`).run(projectId, projectId);
    expect(removed.changes).toBe(1);
  } finally { copy.close(); }
  const mapping = openMapping(restored);
  try {
    const human = mapping.access.authenticate(mapping.access.issue('human', ['*']));
    const state = () => mapping.read({ type: 'project', projectId }, human);
    mapping.execute({ type: 'history.undo', projectId, commandId: crypto.randomUUID(), expected: state().project.revision, payload: {} }, human);
    expect(state().videos![0]!.item.pose).toEqual({ x: 10, y: 20, width: 270, height: 180 });
  } finally { mapping.close(); }
});

it('旧包中的非支持站点在手动请求后也保持原内容和版本', async () => {
  let calls = 0;
  const { mapping, human } = compactFixture({ metadataTransport: async () => { calls++; return reply({}); } });
  const content = { ...readDirectVideoLink(url)!.content, site: '抖音', contentId: '12345', originalUrl: 'https://www.douyin.com/video/12345' };
  mapping.execute({ type: 'canvas.paste', expected: null, commandId: 'paste', projectId: 'p', payload: {
    translation: { x: 0, y: 0 }, connectors: [], objects: [{ copyId: 'v', stack: 0, kind: 'video', content, pose }] } }, human);
  const read = () => mapping.read({ type: 'project', projectId: 'p' }, human);
  const before = read();
  expect(await mapping.resolveVideoMetadata(command(before.videos![0]!.versionId), human, signal)).toEqual({});
  expect(read()).toEqual(before);
  expect(calls).toBe(0);
});

it.each(['retry', 'delete-undo'] as const)('排队中的旧结果在 %s 后送达仍丢弃', async scenario => {
  let release!: () => void, calls = 0;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const { mapping, human } = compactFixture({ metadataTransport: async () => {
    if (++calls === 1) { await gate; return bili('旧'); }
    return bili('新');
  } });
  const state = () => mapping.read({ type: 'project', projectId: 'p' }, human);
  const run = (type: string, expected: unknown, payload: unknown) => mapping.execute({ commandId: crypto.randomUUID(), type, expected, projectId: 'p', payload }, human);
  run('video.create', null, { id: 'v', url, pose });
  const v = state().videos![0]!;
  const old = mapping.resolveVideoMetadata(command(v.versionId), human, signal).catch(() => {});
  if (scenario === 'retry') await mapping.resolveVideoMetadata(command(v.versionId, 'title'), human, signal);
  else {
    run('canvas.delete-selection', { groups: {}, containment: { [v.item.id]: null }, connectors: {}, items: {
      [v.item.id]: { kind: 'video', video: v.versionId, pose: v.item.versionId } } }, { groupIds: [], directItemIds: [v.item.id] });
    run('history.undo', state().project.revision, {});
  }
  const expected = state();
  release(); await old;
  expect(state()).toEqual(expected);
  expect(expected.videos![0]!.content.title).toBe(scenario === 'retry' ? '新' : null);
});

it('跨项目粘贴保存的封面会重映射；撤销后备份能以冻结字节重做，非图片不能作为封面', async () => {
  const { mapping, human, directory } = compactFixture();
  const run = (projectId: string, type: string, expected: unknown, payload: unknown) =>
    mapping.execute({ type, projectId, expected, payload, commandId: crypto.randomUUID() }, human);
  const asset = { id: 'cover', name: 'cover.png', mime: 'image/png', base64: createCanvas(16, 9).toBuffer('image/png').toString('base64') };
  run('p', 'asset.save', null, asset);
  run('dest', 'project.create', null, { name: '独立研究' });
  run('dest', 'asset.save', null, { ...asset, mime: 'text/plain', kind: 'file', name: '原文件', base64: Buffer.from('text').toString('base64') });
  const content = { ...readDirectVideoLink(url)!.content, coverAssetId: asset.id, coverLicense: CoverLicense };
  const payload = { translation: { x: 0, y: 0 }, connectors: [], objects: [{ kind: 'video', copyId: 'copy', stack: 1, content, pose }] };
  expect(() => run('dest', 'canvas.paste', null, payload)).toThrow(expect.objectContaining({ code: 'INVALID_IMAGE' }));
  run('dest', 'canvas.paste', null, { ...payload, library: { tags: [], assets: [asset] } });
  const state = () => mapping.read({ type: 'project', projectId: 'dest' }, human);
  const copy = state().videos![0]!;
  const key = copy.content.coverAssetId!;
  expect(key).not.toBe(asset.id);
  const get = (projectId: string, id: string) => mapping.read({ type: 'asset', projectId, id }, human);
  expect(get('dest', key)).toMatchObject({ base64: asset.base64 });
  expect(get('p', asset.id)).toMatchObject(asset);
  expect(get('dest', asset.id)).toMatchObject({ name: '原文件', kind: 'file' });
  run('dest', 'history.undo', state().project.revision, {});
  expect(() => get('dest', key)).toThrow();
  const db = new Database(join(directory, 'workspace.sqlite'), { fileMustExist: true, readonly: true });
  try {
    const path = join(directory, 'undone.sqlite');
    await writeWorkspaceSnapshot(db, path);
    expect(() => checkWorkspaceRestore(db, path)).not.toThrow();
  } finally { db.close(); }
  run('dest', 'history.redo', state().project.revision, {});
  expect(state().videos![0]!.content).toEqual(copy.content);
  expect(get('dest', key)).toMatchObject({ base64: asset.base64 });
});

it.each([
  ['多个 Link 和关系', '<author>; rel=author, <' + CoverLicense + '>; type="text/html"; rel="alternate license"', '', true],
  ['引号逗号和转义', '<x>; title="x,\\"y"; rel=author, <' + CoverLicense + '>; rel=License; anchor="abcd.png"', '', true],
  ['其他上下文', '<' + CoverLicense + '>; rel=license; anchor="/author"', '', false],
  ['其他目标', '<x>; rel=license, <' + CoverLicense + '>; rel=alternate', '', false],
  ['描述文字', '<x>; title="see, <' + CoverLicense + '>; rel=license"', '', false],
  ['禁止存储', '<' + CoverLicense + '>; rel=license', 'public, no-store', false],
] as const)('%s 的许可按图片上下文决定是否保存', async (_scenario, link, cache, saved) => {
  const picture = 'https://i0.hdslb.com/bfs/archive/abcd.png';
  const { preview, result } = await fetchVideoMetadata(readDirectVideoLink(url)!.content, 'cover', signal, async target => {
    if (target.href !== picture) return reply({ code: 0, data: { bvid: id, state: 0, pic: picture, pages: [{ page: 2 }] } });
    const image = reply('bytes', 'image/png');
    image.headers.set('link', link);
    image.headers.set('cache-control', cache);
    return image;
  });
  expect(preview).toBeDefined();
  expect(result.cover).toEqual(saved ? preview : undefined);
});

it('没有 HTTPS 代理、命中系统排除项和 B 站仍使用原有公开网络', async () => {
  const settings = vi.spyOn(systemNetwork, 'youtubeSystemProxy').mockResolvedValue(undefined);
  const direct = vi.spyOn(siteNetwork, 'publicRequest').mockImplementation(async () => reply({}, 'text/html'));
  try {
    const video = readDirectVideoLink('https://youtu.be/M7lc1UVf-VE?private=project')!.content;
    await fetchVideoMetadata(video, 'missing', signal);
    await fetchVideoMetadata(readDirectVideoLink(url)!.content, 'missing', signal);
    expect(settings).toHaveBeenCalledTimes(1);
    expect(settings.mock.calls[0]![0]).toBe('https://www.youtube.com');
    expect(direct.mock.calls.map(([target]) => target.href)).toEqual([
      'https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DM7lc1UVf-VE&format=json',
      'https://api.bilibili.com/x/web-interface/view?bvid=' + id,
    ]);
  } finally { vi.restoreAllMocks(); }
});

it.skipIf(process.platform !== 'darwin')('Mac 系统代理建立官方 TLS 隧道时取消，立即结束在途请求', async () => {
  const proxy = createServer();
  const sockets = new Set<Socket>();
  proxy.on('connection', socket => sockets.add(socket));
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  vi.spyOn(systemNetwork, 'youtubeSystemProxy').mockResolvedValue('http://127.0.0.1:' + (proxy.address() as AddressInfo).port);
  try {
    const ready = once(proxy, 'connect');
    const controller = new AbortController();
    const result = fetchVideoMetadata(readDirectVideoLink('https://youtu.be/M7lc1UVf-VE')!.content, 'missing', controller.signal);
    const [request] = await ready;
    expect(request.url).toBe('www.youtube.com:443');
    controller.abort();
    await expect(result).rejects.toThrow();
  } finally {
    vi.restoreAllMocks();
    for (const socket of sockets) socket.destroy();
    await new Promise<void>(resolve => proxy.close(() => resolve()));
  }
});

it('两站限制页不取得默认标题或封面，YouTube 不以播放器或缩略图比例代替正片', async () => {
  const yt = readDirectVideoLink('https://youtu.be/M7lc1UVf-VE')!.content;
  const visits: URL[] = [];
  const read: BilibiliTransport = async target => {
    visits.push(target);
    if (target.hostname === 'i.ytimg.com') return reply('unavailable', 'text/plain', 404);
    return reply({ provider_name: 'YouTube', type: 'video', title: '正片', width: 200, height: 100, thumbnail_width: 480, thumbnail_height: 360,
      html: '<iframe src="https://www.youtube.com/embed/M7lc1UVf-VE"></iframe>', thumbnail_url: 'https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg?unneeded=1#title' });
  };
  expect(await fetchVideoMetadata(yt, 'missing', signal, read)).toEqual({ result: { title: '正片' } });
  expect(visits.map(v => v.hostname)).toEqual(['www.youtube.com', 'i.ytimg.com']);
  expect(visits[1]!.href).toBe('https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg');
  for (const content of [yt, readDirectVideoLink(url)!.content]) {
    const denied = await fetchVideoMetadata(content, 'missing', signal, async () => reply('<meta property="og:image" content="/default.jpg">', 'text/html'));
    expect(denied).toEqual({ result: {} });
  }
  expect(await fetchVideoMetadata(readDirectVideoLink(url)!.content, 'missing', signal, async () =>
    reply({ code: -404, data: { bvid: id, state: 0, title: '限制', pic: 'https://i0.hdslb.com/bfs/archive/dead.jpg' } }))).toEqual({ result: {} });
});
