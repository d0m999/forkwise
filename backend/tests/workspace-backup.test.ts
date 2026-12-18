import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, closeSync, existsSync, linkSync, openSync, renameSync, symlinkSync, unlinkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import type { Card, Project, ProjectHistory, ProjectState, Receipt } from '../src/mapping/contracts.js';
import { openMapping } from '../src/mapping/storage.js';
import { readZip, writeZip } from '../src/mapping/zip-store.js';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const ageDirectory = process.env.FORKWISE_TEST_AGE_DIR;
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const backupEndpoint = '/workspace/backup';
const mappingEndpoint = '/mapping/projects/p';

type Workspace = Awaited<ReturnType<typeof launch>>;

it.skipIf(!ageDirectory)('本地保存的视频封面、分 P、起点、摆放和连线经过真实加密备份及隔离恢复', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-video-backup-'));
  const children: ChildProcess[] = [];
  try {
    const settings = makeKey(root, 'video.identity');
    const fixture = new URL('./fixtures/video-metadata-transport.mjs', import.meta.url);
    const source = await launch(join(root, 'source'), settings, `await import(${JSON.stringify(fixture.href)})`);
    children.push(source.child);
    await execute(source, { type: 'project.create', commandId: 'project', payload: { name: '离线视频', workspaceDirectory: { mode: 'default' } } });
    await execute(source, { type: 'video.create', commandId: 'create', payload: { id: 'v', url: 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&t=75',
      pose: { x: 25, y: 60, width: 240, height: 180 } } });
    const read = async (workspace: Workspace) => json<ProjectState>(await workspace.request(mappingEndpoint));
    const complete = async (field: string) => {
      const { versionId } = (await read(source)).videos![0]!;
      await json(await source.request('/mapping/video/metadata', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'video.metadata', commandId: field, projectId: 'p', expected: versionId, payload: { id: 'v', field } }) }));
    };
    await complete('missing');
    await complete('cover');
    const video = (await read(source)).videos![0]!;
    expect(video.content).toMatchObject({ part: 2, startSeconds: 75, title: '竖屏分 P', coverAssetId: expect.any(String) });
    await execute(source, { type: 'connector.create', commandId: 'line', payload: { id: 'line', path: 'straight',
      start: { kind: 'bound', itemId: video.item.id, side: 'right' }, end: { kind: 'free', point: { x: 350, y: 140 } } } });
    const before = await read(source);
    const assetPath = mappingEndpoint + '/assets/' + video.content.coverAssetId;
    const asset = await json(await source.request(assetPath));
    const download = await source.request(backupEndpoint + '/download', { method: 'POST' });
    expect(download.status).toBe(200);
    const bytes = Buffer.from(await download.arrayBuffer());
    expect(bytes.subarray(0, 21).toString()).toBe('age-encryption.org/v1');
    await json(await uploadBackup(source, 'validate', bytes));
    const { directory } = await json<{ directory: string }>(await uploadBackup(source, 'restore', bytes), 201);
    const restored = await launch(directory, { PATH: root });
    children.push(restored.child);
    expect(await read(restored)).toEqual(before);
    expect(await json(await restored.request(assetPath))).toEqual(asset);
    expect(await read(source)).toEqual(before);
  } finally {
    for (const child of children.reverse()) await stop(child);
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(!ageDirectory)('查证原文、实际访问回执和候选经过真实加密备份后离线重开', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-verification-backup-'));
  const children: ChildProcess[] = [];
  try {
    const settings = makeKey(root, 'fixture.identity');
    const fixture = new URL('./fixtures/verification-transport.mjs', import.meta.url);
    const source = await launch(join(root, 'source'), {
      ...settings, SEC_USER_AGENT: 'Forkwise fixture contact@example.test',
    }, `await import(${JSON.stringify(fixture.href)})`);
    children.push(source.child);
    await execute(source, { type: 'project.create', commandId: 'p', payload: { workspaceDirectory: { mode: 'default' }, name: 'SEC 查证' } });
    await execute(source, { type: 'thought.create', commandId: 'c', payload: { id: 'c', title: '数值核对', text: '', x: 0, y: 0 } });
    const { cards: [card] } = await project(source);
    const tasks = mappingEndpoint + '/organize/tasks';
    const { id } = await json<{ id: string }>(await source.request(tasks, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: 'verification', mode: 'real', cardId: card!.id,
        thoughtVersionId: card!.versionId, bodyVersionId: card!.body.versionId,
        includeTitle: false, blockIds: [],
        verification: { cik: '1234', taxonomy: 'us-gaap', tag: 'Assets', unit: 'USD', periodStart: null,
          periodEnd: '2024-12-31', knownByDate: '2025-03-20' },
      }),
    }), 201);
    await expect.poll(async () => (await json<{ state: string }>(await source.request(`${tasks}/${id}`))).state).toBe('partial');
    const exported = await source.request(mappingEndpoint + '/export.package');
    expect(exported.status).toBe(200);
    await execute(source, { projectId: 'archive', type: 'project.import', commandId: 'archive',
      payload: { workspaceDirectory: { mode: 'default' }, name: '未添加的隔离项目', base64: Buffer.from(await exported.arrayBuffer()).toString('base64') } });
    await execute(source, { projectId: 'pending', type: 'project.create', commandId: 'pending', payload: { workspaceDirectory: { mode: 'default' }, name: '未添加的查证' } });
    await execute(source, { projectId: 'pending', type: 'thought.create', commandId: 'pending-card',
      payload: { id: 'pending-card', title: '未采用的数字', text: '', x: 0, y: 0 } });
    const pending = (await json<{ cards: Card[] }>(await source.request('/mapping/projects/pending'))).cards[0]!;
    const pendingTasks = '/mapping/projects/pending/organize/tasks';
    const pendingTask = await json<{ id: string }>(await source.request(pendingTasks, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: 'pending-result', mode: 'real', cardId: pending.id, thoughtVersionId: pending.versionId,
        bodyVersionId: pending.body.versionId, includeTitle: false, blockIds: [],
        verification: { cik: '1234', taxonomy: 'us-gaap', tag: 'Assets', unit: 'USD', periodStart: null,
          periodEnd: '2024-12-31', knownByDate: '2025-03-20' } }),
    }), 201);
    await expect.poll(async () => (await json<{ state: string }>(await source.request(`${pendingTasks}/${pendingTask.id}`))).state).toBe('partial');
    await execute(source, { type: 'organize.add', commandId: 'add', payload: { taskId: id, attempt: 1, x: 320, y: 0 } });
    const before = await project(source);
    const receipt = await json(await source.request(`${tasks}/${id}`));
    const { assetId } = before.cards[1]!.verificationOrigin!;
    const assetPath = mappingEndpoint + `/assets/${assetId}/content`;
    const bytes = Buffer.from(await (await source.request(assetPath)).arrayBuffer());
    expect(sha(bytes)).toBe(before.cards[1]!.verificationOrigin!.hash);
    const download = await source.request(backupEndpoint + '/download', { method: 'POST' });
    expect(download.status).toBe(200);
    const encrypted = Buffer.from(await download.arrayBuffer());
    expect(encrypted.subarray(0, 21).toString()).toBe('age-encryption.org/v1');
    const { proof } = await json<{ proof: string }>(await uploadBackup(source, 'validate', encrypted,
      { Accept: 'application/vnd.forkwise.backup-preview+json' }));
    const { directory, review } = await json<{ directory: string; review: string }>(
      await uploadBackup(source, 'restore', encrypted, { 'X-Backup-Preview': proof }), 201);
    const copyPath = join(directory, 'workspace.sqlite');
    const copyDigest = sha(readFileSync(copyPath));
    const inspect = (path: string) => source.request(backupEndpoint + '/review/' + path,
      { method: 'POST', headers: { 'X-Backup-Review': review } });
    expect(await json(await inspect('project/pending'))).toMatchObject({ cards: [pending] });
    expect(await json(await inspect('project/p'))).toMatchObject({ cards: before.cards });
    const taskPreview = await json(await source.request(backupEndpoint + '/review/retrieve/p', {
      method: 'POST', headers: { 'X-Backup-Review': review }, body: JSON.stringify({ action: 'preview' }),
    }));
    expect(taskPreview).toMatchObject({ extensionKeys: expect.arrayContaining(['forkwiseOrganize']), failures: [] });
    expect((await inspect('close')).status).toBe(204);
    expect(sha(readFileSync(copyPath))).toEqual(copyDigest);
    expect(await json(await source.request(`${tasks}/${id}`))).toEqual(receipt);
    expect(readdirSync(directory)).toEqual(['workspace.sqlite']);
    const reopened = await launch(directory, { PATH: root });
    children.push(reopened.child);
    expect(await project(reopened)).toEqual(before);
    expect(await json(await reopened.request(`${tasks}/${id}`))).toMatchObject({
      id, state: 'partial', candidateOnCanvas: true, output: (receipt as { output: unknown }).output,
    });
    expect(Buffer.from(await (await reopened.request(assetPath)).arrayBuffer())).toEqual(bytes);
    expect((await reopened.request(assetPath, { headers: { Authorization: `Bearer ${source.token}` } })).status).toBe(401);
    await stop(reopened.child);
    const requireBackupRejection = async (message: string) => {
      const corrupt = await launch(directory, settings);
      children.push(corrupt.child);
      expect(await json(await corrupt.request(backupEndpoint + '/download', { method: 'POST' }), 422)).toMatchObject({
        code: 'BACKUP_VERIFICATION_EVIDENCE', message: expect.stringContaining(message),
      });
      await stop(corrupt.child);
    };
    for (const projectId of ['archive', 'pending']) {
      const db = new Database(join(directory, 'workspace.sqlite'), { fileMustExist: true });
      const saved = db.prepare('SELECT value FROM mapping_assets WHERE project_id=? AND id=?').get(projectId, assetId) as { value: string };
      try {
        // Disposable restored fixture: leave other projects and their equal
        // asset IDs intact so cross-project fallback would make this pass.
        db.prepare('DELETE FROM mapping_assets WHERE project_id=? AND id=?').run(projectId, assetId);
      } finally { db.close(); }
      await requireBackupRejection('查证原文缺失');
      const repair = new Database(join(directory, 'workspace.sqlite'), { fileMustExist: true });
      try { repair.prepare('INSERT INTO mapping_assets VALUES(?,?,?)').run(projectId, assetId, saved.value); }
      finally { repair.close(); }
    }
    const db = new Database(join(directory, 'workspace.sqlite'), { fileMustExist: true });
    try {
      const different = Buffer.concat([bytes, Buffer.from('\n')]);
      const hash = sha(different), otherId = `sec-companyfacts:${hash}`;
      const asset = JSON.parse((db.prepare('SELECT value FROM mapping_assets WHERE project_id=? AND id=?')
        .get('p', assetId) as { value: string }).value);
      db.prepare('INSERT INTO mapping_assets VALUES(?,?,?)').run('p', otherId, JSON.stringify({
        ...asset, id: otherId, hash, base64: different.toString('base64'),
      }));
      const candidate = before.cards[1]!;
      db.prepare('UPDATE mapping_cards SET value=? WHERE project_id=? AND id=?').run(
        JSON.stringify({ ...candidate, verificationOrigin: { assetId: otherId, hash } }), 'p', candidate.id);
    } finally { db.close(); }
    await requireBackupRejection('当前卡片的查证原文与冻结版本不一致');
    const missing = new Database(join(directory, 'workspace.sqlite'), { fileMustExist: true });
    try {
      const { verificationOrigin, ...withoutOrigin } = before.cards[1]!;
      expect(verificationOrigin).toBeDefined();
      missing.prepare('UPDATE mapping_cards SET value=? WHERE project_id=? AND id=?').run(
        JSON.stringify(withoutOrigin), 'p', withoutOrigin.id);
    } finally { missing.close(); }
    await requireBackupRejection('当前卡片的查证原文与冻结版本不一致');
  } finally {
    await Promise.all(children.map(stop));
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);

async function json<T>(response: Response, status = 200): Promise<T> {
  const value = await response.json();
  expect(response.status, JSON.stringify(value)).toBe(status);
  return value as T;
}

async function execute(workspace: Workspace, command: Record<string, unknown>, token = workspace.token) {
  return json<Receipt>(await workspace.request('/mapping/execute', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId: 'p', expected: null, ...command }),
  }));
}

async function project(workspace: Workspace) {
  return json<{ project: Project; cards: Card[] }>(await workspace.request(mappingEndpoint));
}

function makeKey(root: string, name: string) {
  const ageKeygen = join(ageDirectory!, 'age-keygen');
  const identity = join(root, name);
  execFileSync(ageKeygen, ['-pq=false', '-o', identity], { env: {}, stdio: 'pipe' });
  const recipient = execFileSync(ageKeygen, ['-y', identity], { env: {}, encoding: 'utf8' }).trim();
  return { PATH: ageDirectory, FORKWISE_BACKUP_RECIPIENT: recipient, FORKWISE_BACKUP_IDENTITY: identity };
}

function uploadBackup(workspace: Workspace, action: 'validate' | 'restore', bytes: Buffer, headers?: HeadersInit) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set('Content-Type', 'application/octet-stream');
  return workspace.request(backupEndpoint + '/' + action, {
    method: 'POST', headers: requestHeaders, body: new Uint8Array(bytes),
  });
}

async function launch(directory: string, settings: NodeJS.ProcessEnv = {}, preload?: string) {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  const origin = `http://127.0.0.1:${port}`;
  const interpreterOptions = preload ? ['--import', `data:text/javascript,${encodeURIComponent(preload)}`] : [];
  const child = spawn(process.execPath, [...interpreterOptions, 'dist/src/workspace-server.js'], {
    cwd,
    env: {
      PATH: process.env.PATH,
      HOME: join(directory, '..', 'test-home'),
      FORKWISE_DATA_DIR: directory,
      FORKWISE_PORT: String(port),
      ...settings,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-2048); });
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`工作台启动超时 ${stderr}`)), 5000);
      child.once('exit', (code, signal) => {
        clearTimeout(timeout);
        reject(new Error(`工作台提前退出 ${code}/${signal} ${stderr}`));
      });
      child.stdout.on('data', chunk => {
        if (!String(chunk).includes('见岔开放工作台')) return;
        clearTimeout(timeout);
        resolve();
      });
    });
    const { url } = JSON.parse(readFileSync(join(directory, 'local-access.json'), 'utf8'));
    const token = new URLSearchParams(new URL(url).hash.slice(1)).get('token')!;
    const request = (path: string, options: RequestInit = {}) => {
      const headers = new Headers({ Origin: origin, Authorization: `Bearer ${token}` });
      new Headers(options.headers).forEach((value, key) => headers.set(key, value));
      return fetch(origin + '/api' + path, { ...options, headers });
    };
    return { child, directory, origin, token, request };
  } catch (error) {
    if (child.exitCode === null && child.signalCode === null) await stop(child);
    throw error;
  }
}

async function stop(child: ChildProcess) {
  if (child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    await exited;
  }
  expect([child.exitCode, child.signalCode]).toEqual([0, null]);
  expect(() => process.kill(child.pid!, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
}

it('正式启动无需模型和 age，工作台给出版本和备份配置说明', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-workspace-backup-'));
  try {
    const workspace = await launch(join(root, 'source'), { PATH: root });
    try {
      const response = await workspace.request('/workspace/backup');
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        version: expect.stringMatching(/^\d+\.\d+\.\d+ \([a-f0-9]{12}\)$/),
        backupBlockedReason: expect.stringContaining('age'),
        restoreBlockedReason: expect.stringContaining('age'),
      });
      expect((await workspace.request('/mapping/projects')).status).toBe(200);
      await execute(workspace, { type: 'project.create', commandId: 'create-project', payload: { workspaceDirectory: { mode: 'default' }, name: '无需模型的研究' } });
      await execute(workspace, { type: 'thought.create', commandId: 'create-card', payload: { id: 'card', title: '可用画布', text: '', x: 10, y: 20 } });
      expect((await project(workspace)).cards[0]?.title).toBe('可用画布');
    } finally {
      await stop(workspace.child);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 15000);

it.skipIf(!ageDirectory)('WAL 在线下载真密文、保留原件与完整历史，隔离恢复后通过正式启动重新打开', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-workspace-roundtrip-'));
  const children: ChildProcess[] = [];
  try {
    const settings = makeKey(root, 'synthetic-key');
    const other = makeKey(root, 'other-synthetic-key');
    const legacy = join(root, 'research.sqlite');
    writeFileSync(legacy, '独立的合成旧研究原件', { mode: 0o600 });
    const source = await launch(join(root, 'source'), { ...settings, OPENAI_API_KEY: 'sk-synthetic-backup-test' });
    children.push(source.child);
    const ready = await json<{ version: string }>(await source.request(backupEndpoint));
    expect(ready).toMatchObject({ backupBlockedReason: null, restoreBlockedReason: null });

    await execute(source, { type: 'project.create', commandId: 'create-project', payload: { workspaceDirectory: { mode: 'default' }, name: '合成工作台' } });
    const createCard = { type: 'thought.create', commandId: 'create-card', payload: { id: 'card', title: '备份前原件', text: '已保存正文', x: 10, y: 20 } };
    const originalReceipt = await execute(source, createCard);
    const attachmentBytes = Buffer.from('可下载的合成附件原件');
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10" fill="green"/></svg>');
    await execute(source, { type: 'asset.save', commandId: 'save-attachment', payload: {
      id: 'attachment', name: '原件.txt', mime: 'text/plain', base64: attachmentBytes.toString('base64'), kind: 'file',
    } });
    await execute(source, { type: 'asset.save', commandId: 'save-image', payload: {
      id: 'image', name: '原图.svg', mime: 'image/svg+xml', base64: svg.toString('base64'),
    } });
    await execute(source, { type: 'card.attachment.add', commandId: 'link-attachment', expected: { attachments: null },
      payload: { id: 'card', assetId: 'attachment', name: '原件.txt' } });
    await execute(source, { type: 'tag.create', commandId: 'create-tag', payload: { id: 'tag', name: '保留标签' } });
    const card = (await project(source)).cards[0]!;
    const bodyImage = { id: 'body-image', type: 'image', assetId: 'image', name: '原图.svg', mime: 'image/svg+xml', naturalWidth: 20, naturalHeight: 10 };
    await execute(source, { type: 'body.edit', commandId: 'save-image-block', expected: card.body.versionId,
      payload: { id: card.id, requiredAssetIds: ['image'], blocks: [...card.body.blocks, bodyImage] } });
    const deepUnknown: unknown = JSON.parse(`${'['.repeat(1100)}"深层未知原文"${']'.repeat(1100)}`);
    const unknown = { id: 'future', type: 'vendor-private-block', tokenHash: 'ordinary design token text', runToken: 'ordinary design runToken text',
      nested: { session: 'name in user text', assetId: 'opaque-custom-resource', original: deepUnknown } };
    const dbFile = join(source.directory, 'workspace.sqlite');
    const writer = new Database(dbFile);
    try {
      const current = (await project(source)).cards[0]!;
      current.body = { ...current.body, versionId: 'body-with-unknown', blocks: [...current.body.blocks, unknown] };
      writer.prepare('UPDATE mapping_cards SET value=? WHERE id=?').run(JSON.stringify(current), current.id);
      writer.prepare('INSERT INTO mapping_versions VALUES(?,?,?,?,?)')
        .run('p', 'body', current.body.id, current.body.versionId, JSON.stringify(current.body));
    } finally {
      writer.close();
    }

    const mapping = openMapping(source.directory);
    const originalBytes = Buffer.from('合成的旧研究原件');
    const wrappedBase64 = (bytes: Buffer) => bytes.toString('base64').match(/.{1,8}/g)!.join('\n');
    const restrictedBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==', 'base64');
    const blankCanvas = { canvas: { annotations: { files: {}, elements: [] } } };
    let agent: string;
    let scopedHuman: string;
    let archivedPackage: Buffer;
    try {
      agent = mapping.access.issue('agent', ['p'], 60_000, 'test-only-agent-token', ['p'], [
        { projectId: 'p', operations: ['pose.move'], objectKinds: ['card'], objectIds: ['card'], fields: ['x', 'y'] },
      ]);
      scopedHuman = mapping.access.issue('human', ['p']);
      archivedPackage = mapping.fullPackage('p', mapping.access.authenticate(source.token), '2026-11-22T00:00:00.000Z', {
        format: 'forkwise-project', schemaVersion: 1, project: { id: 'p', name: '合成旧研究' },
        objects: [
          { id: 'source-restricted', kind: 'source', data: { rights: 'restricted' } },
          { id: 'text-restricted', kind: 'source_version', data: { sourceId: 'source-restricted' } },
        ],
        materials: [{ id: 'text-restricted', text: null, omission: '来源权利限制，仅导出索引' }],
        versions: [{ snapshot: { data: { citation: { sourceVersionId: 'text-restricted', quote: '', unavailableReason: 'rights' } } } }],
        tasks: [{ id: 'old-task', type: 'extract', state: 'failed', runToken: 'synthetic-legacy-runtime-token', error: '已归档任务原文' }],
        layout: { data: blankCanvas },
        actionHistory: { entries: [{ layout: { before: blankCanvas, after: blankCanvas } }] },
        files: [
          { id: 'old-file', name: '旧原件.txt', mime: 'text/plain', hash: sha(originalBytes), base64: wrappedBase64(originalBytes) },
          { id: 'restricted-file', sourceId: 'source-restricted', name: '受限文件.txt', mime: 'text/plain',
            hash: sha(restrictedBytes), base64: null, omission: '来源权利限制，仅导出索引' },
        ],
      });
    } finally {
      mapping.close();
    }
    const entries = readZip(archivedPackage);
    const legacyManifest = JSON.parse(entries.get('forkwise-project.json')!.toString()) as {
      resources: { id: string; path: string }[];
      mapping: {
        assets: { id: string; base64: string }[];
        cards: Card[];
        versions: { domain: string; versionId: string; value: Card['body'] }[];
        stored: { cards: { json: string }[]; versions: { json: string }[] };
      };
    };
    const opaqueImage = { id: 'opaque-image', type: 'image', vendorData: { version: 2, original: '不按当前图片读取', id: 'nested-resource' } };
    const legacyCard = legacyManifest.mapping.cards[0]!;
    legacyCard.body.blocks.push(opaqueImage);
    legacyManifest.mapping.stored.cards[0]!.json = JSON.stringify(legacyCard);
    const bodyIndex = legacyManifest.mapping.versions.findIndex(version =>
      version.domain === 'body' && version.versionId === legacyCard.body.versionId);
    const legacyBody = legacyManifest.mapping.versions[bodyIndex]!;
    legacyBody.value.blocks.push(opaqueImage);
    legacyManifest.mapping.stored.versions[bodyIndex]!.json = JSON.stringify(legacyBody.value);
    const inlineAsset = legacyManifest.resources.find(resource => resource.id === 'attachment')!;
    legacyManifest.resources = legacyManifest.resources.filter(resource => resource !== inlineAsset);
    entries.delete(inlineAsset.path);
    legacyManifest.mapping.assets.find(asset => asset.id === 'attachment')!.base64 = wrappedBase64(attachmentBytes);
    entries.set('forkwise-project.json', Buffer.from(JSON.stringify(legacyManifest)));
    archivedPackage = writeZip([...entries].map(([name, data]) => ({ name, data })));
    await execute(source, { projectId: 'old', type: 'project.import', commandId: 'import-old',
      payload: { workspaceDirectory: { mode: 'default' }, name: '旧研究归档', base64: archivedPackage.toString('base64') } });
    const oldPath = '/mapping/projects/old';
    const oldProject = await json<{ cards: Card[] }>(await source.request(oldPath));
    expect(JSON.stringify(oldProject.cards[0]?.body.blocks.at(-1))).toBe(JSON.stringify(opaqueImage));
    const connectorProjectId = 'connector-source-project';
    const itemIds: string[] = [];
    for (const projectId of [connectorProjectId, 'connector-other-project']) {
      const path = join(root, projectId);
      mkdirSync(path, { mode: 0o700 });
      await execute(source, { projectId, type: 'project.create', commandId: projectId,
        payload: { workspaceDirectory: { mode: 'existing', path }, name: '连线隔离样本' } });
      await execute(source, { projectId, type: 'thought.create', commandId: projectId + '-card',
        payload: { id: projectId + '-card', title: '项目内的端点目标', text: '', x: 40, y: 50 },
      });
      const sample = await json<{ cards: Card[] }>(await source.request('/mapping/projects/' + projectId));
      itemIds.push(sample.cards[0]!.item.id);
    }
    const [localProjectItem, otherProjectItem] = itemIds as [string, string];
    expect(otherProjectItem).not.toBe(localProjectItem);
    await execute(source, { projectId: connectorProjectId, type: 'connector.create', commandId: 'create-line', payload: {
      id: 'line', start: { kind: 'free', point: { x: 10, y: 20 } },
      end: { kind: 'bound', itemId: localProjectItem, side: 'right' }, path: 'straight',
    } });
    const pose = (await project(source)).cards[0]!.item.versionId;
    const agentReceipt = await execute(source, { type: 'pose.move', commandId: 'agent-move', expected: pose,
      payload: { id: 'card', x: 200, y: 300 } }, agent);
    await execute(source, { type: 'history.undo', commandId: 'undo-agent-move', expected: agentReceipt.revision, payload: {} });
    const stateBefore = await project(source);
    const historyBefore = await json<ProjectHistory>(await source.request(mappingEndpoint + '/history'));
    expect(historyBefore.redo.at(-1)).toMatchObject({ id: 'agent-move', actor: { type: 'agent' } });
    await execute(source, { projectId: 'past-media', type: 'project.create', commandId: 'historical-project', payload: { workspaceDirectory: { mode: 'default' }, name: '重做可以找回原图' } });
    const pasted = await execute(source, { projectId: 'past-media', type: 'canvas.paste', commandId: 'paste-history', payload: {
      translation: { x: 10, y: 20 },
      library: { tags: [], assets: [{ id: 'image', name: '原图.svg', mime: 'image/svg+xml', base64: svg.toString('base64') }] },
      objects: [{ kind: 'card', copyId: 'historical-card', stack: 0, title: '历史原件',
        blocks: [bodyImage], tagIds: [], appearance: null, pose: stateBefore.cards[0]!.item.pose }],
      connectors: [],
    } });
    const historicalContent = '/mapping/projects/past-media';
    const historical = await json<{ cards: Card[] }>(await source.request(historicalContent));
    const historicAssetId = String(historical.cards[0]?.body.blocks[0]?.assetId);
    const historicalAsset = historicalContent + `/assets/${historicAssetId}/content`;
    const undonePaste = await execute(source, { projectId: 'past-media', type: 'history.undo', commandId: 'undo-paste-history', expected: pasted.revision, payload: {} });
    expect((await source.request(historicalAsset)).status).toBe(404);
    const newProject = await execute(source, { projectId: 'wal-latest', type: 'project.create', commandId: 'wal-latest', payload: { workspaceDirectory: { mode: 'default' }, name: '备份读取最后一次 WAL 写入' } });
    expect(statSync(dbFile + '-wal').size).toBeGreaterThan(32);
    const filesBefore = Object.fromEntries([dbFile, dbFile + '-wal', join(source.directory, 'local-access.json'), legacy]
      .map(path => [path, [statSync(path).mode, sha(readFileSync(path))]]));

    for (const [headers, status] of [
      [{ Authorization: '' }, 401],
      [{ Authorization: `Bearer ${agent}` }, 403],
      [{ Authorization: `Bearer ${scopedHuman}` }, 403],
      [{ Origin: 'http://127.0.0.1:1029' }, 403],
      [{ 'Sec-Fetch-Site': 'cross-site' }, 403],
    ] as const) {
      for (const path of ['/download', '/create', '/key', '/key/check', '/key/replace', '/create/replace', '/records/unknown'])
        expect((await source.request(backupEndpoint + path, { method: 'POST', headers })).status).toBe(status);
      expect((await source.request(backupEndpoint + '/restore', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/octet-stream' }, body: 'blocked' })).status).toBe(status);
    }
    // Node fetch rewrites Host to the target authority. Use HTTP directly
    // so the rejected host actually reaches the loopback server.
    const foreignHostStatus = await new Promise<number | undefined>((resolve, reject) => {
      const request = httpRequest(source.origin + '/api' + backupEndpoint + '/download', {
        method: 'POST', headers: { Host: 'untrusted.example', Origin: source.origin, Authorization: `Bearer ${source.token}` },
      }, response => {
        response.resume();
        response.once('end', () => resolve(response.statusCode));
      });
      request.on('error', reject);
      request.end();
    });
    expect(foreignHostStatus).toBe(403);

    const response = await source.request(backupEndpoint + '/download', { method: 'POST' });
    expect(response.status, response.ok ? '' : await response.clone().text()).toBe(200);
    expect(response.headers.get('Content-Disposition')).toMatch(/^attachment; filename="forkwise-workspace-.*\.tar\.age"$/);
    const encrypted = Buffer.from(await response.arrayBuffer());
    expect(encrypted.length).toBe(Number(response.headers.get('Content-Length')));
    expect(encrypted.subarray(0, 21).toString()).toBe('age-encryption.org/v1');
    expect(encrypted.includes('SQLite format 3')).toBe(false);
    const sandbox = join(root, 'inspect-encrypted');
    mkdirSync(sandbox, { mode: 0o700 });
    const tar = join(sandbox, 'package.tar');
    const age = join(ageDirectory!, 'age');
    execFileSync(age, ['-d', '-i', settings.FORKWISE_BACKUP_IDENTITY, '-o', tar], { env: {}, input: encrypted });
    const list = execFileSync('/usr/bin/tar', ['-tf', tar], { encoding: 'utf8' });
    expect(list.trim().split('\n')).toEqual(['manifest.json', 'workspace.sqlite']);
    execFileSync('/usr/bin/tar', ['-xf', tar, '-C', sandbox]);
    const manifest = JSON.parse(readFileSync(join(sandbox, 'manifest.json'), 'utf8'));
    const snapshotFile = join(sandbox, 'workspace.sqlite');
    const plaintext = readFileSync(snapshotFile);
    expect(manifest).toMatchObject({ version: 1, sourceVersion: ready.version, database: { sha256: sha(plaintext), bytes: plaintext.length } });
    expect(plaintext.includes(sha(source.token))).toBe(false);
    expect(plaintext.includes(sha(agent))).toBe(false);
    expect(plaintext.includes('sk-synthetic-backup-test')).toBe(false);
    expect(plaintext.includes('synthetic-legacy-runtime-token')).toBe(false);
    expect(plaintext.includes('ordinary design token text')).toBe(true);
    expect(plaintext.includes('ordinary design runToken text')).toBe(true);
    const snapshot = new Database(snapshotFile, { readonly: true });
    try {
      expect(snapshot.prepare('SELECT * FROM sessions').all()).toEqual([]);
      expect(snapshot.pragma('freelist_count', { simple: true })).toBe(0);
      expect(snapshot.pragma('journal_mode', { simple: true })).toBe('delete');
      const saved = snapshot.prepare("SELECT actor_id AS actor,receipt FROM mapping_receipts WHERE command_id='agent-move'").get() as { actor: string; receipt: string };
      expect(saved.actor).toBe(historyBefore.redo.at(-1)?.actor.id);
      expect(JSON.parse(saved.receipt)).toEqual(agentReceipt);
      const row = snapshot.prepare("SELECT value FROM mapping_history WHERE project_id='p'").get() as { value: string };
      expect(JSON.parse(row.value).redo.at(-1).session).toBe('');
    } finally {
      snapshot.close();
    }

    expect(await json(await uploadBackup(source, 'validate', encrypted))).toEqual({ sourceVersion: ready.version });
    expect(await json(await source.request(backupEndpoint + '/validate',
      selectedBackup(readFileSync(settings.FORKWISE_BACKUP_IDENTITY), encrypted)))).toMatchObject({
      createdAt: manifest.createdAt, sourceVersion: ready.version, currentOnly: [],
      projects: expect.arrayContaining([expect.objectContaining({ id: 'past-media', historyOnly: 1 }),
        expect.objectContaining({ id: 'old', archived: 1, gaps: [
        { id: 'text-restricted', name: null, kind: 'material', restricted: true, reason: '来源权利限制，仅导出索引' },
        { id: 'restricted-file', name: '受限文件.txt', kind: 'file', restricted: true, reason: '来源权利限制，仅导出索引' },
      ] })]),
    });
    expect(readdirSync(root).filter(name => name.startsWith('forkwise-restored-') || name.startsWith('.forkwise-'))).toEqual([]);
    expect(Object.fromEntries(Object.keys(filesBefore).map(path => [path, [statSync(path).mode, sha(readFileSync(path))]]))).toEqual(filesBefore);
    for (const action of ['validate', 'restore'] as const) {
      for (const token of [agent, scopedHuman]) {
        // A fresh socket also tests an actual ciphertext upload rejected before decryption.
        const deniedStatus = await new Promise<number | undefined>((resolve, reject) => {
          const request = httpRequest(source.origin + '/api' + backupEndpoint + '/' + action, {
            method: 'POST', agent: false,
            headers: { Origin: source.origin, Authorization: `Bearer ${token}`,
              'Content-Type': 'application/octet-stream', 'Content-Length': encrypted.length },
          }, response => {
            response.resume();
            response.once('end', () => resolve(response.statusCode));
          });
          request.once('error', reject);
          request.end(encrypted);
        });
        expect(deniedStatus).toBe(403);
      }
    }
    expect(readdirSync(root).filter(name => name.startsWith('forkwise-restored-') || name.startsWith('.forkwise-'))).toEqual([]);
    const wrongKey = await launch(join(root, 'wrong-key'), other);
    children.push(wrongKey.child);
    expect(await json(await uploadBackup(wrongKey, 'validate', encrypted), 422)).toMatchObject({ code: 'BACKUP_WRONG_KEY' });
    const truncated = encrypted.subarray(0, encrypted.length - 17);
    expect(await json(await uploadBackup(source, 'validate', truncated), 422)).toMatchObject({ code: 'BACKUP_CIPHERTEXT' });
    // A prior successful validation cannot authorize publishing changed bytes.
    expect(await json(await uploadBackup(source, 'restore', truncated), 422)).toMatchObject({ code: 'BACKUP_CIPHERTEXT' });
    const forge = (...entries: string[]) => {
      const path = join(sandbox, 'changed.tar');
      execFileSync('/usr/bin/tar', ['--format', 'ustar', '-cf', path, '-C', sandbox, ...entries]);
      return execFileSync(age, ['-r', settings.FORKWISE_BACKUP_RECIPIENT, path], { env: {} });
    };
    const selected = (bytes: Buffer) => source.request(backupEndpoint + '/validate',
      selectedBackup(readFileSync(settings.FORKWISE_BACKUP_IDENTITY), bytes));
    const manifestPath = join(sandbox, 'manifest.json');
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, version: 999 }));
    expect(await json(await selected(forge('manifest.json', 'workspace.sqlite')), 422)).toMatchObject({ code: 'BACKUP_MANIFEST' });
    writeFileSync(manifestPath, JSON.stringify(manifest));
    writeFileSync(join(sandbox, 'unexpected.txt'), 'extra tar entry');
    expect(await json(await uploadBackup(source, 'restore', forge('manifest.json', 'workspace.sqlite', 'unexpected.txt')), 422))
      .toMatchObject({ code: 'BACKUP_TAR' });
    const changed = Buffer.from(plaintext);
    changed[changed.length - 1]! ^= 1;
    writeFileSync(snapshotFile, changed);
    expect(await json(await uploadBackup(source, 'restore', forge('manifest.json', 'workspace.sqlite')), 422)).toMatchObject({ code: 'BACKUP_HASH' });
    function forgeDatabase(change: string | ((db: Database.Database) => void)) {
      writeFileSync(snapshotFile, plaintext);
      const altered = new Database(snapshotFile);
      try {
        if (typeof change === 'string') altered.exec(change);
        else change(altered);
      } finally {
        altered.close();
      }
      const bytes = readFileSync(snapshotFile);
      writeFileSync(join(sandbox, 'manifest.json'), JSON.stringify({
        ...manifest, backupId: crypto.randomUUID(), database: { bytes: bytes.length, sha256: sha(bytes) },
      }));
      return forge('manifest.json', 'workspace.sqlite');
    }
    expect(await json(await selected(forgeDatabase('DROP TABLE workspace_chat_layout')))).toMatchObject({
      sourceVersion: ready.version, currentOnly: [],
    });
    expect(await json(await selected(forgeDatabase('PRAGMA user_version=999')), 422)).toMatchObject({ code: 'BACKUP_DATABASE_FORMAT' });
    // Edit the parsed card outside SQLite JSON1 so the unchanged deep opaque block stays intact.
    const { item, ...withoutItem } = stateBefore.cards[0]!;
    const { versionId: _poseVersion, ...withoutPoseVersion } = item;
    const projectionChanges = [
      "DELETE FROM mapping_changes WHERE project_id='p' AND revision=1",
      "UPDATE mapping_changes SET receipt=json_remove(receipt,'$.after.versionId') WHERE project_id='p' AND revision=1",
      "UPDATE mapping_changes SET receipt=json_set(receipt,'$.after.versionId',123) WHERE project_id='p' AND revision=1",
      ...[withoutItem, { ...withoutItem, item: null },
        { ...withoutItem, item: { ...item, pose: { ...item.pose, width: 0 } } },
        { ...withoutItem, item: withoutPoseVersion },
      ].map(card => (db: Database.Database) => {
        db.prepare("UPDATE mapping_cards SET value=? WHERE project_id='p' AND id='card'").run(JSON.stringify(card));
      }),
      "UPDATE mapping_connectors SET value=json_set(value,'$.start',NULL) WHERE project_id='connector-source-project' AND id='line'",
    ];
    const projectionErrors = [];
    for (const change of projectionChanges) {
      const fixture = forgeDatabase(change);
      for (const action of ['validate', 'restore'] as const) {
        const response = await uploadBackup(source, action, fixture);
        const body = JSON.parse(await response.text()) as { code?: string };
        projectionErrors.push({ action, status: response.status, code: body.code });
      }
    }
    expect(projectionErrors).toEqual(projectionChanges.flatMap(() =>
      ['validate', 'restore'].map(action => ({ action, status: 422, code: 'BACKUP_DATABASE_INTEGRITY' })),
    ));
    const invalidConnectors = [
      ["UPDATE mapping_connectors SET value=json_set(value,'$.start.point',NULL) WHERE project_id='connector-source-project' AND id='line'",
        'mapping.connectors[0].start.point'],
      [(db: Database.Database) => {
        db.prepare("UPDATE mapping_connectors SET value=json_set(value,'$.end.itemId',?) WHERE project_id='connector-source-project' AND id='line'").run(otherProjectItem);
      }, 'mapping.connectors[0].end.itemId'],
      ["DELETE FROM mapping_connector_ids WHERE project_id='connector-source-project' AND id='line'", '普通连线同项目的身份记录'],
    ] as const;
    const connectorErrors = [];
    for (const [change, reason] of invalidConnectors) {
      const fixture = forgeDatabase(change);
      for (const action of ['validate', 'restore'] as const) {
        const response = await uploadBackup(source, action, fixture);
        const body = await response.json() as { code?: string; message?: string };
        connectorErrors.push({ action, status: response.status, code: body.code, reason: body.message?.includes(reason) });
      }
    }
    expect(connectorErrors).toEqual(invalidConnectors.flatMap(() =>
      ['validate', 'restore'].map(action => ({ action, status: 422, code: 'BACKUP_DATABASE_INTEGRITY', reason: true })),
    ));
    expect(readdirSync(root).filter(name => name.startsWith('forkwise-restored-') || name.startsWith('.forkwise-'))).toEqual([]);
    for (const [sql, code] of [
      ["DELETE FROM mapping_assets WHERE project_id='p' AND id='attachment'", 'BACKUP_ASSET_MISSING'],
      ["DELETE FROM mapping_assets WHERE project_id='p' AND id='image'", 'BACKUP_ASSET_MISSING'],
      ["UPDATE mapping_import_archive SET research=json_set(research,'$.tasks[0].runToken','forged-legacy-token') WHERE project_id='old'", 'BACKUP_SESSIONS'],
      ["UPDATE mapping_import_archive SET research=json_set(research,'$.versions[0].snapshot.data.citation.quote','未省略的受限原句') WHERE project_id='old'", 'BACKUP_RESTRICTED_RESEARCH'],
      ["UPDATE mapping_tags SET value='invalid-json' WHERE project_id='p' AND id='tag'", 'BACKUP_DATABASE_INTEGRITY'],
      ["UPDATE mapping_tags SET value='null' WHERE project_id='p' AND id='tag'", 'BACKUP_DATABASE_INTEGRITY'],
      ["DELETE FROM mapping_card_ids WHERE project_id='p' AND id='card'", 'BACKUP_DATABASE_INTEGRITY'],
      ["UPDATE mapping_card_ids SET project_id='old' WHERE project_id='p' AND id='card'", 'BACKUP_DATABASE_INTEGRITY'],
    ] as const) {
      expect(await json(await uploadBackup(source, 'restore', forgeDatabase(sql)), 422)).toMatchObject({ code });
    }
    for (const field of ['$.layout.data', '$.actionHistory.entries[0].layout.before', '$.actionHistory.entries[0].layout.after']) {
      const update = `UPDATE mapping_import_archive
        SET research=json_set(research,'${field}.canvas.annotations.files.restricted',
          json_object('dataURL','data:image/png;base64,${restrictedBytes.toString('base64')}'))
        WHERE project_id='old'`;
      expect(await json(await uploadBackup(source, 'restore', forgeDatabase(update)), 422)).toMatchObject({ code: 'BACKUP_RESTRICTED_RESEARCH' });
    }
    expect(readdirSync(root).filter(name => name.startsWith('forkwise-restored-') || name.startsWith('.forkwise-'))).toEqual([]);

    const restrictedParent = join(root, 'read-only-parent');
    mkdirSync(restrictedParent, { mode: 0o700 });
    const insideReadOnlyParent = await launch(join(restrictedParent, 'source'), settings);
    children.push(insideReadOnlyParent.child);
    chmodSync(restrictedParent, 0o500);
    try {
      expect(await json(await insideReadOnlyParent.request(backupEndpoint + '/download', { method: 'POST' }), 503)).toMatchObject({
        code: 'BACKUP_STAGING', message: expect.stringContaining('备份临时目录'),
      });
      expect(await json(await uploadBackup(insideReadOnlyParent, 'restore', encrypted), 503)).toMatchObject({
        code: 'BACKUP_STAGING', message: expect.stringContaining('恢复临时目录'),
      });
    } finally {
      chmodSync(restrictedParent, 0o700);
    }
    const diskFull = await launch(join(root, 'restore-disk-full'), settings, `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      import { Writable } from 'node:stream';
      const createWriteStream = fs.createWriteStream;
      fs.createWriteStream = (path, options) => {
        if (typeof path === 'string' && path.includes('/.forkwise-restore-') && path.endsWith('/workspace.sqlite'))
          return new Writable({
            write(_chunk, _encoding, done) { done(Object.assign(new Error('Synthetic disk full'), { code: 'ENOSPC' })); },
          });
        return createWriteStream(path, options);
      };
      syncBuiltinESMExports();
    `);
    children.push(diskFull.child);
    expect(await json(await diskFull.request(backupEndpoint + '/validate',
      selectedBackup(readFileSync(settings.FORKWISE_BACKUP_IDENTITY), encrypted)), 503)).toMatchObject({
      code: 'BACKUP_RESTORE_STAGING', message: expect.stringContaining('磁盘空间'),
    });
    expect(await json(await uploadBackup(diskFull, 'restore', encrypted), 503)).toMatchObject({
      code: 'BACKUP_RESTORE_STAGING', message: expect.stringContaining('磁盘空间'),
    });
    expect(readdirSync(root).filter(name => name.startsWith('forkwise-restored-') || name.startsWith('.forkwise-'))).toEqual([]);

    const preview = await json<{ proof: string }>(await selected(encrypted));
    expect(preview.proof).toEqual(expect.any(String));
    const build = (bytes = encrypted, keys = readFileSync(settings.FORKWISE_BACKUP_IDENTITY)) => {
      const request = selectedBackup(keys, bytes);
      return source.request(backupEndpoint + '/restore', { ...request, headers: { ...request.headers, 'X-Backup-Preview': preview.proof } });
    };
    const different = Buffer.from(await (await source.request(backupEndpoint + '/download', { method: 'POST' })).arrayBuffer());
    expect((await build(different)).status).toBe(409);
    expect((await build(encrypted, Buffer.concat([readFileSync(settings.FORKWISE_BACKUP_IDENTITY),
      readFileSync(other.FORKWISE_BACKUP_IDENTITY)]))).status).toBe(409);
    expect((await uploadBackup(source, 'restore', encrypted, { 'X-Backup-Preview': preview.proof })).status).toBe(409);
    expect((await build(truncated)).status).toBe(422);
    expect(readdirSync(root).filter(name => name.includes('restore-') && name.startsWith('.forkwise-'))).toEqual([]);
    const collision = join(root, `forkwise-restored-${manifest.backupId}`);
    mkdirSync(collision, { mode: 0o700 });
    expect(await json(await uploadBackup(source, 'restore', encrypted), 409)).toMatchObject({ code: 'BACKUP_TARGET_EXISTS' });
    expect((await build()).status).toBe(409);
    expect(readdirSync(collision)).toEqual([]);
    rmdirSync(collision);
    const restored = await json<{ directory: string; sourceVersion: string }>(await uploadBackup(source, 'restore', encrypted), 201);
    expect(restored.sourceVersion).toBe(ready.version);
    expect(readdirSync(restored.directory)).toEqual(['workspace.sqlite']);
    expect(statSync(restored.directory).mode & 0o777).toBe(0o700);
    expect(statSync(join(restored.directory, 'workspace.sqlite')).mode & 0o777).toBe(0o600);
    expect(await json(await uploadBackup(source, 'restore', encrypted), 409)).toMatchObject({ code: 'BACKUP_TARGET_EXISTS' });
    expect(sha(readFileSync(join(restored.directory, 'workspace.sqlite')))).toBe(manifest.database.sha256);
    expect(Object.fromEntries(Object.keys(filesBefore).map(path => [path, [statSync(path).mode, sha(readFileSync(path))]]))).toEqual(filesBefore);
    expect(readdirSync(root).filter(name => name.startsWith('.forkwise-'))).toEqual([]);

    const { review } = await json<{ review: string }>(await build(), 201);
    const inspect = (path: string, token = source.token) => source.request(backupEndpoint + '/review/' + path,
      { method: 'POST', headers: { 'X-Backup-Review': review, Authorization: 'Bearer ' + token } });
    expect((await inspect('project/p', agent)).status).toBe(403);
    expect((await inspect('project/p', scopedHuman)).status).toBe(403);
    expect((await source.request('/mapping/execute', { method: 'POST', headers: { Authorization: 'Bearer ' + review } })).status).toBe(401);
    expect((await inspect('execute')).ok).toBe(false);
    for (const [path, body, token] of [
      ['/mapping/execute', { ...createCard, commandId: 'no-copy-edit', projectId: 'p', expected: null }, source.token],
      ['/mapping/execute', { type: 'pose.move', projectId: 'p', commandId: 'no-agent', expected: pose, payload: { id: 'card', x: 0, y: 0 } }, agent],
      ...['history.undo', 'history.redo'].map(type => ['/mapping/execute', { type, commandId: type, projectId: 'p',
        expected: stateBefore.project.revision, payload: {} }, source.token] as const),
      ['/mapping/projects/p/organize/tasks', {}, source.token],
      ['/mapping/projects/p/organize/tasks/task/retry', {}, source.token],
      ['/agent-chat/conversations/copy/turns', {}, source.token],
    ] as const) {
      expect(await json(await source.request(path, { method: 'POST', body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'X-Backup-Review': review } }), 403))
        .toMatchObject({ code: 'BACKUP_READ_ONLY' });
    }
    expect(await json(await inspect('project/p'))).toMatchObject({ cards: stateBefore.cards, history: historyBefore });
    expect((await inspect('asset/past-media/historical-card/' + historicAssetId)).status).toBe(404);
    expect(await (await inspect('asset/p/card/attachment')).text()).toBe(attachmentBytes.toString());
    for (const path of ['asset/old/card/attachment', 'asset/p/wrong/attachment', 'asset/old/card/restricted-file'])
      expect((await inspect(path)).status).toBe(404);
    const retrieve = (id: string, body: unknown, token = source.token) =>
      source.request(backupEndpoint + '/review/retrieve/' + id, { method: 'POST', body: JSON.stringify(body),
        headers: { 'X-Backup-Review': review, 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } });
    const projectsBefore = await json<Project[]>(await source.request('/mapping/projects'));
    for (const token of [agent, scopedHuman]) expect((await retrieve('p', { action: 'preview' }, token)).status).toBe(403);
    const previewProject = await json<{ proof: string }>(await retrieve('p', { action: 'preview' }));
    expect(previewProject).toMatchObject({ sourceProjectId: 'p', suggestedName: '合成工作台', failures: [] });
    expect(await json(await retrieve('old', { action: 'preview' }))).toMatchObject({
      gaps: expect.arrayContaining([expect.stringContaining('来源权利限制')]),
    });
    const target = 'acaa20f1-04a1-4367-9132-b4ad946cb609';
    const confirm = { action: 'confirm', proof: previewProject.proof, projectId: target, name: '合成工作台', workspaceDirectory: { mode: 'default' } };
    expect((await retrieve('p', { ...confirm, base64: 'AAAA' })).status).toBe(400);
    expect((await retrieve('old', confirm)).status).toBe(409);
    expect(await json(await retrieve('p', confirm), 409)).toMatchObject({ code: 'PROJECT_DIRECTORY_CONFLICT' });
    expect(await json(await source.request('/mapping/projects'))).toEqual(projectsBefore);
    const database = join(restored.directory, 'workspace.sqlite');
    const moved = join(root, 'moved-database');
    const original = readFileSync(database);
    writeFileSync(database, Buffer.concat([original, Buffer.from('changed')]));
    expect((await inspect('project/p')).status).toBe(409);
    expect((await retrieve('p', confirm)).status).toBe(409);
    expect((await build()).status).toBe(409);
    expect(readFileSync(database).length).toBe(original.length + 7);
    writeFileSync(database, original);
    chmodSync(database, 0o644);
    expect((await inspect('project/p')).status).toBe(409);
    chmodSync(database, 0o600);
    expect((await inspect('project/p')).status).toBe(200);
    renameSync(database, moved);
    writeFileSync(database, readFileSync(moved), { mode: 0o600 });
    expect((await inspect('project/p')).status).toBe(409);
    expect((await build()).status).toBe(409);
    renameSync(moved, database);
    const destination = join(root, 'destination');
    mkdirSync(destination);
    const renamed = { ...confirm, workspaceDirectory: { mode: 'existing', path: destination } };
    const retrieved = await json(await retrieve('p', renamed));
    expect(await json(await retrieve('p', renamed))).toEqual(retrieved);
    expect(await json(await source.request('/mapping/projects'))).toHaveLength(projectsBefore.length + 1);
    const copyUrl = '/mapping/projects/' + target;
    const result = await json<ProjectState>(await source.request(copyUrl));
    expect(result.project).toMatchObject({ name: '合成工作台', revision: 1, id: target });
    expect(result.cards[0]!.id).not.toBe('card');
    const newAsset = result.cards[0]!.attachments!.items[0]!.assetId;
    expect(await (await source.request(copyUrl + '/assets/' + newAsset + '/content')).text()).toBe(attachmentBytes.toString());
    expect(await json(await source.request(copyUrl + '/history'))).toMatchObject({ undo: [], redo: [] });
    expect(await json(await source.request(mappingEndpoint + '/history'))).toEqual(historyBefore);
    expect((await inspect('close')).ok).toBe(true);
    expect((await inspect('project/p')).ok).toBe(false);
    expect((await retrieve('p', renamed)).status).toBe(403);
    expect(sha(readFileSync(database))).toBe(manifest.database.sha256);
    const reopened = await launch(restored.directory, { PATH: root });
    children.push(reopened.child);
    expect(reopened.token).not.toBe(source.token);
    expect((await reopened.request('/mapping/projects', { headers: { Authorization: `Bearer ${source.token}` } })).status).toBe(401);
    expect((await reopened.request('/mapping/projects', { headers: { Authorization: `Bearer ${agent}` } })).status).toBe(401);
    expect((await json<Project[]>(await reopened.request('/mapping/projects'))).find(value => value.id === 'wal-latest')?.revision).toBe(newProject.revision);
    expect(JSON.stringify(await project(reopened))).toBe(JSON.stringify(stateBefore));
    const linkedCopy = await json<Pick<ProjectState, 'connectors'>>(await reopened.request('/mapping/projects/' + connectorProjectId));
    expect(linkedCopy.connectors).toHaveLength(1);
    expect(linkedCopy.connectors?.[0]?.end).toEqual({ kind: 'bound', itemId: localProjectItem, side: 'right' });
    expect(await json(await reopened.request(mappingEndpoint + '/history'))).toEqual(historyBefore);
    expect(await execute(reopened, createCard)).toEqual(originalReceipt);
    expect((await reopened.request(historicalAsset)).status).toBe(404);
    await execute(reopened, { projectId: 'past-media', type: 'history.redo', commandId: 'restore-historical-media', expected: undonePaste.revision, payload: {} });
    const historicalResponse = await reopened.request(historicalAsset);
    expect(historicalResponse.status).toBe(200);
    expect(sha(Buffer.from(await historicalResponse.arrayBuffer()))).toBe(sha(svg));
    const redo = await execute(reopened, { type: 'history.redo', commandId: 'restored-redo', expected: stateBefore.project.revision, payload: {} });
    expect((await project(reopened)).cards[0]?.item.pose).toMatchObject({ x: 200, y: 300 });
    await execute(reopened, { type: 'history.undo', commandId: 'restored-undo', expected: redo.revision, payload: {} });
    expect((await project(reopened)).cards[0]?.item.pose).toMatchObject({ x: 10, y: 20 });
    expect(JSON.stringify((await project(reopened)).cards[0]?.body.blocks.at(-1))).toBe(JSON.stringify(unknown));
    for (const [id, bytes] of [['attachment', attachmentBytes], ['image', svg]] as const) {
      const content = await reopened.request(mappingEndpoint + `/assets/${id}/content?disposition=attachment`);
      expect(content.status).toBe(200);
      expect(sha(Buffer.from(await content.arrayBuffer()))).toBe(sha(bytes));
    }
    const reopenedOld = await json<{ cards: Card[] }>(await reopened.request(oldPath));
    expect(JSON.stringify(reopenedOld.cards[0]?.body.blocks.at(-1))).toBe(JSON.stringify(opaqueImage));
    const wholeProject = await reopened.request(oldPath + '/export.package');
    expect(wholeProject.status).toBe(200);
    const imported = readZip(Buffer.from(await wholeProject.arrayBuffer()));
    const { research } = JSON.parse(imported.get('forkwise-project.json')!.toString());
    expect(research).toMatchObject({ project: { id: 'old', name: '合成旧研究' }, materials: [{ text: null, omission: '来源权利限制，仅导出索引' }],
      tasks: [{ id: 'old-task', runToken: null, error: '已归档任务原文' }],
      files: [{ base64: wrappedBase64(originalBytes) }, { base64: null, omission: '来源权利限制，仅导出索引' }] });
    const restoredInline = await json<{ base64: string }>(await reopened.request('/mapping/projects/old/assets/attachment'));
    expect(restoredInline.base64).toBe(wrappedBase64(attachmentBytes));
    expect(JSON.stringify(await project(source))).toBe(JSON.stringify(stateBefore));

    const damagedCopy = new Database(join(reopened.directory, 'workspace.sqlite'));
    try {
      damagedCopy.prepare("UPDATE mapping_assets SET value=json_set(value,'$.base64',?) WHERE project_id='p' AND id='attachment'")
        .run(Buffer.from('原件已损坏').toString('base64'));
      damagedCopy.prepare("DELETE FROM mapping_assets WHERE project_id='p' AND id='image'").run();
    } finally {
      damagedCopy.close();
    }
    expect(await json(await reopened.request(mappingEndpoint + '/assets/attachment/content'), 422)).toMatchObject({ code: 'ASSET_CORRUPT' });
    expect(await json(await reopened.request(mappingEndpoint + '/assets/image/content'), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect((await reopened.request(mappingEndpoint + '/assets/attachment/content', { method: 'HEAD' })).status).toBe(422);
    expect((await reopened.request(mappingEndpoint + '/assets/image/content', { method: 'HEAD' })).status).toBe(404);
    await stop(reopened.child);
    await expect(fetch(reopened.origin)).rejects.toThrow();
  } finally {
    for (const child of children.reverse()) await stop(child);
    rmSync(root, { recursive: true, force: true });
  }
}, 45000);

it.skipIf(!ageDirectory)('受管备份首次核对、写满回滚、同父目录隔离、重开和另存', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-managed-'));
  const directory = join(root, 'source');
  const children: ChildProcess[] = [];
  try {
    const settings = { PATH: ageDirectory };
    const source = await launch(directory, settings, `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const rename = fs.renameSync;
      let attempt = 0;
      fs.renameSync = (from, to) => {
        if (to.endsWith('/catalog.json') && ++attempt !== 2)
          throw Object.assign(new Error('fixture'), {code:'ENOSPC'});
        return rename(from, to);
      };
      syncBuiltinESMExports();
    `);
    children.push(source.child);
    const status = async (w: Workspace) => (await w.request(backupEndpoint)).json();
    const post = (w: Workspace, action: string, digest?: string) => w.request(backupEndpoint + action, {
      method: 'POST', headers: digest ? { 'X-Recovery-Digest': digest } : {},
    });
    expect(await status(source)).toMatchObject({ needsKey: true, records: [], backupBlockedReason: null });
    const key = await post(source, '/key');
    expect(key.status).toBe(200);
    expect(key.headers.get('cache-control')).toContain('no-store');
    const digest = sha(Buffer.from(await key.arrayBuffer()));
    expect((await post(source, '/create', sha('wrong'))).status).toBe(409);
    expect((await post(source, '/create')).status).toBe(409);
    expect(await json(await post(source, '/create', digest), 503)).toMatchObject({ code: 'BACKUP_SPACE' });
    expect(await status(source)).toMatchObject({ needsKey: true, records: [] });
    const { records: [first] } = await (await post(source, '/create', digest)).json();
    expect(first).toMatchObject({ kind: 'manual', verified: false });
    expect(Date.parse(first.expiresAt) - Date.parse(first.createdAt)).toBe(30 * 86400000);
    expect(await json(await post(source, '/create'), 503)).toMatchObject({ code: 'BACKUP_SPACE' });
    expect((await status(source)).records).toEqual([first]);
    const other = await launch(join(root, 'other'), settings);
    children.push(other.child);
    expect(await status(other)).toMatchObject({ needsKey: true, records: [] });
    expect((await post(other, '/records/' + first.id)).status).toBe(404);
    await stop(source.child);
    const reopened = await launch(directory, settings);
    children.push(reopened.child);
    expect(await status(reopened)).toMatchObject({ needsKey: false, records: [first] });
    expect((await post(reopened, '/key')).status).toBe(409);
    const copy = await post(reopened, '/records/' + first.id);
    expect((await copy.arrayBuffer()).byteLength).toBe(first.size);
    expect((await status(reopened)).records).toEqual([first]);
    expect((await post(reopened, '/create')).status).toBe(201);
    const saved = (await status(reopened)).records;
    await stop(reopened.child);
    const conflict = await launch(directory, makeKey(root, 'different-key'));
    children.push(conflict.child);
    expect(await status(conflict)).toMatchObject({ backupBlockedReason: expect.stringContaining('不一致'), records: saved });
    expect((await post(conflict, '/create')).status).toBe(409);
    expect((await post(conflict, '/key')).status).toBe(409);
    expect((await status(conflict)).records).toEqual(saved);
  } finally {
    for (const child of children.reverse()) await stop(child);
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(!ageDirectory)('发布后临时目录清理失败仍返回首条成功记录，残留目录不含明文', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-committed-'));
  try {
    const source = await launch(join(root, 'source'), { PATH: ageDirectory }, `
      import fs from 'node:fs/promises';
      import { syncBuiltinESMExports } from 'node:module';
      const rm = fs.rm;
      fs.rm = (path, options) => {
        if (options?.recursive && path.includes('/.forkwise-backup-')) throw new Error('fixture');
        return rm(path, options);
      };
      syncBuiltinESMExports();
    `);
    try {
      const key = await source.request(backupEndpoint + '/key', { method: 'POST' });
      const response = await source.request(backupEndpoint + '/create', {
        method: 'POST', headers: { 'X-Recovery-Digest': sha(Buffer.from(await key.arrayBuffer())) },
      });
      const result = await json<{ records: unknown[]; cleanupPending: boolean }>(response, 201);
      expect(result.cleanupPending).toBe(true);
      expect(result.records).toHaveLength(1);
      expect(await json(await source.request(backupEndpoint))).toMatchObject({ needsKey: false, records: result.records });
      const stages = readdirSync(root).filter(name => name.startsWith('.forkwise-backup-'));
      expect(stages).toHaveLength(1);
      expect(readdirSync(join(root, stages[0]!))).toEqual([]);
    } finally { await stop(source.child); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it.skipIf(!ageDirectory)('管理恢复密钥只读核对，换钥写满和重开回滚，成功后兼容原启动公钥并拒绝陌生配置', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-key-change-'));
  const directory = join(root, 'source');
  const children: ChildProcess[] = [];
  try {
    const original = makeKey(root, 'original');
    const other = makeKey(root, 'different');
    const settings = { PATH: ageDirectory, FORKWISE_BACKUP_RECIPIENT: original.FORKWISE_BACKUP_RECIPIENT };
    let w = await launch(directory, settings, `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const rename = fs.renameSync;
      let attempt = 0;
      fs.renameSync = (from, to) => {
        if (to.endsWith('/catalog.json') && ++attempt === 2)
          throw Object.assign(new Error('fixture'), {code:'ENOSPC'});
        return rename(from, to);
      };
      syncBuiltinESMExports();
    `);
    children.push(w.child);
    const post = (action: string, digest?: string) => w.request(backupEndpoint + action, {
      method: 'POST', headers: digest ? { 'X-Recovery-Digest': digest } : {},
    });
    const check = (path: string) => w.request(backupEndpoint + '/key/check', { method: 'POST', body: readFileSync(path) });
    const catalog = join(directory, 'workspace-backups', 'catalog.json');
    expect((await post('/create')).status).toBe(201);
    const before = readFileSync(catalog, 'utf8');
    expect((await check(original.FORKWISE_BACKUP_IDENTITY)).status).toBe(200);
    expect((await check(other.FORKWISE_BACKUP_IDENTITY)).status).toBe(409);
    const pending = await post('/key/replace');
    expect(pending.headers.get('cache-control')).toContain('no-store');
    const digest = sha(Buffer.from(await pending.arrayBuffer()));
    expect((await post('/create/replace')).status).toBe(409);
    expect((await post('/create/replace', sha('wrong'))).status).toBe(409);
    expect((await post('/create', digest)).status).toBe(409);
    expect(await json(await post('/create/replace', digest), 503)).toMatchObject({ code: 'BACKUP_SPACE' });
    expect(readFileSync(catalog, 'utf8')).toBe(before);
    expect(readdirSync(join(directory, 'workspace-backups'))).toHaveLength(2);
    await stop(w.child);
    w = await launch(directory, settings);
    children.push(w.child);
    expect((await post('/create/replace', digest)).status).toBe(409);
    expect((await check(original.FORKWISE_BACKUP_IDENTITY)).status).toBe(200);
    const key = Buffer.from(await (await post('/key/replace')).arrayBuffer());
    expect((await post('/create/replace', sha(key))).status).toBe(201);
    expect((await post('/create/replace', sha(key))).status).toBe(409);
    await stop(w.child);
    w = await launch(directory, settings);
    children.push(w.child);
    expect((await check(original.FORKWISE_BACKUP_IDENTITY)).status).toBe(409);
    expect((await post('/create')).status).toBe(201);
    expect((await (await w.request(backupEndpoint)).json()).records).toHaveLength(3);
    await stop(w.child);
    w = await launch(directory, other);
    children.push(w.child);
    expect((await post('/key/replace')).status).toBe(409);
    expect((await post('/create')).status).toBe(409);
  } finally {
    for (const child of children.reverse()) await stop(child);
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(!ageDirectory).each(['提交前', '提交后'])('只有启动公钥时直接换钥，发布密文后%s中断重开使用对应公钥', async phase => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-change-interrupted-'));
  const directory = join(root, 'source');
  const children: ChildProcess[] = [];
  try {
    const original = makeKey(root, 'original');
    const settings = { PATH: ageDirectory, FORKWISE_BACKUP_RECIPIENT: original.FORKWISE_BACKUP_RECIPIENT };
    const w = await launch(directory, settings, `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const rename = fs.renameSync;
      fs.renameSync = (from, to) => {
        if (to.endsWith('/catalog.json') && JSON.parse(fs.readFileSync(from, 'utf8')).records.length) {
          if (${phase === '提交后'}) rename(from, to);
          process.exit(0);
        }
        return rename(from, to);
      };
      syncBuiltinESMExports();
    `);
    children.push(w.child);
    const key = await w.request(backupEndpoint + '/key/replace', { method: 'POST' });
    expect(key.status).toBe(200);
    const next = Buffer.from(await key.arrayBuffer());
    const replacement = join(root, 'replacement');
    writeFileSync(replacement, next, { mode: 0o600 });
    const exited = once(w.child, 'exit');
    await expect(w.request(backupEndpoint + '/create/replace', {
      method: 'POST', headers: { 'X-Recovery-Digest': sha(next) },
    })).rejects.toThrow();
    await exited;
    const folder = join(directory, 'workspace-backups');
    expect(readdirSync(folder).filter(name => name.endsWith('.tar.age'))).toHaveLength(1);
    const reopened = await launch(directory, settings);
    children.push(reopened.child);
    const status = await (await reopened.request(backupEndpoint)).json();
    expect(status.backupBlockedReason).toBeNull();
    expect(status.records).toHaveLength(phase === '提交前' ? 0 : 1);
    const saved = await reopened.request(backupEndpoint + '/create', { method: 'POST' });
    expect(saved.status).toBe(201);
    const { records: [record] } = await saved.json();
    const identity = phase === '提交前' ? original.FORKWISE_BACKUP_IDENTITY : replacement;
    const tar = execFileSync(join(ageDirectory!, 'age'), ['-d', '-i', identity, join(folder, record.id + '.tar.age')], { env: {}, stdio: 'pipe', maxBuffer: 16000000 });
    expect(tar.includes(Buffer.from('workspace.sqlite'))).toBe(true);
  } finally {
    for (const child of children.reverse()) await stop(child);
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(!ageDirectory)('确认换钥后请求在密文发布前断开，保留原公钥和记录', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-change-aborted-'));
  const directory = join(root, 'source');
  const original = makeKey(root, 'original');
  let workspace: Workspace | undefined;
  try {
    workspace = await launch(directory, { PATH: ageDirectory, FORKWISE_BACKUP_RECIPIENT: original.FORKWISE_BACKUP_RECIPIENT }, `
      import fs from 'node:fs/promises';
      import { Server } from 'node:http';
      import { syncBuiltinESMExports } from 'node:module';
      const open = fs.open;
      const emit = Server.prototype.emit;
      let closed;
      Server.prototype.emit = function(event, ...args) {
        if (event === 'request' && args[0].url.endsWith('/create/replace')) {
          closed = new Promise(resolve => args[1].once('close', resolve));
        }
        return emit.call(this, event, ...args);
      };
      fs.open = async (file, ...args) => {
        if (closed && file.endsWith('/workspace.tar.age')) {
          process.stdout.write('ready');
          await closed;
        }
        return open(file, ...args);
      };
      syncBuiltinESMExports();
    `);
    expect((await workspace.request(backupEndpoint + '/create', { method: 'POST' })).status).toBe(201);
    const catalog = join(directory, 'workspace-backups', 'catalog.json');
    const before = readFileSync(catalog, 'utf8');
    const key = await workspace.request(backupEndpoint + '/key/replace', { method: 'POST' });
    const controller = new AbortController();
    const ready = once(workspace.child.stdout!, 'data');
    const pending = workspace.request(backupEndpoint + '/create/replace', {
      method: 'POST', headers: { 'X-Recovery-Digest': sha(Buffer.from(await key.arrayBuffer())) }, signal: controller.signal,
    });
    expect(String((await ready)[0])).toContain('ready');
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await expect.poll(() => readdirSync(root).filter(name => name.startsWith('.forkwise-backup-'))).toEqual([]);
    expect(readFileSync(catalog, 'utf8')).toBe(before);
  } finally {
    if (workspace) await stop(workspace.child);
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(!ageDirectory)('保留期只改新记录，运行中到期和重开清理均不影响另存件', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-retention-'));
  const directory = join(root, 'source');
  const clock = join(root, 'clock');
  const settings = makeKey(root, 'local.identity');
  const preload = `
    import fs from 'node:fs';
    const now = Date.now;
    Date.now = () => fs.existsSync(${JSON.stringify(clock)}) ? Number(fs.readFileSync(${JSON.stringify(clock)})) : now();
    const interval = global.setInterval;
    global.setInterval = (fn, ms, ...args) => interval(fn, ms === 60000 ? 50 : ms, ...args);
  `;
  let w = await launch(directory, settings, preload);
  try {
    const post = (action: string, body?: object) => w.request(backupEndpoint + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const status = async () => (await w.request(backupEndpoint)).json();
    expect((await status()).retentionDays).toBe(30);
    const { records: [first] } = await (await post('/create')).json();
    expect((await post('/retention', { days: 8 })).ok).toBe(false);
    await json(await post('/retention', { days: 7 }));
    const { records: [second, old] } = await (await post('/create')).json();
    expect(old).toEqual(first);
    expect(Date.parse(second.expiresAt) - Date.parse(second.createdAt)).toBe(7 * 86400000);
    const copy = Buffer.from(await (await post('/records/' + second.id)).arrayBuffer());
    const saved = join(root, 'saved.tar.age');
    writeFileSync(saved, copy);
    const { proof } = await json<{ proof: string }>(await w.request(backupEndpoint + '/records/' + second.id + '/validate',
      { method: 'POST', headers: { 'X-Backup-Record': second.source } }));
    await json(await uploadBackup(w, 'validate', copy));
    expect((await status()).records.map((r: { verified: boolean }) => r.verified)).toEqual([true, false]);
    await json(await post('/retention', { days: 14 }));
    const folder = join(directory, 'workspace-backups');
    writeFileSync(clock, String(Date.parse(second.expiresAt)));
    await expect.poll(() => readdirSync(folder)).not.toContain(second.id + '.tar.age');
    rmSync(clock); // Restore the original session clock after the expiry tick.
    expect((await post('/records/' + second.id)).status).toBe(404);
    expect((await w.request(backupEndpoint + '/records/' + second.id + '/restore',
      { method: 'POST', headers: { 'X-Backup-Record': second.source, 'X-Backup-Preview': proof } })).status).toBe(404);
    expect(existsSync(join(root, 'forkwise-restored-' + second.id))).toBe(false);
    expect((await status()).records).toEqual([first]);
    await stop(w.child);
    writeFileSync(clock, String(Date.parse(first.expiresAt)));
    w = await launch(directory, settings, preload);
    expect(readdirSync(folder)).toEqual(['catalog.json']);
    expect(await status()).toMatchObject({ records: [], retentionDays: 14 });
    expect(sha(readFileSync(saved))).toBe(sha(copy));
  } finally {
    await stop(w.child);
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(!ageDirectory)('确认清理时重新比对文件身份，拒绝同尺寸替换件，失败可重试', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-cleanup-'));
  const directory = join(root, 'source');
  const w = await launch(directory, makeKey(root, 'local.identity'));
  try {
    const { records: [entry] } = await (await w.request(backupEndpoint + '/create', { method: 'POST' })).json();
    const path = join(directory, 'workspace-backups', entry.id + '.tar.age');
    const remove = () => w.request(backupEndpoint + '/records/' + entry.id + '/remove', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: entry.confirm }),
    });
    const original = readFileSync(path);
    const replacement = Buffer.alloc(original.length, 65);
    writeFileSync(path, replacement);
    expect((await remove()).status).toBe(409);
    expect(sha(readFileSync(path))).toBe(sha(replacement));
    expect(await json(await w.request(backupEndpoint))).toMatchObject({ records: [], unavailable: [{ id: entry.id }] });
    writeFileSync(path, original);
    const saved = join(root, 'saved.age');
    renameSync(path, saved);
    symlinkSync(saved, path);
    expect((await remove()).status).toBe(409);
    unlinkSync(path);
    linkSync(saved, path);
    expect((await remove()).status).toBe(409);
    unlinkSync(path);
    writeFileSync(path, original, { mode: 0o600 });
    expect((await remove()).status).toBe(409);
    expect(sha(readFileSync(saved))).toBe(sha(original));
    renameSync(saved, path);
    await json(await remove());
    expect(readdirSync(join(directory, 'workspace-backups'))).toEqual(['catalog.json']);
  } finally {
    await stop(w.child);
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(!ageDirectory)('本机记录倒序且按快照里的研究创建身份区分改名和同号研究', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-membership-'));
  const settings = makeKey(root, 'local.identity');
  try {
    const origins: string[] = [];
    for (const name of ['source', 'other']) {
      const directory = join(root, name);
      const w = await launch(directory, settings);
      try {
        await execute(w, { type: 'project.create', commandId: 'start', payload: { name, workspaceDirectory: { mode: 'default' } } });
        const { versionId } = (await project(w)).project;
        origins.push(versionId);
        const create = () => w.request(backupEndpoint + '/create', { method: 'POST' });
        await json(await create(), 201);
        await execute(w, { type: 'project.rename', commandId: 'rename', expected: versionId, payload: { name: '新名称' } });
        await json(await create(), 201);
        await json(await create(), 201);
        const path = join(directory, 'workspace-backups', 'catalog.json');
        const catalog = JSON.parse(readFileSync(path, 'utf8'));
        for (const record of catalog.records) expect(record.members).toEqual([{ id: 'p', origin: versionId }]);
        catalog.records.reverse();
        catalog.records[0].kind = 'automatic';
        catalog.records[2].kind = 'pre-switch';
        writeFileSync(path, JSON.stringify(catalog));
        const status = await (await w.request(backupEndpoint)).json();
        expect(status.records.map((r: { kind: string }) => r.kind)).toEqual(['pre-switch', 'manual', 'automatic']);
      } finally {
        await stop(w.child);
      }
    }
    expect(origins[1]).not.toBe(origins[0]);
    const other = openMapping(join(root, 'other'), { workspaceBackup: {
      version: '0.1.0 (123456789abc)', recipient: settings.FORKWISE_BACKUP_RECIPIENT, identityFile: settings.FORKWISE_BACKUP_IDENTITY,
    } });
    try {
      other.backup!.scheduleProjectPurge({ id: 'p', origin: origins[0]!, purgeAfter: new Date().toISOString() });
      const owner = other.access.authenticate(other.access.issue('human', ['*']));
      expect(other.backup!.status(owner).records).toHaveLength(3);
    } finally { other.close(); }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(!ageDirectory)('清理已移除密文却写回失败，重开保留待清理状态，可确认重试', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-retry-'));
  const directory = join(root, 'source');
  const settings = makeKey(root, 'local.identity');
  let w = await launch(directory, settings, `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (to.endsWith('/catalog.json') && !JSON.parse(fs.readFileSync(from, 'utf8')).records.length)
        throw Object.assign(new Error(), { code: 'ENOSPC' });
      return rename(from, to);
    };
    syncBuiltinESMExports();
  `);
  try {
    const { records: [entry] } = await (await w.request(backupEndpoint + '/create', { method: 'POST' })).json();
    const remove = () => w.request(backupEndpoint + '/records/' + entry.id + '/remove', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: entry.confirm }),
    });
    expect((await remove()).status).toBe(503);
    await stop(w.child);
    w = await launch(directory, settings);
    expect(await json(await w.request(backupEndpoint))).toMatchObject({ records: [], unavailable: [{ id: entry.id }] });
    expect(await json(await remove())).toMatchObject({ records: [], unavailable: [] });
    expect(readdirSync(join(directory, 'workspace-backups'))).toEqual(['catalog.json']);
  } finally {
    await stop(w.child);
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(!ageDirectory).each(['运行中', '重开'])('研究删除期限在%s清理整份密文与受管恢复副本，保护独立副本及另存文件', async phase => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-purge-'));
  const directory = join(root, 'source');
  const settings = makeKey(root, 'local.identity');
  const clock = join(root, 'clock');
  const preload = `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const rmdir = fs.rmdirSync;
    fs.rmdirSync = (path, ...args) => {
      if (path.includes('forkwise-restored-') && fs.existsSync(${JSON.stringify(join(root, 'busy'))}))
        throw Object.assign(new Error(), { code: 'EBUSY' });
      return rmdir(path, ...args);
    };
    syncBuiltinESMExports();
    const now = Date.now;
    Date.now = () => fs.existsSync(${JSON.stringify(clock)}) ? Number(fs.readFileSync(${JSON.stringify(clock)})) : now();
    const interval = global.setInterval;
    global.setInterval = (fn, ms, ...args) => interval(fn, ms === 60000 ? 100 : ms, ...args);
  `;
  let w = await launch(directory, settings);
  try {
    const create = async () => (await (await w.request(backupEndpoint + '/create', { method: 'POST' })).json()).records[0];
    const folder = join(directory, 'workspace-backups');
    await execute(w, { type: 'project.create', projectId: 'keep', commandId: 'k', payload: { name: '保留', workspaceDirectory: { mode: 'default' } } });
    const keep = await create();
    const legacy = await create();
    const catalogPath = join(folder, 'catalog.json');
    const before = JSON.parse(readFileSync(catalogPath, 'utf8'));
    const historical = before.records[0];
    delete historical.members;
    delete historical.identity;
    delete historical.sha256;
    writeFileSync(catalogPath, JSON.stringify(before));
    await execute(w, { type: 'project.create', commandId: 'p', payload: { name: '同名', workspaceDirectory: { mode: 'default' } } });
    const origin = (await project(w)).project.versionId;
    const restored: string[] = [];
    const files: string[] = [];
    for (let i = 0; i < 3; i++) {
      const record = await create();
      const path = join(folder, record.id + '.tar.age');
      files.push(path);
      const bytes = readFileSync(path);
      writeFileSync(join(root, 'saved.age'), bytes);
      const copy = await json<{ directory: string }>(await uploadBackup(w, 'restore', bytes), 201);
      restored.push(copy.directory);
    }
    const independent = await launch(restored[1]!, { PATH: root });
    await stop(independent.child);
    const extra = join(restored[2]!, 'unmanaged.txt');
    writeFileSync(extra, 'untouched');
    mkdirSync(join(restored[2]!, 'agent-chat'), { mode: 0o700 });
    writeFileSync(join(restored[2]!, 'local-access.json'), '{}', { mode: 0o600 });
    const old = join(root, 'forkwise-restored-00000000-0000-4000-8000-000000000000');
    mkdirSync(old);
    writeFileSync(join(old, 'workspace.sqlite'), 'legacy');
    await stop(w.child);
    const mapping = openMapping(directory, { workspaceBackup: {
      version: '0.1.0 (123456789abc)', recipient: settings.FORKWISE_BACKUP_RECIPIENT, identityFile: settings.FORKWISE_BACKUP_IDENTITY,
    } });
    const due = Date.now() + 60_000;
    try {
      mapping.backup!.scheduleProjectPurge({ id: 'p', origin, purgeAfter: new Date(due).toISOString() });
      mapping.backup!.scheduleProjectPurge({ id: 'p', origin, purgeAfter: new Date(due + 86400000).toISOString() });
      const owner = mapping.access.authenticate(mapping.access.issue('human', ['*']));
      mapping.backup!.setRetention(owner, 30);
      expect(mapping.backup!.status(owner).records).toHaveLength(5);
    } finally { mapping.close(); }
    writeFileSync(join(root, 'busy'), '');
    if (phase === '重开') writeFileSync(clock, String(due));
    w = await launch(directory, settings, preload);
    if (phase === '运行中') writeFileSync(clock, String(due));
    await expect.poll(() => files.some(file => existsSync(file)), { timeout: 5000 }).toBe(false);
    await expect.poll(() => readdirSync(restored[0]!)).toEqual([]);
    unlinkSync(join(root, 'busy'));
    await w.request(backupEndpoint + '/retry-copies', { method: 'POST' });
    expect(existsSync(restored[0]!)).toBe(false);
    expect(existsSync(join(restored[1]!, 'workspace.sqlite'))).toBe(true);
    expect(readFileSync(extra, 'utf8')).toBe('untouched');
    expect(readFileSync(join(old, 'workspace.sqlite'), 'utf8')).toBe('legacy');
    const status = await (await w.request(backupEndpoint)).json();
    expect(status.records).toEqual([keep]);
    expect(existsSync(join(folder, legacy.id + '.tar.age'))).toBe(true);
    expect((await w.request(backupEndpoint + '/records/' + legacy.id, { method: 'POST' })).status).toBe(404);
    expect(status.pendingCopies).toEqual([restored[2]]);
    const busy = openSync(join(restored[2]!, 'workspace.sqlite'), 'r');
    const retry = async () => (await w.request(backupEndpoint + '/retry-copies', { method: 'POST' })).json();
    try {
      unlinkSync(extra);
      rmdirSync(join(restored[2]!, 'agent-chat'));
      unlinkSync(join(restored[2]!, 'local-access.json'));
      expect((await retry()).pendingCopies).toEqual([restored[2]]);
      expect(existsSync(restored[2]!)).toBe(true);
    } finally { closeSync(busy); }
    expect((await retry()).pendingCopies).toEqual([]);
    expect(existsSync(restored[2]!)).toBe(false);
    expect((await w.request(backupEndpoint + '/create', { method: 'POST' })).status).toBe(409);
    expect((await uploadBackup(w, 'restore', readFileSync(join(root, 'saved.age')))).status).toBe(409);
    expect((await project(w)).project.versionId).toBe(origin);
  } finally {
    await stop(w.child);
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);

it.skipIf(!ageDirectory)('旧密文完整核验后标记已校验但无删除权，重开不重复读取未变密文', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-legacy-verify-'));
  const directory = join(root, 'source');
  const folder = join(directory, 'workspace-backups');
  const settings = makeKey(root, 'local.identity');
  let w = await launch(directory, settings);
  try {
    const create = () => w.request(backupEndpoint + '/create', { method: 'POST' });
    const { records: [first] } = await (await create()).json();
    const file = join(folder, first.id + '.tar.age');
    const catalogPath = join(folder, 'catalog.json');
    const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
    const { id, size, kind, createdAt, expiresAt, verified } = catalog.records[0];
    catalog.records = [{ id, size, kind, createdAt, expiresAt, verified }];
    writeFileSync(catalogPath, JSON.stringify(catalog));
    const original = readFileSync(file);
    chmodSync(file, 0o000);
    try {
      expect(await json(await w.request(backupEndpoint))).toMatchObject({
        records: [], unavailable: [{ id, verified: false, confirm: null }],
      });
      expect(await json(await create(), 201)).toMatchObject({ records: [{ verified: false }] });
      await json(await uploadBackup(w, 'validate', original));
    } finally { chmodSync(file, 0o600); }
    await json(await uploadBackup(w, 'validate', original));
    const row = async () => (await (await w.request(backupEndpoint)).json()).records.find((record: { id: string }) => record.id === id);
    expect(await row()).toMatchObject({ id, verified: true, confirm: null });
    renameSync(file, file + '.original');
    writeFileSync(file, original, { mode: 0o600 });
    expect(await row()).toMatchObject({ verified: false, confirm: null });
    await json(await uploadBackup(w, 'validate', original));
    expect(await row()).toMatchObject({ verified: true, confirm: null });
    await json(await create(), 201);
    await stop(w.child);
    w = await launch(directory, settings, `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const open = fs.openSync;
      fs.openSync = (path, ...args) => {
        if (String(path).endsWith('.tar.age')) throw new Error('unexpected synchronous ciphertext read');
        return open(path, ...args);
      };
      syncBuiltinESMExports();
    `);
    const status = async () => (await w.request(backupEndpoint)).json();
    expect((await status()).records).toHaveLength(3);
    expect((await (await create()).json()).records).toHaveLength(4);
    writeFileSync(file, Buffer.alloc(size, 65));
    expect((await status()).records.some((entry: { id: string }) => entry.id === id)).toBe(false);
  } finally {
    await stop(w.child);
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(!ageDirectory)('无创建记录的旧研究升级后仍可备份，删除期限不能把未知来源当成同号来源', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-legacy-origin-'));
  const directory = join(root, 'workspace');
  const settings = makeKey(root, 'local.identity');
  openMapping(directory).close();
  const db = new Database(join(directory, 'workspace.sqlite'));
  try {
    db.prepare('INSERT INTO mapping_projects VALUES(?,?,?,1)').run('p', '旧研究', 'old-version');
  } finally { db.close(); }
  let w = await launch(directory, settings);
  try {
    await execute(w, { type: 'project.rename', expected: 'old-version', commandId: 'rename', payload: { name: '改名后的旧研究' } });
    const create = () => w.request(backupEndpoint + '/create', { method: 'POST' });
    const { records: [entry] } = await json<{ records: [{ id: string }] }>(await create(), 201);
    const file = join(directory, 'workspace-backups', entry.id + '.tar.age');
    expect(await json(await w.request(backupEndpoint + '/validate',
      selectedBackup(readFileSync(settings.FORKWISE_BACKUP_IDENTITY), readFileSync(file))))).toMatchObject({
      projects: [{ id: 'p', origin: null, relation: 'unknown' }], currentOnly: [],
    });
    const copy = await json<{ directory: string }>(await uploadBackup(w, 'restore', readFileSync(file)), 201);
    const another = async () => {
      const { records: [next] } = await json<{ records: [{ id: string }] }>(await create(), 201);
      const bytes = readFileSync(join(directory, 'workspace-backups', next.id + '.tar.age'));
      return json<{ directory: string }>(await uploadBackup(w, 'restore', bytes), 201);
    };
    const independent = await another();
    const opened = await launch(independent.directory, { PATH: root });
    await stop(opened.child);
    const gone = await another();
    renameSync(gone.directory, join(root, 'moved'));
    await stop(w.child);
    const mapping = openMapping(directory, { workspaceBackup: {
      version: '0.1.0 (123456789abc)', recipient: settings.FORKWISE_BACKUP_RECIPIENT, identityFile: settings.FORKWISE_BACKUP_IDENTITY,
    } });
    try {
      mapping.backup!.scheduleProjectPurge({ id: 'p', origin: crypto.randomUUID(), purgeAfter: new Date().toISOString() });
    } finally { mapping.close(); }
    w = await launch(directory, settings);
    const status = await (await w.request(backupEndpoint)).json();
    expect(status.pendingCopies).toEqual([]);
    expect(status.unknownCopies).toEqual([copy.directory]);
    expect(status.unavailable).toHaveLength(3);
    expect(status.unavailable.every((record: { unknownOrigin: boolean }) => record.unknownOrigin)).toBe(true);
    expect(existsSync(join(independent.directory, 'workspace.sqlite'))).toBe(true);
    expect(existsSync(join(root, 'moved', 'workspace.sqlite'))).toBe(true);
    expect(existsSync(file)).toBe(true);
    expect(existsSync(join(copy.directory, 'workspace.sqlite'))).toBe(true);
    expect((await w.request(backupEndpoint + '/records/' + entry.id, { method: 'POST' })).status).toBe(404);
    expect((await create()).status).toBe(409);
    expect((await uploadBackup(w, 'restore', readFileSync(file))).status).toBe(409);
  } finally {
    await stop(w.child);
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(!ageDirectory)('每日自动备份仅在保存后满一天执行，跨期先清理、失败可重试，主动删除不补', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-daily-'));
  const directory = join(root, 'source');
  const folder = join(directory, 'workspace-backups');
  const clock = join(root, 'clock');
  const full = join(root, 'full');
  const day = 86400000;
  const start = Date.now();
  const advance = (offset: number) => writeFileSync(clock, String(start + offset));
  advance(0);
  const preload = `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (fs.existsSync(${JSON.stringify(full)}) && (from.includes('.forkwise-backup-') ||
          (to.endsWith('/catalog.json') && fs.readFileSync(${JSON.stringify(full)}, 'utf8') === 'intent')))
        throw Object.assign(new Error(), { code: 'ENOSPC' });
      return rename(from, to);
    };
    syncBuiltinESMExports();
    Date.now = () => Number(fs.readFileSync(${JSON.stringify(clock)}));
    const interval = global.setInterval;
    global.setInterval = (fn, ms, ...args) => interval(fn, ms === 60000 ? 50 : ms, ...args);
  `;
  const settings = makeKey(root, 'local.identity');
  let w = await launch(directory, settings, preload);
  const reopen = async (offset: number) => {
    await stop(w.child);
    advance(offset);
    w = await launch(directory, settings, preload);
  };
  const post = (action: string, body?: object) => w.request(backupEndpoint + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const status = async () => (await w.request(backupEndpoint)).json();
  const toggle = (enabled: boolean) => post('/automatic', { enabled });
  const settle = () => new Promise(resolve => setTimeout(resolve, 300));
  try {
    expect(await status()).toMatchObject({ automatic: false, canEnable: false });
    expect((await toggle(true)).status).toBe(409);
    await execute(w, { type: 'project.create', commandId: 'p', payload: { name: '每日', workspaceDirectory: { mode: 'default' } } });
    await json(await post('/retention', { days: 7 }));
    await json(await post('/create'), 201);
    await json(await toggle(true));
    await reopen(day);
    await settle();
    expect(await status()).toMatchObject({ automatic: true, records: [{ kind: 'manual' }] });
    await json(await post('/create'), 201);
    await execute(w, { type: 'asset.save', commandId: 'asset', payload: {
      id: 'attachment', name: '原件.txt', mime: 'text/plain', base64: 'YQ==', kind: 'file',
    } });
    await reopen(2 * day - 1);
    await settle();
    expect((await status()).records).toHaveLength(2);
    writeFileSync(full, '');
    expect((await post('/create')).status).toBe(503);
    advance(2 * day);
    await expect.poll(async () => (await status()).automaticError).toContain('空间');
    expect((await status()).records).toHaveLength(2);
    unlinkSync(full);
    await json(await post('/retry-automatic'));
    await expect.poll(async () => (await status()).records).toHaveLength(3);
    expect((await status()).records[0].kind).toBe('automatic');
    await json(await toggle(false));
    await reopen(8 * day);
    await settle();
    expect(await status()).toMatchObject({ automatic: false, records: [{ kind: 'automatic' }] });
    const { records: [manual], lastSuccessAt } = await (await post('/create')).json();
    expect(lastSuccessAt).toBe(new Date(start + 8 * day).toISOString());
    await json(await post('/records/' + manual.id + '/remove', { confirm: manual.confirm }));
    expect((await status()).lastSuccessAt).toBe(lastSuccessAt);
    await json(await toggle(true));
    await expect.poll(async () => (await status()).records).toHaveLength(2);
    const [newest, last] = (await status()).records;
    await json(await post('/records/' + newest.id + '/remove', { confirm: newest.confirm }));
    await reopen(8 * day + 1);
    await settle();
    expect((await status()).records).toHaveLength(1);
    writeFileSync(full, 'intent');
    await reopen(10 * day);
    await expect.poll(async () => (await status()).automaticError).toContain('空间');
    expect(existsSync(join(folder, last.id + '.tar.age'))).toBe(true);
    writeFileSync(full, '');
    await reopen(11 * day);
    await expect.poll(async () => (await status()).automaticError).toContain('空间');
    expect(readdirSync(folder)).toEqual(['catalog.json']);
    expect(existsSync(join(folder, last.id + '.tar.age'))).toBe(false);
    unlinkSync(full);
    await json(await toggle(false));
    await reopen(12 * day);
    await json(await toggle(true));
    await expect.poll(async () => (await status()).records).toHaveLength(1);
    const [replacement] = (await status()).records;
    expect(replacement.kind).toBe('automatic');
    await json(await uploadBackup(w, 'validate', readFileSync(join(folder, replacement.id + '.tar.age'))));
    await json(await post('/records/' + replacement.id + '/remove', { confirm: replacement.confirm }));
    await reopen(14 * day);
    await settle();
    expect((await status()).records).toEqual([]);
  } finally {
    await stop(w.child);
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);

it.skipIf(!ageDirectory)('停服和关闭每日自动备份都阻止在途密文发布，并释放临时目录', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-daily-stop-'));
  const directory = join(root, 'source');
  const folder = join(directory, 'workspace-backups');
  const settings = makeKey(root, 'local.identity');
  const ready = join(root, 'ready');
  const preload = `
    import fs from 'node:fs/promises';
    import { syncBuiltinESMExports } from 'node:module';
    const open = fs.open;
    fs.open = async (file, ...args) => {
      if (file.endsWith('/workspace.tar.age')) {
        await fs.writeFile(${JSON.stringify(ready)}, '');
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      return open(file, ...args);
    };
    syncBuiltinESMExports();
    Date.now = () => ${Date.now() + 29 * 86400000 + 60000};
  `;
  let w = await launch(directory, settings);
  const toggle = (enabled: boolean) => w.request(backupEndpoint + '/automatic', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
  });
  try {
    expect((await w.request(backupEndpoint + '/create', { method: 'POST' })).status).toBe(201);
    await json(await toggle(true));
    await stop(w.child);
    const before = readdirSync(folder);
    for (const action of ['shutdown', 'disable']) {
      w = await launch(directory, settings, preload);
      await expect.poll(() => existsSync(ready)).toBe(true);
      if (action === 'disable') {
        await json(await toggle(false));
        await expect.poll(() => readdirSync(root).some(file => file.startsWith('.forkwise-backup-'))).toBe(false);
      }
      await stop(w.child);
      expect(readdirSync(root).some(file => file.startsWith('.forkwise-backup-'))).toBe(false);
      expect(readdirSync(folder)).toEqual(before);
      unlinkSync(ready);
    }
  } finally {
    await stop(w.child);
    rmSync(root, { recursive: true, force: true });
  }
}, 15000);

it('自动备份状态、开关与重试均限本人且可访问整个工作台', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-daily-access-'));
  const mapping = openMapping(root, { workspaceBackup: {
    version: '0.1.0 (123456789abc)', recipient: undefined, identityFile: undefined,
  } });
  try {
    for (const token of [mapping.access.issue('agent', ['p']), mapping.access.issue('human', ['p'])]) {
      const actor = mapping.access.authenticate(token);
      expect(() => mapping.backup!.status(actor)).toThrow();
      expect(() => mapping.backup!.setAutomatic(actor, false)).toThrow();
      await expect(mapping.backup!.retryAutomatic(actor)).rejects.toMatchObject({ status: 403 });
    }
    expect(existsSync(join(root, 'workspace-backups'))).toBe(false);
  } finally {
    mapping.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(!ageDirectory).each(['延迟发布', '写入失败'])('同目录两个工作台服务并行补备，第一端%s后仅保留另一端的成功结果', async phase => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-daily-pair-'));
  const directory = join(root, 'source');
  const settings = makeKey(root, 'local.identity');
  const ready = join(root, 'ready');
  const release = join(root, 'release');
  const delay = `
    import fs from 'node:fs/promises';
    import { syncBuiltinESMExports } from 'node:module';
    const open = fs.open;
    fs.open = async (file, ...args) => {
      if (file.endsWith('/workspace.tar.age')) {
        if (${phase === '写入失败'}) throw Object.assign(new Error(), { code: 'ENOSPC' });
        await fs.writeFile(${JSON.stringify(ready)}, '');
        while (!await fs.stat(${JSON.stringify(release)}).catch(() => false))
          await new Promise(resolve => setTimeout(resolve, 25));
      }
      return open(file, ...args);
    };
    syncBuiltinESMExports();
  `;
  const children: ChildProcess[] = [];
  try {
    const source = await launch(directory, settings);
    children.push(source.child);
    expect((await source.request(backupEndpoint + '/create', { method: 'POST' })).status).toBe(201);
    await json(await source.request(backupEndpoint + '/automatic', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }),
    }));
    await stop(source.child);
    const clock = `Date.now = () => ${Date.now() + 29 * 86400000};`;
    const a = await launch(directory, settings, clock + delay);
    children.push(a.child);
    const firstStatus = async () => (await a.request(backupEndpoint)).json();
    if (phase === '写入失败') await expect.poll(async () => (await firstStatus()).automaticError).toContain('空间');
    else await expect.poll(() => existsSync(ready)).toBe(true);
    const b = await launch(directory, settings, clock);
    children.push(b.child);
    expect(a.origin).not.toBe(b.origin);
    const records = async () => (await (await b.request(backupEndpoint)).json()).records;
    await expect.poll(records).toHaveLength(2);
    writeFileSync(release, '');
    await expect.poll(() => readdirSync(root).some(file => file.startsWith('.forkwise-backup-'))).toBe(false);
    expect((await records()).map((r: { kind: string }) => r.kind)).toEqual(['automatic', 'manual']);
    expect((await firstStatus()).automaticError).toBeNull();
    expect(await json(await a.request(backupEndpoint + '/retry-automatic', { method: 'POST' })))
      .toMatchObject({ automaticError: null, records: [{ kind: 'automatic' }, { kind: 'manual' }] });
  } finally {
    writeFileSync(release, '');
    for (const child of children.reverse()) await stop(child);
    rmSync(root, { recursive: true, force: true });
  }
}, 15000);

function selectedBackup(key: Buffer, encrypted: Buffer): RequestInit {
  const prefix = Buffer.alloc(2);
  prefix.writeUInt16BE(key.length);
  return { method: 'POST', headers: { 'Content-Type': 'application/vnd.forkwise.keyed-backup' },
    body: new Uint8Array(Buffer.concat([prefix, key, encrypted])) };
}

it.skipIf(!ageDirectory)('外部密文在新装校验，选错不回退，按来源区分改名和同名研究', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-keyed-'));
  const children: ChildProcess[] = [];
  try {
    const settings = makeKey(root, 'original');
    const source = await launch(join(root, 'source'), settings);
    children.push(source.child);
    const key = readFileSync(settings.FORKWISE_BACKUP_IDENTITY);
    const wrong = readFileSync(makeKey(root, 'other').FORKWISE_BACKUP_IDENTITY);
    const create = (workspace: Workspace, projectId: string) => execute(workspace, { type: 'project.create',
      projectId, commandId: projectId, payload: { name: projectId === 'another' ? '另一个' : '同名', workspaceDirectory: { mode: 'default' } } });
    await create(source, 'p');
    const encrypted = Buffer.from(await (await source.request(backupEndpoint + '/download', { method: 'POST' })).arrayBuffer());
    const fresh = await launch(join(root, 'fresh'), { PATH: ageDirectory });
    children.push(fresh.child);
    const validate = (w: Workspace, k = key, bytes = encrypted) => w.request(backupEndpoint + '/validate', selectedBackup(k, bytes));
    const fingerprint = (w: Workspace) => ['workspace.sqlite', 'workspace.sqlite-wal', 'local-access.json']
      .map(name => sha(readFileSync(join(w.directory, name))));
    const before = fingerprint(fresh);
    expect(await json(await validate(fresh))).toMatchObject({
      createdAt: expect.any(String), sourceVersion: expect.any(String),
      projects: [{ id: 'p', name: '同名', relation: 'backup-only', originals: 0, historyOnly: 0 }], currentOnly: [],
    });
    expect(existsSync(join(fresh.directory, 'workspace-backups', 'catalog.json'))).toBe(false);
    for (const invalid of [Buffer.alloc(0), Buffer.alloc(16_385), Buffer.from('AGE-PLUGIN-TEST-1')]) {
      const response = await validate(fresh, invalid);
      expect(response.status).toBe(400);
      expect(await response.text()).not.toContain('AGE-PLUGIN');
    }
    expect((await validate(fresh, key, encrypted.subarray(0, -50))).ok).toBe(false);
    expect(fingerprint(fresh)).toEqual(before);
    expect(await (await validate(source, wrong)).json()).toMatchObject({ code: 'BACKUP_WRONG_KEY' });
    await execute(source, { type: 'project.rename', commandId: 'rename', expected: (await project(source)).project.versionId,
      payload: { name: '改名' } });
    expect(await json(await validate(source))).toMatchObject({ projects: [{ relation: 'same', currentName: '改名' }], currentOnly: [] });
    await create(fresh, 'p');
    await create(fresh, 'another');
    const another = await json<ProjectState>(await fresh.request('/mapping/projects/another'));
    await execute(fresh, { projectId: 'another', type: 'project.rename', commandId: 'rename',
      expected: another.project.versionId, payload: { name: '同名' } });
    const compared = await json<{ currentOnly: { id: string }[] }>(await validate(fresh));
    expect(compared).toMatchObject({ projects: [{ relation: 'different' }] });
    expect(compared.currentOnly.map(p => p.id).sort()).toEqual(['another', 'p']);
    expect(readdirSync(root).filter(name => name.includes('restore'))).toEqual([]);
    const restore = (bytes: Buffer) => fresh.request(backupEndpoint + '/restore', selectedBackup(key, bytes));
    expect(await json(await restore(encrypted.subarray(0, -25)), 422)).toMatchObject({ code: 'BACKUP_CIPHERTEXT' });
    expect(readdirSync(root).filter(name => name.includes('restore'))).toEqual([]);
    const copy = await json<{ directory: string }>(await restore(encrypted), 201);
    expect(readdirSync(copy.directory)).toEqual(['workspace.sqlite']);
    const { proof } = await json<{ proof: string }>(await validate(fresh));
    const upload = selectedBackup(key, encrypted);
    const { review } = await json<{ review: string }>(await fresh.request(backupEndpoint + '/restore', {
      ...upload, headers: { ...upload.headers, 'X-Backup-Preview': proof },
    }), 201);
    const inspect = () => fresh.request(backupEndpoint + '/review/project/p', { method: 'POST', headers: { 'X-Backup-Review': review } });
    expect(await json(await inspect())).toMatchObject({ project: { id: 'p', name: '同名' } });
    const retrieve = (body: unknown) => fresh.request(backupEndpoint + '/review/retrieve/p', {
      method: 'POST', headers: { 'X-Backup-Review': review, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const checked = await json<{ proof: string }>(await retrieve({ action: 'preview' }));
    const mapping = openMapping(fresh.directory);
    try { mapping.access.revoke(sha(fresh.token)); } finally { mapping.close(); }
    expect((await inspect()).status).toBe(401);
    expect((await retrieve({ action: 'confirm', proof: checked.proof, projectId: crypto.randomUUID(),
      name: '撤权后不可取回', workspaceDirectory: { mode: 'default' } })).status).toBe(401);
    expect(readdirSync(copy.directory)).toEqual(['workspace.sqlite']);
  } finally {
    for (const child of children.reverse()) await stop(child);
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(!ageDirectory)('外部校验中取消、撤权或停服均释放 age 且不把受管文件标成已校验', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-check-cancel-'));
  const directory = join(root, 'source');
  const folder = join(directory, 'workspace-backups');
  const settings = makeKey(root, 'identity');
  const key = readFileSync(settings.FORKWISE_BACKUP_IDENTITY);
  const ready = join(root, 'age.pid');
  const release = join(root, 'release');
  // Defer the real child's stdin so a complete HTTP upload is still decrypting.
  const preload = `
    import fs from 'node:fs';
    import cp from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    const exec = cp.execFile;
    cp.execFile = (file, args, ...rest) => {
      const child = exec(file, args, ...rest);
      if (args[0] === '-d') {
        const end = child.stdin.end.bind(child.stdin);
        child.stdin.end = data => {
          fs.writeFileSync(${JSON.stringify(ready)}, String(child.pid));
          const poll = setInterval(() => {
            if (fs.existsSync(${JSON.stringify(release)})) {
              clearInterval(poll);
              end(data);
            }
          }, 10);
          child.on('exit', () => clearInterval(poll));
        };
      }
      return child;
    };
    syncBuiltinESMExports();
  `;
  let w = await launch(directory, settings, preload);
  try {
    const result = await json<{ records: [{ id: string }] }>(await w.request(backupEndpoint + '/create', { method: 'POST' }), 201);
    const encrypted = readFileSync(join(folder, result.records[0].id + '.tar.age'));
    const catalog = join(folder, 'catalog.json');
    const baseline = sha(readFileSync(catalog));
    for (const action of ['cancel', 'cancel-build', 'revoke', 'shutdown']) {
      if (action === 'shutdown') w = await launch(directory, settings, preload);
      const current = () => ['workspace.sqlite', 'workspace.sqlite-wal', 'local-access.json']
        .map(name => sha(readFileSync(join(directory, name))));
      const before = current();
      const controller = new AbortController();
      const request = selectedBackup(key, encrypted);
      const pending = w.request(backupEndpoint + (action === 'cancel-build' ? '/restore' : '/validate'), {
        ...request, signal: controller.signal,
        headers: { ...request.headers, ...(action === 'cancel-build' ? { 'X-Backup-Preview': 'pending' } : {}) },
      }).catch(() => null);
      await expect.poll(() => existsSync(ready)).toBe(true);
      const pid = Number(readFileSync(ready, 'utf8'));
      const args = execFileSync('/bin/ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' });
      expect(args.includes('AGE-SECRET-KEY')).toBe(false);
      expect(args.includes('-d -i -')).toBe(true);
      const stage = readdirSync(root).find(file => file.startsWith('.forkwise-restore-'))!;
      expect(sha(readFileSync(join(root, stage, 'workspace.tar.age')))).toBe(sha(encrypted));
      if (action === 'revoke') {
        const mapping = openMapping(directory);
        try { mapping.access.revoke(sha(w.token)); } finally { mapping.close(); }
        writeFileSync(release, '');
        expect((await pending)?.status).toBe(401);
        await stop(w.child);
        unlinkSync(release);
      } else {
        if (action === 'shutdown') await stop(w.child);
        else controller.abort();
        expect(await pending).toBeNull();
      }
      await expect.poll(() => existsSync(join(root, stage))).toBe(false);
      expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
      expect(sha(readFileSync(catalog))).toBe(baseline);
      if (action.startsWith('cancel')) expect(current()).toEqual(before);
      expect(readdirSync(root).filter(file => file.startsWith('forkwise-restored-'))).toEqual([]);
      unlinkSync(ready);
    }
  } finally {
    writeFileSync(release, '');
    await stop(w.child);
    rmSync(root, { recursive: true, force: true });
  }
}, 20000);

it.skipIf(!ageDirectory)('分段上传跨块长度、密钥与密文，上传中断只清理本次暂存', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-partial-upload-'));
  const settings = makeKey(root, 'identity');
  const w = await launch(join(root, 'source'), settings);
  try {
    const { records: [record] } = await json<{ records: [{ id: string }] }>(
      await w.request(backupEndpoint + '/create', { method: 'POST' }), 201);
    const directory = join(w.directory, 'workspace-backups');
    const encrypted = readFileSync(join(directory, record.id + '.tar.age'));
    const key = readFileSync(settings.FORKWISE_BACKUP_IDENTITY);
    const prefix = Buffer.alloc(2);
    prefix.writeUInt16BE(key.length);
    const fingerprint = () => ['workspace.sqlite', 'workspace.sqlite-wal', 'local-access.json', 'workspace-backups/catalog.json']
      .map(path => sha(readFileSync(join(w.directory, path))));
    const before = fingerprint();
    const stage = () => readdirSync(root).find(file => file.startsWith('.forkwise-restore-'));
    for (const cancel of [true, false]) {
      const request = httpRequest(w.origin + '/api' + backupEndpoint + '/validate', {
        method: 'POST', agent: false, headers: { Origin: w.origin, Authorization: 'Bearer ' + w.token,
          'Content-Type': 'application/vnd.forkwise.keyed-backup', 'Transfer-Encoding': 'chunked' },
      });
      const response = once(request, 'response').catch(() => []);
      try {
        request.write(prefix.subarray(0, 1));
        await expect.poll(stage).toBeDefined();
        const staged = join(root, stage()!, 'workspace.tar.age');
        request.write(Buffer.concat([prefix.subarray(1), key.subarray(0, -20)]));
        request.write(Buffer.concat([key.subarray(-20), encrypted.subarray(0, 128)]));
        await expect.poll(() => existsSync(staged) && statSync(staged).size).toBe(128);
        expect(sha(readFileSync(staged))).toBe(sha(encrypted.subarray(0, 128)));
        if (cancel) {
          request.destroy();
          await expect.poll(stage).toBeUndefined();
          expect(fingerprint()).toEqual(before);
        } else {
          request.end(encrypted.subarray(128));
          const [reply] = await response;
          expect(reply?.statusCode).toBe(200);
          reply.resume();
          await once(reply, 'end');
          expect(stage()).toBeUndefined();
          expect(JSON.parse(readFileSync(join(directory, 'catalog.json'), 'utf8')).records[0].verified).toBe(true);
        }
      } finally {
        request.destroy();
      }
    }
  } finally {
    await stop(w.child);
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(!ageDirectory)('本机记录绑定预览、复验和空副本打开，失效后仍能释放核对权限', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-local-review-'));
  const directory = join(root, 'source');
  const w = await launch(directory, makeKey(root, 'temporary'));
  try {
    const create = () => w.request(backupEndpoint + '/create', { method: 'POST' });
    const { records: [first] } = await (await create()).json();
    const { records: [second] } = await (await create()).json();
    const local = (entry: typeof first, action: string, proof?: string) => w.request(
      backupEndpoint + '/records/' + entry.id + '/' + action, { method: 'POST', headers: {
        'X-Backup-Record': entry.source, ...(proof && { 'X-Backup-Preview': proof }),
      } });
    const preview = await json<{ proof: string }>(await local(first, 'validate'));
    expect(preview).toMatchObject({ projects: [], proof: expect.any(String) });
    const file = join(directory, 'workspace-backups', first.id + '.tar.age');
    const saved = readFileSync(file);
    expect((await local(first, 'restore')).status).toBe(409);
    expect((await local(second, 'restore', preview.proof)).status).toBe(409);
    expect((await uploadBackup(w, 'restore', saved, { 'X-Backup-Preview': preview.proof })).status).toBe(409);
    const { review } = await json<{ review: string }>(await local(first, 'restore', preview.proof), 201);
    const inspect = (action: string) => w.request(backupEndpoint + '/review/' + action,
      { method: 'POST', headers: { 'X-Backup-Review': review } });
    expect((await inspect('open')).status).toBe(204);
    renameSync(file, file + '.moved');
    expect((await local(first, 'restore', preview.proof)).status).toBe(404);
    writeFileSync(file, saved, { mode: 0o600 });
    expect((await inspect('open')).status).toBe(404);
    expect((await inspect('close')).status).toBe(204);
    expect((await inspect('open')).status).toBe(403);
    expect(await json(await w.request(backupEndpoint))).toMatchObject({
      records: [{ id: second.id, verified: false }], unavailable: [{ id: first.id, verified: false }],
    });
  } finally {
    await stop(w.child);
    rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(!ageDirectory).each(['copying', 'scrub', 'before', 'corrupt', 'baseline', 'decrypt', 'verified', 'moved', 'inflight'])(
  '受保护切换 %s：正式本机服务中断或保护失败后原库保持可写，在途变更必须重审', async phase => {
    const root = mkdtempSync(join(tmpdir(), 'protected-switch-'));
    const directory = join(root, 'work');
    const settings = makeKey(root, 'switch.identity');
    const children: ChildProcess[] = [];
    try {
      mkdirSync(join(root, 'test-home'));
      const fixture = new URL('./fixtures/video-metadata-transport.mjs', import.meta.url);
      const preload = phase === 'inflight' ? `await import(${JSON.stringify(fixture.href)})` : `
        import fs from 'node:fs';
        import { syncBuiltinESMExports } from 'node:module';
        const phase = ${JSON.stringify(phase)};
        import { createRequire } from 'node:module';
        const DB = createRequire(process.cwd() + '/package.json')('better-sqlite3');
        const copy = DB.prototype.backup, exec = DB.prototype.exec;
        DB.prototype.backup = function(path, options) {
          if (phase === 'copying' && path.includes('/protection-'))
            return copy.call(this, path, { progress: () => process.exit(0) });
          return copy.call(this, path, options);
        };
        DB.prototype.exec = function(sql) {
          const result = exec.call(this, sql);
          if (phase === 'scrub' && this.name.includes('/protection-') && sql === 'DELETE FROM sessions') process.exit(0);
          return result;
        };
        const rename = fs.renameSync, link = fs.linkSync;
        const stream = fs.createReadStream;
        let published = false;
        fs.createReadStream = (file, options) => {
          if (published && phase === 'decrypt' && file.endsWith('/workspace.tar')) process.exit(0);
          return stream(file, options);
        };
        fs.linkSync = (from, to) => {
          if (to.endsWith('.tar.age') && phase === 'before') process.exit(0);
          link(from, to);
        };
        fs.renameSync = (from, to) => {
          rename(from, to);
          if (to.endsWith('/original') && phase === 'moved') process.exit(0);
          if (!to.endsWith('/catalog.json')) return;
          const entry = JSON.parse(fs.readFileSync(to, 'utf8')).records[0];
          if (entry?.kind !== 'pre-switch') return;
          published = true;
          if (entry.verified && phase === 'verified') process.exit(0);
          if (phase === 'corrupt' || phase === 'baseline') fs.truncateSync(process.env.FORKWISE_DATA_DIR + '/workspace-backups/' + entry.id + '.tar.age', 32);
        };
        syncBuiltinESMExports();`;
      const source = await launch(directory, settings, preload);
      children.push(source.child);
      await execute(source, { type: 'project.create', commandId: 'project', payload: { name: '已有研究', workspaceDirectory: { mode: 'default' } } });
      const download = await source.request(backupEndpoint + '/download', { method: 'POST' });
      const bytes = Buffer.from(await download.arrayBuffer());
      const { proof } = await json<{ proof: string }>(await uploadBackup(source, 'validate', bytes,
        { Accept: 'application/vnd.forkwise.backup-preview+json' }));
      const { review } = await json<{ review: string }>(await uploadBackup(source, 'restore', bytes, { 'X-Backup-Preview': proof }), 201);
      await execute(source, { type: 'thought.create', commandId: 'card', payload: { id: 'card', title: '当前独有', text: '', x: 10, y: 10 } });
      if (phase === 'inflight') await execute(source, { type: 'video.create', commandId: 'video', payload: { id: 'v',
        url: 'https://www.bilibili.com/video/BV1xx411c7mE', pose: { x: 0, y: 0, width: 240, height: 180 } } });
      const activate = (body: object) => source.request(backupEndpoint + '/review/activate', {
        method: 'POST', headers: { 'X-Backup-Review': review }, body: JSON.stringify(body),
      });
      const preview = await json<{ proof: string; eligible: boolean }>(await activate({ action: 'preview' }));
      expect(preview.eligible).toBe(false);
      expect((await activate({ action: 'confirm', proof: preview.proof })).status).toBe(409);
      const protect = () => activate({ action: 'protect', proof: preview.proof, key: readFileSync(settings.FORKWISE_BACKUP_IDENTITY, 'utf8') });
      let current = source;
      const index = join(directory, 'workspace-backups', 'catalog.json');
      const catalog = () => JSON.parse(readFileSync(index, 'utf8'));
      const previous = { at: '2025-12-01T00:00:00.000Z', fingerprint: 'a'.repeat(64) };
      const skipExpiring = crypto.randomUUID();
      if (phase === 'baseline') {
        mkdirSync(join(directory, 'workspace-backups'), { recursive: true, mode: 0o700 });
        writeFileSync(index, JSON.stringify({ recipient: settings.FORKWISE_BACKUP_RECIPIENT, records: [],
          lastSuccess: previous, automatic: true, replenish: true, skipExpiring }), { mode: 0o600 });
      }
      if (phase === 'inflight') {
        const video = (await json<ProjectState>(await source.request(mappingEndpoint))).videos![0]!;
        const operation = source.request('/mapping/video/metadata', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ type: 'video.metadata', commandId: 'title', projectId: 'p', expected: video.versionId, payload: { id: 'v', field: 'title' } }) });
        await expect.poll(() => existsSync(join(root, 'test-home', 'metadata-start-1'))).toBe(true);
        const switching = protect();
        try {
          await expect.poll(async () => (await source.request(mappingEndpoint)).status).toBe(503);
          expect((await source.request('/mapping/execute', { method: 'POST', body: '{}' })).status).toBe(503);
        } finally { writeFileSync(join(root, 'test-home', 'metadata-release-1'), ''); }
        expect((await operation).ok).toBe(true);
        expect(await json(await switching, 409)).toMatchObject({ code: 'WORKSPACE_CHANGED' });
      } else if (phase === 'corrupt' || phase === 'baseline') {
        expect(await json(await protect(), 404)).toMatchObject({ code: 'BACKUP_MISSING' });
      } else {
        const exited = once(source.child, 'exit');
        await protect().catch(() => undefined);
        expect(await exited).toEqual([0, null]);
        expect(existsSync(join(directory, 'workspace.sqlite'))).toBe(phase !== 'moved');
        if (phase === 'copying' || phase === 'scrub') {
          const folder = join(directory, 'workspace-activation');
          const stage = readdirSync(folder).find(name => name.startsWith('protection-'))!;
          console.log(phase, 'interrupted temporary files', readdirSync(join(folder, stage)));
        }
        current = await launch(directory, settings);
        children.push(current.child);
      }
      expect((await project(current)).cards[0]?.title).toBe('当前独有');
      const status = await json<{ records: unknown[]; lastSuccessAt: string | null }>(await current.request(backupEndpoint));
      if (phase === 'corrupt') expect(status.lastSuccessAt).toBeNull();
      if (phase === 'baseline') expect(catalog()).toMatchObject({ lastSuccess: previous, replenish: true, skipExpiring });
      for (const parent of [root, join(directory, 'workspace-activation')])
        for (const name of readdirSync(parent).filter(name => name.startsWith('.forkwise-') || name.startsWith('protection-')))
          expect(readdirSync(join(parent, name))).toEqual([]);
      if (phase === 'decrypt') {
        expect(status.lastSuccessAt).toBeNull();
        expect(status.records).toMatchObject([{ kind: 'pre-switch', verified: false }]);
      } else expect(status.records).toEqual(['verified', 'moved'].includes(phase) ? [expect.objectContaining({ kind: 'pre-switch', verified: true })] : []);
      await execute(current, { type: 'thought.create', commandId: 'after', payload: { id: 'after', title: '继续', text: '', x: 10, y: 30 } });
      expect((await project(current)).cards).toHaveLength(2);
    } finally {
      await Promise.all(children.map(stop));
      rmSync(root, { recursive: true, force: true });
    }
  }, 20_000);
