import Database from 'better-sqlite3';
import { createCanvas } from '@napi-rs/canvas';
import { join } from 'node:path';
import { checkWorkspaceRestore, writeWorkspaceSnapshot } from '../src/mapping/workspace-backup-snapshot.js';
import { CoverLicense } from '../src/mapping/video-contracts.js';
import { afterEach, expect, it } from 'vitest';
import { closeCompactFixtures, compactFixture } from './compact-fixture.js';
import { fetchVideoMetadata } from '../src/mapping/video-metadata.js';
import type { BilibiliTransport } from '../src/mapping/bilibili-short-link.js';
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
