import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createWorkspaceApp } from '../src/mapping/http.js';
import { canvasObjectKinds, formatCanvasReference, parseCanvasReference } from '../src/mapping/card-reference.js';
import { checkWorkspaceRestore, writeWorkspaceSnapshot } from '../src/mapping/workspace-backup-snapshot.js';
import { closeCompactFixtures, compactFixture } from './compact-fixture.js';

afterEach(closeCompactFixtures);

function externalShareFixture() {
  let clock = Date.now();
  const f = compactFixture({ compact: { clock: () => clock, snapshotTtlMs: 500 } });
  const { mapping, human } = f;
  const origin = 'http://127.0.0.1:32177';
  const app = createWorkspaceApp(mapping, origin, () => new Response(''));
  const projectId = 'p';
  const execute = (type: string, payload: unknown, expected: unknown = null, project = projectId) =>
    mapping.execute({ projectId: project, commandId: crypto.randomUUID(), type, expected, payload }, human);
  const state = () => mapping.read({ type: 'project', projectId }, human);
  const card = (id: string) => state().cards.find(card => card.id === id)!;
  const session = (label: string, ids: string[]) => {
    const { session, token } = mapping.access.openExternal(human, projectId, { label, lifetimeMinutes: 30 });
    mapping.access.manageExternal(human, projectId, session.id, { action: 'approve', scope: {
      objects: { kind: 'cards', cardIds: ids }, actions: ['card.read', 'canvas.read'],
    } });
    return { sessionId: session.id, token };
  };
  const ownerToken = mapping.access.issue('human', ['*']);
  const cookie = 'forkwise_workspace_32177=' + ownerToken;
  const proof = mapping.access.workspaceProof(mapping.access.authenticate(ownerToken));
  const get = async (path: string, auth: Record<string, string>, payload?: unknown) => {
    const response = await app.request(origin + '/api/mapping' + path, {
      ...(payload === undefined ? {} : { method: 'POST', body: JSON.stringify(payload) }),
      headers: { ...(payload === undefined ? {} : { Origin: origin, 'Content-Type': 'application/json' }), ...auth },
    });
    return { status: response.status, data: await response.json() };
  };
  const owner = { Cookie: cookie, 'Sec-Fetch-Site': 'same-origin', 'X-Forkwise-Workspace-Approval': proof };
  const bearer = (token: string) => ({ Authorization: 'Bearer ' + token });
  const share = (sessionId: string, targets: { kind: string; id: string }[], revision = state().project.revision) =>
    get('/projects/p/external-shares', owner, { action: 'share', sessionId, targets, includeAdjacentConnectors: false, revision });
  const remote = (token: string, shareId: string, route: string, input: unknown) =>
    get('/external-access/projects/p/shares/' + shareId + '/' + route, bearer(token), input);
  return { ...f, projectId, execute, state, card, session, share, remote, get, bearer, owner,
    expire: () => { clock += 501; } };
}

it('授权后才计算简繁、标签、公开图注和完整正文命中，跨查询、范围和会话不能复用续页', async () => {
  const f = externalShareFixture();
  for (const id of ['a', 'b', 'allowed-unshared', 'hidden']) f.create(id);
  const longText = '\uDC00' + '😀'.repeat(138) + '最後命中 ＥＴＦ';
  f.execute('asset.save', { id: 'hidden-asset-id', name: '藏起的图片名.png', mime: 'image/png',
    base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==' });
  f.execute('body.edit', { id: 'a', blocks: [
    { id: 'long', type: 'text', text: longText },
    { id: 'caption', type: 'image', assetId: 'hidden-asset-id', name: '藏起的图片名.png',
      mime: 'image/png', naturalWidth: 1, naturalHeight: 1, width: 200, caption: '圖注命中', alt: '隐藏替代' },
    { id: 'beginning', type: 'text', text: '\uDC00开头命中' },
  ] }, f.card('a').body.versionId);
  for (const id of ['b', 'hidden', 'allowed-unshared']) {
    f.execute('body.edit', { id, text: '最後命中 ETF' }, f.card(id).body.versionId);
    f.execute('thought.title', { id, title: '共同标题' }, f.card(id).versionId);
  }
  f.execute('thought.title', { id: 'a', title: '共同标题' }, f.card('a').versionId);
  f.execute('tag.create', { id: 'public-tag', name: '公开标签', cardId: 'a' }, { cardTags: null });
  f.execute('tag.create', { id: 'hidden-tag', name: '隐私标签', cardId: 'hidden' }, { cardTags: null });
  const session = f.session('for shares', ['a', 'b', 'allowed-unshared']);
  const secondSession = f.session('other', ['a', 'b', 'allowed-unshared']);
  const targets = ['a', 'b', 'hidden'].map(id => ({ kind: 'card', id }));
  const { data: first } = await f.share(session.sessionId, targets);
  const { data: second } = await f.share(session.sessionId, targets.slice(0, 1));
  const query = { snapshot: first.snapshot, text: '共同标题 “最后命中” etf', tagIds: [], limit: 1 };
  const read = (body: unknown) => f.remote(session.token, first.shareId, 'read', body);
  const search = (data: unknown) => f.remote(session.token, first.shareId, 'search', data);
  const firstPage = await search(query);
  expect(firstPage).toMatchObject({ status: 200, data: { totalItems: 2, coverage: { start: 0, end: 1, complete: false } } });
  expect(Buffer.byteLength(JSON.stringify(firstPage.data), 'utf8')).toBe(firstPage.data.bytes);
  const cursor = firstPage.data.nextCursor;
  expect(await search({ ...query, text: '共同标题', cursor })).toMatchObject({ status: 409, data: { code: 'INVALID_CURSOR' } });
  expect(await search({ ...query, tagIds: ['public-tag'], cursor })).toMatchObject({ status: 409, data: { code: 'INVALID_CURSOR' } });
  expect(await f.remote(session.token, second.shareId, 'search', { ...query, cursor })).toMatchObject({ status: 409, data: { code: 'SNAPSHOT_EXPIRED' } });
  expect(await f.remote(session.token, second.shareId, 'search', { ...query, snapshot: second.snapshot, cursor }))
    .toMatchObject({ status: 409, data: { code: 'INVALID_CURSOR' } });
  expect(await f.remote(secondSession.token, first.shareId, 'search', { ...query, cursor }))
    .toMatchObject({ status: 404, data: { code: 'SHARE_UNAVAILABLE' } });
  const remaining = await search({ ...query, cursor });
  expect(remaining).toMatchObject({ status: 200, data: { totalItems: 2, coverage: { start: 1, end: 2, complete: true } } });
  expect(new Set([firstPage.data.items[0].id, remaining.data.items[0].id])).toEqual(new Set(['a', 'b']));
  expect(await search({ ...query, tagIds: ['public-tag'] })).toMatchObject({ data: { totalItems: 1, items: [{ id: 'a' }] } });
  expect(await search({ ...query, tagIds: ['hidden-tag'] })).toMatchObject({ data: { state: 'invalid_tags', totalItems: 0 } });

  const caption = await search({ ...query, text: '“图注命中”' });
  expect(caption).toMatchObject({ data: { totalItems: 1, items: [{ id: 'a', snippets: [{ blockId: 'caption', text: '圖注命中' }] }] } });
  expect(JSON.stringify(caption)).not.toMatch(/hidden-asset-id|藏起的图片名|隐藏替代/);
  const lead = await search({ ...query, text: '“开头命中”' });
  expect(lead.data.items[0].snippets[0]).toMatchObject({ start: 0, text: '\uDC00开头命中' });
  expect(await search({ ...query, text: '隐藏替代' })).toMatchObject({ data: { totalItems: 0 } });
  const block = { snapshot: first.snapshot, view: 'body', cardId: 'a', blockId: 'long', limit: 1 };
  const page1 = await read(block), page2 = await read({ ...block, cursor: page1.data.nextCursor });
  expect(page1).toMatchObject({ status: 200, data: { target: { bodyVersion: f.card('a').body.versionId },
    coverage: { start: 0, end: 1, complete: false }, fidelity: 'visible_text_only' } });
  expect(page1.data.items[0].text + page2.data.items[0].text).toBe(longText);
  expect(await read({ ...block, blockId: 'caption', cursor: page1.data.nextCursor })).toMatchObject({ status: 409 });
  expect(await read({ ...block, budget: 20 })).toMatchObject({ status: 413, data: { code: 'BUDGET_TOO_SMALL' } });
  expect(await read({ ...block, cardId: 'allowed-unshared' })).toMatchObject({ status: 404 });
  const hidden = await f.get('/projects/p/external-shares', f.bearer(session.token), {
    action: 'preview', sessionId: session.sessionId, targets, includeAdjacentConnectors: true,
  });
  expect(hidden).toMatchObject({ status: 403, data: { code: 'EXTERNAL_SCOPE_FORBIDDEN' } });
  expect(await f.get('/projects/p/external-shares', { ...f.owner, 'X-Forkwise-Workspace-Approval': '' }, {
    action: 'share', sessionId: session.sessionId, targets, includeAdjacentConnectors: true, revision: f.state().project.revision,
  })).toMatchObject({ status: 403, data: { code: 'WORKSPACE_SESSION_REQUIRED' } });

  f.expire();
  expect(await read(block)).toMatchObject({ status: 409, data: { code: 'SNAPSHOT_EXPIRED' } });
  expect(await f.remote(session.token, first.shareId, 'open', {}))
    .toMatchObject({ status: 200, data: { shareId: first.shareId, sharedRevision: first.sharedRevision } });
  f.mapping.access.manageExternal(f.human, 'p', session.sessionId, { action: 'revoke' });
  expect(await read(block)).toMatchObject({ status: 403, data: { code: 'EXTERNAL_ACCESS_INACTIVE' } });
});

it('引用区分稳定对象、画布项和可见性，分享用确认修订且备份不携带分享', async () => {
  const f = externalShareFixture();
  f.create('fixture-card');
  f.execute('shape.create', { id: 'fixed/图%', content: { shapeType: 'rectangle', shortText: '可定位' },
    pose: { x: 210, y: 220, width: 100, height: 70 } });
  const shape = f.state().shapes![0]!;
  expect(shape.item.id).not.toBe(shape.id);
  for (const kind of canvasObjectKinds) {
    const ref = { kind, id: shape.id };
    expect(parseCanvasReference(formatCanvasReference('p/项目', ref))).toEqual({ projectId: 'p/项目', ...ref });
  }
  const resolve = (id: string) => '/object-reference?' + new URLSearchParams({
    reference: formatCanvasReference('p', { kind: 'shape', id }),
  });
  expect(await f.get(resolve(shape.id), f.owner)).toMatchObject({ status: 200, data: { availability: 'available', id: shape.id } });
  expect(await f.get(resolve(shape.item.id), f.owner)).toMatchObject({ status: 200, data: { availability: 'not_found' } });
  const session = f.session('shares', ['fixture-card']);
  const targets = [{ kind: 'shape', id: shape.id }];
  const revision = f.state().project.revision;
  f.execute('thought.title', { id: 'fixture-card', title: 'changed' }, f.card('fixture-card').versionId);
  expect(await f.share(session.sessionId, targets, revision)).toMatchObject({ status: 409, data: { code: 'SHARE_REVISION_CHANGED' } });
  const { data: shared } = await f.share(session.sessionId, targets);
  expect(await f.get(resolve(shape.id), f.bearer(session.token))).toMatchObject({ status: 403 });
  const other = f.mapping.access.issue('human', ['elsewhere']);
  expect(await f.get(resolve(shape.id), f.bearer(other))).toMatchObject({ status: 403, data: { code: 'PROJECT_FORBIDDEN' } });
  f.execute('shape.delete', { id: shape.id }, { shape: shape.versionId, pose: shape.item.versionId });
  expect(await f.get(resolve(shape.id), f.owner)).toMatchObject({ status: 200, data: { availability: 'deleted' } });
  const { data: reopened } = await f.remote(session.token, shared.shareId, 'open', {});
  expect(await f.remote(session.token, shared.shareId, 'read', { snapshot: reopened.snapshot, view: 'selection' }))
    .toMatchObject({ data: { items: [{ kind: 'shape', id: shape.id, availability: 'deleted' }] } });
  const directory = mkdtempSync(join(tmpdir(), 'forkwise-share-backup-'));
  const database = new Database(join(f.directory, 'workspace.sqlite'), { fileMustExist: true });
  const target = join(directory, 'backup.sqlite');
  try {
    await writeWorkspaceSnapshot(database, target);
    const exported = new Database(target);
    try {
      expect(exported.prepare('SELECT 1 FROM workspace_external_shares').get()).toBeUndefined();
      expect(exported.prepare('SELECT 1 FROM sessions').get()).toBeUndefined();
      exported.exec('DROP TABLE workspace_external_shares');
    } finally { exported.close(); }
    expect(() => checkWorkspaceRestore(database, target)).not.toThrow();
  } finally {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
