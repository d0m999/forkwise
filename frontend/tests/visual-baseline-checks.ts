import { expect, type Page } from '@playwright/test';

export async function settle(page: Page) {
  await page.mouse.move(0,0);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].filter(i => i.getClientRects().length).map(i => i.decode()));
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
}

// 分别消去两个 SVG 的圆点，观察顶栏区域和其下两排点的实际像素贡献。
// 不隐藏 SVG 底色或调整布局。恢复后逐像素核对，排除取样期间的其他重绘。
async function gridPaint(page: Page, width: number, height: number) {
  const shot = async () => (await page.screenshot({
    clip: { x: 0, y: 0, width, height: height + 48 }, caret: 'hide',
  })).toString('base64');
  const original = await shot();
  const without = async (selector: string) => {
    const hide = await page.addStyleTag({ content: selector + ' .react-flow__background pattern circle { fill-opacity: 0 !important }' });
    try { return await shot(); }
    finally { await hide.evaluate(e => e.parentNode!.removeChild(e)); }
  };
  const frames = [original, await without('.topbar-grid'), await without('#project-canvas'), await shot()];
  const [copy, canvas, restored] = await page.evaluate(async ({ frames, height }) => {
    const pixels = await Promise.all(frames.map(async frame => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(frame), c => c.charCodeAt(0))], { type: 'image/png' }));
      const surface = document.createElement('canvas');
      surface.width = image.width;
      surface.height = image.height;
      const ctx = surface.getContext('2d')!;
      ctx.drawImage(image,0,0);
      image.close();
      return new Uint32Array(ctx.getImageData(0,0,surface.width,surface.height).data.buffer);
    }));
    const initial = pixels[0]!;
    return pixels.slice(1).map(frame => {
      let top = 0, below = 0;
      for (let i = 0; i < frame.length; i++) {
        if (frame[i] === initial[i]) continue;
        if (i < height * innerWidth) top++;
        else below++;
      }
      return { top, below };
    });
  }, { frames, height });
  expect(restored).toEqual({ top: 0, below: 0 });
  return { copy: copy!, canvas: canvas!, restored };
}

export async function topbar(page: Page) {
  await settle(page);
  const layout = await page.evaluate(() => {
    const rect = (s: string) => document.querySelector(s)!.getBoundingClientRect().toJSON();
    const header = rect('.topbar'), left = rect('.workspace-projects'), search = rect('.project-search-trigger');
    const right = rect('.workspace-controls');
    const compact = !!document.querySelector('[data-compact-topbar]');
    const buttons = [...document.querySelectorAll('.topbar button')].map(e => e.getBoundingClientRect()).filter(r => r.width);
    const brand = rect('.workspace-brand');
    const midpoint = (x: number, y: number) => ({ x: Math.floor(x), y: Math.floor(y) });
    // 旧版紧凑顶栏在左组右侧用 padding 占位。悬浮版按实底边缘取样，项目和 Codex 共用右组。
    const gaps = compact && document.querySelector('.topbar-grid')
      ? [[rect('.project-create').right, search.x], [rect('.project-menu-trigger').right,rect('.chat-entry').left]]
      : [[left.right,search.x],[search.right,compact ? rect('.project-menu').left : right.x]];
    const probes = gaps.map(([start,end]) => midpoint((start!+end!)/2, search.y + search.height / 2));
    const pane = document.querySelector('.react-flow__pane')!;
    const points = [...probes, midpoint(brand.x + brand.width/2, brand.y + brand.height/2)].map(({x,y}) => {
      const hit = document.elementFromPoint(x,y)!;
      return { x,y, hit: hit.tagName + '.' + hit.getAttribute('class'), canvas: pane.contains(hit),
        button: buttons.some(r => x >= r.left && x < r.right && y >= r.top && y < r.bottom),
        brand: !!hit.closest('.workspace-brand') };
    });
    return { gaps, compact, header, brand, left, search, right, points, canvas: rect('#project-canvas'), pane: rect('.react-flow__pane'),
      overflow: document.body.scrollWidth - innerWidth };
  });
  expect(layout.gaps.every(([left,right]) => right! > left!)).toBe(true);
  expect(layout.points.map(p => p.button)).toEqual([false,false,true]);
  const grid = await gridPaint(page, layout.header.width, layout.header.height);
  const transform = () => page.locator('.react-flow__viewport').evaluate(node => {
    const m = new DOMMatrix(getComputedStyle(node).transform);
    return [m.e,m.f,m.a];
  });
  const drags = [];
  for (const {x,y} of layout.points) {
    const before = await transform();
    await page.mouse.move(x,y);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(x+24,y+12,{ steps: 4 });
    await page.mouse.up({ button: 'middle' });
    await settle(page);
    const after = await transform();
    drags.push({ before,after, dx: after[0]! - before[0]!, dy: after[1]! - before[1]! });
  }
  return { ...layout, grid, drags };
}

export function canvasFailures(actual: Awaited<ReturnType<typeof topbar>>) {
  const problems = [];
  if (actual.canvas.top !== 0 || actual.pane.top !== 0) problems.push('canvas-top');
  if (actual.grid.copy.top) problems.push('copied-grid');
  if (!actual.grid.canvas.top || !actual.grid.canvas.below) problems.push('canvas-grid');
  if (!actual.points.slice(0,2).every(p => p.canvas)) problems.push('gap-hit');
  if (!actual.drags.slice(0,2).every(d => d.dx === 24 && d.dy === 12 && d.after[2] === d.before[2])) problems.push('gap-pan');
  if (!actual.points[2]!.brand || actual.drags[2]!.dx || actual.drags[2]!.dy) problems.push('control');
  if (actual.overflow) problems.push('overflow');
  return problems;
}

export const pages = {
  appearance: ['外观','Appearance'], keys: ['快捷键','Keyboard shortcuts'], writing: ['写字板','Writing board'],
  canvas: ['画布与操作','Canvas and controls'], styles: ['新建样式','Creation styles'],
  backup: ['备份与恢复','Backup and restore'], privacy: ['AI 与隐私说明','AI and privacy'],
};

export async function settings(page: Page, reference = false) {
  await settle(page);
  return page.evaluate(({ reference, pages }) => {
    const root = document.querySelector(reference ? '.fw-window' : '.workspace-settings')!;
    const main = root.querySelector(reference ? '.fw-main' : 'article')!;
    const style = getComputedStyle(main);
    const buttons = [...root.querySelectorAll<HTMLElement>(reference ? '.fw-nav [data-page]' : 'nav button')];
    const ids = buttons.map(b => reference ? b.dataset.page! :
      Object.entries(pages).find(([,labels]) => labels.includes(b.innerText.trim()))?.[0] ?? b.innerText);
    const sections = buttons.map(b => {
      if (!reference) return b.closest('section')?.querySelector('h3')?.textContent ?? '';
      let previous = b.previousElementSibling;
      while (previous && !previous.matches('.fw-cap')) previous = previous.previousElementSibling;
      return previous?.textContent ?? '';
    });
    const boxes = buttons.map(b => b.getBoundingClientRect());
    const rows = [...main.querySelectorAll(reference ? '.fw-line' :
      ':scope > :is([data-setting=mode],[data-setting=interfaceLanguage],[data-setting=reduceMotion],[data-setting=tooltips])')];
    const previews = [...main.querySelectorAll(reference ? '.fw-skin' : '.theme-options [data-skin]')];
    const selected = ids[buttons.findIndex(b => b.matches('[aria-current=page]'))];
    const resets = [...main.querySelectorAll<HTMLElement>(reference ? '[data-do=reset]' : '.page-reset > button')]
      .filter(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getBoundingClientRect().width > 0);
    const title = main.querySelector('#reset-title')?.textContent?.split(' · ').at(-1);
    const resetTarget = reference ? (resets.length ? selected : null) :
      Object.entries(pages).find(([,labels]) => labels.includes(title!))?.[0] ?? null;
    return {
      ids, sections, selected, reset: resets.length, resetTarget,
      heights: boxes.map(b => b.height), gaps: boxes.slice(1).map((b,i) => b.y-boxes[i]!.bottom),
      padding: [style.paddingTop,style.paddingRight,style.paddingBottom,style.paddingLeft].map(s => parseFloat(s)),
      line: parseFloat(style.lineHeight), rows: rows.map(r => r.getBoundingClientRect().height),
      ratios: previews.map(p => { const b = p.getBoundingClientRect(); return b.width/b.height; }),
    };
  }, {reference,pages});
}

type Settings = Awaited<ReturnType<typeof settings>>;
export function settingsFailures(actual: Settings, language: number) {
  const problems: string[] = [];
  const match = (field: keyof Settings, expected: unknown) => {
    if (JSON.stringify(actual[field]) !== JSON.stringify(expected)) problems.push(field);
  };
  const editor = language ? 'Editor' : '编辑器', workspace = language ? 'Workspace' : '工作台';
  match('ids',Object.keys(pages));
  match('sections',['','',editor,editor,editor,workspace,workspace]);
  const resettable = ['appearance','writing','canvas','styles'].includes(actual.selected!);
  match('reset',Number(resettable));
  match('resetTarget',resettable ? actual.selected : null);
  // R11 外观页，1440×900，zh-CN，DPR 1。其他语言和页只共用分类、分组与重置规则。
  if (actual.selected === 'appearance' && !language) {
    match('heights',Array(7).fill(37));
    match('gaps',[3,44,3,3,44,3]);
    match('padding',[23,32,16,32]);
    match('line',21);
    match('rows',[60,58,58,67]);
    // 有窗 DPR 1 的三列分配与无窗报告最多相差 1/128 CSS px。此处只取有窗实测。
    match('ratios',[182.328125,182.3359375,182.328125].map(w => w/139.9609375));
  }
  return problems;
}

// 单独的离线原稿页面，不在工作台注入设置页或覆盖业务状态。
export async function calibrateSettings(page: Page) {
  const original = await settings(page,true);
  expect(settingsFailures(original,0)).toEqual([]);
  const first = page.locator('.fw-nav button').first();
  await first.evaluate(e => e.before(e.nextElementSibling!));
  const swapped = await settings(page,true);
  expect(settingsFailures(swapped,0)).toEqual(['ids']);
  await first.evaluate(e => e.before(e.nextElementSibling!));
  const compress = await page.addStyleTag({content: '.fw-main {line-height:16px !important} .fw-line {padding-block:2px !important;min-height:30px !important}'});
  const compressed = await settings(page,true);
  expect(compressed.padding[3]).toBeGreaterThan(0);
  expect(compressed.line).toBeGreaterThan(14);
  expect(settingsFailures(compressed,0)).toEqual(['line','rows']);
  await compress.evaluate(e => e.parentNode!.removeChild(e));
  const reset = page.locator('.fw-main [data-do=reset]');
  await reset.evaluate(e => e.remove());
  const wrongReset = await settings(page,true);
  expect(settingsFailures(wrongReset,0)).toEqual(['reset','resetTarget']);
  return { original, swapped, compressed, wrongReset };
}
