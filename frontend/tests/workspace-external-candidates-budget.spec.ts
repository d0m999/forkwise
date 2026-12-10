import { formatCardReference } from '../../backend/src/mapping/card-reference';
import { readZip, writeZip } from '../../backend/src/mapping/zip-store';
import { expect, test } from './writing-board-fixture';

test('旧包中的长正文来源随候选保留，画布能重开并按需查看完整来源', async ({ page, workspace }) => {
  const initial = (await workspace.state()).project.id;
  const originals = ['legacy-source-a', 'legacy-source-b'];
  for (const [index, id] of originals.entries()) {
    await workspace.execute(page, { projectId: initial, commandId: crypto.randomUUID(), type: 'thought.create', expected: null,
      payload: { id, title: `旧包原卡 ${index + 1}`, text: `定版原文 ${index + 1}`, x: 80 + index * 290, y: 115 } });
  }
  const revision = (await workspace.state()).project.revision;
  const exported = await page.request.get(`${workspace.origin}/api/mapping/projects/${initial}/export.package?revision=${revision}`);
  expect(exported.ok()).toBe(true);
  const zip = readZip(await exported.body());
  const manifest = JSON.parse(zip.get('forkwise-project.json')!.toString('utf8'));
  for (const [index, id] of originals.entries()) {
    const cardIndex = manifest.mapping.cards.findIndex((value: { id: string }) => value.id === id);
    const current = manifest.mapping.cards[cardIndex];
    const versionIndex = manifest.mapping.versions.findIndex((value: { domain: string; id: string }) => value.domain === 'body' && value.id === current.body.id);
    const version = manifest.mapping.versions[versionIndex];
    const bodyId = `legacy-body-${index}-` + 'a'.repeat(3500);
    current.body.id = bodyId;
    version.id = bodyId;
    version.value.id = bodyId;
    manifest.mapping.stored.cards[cardIndex].json = JSON.stringify(current);
    manifest.mapping.stored.versions[versionIndex].id = bodyId;
    manifest.mapping.stored.versions[versionIndex].json = JSON.stringify(version.value);
  }
  zip.set('forkwise-project.json', Buffer.from(JSON.stringify(manifest)));
  const archive = writeZip([...zip].map(([name, data]) => ({ name, data })));
  const projectId = crypto.randomUUID();
  await workspace.execute(page, { projectId, commandId: crypto.randomUUID(), type: 'project.import', expected: null,
    payload: { name: '旧正文来源副本', base64: archive.toString('base64'), workspaceDirectory: { mode: 'default' } } });
  await page.reload();
  const project = page.getByRole('tab', { name: '旧正文来源副本', exact: true });
  await project.click();
  await expect(project).toHaveAttribute('aria-selected', 'true');
  const root = `${workspace.origin}/api/mapping/projects/${projectId}`;
  const saved = async () => (await page.request.get(root)).json() as Promise<{
    cards: { id: string; title: string; body: { id: string; versionId: string }; aiOrigin?: { external?: { sources: object[] } } }[];
  }>;
  const sources = (await saved()).cards.filter(card => card.title.startsWith('旧包原卡 '));
  expect(sources).toHaveLength(2);
  for (const source of sources) {
    const retained = await page.request.get(`${root}/versions/body/${encodeURIComponent(source.body.id)}/${source.body.versionId}`);
    expect(retained.ok()).toBe(true);
    expect(await retained.json()).toMatchObject({ id: source.body.id, versionId: source.body.versionId });
  }

  const nav = page.getByRole('button', { name: '项目导航', exact: true });
  if (await nav.getAttribute('aria-expanded') !== 'true') await nav.click();
  await page.getByRole('button', { name: '外部 Agent 授权', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '外部 Agent 授权' });
  await dialog.getByLabel('Agent 名称').fill('旧正文复核');
  await dialog.getByRole('button', { name: '生成待授权凭据' }).click();
  const token = await dialog.getByLabel('待授权凭据').inputValue();
  const submit = (path: string, data: object) => page.request.post(`${workspace.origin}/api/mapping/external-access/${path}`, {
    headers: { Authorization: `Bearer ${token}`, Origin: workspace.origin }, data,
  });
  expect((await submit('self', { objects: { kind: 'cards', cardIds: sources.map(row => row.id) },
    actions: ['candidate.add', 'card.read'] })).ok()).toBe(true);
  await dialog.getByRole('button', { name: '刷新', exact: true }).click();
  await dialog.getByRole('button', { name: '审阅授权' }).click();
  await dialog.getByRole('button', { name: '批准授权' }).click();
  await expect(dialog.getByRole('heading', { name: '旧正文复核 有效' })).toBeVisible();
  const commandId = crypto.randomUUID();
  const proposed = sources.flatMap(source => Array.from({ length: 20 }, () => ({ kind: 'card', part: 'body',
    reference: formatCardReference(projectId, source.id), version: source.body.versionId })));
  expect((await submit(`projects/${projectId}/candidate/preview`, { commandId, text: '整理旧包材料的候选段落',
    target: { x: 510, y: 315, frame: null }, sources: proposed })).ok()).toBe(true);
  await dialog.getByRole('button', { name: '刷新候选记录' }).click();
  const operation = dialog.getByRole('article', { name: `AI 候选 ${commandId}` });
  const history = async () => (await page.request.get(`${root}/history`)).json() as Promise<{ undo: { id: string }[] }>;
  const before = await history();
  await operation.getByRole('button', { name: '选中这段内容' }).click();
  await operation.getByRole('button', { name: '批准并添加到画布' }).click();
  await expect.poll(async () => (await saved()).cards.filter(card => card.aiOrigin?.external).length).toBe(1);
  const candidate = (await saved()).cards.find(card => card.aiOrigin?.external)!;
  expect(candidate.aiOrigin!.external!.sources).toHaveLength(40);
  await expect(operation).toContainText('已添加于项目修订');
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  const sourceButton = page.getByRole('button', { name: '查看外部 AI 候选来源' });
  await expect(sourceButton).toBeVisible();
  const committed = await history();
  expect(committed.undo).toHaveLength(before.undo.length + 1);
  expect(committed.undo.at(-1)?.id).toBe(commandId);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(sourceButton).toHaveCount(0);
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expect(sourceButton).toBeVisible();

  const index = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === `/api/mapping/projects/${projectId}/map` && url.searchParams.get('view') === 'index';
  });
  await page.reload();
  await expect(project).toBeVisible();
  if (await project.getAttribute('aria-selected') !== 'true') await project.click();
  const reopened = await index;
  expect(reopened.status(), reopened.ok() ? undefined : (await reopened.json()).code).toBe(200);
  const compact = (await reopened.json()).items.find((item: { id: string }) => item.id === candidate.id);
  expect(compact).toMatchObject({ externalCandidate: true });
  expect(compact.aiOrigin).toEqual({ mode: 'real' });
  const fullOrigin = page.waitForResponse(response => response.url() === `${root}/cards/${candidate.id}/identity`);
  await sourceButton.click();
  expect((await (await fullOrigin).json()).card.aiOrigin).toEqual(candidate.aiOrigin);
  const origin = page.getByRole('dialog', { name: '外部 AI 候选来源' });
  await expect(origin.getByRole('button', { name: '查看保存的正文版本' })).toHaveCount(40);
  await origin.getByRole('button', { name: '查看保存的正文版本' }).first().click();
  await expect(origin.getByLabel('保存的正文版本')).toHaveText(/^定版原文 [12]$/);
});
