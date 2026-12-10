import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { serve } from '@hono/node-server';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { lstatSync, mkdtempSync, rmSync } from 'node:fs';
import { get } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createWorkspaceApp } from '../src/mapping/http.js';
import { openMapping } from '../src/mapping/storage.js';
import type { ExternalScope } from '../src/mapping/external-access-contracts.js';

it('正式 stdio 与回环 HTTP 共用会话与卡片授权，丢失回执可重试，撤销和离线重开持续生效', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'forkwise-external-access-'));
  let mapping = openMapping(directory);
  let app: ReturnType<typeof createWorkspaceApp>;
  const listener = serve({ hostname: '127.0.0.1', port: 0, fetch: request => app.fetch(request) });
  if (!listener.listening) await once(listener, 'listening');
  const port = (listener.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;
  app = createWorkspaceApp(mapping, origin, () => new Response(''));
  const ownerToken = mapping.access.issue('human', ['*']);
  let owner = mapping.access.authenticate(ownerToken);
  const self = '/api/mapping/external-access/self';
  const project = '/api/mapping/projects/p';
  const management = project + '/external-access';
  const execute = '/api/mapping/execute';
  const proofs = new Map<string, string>();
  const apply = (type: string, expected: unknown, payload: object, projectId = 'p') =>
    mapping.execute({ commandId: crypto.randomUUID(), type, expected, payload, projectId }, owner);
  const card = (id: string) => {
    const identity = mapping.read({ type: 'card.identity', projectId: 'p', id }, owner);
    if (identity.availability !== 'available') throw new Error('missing test card ' + id);
    return identity.card;
  };
  const http = async (path: string, { token, cookie, data, method = data === undefined ? 'GET' : 'POST', extra = {} }:
    { token?: string; cookie?: string; data?: unknown; method?: string; extra?: Record<string, string> } = {}) => {
    const response = await fetch(origin + path, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(cookie ? { Cookie: cookie, 'Sec-Fetch-Site': 'same-origin' } : {}),
        ...(cookie && proofs.has(cookie) ? { 'X-Forkwise-Workspace-Approval': proofs.get(cookie)! } : {}),
        ...(method !== 'GET' ? { Origin: origin } : {}),
        ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...extra,
      },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    return { status: response.status, body: await response.json(), cookies: response.headers.getSetCookie() };
  };
  async function browserCookie(token: string) {
    const session = await http('/api/session', { token, method: 'POST', extra: { 'Sec-Fetch-Site': 'same-origin' } });
    expect(session.status).toBe(200);
    expect(session.cookies).toHaveLength(1);
    expect(session.body).toEqual({ authorized: true });
    const cookie = session.cookies[0]!.split(';')[0]!;
    proofs.set(cookie, mapping.access.workspaceProof(mapping.access.authenticate(token)));
    expect(cookie).not.toContain(proofs.get(cookie)!);
    return cookie;
  }
  const clients: { client: Client; transport: StdioClientTransport }[] = [];
  async function mcp(token: string) {
    const client = new Client({ name: 'external-access-test', version: '1.0.0' });
    const transport = new StdioClientTransport({
      command: process.execPath, args: ['--import', 'tsx', 'src/mcp.ts'], cwd: process.cwd(),
      env: { PATH: process.env.PATH ?? '', FORKWISE_URL: origin, FORKWISE_AGENT_TOKEN: token }, stderr: 'pipe',
    });
    clients.push({ client, transport });
    await client.connect(transport);
    return (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
  }
  const scope = (cardIds: string[]): ExternalScope => ({ actions: ['card.read'], objects: { kind: 'cards', cardIds } });
  try {
    for (const id of ['p', 'private']) apply('project.create', null, { name: id }, id);
    const bytes = Buffer.from('%PDF-1.7\nsynthetic original', 'utf8');
    const pdfVersion = createHash('sha256').update(bytes).digest('hex');
    apply('asset.save', null, { id: 'source-original', kind: 'file', mime: 'application/pdf',
      name: 'PRIVATE_ORIGINAL.pdf', base64: bytes.toString('base64') });
    for (const [id, title, value] of [
      ['in-a', 'visible shared fixture', 'one'],
      ['in-b', 'visible shared fixture', 'two'],
      ['out', 'PRIVATE_NEIGHBOUR shared fixture', 'PRIVATE_BODY'],
      ['followed', 'follower test', ''],
    ] as const)
      apply('thought.create', null, { id, title, text: value, x: 0, y: 0,
        ...(id === 'in-a' ? { attachment: { assetId: 'source-original', name: 'PRIVATE_ORIGINAL.pdf' } } : {}) });
    apply('thought.create', null, { id: 'other-card', title: 'PRIVATE_PROJECT', text: 'outside', x: 0, y: 0 }, 'private');
    apply('tag.create', { cardTags: null }, { id: 'kept-tag', name: 'visible tag', cardId: 'in-a' });
    apply('tag.create', { cardTags: null }, { id: 'hidden-tag', name: 'PRIVATE_TAG', cardId: 'out' });
    apply('body.edit', card('in-b').body.versionId, { id: 'in-b', blocks: [
      { id: 'heading', type: 'heading', level: 2, text: 'Heading' },
      { id: 'list', type: 'listItem', listType: 'todo', checked: true, text: 'Item' },
      { id: 'quote', type: 'quote', text: 'Quote' },
    ] });
    apply('search.save', null, { query: { text: 'PRIVATE_QUERY', tagIds: ['hidden-tag'] } });

    let cookie = await browserCookie(ownerToken);
    const open = async (label: string, path = management) => {
      const opened = await http(path, { cookie, data: { label, lifetimeMinutes: 30 } });
      expect(opened).toMatchObject({ status: 201, body: { session: { state: 'pending', effective: null } } });
      return opened.body as { token: string; session: { id: string } };
    };
    const decide = (sessionId: string, decision: object, path = management) =>
      http(path, { cookie, method: 'PUT', data: { sessionId, decision } });
    const restricted = await open('narrow');
    const broad = await open('broad');
    const privateSession = await open('private session', '/api/mapping/projects/private/external-access');
    const cancelled = await open('cancelled');
    const expired = await open('expired');
    const readOnlyTwin = await open('same scope');
    const run = await mcp(restricted.token);

    expect(await run('forkwise_external_access')).toMatchObject({ structuredContent: { response: {
      id: restricted.session.id, projectId: 'p', state: 'pending', effective: null,
    } } });
    expect((await http(project + '/map?view=index', { token: restricted.token })).status).toBe(403);
    expect((await http(management, { token: ownerToken, extra: { 'Sec-Fetch-Site': 'same-origin' } })).status).toBe(403);
    expect((await http(management, { cookie, extra: { 'X-Forkwise-Workspace-Approval': '' } })).status).toBe(403);
    expect((await http(management, { cookie, extra: { 'Sec-Fetch-Site': 'cross-site' } })).status).toBe(403);
    const wrongHost = await new Promise<number | undefined>((resolve, reject) => {
      get(origin + management, { headers: { Host: 'forged.invalid:' + port, Cookie: cookie } }, response => {
        response.resume();
        resolve(response.statusCode);
      }).on('error', reject);
    });
    expect(wrongHost).toBe(403);

    expect(await run('forkwise_request_external_access', { scope: { actions: ['card.read'], objects: { kind: 'project' } } }))
      .toMatchObject({ structuredContent: { response: { state: 'pending', effective: null, requested: { objects: { kind: 'project' } } } } });
    const bodyId = card('in-a').body;
    const bodyTarget = { cardId: 'in-a', blockId: bodyId.blocks[0]!.id, bodyVersionId: bodyId.versionId, range: { start: 0, end: 1 } };
    const limits: ExternalScope = { ...scope(['in-a', 'in-b']), actions: ['card.read', 'body.patch', 'card.title', 'canvas.layout',
      'candidate.add', 'pdf.segment', 'export.markdown'],
      body: [bodyTarget], pdf: [{ assetId: 'source-original', version: pdfVersion, firstPage: 1, lastPage: 2 }] };
    expect((await http(management, { token: restricted.token, cookie, method: 'PUT', data: { sessionId: restricted.session.id,
      decision: { action: 'approve', scope: limits } } })).status).toBe(403);
    expect((await http(management, { cookie, method: 'PUT', extra: { Origin: 'http://evil.example' }, data: {
      sessionId: restricted.session.id, decision: { action: 'approve', scope: limits },
    } })).status).toBe(403);
    expect((await decide(restricted.session.id, { action: 'approve', scope: scope([card('in-a').item.id]) })).status).toBe(403);
    expect((await decide(privateSession.session.id, { action: 'approve', scope: scope(['in-a']) })).status).toBe(404);
    const limitedOwner = await browserCookie(mapping.access.issue('human', ['private']));
    expect((await http(management, { cookie: limitedOwner })).status).toBe(403);

    const broadScope = { actions: ['card.read', 'export.png'], objects: { kind: 'project' } };
    expect((await decide(broad.session.id, { action: 'approve', scope: broadScope })).status).toBe(200);
    expect((await decide(privateSession.session.id, { action: 'approve', scope: scope(['other-card']) },
      '/api/mapping/projects/private/external-access')).status).toBe(200);
    expect((await decide(readOnlyTwin.session.id, { action: 'approve', scope: limits })).status).toBe(200);
    expect((await decide(cancelled.session.id, { action: 'cancel' })).body).toMatchObject({ state: 'cancelled', endedBy: owner.actor.id });
    expect((await http(self, { token: cancelled.token })).body).toMatchObject({ state: 'cancelled', effective: null });
    expect((await decide(restricted.session.id, { action: 'approve', scope: limits })).body).toMatchObject({
      id: restricted.session.id, state: 'active', approvedBy: owner.actor.id, approved: limits,
    });
    expect((await http(management, { token: restricted.token })).status).toBe(403);
    const effective = await http(self, { token: restricted.token });
    expect(effective.body).toMatchObject({ state: 'active', projectId: 'p', expiresAt: expect.any(String), effective: {
      ...limits, confirmation: expect.arrayContaining([
        { action: 'canvas.layout', requirement: 'per_operation', available: false },
        { action: 'body.patch', requirement: 'none', available: true },
      ]),
    } });
    expect(await run('forkwise_external_access')).toMatchObject({ structuredContent: { response: effective.body } });
    expect((await http(self, { token: restricted.token, data: broadScope })).status).toBe(409);
    expect((await http(self, { token: mapping.access.issue('agent', ['p'], undefined, undefined, ['p']) })).status).toBe(403);
    expect(() => mapping.access.authenticate(restricted.token, 'legacy')).toThrowError(expect.objectContaining({ code: 'EXTERNAL_SCOPE_FORBIDDEN' }));

    expect(await run('forkwise_list_workspace_projects')).toMatchObject({ structuredContent: { response: [{ id: 'p' }] } });
    expect((await http('/api/mapping/projects', { token: privateSession.token })).body).toMatchObject([{ id: 'private' }]);
    expect((await http('/api/mapping/projects/private/map?view=index', { token: restricted.token })).status).toBe(403);
    const page = await http(project + '/map?view=index&budget=1180', { token: restricted.token });
    expect(page).toMatchObject({ status: 200, body: { totalItems: 2, coverage: { start: 0, end: 1, complete: false } } });
    expect(await run('forkwise_read_map', { projectId: 'p', view: 'index', budget: 1180 })).toMatchObject({
      structuredContent: { response: page.body },
    });
    const next = { projectId: 'p', view: 'index', snapshot: page.body.snapshot, cursor: page.body.nextCursor, budget: 1180 };
    expect(JSON.stringify(page.body)).not.toMatch(/PRIVATE_|source-original|attachments|aiOrigin/);
    const nextPath = project + '/map?' + new URLSearchParams({ view: next.view, snapshot: next.snapshot, cursor: next.cursor, budget: '1180' });
    expect(await run('forkwise_read_map', next)).toMatchObject({ structuredContent: { response: {
      snapshot: page.body.snapshot, items: [{ id: 'in-b' }],
    } } });
    expect((await http(nextPath, { token: readOnlyTwin.token })).body.code).toBe('AUTHORIZATION_CHANGED');
    const richBody = await run('forkwise_read_map', {
      projectId: 'p', view: 'body', cardId: 'in-b', snapshot: page.body.snapshot,
    });
    expect(richBody).toMatchObject({ structuredContent: { response: { items: [
      { id: 'heading', type: 'heading' }, { id: 'list', type: 'listItem' }, { id: 'quote', type: 'quote' },
    ] } } });
    expect((await http(project + '/map?view=index', { token: broad.token })).body.totalItems).toBe(4);
    const legacy = mapping.access.issue('agent', ['p']);
    const runLegacy = await mcp(legacy);
    expect(await runLegacy('forkwise_list_workspace_projects')).toMatchObject({ isError: true });
    expect(await runLegacy('forkwise_search_workspace_cards', { projectId: 'p', text: 'shared' })).toMatchObject({ isError: true });
    const legacyMap = await http(project + '/map?view=index', { token: legacy });
    expect(legacyMap.body.totalItems).toBe(4);
    expect((await http(project + '/map?view=index&snapshot=' + legacyMap.body.snapshot, { token: restricted.token })).body.code)
      .toBe('AUTHORIZATION_CHANGED');
    const ref = 'forkwise:card/p/in-a';
    const direct = await http('/api/mapping/card-reference?' + new URLSearchParams({ reference: ref }), { token: restricted.token });
    expect(await run('forkwise_read_card_reference', { reference: ref })).toMatchObject({ structuredContent: { response: direct.body } });
    expect(JSON.stringify(direct.body)).not.toMatch(/PRIVATE_|source-original|attachments/);
    expect((await http(project + '/cards/out/identity', { token: restricted.token })).status).toBe(403);
    const search = async (text: string, tagIds: string[] = []) => {
      const direct = await http(project + '/search', { token: restricted.token, data: { text, tagIds, literal: true } });
      expect(await run('forkwise_search_workspace_cards', { projectId: 'p', text, tagIds, literal: true }))
        .toMatchObject({ structuredContent: { response: direct.body } });
      return direct.body;
    };
    expect((await search('shared fixture')).results.map((hit: { cardId: string }) => hit.cardId).sort()).toEqual(['in-a', 'in-b']);
    expect((await search('PRIVATE_BODY')).results).toEqual([]);
    expect((await search('', ['kept-tag'])).results.map((hit: { cardId: string }) => hit.cardId)).toEqual(['in-a']);
    expect(await search('', ['hidden-tag'])).toMatchObject({ state: 'invalid_tags', results: [], invalidTagIds: ['hidden-tag'] });

    for (const suffix of ['', '/search-state', '/map?view=detail&cardId=in-a&snapshot=' + page.body.snapshot, '/map?view=connector-index',
      '/map?view=group-index', '/map?view=frame-index', '/map?view=containment', '/map?view=attachment-index',
      '/versions/body/' + bodyId.id + '/' + bodyId.versionId, '/cuts/private-id', '/changes?after=0', '/history',
      '/assets/source-original', '/assets/source-original/content', '/cards/in-a/pdfs', '/organize/tasks',
      '/export.md', '/export.package', '/receipts/known-command']) {
      expect((await http(project + suffix, { token: restricted.token })), suffix).toMatchObject({
        status: 403, body: { code: 'EXTERNAL_SCOPE_FORBIDDEN' },
      });
    }
    expect((await http('/api/workspace/backup', { token: restricted.token })).status).toBe(403);
    expect(await run('forkwise_observe_map', { projectId: 'p', afterRevision: 0 })).toMatchObject({ isError: true });
    expect(await run('forkwise_read_asset', { projectId: 'p', id: 'source-original' })).toMatchObject({ isError: true });
    const patch = (commandId: string, target = bodyTarget, text = 'd') => ({
      commandId, type: 'body.patch', projectId: 'p', expected: target.bodyVersionId,
      payload: { id: target.cardId, blockId: target.blockId, text, range: target.range },
    });
    const attempt = (data: object, token = restricted.token) => http(execute, { data, token });
    const rename = { projectId: 'p', commandId: 'unauthorized-title', type: 'thought.title',
      expected: card('in-a').versionId, payload: { id: 'in-a', title: 'unauthorized' } };
    expect((await attempt(rename)).body.code).toBe('EXTERNAL_SCOPE_FORBIDDEN');
    expect((await attempt(patch('wrong-card', { ...bodyTarget, cardId: 'out' }))).body.code).toBe('EXTERNAL_SCOPE_FORBIDDEN');
    expect((await attempt(patch('wrong-range', { ...bodyTarget, range: { start: 0, end: 2 } }))).body.code).toBe('CONTENT_RANGE_FORBIDDEN');
    expect((await attempt(patch('wrong-version', { ...bodyTarget, bodyVersionId: 'old' }))).body.code).toBe('CONTENT_VERSION_FORBIDDEN');

    const followed = card('followed');
    apply('card.layout', { thought: followed.versionId, body: followed.body.versionId, pose: followed.item.versionId, appearance: null },
      { id: followed.id, necessaryHeight: 40 });
    apply('text.create', null, { id: 'unapproved-follower', content: { runs: [{ text: 'private following annotation' }], fontSize: 16,
      lineHeight: 1.5, align: 'left', widthMode: 'fixed', width: 80 }, pose: { x: 40, y: 130, width: 80, height: 24 } });
    const state = () => mapping.read({ type: 'project', projectId: 'p' }, owner);
    apply('attachment.attach', { attachment: null, target: { itemId: followed.item.id, versionId: card(followed.id).item.versionId },
      containment: null }, { itemId: state().texts![0]!.item.id, targetItemId: followed.item.id });
    const followSession = await open('follower');
    const followScope = { cardId: followed.id, bodyVersionId: followed.body.versionId,
      blockId: followed.body.blocks[0]!.id, range: { start: 0, end: 0 } };
    expect((await decide(followSession.session.id, { action: 'approve', scope: {
      ...scope([followed.id]), actions: ['body.patch'], body: [followScope],
    } })).status).toBe(200);
    const before = state();
    const write = patch('follower-edit', followScope, 'new preview text');
    expect((await attempt(write, followSession.token)).body.code).toBe('EXTERNAL_SCOPE_FORBIDDEN');
    expect(state()).toEqual(before);
    expect(mapping.access.db.prepare('SELECT 1 FROM mapping_receipts WHERE command_id=?').get(write.commandId)).toBeUndefined();

    const editGroup = 'owner-established-edit-group';
    const editOwnerBody = (text: string) => mapping.execute({
      type: 'body.edit', projectId: 'p', expected: card('out').body.versionId, commandId: crypto.randomUUID(),
      editGroup, payload: { id: 'out', text },
    }, owner);
    editOwnerBody('owner draft one');
    const history = () => mapping.read({ type: 'history', projectId: 'p' }, owner);
    const ownerHistory = history();
    expect((await attempt(patch('authorized-no-op', bodyTarget, 'o'))).body)
      .toMatchObject({ changedIds: [], revision: ownerHistory.revision });
    editOwnerBody('owner draft two');
    expect(history().undo).toHaveLength(ownerHistory.undo.length);
    apply('history.undo', history().revision, { actionId: ownerHistory.undo.at(-1)!.id });
    expect(card('out').body.blocks[0]!.text).toBe('PRIVATE_BODY');

    const edit = patch('authorized-body-edit');
    const edited = await attempt(edit);
    expect(edited.body).toMatchObject({ approvedBy: owner.actor.id, bodyVersionId: expect.any(String) });
    expect(card('in-a').body.blocks[0]!.text).toBe('dne');
    expect(await run('forkwise_patch_card_body', { projectId: 'p', commandId: edit.commandId, expected: edit.expected,
      cardId: edit.payload.id, blockId: edit.payload.blockId, range: edit.payload.range, text: edit.payload.text }))
      .toMatchObject({ structuredContent: { response: edited.body } });
    expect((await attempt(edit, readOnlyTwin.token)).status).toBe(409);
    expect(mapping.read({ type: 'history', projectId: 'p' }, owner).undo.at(-1)).toMatchObject({
      actor: { id: restricted.session.id, type: 'agent' }, approvedBy: owner.actor.id,
    });

    // Move the persisted deadline to the past without waiting for a timer.
    expect((await decide(expired.session.id, { action: 'approve', scope: scope(['in-a']) })).status).toBe(200);
    const old = await http(project + '/map?view=index', { token: expired.token });
    mapping.access.db.prepare('UPDATE sessions SET expires_at=? WHERE actor_id=?').run('2000-01-01T00:00:00.000Z', expired.session.id);
    expect((await http(self, { token: expired.token })).body).toMatchObject({ state: 'expired', effective: null });
    expect((await http(project + '/map?view=index&snapshot=' + old.body.snapshot, { token: expired.token })).status).toBe(401);
    expect((await decide(restricted.session.id, { action: 'revoke' })).body).toMatchObject({ state: 'revoked', effective: null });
    expect(await run('forkwise_read_map', next)).toMatchObject({ isError: true });
    expect((await http(nextPath, { token: restricted.token })).status).toBe(403);
    expect((await attempt(edit)).status).toBe(403);

    mapping.close();
    mapping = openMapping(directory);
    owner = mapping.access.authenticate(ownerToken);
    app = createWorkspaceApp(mapping, origin, () => new Response(''));
    expect((await http(management, { cookie })).body.code).toBe('WORKSPACE_SESSION_REQUIRED');
    cookie = await browserCookie(ownerToken);
    const reopened = await http(management, { cookie });
    expect(reopened.body).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: restricted.session.id, state: 'revoked', approvedBy: owner.actor.id }),
      expect.objectContaining({ id: cancelled.session.id, state: 'cancelled' }),
      expect.objectContaining({ id: expired.session.id, state: 'expired' }),
    ]));
    expect((await http(project + '/map?view=index', { token: broad.token })).body.totalItems).toBe(4);
    expect(card('in-a').body.blocks[0]!.text).toBe('dne');
  } finally {
    const closed = await Promise.allSettled([
      ...clients.map(async ({ client, transport }) => {
        const pid = transport.pid;
        try { await client.close(); } finally { await transport.close(); }
        expect(transport.pid).toBeNull();
        if (pid !== null) expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
      }),
      new Promise<void>((resolve, reject) => listener.close(error => error ? reject(error) : resolve())),
    ]);
    const final = await Promise.allSettled([
      (async () => {
        const probe = createServer().listen(port, '127.0.0.1');
        try { await once(probe, 'listening'); }
        finally { await new Promise<void>(resolve => probe.close(() => resolve())); }
      })(),
      Promise.resolve().then(() => {
        mapping.close();
        expect(lstatSync(directory).isDirectory()).toBe(true);
        rmSync(directory, { recursive: true });
      }),
    ]);
    const errors = [...closed, ...final].flatMap(result => result.status === 'rejected' ? [result.reason] : []);
    if (errors.length) throw new AggregateError(errors, '回归资源清理失败');
  }
}, 30_000);
