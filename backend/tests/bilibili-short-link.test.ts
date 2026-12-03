import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { openMapping } from '../src/mapping/storage.js';
import { writeWorkspaceSnapshot, checkWorkspaceRestore } from '../src/mapping/workspace-backup-snapshot.js';
import { gzipSync } from 'node:zlib';
import { setTimeout as pause } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { resolveBilibiliShortLink, type BilibiliTransport, type SiteResponse } from '../src/mapping/bilibili-short-link.js';
import { compactFixture, closeCompactFixtures } from './compact-fixture.js';
import { verifyPackage } from '../src/mapping/package-verify.js';

const socketLookup = vi.hoisted(() => vi.fn());
vi.mock('node:dns', async importOriginal => ({ ...await importOriginal<typeof import('node:dns')>(), lookup: socketLookup }));
const source = 'https://b23.tv/mE1QfjS';
const id = 'BV1WYJ46PE4S';
const landing = 'https://www.bilibili.com/video/' + id + '/?p=2#t=75';
const page = '<script src="//s1.hdslb.com/bfs/seed/jinkela/risk-captcha-sdk/CaptchaLoader.js"></script><meta property="og:type" content="video.other"><meta property="og:url" content="https://www.bilibili.com/video/' + id + '/">';
const detail = JSON.stringify({ code: 0, data: { bvid: id, state: 0, pages: [{ page: 1 }, { page: 2 }] } });
function response(status: number, body: string | Buffer = '', headers: Record<string, string> = {}): SiteResponse {
  return { status, headers: new Headers(headers), body: (async function* () { yield Buffer.from(body); })(), close() {} };
}
const redirect = (location: string) => response(302, '', { location });
const html = (body = page) => response(200, body, { 'content-type': 'text/html' });
const json = (body = detail) => response(200, body, { 'content-type': 'application/json' });

afterEach(closeCompactFixtures);
it('实际 HTTPS 连接的解析回调拒绝非公开测试网地址', async () => {
  socketLookup.mockImplementationOnce((_host, _family, callback) => callback(null, '192.0.2.8', 4));
  expect(await resolveBilibiliShortLink(source, new AbortController().signal)).toEqual({ reason: 'destination' });
  expect(socketLookup).toHaveBeenCalledWith('b23.tv', { family: 4 }, expect.any(Function));
});

it.each([
  ['正常', [redirect(landing), html(), json()], { contentId: id, part: 2, startSeconds: 75 }],
  ['站点返回长 AV', [redirect('https://www.bilibili.com/video/av7189199917703859514'), html(),
    json('{"code":0,"data":{"aid":7189199917703859514,"bvid":"BV1WYJ46PE4S","state":0,"pages":[{}]}}')], { contentId: 'av7189199917703859514', part: null, startSeconds: null }],
  ['个人空间', [redirect('https://space.bilibili.com/1024'), html('<script src="//s1.hdslb.com/bfs/static/shanks/fresh-space/assets/index.js"></script>')], { reason: 'non-video' }],
  ['限制', [response(412)], { reason: 'restricted' }],
  ['失效短链', [json('{"code":-404,"message":"啥都木有"}')], { reason: 'unavailable' }],
  ['身份不符', [redirect(landing), html(), json(detail.replace(id, 'BV1xx411c7mD'))], { reason: 'unknown' }],
  ['页面和 API 不同视频', [redirect(landing), html(page.replace(id, 'BV1xx411c7mD')), json()], { reason: 'unknown' }],
  ['官站已下架稿件', [redirect('https://www.bilibili.com/video/av1/'), html('<script>window.__INITIAL_STATE__={"error":{"code":404,"trueCode":62002,"message":"稿件不可见"}};(function(){})();</script>')], { reason: 'unavailable' }],
  ['普通脚本文字不能判断稿件下架', [redirect('https://www.bilibili.com/video/av1/'), html('<script>const other={"error":{"code":404,"trueCode":62002}};</script>')], { reason: 'unknown' }],
  ['200 错误页', [redirect(landing), html('<title>视频</title>')], { reason: 'unknown' }],
  ['业务错误页', [redirect(landing), html(), json('{"code":-403,"data":null}')], { reason: 'restricted' }],
  ['非视频外跳', [redirect('https://example.org/other')], { reason: 'destination' }],
  ['非标准端口', [redirect('https://www.bilibili.com:8443/video/' + id)], { reason: 'destination' }],
  ['跨协议', [redirect('file:///public-sample')], { reason: 'destination' }],
  ['query 不能确定身份', [html('<title>BV1WYJ46PE4S</title>')], { reason: 'unknown' }],
  ['循环', [redirect(source)], { reason: 'destination' }],
  ['跳数', Array.from({ length: 6 }, (_, index) => redirect(source + index)), { reason: 'limit' }],
  ['响应过大', [redirect(landing), html('a'.repeat(1024 * 1024 + 1))], { reason: 'limit' }],
] as const)('%s 逐跳读取后只接受站点确认的同一视频', async (_, input, expected) => {
  const seen: string[] = [];
  const result = await resolveBilibiliShortLink(source, new AbortController().signal, async url => {
    seen.push(url.href);
    const value = input[seen.length - 1];
    if (!value) throw new Error('unexpected request');
    return value;
  });
  expect(result).toEqual(expected);
  expect(seen).toHaveLength(input.length);
  expect(seen.every(value => !value.startsWith('https://example.org'))).toBe(true);
});

const script = (module: string) => '<script src="//s1.hdslb.com/' + module + '"></script>';
it.each([
  ['https://www.bilibili.com/', '<link rel="canonical" href="https://www.bilibili.com/">' + script('laputa-home/index.js')],
  ['https://m.bilibili.com/', '<link rel="canonical" href="https://m.bilibili.com/">' + script('mobile-home/index.js')],
  ['https://space.bilibili.com/2/upload/video', script('fresh-space/index.js')],
  ['https://space.bilibili.com/2/favlist', script('fresh-space/index.js')],
  ['https://space.bilibili.com/1024/dynamic', script('fresh-space/index.js')],
  ['https://m.bilibili.com/space/1024', script('fresh-space/index.js')],
  ['https://t.bilibili.com/1024', script('dyn-detail/index.js')],
  ['https://live.bilibili.com/1024', '<meta name="application-name" content="哔哩哔哩直播">' + script('bilibili-live-player/room-player.js')],
])('同一落点 %s 须用实际页面区分非视频、限制与未知', async (url, content) => {
  for (const [markup, reason] of [[content, 'non-video'], [script('risk-captcha/index.js'), 'restricted'],
    ['<title>登录</title>', 'unknown'], ['<title>个人空间</title>', 'unknown']]) {
    expect(await resolveBilibiliShortLink(source, new AbortController().signal, async hop =>
      hop.hostname === 'b23.tv' ? redirect(url) : html(markup))).toEqual({ reason });
  }
});

it('压缩内容也受解压后大小限制', async () => {
  const compressed = gzipSync(Buffer.alloc(1024 * 1024 + 1));
  const result = await resolveBilibiliShortLink(source, new AbortController().signal, async url =>
    url.hostname === 'b23.tv' ? redirect(landing) : response(200, compressed, { 'content-type': 'text/html', 'content-encoding': 'gzip' }));
  expect(result).toEqual({ reason: 'limit' });
});

it('整个展开过程共用真实超时，持续等待时返回未知原因', async () => {
  const start = Date.now();
  const result = await resolveBilibiliShortLink(source, new AbortController().signal, async (_, signal) => {
    await pause(12000, undefined, { signal });
    return html();
  });
  expect(result).toEqual({ reason: 'timeout' });
  expect(Date.now() - start).toBeLessThan(11500);
}, 15000);

it.each(['undo-create', 'delete', 'delete-undo', 'retry'] as const)('旧请求在 %s 之后实际返回也不能写入', async scenario => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const bilibiliTransport: BilibiliTransport = async url => {
    if (url.hostname === 'b23.tv') { await gate; return redirect(landing); }
    return url.hostname === 'api.bilibili.com' ? json() : html();
  };
  const { mapping, human, agent } = compactFixture({ bilibiliTransport });
  const projectId = 'p';
  const run = (type: string, expected: unknown, payload: unknown) => mapping.execute({
    commandId: crypto.randomUUID(), projectId, type, expected, payload,
  }, human);
  const read = () => mapping.read({ type: 'project', projectId }, human);
  const travel = (direction: string) => run('history.' + direction, read().project.revision, {});
  run('video.create', null, { id: 'v', url: source, intent: 'paste', pose: { x: 23, y: 4, width: 300, height: 180 } });
  const first = read().videos![0]!;
  const resolve = { commandId: 'site-result', projectId, type: 'video.resolve', expected: first.versionId, payload: { id: first.id } };
  const signal = new AbortController().signal;
  await expect(mapping.resolveShortLink(resolve, agent, signal)).rejects.toThrow();
  expect(() => mapping.execute(resolve, human)).toThrow();
  const old = mapping.resolveShortLink(resolve, human, signal);
  if (scenario === 'undo-create') travel('undo');
  else if (scenario === 'retry') run('video.retry', first.versionId, { id: first.id });
  else {
    const item = first.item.id;
    run('canvas.delete-selection', { groups: {}, containment: { [item]: null }, connectors: {},
      items: { [item]: { kind: 'video', video: first.versionId, pose: first.item.versionId } } }, { groupIds: [], directItemIds: [item] });
    if (scenario === 'delete-undo') travel('undo');
  }
  const current = read();
  release();
  await old;
  expect(read()).toEqual(current);
  if (scenario === 'undo-create' || scenario === 'delete') expect(current.videos).toEqual([]);
  else {
    const restored = current.videos![0]!;
    expect(restored.versionId).not.toBe(first.versionId);
    expect(restored).toMatchObject({ id: first.id, item: { id: first.item.id }, content: { shortLink: { state: 'pending' } } });
    await mapping.resolveShortLink({ ...resolve, commandId: 'new-result', expected: restored.versionId }, human, signal);
    expect(read().videos![0]!.content).toMatchObject({ contentId: id, shortLink: { state: 'confirmed' } });
  }
});

it('已识别内容随创建撤销重做恢复，历史、快照和项目包沿用原对象', async () => {
  const visits: string[] = [];
  const { mapping, human } = compactFixture({ bilibiliTransport: async url => {
    visits.push(url.href);
    return url.hostname === 'b23.tv' ? redirect(landing) : url.hostname === 'api.bilibili.com' ? json() : html();
  } });
  const projectId = 'p';
  const read = () => mapping.read({ type: 'project', projectId }, human);
  mapping.execute({ type: 'video.create', commandId: 'created', projectId, expected: null, payload: {
    id: 'v', url: source, intent: 'paste', pose: { x: 0, y: 2, width: 300, height: 180 },
  } }, human);
  const created = read().videos![0]!;
  await mapping.resolveShortLink({ type: 'video.resolve', commandId: 'resolve', projectId,
    expected: created.versionId, payload: { id: created.id } }, human, new AbortController().signal);
  const settled = read().videos![0]!;
  expect(settled.content).toMatchObject({ contentId: id, part: 2, startSeconds: 75, shortLink: { state: 'confirmed' } });
  expect(settled.item).toEqual(created.item);
  expect(mapping.read({ type: 'history', projectId }, human).undo.map(a => a.label)).toEqual(['video.create']);
  for (const direction of ['undo', 'redo']) mapping.execute({ type: 'history.' + direction, commandId: direction,
    projectId, expected: read().project.revision, payload: {} }, human);
  expect(read().videos).toMatchObject([{ id: created.id, item: { id: created.item.id }, content: settled.content }]);
  expect(visits).toHaveLength(3);
  expect(verifyPackage(mapping.fullPackage(projectId, human, '2026-12-01T00:00:00Z'))).toEqual([]);
});

it('复制待识别短链保留输入与意图，副本回退后撤销重做仍是独立链接卡片', async () => {
  const visits: string[] = [];
  const { mapping, human } = compactFixture({ bilibiliTransport: async url => { visits.push(url.href); return response(404); } });
  const projectId = 'p', signal = new AbortController().signal;
  const read = () => mapping.read({ type: 'project', projectId }, human);
  mapping.execute({ type: 'video.create', commandId: 'created', projectId, expected: null, payload: {
    id: 'v', url: source, intent: 'paste', pose: { x: 0, y: 2, width: 300, height: 180 },
  } }, human);
  const recognize = (id: string, expected: string) => mapping.resolveShortLink({ type: 'video.resolve',
    commandId: crypto.randomUUID(), projectId, expected, payload: { id } }, human, signal);
  const original = read().videos![0]!;
  mapping.execute({ type: 'canvas.duplicate', commandId: 'copy', projectId,
    expected: { cards: {}, texts: {}, shapes: {}, images: {}, strokes: {}, connectors: {}, anchors: {},
      videos: { v: { content: original.versionId, pose: original.item.versionId } } },
    payload: { objects: [{ kind: 'video', id: 'v', copyId: 'copy' }], connectors: [] } }, human);
  const copy = read().videos![1]!;
  expect(copy.content).toEqual(original.content);
  expect(copy.item.id).not.toBe(original.item.id);
  expect(copy.versionId).not.toBe(original.versionId);
  await recognize('copy', copy.versionId);
  expect(read().videos![0]).toEqual(original);
  expect(read().videos).toEqual([original]);
  const card = read().cards[0]!;
  expect(card.item.id).toBe(copy.item.id);
  expect(card.body.blocks[0]).toMatchObject({ text: source, marks: [{ type: 'link', value: source }] });
  for (const type of ['history.undo', 'history.redo']) {
    mapping.execute({ type, commandId: type, projectId, expected: read().project.revision, payload: {} }, human);
    expect(read().videos).toEqual([original]);
    expect(read().cards).toHaveLength(type === 'history.undo' ? 0 : 1);
  }
  expect(read().cards[0]).toMatchObject({ id: card.id, body: { blocks: card.body.blocks } });
  expect(visits).toEqual([source]);
});

it('移动中的视频回退为链接卡片，混合移动、连线、复制、保存导入和创建历史维持同一摆放', async () => {
  const visits: string[] = [];
  const { mapping, human, create } = compactFixture({ bilibiliTransport: async url => { visits.push(url.href); return response(404); } });
  const projectId = 'p';
  const read = () => mapping.read({ type: 'project', projectId }, human);
  const run = (type: string, expected: unknown, payload: unknown) => mapping.execute({
    type, expected, payload, projectId, commandId: crypto.randomUUID(),
  }, human);
  const travel = (direction: string) => run('history.' + direction, read().project.revision, {});
  create('neighbor');
  const neighbor = read().cards[0]!, pose = { x: 11, y: 22, width: 300, height: 170 };
  run('video.create', null, { id: 'video', url: source, intent: 'paste', pose });
  const video = read().videos![0]!;
  run('canvas.move', { [video.item.id]: video.item.versionId, [neighbor.item.id]: neighbor.item.versionId }, { targets: [
    { kind: 'video', id: video.id, itemId: video.item.id, x: 115, y: 135 },
    { kind: 'card', id: neighbor.id, itemId: neighbor.item.id, x: 5, y: 15 },
  ] });
  const moved = read().videos![0]!, end = { kind: 'bound', itemId: video.item.id, side: 'right' };
  run('connector.create', null, { id: 'line', path: 'straight', start: { kind: 'bound', itemId: neighbor.item.id, side: 'left' }, end });
  const resolved = await mapping.resolveShortLink({ type: 'video.resolve', commandId: 'resolve', projectId,
    expected: video.versionId, payload: { id: video.id } }, human, new AbortController().signal);
  const card = read().cards.find(c => c.item.id === video.item.id)!;
  const { autoFit, ...movedCardPose } = moved.item.pose;
  expect(autoFit).toBe(true);
  expect(card.item.pose).toEqual(movedCardPose);
  expect(card.item).toMatchObject({ createdOrder: moved.item.createdOrder });
  expect(read().connectors![0]!.end).toEqual(end);
  expect(resolved).toMatchObject({ deletedIds: [video.id], changedIds: [video.id, card.id, card.body.id, video.item.id] });
  expect(read().videos).toEqual([]);
  const versions = { thought: card.versionId, body: card.body.versionId, pose: card.item.versionId, appearance: null, cardTags: null };
  run('canvas.duplicate', { cards: { [card.id]: versions }, texts: {}, shapes: {}, images: {}, strokes: {}, connectors: {}, anchors: {} },
    { objects: [{ kind: 'card', id: card.id, copyId: 'link-copy' }], connectors: [] });
  expect(read().cards.find(c => c.id === 'link-copy')!.body.blocks[0]).toMatchObject({ text: source, marks: card.body.blocks[0]!.marks });
  travel('undo');
  const bytes = mapping.fullPackage(projectId, human, '2026-12-01T00:00:00Z');
  expect(verifyPackage(bytes)).toEqual([]);
  mapping.execute({ type: 'project.import', commandId: 'import', projectId: 'other', expected: null,
    payload: { name: '链接副本', base64: bytes.toString('base64') } }, human);
  const imported = mapping.read({ type: 'project', projectId: 'other' }, human);
  expect(imported.videos).toEqual([]);
  expect(imported.cards.some(c => c.body.blocks[0]?.text === source)).toBe(true);
  travel('undo'); // 连线
  travel('undo'); // 混合移动
  const current = () => read().cards.find(c => c.id === card.id);
  expect(current()?.item.pose).toEqual(pose);
  expect(read().cards.find(c => c.id === neighbor.id)?.item.pose).toEqual(neighbor.item.pose);
  const removed = travel('undo'); // 创建
  expect(removed.deletedIds?.sort()).toEqual([card.id, card.item.id, card.body.id].sort());
  expect(current()).toBeUndefined();
  travel('redo');
  expect(current()).toMatchObject({ id: card.id, item: { id: video.item.id, pose }, body: { blocks: card.body.blocks } });
  travel('redo');
  expect(current()?.item.pose).toEqual(movedCardPose);
  travel('redo');
  expect(read().connectors![0]!.end).toEqual(end);
  const restored = current()!;
  run('canvas.delete-selection', { groups: {}, containment: { [restored.item.id]: null },
    connectors: { line: read().connectors![0]!.versionId },
    items: { [restored.item.id]: { kind: 'card', thought: restored.versionId, body: restored.body.versionId,
      pose: restored.item.versionId, appearance: null, cardTags: null } } },
    { groupIds: [], directItemIds: [restored.item.id] });
  expect(current()).toBeUndefined();
  travel('undo');
  expect(current()?.body.blocks).toEqual(card.body.blocks);
  expect(read().connectors![0]!.end).toEqual(end);
  expect(visits).toEqual([source]);
});

it('识别先核对命令回执，同一输入重放与同 ID 冲突均不会访问站点', async () => {
  const visit = vi.fn(async () => response(404));
  const { mapping, human } = compactFixture({ bilibiliTransport: visit });
  const projectId = 'p', signal = new AbortController().signal;
  const read = () => mapping.read({ type: 'project', projectId }, human);
  for (const id of ['v', 'other']) mapping.execute({ type: 'video.create', commandId: id, projectId, expected: null,
    payload: { id, url: source, pose: { x: 1, y: 2, width: 300, height: 170 } } }, human);
  const [v, other] = read().videos!;
  const command = { type: 'video.resolve', commandId: 'result', projectId, expected: v!.versionId, payload: { id: v!.id } };
  const result = await mapping.resolveShortLink(command, human, signal);
  expect(await mapping.resolveShortLink(command, human, signal)).toEqual(result);
  for (const expected of [v!.versionId, other!.versionId])
    await expect(mapping.resolveShortLink({ ...command, expected, payload: { id: other!.id } }, human, signal))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_MISMATCH' });
  expect(visit).toHaveBeenCalledTimes(1);
});

it('识别结果在两次同组标题输入之间送达，撤销保留编辑前标题', async () => {
  const { mapping, human, create } = compactFixture({ bilibiliTransport: async () => response(404) });
  const projectId = 'p';
  const read = () => mapping.read({ type: 'project', projectId }, human);
  create('card');
  mapping.execute({ type: 'video.create', commandId: 'v', projectId, expected: null,
    payload: { id: 'v', url: source, pose: { x: 1, y: 2, width: 300, height: 170 } } }, human);
  const title = (value: string) => mapping.execute({ type: 'thought.title', commandId: value, projectId,
    editGroup: 'session-title', expected: read().cards[0]!.versionId, payload: { id: 'card', title: value } }, human);
  title('需');
  await mapping.resolveShortLink({ type: 'video.resolve', commandId: 'received', projectId,
    expected: read().videos![0]!.versionId, payload: { id: 'v' } }, human, new AbortController().signal);
  title('需求观察');
  mapping.execute({ type: 'history.undo', commandId: 'undo', projectId, expected: read().project.revision, payload: {} }, human);
  expect(read().cards[0]!.title).toBe('标题 card');
  expect(read().videos![0]!.content.shortLink?.state).toBe('original-page');
});

it.each(['confirmed', 'card'] as const)('撤销创建后的备份重做 %s 不出网，拒绝缺少识别回执、引用或输出版本', async terminal => {
  const visits: string[] = [];
  const bilibiliTransport: BilibiliTransport = async url => {
    visits.push(url.href);
    if (terminal === 'card') return response(404);
    return url.hostname === 'b23.tv' ? redirect(landing) : url.hostname === 'api.bilibili.com' ? json() : html();
  };
  const { mapping, human, directory, create } = compactFixture({ bilibiliTransport });
  const projectId = 'p', read = () => mapping.read({ type: 'project', projectId }, human);
  create('neighbor', '独立卡片');
  mapping.execute({ type: 'video.create', commandId: 'create', projectId, expected: null, payload: {
    id: 'v', url: source, intent: 'paste', pose: { x: 12, y: 13, width: 300, height: 180 },
  } }, human);
  await mapping.resolveShortLink({ type: 'video.resolve', commandId: 'result', projectId,
    expected: read().videos![0]!.versionId, payload: { id: 'v' } }, human, new AbortController().signal);
  const settled = read();
  const card = settled.cards.find(c => c.id !== 'neighbor');
  const version = terminal === 'card' ? card!.body.versionId : settled.videos![0]!.versionId;
  mapping.execute({ type: 'history.undo', commandId: 'undo', projectId, expected: settled.project.revision, payload: {} }, human);
  const restore = join(directory, 'restored');
  mkdirSync(restore, { mode: 0o700 });
  const path = join(restore, 'workspace.sqlite');
  const db = new Database(join(directory, 'workspace.sqlite'), { readonly: true, fileMustExist: true });
  try {
    await writeWorkspaceSnapshot(db, path);
    expect(() => checkWorkspaceRestore(db, path)).not.toThrow();
    const identityCases = card ? ['video-id', 'card-id', 'body-id', 'item-id']
      : ['video-id', 'receipt-deletion', 'change-deletion', 'both-deletion'];
    for (const damage of ['receipt', 'reference', 'version', ...identityCases]) {
      const damaged = join(directory, damage + '.sqlite');
      await writeWorkspaceSnapshot(db, damaged);
      const snapshot = new Database(damaged, { fileMustExist: true });
      try {
        if (damage === 'receipt') snapshot.prepare("DELETE FROM mapping_receipts WHERE command_id='result'").run();
        else if (damage === 'reference') snapshot.prepare("UPDATE mapping_history SET value=json_remove(value,'$.redo[0].videoResults') WHERE project_id='p'").run();
        else if (damage.endsWith('-id')) {
          const offset = ['video-id', 'card-id', 'body-id', 'item-id'].indexOf(damage);
          const field = '$.changedIds[' + offset + ']';
          for (const table of ['mapping_receipts', 'mapping_changes'])
            snapshot.prepare(`UPDATE ${table} SET receipt=json_set(receipt,?,'neighbor') WHERE json_extract(receipt,'$.commandId')='result'`).run(field);
        } else if (damage.endsWith('-deletion')) {
          const tables = damage === 'both-deletion' ? ['mapping_receipts', 'mapping_changes']
            : [damage === 'receipt-deletion' ? 'mapping_receipts' : 'mapping_changes'];
          for (const table of tables)
            snapshot.prepare(`UPDATE ${table} SET receipt=json_set(receipt,'$.deletedIds',json_array('neighbor'))
              WHERE json_extract(receipt,'$.commandId')='result'`).run();
        } else {
          const trigger = String(snapshot.prepare("SELECT sql FROM sqlite_schema WHERE name='mapping_versions_no_delete'").pluck().get());
          snapshot.exec('DROP TRIGGER mapping_versions_no_delete');
          snapshot.prepare('DELETE FROM mapping_versions WHERE version_id=?').run(version);
          snapshot.exec(trigger);
        }
      } finally { snapshot.close(); }
      expect(() => checkWorkspaceRestore(db, damaged)).toThrow(expect.objectContaining({ code: 'BACKUP_DATABASE_INTEGRITY' }));
    }
    const restored = openMapping(restore, { bilibiliTransport });
    try {
      const actor = restored.access.authenticate(restored.access.issue('human', ['*']));
      const read = () => restored.read({ type: 'project', projectId }, actor);
      const count = visits.length;
      restored.execute({ type: 'history.redo', commandId: 'redo', projectId, expected: read().project.revision, payload: {} }, actor);
      if (terminal === 'card') {
        expect(read().videos).toEqual([]);
        expect(read().cards.find(c => c.id === card!.id)).toMatchObject({ body: { blocks: card!.body.blocks } });
      } else {
        expect(read().videos![0]!.content).toEqual(settled.videos![0]!.content);
        const [recognized] = restored.observe({ projectId, afterRevision: settled.project.revision - 1 }, actor).changes;
        expect(recognized).toMatchObject({ commandId: 'result', changedIds: ['v'], deletedIds: [] });
      }
      expect(read().cards.find(c => c.id === 'neighbor')).toEqual(settled.cards.find(c => c.id === 'neighbor'));
      expect(visits).toHaveLength(count);
    } finally { restored.close(); }
  } finally { db.close(); }
});
