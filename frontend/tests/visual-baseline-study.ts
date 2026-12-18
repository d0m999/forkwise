import { expect, type Page } from '@playwright/test';
import type { Workspace } from './writing-board-fixture';

type Card = { title: string; text: string; tags: string[] };

export async function study(page: Page, workspace: Workspace, branch: Card[]) {
  expect(branch).toHaveLength(7);
  const name = '芯片制造成本';
  const projectId = 'study-main';
  const execute = (type: string, payload: object, expected: unknown = null, project = projectId) =>
    workspace.execute(page, { commandId: crypto.randomUUID(), type, payload, projectId: project, expected });
  await execute('project.create', { name, workspaceDirectory: { mode: 'default' } });
  await page.reload();
  await expect(page.getByRole('tab', { selected: true })).toHaveAttribute('data-project-id', projectId);
  const positions = [[60,260],[425,115],[425,435],[790,80],[790,220],[790,400],[790,550]];
  const cards = [...branch, ...Array.from({ length: 15 }, (_, i) => ({
    title: i < 2 ? '库存周期' : i === 2 ? '跨季度比较生产与产品结构的变动及其对营业毛利率的影响'.repeat(3) : '观察 ' + i,
    text: '第 ' + i + ' 项的独立记录。'.repeat(i === 2 ? 24 : 1), tags: [],
  }))];
  for (const [i, card] of cards.entries()) {
    const [x, y] = positions[i] ?? [1700 + ((i - 7) % 4) * 400, 180 + Math.floor((i - 7) / 4) * 340];
    const id = 'card-' + i;
    await execute('thought.create', { id, title: card.title, text: card.text, x, y });
    let cardTags: string | null = null;
    for (const [j, tag] of card.tags.entries()) {
      await execute('tag.create', { id: 'tag-' + i + '-' + j, name: tag, cardId: id }, { cardTags });
      cardTags = (await workspace.state()).cards.find(c => c.id === id)!.cardTags!.versionId;
    }
  }
  const state = await workspace.state();
  const at = (i: number) => state.cards.find(c => c.id === 'card-' + i)!;
  const item = (i: number) => at(i).item.id;
  const end = (i: number, side: string) => ({ kind: 'bound', itemId: item(i), side });
  const edges = [[0,1],[0,2],[1,3],[1,4],[2,5],[2,6],
    ...Array.from({ length: 12 }, (_, i) => [7,8+i]),[8,7],[7,8],[8,9]];
  for (const [i, [a,b]] of edges.entries()) {
    const id = 'line-' + i;
    await execute('connector.create', { id, start: end(a!, 'right'), end: end(b!, 'left'), path: i < 6 ? 'curve' : 'straight' });
    if (i === 6 || i === 18 || i === 19) {
      const line = (await workspace.state()).connectors!.find(c => c.id === id)!;
      await execute('connector.label', { id, label: { text: '观察条件 ' + i, position: 0.5, fontSize: 14, color: '#626e81', bold: false } }, line.versionId);
    }
  }
  const members = [item(20),item(21)];
  await execute('group.create', { id: 'pair', itemIds: members }, {
    groups: { pair: null }, containment: Object.fromEntries(members.map(id => [id, null])),
  });
  await execute('frame.create', { id: 'review', itemIds: [], pose: { x: 1600, y: 1800, width: 650, height: 420 }, parentId: null },
    { frame: null, groups: {}, containment: {}, poses: {} });
  await execute('shape.create', { id: 'note', content: { shapeType: 'rectangle', shortText: '复核' },
    pose: { x: 2060, y: 380, width: 120, height: 60 } });
  const shape = (await workspace.state()).shapes![0]!;
  await execute('attachment.attach', { itemId: shape.item.id, targetItemId: item(8) }, {
    attachment: null, target: { itemId: item(8), versionId: at(8).item.versionId }, containment: null,
  });
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80"><path stroke="#186" fill="none" d="M0 70L60 20L110 50L160 10"/></svg>';
  await execute('asset.save', { id: 'chart', name: '走势.svg', mime: 'image/svg+xml', base64: Buffer.from(svg).toString('base64') });
  await execute('body.edit', { id: at(10).id, requiredAssetIds: ['chart'], blocks: [
    { id: 'summary', type: 'text', text: '图文记录' },
    { id: 'figure', type: 'image', assetId: 'chart', name: '走势.svg', mime: 'image/svg+xml', naturalWidth: 160, naturalHeight: 80 },
  ] }, at(10).body.versionId);
  await execute('project.create', { name: '乙', workspaceDirectory: { mode: 'default' } }, null, 'second');
  await execute('thought.create', { id: 'other', title: '库存周期', text: '仅在乙研究', x: 100, y: 140 }, null, 'second');
  const projects = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json();
  await execute('project.rename', { name }, projects.find((p: { id: string }) => p.id === 'second').versionId, 'second');
  await page.reload();
  await expect(page.getByRole('tab', { selected: true })).toHaveAttribute('data-project-id', projectId);
  await expect.poll(async () => (await workspace.state()).cards.filter(c => (c.item.heightPolicy?.necessaryHeight ?? 0) > 0).length).toBe(22);
  const saved = await workspace.state();
  expect(saved.connectors).toHaveLength(21);
  const second = await page.request.get(workspace.origin + '/api/mapping/projects/second');
  expect((await second.json()).cards[0].title).toBe('库存周期');
  return { projectId, execute, cards: saved.cards, edges };
}
