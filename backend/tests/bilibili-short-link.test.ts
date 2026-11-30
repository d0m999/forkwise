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
const page = '<meta property="og:type" content="video.other"><meta property="og:url" content="https://www.bilibili.com/video/' + id + '/">';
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
  ['主页', [redirect('https://space.bilibili.com/1024'), html()], { reason: 'non-video' }],
  ['限制', [response(412)], { reason: 'restricted' }],
  ['失效短链', [json('{"code":-404,"message":"啥都木有"}')], { reason: 'unavailable' }],
  ['身份不符', [redirect(landing), html(), json(detail.replace(id, 'BV1xx411c7mD'))], { reason: 'unknown' }],
  ['页面和 API 不同视频', [redirect(landing), html(page.replace(id, 'BV1xx411c7mD')), json()], { reason: 'unknown' }],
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

it.each(['pending', 'link'] as const)('复制 %s 的短链保留输入与意图，两个对象独立识别', async initial => {
  const visits: string[] = [];
  const { mapping, human } = compactFixture({ bilibiliTransport: async url => { visits.push(url.href); return response(404); } });
  const projectId = 'p', signal = new AbortController().signal;
  const read = () => mapping.read({ type: 'project', projectId }, human);
  mapping.execute({ type: 'video.create', commandId: 'created', projectId, expected: null, payload: {
    id: 'v', url: source, intent: 'paste', pose: { x: 0, y: 2, width: 300, height: 180 },
  } }, human);
  const recognize = (id: string, expected: string) => mapping.resolveShortLink({ type: 'video.resolve',
    commandId: crypto.randomUUID(), projectId, expected, payload: { id } }, human, signal);
  if (initial === 'link') await recognize('v', read().videos![0]!.versionId);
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
  expect(read().videos![1]!.content.shortLink?.state).toBe('link');
  expect(visits).toEqual([source]);
});
