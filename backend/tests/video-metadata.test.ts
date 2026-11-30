import Database from 'better-sqlite3';
import { createCanvas } from '@napi-rs/canvas';
import { join } from 'node:path';
import { checkWorkspaceRestore, writeWorkspaceSnapshot } from '../src/mapping/workspace-backup-snapshot.js';
import { CoverLicense, VideoContentImportCheck, VideoSnapshotContent } from '../src/mapping/video-contracts.js';
import { afterEach, expect, it } from 'vitest';
import { closeCompactFixtures, compactFixture } from './compact-fixture.js';
import { LegacyRedoEvidence } from '../src/mapping/video-placement.js';
import { fetchVideoMetadata } from '../src/mapping/video-metadata.js';
import type { BilibiliTransport } from '../src/mapping/bilibili-short-link.js';
import { extendVideoPackage, videoPoseExtension } from './video-package-fixture.js';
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
  expect(video().item.pose).toEqual(action === 'move' ? pose : { ...pose, height: 514, y: -147 });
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
  expect(read().item.pose).toEqual(pose);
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
  const final = state(), moved = { ...pose, x: pose.x + 25, y: pose.y + 15, manualPosition: true };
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

it('导入旧版已移动的视频时按原摆放历史保护外框', async () => {
  const { mapping, human, create } = compactFixture({ metadataTransport: async () => bili() });
  const run = (projectId: string, type: string, expected: unknown, payload: unknown) =>
    mapping.execute({ commandId: crypto.randomUUID(), type, expected, projectId, payload }, human);
  const read = (projectId: string) => mapping.read({ type: 'project', projectId }, human).videos![0]!;
  create('card');
  run('p', 'video.create', null, { id: 'v', url, pose });
  const first = read('p');
  run('p', 'canvas.move', { [first.item.id]: first.item.versionId }, { targets: [
    { kind: 'video', id: first.id, itemId: first.item.id, x: 120, y: 80 }] });
  const bytes = extendVideoPackage(mapping.fullPackage('p', human, '2026-12-01T00:00:00Z'), { beforeManualFlag: true });
  run('imported', 'project.import', null, { name: '旧项目', base64: bytes.toString('base64') });
  const imported = read('imported');
  expect(imported.item.pose.manualPosition).toBeUndefined();
  expect(mapping.videoClipboardPose('imported', imported.item.id, imported.item.versionId, human)).toMatchObject({ manualPosition: true });
  await mapping.resolveVideoMetadata({ ...command(imported.versionId), projectId: 'imported',
    payload: { id: imported.id, field: 'missing' } }, human, signal);
  expect(read('imported').item).toEqual(imported.item);
  expect(read('imported').content).toMatchObject({ title: '两段视频', aspect: { width: 360, height: 640 }, preserveFrame: true });
});

it('仅带 vendorLayout 且没有移动或缩放历史的旧视频按中心适配', async () => {
  const { mapping, human, create } = compactFixture({ metadataTransport: async () => bili() });
  create('card');
  mapping.execute({ type: 'video.create', commandId: 'video', projectId: 'p', expected: null,
    payload: { id: 'v', url, pose } }, human);
  const bytes = extendVideoPackage(mapping.fullPackage('p', human, '2026-12-01T00:00:00Z'), { beforeManualFlag: true });
  mapping.execute({ type: 'project.import', commandId: 'import', projectId: 'copy', expected: null,
    payload: { name: '普通旧视频', base64: bytes.toString('base64') } }, human);
  const read = () => mapping.read({ type: 'project', projectId: 'copy' }, human).videos![0]!;
  const video = read();
  expect(mapping.videoClipboardPose('copy', video.item.id, video.item.versionId, human)).toEqual({ ...pose, ...videoPoseExtension });
  await mapping.resolveVideoMetadata({ ...command(video.versionId), projectId: 'copy', payload: { id: video.id, field: 'aspect' } }, human, signal);
  expect(read().item.pose).toEqual({ ...pose, ...videoPoseExtension, height: 514, y: -147 });
});

it.each([
  ['move', 0, 0], ['move', 1, 0], ['move', 2, 0], ['move', 0, 1], ['move', 0, 41],
  ['resize', 0, 0], ['resize', 1, 0], ['resize', 2, 0], ['resize', 0, 1], ['resize', 0, 41],
] as const)('旧版 %s 回到同一外框、撤销两次并重做 %i 次，后续 %i 次编辑', async (operation, redos, laterEdits) => {
  const evict = laterEdits > 40;
  const { mapping, human, create, directory } = compactFixture({ metadataTransport: async () => bili() });
  const run = (projectId: string, type: string, expected: unknown, payload: unknown) =>
    mapping.execute({ commandId: crypto.randomUUID(), type, expected, projectId, payload }, human);
  const state = (projectId = 'p') => mapping.read({ type: 'project', projectId }, human);
  create('card');
  run('p', 'video.create', null, { id: 'v', url, pose });
  const originalPose = state().videos![0]!.item.versionId;
  const savedVersions: string[] = [];
  for (const next of [{ x: 80, y: 90, width: 320, height: 220 }, pose]) {
    const video = state().videos![0]!;
    if (operation === 'move') run('p', 'canvas.move', { [video.item.id]: video.item.versionId }, { targets: [
      { kind: 'video', id: video.id, itemId: video.item.id, x: next.x, y: next.y }] });
    else run('p', 'video.resize', video.item.versionId, { id: video.id, pose: { ...pose, width: next.width, height: next.height } });
    savedVersions.push(state().videos![0]!.item.versionId);
  }
  for (const type of ['history.undo', 'history.undo', ...Array(redos).fill('history.redo')])
    run('p', type, state().project.revision, {});
  for (let index = 0; index < laterEdits; index++) create('later-' + index);
  const bytes = extendVideoPackage(mapping.fullPackage('p', human, '2026-12-01T00:00:00Z'), { beforeManualFlag: true });
  run('copy', 'project.import', null, { name: '按历史复原', base64: bytes.toString('base64') });
  const video = state('copy').videos![0]!;
  const clipboardPose = (version: string) => mapping.videoClipboardPose('copy', video.item.id, version, human);
  expect(clipboardPose(originalPose)).toEqual(pose);
  for (const version of savedVersions) expect(clipboardPose(version)).toMatchObject(operation === 'move' ? { manualPosition: true } : { manualSize: true });
  const frozen = clipboardPose(video.item.versionId);
  expect(frozen.manualPosition).toBe(redos && operation === 'move' ? true : undefined);
  expect(frozen.manualSize).toBe(redos && operation === 'resize' ? true : undefined);
  expect(frozen.keepFrame).toBe(evict ? true : undefined);
  await mapping.resolveVideoMetadata({ ...command(video.versionId), projectId: 'copy', payload: { id: video.id, field: 'missing' } }, human, signal);
  const settled = state('copy').videos![0]!;
  expect(settled.content.aspect).toEqual({ width: 360, height: 640 });
  expect(settled.content.preserveFrame).toBe(evict || redos && operation === 'move' ? true : undefined);
  expect(settled.item.pose).toEqual(redos || evict ? video.item.pose : { ...video.item.pose, height: 514, y: -147 });
  if (evict) {
    run('copy', 'canvas.paste', null, { translation: { x: 40, y: 80 }, connectors: [], objects: [
      { kind: 'video', copyId: 'frozen', stack: 1, content: video.content, pose: frozen }] });
    const copy = state('copy').videos!.find(value => value.id === 'frozen')!;
    await mapping.resolveVideoMetadata({ ...command(copy.versionId), projectId: 'copy', payload: { id: copy.id, field: 'aspect' } }, human, signal);
    expect(state('copy').videos!.find(value => value.id === copy.id)!.item).toEqual(copy.item);
    const db = new Database(join(directory, 'workspace.sqlite'), { readonly: true, fileMustExist: true });
    try {
      const path = join(directory, 'uncertain-placement.sqlite');
      await writeWorkspaceSnapshot(db, path);
      expect(() => checkWorkspaceRestore(db, path)).not.toThrow();
    } finally { db.close(); }
  }
});

it.each(['resize-position', 'resize-size', 'missing-resize', 'missing-redo', 'empty-history'] as const)('旧版 %s 的创建、撤销和重做版本分别保留当时的摆放依据', async shape => {
  const { mapping, human, create } = compactFixture({ metadataTransport: async () => bili() });
  const run = (projectId: string, type: string, expected: unknown, payload: unknown) =>
    mapping.execute({ commandId: crypto.randomUUID(), type, projectId, expected, payload }, human);
  const state = (projectId: string) => mapping.read({ type: 'project', projectId }, human);
  create('card');
  run('p', 'video.create', null, { id: 'v', url, pose });
  const original = state('p').videos![0]!;
  const changed = shape !== 'resize-size' ? { ...pose, x: 80, y: 90 } : { ...pose, width: 360, height: 250 };
  run('p', 'video.resize', original.item.versionId, { id: original.id, pose: changed });
  const resized = state('p').videos![0]!;
  run('p', 'history.undo', state('p').project.revision, {});
  const undone = state('p').videos![0]!;
  for (const redo of [false, true]) {
    if (redo) run('p', 'history.redo', state('p').project.revision, {});
    let bytes = extendVideoPackage(mapping.fullPackage('p', human, '2026-12-01T00:00:00Z'), { beforeManualFlag: true });
    const missing = shape === 'missing-resize';
    const missingRedo = redo && shape === 'missing-redo', empty = shape === 'empty-history';
    if (missing || missingRedo || empty) {
      const entries = readZip(bytes), manifest = JSON.parse(entries.get('forkwise-project.json')!.toString());
      const removed = missing ? 4 : manifest.revision;
      manifest.mapping.changes = manifest.mapping.changes.filter((row: { revision: number }) => !empty && row.revision !== removed);
      entries.set('forkwise-project.json', Buffer.from(JSON.stringify(manifest)));
      bytes = writeZip([...entries].map(([name, data]) => ({ name, data })));
    }
    const target = 'copy-' + redo;
    run(target, 'project.import', null, { name: '历史版本', base64: bytes.toString('base64') });
    const video = state(target).videos![0]!;
    const clip = (id: string) => mapping.videoClipboardPose(target, video.item.id, id, human);
    expect(clip(original.item.versionId)).toEqual(empty ? { ...pose, keepFrame: true } : pose);
    expect(clip(resized.item.versionId)).toEqual({ ...changed, ...(missing || empty ? { keepFrame: true } : { manualSize: true }) });
    expect(clip(undone.item.versionId)).toEqual({ ...pose, ...(missing || empty ? { keepFrame: true } : {}) });
    expect(clip(video.item.versionId)).toEqual({ ...video.item.pose, ...(missing || missingRedo || empty ? { keepFrame: true } : redo ? { manualSize: true } : {}) });
    await mapping.resolveVideoMetadata({ ...command(video.versionId), projectId: target, payload: { id: video.id, field: 'aspect' } }, human, signal);
    expect(state(target).videos![0]!.item.pose).toEqual(redo || missing || empty ? video.item.pose : { ...video.item.pose, y: -147, height: 514 });
  }
});

it.each(['width', 'height', 'position'] as const)('两次旧版 %s 按不同外框递进，中间版本的撤销方向可复核', async field => {
  const { mapping, human, create } = compactFixture({ metadataTransport: async () => bili() });
  const run = (projectId: string, type: string, expected: unknown, payload: unknown) =>
    mapping.execute({ commandId: crypto.randomUUID(), projectId, type, expected, payload }, human);
  const state = () => mapping.read({ type: 'project', projectId: 'p' }, human);
  const read = () => state().videos![0]!;
  create('card');
  run('p', 'video.create', null, { id: 'v', url, pose });
  const original = read().item;
  const offsets = field === 'width' ? [50, 110] : field === 'height' ? [40, 70] : [40, 90];
  for (const offset of offsets) {
    const video = read();
    if (field === 'position') run('p', 'canvas.move', { [video.item.id]: video.item.versionId }, { targets: [
      { kind: 'video', id: video.id, itemId: video.item.id, x: pose.x + offset, y: pose.y + offset }] });
    else run('p', 'video.resize', video.item.versionId, { id: video.id, pose: { ...pose, [field]: pose[field] + offset } });
  }
  run('p', 'history.undo', state().project.revision, {});
  const once = read().item;
  run('p', 'history.undo', state().project.revision, {});
  const twice = read().item;
  if (field === 'height') for (let i = 0; i < 41; i++) create('later-' + i);
  else run('p', 'history.redo', state().project.revision, {});
  const bytes = extendVideoPackage(mapping.fullPackage('p', human, '2026-12-01T00:00:00Z'), { beforeManualFlag: true });
  run('import', 'project.import', null, { name: '递进外框', base64: bytes.toString('base64') });
  const video = mapping.read({ type: 'project', projectId: 'import' }, human).videos![0]!;
  const copy = (version: string) => mapping.videoClipboardPose('import', video.item.id, version, human);
  expect(copy(original.versionId)).toEqual(original.pose);
  expect(copy(once.versionId)).toMatchObject(field === 'position' ? { manualPosition: true } : { manualSize: true });
  expect(copy(twice.versionId)).toEqual(pose);
  run('import', 'canvas.paste', null, { translation: { x: 0, y: 0 }, connectors: [], objects: [
    { kind: 'video', copyId: 'detached', stack: 1, content: video.content, pose: copy(twice.versionId) }] });
  const detached = () => mapping.read({ type: 'project', projectId: 'import' }, human).videos!.find(v => v.id === 'detached')!;
  await mapping.resolveVideoMetadata({ ...command(detached().versionId), projectId: 'import', payload: { id: 'detached', field: 'aspect' } }, human, signal);
  expect(detached().item.pose).toEqual({ ...pose, y: -147, height: 514 });
});

it('旧版三种历史目标的短序列与所有可能的 redo 栈方向一致', () => {
  let sequences = [''];
  for (let length = 1; length <= 6; length++) {
    sequences = sequences.flatMap(prefix => ['A', 'B', 'C'].map(key => prefix + key));
    for (const sequence of sequences) {
      const evidence = new LegacyRedoEvidence();
      let stacks = new Set(['']);
      for (const key of sequence) {
        const next = new Set<string>();
        let canRedo = false;
        for (const stack of stacks) {
          next.add(stack + key);
          if (stack.endsWith(key)) {
            canRedo = true;
            next.add(stack.slice(0, -1));
          }
        }
        expect(evidence.travel(key), sequence).toBe(!canRedo);
        stacks = next;
      }
    }
  }
});

it.each(['new-card', 'new-video', 'other-video', 'title', 'body', 'card-layout', 'metadata', 'noop',
  'repeat-title', 'repeat-body', 'repeat-tag', 'repeat-other-video', 'repeat-card-layout', 'repeat-noop', 'nested-body', 'nested-delete'])('跨对象 %s 后只按有证据的项目操作清除旧视频 redo', async scenario => {
  const event = scenario.replace(/^(repeat|nested)-/, '');
  const { mapping, human, create } = compactFixture({ metadataTransport: async () => bili() });
  const run = (projectId: string, type: string, expected: unknown, payload: unknown) =>
    mapping.execute({ commandId: crypto.randomUUID(), projectId, type, expected, payload }, human);
  const state = () => mapping.read({ type: 'project', projectId: 'p' }, human);
  const read = (id: string) => state().videos!.find(v => v.id === id)!;
  create('card');
  for (const id of ['v', 'other']) run('p', 'video.create', null, { id, url, pose });
  for (const width of [320, 270]) run('p', 'video.resize', read('v').item.versionId, { id: 'v', pose: { ...pose, width } });
  run('p', 'history.undo', state().project.revision, {});
  if (scenario.startsWith('repeat-') || scenario.startsWith('nested-')) {
    run('p', 'history.redo', state().project.revision, {});
    run('p', 'history.undo', state().project.revision, {});
  }
  const clears = ['new-card', 'new-video', 'other-video', 'title', 'body', 'tag', 'delete'].includes(event);
  if (event === 'tag') run('p', 'tag.create', null, { id: 'tag-event', name: '跨对象标签' });
  if (event === 'new-card') create('branch');
  if (event === 'new-video') run('p', 'video.create', null, { id: 'branch', url, pose });
  if (event === 'other-video') run('p', 'video.resize', read('other').item.versionId, { id: 'other', pose: { ...pose, width: 410 } });
  const existing = state().cards[0]!;
  if (event === 'delete') run('p', 'thought.delete',
    { thought: existing.versionId, body: existing.body.versionId, pose: existing.item.versionId, appearance: null }, { id: existing.id });
  if (event === 'title') run('p', 'thought.title', existing.versionId, { id: existing.id, title: '跨对象改题' });
  if (event === 'body') run('p', 'body.edit', existing.body.versionId, { id: existing.id, blocks: [{ type: 'text', id: 'written', text: '新的判断' }] });
  if (clears) run('p', 'history.undo', state().project.revision, {});
  if (scenario.startsWith('nested-')) {
    run('p', 'history.redo', state().project.revision, {});
    run('p', 'history.undo', state().project.revision, {});
  }
  if (event === 'card-layout') {
    const card = state().cards[0]!;
    run('p', 'card.layout', { thought: card.versionId, body: card.body.versionId, pose: card.item.versionId, appearance: null },
      { id: card.id, necessaryHeight: 74 });
  }
  if (event === 'metadata') await mapping.resolveVideoMetadata({ ...command(read('other').versionId), payload: { id: 'other', field: 'title' } }, human, signal);
  if (event === 'noop') run('p', 'video.resize', read('other').item.versionId, { id: 'other', pose: read('other').item.pose });
  run('p', clears ? 'history.undo' : 'history.redo', state().project.revision, {});
  const item = read('v').item;
  for (let i = 0; i < 41; i++) create('later-' + i);
  const bytes = extendVideoPackage(mapping.fullPackage('p', human, '2026-12-01T00:00:00Z'), { beforeManualFlag: true, videoId: 'v' });
  run('copy', 'project.import', null, { name: '跨对象', base64: bytes.toString('base64') });
  const video = mapping.read({ type: 'project', projectId: 'copy' }, human).videos!.find(v => v.item.id === item.id)!;
  expect(mapping.videoClipboardPose('copy', video.item.id, item.versionId, human)).toEqual({ ...pose, ...(clears ? {} : { keepFrame: true }) });
  await mapping.resolveVideoMetadata({ ...command(video.versionId), projectId: 'copy', payload: { id: video.id, field: 'aspect' } }, human, signal);
  const after = mapping.read({ type: 'project', projectId: 'copy' }, human).videos!.find(v => v.id === video.id)!;
  expect(after.item.pose).toEqual(clears ? { ...video.item.pose, height: 514, y: -147 } : video.item.pose);
});

it('缺一条正文撤销的旧包不能把下次正文重做认作撤销', async () => {
  const { mapping, human, create } = compactFixture({ metadataTransport: async () => bili() });
  const run = (projectId: string, type: string, expected: unknown, payload: unknown) =>
    mapping.execute({ commandId: crypto.randomUUID(), projectId, type, expected, payload }, human);
  const state = (projectId: string) => mapping.read({ type: 'project', projectId }, human);
  create('neighbor');
  run('p', 'video.create', null, { id: 'v', url, pose });
  run('p', 'video.resize', state('p').videos![0]!.item.versionId, { id: 'v', pose: { ...pose, width: 320 } });
  const card = state('p').cards[0]!;
  run('p', 'body.edit', card.body.versionId, { id: card.id, blocks: [{ type: 'text', id: 'written', text: '确实改正文' }] });
  run('p', 'video.resize', state('p').videos![0]!.item.versionId, { id: 'v', pose });
  for (const travel of ['undo', 'redo', 'undo', 'undo', 'redo', 'redo']) run('p', 'history.' + travel, state('p').project.revision, {});
  for (let i = 0; i < 41; i++) create('later-' + i);
  const item = state('p').videos![0]!.item;
  const full = extendVideoPackage(mapping.fullPackage('p', human, '2026-12-01T00:00:00Z'), { beforeManualFlag: true });
  const entries = readZip(full), manifest = JSON.parse(entries.get('forkwise-project.json')!.toString());
  const missing = manifest.mapping.changes.find((row: { revision: number }) => row.revision === 10);
  expect(missing.receipt.historyTarget.label).toBe('body.edit');
  manifest.mapping.changes = manifest.mapping.changes.filter((row: unknown) => row !== missing);
  entries.set('forkwise-project.json', Buffer.from(JSON.stringify(manifest)));
  const gap = writeZip([...entries].map(([name, data]) => ({ name, data })));
  for (const [id, bytes] of [['full', full], ['gap', gap]] as const) {
    run(id, 'project.import', null, { name: id, base64: bytes.toString('base64') });
    const video = state(id).videos![0]!;
    expect(mapping.videoClipboardPose(id, item.id, item.versionId, human)).toEqual({ ...pose, keepFrame: true });
    await mapping.resolveVideoMetadata({ ...command(video.versionId), projectId: id, payload: { id: video.id, field: 'aspect' } }, human, signal);
    expect(state(id).videos![0]!.item.pose).toEqual(video.item.pose);
  }
});

it.each(['auto', 'resize', 'missing', 'snapshot'])('旧包仅沿用姿态版本时按该版本的来源处理 %s', async kind => {
  const { mapping, human, create } = compactFixture({ metadataTransport: async () => bili(), bilibiliTransport: async target => {
    if (target.hostname === 'b23.tv') return { ...reply('', 'text/plain', 302), headers: new Headers({ location: url }) };
    if (target.hostname === 'api.bilibili.com') return bili();
    return { ...reply(null, 'text/html'), body: (async function* () {
      yield Buffer.from('<meta property="og:type" content="video.other"><meta property="og:url" content="' + url + '">');
    })() };
  } });
  const run = (projectId: string, type: string, expected: unknown, payload: unknown) =>
    mapping.execute({ commandId: crypto.randomUUID(), projectId, type, expected, payload }, human);
  const state = (projectId: string) => mapping.read({ type: 'project', projectId }, human);
  const read = () => state('p').videos![0]!;
  create('neighbor');
  run('p', 'video.create', null, { id: 'v', url: 'https://b23.tv/mE1QfjS', intent: 'paste', pose });
  const movedFrame = { ...pose, x: 80, y: 90 };
  run('p', 'video.resize', read().item.versionId, { id: 'v', pose: movedFrame });
  const proven = read().item.versionId;
  run('p', 'history.undo', state('p').project.revision, {});
  const resize = kind === 'auto' ? undefined : run('p', 'video.resize', read().item.versionId, { id: 'v', pose: movedFrame });
  const carried = read().item.versionId;
  await mapping.resolveShortLink({ type: 'video.resolve', commandId: 'recognize', projectId: 'p', expected: read().versionId,
    payload: { id: 'v' } }, human, signal);
  expect(read().content.shortLink?.state).toBe('confirmed');
  expect(read().item.versionId).toBe(carried);
  let bytes = extendVideoPackage(mapping.fullPackage('p', human, '2026-12-01T00:00:00Z'), { beforeManualFlag: true });
  if (kind === 'missing' || kind === 'snapshot') {
    const entries = readZip(bytes), manifest = JSON.parse(entries.get('forkwise-project.json')!.toString());
    manifest.mapping.changes = manifest.mapping.changes.filter((row: { revision: number; receipt: { commandId: string } }) =>
      row.revision !== resize!.revision && !(kind === 'snapshot' && row.receipt.commandId === 'recognize'));
    entries.set('forkwise-project.json', Buffer.from(JSON.stringify(manifest)));
    bytes = writeZip([...entries].map(([name, data]) => ({ name, data })));
  }
  run('copy', 'project.import', null, { name: '复制', base64: bytes.toString('base64') });
  const video = state('copy').videos![0]!;
  expect(mapping.videoClipboardPose('copy', video.item.id, proven, human)).toEqual({ ...movedFrame, manualSize: true });
  expect(mapping.videoClipboardPose('copy', video.item.id, carried, human)).toEqual(kind === 'auto' ? pose
    : { ...movedFrame, ...(kind === 'resize' ? { manualSize: true } : { keepFrame: true }) });
  await mapping.resolveVideoMetadata({ ...command(video.versionId), projectId: 'copy', payload: { id: video.id, field: 'aspect' } }, human, signal);
  expect(state('copy').videos![0]!.item.pose).toEqual(kind === 'auto' ? { ...video.item.pose, y: -147, height: 514 } : video.item.pose);
});

it.each(['move', 'resize'])('第三代 %s 撤销后保留未随旧包传递的初始外框', async operation => {
  const { mapping, human, create } = compactFixture({ metadataTransport: async () => bili() });
  const run = (projectId: string, type: string, expected: unknown, payload: unknown) =>
    mapping.execute({ commandId: crypto.randomUUID(), projectId, type, expected, payload }, human);
  const state = (projectId: string) => mapping.read({ type: 'project', projectId }, human);
  const pack = (projectId: string) => mapping.fullPackage(projectId, human, '2026-12-01T00:00:00Z');
  const importAs = (id: string, bytes: Buffer) => run(id, 'project.import', null, { name: id, base64: bytes.toString('base64') });
  create('neighbor');
  run('p', 'video.create', null, { id: 'v', url, pose });
  importAs('second', pack('p'));
  const prev = state('second').videos![0]!, base = { x: 100, y: 108, width: 405, height: 270 };
  run('second', 'video.resize', prev.item.versionId, { id: prev.id, pose: base });
  importAs('third', pack('second'));
  const first = state('third').videos![0]!;
  if (operation === 'move') run('third', 'canvas.move', { [first.item.id]: first.item.versionId },
    { targets: [{ kind: 'video', id: first.id, itemId: first.item.id, x: 191, y: 208 }] });
  else run('third', 'video.resize', first.item.versionId, { id: first.id, pose: { ...base, width: 380, height: 230 } });
  const changed = state('third').videos![0]!.item;
  run('third', 'history.undo', state('third').project.revision, {});
  const undone = state('third').videos![0]!.item;
  const entries = readZip(extendVideoPackage(pack('third'), { beforeManualFlag: true }));
  const manifest = JSON.parse(entries.get('forkwise-project.json')!.toString());
  delete manifest.extensions.forkwiseVideoPlacement;
  entries.set('forkwise-project.json', Buffer.from(JSON.stringify(manifest)));
  importAs('copy', writeZip([...entries].map(([name, data]) => ({ name, data }))));
  const video = state('copy').videos![0]!;
  const clip = (version: string) => mapping.videoClipboardPose('copy', video.item.id, version, human);
  expect(clip(first.item.versionId)).toEqual({ ...base, keepFrame: true });
  expect(clip(undone.versionId)).toEqual({ ...base, keepFrame: true });
  expect(clip(changed.versionId)).toMatchObject(operation === 'move' ? { manualPosition: true } : { manualSize: true });
  await mapping.resolveVideoMetadata({ ...command(video.versionId), projectId: 'copy', payload: { id: video.id, field: 'aspect' } }, human, signal);
  expect(state('copy').videos![0]!.item.pose).toEqual(video.item.pose);
});

it('双代旧包在导入边界保留本代手调与历史版本，继续转出时原始归档不变', async () => {
  const { mapping, human, create, directory } = compactFixture({ metadataTransport: async () => bili() });
  const run = (projectId: string, type: string, expected: unknown, payload: unknown) =>
    mapping.execute({ commandId: crypto.randomUUID(), type, projectId, expected, payload }, human);
  const state = (projectId: string) => mapping.read({ type: 'project', projectId }, human);
  const pack = (projectId: string) => mapping.fullPackage(projectId, human, '2026-12-01T00:00:00Z');
  const importAs = (projectId: string, bytes: Buffer) => run(projectId, 'project.import', null, { name: projectId, base64: bytes.toString('base64') });
  create('card');
  run('p', 'video.create', null, { id: 'v', url, pose });
  importAs('generation-one', extendVideoPackage(pack('p'), { beforeManualFlag: true }));
  const first = state('generation-one').videos![0]!;
  run('generation-one', 'video.resize', first.item.versionId, { id: first.id, pose: { ...pose, width: 360, height: 250 } });
  const resized = state('generation-one').videos![0]!;
  const legacy = extendVideoPackage(pack('generation-one'), { beforeManualFlag: true });
  const manifest = (bytes: Buffer) => JSON.parse(readZip(bytes).get('forkwise-project.json')!.toString('utf8'));
  const source = manifest(legacy);
  expect(source.mapping.history.undo.at(-1).label).toBe('video.resize');
  const old = source.mapping.archive;
  expect(old.changes.length).toBeGreaterThan(0);
  const extension = { title: '保留', nested: [null, 'forkwiseVideoPlacement'] };
  const withManifest = (bytes: Buffer, change: (data: ReturnType<typeof manifest>) => void) => {
    const entries = readZip(bytes), data = manifest(bytes);
    change(data);
    entries.set('forkwise-project.json', Buffer.from(JSON.stringify(data)));
    return writeZip([...entries].map(([name, data]) => ({ name, data })));
  };
  let bytes = withManifest(legacy, data => { data.extensions.otherVendor = extension; });
  for (const projectId of ['generation-two', 'generation-three']) {
    importAs(projectId, bytes);
    const video = state(projectId).videos![0]!;
    expect(mapping.videoClipboardPose(projectId, video.item.id, first.item.versionId, human)).toEqual(first.item.pose);
    expect(mapping.videoClipboardPose(projectId, video.item.id, resized.item.versionId, human)).toEqual({ ...resized.item.pose, manualSize: true });
    expect(mapping.videoClipboardPose(projectId, video.item.id, video.item.versionId, human)).toMatchObject({ manualSize: true, ...videoPoseExtension });
    bytes = pack(projectId);
    const exported = manifest(bytes);
    expect(exported.mapping.archive).toEqual(old);
    expect(exported.extensions.otherVendor).toEqual(extension);
    expect(previewImport(bytes.toString('base64')).gaps.find(gap => gap.includes('不解释这些扩展'))).toBe('本版不解释这些扩展：otherVendor。扩展内容原样保留。');
    const poses = (data: typeof source) => data.mapping.versions.filter((version: { domain: string }) => version.domain === 'pose');
    expect(poses(exported)).toHaveLength(poses(source).length);
    expect(poses(exported)).toEqual(expect.arrayContaining(poses(source)));
    expect(inspectPackage(withManifest(bytes, data => { data.extensions.forkwiseVideoPlacement[0].versions[0][0] = 'missing'; })).failures)
      .toContainEqual(expect.objectContaining({ code: 'VIDEO_PLACEMENT' }));
    expect(manifest(bytes).mapping.history).toEqual({ undo: [], redo: [] });
    await mapping.resolveVideoMetadata({ ...command(video.versionId), projectId, payload: { id: video.id, field: 'aspect' } }, human, signal);
    expect(state(projectId).videos![0]!.item).toEqual(video.item);
  }
  expect(state('generation-one').videos![0]).toEqual(resized);
  const db = new Database(join(directory, 'workspace.sqlite'), { readonly: true });
  try {
    const path = join(directory, 'two-generations.sqlite');
    await writeWorkspaceSnapshot(db, path);
    expect(() => checkWorkspaceRestore(db, path)).not.toThrow();
  } finally { db.close(); }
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

it('两站限制页不取得默认标题或封面，YouTube 不以播放器或缩略图比例代替正片', async () => {
  const yt = readDirectVideoLink('https://youtu.be/M7lc1UVf-VE')!.content;
  const visits: URL[] = [];
  const read: BilibiliTransport = async target => {
    visits.push(target);
    if (target.hostname === 'i.ytimg.com') return reply('unavailable', 'text/plain', 404);
    return reply({ provider_name: 'YouTube', type: 'video', title: '正片', width: 200, height: 100, thumbnail_width: 480, thumbnail_height: 360,
      html: '<iframe src="https://www.youtube.com/embed/M7lc1UVf-VE"></iframe>', thumbnail_url: 'https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg' });
  };
  expect(await fetchVideoMetadata(yt, 'missing', signal, read)).toEqual({ result: { title: '正片' } });
  expect(visits.map(v => v.hostname)).toEqual(['www.youtube.com', 'i.ytimg.com']);
  for (const content of [yt, readDirectVideoLink(url)!.content]) {
    const denied = await fetchVideoMetadata(content, 'missing', signal, async () => reply('<meta property="og:image" content="/default.jpg">', 'text/html'));
    expect(denied).toEqual({ result: {} });
  }
  expect(await fetchVideoMetadata(readDirectVideoLink(url)!.content, 'missing', signal, async () =>
    reply({ code: -404, data: { bvid: id, state: 0, title: '限制', pic: 'https://i0.hdslb.com/bfs/archive/dead.jpg' } }))).toEqual({ result: {} });
});
