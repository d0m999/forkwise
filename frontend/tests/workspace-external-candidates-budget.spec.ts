import { formatCardReference } from '../../backend/src/mapping/card-reference';
import { readZip, writeZip } from '../../backend/src/mapping/zip-store';
import type { Locator } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { maxHeaderSize } from 'node:http';
import { expect, test } from './writing-board-fixture';

const cases = [
  { name: '旧包中的长正文来源随候选保留，画布能重开并按需查看完整来源', sourceCount: 2, copies: 20,
    identifier: (index: number) => `legacy-body-${index}-` + 'a'.repeat(3500), longRequestTarget: false },
  { name: '旧包中的长正文 ID 可在候选预览和重开后的候选上回查', sourceCount: 1, copies: 1,
    identifier: (index: number) => `legacy-body-${index}-` + '旧'.repeat(2000), longRequestTarget: true },
];

async function readFirstSource(container: Locator) {
  const body = container.getByLabel('保存的正文版本');
  const error = container.getByRole('alert');
  await container.getByRole('button', { name: '查看保存的正文版本' }).first().click();
  await expect(body.or(error)).toBeVisible();
  return (await body.count()) ? { text: await body.textContent() } : { error: await error.textContent() };
}

for (const scenario of cases) test(scenario.name, async ({ page, workspace }, testInfo) => {
  const initial = (await workspace.state()).project.id;
  const originals = Array.from({ length: scenario.sourceCount }, (_, index) => `legacy-source-${index}`);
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
    const bodyId = scenario.identifier(index);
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
  expect(sources).toHaveLength(scenario.sourceCount);
  for (const source of sources) {
    const oldPath = `${root}/versions/body/${encodeURIComponent(source.body.id)}/${source.body.versionId}`;
    if (scenario.longRequestTarget) expect(new URL(oldPath).pathname.length).toBeGreaterThan(maxHeaderSize);
    else {
      const retained = await page.request.get(oldPath);
      expect(retained.ok()).toBe(true);
      expect(await retained.json()).toMatchObject({ id: source.body.id, versionId: source.body.versionId });
    }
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
  const proposed = sources.flatMap(source => Array.from({ length: scenario.copies }, () => ({ kind: 'card', part: 'body',
    reference: formatCardReference(projectId, source.id), version: source.body.versionId })));
  expect((await submit(`projects/${projectId}/candidate/preview`, { commandId, text: '整理旧包材料的候选段落',
    target: { x: 510, y: 315, frame: null }, sources: proposed })).ok()).toBe(true);
  await dialog.getByRole('button', { name: '刷新候选记录' }).click();
  const operation = dialog.getByRole('article', { name: `AI 候选 ${commandId}` });
  const transport: { status: number; pathLength: number; method: string; bodyLength: number; approvalProof: boolean }[] = [];
  page.on('response', response => {
    const path = new URL(response.url()).pathname;
    if (path.includes('/versions/body/') || path.endsWith('/candidate-source/body-version')) {
      const request = response.request();
      transport.push({ status: response.status(), pathLength: path.length, method: request.method(),
        bodyLength: request.postData()?.length ?? 0, approvalProof: !!request.headers()['x-forkwise-workspace-approval'] });
    }
  });
  const draftSource = scenario.longRequestTarget ? await readFirstSource(operation) : undefined;
  const history = async () => (await page.request.get(`${root}/history`)).json() as Promise<{ undo: { id: string }[] }>;
  const before = await history();
  await operation.getByRole('button', { name: '选中这段内容' }).click();
  await operation.getByRole('button', { name: '批准并添加到画布' }).click();
  await expect.poll(async () => (await saved()).cards.filter(card => card.aiOrigin?.external).length).toBe(1);
  const candidate = (await saved()).cards.find(card => card.aiOrigin?.external)!;
  expect(candidate.aiOrigin!.external!.sources).toHaveLength(scenario.sourceCount * scenario.copies);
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
  if (scenario.longRequestTarget) await page.evaluate(() => sessionStorage.removeItem('forkwise.workspaceApproval'));
  const fullOrigin = page.waitForResponse(response => response.url() === `${root}/cards/${candidate.id}/identity`);
  await sourceButton.click();
  expect((await (await fullOrigin).json()).card.aiOrigin).toEqual(candidate.aiOrigin);
  const origin = page.getByRole('dialog', { name: '外部 AI 候选来源' });
  await expect(origin.getByRole('button', { name: '查看保存的正文版本' })).toHaveCount(scenario.sourceCount * scenario.copies);
  const candidateSource = await readFirstSource(origin);
  if (scenario.longRequestTarget) {
    const results = testInfo.outputPath('retained-body-browser.json');
    writeFileSync(results, JSON.stringify({ draftSource, candidateSource, transport }));
    await testInfo.attach('固定正文版本的浏览器实测', { path: results, contentType: 'application/json' });
    expect(draftSource).toEqual({ text: '定版原文 1' });
    expect(candidateSource).toEqual({ text: '定版原文 1' });
    expect(transport).toHaveLength(2);
    expect(transport.every(row => row.status === 200 && row.method === 'POST' && row.pathLength < 256 &&
      row.bodyLength < 512 && !row.approvalProof)).toBe(true);
  } else expect(candidateSource).toEqual({ text: expect.stringMatching(/^定版原文 [12]$/) });
});
