import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { platform, release, arch } from 'node:os';
import { expect, test } from './writing-board-fixture';
import { topbar, canvasFailures, settle, pages, settings, settingsFailures, calibrateSettings } from './visual-baseline-checks';
import { study } from './visual-baseline-study';

test.use({ workspaceStartsEmpty: true, codexStreamingFixture: true });

const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
function read(path: string, expected?: string) {
  expect(lstatSync(path).isFile()).toBe(true);
  const bytes = readFileSync(path);
  if (expected) expect(sha(bytes)).toBe(expected);
  return bytes.toString();
}

test('G03/G04 正式改造前基线与独立校准', async ({ page, workspace, browser }, info) => {
  const output = (name: string, value: object) => writeFileSync(info.outputPath(name + '.json'), JSON.stringify(value, null, 2));
  const network: string[] = [];
  page.on('requestfailed', request => network.push(new URL(request.url()).pathname + ' ' + request.failure()?.errorText));
  page.on('response', response => { if (response.status() >= 400) network.push(new URL(response.url()).pathname + ' ' + response.status()); });
  const external: string[] = [];
  await page.route(/^https?:/, route => {
    const url = new URL(route.request().url());
    if (url.origin === workspace.origin) return route.continue();
    external.push(url.hostname);
    return route.abort();
  });
  const root = process.env.FW_REFERENCE!;
  const reference = JSON.parse(read(join(root, 'report.json'), 'a34aa0f86379007dde63ad7c8fe95fb197a2730869ec8945da5d158679efbf51'));
  const build = JSON.parse(read('../backend/dist/workspace/build-info.json'));
  expect(build.version).toBe('0.1.0 (6d221e42c7d4)');
  expect(reference.status).toBe('REPEATED');
  const source = (id: string) => {
    const ref = reference.references.find((r: {id: string}) => r.id === id);
    return read(join(reference.command[3], ref.file), ref.sha256);
  };
  const used = ['R01-float', 'R13-clean', 'R21-light', 'R25-blank', 'R25-first',
    ...['appearance','keys','writing','canvas','styles','backup','privacy'].map(key => 'R11-' + key)];
  for (const key of used) for (const [file, hash] of Object.entries(reference.scenes[key].hashes)) {
    const path = join(root, file);
    expect(lstatSync(path).isFile()).toBe(true);
    expect(sha(readFileSync(path))).toBe(hash);
  }
  // 只提取已核验的合成文案，不在正式 App 执行原稿脚本。
  const content = await page.evaluate(([canvas, writing, chat]) => {
    const html = (text: string) => new DOMParser().parseFromString(text, 'text/html');
    const conversation = html(chat!);
    return {
      branch: [...html(canvas!).querySelectorAll('.fc-note')].slice(0,7).map(el => ({
        title: el.querySelector('h3')!.textContent!, text: el.querySelector('p')?.textContent ?? '',
        tags: [...el.querySelectorAll('.fc-tags span')].map(t => t.textContent!),
      })),
      blocks: [...html(writing!).querySelectorAll('.wn-body :is(p,summary,label)')].map((el,i) => ({
        id: 'block-' + i, text: el.textContent!.trim(), ...(el.matches('summary') ? { type: 'heading', level: 2 }
          : el.matches('label') ? { type: 'listItem', listType: 'todo', checked: false } : { type: 'text' }),
      })),
      questions: [...conversation.querySelectorAll('.cc-q p')].map(q => [...q.childNodes].map(n => n.nodeType === 3 ? n.textContent! : Number((n as HTMLElement).dataset.card))),
      answers: [...conversation.querySelectorAll('.cc-a')].map(el => [...el.querySelectorAll('p')].map(p => p.textContent).join('\n\n')),
    };
  }, [source('R01'),source('R13'),source('R21')]);
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
  const logo = await page.locator('.workspace-brand img').evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    return [image.naturalWidth,image.naturalHeight];
  });
  expect(Math.min(...logo)).toBeGreaterThan(0);
  output('inputs', { content, logo, root, used, os: [platform(),release(),arch()], browser: browser.version(),
    node: process.version, build,
    fixture: sha(readFileSync('../backend/tests/fixtures/codex-app-server.ts')),
    locale: info.project.use.locale, reducedMotion: await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches) });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const dialog = page.locator('.workspace-settings');
  const open = async (name: string) => {
    const brand = button('项目导航');
    if (await brand.getAttribute('aria-expanded') !== 'true') await brand.press('Enter');
    await page.locator('#project-navigation').getByRole('button', { name, exact: true }).press('Enter');
    await expect(dialog.locator('header > button')).toBeFocused();
  };
  const capture = async (id: string, detail: string, parts: string) => {
    await settle(page);
    const measure = () => page.evaluate(parts => {
      const sample = (e: Element) => {
        const style = getComputedStyle(e);
        const { x,y,width,height } = e.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(e);
        const lines = new Set([...range.getClientRects()].filter(r => r.top >= y && r.bottom <= y+height).map(r => r.top));
        return { class: e.getAttribute('class'), x,y,width,height, lines: lines.size,
          scroll: [e.scrollLeft,e.scrollTop], font: style.fontFamily, size: style.fontSize, weight: style.fontWeight,
          line: style.lineHeight, padding: style.padding, gap: style.gap, border: style.border, radius: style.borderRadius,
          color: style.color, background: style.backgroundColor, shadow: style.boxShadow, z: style.zIndex };
      };
      const all = (selector: string) => [...document.querySelectorAll(selector)].filter(e => {
        const r = e.getBoundingClientRect();
        return r.width && r.height && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
      }).map(sample);
      return { viewport: [innerWidth,innerHeight], dpr: devicePixelRatio, scale: visualViewport!.scale,
        theme: document.documentElement.dataset.theme, scheme: document.documentElement.dataset.colorScheme,
        mode: document.querySelector('[data-mode][aria-pressed=true]')?.getAttribute('data-mode'),
        lang: document.documentElement.lang, focus: document.activeElement!.tagName + '.' + document.activeElement!.className,
        focused: document.hasFocus(), scroll: [scrollX,scrollY], selection: all('.react-flow__node.selected'),
        transform: document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform,
        panels: all('#project-canvas,.body-editor,#agent-chat,.workspace-settings,.workspace-settings article'),
        cards: all('.thought-card'), parts: all(parts) };
    }, parts);
    const state = await measure();
    expect(state.parts.length).toBeGreaterThan(0);
    expect(state.focused).toBe(true);
    expect(state.dpr).toBe(1);
    expect(state.scale).toBe(1);
    expect(state.theme).toBe('apricot');
    expect(state.scheme).toBe('light');
    const b = (await page.locator(detail).first().boundingBox())!;
    const x = Math.floor(b.x), y = Math.floor(b.y);
    const clip = { x,y, width: Math.ceil(b.x+b.width)-x, height: Math.ceil(b.y+b.height)-y };
    const shot = () => page.screenshot({ caret: 'hide' });
    let screen = await shot();
    const frameHashes = [sha(screen)];
    if (id === 'R11-styles') {
      // 工具预览与底层画布可能分帧合成。只取连续两帧完全一致的画面，记录所有尝试。
      await expect.poll(async () => {
        await settle(page);
        const next = await shot();
        frameHashes.push(sha(next));
        const stable = screen.equals(next);
        screen = next;
        return stable;
      }).toBe(true);
    }
    expect(await measure()).toEqual(state);
    writeFileSync(info.outputPath(id + '-screen.png'),screen);
    const crop = Buffer.from(await page.evaluate(async ({ clip, bytes }) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(bytes), c => c.charCodeAt(0))], { type: 'image/png' }));
      const surface = document.createElement('canvas');
      surface.width = clip.width;
      surface.height = clip.height;
      surface.getContext('2d')!.drawImage(bitmap,-clip.x,-clip.y);
      bitmap.close();
      return surface.toDataURL().split(',')[1]!;
    }, {clip,bytes:screen.toString('base64')}), 'base64');
    writeFileSync(info.outputPath(id + '-detail.png'),crop);
    output(id, { ...state, clip, frameHashes, screen: sha(screen), detail: sha(crop) });
  };
  await open('备份与恢复');
  await expect(button('立即备份')).toBeVisible();
  await expect(button('立即备份')).toBeEnabled();
  await expect(dialog).not.toContainText('找不到 age');
  await capture('R25-blank', '.workspace-settings article', '.workspace-settings article button');
  await page.keyboard.press('Escape');
  if (await page.locator('#project-navigation').isVisible()) await page.keyboard.press('Escape');
  const data = await study(page, workspace, content.branch);
  output('study', { cards: data.cards.map(c => [c.id,c.title,c.item.pose]), edges: data.edges });

  // card.layout 已写回 SQLite 时，前端可能仍显示创建时的默认高度。
  const branch = content.branch.map((_,i) => data.cards.find(c => c.id === 'card-' + i)!.item);
  for (const width of [1440,850]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 400 });
    await expect.poll(() => page.evaluate(ids => {
      const canvas = document.querySelector('#project-canvas')!.getBoundingClientRect();
      return ids.map(id => {
        const node = document.querySelector('.react-flow__node[data-id="' + CSS.escape(id) + '"] .thought-card');
        if (!node) return null;
        const r = node.getBoundingClientRect();
        return [r.x-canvas.x,r.y-canvas.y,r.width,r.height];
      });
    }, branch.map(item => item.id))).toEqual(branch.map(({ pose }) => [pose.x,pose.y,pose.width,pose.height]));
    await capture('R01-' + width,'.topbar','.workspace-brand,.project-search-trigger,.workspace-controls,.title-button,.preview,.card-heading,.card-visible-tags > *,.topbar-grid,.canvas-tool-button svg');
    const old = await topbar(page);
    output('old-' + width,old);
    expect(old.drags[0]!.before).toEqual([0,0,1]);
    expect(old.grid.canvas.below).toBeGreaterThan(0);
    expect(old.grid.canvas.top).toBe(0);
    expect(old.canvas.y).toBe(width === 1440 ? 64 : 104);
    expect(old.header.height).toBe(old.canvas.y);
    expect(canvasFailures(old)).toEqual(['canvas-top','copied-grid','canvas-grid','gap-hit','gap-pan']);
    const float = await page.addStyleTag({ content: `
      #project-canvas { top: 0 !important }
      .workspace .topbar { background: transparent !important; pointer-events: none !important }
      [data-compact-topbar] #project-canvas > .connector-style-panel { top: calc(var(--workspace-topbar-height) + var(--search-input-inset)) !important }
      .topbar .topbar-grid { display: none }
      .topbar button { pointer-events: auto }
    ` });
    const good = await topbar(page);
    output('floating-' + width, good);
    expect(canvasFailures(good)).toEqual([]);
    // 可见点阵、布局、画布和缩放完全保留，只让透明顶栏截走指针。
    const block = await page.addStyleTag({ content: '.workspace .topbar { pointer-events:auto !important }' });
    const fake = await topbar(page);
    output('decoration-' + width, fake);
    expect(fake.points.map(p => [p.x,p.y])).toEqual(good.points.map(p => [p.x,p.y]));
    expect(fake.canvas).toEqual(good.canvas);
    expect(canvasFailures(fake)).toEqual(['gap-hit','gap-pan']);
    await block.evaluate(e => e.parentNode!.removeChild(e));
    // 独立反例：恢复旧顶栏复制的点阵。它不截走鼠标，真实画布仍延伸至顶。
    const copy = await page.addStyleTag({ content: '.topbar .topbar-grid { display: block }' });
    await page.screenshot({ path: info.outputPath('copied-grid-' + width + '.png'), clip: {
      x: 0, y: 0, width, height: old.header.height + 48,
    } });
    const doubled = await topbar(page);
    output('copied-grid-' + width, doubled);
    expect(doubled.points).toEqual(good.points);
    expect(doubled.canvas).toEqual(good.canvas);
    expect(canvasFailures(doubled)).toEqual(['copied-grid']);
    await copy.evaluate(e => e.parentNode!.removeChild(e));
    await float.evaluate(e => e.parentNode!.removeChild(e));
    await page.waitForLoadState('networkidle');
    await page.reload();
    await page.locator('.thought-card').first().waitFor();
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await open('设置');
  for (const language of [0,1]) {
    for (const [id,labels] of Object.entries(pages)) {
      const label = labels[language]!;
      await dialog.locator('nav').getByRole('button', { name: label, exact: true }).click();
      await expect(dialog.getByRole('article')).toHaveAccessibleName(label);
      if (id === 'backup') await expect(dialog.getByRole('button',{ name: language ? 'Back up now' : '立即备份' })).toBeVisible();
      const actual = await settings(page);
      const failures = settingsFailures(actual, language);
      output('old-' + id + language, { actual, failures });
      expect(actual.selected).toBe(id);
      expect(failures).toEqual(language === 0 && id === 'appearance'
        ? ['ids','sections','heights','gaps','padding','line','rows','ratios'] : ['ids','sections']);
      if (language === 0) {
        if (id === 'backup') {
          await expect(button('立即备份')).toBeEnabled();
          await expect(dialog).toContainText('2 项研究');
          await expect(dialog).toContainText('暂无成功备份记录');
          await capture('R25-first','.workspace-settings article','.workspace-settings article button');
        }
        const parts = '.workspace-settings :is(nav button,article > *,article button,article select)';
        await capture('R11-' + id, '.workspace-settings', parts);
        if (id === 'appearance') {
          const mode = dialog.locator('[data-mode][aria-pressed=true]');
          const initial = await mode.getAttribute('data-mode');
          await dialog.locator('[data-mode=system]').click();
          await expect(mode).toHaveAttribute('data-mode','system');
          await capture('R11-system','.workspace-settings',parts);
          await dialog.locator('[data-mode=' + initial + ']').click();
          await expect(mode).toHaveAttribute('data-mode',initial!);
        }
      }
    }
    await dialog.locator('nav').getByRole('button', { name: pages.appearance[language]!, exact:true }).click();
    await dialog.getByRole('button', { name: language ? '简体中文' : 'English' }).click();
    await expect(dialog.locator('#settings-page')).toHaveText(pages.appearance[1-language]!);
  }
  const resetTitle = dialog.locator('#reset-title');
  const originalTitle = await resetTitle.textContent();
  await resetTitle.evaluate(e => { e.textContent = '恢复本页默认值 · 写字板'; });
  const wrongTarget = await settings(page);
  const wrongFailures = settingsFailures(wrongTarget,0);
  output('wrong-target',{wrongTarget,wrongFailures});
  expect(wrongFailures).toEqual(['ids','sections','resetTarget','heights','gaps','padding','line','rows','ratios']);
  await resetTitle.evaluate((e,t) => { e.textContent = t; },originalTitle);
  await page.keyboard.press('Escape');

  if (await page.locator('#project-navigation').isVisible()) await page.keyboard.press('Escape');
  const card = (i: number) => data.cards.find(c => c.id === 'card-' + i)!;
  await data.execute('body.edit', { id: card(0).id, blocks: content.blocks },card(0).body.versionId);
  await page.waitForLoadState('networkidle');
  await page.reload();
  await button(card(0).title).click();
  await button('切换到写字板').click();
  await expect(page.getByText(content.blocks[0]!.text, {exact:true}).first()).toBeVisible();
  await expect(page.locator('.board-scroll')).toHaveJSProperty('scrollTop',0);
  await capture('R13-clean','.board-document','.body-editor :is(h1,h2,h3,[contenteditable=true],button,.board-scroll,.board-document,[data-kind])');
  await button('切换到画布').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);
  // R13 的正文与 R01/R21 卡面文案不同。用同一正式接口恢复分支的短文。
  const current = (await workspace.state()).cards.find(c => c.id === card(0).id)!;
  await data.execute('body.edit',{ id: current.id, blocks: card(0).body.blocks },current.body.versionId);
  await page.reload();
  await expect(page.locator('.thought-card').filter({ hasText: content.branch[0]!.text })).toBeVisible();
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);

  // 与 workspace-chat-layout.spec.ts 共用合成历史策略。只读，不启动原生回合。
  const { projectId } = data;
  const row = { projectId, id: 'synthetic-visual', threadId: null, model: null };
  const sourceCard = (i: number) => ({ cardId: card(i).id, title: card(i).title,
    reference: 'forkwise:card/' + projectId + '/' + card(i).id });
  const messages = content.questions.flatMap((parts,i) => [
    { id: 'q' + i, role: 'user', text: parts.map(p => typeof p === 'number' ? card(p).title : p).join(''),
      questionParts: parts.map(p => typeof p === 'number' ? { ...sourceCard(p), kind: 'card', projectId } : p) },
    { id: 'a' + i, role: 'assistant', text: content.answers[i],
      sources: i ? [] : [1,2].map(j => ({ ...sourceCard(j), version: card(j).versionId, part: 'title' })) },
  ]);
  const requests: string[] = [];
  await page.route(workspace.origin + '/api/agent-chat/**', route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    requests.push(req.method() + ' ' + path);
    if (req.method() !== 'GET') return route.abort();
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { workspaceDirectory: '/synthetic', conversations: [row] } });
    if (path.endsWith('/' + row.id)) return route.fulfill({ json: { ...row, busy: false, messages } });
    return route.abort();
  });
  await button('Codex 对话').click();
  await expect(page.locator('.agent-chat-message')).toHaveCount(4);
  const draft = page.getByRole('textbox', { name: '消息' });
  await expect(draft).toHaveText('');
  await capture('R21-light','#agent-chat','.agent-chat-message,#agent-chat [role=textbox]');
  await draft.fill('对照两季的产量');
  await expect(draft).toBeFocused();
  await capture('R21-draft','#agent-chat','.agent-chat-message,#agent-chat [role=textbox]');
  output('network',{ network, external, requests, draft: await draft.innerText(), sources: messages[1]!.sources });
  expect(requests).toContain('GET /api/agent-chat/conversations/' + row.id);
  expect(network.filter(event => !event.endsWith(' net::ERR_ABORTED'))).toEqual([]);
  expect(external).toEqual([]);
  expect(requests.every(r => r.startsWith('GET '))).toBe(true);
  const referencePage = await browser.newPage(reference.options);
  try {
    const css = read(join(reference.command[4], 'visualize.css'),reference.resources.css);
    const lucide = read(reference.command[5],reference.resources.lucide);
    const host = read(join(reference.command[4], 'visualize.html'),reference.resources.host);
    const widgets = host.slice(host.indexOf('<script id="codex-visualization-tabs">'),host.indexOf('<script id="codex-visualization-lucide"'));
    await referencePage.setContent(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>${css}</style>
      <body><script>${lucide}</script>${source('R11')}${widgets}<script>lucide.createIcons({attrs:{width:16,height:16}})</script>`);
    await referencePage.locator('.fw-nav [data-page=appearance]').click();
    output('R11-calibration', await calibrateSettings(referencePage));
  } finally { await referencePage.close(); }
});
