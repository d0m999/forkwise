import { appendFileSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { createCanvas, loadImage } from '../../backend/node_modules/@napi-rs/canvas/index.js';
import type { ElementHandle, Page, TestInfo } from '@playwright/test';
import { expect, test } from './writing-board-fixture';
import { pages } from './visual-baseline-checks';
import { sha } from './visual-appearance-checks';
import { twoFrameGif } from './image-reading-fixtures';
import { study } from './visual-baseline-study';

test.use({ workspaceStartsEmpty: true, codexStreamingFixture: true });

async function record(page: Page, info: TestInfo, id: string, selector: string, pan?: ElementHandle<Element>) {
  const detail = page.locator(selector).first();
  const frame = await detail.evaluate(async root => {
    await document.fonts.ready;
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    const measure = (node: Element) => {
      const { x,y,width,height } = node.getBoundingClientRect();
      const css = getComputedStyle(node);
      const points = [[width/2,height/2],[3,height/2],[width-3,height/2],[width/2,3],[width/2,height-3]];
      const visible = node.checkVisibility({ opacityProperty:true, visibilityProperty:true });
      const inert = !!node.closest('[inert]'), hidden = !!node.closest('[aria-hidden=true]');
      const clip = [];
      for (let parent=node.parentElement;parent;parent=parent.parentElement) {
        const style = getComputedStyle(parent);
        if (style.overflow === 'visible') continue;
        const { left,right,top,bottom } = parent.getBoundingClientRect();
        clip.push({ name:parent.className, overflow:style.overflow, left,right,top,bottom,
          dx:parent.scrollWidth-parent.clientWidth, dy:parent.scrollHeight-parent.clientHeight });
      }
      const inView = x+width > Math.max(0,...clip.map(r=>r.left)) && y+height > Math.max(0,...clip.map(r=>r.top))
        && x < Math.min(innerWidth,...clip.map(r=>r.right)) && y < Math.min(innerHeight,...clip.map(r=>r.bottom));
      const target = document.elementFromPoint(x+width/2,y+height/2);
      const clipped = clip.filter(r=>x<r.left || y<r.top || x+width>r.right || y+height>r.bottom);
      return {
        visible, inert, hidden, inView, clipped,
        hitTarget:target && [target.tagName,target.getAttribute('class'),target.closest('button')?.ariaLabel],
        tag: node.tagName, class: node.getAttribute('class'), label: node.ariaLabel, title: node.getAttribute('title'),
        text: node.tagName === 'SELECT' ? (node as HTMLSelectElement).selectedOptions[0]?.text : node.textContent?.trim().slice(0,80),
        x,y,width,height, scroll:[node.scrollLeft,node.scrollTop,node.scrollWidth,node.scrollHeight],
        hits:points.map(([dx,dy]) => node.contains(document.elementFromPoint(x+dx!,y+dy!))),
        pressed:node.ariaPressed, checked:node.ariaChecked, description:node.ariaDescription,
        disabled:node.matches(':disabled,[aria-disabled=true]'), focus:node.matches(':focus-visible'),
        hover:node.matches(':hover'), active:node.matches(':active'), color:css.color, background:css.backgroundColor,
        font:css.font, weight:css.fontWeight, line:css.lineHeight, size:css.fontSize, padding:css.padding, gap:css.gap,
        radius:css.borderRadius, border:css.border, shadow:css.boxShadow, outline:css.outline, z:css.zIndex,
      };
    };
    const list = (query: string, scope: Element = document.documentElement) =>
      [...scope.querySelectorAll(query)].filter(el => el.checkVisibility()).map(measure);
    const html = document.documentElement;
    return {
      viewport:[innerWidth,innerHeight], dpr:devicePixelRatio, scale:visualViewport!.scale,
      pointer:matchMedia('(pointer: coarse)').matches ? 'coarse' : 'fine',
      lang:html.lang, theme:html.dataset.theme, scheme:html.dataset.colorScheme, tips:!html.hasAttribute('data-hide-tooltips'),
      focused:document.hasFocus(), focus:document.activeElement && measure(document.activeElement),
      transform:document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform,
      panels:list('#project-canvas,.body-editor,.workspace-settings,.workspace-settings article,.board-scroll,.topbar'),
      parts:list('button,svg,select,input:not([type=hidden]),summary,a,h2,h3,h4,.preview,.project-tag,[role=alert],[role=status],.canvas-quick-tools,.canvas-tool-dock,.canvas-zoom-tools,.board-document',root),
      cards:list('.thought-card').filter(c => c.x+c.width>0 && c.y+c.height>0 && c.x<innerWidth && c.y<innerHeight),
      detail:measure(root),
    };
  });
  expect([frame.focused, frame.dpr, frame.scale]).toEqual([true,1,1]);
  expect(id.startsWith([frame.viewport.join('x'),frame.lang,frame.theme,frame.scheme,''].join('-'))).toBe(true);
  const { x,y,width,height } = frame.detail;
  const left = Math.max(0,Math.floor(x)), top = Math.max(0,Math.floor(y));
  const clip = { x:left,y:top,width:Math.min(frame.viewport[0]!,Math.ceil(x+width))-left,
    height:Math.min(frame.viewport[1]!,Math.ceil(y+height))-top };
  expect(Math.min(clip.width,clip.height),id).toBeGreaterThan(0);
  const path = info.outputPath(id+'.png');
  let full: Buffer;
  if (pan) {
    // 有窗 Chromium 的裁剪截图可能重置指针，只读取当前视口，再从原图裁出工具栏。
    const active = id.endsWith('-down');
    const checkPan = async () => {
      expect(await pan.evaluate(button => {
        const { x,y,width,height } = button.getBoundingClientRect();
        const center = document.elementFromPoint(x+width/2,y+height/2);
        return { hover:button.matches(':hover'), active:button.matches(':active'), hit:button.contains(center) };
      }),id).toEqual({ hover:true, active, hit:true });
    };
    const log = process.env.FORKWISE_ISSUE10_RESOURCE_LOG;
    const sessionId = crypto.randomUUID();
    const resource = (event:string) => {
      if (log) appendFileSync(log,JSON.stringify({ at:new Date().toISOString(), fixturePID:process.pid, event, sessionId })+'\n');
    };
    const session = await page.context().newCDPSession(page);
    try {
      resource('cdp-session-open');
      await checkPan();
      const { data } = await session.send('Page.captureScreenshot',{ format:'png', fromSurface:true, captureBeyondViewport:false });
      await checkPan();
      full = Buffer.from(data,'base64');
      writeFileSync(path,full);
    } finally {
      await session.detach();
      resource('cdp-session-detached');
    }
  } else full = await page.screenshot({ caret:'hide', path });
  const image = await loadImage(full);
  expect([image.width,image.height],id+' 原图像素尺寸与视口不一致').toEqual(frame.viewport);
  const canvas = createCanvas(clip.width,clip.height);
  canvas.getContext('2d').drawImage(image,-clip.x,-clip.y);
  const crop = canvas.toBuffer('image/png');
  writeFileSync(info.outputPath(id+'-crop.png'),crop);
  const accessibility = await detail.ariaSnapshot();
  appendFileSync(info.outputPath('frames.jsonl'), JSON.stringify({id,selector,accessibility,clip,full:sha(full),crop:sha(crop),...frame})+'\n');
}

test('A03/A04 语言、提示、键盘与反馈状态', async ({ page, workspace, browser }, info) => {
  const input = process.env.FW_STUDY!;
  expect(lstatSync(input).isFile()).toBe(true);
  const bytes = readFileSync(input);
  expect(sha(bytes)).toBe('8ce013c57832d2fc30e6026b2d4aa81b7e66d173c889cbb6766f4e803007baba');
  const external: string[] = [];
  const failures: string[] = [];
  await page.route(/^https?:/, route => {
    const url = new URL(route.request().url());
    if (url.origin === workspace.origin) return route.continue();
    external.push(url.hostname);
    return route.abort();
  });
  const { content } = JSON.parse(bytes.toString());
  const { execute,cards } = await study(page,workspace,content.branch);
  const first = cards.find(c => c.id === 'card-0')!;
  await execute('asset.save',{id:'animation',name:'motion.gif',mime:'image/gif',base64:twoFrameGif().toString('base64')});
  await execute('body.edit',{id:first.id,requiredAssetIds:['animation'],blocks:[...content.blocks,
    {id:'motion',type:'image',assetId:'animation',name:'motion.gif',mime:'image/gif',naturalWidth:80,naturalHeight:60},
  ]},first.body.versionId);
  await execute('text.create',{id:'weight',content:{runs:[{text:'Alpha',bold:true},{text:' Beta'}],
    fontSize:18,lineHeight:1.5,align:'left',widthMode:'fixed',width:160},pose:{x:36,y:62,width:160,height:27}});
  await page.reload();
  await expect(page.locator('.canvas-text-content')).toBeVisible();
  const html = page.locator('html');
  const logo = page.locator('.workspace-brand');
  const nav = page.locator('#project-navigation');
  const dialog = page.locator('dialog.workspace-settings');
  const escape = () => page.keyboard.press('Escape');
  const open = async (name: RegExp) => {
    if (await logo.getAttribute('aria-expanded') !== 'true') await logo.click();
    await nav.getByRole('button',{name}).press('Enter');
  };
  const closeMenu = async () => {
    if (await dialog.isVisible()) await escape();
    if (await nav.isVisible()) await escape();
    await expect(nav).toBeHidden();
  };
  const mode = process.env.FW_FEEDBACK;
  const sizes = [[320,568],[390,844],[800,800],[1024,768],[1440,900],[850,400]];
  const limits = [655,700,800,850,960].flatMap(w => [w-1,w,w+1].map(width => [width,768]));
  const windows = mode === 'smoke' ? [[320,568],[850,400],[1440,900]] : mode === 'limits' ? limits : sizes;
  const pointer = process.env.FW_POINTER === 'coarse' ? 'coarse' : 'fine';
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(pointer === 'coarse');
  writeFileSync(info.outputPath('inputs.json'), JSON.stringify({ mode,windows,pointer,browser:browser.version(),
    study:sha(bytes),build:JSON.parse(readFileSync('../backend/dist/workspace/build-info.json','utf8')) }));
  for (const [width,height] of windows) for (const lang of ['zh-CN','en']) {
    const en = lang === 'en';
    if (mode === 'limits' && !en) continue;
    const themes = mode === 'smoke' || mode === 'limits' ? ['pine'] : ['apricot','mist','pine'];
    for (const theme of themes) for (const scheme of mode === 'smoke' || mode === 'limits' ? ['dark'] : ['light','dark']) {
      const id = [width+'x'+height,lang,theme,scheme].join('-');
      const capture = (scene:string,selector:string,pan?:ElementHandle<Element>) => record(page,info,id+'-'+scene,selector,pan);
      console.log(id);
      await page.setViewportSize({width:width!,height:height!});
      await open(/^(偏好设置|Preferences)$/);
      await dialog.locator('[data-skin='+theme+']').click();
      await dialog.locator('[data-mode='+scheme+']').click();
      await dialog.locator('button[lang="'+lang+'"]').click();
      const tips = dialog.locator('[data-setting=tooltips]');
      if (await tips.getAttribute('aria-checked') !== 'true') await tips.click();
      await closeMenu();
      const dock = page.locator('.canvas-tool-dock');
      const move = dock.locator('[data-mode-tool]').last();
      await page.mouse.move(0,0);
      await capture('canvas','.canvas-dock-stack');
      const zoom = page.locator('.canvas-zoom-tools');
      const plus = zoom.locator('.react-flow__controls-zoomin');
      await expect(plus).toHaveAccessibleName(en ? 'Zoom in' : '放大');
      await expect(plus).toHaveAttribute('title',en ? 'Zoom in' : '放大');
      await plus.press('Tab');
      await page.keyboard.press('Shift+Tab');
      await expect(plus).toBeFocused();
      await capture('zoom','.canvas-zoom-tools');
      if (pointer === 'fine') {
        const pan = await move.elementHandle();
        if (!pan) throw new Error(id+" 缺少移动工具");
        try {
          await move.hover();
          await capture('hover','.canvas-tool-dock',pan);
          await page.mouse.down();
          try { await capture('down','.canvas-tool-dock',pan); } finally { await page.mouse.up(); }
        } finally { await pan.dispose(); }
      } else await move.tap();
      await expect(move).toHaveAttribute('aria-pressed','true');
      await page.mouse.move(0,0);
      await move.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await expect(move).toBeFocused();
      await capture('keyboard','.canvas-tool-dock');
      await dock.locator('[data-mode-tool]').first().press('Enter');
      await open(/^(专注模式|Focus mode)$/);
      const exit = page.locator('.canvas-focus-exit');
      await expect(exit).toBeFocused();
      await capture('focus','.canvas-focus-exit');
      await exit.press('Enter');
      await expect(logo).toBeFocused();
      await capture('returned','.topbar');
      const actions = page.locator('.workspace-actions');
      if (await actions.evaluate(e => e.clientWidth===0)) failures.push(id+' collapsed actions');
      await actions.locator('.topbar-copy-reference').scrollIntoViewIfNeeded();
      await capture('actions','.topbar');
      await actions.locator('.topbar-reference').scrollIntoViewIfNeeded();
      await open(/^(语言|Language)$/);
      const current = nav.locator('button[lang="'+lang+'"]');
      await expect(current).toHaveAttribute('aria-pressed','true');
      await capture('language','#project-navigation');
      const other = en ? 'zh-CN' : 'en';
      await nav.locator('button[lang="'+other+'"]').press('Enter');
      await expect(html).toHaveAttribute('lang',other);
      await expect.poll(async () => (await (await page.request.get(workspace.origin+'/api/workspace/appearance')).json()).language).toBe(other);
      await page.route('**/api/workspace/appearance', route => route.fulfill({status:503}), {times:1});
      await current.press('Enter');
      const alert = nav.getByRole('alert');
      await expect(alert).toContainText(en ? 'Appearance changes haven’t been saved' : '外观更改尚未保存');
      await capture('error','#project-navigation .appearance-save-error');
      await expect(current).toHaveAttribute('aria-pressed','true');
      await alert.getByRole('button').click();
      await expect(alert).toHaveCount(0);
      await expect(html).toHaveAttribute('lang',lang);
      await closeMenu();
      await open(/^(偏好设置|Preferences)$/);
      await tips.click();
      const reduce = dialog.locator('[data-setting=reduceMotion] select');
      await reduce.selectOption('always');
      await reduce.scrollIntoViewIfNeeded();
      await capture('preferences','.quick-appearance');
      await closeMenu();
      await expect(html).toHaveAttribute('data-hide-tooltips');
      await expect(dock.getByRole('tooltip')).toHaveCount(0);
      await expect(page.locator('.canvas-zoom-tools [title]')).toHaveCount(0);
      await plus.press('Tab');
      await page.keyboard.press('Shift+Tab');
      await expect(plus).toHaveAccessibleName(en ? 'Zoom in' : '放大');
      await capture('zoom-no-tips','.canvas-zoom-tools');
      await move.focus();
      await capture('no-tips','.canvas-dock-stack');
      await open(/^(设置|Settings)$/);
      const search = dialog.locator('nav input');
      await search.fill('zzzzzz');
      await expect(dialog.getByRole('status')).toHaveText(en ? 'No matching settings' : '没有匹配的设置');
      await capture('empty','.workspace-settings nav');
      await search.fill('');
      for (const [key,labels] of Object.entries(pages)) {
        const label = labels[en ? 1 : 0]!;
        const category = dialog.locator('nav select');
        if (await category.isVisible()) await category.selectOption({label});
        else await dialog.locator('nav').getByRole('button',{name:label,exact:true}).click();
        await expect(dialog.getByRole('article')).toHaveAccessibleName(label);
        if (key==='backup') await expect(dialog.locator('.workspace-backup-version')).toBeVisible();
        await capture('settings-'+key,'.workspace-settings');
        if (key==='appearance') {
          await expect(reduce).toHaveValue('always');
          await expect(tips).toHaveAttribute('aria-checked','false');
          await dialog.locator('button[lang="'+other+'"]').click();
          await expect(dialog).toHaveAccessibleName(en ? '设置' : 'Settings');
          await dialog.locator('button[lang="'+lang+'"]').click();
          await expect(dialog).toHaveAccessibleName(en ? 'Settings' : '设置');
          await capture('settings-language','.workspace-settings article');
          await dialog.locator('.page-reset > button').click();
          await capture('reset','.page-reset dialog[open]');
          await escape();
        }
        if (key==='canvas') {
          const lock = dialog.locator('[data-setting=toolLock]');
          await lock.click();
          await expect(lock).toHaveAttribute('aria-checked','true');
          await capture('lock','.workspace-settings article');
          await lock.click();
        }
      }
      await closeMenu();
      await page.keyboard.press('Control+k');
      const field = page.locator('.project-search .search-input input');
      let resume!: () => void;
      const gate = new Promise<void>(resolve => { resume = resolve; });
      await page.route('**/projects/study-main/search',async route => { await gate; await route.continue(); },{times:1});
      try {
        await field.fill('zzzzzz');
        await expect(page.locator('.search-summary')).toContainText(en ? 'Searching…' : '正在搜索…');
        await capture('loading','.project-search[open]');
      } finally { resume(); }
      await expect(page.locator('.project-search')).toContainText(en ? 'No cards match all filters' : '没有符合全部条件的卡片');
      await escape();
      await page.locator('.canvas-text-content').click();
      await page.locator('.text-actions').getByRole('button',{name:en ? 'Edit text' : '编辑文字',exact:true}).click();
      const editor = page.locator('.canvas-text-input');
      await editor.press('ControlOrMeta+a');
      const bold = page.locator('.text-actions').getByRole('button',{name:en ? 'Bold text' : '加粗文字',exact:true});
      await expect(bold).toHaveAttribute('aria-pressed','false');
      await capture('mixed','.text-actions');
      await escape();
      await escape();
      await page.getByRole('button',{name:en ? 'Switch to board' : '切换到写字板'}).click();
      const picker = page.locator('.board-entry[open]');
      if (await picker.isVisible()) {
        await picker.getByRole('searchbox').fill(first.title);
        await picker.locator('[data-card=card-0]').click();
      }
      const list = page.locator('.board-navigation button').first();
      await expect(list).toHaveAccessibleName(en ? 'Card list' : '卡片列表');
      await expect(list).not.toHaveAttribute('title');
      await expect(page.locator('.board-document')).toContainText(content.blocks[0].text);
      await expect(page.locator('.board-scroll')).toHaveJSProperty('scrollTop',0);
      await capture('board','.board-toolbar');
      const aa = page.locator('[data-board-settings]');
      await aa.click();
      await expect(page.locator('.board-reading')).toBeVisible();
      await capture('reading','.board-reading');
      const bottom = page.locator('.board-reading > button');
      await bottom.scrollIntoViewIfNeeded();
      await capture('reading-bottom','.board-reading');
      await bottom.click();
      await expect(dialog.getByRole('article')).toHaveAccessibleName(pages.writing[en ? 1 : 0]!);
      await escape();
      await expect(aa).toBeFocused();
      await list.click();
      await capture('list','.board-list');
      const last = page.locator('.board-list > div > button').last();
      await last.scrollIntoViewIfNeeded();
      await capture('list-bottom','.board-list');
      await list.click();
      await expect(page.locator('.board-list')).toBeHidden();
      const toggle = page.locator('.board-document [data-gif-toggle]');
      const gif = page.locator('.board-document canvas[data-gif-url]');
      await toggle.scrollIntoViewIfNeeded();
      const initialRevision = (await workspace.state()).project.revision;
      for (const scene of ['still','playing','paused']) {
        if (scene!=='still') {
          if (pointer==='coarse') await toggle.tap();
          else await toggle.click();
        }
        const playing = scene==='playing';
        if (scene==='paused' && await gif.getAttribute('data-playing')==='true') {
          // 命中偏差单列并保留原图。键盘恢复让其余环境仍可独立采集。
          failures.push(id+' pause missed');
          await capture('pause-missed','.body-editor');
          await toggle.press('Space');
        }
        const viewer = page.locator('.body-image-viewer');
        if (await viewer.isVisible()) {
          failures.push(id+' '+scene+' unexpected image viewer');
          await capture('viewer-'+scene,'.body-image-viewer');
          await escape();
        }
        await expect(gif).toHaveAttribute('data-playing',String(playing));
        await expect(toggle).toHaveAccessibleName(playing ? (en ? 'Pause animation' : '暂停动图') : (en ? 'Play animation' : '播放动图'));
        const pixels = await gif.evaluate(async (element:HTMLCanvasElement,playing) => {
          const colors = [];
          const ctx = element.getContext('2d')!;
          const start = performance.now();
          do {
            colors.push(Array.from(ctx.getImageData(20,20,1,1).data).join(','));
            await new Promise(done => requestAnimationFrame(done));
          } while (performance.now()-start < (playing ? 720 : 260));
          return [...new Set(colors)].sort();
        },playing);
        if (playing) expect(pixels).toEqual(['0,255,0,255','255,0,0,255']);
        else expect(pixels).toHaveLength(1);
        appendFileSync(info.outputPath('gif.jsonl'),JSON.stringify({id,scene,pixels})+'\n');
        await capture('gif-'+scene,'.board-document .body-image');
        await expect(page.locator('.body-image-viewer')).toHaveCount(0);
      }
      expect((await workspace.state()).project.revision).toBe(initialRevision);
      await page.locator('.board-title').scrollIntoViewIfNeeded();
      await page.locator('.board-scroll').evaluate(el=>el.scrollTop=0);
      await page.getByRole('button',{name:en ? 'Switch to canvas' : '切换到画布'}).click();
      await escape();
      await capture('return','.canvas-dock-stack');
      if (width===1440 && theme==='pine' && scheme==='dark') {
        for (const target of ['second','study-main']) {
          await logo.click();
          await nav.locator('[data-project-id="'+target+'"]').click();
          await expect(page.getByRole('tab',{selected:true})).toHaveAttribute('data-project-id',target);
          await expect(html).toHaveAttribute('lang',lang);
          await expect(html).toHaveAttribute('data-hide-tooltips');
          await capture('project-'+target,'.topbar');
        }
      }
    }
  }
  writeFileSync(info.outputPath('failures.json'),JSON.stringify({external,failures}));
  expect(external).toEqual([]);
  expect(failures).toEqual([]);
});
