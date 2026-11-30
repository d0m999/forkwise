import { loadImage, createCanvas } from '../../backend/node_modules/@napi-rs/canvas/index.js';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import type { ProjectState } from '../src/api';
import { readZip } from '../../backend/src/mapping/zip-store';
import { cardExtension, extendVideoPackage, videoExtension, videoPoseExtension, type VideoPackageExtensions } from '../../backend/tests/video-package-fixture';
import { connectorGesture, connectorSurfaceBox, connectorSvgEnds, seedConnectorCard } from './connector-ui-fixture';
import { CANVAS_CLIPBOARD_TYPE } from '../src/canvas-snapshot';
import { createTestProject, projectFixtureHome } from './project-fixture';
import { test, expect } from './writing-board-fixture';

test.use({ metadataTransport: 'offline' });

test.describe('逐项补齐', () => {
  test.use({ metadataTransport: true });
  test('切项目终止旧回包，回到同一视频手移并手调后保留最新外框', async ({ page, workspace }) => {
    const source = (await workspace.state()).project.id;
    await createTestProject(page, '空白研究 B');
    await page.getByRole('tab', { name: '未命名研究', exact: true }).click();
    await addVideo(page, 'https://www.bilibili.com/video/BV1xx411c7mE/?p=2&t=75');
    const home = projectFixtureHome(workspace.directory);
    await expect.poll(() => existsSync(join(home, 'metadata-start-1'))).toBe(true);
    const first = (await workspace.state()).videos![0]!;
    await page.getByRole('tab', { name: '空白研究 B', exact: true }).click();
    await expect(page.locator('.react-flow__node-canvasVideo')).toHaveCount(0);
    await expect.poll(() => existsSync(join(home, 'metadata-end-1')) && readFileSync(join(home, 'metadata-end-1'), 'utf8')).toBe('aborted');
    await page.getByRole('tab', { name: '未命名研究', exact: true }).click();
    await expect.poll(() => existsSync(join(home, 'metadata-start-2'))).toBe(true);
    const node = page.locator('.react-flow__node-canvasVideo');
    async function drag(target: Locator, dx: number, dy: number) {
      const rect = (await target.boundingBox())!;
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x + dx, y + dy, { steps: 6 }); await page.mouse.up();
    }
    await drag(node.locator('.canvas-video-title'), -90, -40);
    await expect.poll(async () => (await workspace.state()).videos![0]!.item.pose.x).toBe(first.item.pose.x - 90);
    await node.locator('.canvas-video-title').click();
    await drag(node.getByRole('button', { name: '调整视频尺寸：右下' }), 48, 24);
    await expect.poll(async () => (await workspace.state()).videos![0]!.item.pose.width).toBeGreaterThan(first.item.pose.width);
    const manual = (await workspace.state()).videos![0]!;
    writeFileSync(join(home, 'metadata-release-2'), '');
    await expect(node.getByText('竖屏分 P')).toBeVisible();
    const final = await workspace.state();
    expect(final.project.id).toBe(source);
    expect(final.videos![0]).toMatchObject({ id: first.id, item: manual.item, content: { title: '竖屏分 P', aspect: { width: 360, height: 640 } } });
  });
  for (const gesture of ['移动已松手', '单选移动中', '混选移动中', '角点拖拽'] as const) test(`${gesture}时收到正片比例，保留用户外框`, async ({ page, workspace }) => {
    const card = gesture === '混选移动中' ? await seedConnectorCard(page, workspace, 'mixed', 160, 180) : null;
    await addVideo(page, 'https://www.bilibili.com/video/BV1xx411c7mE/?p=2');
    const home = projectFixtureHome(workspace.directory);
    await expect.poll(() => existsSync(join(home, 'metadata-start-1'))).toBe(true);
    const read = async () => (await workspace.state()).videos![0]!;
    const first = await read();
    const node = page.locator('.react-flow__node-canvasVideo');
    const title = node.locator('.canvas-video-title');
    await title.click();
    if (card) {
      await page.locator(`[data-id="${card.item.id}"] article.thought-card`).click({ position: { x: 24, y: 24 }, modifiers: ['Shift'] });
      await expect(page.locator('.react-flow__node.selected')).toHaveCount(2);
    }
    const target = gesture === '角点拖拽' ? node.getByRole('button', { name: '调整视频尺寸：右下' }) : title;
    const box = (await target.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y + 20, { steps: 8 });
    if (gesture === '移动已松手') {
      await page.mouse.up();
      await expect.poll(async () => (await read()).item.pose.x).toBe(first.item.pose.x + 40);
    }
    const placed = await read();
    writeFileSync(join(home, 'metadata-release-1'), '');
    await expect.poll(async () => (await read()).content.aspect).toEqual({ width: 360, height: 640 });
    if (gesture === '移动已松手') expect((await read()).item).toEqual(placed.item);
    else if (gesture !== '角点拖拽') {
      const fitted = (await read()).item.pose;
      expect(fitted.height).toBeGreaterThan(first.item.pose.height * 2);
      const saved = page.waitForResponse(r => r.url().endsWith('/api/mapping/execute') && r.request().postDataJSON().type === 'canvas.move');
      await page.mouse.up();
      expect((await saved).status()).toBe(200);
      const moved = (await read()).item.pose;
      expect(moved).toMatchObject({ ...first.item.pose, x: first.item.pose.x + 40, y: first.item.pose.y + 20, manualPosition: true });
      if (card) expect((await workspace.state()).cards[0]!.item.pose).toMatchObject({ x: card.item.pose.x + 40, y: card.item.pose.y + 20 });
      await button(page, '撤销').click();
      await expect.poll(async () => (await read()).item.pose).toEqual(fitted);
      await button(page, '重做').click();
      await expect.poll(async () => (await read()).item.pose).toEqual(moved);
    } else {
      expect((await read()).item.pose.height).toBeGreaterThan(first.item.pose.height * 2);
      await page.mouse.up();
      await expect.poll(async () => (await read()).item.pose.manualSize).toBe(true);
      const { width, height, x, y } = (await read()).item.pose;
      expect(width).toBeGreaterThan(first.item.pose.width);
      expect(width / (height - 34)).toBeCloseTo(first.item.pose.width / (first.item.pose.height - 34), 8);
      expect({ x, y }).toEqual({ x: first.item.pose.x, y: first.item.pose.y });
    }
  });

  test('首次只取得标题，移动后单独重试比例仍保留外框', async ({ page, workspace }) => {
    await addVideo(page, 'https://www.bilibili.com/video/BV1xx411c7mG/?p=2');
    const node = page.locator('.react-flow__node-canvasVideo'), title = node.locator('.canvas-video-title');
    await expect(title).toContainText('竖屏分 P');
    const read = async () => (await workspace.state()).videos![0]!;
    const first = await read();
    expect(first.content.aspect).toBeUndefined();
    const box = (await title.boundingBox())!, x = box.x + 30, y = box.y + box.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 60, y + 28, { steps: 6 }); await page.mouse.up();
    await expect.poll(async () => (await read()).item.pose.x).toBe(first.item.pose.x + 60);
    const moved = await read();
    await title.click();
    await button(page, '重试比例').click();
    await expect.poll(async () => (await read()).content.aspect).toEqual({ width: 360, height: 640 });
    expect((await read()).item).toEqual(moved.item);
  });

  test('受限结果落库后切回或同库重启只会在手动重试时再次读取', async ({ page, workspace }) => {
    const home = projectFixtureHome(workspace.directory);
    const countPath = join(home, 'restricted-attempts');
    await createTestProject(page, '项目 B');
    await page.getByRole('tab', { name: '未命名研究', exact: true }).click();
    await addVideo(page, 'https://www.bilibili.com/video/BV1xx411c7mF/');
    const read = async () => (await workspace.state()).videos![0]!;
    await expect.poll(async () => (await read()).content.metadataAttempted).toBe(true);
    const unavailable = await read();
    expect(unavailable.content).toMatchObject({ title: null, coverAssetId: null });
    await page.getByRole('tab', { name: '项目 B', exact: true }).click();
    await page.getByRole('tab', { name: '未命名研究', exact: true }).click();
    await expect(page.locator('.canvas-video-title')).toBeVisible();
    await workspace.restart(); await workspace.open(page);
    await expect(page.locator('.canvas-video-title')).toBeVisible();
    expect(await read()).toEqual(unavailable);
    expect(readFileSync(countPath, 'utf8')).toBe('1');
    await page.locator('.canvas-video-title').click();
    await button(page, '重试标题').click();
    await expect.poll(async () => (await read()).content.title).toBe('竖屏分 P');
    expect(readFileSync(countPath, 'utf8')).toBe('2');
  });

  for (const redos of [0, 2]) test(`旧版移动往返撤销两次、重做 ${redos} 次后导入并补齐竖屏比例`, async ({ page, workspace }, info) => {
    const offline = '**/api/mapping/video/metadata';
    await page.route(offline, route => route.abort('internetdisconnected'));
    await seedConnectorCard(page, workspace, 'neighbor', 80, 180);
    const source = (await workspace.state()).project.id;
    const pose = { x: 400, y: 250, width: 270, height: 180 };
    const run = (type: string, expected: unknown, payload: unknown) => workspace.execute(page, {
      commandId: crypto.randomUUID(), projectId: source, type, expected, payload,
    });
    await run('video.create', null, { id: 'legacy', url: 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2', pose });
    for (const target of [{ x: 470, y: 320 }, pose]) {
      const video = (await workspace.state()).videos![0]!;
      await run('canvas.move', { [video.item.id]: video.item.versionId }, {
        targets: [{ kind: 'video', id: video.id, itemId: video.item.id, x: target.x, y: target.y }],
      });
    }
    for (const type of ['history.undo', 'history.undo', ...Array(redos).fill('history.redo')])
      await run(type, (await workspace.state()).project.revision, {});
    const copy = await importExtendedVideoPackage(page, workspace.origin, source, '旧版移动视频', info.outputPath('history.zip'), { beforeManualFlag: true });
    const read = async () => (await (await page.request.get(workspace.origin + '/api/mapping/projects/' + copy.projectId)).json() as ProjectState).videos![0]!;
    const initial = await read();
    expect(initial.item.pose).toEqual({ ...pose, ...videoPoseExtension });
    await page.locator(videoNode + ' .canvas-video-title').click();
    await page.unroute(offline);
    await button(page, '重试比例').click();
    await expect.poll(async () => (await read()).content.aspect).toEqual({ width: 360, height: 640 });
    const after = await read();
    expect(after.item.pose).toEqual(redos ? initial.item.pose : { ...initial.item.pose, height: 514, y: 83 });
    await expect(page.locator(videoNode)).toHaveCSS('height', (redos ? 180 : 514) + 'px');
  });

  test('正式导入 #90 原版导出的手调、撤销、重做和双代项目包', async ({ page, workspace }) => {
    const directory = process.env.FORKWISE_LEGACY_VIDEO_LAYOUT_DIR;
    test.skip(!directory, '使用 #90 原版导出的摆放历史样本');
    const ids = JSON.parse(readFileSync(join(directory!, 'versions.json'), 'utf8')) as Record<string, string>;
    for (const [sample, height] of [['undo', 514], ['redo', 180], ['second-generation', 250]] as const) {
      const path = join(directory!, sample + '.zip');
      const hash = verifyDownload(path);
      await importPackage(page, path, sample, 1);
      const projects = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json() as { name: string; id: string }[];
      const endpoint = workspace.origin + '/api/mapping/projects/' + projects.find(row => row.name === sample)!.id;
      const read = async () => ((await (await page.request.get(endpoint)).json()) as ProjectState).videos![0]!;
      await expect.poll(async () => (await read()).content.aspect).toEqual({ width: 360, height: 640 });
      const video = await read();
      expect(video.item.pose.height).toBe(height);
      await expect(page.locator(videoNode)).toHaveCSS('height', height + 'px');
      if (sample === 'redo') {
        for (const [stage, version] of Object.entries(ids)) {
          const response = await page.request.get(endpoint + '/video-copy-pose/' + video.item.id + '/' + version);
          expect(response.status()).toBe(200);
          expect(await response.json()).toEqual(stage === 'changed' ? { x: 470, y: 320, width: 270, height: 180, manualSize: true }
            : { x: 400, y: 250, width: 270, height: 180 });
        }
      }
      console.log('原版摆放样本', { sample, sha256: hash, pose: video.item.pose });
    }
  });

  test('同一个 #90 原包的全部移动、缩放、分叉与不可判方向的版本', async ({ page, workspace }) => {
    const directory = process.env.FORKWISE_LEGACY_VIDEO_BRANCH_DIR;
    test.skip(!directory, '使用 #90 原版导出的多动作分叉样本');
    const path = join(directory!, 'layout-branches.zip');
    const hash = verifyDownload(path);
    const archive = JSON.parse(readZip(readFileSync(path)).get('forkwise-project.json')!.toString());
    const audit = JSON.parse(readFileSync(join(directory!, 'branch-versions.json'), 'utf8')) as {
      scenario: string; itemId: string; samples: { version: string; pose: Record<string, unknown> }[];
    }[];
    await importPackage(page, path, '旧版摆放分叉', audit.length);
    const projects = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json() as { name: string; id: string }[];
    const id = projects.find(row => row.name === '旧版摆放分叉')!.id;
    const endpoint = workspace.origin + '/api/mapping/projects/' + id;
    const read = async () => (await (await page.request.get(endpoint)).json()) as ProjectState;
    for (const { scenario, itemId, samples } of audit) {
      for (const [index, sample] of samples.entries()) {
        const response = await page.request.get(endpoint + '/video-copy-pose/' + itemId + '/' + sample.version);
        expect(response.status()).toBe(200);
        const pose = await response.json();
        expect(pose, scenario + ' ' + index).toEqual(sample.pose);
        if (scenario === 'width' && index === 4) {
          const original = (archive.mapping as ProjectState).videos!.find(video => video.item.id === itemId)!;
          await workspace.execute(page, { commandId: 'paste-historical', projectId: id, type: 'canvas.paste', expected: null,
            payload: { translation: { x: 280, y: 0 }, connectors: [], objects: [
              { kind: 'video', copyId: 'detached', stack: 1, content: original.content, pose }] } });
        }
      }
    }
    await page.reload();
    const detached = async () => (await read()).videos!.find(video => video.id === 'detached')!;
    await expect.poll(async () => (await detached()).content.aspect).toEqual({ width: 360, height: 640 });
    expect((await detached()).item.pose).toEqual({ x: 680, y: 83, width: 270, height: 514 });
    console.log('原版布局分叉', { sha256: hash, scenarios: audit.map(row => row.scenario), versions: audit.reduce((n, row) => n + row.samples.length, 0) });
  });

  test('原版项目按跨对象撤销证据恢复视频，重开后副本保持相同摆放策略', async ({ page, workspace }) => {
    const directory = process.env.FORKWISE_LEGACY_VIDEO_PROJECT_HISTORY_DIR;
    test.skip(!directory, '使用 #90 原版导出的跨对象重做样本');
    const path = join(directory!, 'global-redo.zip');
    const hash = verifyDownload(path);
    const samples = JSON.parse(readFileSync(join(directory!, 'global-redo-versions.json'), 'utf8')) as {
      sample: string; itemId: string; poseVersion: string; expectedCopy: Record<string, unknown>; height: number;
    }[];
    const archive = JSON.parse(readZip(readFileSync(path)).get('forkwise-project.json')!.toString());
    await importPackage(page, path, '旧版项目重做', samples.length + 1);
    const projects = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json() as { name: string; id: string }[];
    const id = projects.find(row => row.name === '旧版项目重做')!.id;
    await workspace.restart();
    await workspace.open(page);
    await page.getByRole('tab', { name: '旧版项目重做', exact: true }).click();
    const project = workspace.origin + '/api/mapping/projects/' + id;
    const state = async () => (await (await page.request.get(project)).json()) as ProjectState;
    const copies = [];
    for (const sample of samples) {
      const response = await page.request.get(project + '/video-copy-pose/' + sample.itemId + '/' + sample.poseVersion);
      expect(response.status()).toBe(200);
      const pose = await response.json();
      expect(pose, sample.sample).toEqual(sample.expectedCopy);
      const read = async () => (await state()).videos!.find(v => v.item.id === sample.itemId)!;
      await expect.poll(async () => (await read()).content.aspect).toEqual({ width: 360, height: 640 });
      expect((await read()).item.pose.height, sample.sample).toBe(sample.height);
      await expect(page.locator(`[data-id="${sample.itemId}"]`)).toHaveCSS('height', sample.height + 'px');
      const original = (archive.mapping as ProjectState).videos!.find(video => video.item.id === sample.itemId)!;
      copies.push({ kind: 'video', copyId: 'copy-' + sample.sample, stack: copies.length + 1, content: original.content, pose });
    }
    await workspace.execute(page, { commandId: 'paste-legacy-poses', projectId: id, type: 'canvas.paste', expected: null,
      payload: { translation: { x: 280, y: 0 }, connectors: [], objects: copies } });
    await page.reload();
    for (const sample of samples) {
      const copy = async () => (await state()).videos!.find(video => video.id === 'copy-' + sample.sample)!;
      await expect.poll(async () => (await copy()).content.aspect).toEqual({ width: 360, height: 640 });
      expect((await copy()).item.pose, sample.sample).toMatchObject({ x: 680, y: sample.height === 514 ? 83 : 250, width: 270, height: sample.height });
    }
    console.log('原版跨对象重做', { sha256: hash, heights: samples.map(s => [s.sample, s.height]) });
  });

  test('完整旧包和仅缺一条正文撤销的合成包都保留不确定的视频外框', async ({ page, workspace }) => {
    const directory = process.env.FORKWISE_LEGACY_VIDEO_GAP_DIR;
    test.skip(!directory, '使用 #90 完整项目及删除一条回执的独立对照');
    const sample = JSON.parse(readFileSync(join(directory!, 'version.json'), 'utf8'));
    for (const name of ['complete', 'missing-revision']) {
      const path = join(directory!, name + '.zip');
      const hash = verifyDownload(path);
      await importPackage(page, path, name, 1);
      const projects = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json() as { name: string; id: string }[];
      const project = workspace.origin + '/api/mapping/projects/' + projects.find(row => row.name === name)!.id;
      const response = await page.request.get(project + '/video-copy-pose/' + sample.itemId + '/' + sample.poseVersion);
      expect(response.status()).toBe(200);
      expect(await response.json(), name).toEqual(sample.expectedPose);
      const read = async () => ((await (await page.request.get(project)).json()) as ProjectState).videos![0]!;
      await expect.poll(async () => (await read()).content.aspect).toEqual({ width: 360, height: 640 });
      expect((await read()).item.pose).toMatchObject({ x: 10, y: 20, width: 270, height: 180 });
      await expect(page.locator(videoNode)).toHaveCSS('height', '180px');
      console.log('旧包修订连续性', { name, sha256: hash, height: 180 });
    }
  });

  test('缺少原始调框的单代与二代旧包保留历史外框及创建版', async ({ page, workspace }) => {
    const directory = process.env.FORKWISE_LEGACY_VIDEO_ORPHAN_DIR;
    test.skip(!directory, '使用仅移除 #90 原始调框回执的对照包');
    for (const name of ['missing-resize', 'second-missing-resize']) {
      const path = join(directory!, name + '.zip');
      const hash = verifyDownload(path);
      const versions = JSON.parse(readFileSync(join(directory!, name + '-versions.json'), 'utf8'));
      await importPackage(page, path, name, 1);
      const projects = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json() as { name: string; id: string }[];
      const project = workspace.origin + '/api/mapping/projects/' + projects.find(row => row.name === name)!.id;
      for (const stage of ['created', 'changed', 'current']) {
        const response = await page.request.get(project + '/video-copy-pose/' + versions.itemId + '/' + versions[stage]);
        expect(response.status()).toBe(200);
        expect(await response.json(), name + ' ' + stage).toEqual(stage === 'created'
          ? { x: 400, y: 250, width: 270, height: 180 } : { x: 470, y: 320, width: 270, height: 180, keepFrame: true });
      }
      const read = async () => ((await (await page.request.get(project)).json()) as ProjectState).videos![0]!;
      await expect.poll(async () => (await read()).content.aspect).toEqual({ width: 360, height: 640 });
      expect((await read()).item.pose).toEqual({ x: 470, y: 320, width: 270, height: 180 });
      await expect(page.locator(videoNode)).toHaveCSS('height', '180px');
      console.log('旧包缺失调框原写', { name, sha256: hash, height: 180 });
    }
  });

  test('短链确认沿用旧姿态时只按该版本的来源决定摆放', async ({ page, workspace }) => {
    const directory = process.env.FORKWISE_LEGACY_VIDEO_CARRIED_DIR;
    test.skip(!directory, '使用 #90 单代和二代短链确认原包及缺少第二次调框的对照');
    for (const generation of ['p', 'second']) {
      const versions = JSON.parse(readFileSync(join(directory!, generation + '-versions.json'), 'utf8'));
      for (const kind of ['complete', 'gap', 'snapshot']) {
        const name = generation + '-' + kind, path = join(directory!, name + '.zip');
        const hash = verifyDownload(path);
        await importPackage(page, path, name, 1);
        const projects = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json() as { name: string; id: string }[];
        const project = workspace.origin + '/api/mapping/projects/' + projects.find(row => row.name === name)!.id;
        const read = async () => ((await (await page.request.get(project)).json()) as ProjectState).videos![0]!;
        await expect.poll(async () => (await read()).content.aspect).toEqual({ width: 360, height: 640 });
        expect((await read()).item.pose, name).toEqual({ x: 80, y: 90, width: 270, height: 180 });
        for (const stage of ['created', 'first', 'undone', 'second']) {
          const response = await page.request.get(project + '/video-copy-pose/' + versions.itemId + '/' + versions[stage]);
          expect(response.status()).toBe(200);
          const expected = stage === 'second' ? { x: 80, y: 90, width: 270, height: 180, ...(kind === 'complete' ? { manualSize: true } : { keepFrame: true }) }
            : { x: 10, y: 20, width: stage === 'first' ? 320 : 270, height: 180, ...(stage === 'first' ? { manualSize: true } : {}) };
          expect(await response.json(), name + ' ' + stage).toEqual(expected);
        }
        console.log('旧包沿用的姿态版本', { name, sha256: hash, height: 180 });
      }
    }
  });

  for (const group of ['修订范围', '第三代原包']) {
    test('旧视频的摆放来源覆盖' + group, async ({ page, workspace }) => {
      const directory = process.env.FORKWISE_LEGACY_VIDEO_REVISIONS_DIR;
      test.skip(!directory, '使用 #90 的完整代际原包和只删修订的对照');
      type Sample = { input: string; itemId: string; poseVersion: string; variant: string; generation: string };
      const matrix = JSON.parse(readFileSync(join(directory!, 'inputs.json'), 'utf8')) as Sample[];
      const third = JSON.parse(readFileSync(join(directory!, 'third-version.json'), 'utf8'));
      const samples = group === '修订范围' ? matrix : [{ ...third, generation: 'third', variant: 'roundtrip', input: 'r14-revisions/third.zip' } as Sample];
      for (const sample of samples) {
        const name = sample.generation + '-' + sample.variant;
        const path = join(directory!, '..', sample.input), hash = verifyDownload(path);
        await importPackage(page, path, name, 1);
        const projects = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json() as { name: string; id: string }[];
        const project = workspace.origin + '/api/mapping/projects/' + projects.find(row => row.name === name)!.id;
        const read = async () => ((await (await page.request.get(project)).json()) as ProjectState).videos![0]!;
        await expect.poll(async () => (await read()).content.aspect).toEqual({ width: 360, height: 640 });
        const pose = { x: group === '修订范围' ? 470 : 80, y: group === '修订范围' ? 320 : 90, width: 270, height: 180 };
        expect((await read()).item.pose, name).toEqual(pose);
        const response = await page.request.get(project + '/video-copy-pose/' + sample.itemId + '/' + sample.poseVersion);
        expect(response.status()).toBe(200);
        const known = ['complete', 'head'].includes(sample.variant);
        expect(await response.json(), name).toEqual({ ...pose, ...(known ? { manualSize: true } : { keepFrame: true }) });
        console.log('旧包修订与代际', { name, sha256: hash, height: 180 });
      }
    });
  }

  test('跨代移动与调框的撤销回到该视频本代的初始摆放依据', async ({ page, workspace }) => {
    const directory = process.env.FORKWISE_LEGACY_VIDEO_BASE_DIR;
    test.skip(!directory, '使用 #90 连续导入、编辑、撤销及重做后的原包');
    type Pose = { x: number; y: number; width: number; height: number };
    const samples = JSON.parse(readFileSync(join(directory!, 'samples.json'), 'utf8')) as {
      name: string; base: string; itemId: string; finalPose: Pose; samples: { kind: string; pose: Pose; version: string }[];
    }[];
    for (const sample of samples) {
      const path = join(directory!, sample.name + '.zip'), hash = verifyDownload(path);
      await importPackage(page, path, sample.name, 1);
      const projects = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json() as { name: string; id: string }[];
      const projectId = projects.find(row => row.name === sample.name)!.id;
      const project = workspace.origin + '/api/mapping/projects/' + projectId;
      const read = async () => ((await (await page.request.get(project)).json()) as ProjectState).videos![0]!;
      await expect.poll(async () => (await read()).content.aspect).toEqual({ width: 360, height: 640 });
      const finalPose = sample.base === 'auto' ? { ...sample.finalPose, y: 83, height: 514 } : sample.finalPose;
      expect((await read()).item.pose).toEqual(finalPose);
      let copyPose: Pose | undefined;
      for (const stage of sample.samples) {
        const response = await page.request.get(project + '/video-copy-pose/' + sample.itemId + '/' + stage.version);
        expect(response.status()).toBe(200);
        const flag = stage.kind === 'keep' ? { keepFrame: true } : stage.kind === 'resize' ? { manualSize: true }
          : stage.kind === 'move' ? { manualPosition: true } : {};
        const pose = await response.json();
        expect(pose, sample.name + ' ' + stage.version).toEqual({ ...stage.pose, ...flag });
        copyPose = pose;
      }
      const archive = JSON.parse(readZip(readFileSync(path)).get('forkwise-project.json')!.toString());
      const original = (archive.mapping as ProjectState).videos![0]!;
      expect(sample.samples.at(-1)!.version).toBe(original.item.versionId);
      const copyId = 'detached-' + sample.name;
      await workspace.execute(page, { commandId: 'paste-' + sample.name, projectId, type: 'canvas.paste', expected: null,
        payload: { translation: { x: 280, y: 0 }, connectors: [], objects: [
          { kind: 'video', copyId, stack: 1, content: original.content, pose: copyPose! }] } });
      await page.reload();
      const copy = async () => ((await (await page.request.get(project)).json()) as ProjectState).videos!.find(v => v.id === copyId)!;
      await expect.poll(async () => (await copy()).content.aspect).toEqual({ width: 360, height: 640 });
      expect((await copy()).item.pose).toMatchObject({ ...finalPose, x: finalPose.x + 280 });
      console.log('旧包本代摆放基础', { name: sample.name, sha256: hash, stages: sample.samples.length, finalPose });
    }
  });

  test('旧包无标志的手调视频，经画布副本和剪贴板复制后独立补齐比例', async ({ page, workspace }, info) => {
    const offline = '**/api/mapping/video/metadata';
    await page.route(offline, route => route.abort('internetdisconnected'));
    await seedConnectorCard(page, workspace, 'neighbor', 80, 180);
    const sourceId = (await workspace.state()).project.id;
    const link = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2';
    const pose = { x: 550, y: 260, width: 272, height: 172 };
    await workspace.execute(page, { type: 'video.create', projectId: sourceId, commandId: 'create', expected: null, payload: { id: 'legacy', url: link, pose } });
    const first = (await workspace.state()).videos![0]!;
    await workspace.execute(page, { type: 'video.resize', projectId: sourceId, commandId: 'resize', expected: first.item.versionId,
      payload: { id: first.id, pose: { ...pose, width: 300, height: 210 } } });
    const { projectId } = await importExtendedVideoPackage(page, workspace.origin, sourceId, '旧版手调视频', info.outputPath('old-size.zip'), { beforeManualFlag: true });
    const read = async () => (await (await page.request.get(workspace.origin + '/api/mapping/projects/' + projectId)).json() as ProjectState).videos!;
    const [original] = await read();
    expect(original!.item.pose.manualSize).toBeUndefined();
    const node = (itemId: string) => page.locator(`.react-flow__node[data-id="${itemId}"] .canvas-video-title`);
    await isolateClipboard(page, info.project.use.headless === false);
    await node(original!.item.id).click();
    const menu = async (label: string) => {
      await button(page, '复制').click();
      await page.getByRole('menuitem', { name: label, exact: true }).click();
    };
    await menu('复制到剪贴板');
    await expect.poll(() => readCanvasClipboard(page)).toMatchObject({ objects: [{ pose: { manualSize: true, ...videoPoseExtension } }] });
    await menu('复制副本');
    await expect.poll(async () => (await read()).length).toBe(2);
    await page.mouse.move(950, 550);
    await menu('粘贴');
    await expect.poll(async () => (await read()).length).toBe(3);
    const copies = (await read()).filter(v => v.id !== original!.id);
    await page.unroute(offline);
    for (const copy of copies) {
      expect(copy.item.pose).toMatchObject({ width: 300, height: 210, manualSize: true, ...videoPoseExtension });
      // Copies overlap by design. Select each via its own title's visible edge.
      await node(copy.item.id).click({ position: { x: 4, y: 5 } });
      await button(page, '重试比例').click();
      await expect.poll(async () => (await read()).find(v => v.id === copy.id)?.content.aspect).toEqual({ width: 360, height: 640 });
      expect((await read()).find(v => v.id === copy.id)?.item).toEqual(copy.item);
    }
    expect((await read()).find(v => v.id === original!.id)).toEqual(original);
  });

  test('标题先到、封面重试成功，静态图、同库重启和隔离项目包保留同一原件', async ({ page, workspace, browser }, info) => {
    const original = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&t=75';
    const sourceId = (await workspace.state()).project.id;
    await addVideo(page, original);
    const node = page.locator('.react-flow__node-canvasVideo');
    await expect(node.getByText('竖屏分 P')).toBeVisible();
    await expect(node.getByText('暂无已保存封面')).toBeVisible();
    expect(await node.textContent()).not.toContain('\\n');
    const first = (await workspace.state()).videos![0]!;
    expect(first.item.pose.width / (first.item.pose.height - 34)).toBeCloseTo(360 / 640, 8);
    expect(first.content).toMatchObject({ title: '竖屏分 P', coverAssetId: null, part: 2, startSeconds: 75, aspect: { width: 360, height: 640 } });
    async function pinkPixels() {
      await button(page, '导出').click();
      const pending = page.waitForEvent('download');
      await page.getByRole('menuitem', { name: '下载画布图像（PNG）' }).click();
      const image = await loadImage(readFileSync((await (await pending).path())!));
      const ctx = createCanvas(image.width, image.height).getContext('2d');
      ctx.drawImage(image, 0, 0);
      const { data } = ctx.getImageData(0, 0, image.width, image.height);
      let pink = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] === 236 && data[i + 1] === 19 && data[i + 2] === 119) pink++;
      return pink;
    }
    expect(await pinkPixels()).toBe(0);
    await node.locator('.canvas-video-title').click();
    await button(page, '重试封面').click();
    await expect(node.getByRole('img', { name: '竖屏分 P的封面' })).toBeVisible();
    await expect.poll(() => node.locator('img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(32);
    const pink = await pinkPixels();
    expect(pink).toBeGreaterThan(100);
    const v = (await workspace.state()).videos![0]!;
    expect(v.item).toEqual(first.item);
    expect(v.content.coverAssetId).toEqual(expect.any(String));
    const history = await (await page.request.get(workspace.origin + '/api/mapping/projects/' + sourceId + '/history')).json();
    expect(history.undo.map((action: { label: string }) => action.label)).toEqual(['video.create']);
    await workspace.execute(page, { type: 'connector.create', projectId: sourceId, commandId: 'link', expected: null,
      payload: { id: 'line', path: 'straight', start: { kind: 'bound', itemId: v.item.id, side: 'right' },
        end: { kind: 'free', point: { x: v.item.pose.x + 380, y: v.item.pose.y + 50 } } } });
    const source = await workspace.state();
    await workspace.restart();
    await workspace.open(page);
    await expect(node.getByRole('img')).toBeVisible();
    expect(await workspace.state()).toEqual(source);
    const pending = page.waitForEvent('download');
    await button(page, '导出').click();
    await page.getByRole('menuitem', { name: '下载完整项目包（ZIP）' }).click();
    const path = (await (await pending).path())!;
    const sha = verifyDownload(path);
    await importPackage(page, path, '视频封面隔离导入', 1);
    await expect(node.getByRole('img')).toBeVisible();
    expect(await pinkPixels()).toBeGreaterThan(100);
    const projects = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json() as { id: string; name: string }[];
    const importedId = projects.find(project => project.name === '视频封面隔离导入')!.id;
    const read = async (id: string) => (await page.request.get(workspace.origin + '/api/mapping/projects/' + id)).json() as Promise<ProjectState>;
    const imported = await read(importedId);
    expect(imported.videos![0]).toEqual({ ...v, id: imported.videos![0]!.id });
    expect(imported.connectors![0]).toMatchObject({ start: source.connectors![0]!.start, end: source.connectors![0]!.end });
    expect(await read(sourceId)).toEqual(source);
    await info.attach('封面项目往返', { body: JSON.stringify({ browser: browser.version(), sourceId, importedId,
      coverAsset: v.content.coverAssetId, packageSha256: sha, pink, pose: v.item.pose, connector: source.connectors![0]!.id }), contentType: 'application/json' });
    await info.attach('封面隔离导入画面', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('两站公开元数据实测', () => {
  test.use({ metadataTransport: false });
  for (const [site, sample] of [['YouTube', 'https://youtu.be/M7lc1UVf-VE?t=75'], ['哔哩哔哩', 'https://www.bilibili.com/video/BV1B7411m7LV/?t=45']] as const)
    test(`正式工作台从 ${site} 公开样本读取标题和可解码的封面`, async ({ page, workspace }, info) => {
      test.skip(process.env.FORKWISE_LIVE_VIDEO_METADATA !== '1', '逐站实测须显式启用公开网络');
      const wait = page.waitForResponse(response => response.url().endsWith('/api/mapping/video/metadata'));
      await addVideo(page, sample);
      const response = await wait;
      expect(response.status()).toBe(200);
      const { preview } = await response.json();
      const video = (await workspace.state()).videos!.find(v => v.content.originalUrl === sample)!;
      const node = page.locator(`.react-flow__node[data-id="${video.item.id}"]`);
      if (preview || video.content.coverAssetId) await expect.poll(() => node.locator('img').evaluateAll(imgs => imgs.some(img => (img as HTMLImageElement).naturalWidth > 0))).toBe(true);
      const reading = { sample, site: video.content.site, contentId: video.content.contentId, title: video.content.title,
        aspect: video.content.aspect ?? null, previewDisplayed: !!preview, savedCover: !!video.content.coverAssetId };
      console.log('公开元数据实测', JSON.stringify(reading));
      await info.attach(video.content.site + '公开元数据', { body: JSON.stringify(reading), contentType: 'application/json' });
      test.skip(!reading.title && !preview && !reading.savedCover && !reading.aspect, '本机网络未验证该站样本');
      expect(reading.title?.trim()).toBeTruthy();
      expect(!!preview || reading.savedCover).toBe(true);
      if (site === '哔哩哔哩') expect(reading.aspect).toEqual({ width: 1920, height: 1080 });
      else expect(reading.aspect).toBeNull();
    });
});

const url = "https://www.bilibili.com/video/BV1xx411c7mD/?p=2&start_progress=75000&share_source=copy_web&q=O'Reilly(tag)&filter[]=unpaired)&label=%3C预告👩‍💻%3E#sources/https://example.com/feed%23clip!";
const videoNode = '.react-flow__node-canvasVideo';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function addVideo(page: Page, input: string) {
  await page.getByRole('group', { name: '创作工具' }).getByRole('button', { name: '添加视频链接', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '添加视频链接' });
  await dialog.getByLabel('视频链接').fill(input);
  await dialog.getByRole('button', { name: '添加', exact: true }).click();
  await expect(dialog).toBeHidden();
}

async function importPackage(page: Page, path: string, name: string, videoCount: number) {
  const chooser = page.waitForEvent('filechooser');
  await button(page, '导入项目包').click();
  await (await chooser).setFiles(path);
  const dialog = page.getByRole('dialog', { name: '导入项目包' });
  await expect(dialog.locator('.import-scope > div').filter({ has: page.getByText('视频', { exact: true }) }).locator('dd'))
    .toHaveText(String(videoCount));
  await dialog.getByLabel('新研究名称').fill(name);
  await dialog.getByRole('button', { name: '导入为新研究', exact: true }).click();
  await expect(page.getByRole('tab', { selected: true })).toContainText(name);
}

function verifyDownload(path: string) {
  execFileSync(resolve('../backend/node_modules/.bin/tsx'), [resolve('../scripts/verify-package.ts'), path], { encoding: 'utf8' });
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

async function importExtendedVideoPackage(page: Page, origin: string, sourceId: string, name: string, path: string,
  extensions?: VideoPackageExtensions) {
  const archive = await page.request.get(`${origin}/api/mapping/projects/${sourceId}/export.package`);
  expect(archive.status()).toBe(200);
  writeFileSync(path, extendVideoPackage(await archive.body(), extensions));
  const packageSha256 = verifyDownload(path);
  await importPackage(page, path, name, 1);
  const projects: { id: string; name: string }[] = await (await page.request.get(`${origin}/api/mapping/projects`)).json();
  const projectId = projects.find(project => project.name === name)!.id;
  return { projectId, packageSha256 };
}

async function isolateClipboard(page: Page, headed: boolean) {
  if (!headed) {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    return 'chromium-memory';
  }
  // Keep the Mac system pasteboard outside the fixture while using real ClipboardItem objects.
  await page.evaluate(() => {
    let items: ClipboardItem[] = [];
    Object.defineProperties(navigator.clipboard, {
      read: { value: async () => items },
      write: { value: async (next: ClipboardItem[]) => { items = next; } },
    });
  });
  return 'page-memory';
}

function readCanvasClipboard(page: Page) {
  return page.evaluate(async type => {
    try {
      const item = (await navigator.clipboard.read()).find(value => value.types.includes(type));
      return item ? JSON.parse(await (await item.getType(type)).text()) : null;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'InvalidStateError') return null;
      throw error;
    }
  }, CANVAS_CLIPBOARD_TYPE);
}

test('显式添加的视频独立于卡片，刷新、重启和完整项目包往返后保持位置', async ({ page, workspace, browser }) => {
  const sourceId = (await workspace.state()).project.id;
  const stateOf = async (id: string): Promise<ProjectState> =>
    (await page.request.get(workspace.origin + '/api/mapping/projects/' + id)).json();
  const build = await (await page.request.get(workspace.origin + '/api/workspace/backup')).json();
  const before = await stateOf(sourceId);
  await page.getByRole('group', { name: '创作工具' }).getByRole('button', { name: '添加视频链接', exact: true }).click();
  const videoDialog = page.getByRole('dialog', { name: '添加视频链接' });
  const input = videoDialog.getByLabel('视频链接');
  const submit = videoDialog.getByRole('button', { name: '添加', exact: true });
  const nodes = page.locator(videoNode);
  const second = 'https://youtu.be/dQw4w9WgXcQ';
  const firstUrl = 'https://youtu.be/M7lc1UVf-VE?t=75';
  for (const invalidInput of [
    `${url}\n${second}`,
    `${firstUrl}<${second}>`,
    `${firstUrl}备用<${second}>`,
    firstUrl + '|' + second,
    firstUrl + '{' + second + '}',
    firstUrl + '\\' + second,
    firstUrl + '&q=%GG',
    firstUrl + '\u0085' + second,
    firstUrl.replace('?t=', '#t=') + '#' + second,
    'https:///youtu.be/M7lc1UVf-VE',
  ]) {
    await input.fill(invalidInput);
    await submit.click();
    await expect(videoDialog.getByText('请粘贴 YouTube 或哔哩哔哩的视频直链')).toBeVisible();
    await expect(nodes).toHaveCount(0);
    expect(await stateOf(sourceId)).toEqual(before);
  }

  await input.fill(`  ${url}\n`);
  await submit.click();
  await expect(videoDialog).toBeHidden();
  await expect(nodes).toHaveCount(1);
  await expect(page.getByRole('heading', { name: '从一个想法开始' })).toHaveCount(0);
  await expect(nodes.getByText('标题和封面暂未获取')).toBeVisible();
  await expect(nodes.getByText(url)).toBeVisible();
  await expect(nodes.getByRole('button', { name: '哔哩哔哩视频链接' })).toBeVisible();
  await addVideo(page, url);
  await expect(nodes).toHaveCount(2);
  const saved = await stateOf(sourceId);
  const videos = saved.videos!;
  expect(videos).toHaveLength(2);
  expect(videos[0]!.id).not.toBe(videos[1]!.id);
  expect(videos[0]!.item.id).not.toBe(videos[1]!.item.id);
  expect(videos[0]!.item.pose).not.toEqual(videos[1]!.item.pose);
  for (const video of videos) {
    expect(video.content).toEqual({
      originalUrl: url, site: '哔哩哔哩', contentId: 'BV1xx411c7mD', part: 2, startSeconds: 75, title: null, coverAssetId: null,
    });
  }
  const first = page.locator(`[data-id="${videos[0]!.item.id}"]`).getByRole('button', { name: '哔哩哔哩视频链接', exact: true });
  await first.focus();
  await first.press('Enter');
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '写字板', exact: true })).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: '写字板' })).toHaveCount(0);
  expect((await stateOf(sourceId)).project.revision).toBe(saved.project.revision);
  expect(saved.cards).toEqual([]);
  expect(saved.tags).toEqual([]);
  const identity = await (await page.request.get(`${workspace.origin}/api/mapping/projects/${sourceId}/cards/${videos[0]!.id}/identity`)).json();
  expect(identity.availability).toBe('not_found');
  await button(page, '搜索当前项目卡片').click();
  const search = page.getByRole('dialog', { name: '搜索当前项目卡片' });
  await search.getByRole('searchbox', { name: '关键词', exact: true }).fill('BV1xx411c7mD');
  await expect(search.getByText('没有符合全部条件的卡片')).toBeVisible();
  await search.getByRole('button', { name: '关闭搜索', exact: true }).click();

  await page.reload();
  await expect(nodes).toHaveCount(2);
  expect((await stateOf(sourceId)).videos).toEqual(videos);
  await workspace.restart();
  await workspace.open(page);
  await expect(nodes).toHaveCount(2);
  await expect(nodes.getByText(url, { exact: true })).toHaveCount(2);
  expect((await stateOf(sourceId)).videos).toEqual(videos);

  await createTestProject(page, '视频隔离空项目');
  await expect(nodes).toHaveCount(0);
  const projects: { id: string; name: string }[] = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json();
  const emptyId = projects.find(project => project.name === '视频隔离空项目')!.id;
  expect((await stateOf(emptyId)).videos).toEqual([]);
  const version = await page.request.get(`${workspace.origin}/api/mapping/projects/${emptyId}/versions/video/${videos[0]!.id}/${videos[0]!.versionId}`);
  expect(version.status()).toBe(404);
  await page.getByRole('tab', { name: '未命名研究', exact: true }).click();
  await expect(nodes).toHaveCount(2);

  const download = page.waitForEvent('download');
  await button(page, '导出').click();
  await page.getByRole('menuitem', { name: '下载完整项目包（ZIP）', exact: true }).click();
  const path = (await (await download).path())!;
  const sha256 = verifyDownload(path);
  await importPackage(page, path, '视频项目隔离副本', 2);
  await expect(nodes).toHaveCount(2);
  const importedProjects: { id: string; name: string }[] = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json();
  const importedId = importedProjects.find(project => project.name === '视频项目隔离副本')!.id;
  const imported = await stateOf(importedId);
  expect(imported.videos).toHaveLength(2);
  for (const [index, importedVideo] of imported.videos!.entries()) {
    const original = videos[index]!;
    expect(importedVideo.id).not.toBe(original.id);
    expect(importedVideo).toEqual({ ...original, id: importedVideo.id });
    const path = `/api/mapping/projects/${importedId}/versions/video/${importedVideo.id}/${original.versionId}`;
    expect(await (await page.request.get(workspace.origin + path)).json())
      .toEqual({ id: importedVideo.id, versionId: original.versionId, content: original.content });
  }
  const history = await (await page.request.get(workspace.origin + '/api/mapping/projects/' + importedId + '/history')).json();
  expect(history).toMatchObject({ undo: [], redo: [] });
  expect(await stateOf(sourceId)).toEqual(saved);
  console.log(JSON.stringify({ chrome: browser.version(), build: build.version,
    sourceId, emptyId, importedId, verifiedPackageSha256: sha256, itemIds: videos.map(video => video.item.id) }));
});

test('保留原视频链接，丢回执及重试被拒后原命令只保存一个视频', async ({ page, workspace }) => {
  const originalUrl = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&t=75&share_source=sample!';
  const denials = [
    { status: 401, code: 'UNAUTHORIZED', message: '测试会话暂未授权' },
    { status: 403, code: 'PROJECT_FORBIDDEN', message: '测试项目暂不允许保存' },
  ];
  const attempts: string[] = [];
  await page.route('**/api/mapping/execute', async route => {
    const command = route.request().postDataJSON();
    if (command.type !== 'video.create') return route.continue();
    attempts.push(command.commandId);
    if (attempts.length === 1) {
      expect((await route.fetch()).ok()).toBe(true);
      return route.abort();
    }
    const denial = denials[attempts.length - 2];
    if (denial) return route.fulfill({ status: denial.status, json: { code: denial.code, message: denial.message } });
    return route.continue();
  });

  await addVideo(page, originalUrl);
  const retry = button(page, '重试保存');
  await expect(retry).toBeVisible();
  for (const denial of denials) {
    await retry.click();
    await expect(page.getByText(denial.message, { exact: true })).toBeVisible();
    await expect(button(page, '放弃本次创建')).toHaveCount(0);
  }
  await retry.click();
  await expect(page.locator(videoNode)).toHaveCount(1);
  await expect(page.locator(videoNode).getByText(originalUrl)).toBeVisible();
  await expect(retry).toHaveCount(0);
  expect(attempts).toHaveLength(4);
  expect(new Set(attempts).size).toBe(1);
  const saved = (await workspace.state()).videos!;
  expect(saved).toHaveLength(1);
  expect(saved[0]!.content).toMatchObject({ originalUrl: originalUrl, part: 2, startSeconds: 75 });
});

for (const { width, height, count } of [{ width: 1360, height: 800, count: 14 }, { width: 960, height: 550, count: 11 }]) {
  test(`${width}×${height} 视口连续显式添加后仍能在画布内看到最新视频`, async ({ page, workspace }) => {
    await page.setViewportSize({ width, height });
    for (let index = 0; index < count; index++) await addVideo(page, url);
    const saved = (await workspace.state()).videos!;
    expect(saved).toHaveLength(count);
    expect(new Set(saved.map(video => video.item.id)).size).toBe(count);
    const newest = page.locator(`[data-id="${saved.at(-1)!.item.id}"]`);
    const placeholder = newest.getByRole('button', { name: '哔哩哔哩视频链接' });
    await expect(placeholder).toBeInViewport({ ratio: 1 });
    await expect(newest.getByText('哔哩哔哩', { exact: true })).toBeVisible();
    await expect(newest.getByText(url, { exact: true })).toBeVisible();
    await expect.poll(() => placeholder.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    })).toBe(true);
  });
}

test('画布比视频占位还小时仍把站点和链接放在可见区域', async ({ page, workspace: _workspace }) => {
  await page.setViewportSize({ width: 500, height: 360 });
  const zoom = button(page, '放大');
  for (let index = 0; index < 6 && await zoom.isEnabled(); index++) await zoom.click();
  await addVideo(page, url);
  const node = page.locator(videoNode);
  const placeholder = node.getByRole('button', { name: '哔哩哔哩视频链接' });
  const canvas = await page.locator('main .react-flow').boundingBox();
  expect((await placeholder.boundingBox())!.height).toBeGreaterThan(canvas!.height);
  await expect(node.getByText('哔哩哔哩', { exact: true })).toBeInViewport();
  await expect(node.getByText(url, { exact: true })).toBeInViewport();
});

test('从旧版本实际导出的无视频项目包仍可校验并隔离导入', async ({ page, workspace: _workspace }) => {
  const path = process.env.FORKWISE_LEGACY_VIDEO_PACKAGE;
  test.skip(!path, '设置 FORKWISE_LEGACY_VIDEO_PACKAGE 可运行基线实际导出的项目包回归');
  const bytes = readFileSync(path!);
  const { mapping } = JSON.parse(readZip(bytes).get('forkwise-project.json')!.toString('utf8'));
  expect(mapping).not.toHaveProperty('videos');
  expect(mapping.stored).not.toHaveProperty('videos');
  const sha256 = verifyDownload(path!);
  await importPackage(page, path!, '旧项目包隔离副本', 0);
  await expect(page.locator(videoNode)).toHaveCount(0);
  await expect(page.locator('.react-flow__node').getByText('旧版兼容测试卡', { exact: true })).toBeVisible();
  console.log(JSON.stringify({ verifiedLegacyPackageSha256: sha256, videoCount: 0 }));
});

test('正式画布移动、四角缩放、叠放并复制连线视频，删除可撤销且能隔离导入', async ({ page, workspace, browser }, testInfo) => {
  const card = await seedConnectorCard(page, workspace, 'video-neighbor', 650, 330);
  const { project: { id: sourceId } } = await workspace.state();
  const stateOf = async (id = sourceId): Promise<ProjectState> =>
    (await page.request.get(workspace.origin + '/api/mapping/projects/' + id)).json();
  const historyOf = async (id = sourceId) => (await page.request.get(workspace.origin + '/api/mapping/projects/' + id + '/history')).json();
  const status = () => expect(page.locator('.save-state').getByRole('status', { includeHidden: true })).toHaveText('已保存到本机');
  const node = (itemId: string) => page.locator(`.react-flow__node[data-id="${itemId}"]`);
  const videoButton = (itemId: string) => node(itemId).getByRole('button', { name: '哔哩哔哩视频链接', exact: true });
  const savedVideo = async (id: string, projectId?: string) => (await stateOf(projectId)).videos!.find(value => value.id === id)!;
  const saved = (type: string) => page.waitForResponse(response =>
    response.url().endsWith('/api/mapping/execute') && response.request().postDataJSON()?.type === type);
  const finish = async (response: ReturnType<typeof saved>) => { expect((await response).status()).toBe(200); await status(); };
  async function drag(handle: Locator, dx: number, dy: number, type: string) {
    const box = (await handle.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
    const response = saved(type);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 6 });
    await page.mouse.up();
    await finish(response);
  }
  async function travel(direction: '撤销' | '重做') {
    const response = saved(direction === '撤销' ? 'history.undo' : 'history.redo');
    await button(page, direction).click();
    await finish(response);
  }
  async function copyMenu(label: string) {
    await button(page, '复制').click();
    await page.getByRole('menuitem', { name: label, exact: true }).click();
  }

  await addVideo(page, url);
  const original = (await stateOf()).videos![0]!;
  const video = node(original.item.id);
  await videoButton(original.item.id).click({ position: { x: 35, y: 60 } });
  await expect(videoButton(original.item.id)).toHaveAttribute('aria-pressed', 'true');
  const operations = page.getByRole('toolbar', { name: '视频操作' });
  await expect(operations).toBeVisible();
  await drag(video.locator('.canvas-video-title'), -118, -62, 'canvas.move');
  const moved = await savedVideo(original.id);
  expect(moved.item.pose).toMatchObject({ x: original.item.pose.x - 118, y: original.item.pose.y - 62 });
  expect(moved.versionId).toBe(original.versionId);

  for (const [corner, dx, dy] of [['左上', -24, -12], ['右上', 24, -12], ['左下', -24, 12], ['右下', 24, 12]] as const) {
    const before = (await savedVideo(original.id)).item.pose;
    const title = video.locator('.canvas-video-title');
    const picture = video.locator('.canvas-video-picture');
    const pictureBefore = (await picture.boundingBox())!;
    await drag(video.getByRole('button', { name: '调整视频尺寸：' + corner }), dx, dy, 'video.resize');
    const { item: { pose }, versionId } = await savedVideo(original.id);
    expect(pose.width).toBeGreaterThan(before.width);
    expect(pose.width / (pose.height - 34)).toBeCloseTo(before.width / (before.height - 34), 8);
    expect(corner.startsWith('左') ? pose.x + pose.width : pose.x).toBeCloseTo(corner.startsWith('左') ? before.x + before.width : before.x, 8);
    expect(corner.endsWith('上') ? pose.y + pose.height : pose.y).toBeCloseTo(corner.endsWith('上') ? before.y + before.height : before.y, 8);
    expect(versionId).toBe(original.versionId);
    expect((await title.boundingBox())!.height).toBe(34);
    const pictureAfter = (await picture.boundingBox())!;
    expect(pictureAfter.width / pictureAfter.height).toBeCloseTo(pictureBefore.width / pictureBefore.height, 2);
  }

  const cardNode = node(card.item.id);
  async function expectBehind() {
    expect(Number(await video.evaluate(element => getComputedStyle(element).zIndex)))
      .toBeLessThan(Number(await cardNode.evaluate(element => getComputedStyle(element).zIndex)));
    const cardBox = (await cardNode.boundingBox())!, videoBox = (await video.boundingBox())!;
    const x = Math.max(cardBox.x, videoBox.x) + 8, y = Math.max(cardBox.y, videoBox.y) + 8;
    expect(x).toBeLessThan(Math.min(cardBox.x + cardBox.width, videoBox.x + videoBox.width));
    expect(y).toBeLessThan(Math.min(cardBox.y + cardBox.height, videoBox.y + videoBox.height));
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest<HTMLElement>('.react-flow__node')?.dataset.id, { x, y })).toBe(card.item.id);
  }
  await operations.getByRole('button', { name: '层级' }).click();
  const layer = saved('canvas.layer');
  await page.getByRole('menuitem', { name: '置底', exact: true }).click();
  await finish(layer);
  await expectBehind();
  const positioned = await savedVideo(original.id);
  await page.reload();
  await status();
  await expectBehind();
  expect(await savedVideo(original.id)).toEqual(positioned);

  const videoBox = await connectorSurfaceBox(page, original.item.id, '.canvas-video-placeholder');
  const cardBox = await connectorSurfaceBox(page, card.item.id);
  const start = { x: videoBox.x, y: videoBox.y + videoBox.height / 2 };
  const end = { x: cardBox.x + cardBox.width, y: cardBox.y + cardBox.height / 2 };
  const line = await connectorGesture(page, workspace, start, end, {
    start: { kind: 'bound', itemId: original.item.id, side: 'left' },
    end: { kind: 'bound', itemId: card.item.id, side: 'right' }, screenStart: start, screenEnd: end,
  });
  const pathUnder = (id: string) => page.locator(`.canvas-connector[data-connector-id="${id}"] > path`);
  await button(page, '选择').click();
  const oldEnds = await connectorSvgEnds(pathUnder(line.id));
  const beforeDrag = await stateOf();
  const titleBox = (await video.locator('.canvas-video-title').boundingBox())!;
  const dragStart = { x: titleBox.x + titleBox.width / 2, y: titleBox.y + titleBox.height / 2 };
  const connectedMove = saved('canvas.move');
  await page.mouse.move(dragStart.x, dragStart.y);
  await page.mouse.down();
  await page.mouse.move(dragStart.x - 36, dragStart.y + 18, { steps: 6 });
  const draggedEnds = { start: { x: oldEnds.start.x - 36, y: oldEnds.start.y + 18 }, end: oldEnds.end };
  await expect.poll(() => connectorSvgEnds(pathUnder(line.id))).toEqual(draggedEnds);
  expect(await stateOf()).toEqual(beforeDrag);
  await page.mouse.up();
  await finish(connectedMove);
  await expect.poll(() => connectorSvgEnds(pathUnder(line.id))).toEqual(draggedEnds);
  expect((await stateOf()).connectors).toEqual([line]);

  await videoButton(original.item.id).click({ position: { x: 30, y: 60 } });
  const duplicate = saved('canvas.duplicate');
  await copyMenu('复制副本');
  await finish(duplicate);
  const duplicateVideo = (await stateOf()).videos!.find(value => value.id !== original.id)!;
  expect(duplicateVideo.item.id).not.toBe(original.item.id);
  expect(duplicateVideo.content).toEqual(original.content);
  expect((await stateOf()).connectors).toEqual([line]);
  const untouched = await savedVideo(original.id);
  await drag(node(duplicateVideo.item.id).locator('.canvas-video-title'), 25, -30, 'canvas.move');
  expect(await savedVideo(original.id)).toEqual(untouched);
  await travel('撤销');
  await travel('撤销');
  expect((await stateOf()).videos).toEqual([untouched]);

  const clipboardStorage = await isolateClipboard(page, testInfo.project.use.headless === false);
  await videoButton(original.item.id).click({ position: { x: 30, y: 60 } });
  await cardNode.locator('article.thought-card').click({ position: { x: 35, y: 50 }, modifiers: ['Shift'] });
  await copyMenu('复制到剪贴板');
  await expect.poll(() => readCanvasClipboard(page)).toMatchObject({
    objects: expect.arrayContaining([expect.objectContaining({ kind: 'video', itemId: original.item.id, content: original.content }), expect.objectContaining({ kind: 'card', itemId: card.item.id })]),
    connectors: [expect.objectContaining({ start: line.start, end: line.end })],
  });
  await page.mouse.move(1080, 550);
  const paste = saved('canvas.paste');
  await copyMenu('粘贴');
  await finish(paste);
  const copied = await stateOf();
  const copy = copied.videos!.find(value => value.id !== original.id)!;
  const copyCard = copied.cards.find(value => value.id !== card.id)!;
  const copyLine = copied.connectors!.find(value => value.id !== line.id)!;
  expect(copy.item.id).not.toBe(original.item.id);
  expect(copy.content).toEqual(original.content);
  expect(copy.item.pose).not.toEqual(untouched.item.pose);
  expect(copyLine).toMatchObject({
    start: { ...line.start, itemId: copy.item.id }, end: { ...line.end, itemId: copyCard.item.id },
  });

  await page.keyboard.press('Escape');
  await videoButton(original.item.id).click({ position: { x: 30, y: 60 } });
  const deletion = saved('canvas.delete-selection');
  await operations.getByRole('button', { name: '删除视频' }).click();
  await finish(deletion);
  await expect(video).toHaveCount(0);
  await expect(pathUnder(line.id)).toHaveCount(0);
  expect((await stateOf()).connectors).toEqual([copyLine]);
  await travel('撤销');
  await expect(video).toBeVisible();
  expect((await savedVideo(original.id)).item).toMatchObject({ id: original.item.id, pose: untouched.item.pose, createdOrder: untouched.item.createdOrder });
  expect((await stateOf()).connectors).toEqual(expect.arrayContaining([expect.objectContaining({ id: line.id, start: line.start, end: line.end }), copyLine]));
  await travel('重做');
  await expect(video).toHaveCount(0);
  await travel('撤销');
  await expect(video).toBeVisible();

  await workspace.restart();
  await workspace.open(page);
  const beforeImport = await stateOf();
  const oldHistory = await historyOf();
  await expect(page.locator(videoNode)).toHaveCount(2);
  await expect(pathUnder(line.id)).toBeVisible();
  await expect(pathUnder(copyLine.id)).toBeVisible();
  expect((await savedVideo(original.id)).item.pose).toEqual(untouched.item.pose);
  expect((await savedVideo(copy.id)).item.pose).toEqual(copy.item.pose);
  await expectBehind();
  await page.screenshot({ path: testInfo.outputPath('source-after-restart.png') });

  const download = page.waitForEvent('download');
  await button(page, '导出').click();
  await page.getByRole('menuitem', { name: '下载完整项目包（ZIP）', exact: true }).click();
  const path = (await (await download).path())!;
  const packageSha256 = verifyDownload(path);
  const manifest = JSON.parse(readZip(readFileSync(path)).get('forkwise-project.json')!.toString('utf8'));
  expect(manifest.mapping.videos).toEqual(beforeImport.videos);
  await importPackage(page, path, '视频安排隔离导入', 2);
  await expect(page.locator(videoNode)).toHaveCount(2);
  const projects: { id: string; name: string }[] = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json();
  const importedId = projects.find(project => project.name === '视频安排隔离导入')!.id;
  expect(importedId).not.toBe(sourceId);
  const imported = await stateOf(importedId);
  for (const source of beforeImport.videos!) {
    const importedVideo = imported.videos!.find(value => value.item.id === source.item.id)!;
    expect(importedVideo.id).not.toBe(source.id);
    expect(importedVideo).toEqual({ ...source, id: importedVideo.id });
    await expect(node(importedVideo.item.id)).toBeVisible();
  }
  for (const source of beforeImport.connectors!) {
    const importedLine = imported.connectors!.find(value => JSON.stringify(value.start) === JSON.stringify(source.start))!;
    expect(importedLine.id).not.toBe(source.id);
    expect(importedLine).toEqual({ ...source, id: importedLine.id });
    await expect(pathUnder(importedLine.id)).toBeVisible();
  }
  expect(await historyOf(importedId)).toMatchObject({ undo: [], redo: [] });
  await page.screenshot({ path: testInfo.outputPath('isolated-import.png') });
  const importedOriginal = imported.videos!.find(value => value.item.id === original.item.id)!;
  await drag(video.locator('.canvas-video-title'), -20, -15, 'canvas.move');
  expect((await savedVideo(importedOriginal.id, importedId)).item.pose).not.toEqual(importedOriginal.item.pose);
  expect(await stateOf()).toEqual(beforeImport);
  expect(await historyOf()).toEqual(oldHistory);
  await page.getByRole('tab', { name: '未命名研究', exact: true }).click();
  await travel('重做');
  await expect(video).toHaveCount(0);
  await travel('撤销');
  await expect(video).toBeVisible();
  expect((await savedVideo(original.id)).item.pose).toEqual(untouched.item.pose);
  const build = await (await page.request.get(workspace.origin + '/api/workspace/backup')).json();
  console.log(JSON.stringify({ candidateBuild: build.version, chrome: browser.version(), clipboardStorage, packageSha256, sourceId, importedId,
    placed: beforeImport.videos?.map(value => ({ id: value.id, itemId: value.item.id, pose: value.item.pose, order: value.item.createdOrder })),
    connectors: beforeImport.connectors, importedWrites: true, sourceUndoRedo: true }));
});

test('合法项目包的扩展跨视频剪贴板和缩放，并可正常组合普通卡片', async ({ page, workspace }, testInfo) => {
  const first = await seedConnectorCard(page, workspace, 'legacy-card', 150, 155);
  const second = await seedConnectorCard(page, workspace, 'companion-card', 440, 220);
  const { project: { id: sourceId } } = await workspace.state();
  const execute = (type: string, payload: unknown) => workspace.execute(page, { commandId: crypto.randomUUID(), projectId: sourceId, type, expected: null, payload });
  await execute('video.create', { id: 'legacy-video', url, pose: { x: 750, y: 175, width: 272, height: 172 } });
  const sourceVideo = (await workspace.state()).videos![0]!;
  await execute('connector.create', { id: 'legacy-line', path: 'straight',
    start: { kind: 'bound', itemId: sourceVideo.item.id, side: 'left' }, end: { kind: 'bound', itemId: first.item.id, side: 'right' } });
  const source = await workspace.state();
  const { projectId: importedId, packageSha256 } = await importExtendedVideoPackage(page, workspace.origin, sourceId,
    '带扩展的卡片和视频', testInfo.outputPath('video-with-extensions.zip'));
  const read = async (id = importedId): Promise<ProjectState> => (await page.request.get(`${workspace.origin}/api/mapping/projects/${id}`)).json();
  const state = await read();
  const card = state.cards.find(value => value.item.id === first.item.id)!;
  const video = state.videos![0]!, line = state.connectors![0]!;
  expect(card).toMatchObject(cardExtension);
  expect(video).toMatchObject({ ...videoExtension, item: { id: sourceVideo.item.id, pose: videoPoseExtension } });
  const node = (itemId: string) => page.locator(`.react-flow__node[data-id="${itemId}"]`);
  const videoButton = node(video.item.id).getByRole('button', { name: '哔哩哔哩视频链接', exact: true });
  const article = (itemId: string) => node(itemId).locator('article.thought-card');
  const status = page.locator('.save-state').getByRole('status', { includeHidden: true });
  const response = (type: string) => page.waitForResponse(r => r.url().endsWith('/api/mapping/execute') && r.request().postDataJSON()?.type === type, { timeout: 10000 });
  async function menu(name: string) {
    await button(page, '复制').click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  }
  async function drag(handle: Locator, type: string) {
    const box = (await handle.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
    const saved = response(type);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 52, y + 34, { steps: 6 });
    await page.mouse.up();
    expect((await saved).status()).toBe(200);
    await expect(status).toHaveText('已保存到本机');
  }

  const clipboardStorage = await isolateClipboard(page, testInfo.project.use.headless === false);
  await videoButton.click({ position: { x: 40, y: 60 } });
  await article(card.item.id).click({ position: { x: 28, y: 35 }, modifiers: ['Shift'] });
  await expect(page.getByRole('toolbar', { name: '组合操作', exact: true })).toBeVisible();
  await expect(button(page, '组合所选对象')).toHaveCount(0);
  await expect(button(page, '创建分区')).toHaveCount(0);
  await menu('复制到剪贴板');
  await expect.poll(() => readCanvasClipboard(page)).toMatchObject({ objects: expect.arrayContaining([
    expect.objectContaining({ kind: 'video', itemId: video.item.id, pose: video.item.pose }),
    expect.objectContaining({ kind: 'card', itemId: card.item.id }),
  ]) });
  await page.mouse.move(1020, 630);
  const paste = response('canvas.paste');
  await menu('粘贴');
  expect((await paste).status()).toBe(200);
  await expect(status).toHaveText('已保存到本机');
  const pasted = await read();
  const videoCopy = pasted.videos!.find(value => value.id !== video.id)!;
  const cardCopy = pasted.cards.find(value => !state.cards.some(original => original.id === value.id))!;
  expect(videoCopy).toMatchObject({ content: video.content, item: { pose: videoPoseExtension } });
  expect(videoCopy.item.pose.manualSize).toBeUndefined();
  expect(pasted.connectors!.find(value => value.id !== line.id)).toMatchObject({
    start: { ...line.start, itemId: videoCopy.item.id }, end: { ...line.end, itemId: cardCopy.item.id },
  });

  await page.keyboard.press('Escape');
  await videoButton.click({ position: { x: 40, y: 60 } });
  await drag(node(video.item.id).getByRole('button', { name: '调整视频尺寸：右下', exact: true }), 'video.resize');
  const resized = (await read()).videos!.find(value => value.id === video.id)!;
  expect(resized.item.pose.width).toBeGreaterThan(video.item.pose.width);
  expect(resized).toMatchObject({ ...videoExtension, content: video.content, item: { id: video.item.id, pose: videoPoseExtension } });

  await article(card.item.id).click({ position: { x: 28, y: 35 } });
  await article(second.item.id).click({ position: { x: 28, y: 35 }, modifiers: ['Shift'] });
  await expect(button(page, '创建分区')).toBeVisible();
  const group = response('group.create');
  await button(page, '组合所选对象').click();
  expect((await group).status()).toBe(200);
  await drag(button(page, '调整组合尺寸：右下'), 'group.scale');
  const scaled = await read();
  expect(scaled.groups![0]!.memberItemIds).toEqual(expect.arrayContaining([card.item.id, second.item.id]));
  const scaledCard = scaled.cards.find(value => value.id === card.id)!;
  expect(scaledCard).toMatchObject(cardExtension);
  expect(scaledCard.item.pose.width).toBeGreaterThan(card.item.pose.width);
  expect(scaled.videos!.find(value => value.id === video.id)).toEqual(resized);
  expect(scaled.connectors!.find(value => value.id === line.id)).toEqual(line);
  await workspace.restart();
  await workspace.open(page);
  expect(await read()).toEqual(scaled);
  expect(await read(sourceId)).toEqual(source);
  console.log(JSON.stringify({ extendedVideoPackage: packageSha256, sourceId, importedId, clipboardStorage, resized: resized.item.pose, groupScale: scaled.groups![0]!.id }));
});

test('窄幅旧视频可拖动并拉大，对角、视频身份与重开后的尺寸保持', async ({ page, workspace }) => {
  const { project: { id: projectId } } = await workspace.state();
  for (const [index, height] of [32, 34].entries()) await workspace.execute(page, {
    type: 'video.create', commandId: crypto.randomUUID(), projectId, expected: null,
    payload: { id: `short-${height}`, url, pose: { x: 230 + index * 470, y: 270, width: 220, height } },
  });
  await page.reload();
  const status = page.locator('.save-state').getByRole('status', { includeHidden: true });
  await expect(status).toHaveText('已保存到本机');
  const before = (await workspace.state()).videos!;
  const responses = (type: string) => page.waitForResponse(response => response.url().endsWith('/api/mapping/execute') &&
    response.request().postDataJSON()?.type === type);
  async function drag(handle: Locator, dx: number, dy: number, type: string) {
    const box = (await handle.boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    const result = responses(type);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 4 });
    await page.mouse.up();
    expect((await result).status()).toBe(200);
    await expect(status).toHaveText('已保存到本机');
  }
  for (const [index, video] of before.entries()) {
    const node = page.locator(`[data-id="${video.item.id}"]`);
    const old = video.item.pose;
    await node.getByRole('button', { name: '哔哩哔哩视频链接', exact: true }).click();
    await drag(node.locator('.canvas-video-title'), 18, 15, 'canvas.move');
    const fixed = { x: old.x + 18, y: old.y + 15 };
    const fromTopLeft = index === 0;
    const corner = node.getByRole('button', { name: fromTopLeft ? '调整视频尺寸：左上' : '调整视频尺寸：右下', exact: true });
    await expect(corner).toBeVisible({ timeout: 2000 });
    await drag(corner, fromTopLeft ? -48 : 48, fromTopLeft ? -68 : 68, 'video.resize');
    const after = (await workspace.state()).videos![index]!;
    expect(after).toMatchObject({ id: video.id, versionId: video.versionId, content: video.content, item: { id: video.item.id } });
    expect(after.item.pose.height).toBeGreaterThan(34);
    const { x, y, width, height } = after.item.pose;
    expect(fromTopLeft ? x + width : x).toBeCloseTo(fixed.x + (fromTopLeft ? old.width : 0), 6);
    expect(fromTopLeft ? y + height : y).toBeCloseTo(fixed.y + (fromTopLeft ? old.height : 0), 6);
  }
  const saved = (await workspace.state()).videos!;
  await workspace.restart();
  await workspace.open(page);
  await expect(page.locator(videoNode)).toHaveCount(2);
  expect((await workspace.state()).videos).toEqual(saved);
});

for (const [type, name, rotation] of [['video.resize', '视频缩放', '90deg'], ['canvas.move', '混合移动', null]] as const) {
  test(`导入位姿扩展的${name}遇到两窗口冲突，刷新后仍可安全处理`, async ({ page, workspace }, testInfo) => {
    const card = await seedConnectorCard(page, workspace, 'conflict-card', 180, 155);
    const { project: { id: sourceId } } = await workspace.state();
    await workspace.execute(page, { type: 'video.create', commandId: crypto.randomUUID(), projectId: sourceId, expected: null,
      payload: { id: 'conflict-video', url, pose: { x: 660, y: 175, width: 272, height: 172 } } });
    const cardPose = { rotation: '跟随来源' };
    const { projectId, packageSha256 } = await importExtendedVideoPackage(page, workspace.origin, sourceId,
      `导入${name}冲突`, testInfo.outputPath('rotation-extension.zip'),
      { videoPose: { rotation }, ...(type === 'canvas.move' ? { cardPose } : {}) });
    const read = async (): Promise<ProjectState> => (await page.request.get(`${workspace.origin}/api/mapping/projects/${projectId}`)).json();
    const initial = await read(), video = initial.videos![0]!, pose = video.item.pose;
    const winner = { x: pose.x + 15, y: pose.y, width: 340, height: 206.5 };
    const extension = { ...videoPoseExtension, rotation };
    expect(pose).toMatchObject(extension);
    const other = await page.context().newPage();
    await workspace.open(other);
    await page.bringToFront();
    const node = page.locator(`[data-id="${video.item.id}"]`);
    await node.getByRole('button', { name: '哔哩哔哩视频链接', exact: true }).click();
    if (type === 'canvas.move') {
      expect(initial.cards[0]!.item.pose).toMatchObject(cardPose);
      await page.locator(`[data-id="${card.item.id}"] article.thought-card`).click({ modifiers: ['Shift'] });
      await expect(page.locator('.react-flow__node.selected')).toHaveCount(2);
    }
    const handle = type === 'video.resize' ? node.getByRole('button', { name: '调整视频尺寸：右下', exact: true })
      : node.locator('.canvas-video-title');
    const box = (await handle.boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 18, y + 10, { steps: 3 });
    await workspace.execute(other, { type: 'video.resize', commandId: crypto.randomUUID(), projectId,
      expected: video.item.versionId, payload: { id: video.id, pose: winner } });
    const commands: string[] = [];
    page.on('request', request => {
      if (request.url().endsWith('/api/mapping/execute') && request.postDataJSON()?.type === type) commands.push(request.postDataJSON().commandId);
    });
    const rejected = page.waitForResponse(response => response.url().endsWith('/api/mapping/execute') &&
      response.request().postDataJSON()?.type === type);
    await page.mouse.move(x + 72, y + 36, { steps: 5 });
    await page.mouse.up();
    const response = await rejected;
    expect(response.status()).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'VERSION_CONFLICT' });
    const command = response.request().postDataJSON();
    const attempted = type === 'video.resize' ? command.payload.pose
      : command.payload.targets.find((target: { itemId: string }) => target.itemId === video.item.id);
    const panel = page.getByRole('region', { name: `${name}保存冲突` });
    async function compare() {
      const rows = panel.locator('tbody').getByRole('row');
      await expect(rows).toHaveCount(type === 'video.resize' ? 1 : 2);
      const videoRow = rows.filter({ hasText: '视频' });
      for (const [column, value] of [pose, attempted, winner].entries()) {
        const cell = videoRow.getByRole('cell').nth(column + 1);
        await expect(cell).toContainText(`${value.x}, ${value.y}`);
        if (type === 'video.resize') await expect(cell).toContainText(`${value.width} × ${value.height}`);
      }
    }
    await compare();
    const readDrafts = () => page.evaluate(() => Object.keys(localStorage)
      .filter(key => key.startsWith('forkwise:canvas-move-conflict:v1:')).map(key => JSON.parse(localStorage.getItem(key)!)));
    expect(await readDrafts()).toMatchObject([{ schema: 2, value: { command, targets: expect.arrayContaining([
      expect.objectContaining({ kind: 'video', itemId: video.item.id, pose }),
      ...(type === 'canvas.move' ? [expect.objectContaining({ kind: 'card', itemId: card.item.id, pose: initial.cards[0]!.item.pose })] : []),
    ]) } }]);
    const saved = await read();
    expect(saved.videos![0]!.item.pose).toEqual({ ...winner, ...extension, manualSize: true });
    expect(saved.cards).toEqual(initial.cards);
    await page.reload();
    const recovery = button(page, type === 'video.resize' ? '恢复视频缩放' : '恢复混合移动草稿');
    await expect(recovery).toBeVisible({ timeout: 3000 });
    await recovery.click();
    await compare();
    await panel.getByRole('button', { name: type === 'video.resize' ? '放弃本次视频缩放，保留已保存布局' : '放弃本次混合移动，保留已保存位置' }).click();
    await expect(panel).toHaveCount(0);
    expect(await readDrafts()).toEqual([]);
    expect(await read()).toEqual(saved);
    expect(commands).toEqual([command.commandId]);
    await other.close();
    console.log(JSON.stringify({ packageSha256, projectId, kind: type, rotation, status: response.status(), recoveredAndAbandoned: true }));
  });
}
