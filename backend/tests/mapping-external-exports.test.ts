import Database from 'better-sqlite3';
import { createCanvas } from '@napi-rs/canvas';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { ExternalAction } from '../src/mapping/external-access-contracts.js';
import { EXPORT_COMPLETE_PATH, MAX_EXPORT_UPLOAD, type ExportFormat } from '../src/mapping/external-export-contracts.js';
import { createWorkspaceApp } from '../src/mapping/http.js';
import { closeCompactFixtures, compactFixture } from './compact-fixture.js';

afterEach(closeCompactFixtures);

function fixture(maxSnapshotBytes?: number) {
  let now = Date.now();
  const f = compactFixture({ compact: { clock: () => now, ...(maxSnapshotBytes && { maxSnapshotBytes }) } });
  const origin = 'http://127.0.0.1:32177';
  const app = createWorkspaceApp(f.mapping, origin, () => new Response(''));
  const session = (actions: ExternalAction[]) => {
    const { token, session } = f.mapping.access.openExternal(f.human, 'p', { label: '成品范围', lifetimeMinutes: 60 });
    f.mapping.access.manageExternal(f.human, 'p', session.id, { action: 'approve', scope: { objects: { kind: 'project' }, actions } });
    return { token, sessionId: session.id };
  };
  const proof = (projects: string[] = ['p']) => {
    const token = f.mapping.access.issue('human', projects);
    return { Cookie: 'forkwise_workspace_32177=' + token, 'Sec-Fetch-Site': 'same-origin',
      'X-Forkwise-Workspace-Approval': f.mapping.access.workspaceProof(f.mapping.access.authenticate(token)) };
  };
  async function send(path: string, headers: Record<string, string>, input?: unknown, method = 'POST') {
    const result = await app.request(origin + path, {
      ...(input === undefined ? {} : { method, body: JSON.stringify(input) }),
      headers: { ...(input === undefined ? {} : { Origin: origin, 'Content-Type': 'application/json' }), ...headers },
    });
    return { status: result.status, data: await result.json() };
  }
  const owner = proof();
  const external = (token: string, path: string, input?: unknown) => send('/api/mapping/external-access/projects/p' + path,
    { Authorization: 'Bearer ' + token }, input);
  const share = async (sessionId: string, targets: { kind: string; id: string }[]) => {
    const revision = f.mapping.read({ type: 'project', projectId: 'p' }, f.human).project.revision;
    const result = await send('/api/mapping/projects/p/external-shares', { ...owner, 'Idempotency-Key': crypto.randomUUID() },
      { action: 'share', sessionId, targets, includeAdjacentConnectors: false, revision });
    expect(result.status).toBe(201);
    const { shareId, snapshot } = result.data;
    return { shareId: shareId as string, snapshot: snapshot as string };
  };
  const prepare = (token: string, fixed: { shareId: string; snapshot: string }, format: ExportFormat, requestId = crypto.randomUUID()) =>
    external(token, '/exports', { ...fixed, requestId, format });
  const claim = (headers: Record<string, string> = owner) => send('/api/workspace/external-exports/claim', headers, {});
  const complete = (taskId: string, input: object, headers: Record<string, string> = owner) =>
    send(EXPORT_COMPLETE_PATH, headers, { ...input, projectId: 'p', taskId });
  const apply = (type: string, payload: object, expected: unknown = null) => f.mapping.execute({
    projectId: 'p', commandId: crypto.randomUUID(), type, expected, payload,
  }, f.human);
  return { ...f, session, owner, proof, apply, share, prepare, claim, complete, external, send, advance: (ms: number) => { now += ms; } };
}

it('Markdown 分区列出获准成员和真实子分区，与同 ID 的普通对象保持各自身份', async () => {
  const f = fixture();
  f.create('collisionMember', '获准正文');
  f.create('privateMember', '未选正文');
  const { cards: [card] } = f.mapping.read({ type: 'project', projectId: 'p' }, f.human);
  const item = card!.item;
  const expected = { frame: null, groups: {}, containment: {}, poses: {} };
  f.apply('frame.create', { id: 'parentFrame', parentId: null, itemIds: [item.id], pose: { x: 0, y: 0, width: 420, height: 240 } },
    { ...expected, containment: { [item.id]: null }, poses: { [item.id]: item.versionId } });
  f.apply('frame.create', { id: item.id, parentId: null, itemIds: [], pose: { x: 500, y: 60, width: 140, height: 100 } }, expected);
  f.apply('frame.create', { id: 'childFrame', parentId: 'parentFrame', itemIds: [], pose: { x: 320, y: 20, width: 80, height: 60 } }, expected);
  const { token, sessionId } = f.session(['card.read', 'canvas.read', 'export.markdown']);
  const share = await f.share(sessionId, [{ kind: 'frame', id: 'parentFrame' }, { kind: 'frame', id: item.id }]);
  const task = await f.prepare(token, share, 'markdown');
  const downloaded = await f.external(token, '/exports/' + task.data.taskId + '?format=markdown');
  expect(downloaded.status).toBe(200);
  const text = Buffer.from(downloaded.data.artifact.base64, 'base64').toString('utf8');
  const section = text.split('## 分区\n\n')[1]!.split('\n## ')[0]!;
  expect(section).toMatch(/^- 分区1（parentFrame）\n  - 标题 collisionMember（collisionMember）\n  - 分区3（childFrame）\n- 分区2（/m);
  expect(section).not.toContain('privateMember');
  expect(text).not.toContain('未选正文');
});

it('新审批须同时具备选区读取权限，旧会话如实显示导出不可用', async () => {
  const f = fixture();
  const { session, token } = f.mapping.access.openExternal(f.human, 'p', { label: '只申请成品', lifetimeMinutes: 60 });
  const scope = { objects: { kind: 'project' as const }, actions: ['export.png', 'export.markdown'] as const };
  const approve = (actions: readonly ExternalAction[]) => f.send('/api/mapping/projects/p/external-access', f.owner, {
    sessionId: session.id, decision: { action: 'approve', scope: { ...scope, actions } },
  }, 'PUT');
  expect(await approve(scope.actions)).toMatchObject({ status: 403, data: { code: 'INVALID_SCOPE', message: expect.stringContaining('查阅') } });
  expect(await approve(['canvas.read', 'export.png'])).toMatchObject({ status: 200, data: { effective: {
    actions: ['canvas.read', 'export.png'], confirmation: expect.arrayContaining([{ action: 'export.png', available: true, requirement: 'none' }]),
  } } });
  const database = new Database(join(f.directory, 'workspace.sqlite'));
  try {
    database.prepare("UPDATE sessions SET capabilities=json_set(capabilities, '$.external.approved', json(?)) WHERE actor_id=?")
      .run(JSON.stringify(scope), session.id);
  } finally {
    database.close();
  }
  expect(await f.send('/api/mapping/external-access/self', { Authorization: 'Bearer ' + token })).toMatchObject({
    status: 200, data: { state: 'active', effective: {
      actions: scope.actions, confirmation: scope.actions.map(action => ({ action, available: false, blockedReason: expect.stringContaining('查阅') })),
    } },
  });
});

it('只由获准项目及原领取工作台交付，掉线后换租约并恢复固定任务，过期后旧成品失效', async () => {
  const f = fixture();
  f.create('a');
  const { sessionId, token } = f.session(['card.read', 'export.png']);
  const share = await f.share(sessionId, [{ kind: 'card', id: 'a' }]);
  expect(await f.prepare(token, share, 'markdown')).toMatchObject({ status: 403, data: { code: 'EXTERNAL_SCOPE_FORBIDDEN' } });
  const prepared = await f.prepare(token, share, 'png');
  const taskId = prepared.data.taskId;
  expect(prepared).toMatchObject({ status: 200, data: { status: 'pending' } });
  const path = '/exports/' + taskId + '?format=png';
  expect(await f.claim(f.proof(['elsewhere']))).toEqual({ status: 200, data: null });
  expect(await f.claim({ Cookie: f.owner.Cookie! })).toMatchObject({ status: 403, data: { code: 'WORKSPACE_SESSION_REQUIRED' } });
  const initial = (await f.claim()).data;
  expect(initial).toMatchObject({ taskId, scene: { cards: [{ id: 'a' }] } });
  expect(await f.claim()).toEqual({ status: 200, data: null });
  const base64 = createCanvas(80, 40).toBuffer('image/png').toString('base64');
  const done = (lease: string) => ({ lease, result: { status: 'ready', base64 } });
  expect(await f.complete(taskId, done(initial.lease), f.proof())).toMatchObject({ status: 409, data: { code: 'EXPORT_RENDER_LEASE_INVALID' } });
  f.advance(15_001);
  const next = (await f.claim()).data;
  expect(next).toEqual({ ...initial, lease: expect.any(String) });
  expect(next.lease).not.toBe(initial.lease);
  expect(await f.complete(taskId, done(initial.lease))).toMatchObject({ status: 409, data: { code: 'EXPORT_RENDER_LEASE_INVALID' } });
  expect(await f.complete(taskId, done(next.lease), { ...f.owner, 'Content-Length': String(MAX_EXPORT_UPLOAD + 1) }))
    .toMatchObject({ status: 413, data: { code: 'EXPORT_SIZE_LIMIT', message: expect.stringContaining('缩小选区') } });
  expect(await f.complete(taskId, done(next.lease))).toMatchObject({ status: 200, data: { status: 'ready' } });
  expect(await f.external(token, path)).toMatchObject({ status: 200, data: { artifact: { base64, width: 80, height: 40 } } });
  f.advance(300_000);
  expect(await f.external(token, path)).toMatchObject({ status: 404, data: { code: 'EXPORT_TASK_UNAVAILABLE' } });
});

it('获准素材临时缺失时可补齐后重试，已固定版本仍然使用同一原件', async () => {
  const f = fixture();
  const base64 = createCanvas(40, 60).toBuffer('image/png').toString('base64');
  f.apply('asset.save', { id: 'image-asset', name: 'media.png', mime: 'image/png', base64 });
  f.apply('image.create', { id: 'image', content: { assetId: 'image-asset', crop: { x: 0, y: 0, width: 1, height: 1 } },
    pose: { x: 10, y: 20, width: 80, height: 120, rotation: 0 } });
  const { sessionId, token } = f.session(['canvas.read', 'export.png']);
  const database = new Database(join(f.directory, 'workspace.sqlite'));
  try {
    // Package import preserves unknown source fields in saved objects.
    database.prepare(`UPDATE mapping_images SET value=json_set(value, '$.content.sourceNotes', ?, '$.item.pose.privateSource', ?)
      WHERE project_id=? AND id=?`).run('PRIVATE_EXTENSION_SOURCE', 'PRIVATE_EXTENSION_POSE', 'p', 'image');
    const share = await f.share(sessionId, [{ kind: 'image', id: 'image' }]);
    // Corrupt only this test's original row, then restore its exact bytes and identity.
    const previous = database.prepare('SELECT value FROM mapping_assets WHERE project_id=? AND id=?').get('p', 'image-asset') as { value: string };
    database.prepare('DELETE FROM mapping_assets WHERE project_id=? AND id=?').run('p', 'image-asset');
    const requestId = crypto.randomUUID();
    expect(await f.prepare(token, share, 'png', requestId)).toMatchObject({
      status: 409, data: { code: 'EXPORT_MEDIA_UNAVAILABLE', message: expect.stringContaining('重新分享') },
    });
    database.prepare('INSERT INTO mapping_assets VALUES (?, ?, ?)').run('p', 'image-asset', previous.value);
    const result = await f.prepare(token, share, 'png', requestId);
    expect(result).toMatchObject({ status: 200, data: { status: 'pending', snapshot: share.snapshot } });
    const claim = await f.claim();
    expect(claim).toMatchObject({ status: 200, data: { taskId: result.data.taskId,
      media: [{ id: 'image-asset', base64, mime: 'image/png' }] } });
    expect(JSON.stringify(claim.data)).not.toContain('PRIVATE_EXTENSION');
  } finally {
    database.close();
  }
});

it('超过摘要或投影预算时普通分享仍可读，缩小后可以导出', async () => {
  const f = fixture(8_000);
  const body = '长'.repeat(65_000);
  for (const id of ['a', 'b', 'c']) f.create(id, body);
  const { sessionId, token } = f.session(['card.read', 'canvas.read', 'export.markdown']);
  const targets = ['a', 'b', 'c'].map(id => ({ kind: 'card', id }));
  const large = await f.share(sessionId, targets);
  expect(await f.prepare(token, large, 'markdown')).toMatchObject({ status: 413,
    data: { code: 'EXPORT_SIZE_LIMIT', message: expect.stringContaining('缩小选区') } });
  const small = await f.share(sessionId, targets.slice(0, 1));
  expect(await f.prepare(token, small, 'markdown')).toMatchObject({ status: 200, data: { status: 'ready' } });

  f.apply('stroke.create', { id: 'dense', content: {
    penKind: 'pen', color: '#345678', width: 1, opacity: 1,
    path: Array.from({ length: 700 }, (_, x) => ({ x, y: x / 2 })),
  }, pose: { x: 0, y: 0, width: 780, height: 450 } });
  const dense = await f.share(sessionId, [{ kind: 'stroke', id: 'dense' }]);
  expect(await f.prepare(token, dense, 'markdown')).toMatchObject({ status: 413, data: { code: 'EXPORT_SIZE_LIMIT' } });
  const selection = await f.external(token, '/shares/' + dense.shareId + '/read', { snapshot: dense.snapshot, view: 'selection' });
  expect(selection).toMatchObject({ status: 200, data: { items: [{ id: 'dense', kind: 'stroke' }] } });
});
