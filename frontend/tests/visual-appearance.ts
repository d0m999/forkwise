import { readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { platform, release, arch } from 'node:os';
import { expect, test } from './writing-board-fixture';
import { study } from './visual-baseline-study';
import { capture, failures, measure, sha, topbarColors } from './visual-appearance-checks';

test.use({ workspaceStartsEmpty: true, codexStreamingFixture: true });

test('A01/A02 正式工作台外观与对象保留', async ({ page, workspace, browser }, info) => {
  const smoke = process.env.FW_APPEARANCE === 'smoke';
  const input = process.env.FW_STUDY!;
  expect(lstatSync(input).isFile()).toBe(true);
  const data = readFileSync(input);
  expect(sha(data)).toBe('8ce013c57832d2fc30e6026b2d4aa81b7e66d173c889cbb6766f4e803007baba');
  const external: string[] = [];
  await page.route(/^https?:/, route => {
    const url = new URL(route.request().url());
    if (url.origin === workspace.origin) return route.continue();
    external.push(url.hostname);
    return route.abort();
  });
  const get = async (path: string) => {
    const response = await page.request.get(workspace.origin + '/api/' + path);
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const prefs = () => get('workspace/appearance');
  const initial = await prefs();
  expect(initial).toMatchObject({ theme: 'apricot', mode: 'light' });
  const { execute, cards } = await study(page, workspace, JSON.parse(data.toString()).content.branch);
  const card = cards.find(c => c.id === 'card-0')!;
  await execute('card.appearance', { id: card.id, titleColor: '#f7e9bd', showPreview: true },card.appearance?.versionId ?? null);
  const state = await workspace.state();
  const tag = state.tags!.find(t => t.name === 'INTC')!;
  await execute('tag.update', { id: tag.id, color: '#d9e7f1' }, tag.versionId);
  const line = state.connectors!.find(c => c.id === 'line-0')!;
  await execute('connector.style', { id: line.id, style: { color: '#993d14', width: 3 } }, line.versionId);
  await execute('stroke.create', { id: 'ink', content: { penKind: 'pen', color: '#365ec9', width: 4, opacity: 1,
    path: [{ x: 2, y: 2 }, { x: 70, y: 24 }, { x: 158, y: 6 }] }, pose: { x: 90, y: 210, width: 160, height: 26 } });
  await page.reload();
  await expect(page.locator('.thought-card .project-tag[title="INTC"]')).toBeVisible();
  const identity = async () => {
    const s = await get('mapping/projects/study-main');
    return { cards: s.cards, tags: s.tags, connectors: s.connectors, strokes: s.strokes,
      history: sha(Buffer.from(JSON.stringify(await get('mapping/projects/study-main/history')))) };
  };
  const original = await identity();
  writeFileSync(info.outputPath('objects.json'),JSON.stringify(original));
  const html = page.locator('html');
  const logo = page.locator('.workspace-brand');
  const nav = page.locator('#project-navigation');
  const dialog = page.locator('dialog.workspace-settings');
  const escape = () => page.keyboard.press('Escape');
  const open = async (quick: boolean) => {
    if (await logo.getAttribute('aria-expanded') !== 'true') await logo.click();
    await nav.getByRole('button', { name: quick ? /^(偏好设置|Preferences)$/ : /^(设置|Settings)$/ }).press('Enter');
    await expect(dialog).toBeVisible();
    if (!quick) {
      const select = dialog.locator('nav select');
      if (await select.isVisible()) await select.selectOption('appearance');
      else await dialog.locator('nav').getByRole('button', { name: /^(外观|Appearance)$/ }).click();
    }
  };
  const choose = async (theme: string, mode: string) => {
    await dialog.locator('[data-skin="'+theme+'"]').click();
    await dialog.locator('[data-mode="'+mode+'"]').click();
    await expect.poll(prefs).toMatchObject({ theme, mode });
    await expect(html).toHaveAttribute('data-theme',theme);
    if (mode !== 'system') await expect(html).toHaveAttribute('data-color-scheme',mode);
  };
  const frames: object[] = [];
  const first = await measure(page);
  // 以已采集的真实读数校准拒绝路径，不向产品页注入样式。
  const negative = failures({ ...first, title: first.tag, tag: first.title, dock: first.canvas },'apricot','light');
  expect(negative).toContain('light pigment');
  expect(negative.some(error => error.startsWith('dock '))).toBe(true);
  expect([first.theme,first.scheme]).toEqual(['apricot','light']);
  const events: object[] = [await capture(page,info,'first',first)];
  await open(true);
  await choose('mist','system');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-color-scheme','dark');
  await dialog.locator('[data-skin=pine]').click();
  await expect.poll(prefs).toMatchObject({ theme: 'pine', mode: 'system' });
  await escape();
  await open(false);
  await expect(dialog.locator('[data-skin=pine]')).toHaveAttribute('aria-pressed','true');
  await expect(dialog.locator('[data-mode=system]')).toHaveAttribute('aria-pressed','true');
  for (const colorScheme of ['light','dark'] as const) {
    await page.emulateMedia({colorScheme});
    await expect(html).toHaveAttribute('data-color-scheme',colorScheme);
    events.push(await measure(page));
  }
  await choose('pine','dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).toHaveAttribute('data-color-scheme','dark');
  await escape();
  await escape();
  const switchProject = async (id: string) => {
    await logo.click();
    await nav.locator('[data-project-id="'+id+'"]').click();
    await expect(page.getByRole('tab',{ selected:true })).toHaveAttribute('data-project-id',id);
    await expect(html).toHaveAttribute('data-theme','pine');
    await expect(html).toHaveAttribute('data-color-scheme','dark');
    events.push(await measure(page));
  };
  await switchProject('second');
  await switchProject('study-main');
  await workspace.restart();
  await workspace.open(page);
  await expect(html).toHaveAttribute('data-theme','pine');
  await expect(html).toHaveAttribute('data-color-scheme','dark');
  await expect(page.locator('.thought-card .project-tag[title="INTC"]')).toBeVisible();
  expect(await identity()).toEqual(original);
  const reopened = await measure(page);
  expect(reopened.transform).toBe(first.transform);
  events.push(await capture(page,info,'reopened',reopened));
  const errors: string[] = [];
  const sizes = [[1440,900],[320,568],[390,844],[800,800],[1024,768],[850,400]] as const;
  for (const lang of ['zh','en']) {
    if (lang === 'en') {
      await open(true);
      await dialog.locator('button[lang=en]').click();
      await escape();
      await escape();
    }
    for (const [width,height] of sizes) {
      await page.setViewportSize({width,height});
      // 通过真实缩放与中键平移使首卡和笔迹在窄窗与矮窗仍可见。
      const start = await measure(page);
      const zoom = height === 400 ? 0.69 : width < 400 ? 0.83 : 1;
      for (let n=0;n<3;n++) {
        const actual = (await measure(page)).card!.width / 280;
        if (Math.abs(actual-zoom)<0.04) break;
        await page.locator('.react-flow__controls-'+(actual>zoom ? 'zoomout' : 'zoomin')).click();
      }
      const current = await measure(page);
      const box = current.card!;
      const dx = Math.round((width < 400 ? 20 : 60)-box.x);
      const dy = Math.round(current.canvas!.y+(height < 600 ? 42 : width < 400 ? 70 : 260)-box.y);
      if (dx || dy) {
        await page.mouse.move(12,current.canvas!.y+90);
        await page.mouse.down({button:'middle'});
        await page.mouse.move(12+dx,current.canvas!.y+90+dy,{steps:6});
        await page.mouse.up({button:'middle'});
      }
      events.push({ start,dx,dy, end: await measure(page) });
      for (const theme of ['apricot','mist','pine'] as const) for (const mode of ['light','dark'] as const) {
        if (smoke && (lang!=='zh'||width!==1440) && theme!=='pine') continue;
        const id = [width+'x'+height,lang,theme,mode].join('-');
        const before = await measure(page);
        const checkTopbar = async (stage: string) => {
          const readings = await topbarColors(page);
          events.push({id:id+'-'+stage,topbar:readings});
          if (!readings.length) errors.push(id+' '+stage+' missing topbar');
          for (const item of readings) {
            if (!item.disabled && item.ratio < 4.5) errors.push(id+' '+stage+' '+item.name+' '+item.tag+' '+item.ratio);
          }
        };
        const record = async (scene: string) => {
          await page.mouse.move(0,0);
          const r = await measure(page);
          expect([r.theme,r.scheme,r.lang.slice(0,2),r.dpr,r.scale,r.focused]).toEqual([theme,mode,lang,1,1,true]);
          errors.push(...failures(r,theme,mode).map(e => id+'-'+scene+' '+e));
          const frame = await capture(page,info,id+'-'+scene,r);
          frames.push(frame);
          for (const [key,count] of Object.entries(frame.pixels)) if (!count) errors.push(id+'-'+scene+' invisible '+key);
          if (scene==='canvas'||scene==='return') {
            for (const part of [r.title,r.tag,r.neutral,r.tool]) expect(part?.hit,id+scene).toBe(true);
            expect(r.transform).toBe(before.transform);
          }
          return r;
        };
        await open(false);
        await choose(theme,mode);
        const controls = async (scene: string) => {
          const skin = dialog.locator('[data-skin][aria-pressed=true]');
          const selected = dialog.locator('[data-mode][aria-pressed=true]');
          await expect(skin).toHaveAttribute('data-skin',theme);
          await expect(selected).toHaveAttribute('data-mode',mode);
          await skin.click();
          const skinFrame = await record(scene);
          expect(skinFrame.choices.slice(0,3).find(c => c.pressed==='true')?.hit).toBe(true);
          await selected.click();
          const modeFrame = await measure(page);
          expect(modeFrame.choices.slice(3).find(c => c.pressed==='true')?.hit).toBe(true);
          if (modeFrame.pane?.scroll[1] !== skinFrame.pane?.scroll[1]) await record(scene+'-mode');
        };
        await controls('settings');
        await escape();
        await escape();
        const canvas = await record('canvas');
        if (theme==='pine' && mode==='light') await checkTopbar('initial');
        await logo.click();
        await record('menu');
        await open(true);
        await controls('quick');
        await escape();
        await escape();
        const back = await record('return');
        expect(back.transform).toBe(canvas.transform);
        expect(back.card).toEqual(canvas.card);
        if (theme==='pine' && mode==='light') {
          await checkTopbar('closed');
          const actions = page.locator('.workspace-actions');
          for (const viewport of width===390 ? [479,480,481,width] : [width]) {
            if (width===390) await page.setViewportSize({width:viewport,height});
            const area = await actions.evaluate(el => {
              const {x,y,width,height} = el.getBoundingClientRect();
              const box = (s:string) => document.querySelector(s)!.getBoundingClientRect();
              return {x,y,width,height,max:el.scrollWidth-el.clientWidth,
                searchRight:box('.project-search-trigger').right, projectLeft:box('.project-menu-trigger').left,
                viewsRight:box('.main-views').right, contextLeft:document.querySelector('.topbar-context')?.getBoundingClientRect().left};
            });
            events.push({id:id+'-bounds',viewport,area});
            if (area.width<=0 || area.searchRight>area.projectLeft || area.viewsRight>area.x ||
              (viewport<=480 && area.contextLeft!==undefined && area.x+area.width>area.contextLeft)) {
              errors.push(id+' overlap at '+viewport);
            }
            if (area.max>0) {
              await page.mouse.move(area.x+area.width/2,area.y+area.height/2);
              for (const dir of [1,-1]) {
                await page.mouse.wheel(dir*area.max*2,0);
                await measure(page);
                const left = await actions.evaluate(el=>el.scrollLeft);
                events.push({id:id+'-actions',viewport,area,dir,left});
                // scrollWidth/clientWidth 是整数，合成层的滚动位置允许保留亚像素。
                if (Math.abs(left-(dir===1 ? area.max : 0))>=1) errors.push(id+' scroll '+viewport+' '+dir);
                await checkTopbar('scroll-'+dir);
              }
              for (const button of await actions.locator(':scope > button:visible').all()) {
                await button.scrollIntoViewIfNeeded();
                const inside = await button.evaluate(el => {
                  const r = el.parentElement!.getBoundingClientRect();
                  const content = el.querySelector('.topbar-short-label')!;
                  const visible = content.getBoundingClientRect().width ? content : el.querySelector('svg')!;
                  const box = visible.getBoundingClientRect();
                  return { name:el.className, left:box.left-r.left, right:r.right-box.right, width:box.width };
                });
                events.push({id:id+'-action-label',viewport,inside});
                if (inside.left<0 || inside.right<0 || !inside.width) errors.push(id+' clipped '+viewport+' '+inside.name);
              }
            }
          }
          const buttons = page.locator('.topbar :is(.workspace-brand,.project-overflow,.project-create,.project-tabs button,.project-search-trigger,.topbar-reference,.project-menu-trigger):visible');
          for (const [index,button] of (await buttons.all()).entries()) {
            // 窄窗操作区可以横滚。仅在指针实际命中时记作悬停，保留被挡控件供后续布局核验。
            if (await button.evaluate(el=>el.classList.contains('topbar-reference'))) await button.press('ArrowLeft');
            const point = await button.evaluate(el => {
              const r = el.getBoundingClientRect();
              const y = r.y+r.height/2;
              for (let x=Math.ceil(r.left)+2; x<r.right-2; x++) {
                if (el.contains(document.elementFromPoint(x,y))) return {x,y};
              }
              return null;
            });
            if (!point) {
              const name = await button.getAttribute('class');
              events.push({id:id+'-occluded',button:name,rect:await button.boundingBox(),area:await actions.boundingBox()});
              errors.push(id+' unreachable '+name);
              continue;
            }
            await page.mouse.move(point.x,point.y);
            expect(await button.evaluate(el => el.matches(':hover'))).toBe(true);
            await checkTopbar('hover-'+index);
          }
          const projectMenu = page.locator('.project-menu-trigger');
          await projectMenu.click();
          await page.mouse.move(0,0);
          await expect(projectMenu).toHaveAttribute('aria-expanded','true');
          await checkTopbar('project-open');
          await escape();
          await expect(projectMenu).toHaveAttribute('aria-expanded','false');
          await checkTopbar('project-return');
          if (width===320 || width===390) {
            const device = await page.context().newCDPSession(page);
            await device.send('Emulation.setTouchEmulationEnabled',{enabled:true});
            expect(await page.evaluate(()=>matchMedia('(pointer: coarse)').matches)).toBe(true);
            await page.locator('.canvas-stroke').locator('..').press('Enter');
            await expect(page.locator('.topbar-copy-reference')).toBeEnabled();
            const targets = page.locator('.topbar :is(.main-views button,.workspace-actions > button,.project-search-trigger,.project-menu-trigger,.chat-entry):visible');
            for (const [index,target] of (await targets.all()).entries()) {
              await target.scrollIntoViewIfNeeded();
              await target.click({trial:true});
              const box = await target.evaluate(el => {
                const {x,y,width,height} = el.getBoundingClientRect();
                const hit = el.contains(document.elementFromPoint(x+width/2,y+height/2));
                const scroll = el.closest('.workspace-actions')?.scrollLeft;
                return {name:el.getAttribute('aria-label'),x,y,width,height,hit,scroll};
              });
              events.push({id:id+'-coarse-'+index,box});
              if (!box.hit || Math.min(box.width,box.height)<44) errors.push(id+' coarse '+box.name);
              await checkTopbar('coarse-'+index);
            }
            await page.keyboard.press('Escape');
            await device.send('Emulation.setTouchEmulationEnabled',{enabled:false});
            await device.detach();
            await page.locator('.topbar-reference').press('ArrowLeft');
            await page.mouse.move(0,0);
          }
          if (width===1440 && lang==='zh') {
            for (const enabled of [false,true]) {
              await open(true);
              await dialog.locator('[data-setting=canvasDots]').click();
              await expect.poll(prefs).toMatchObject({canvasDots:enabled});
              await escape();
              await escape();
              await page.mouse.move(0,0);
              await checkTopbar('dots-'+enabled);
            }
            await page.locator('.thought-card:has(.project-tag[title="INTC"]) .preview').click();
            await expect(page.locator('.topbar-share')).toBeEnabled();
            await expect(page.locator('.topbar-copy-reference')).toBeDisabled();
            await checkTopbar('selected');
            await page.getByRole('button',{name:'选择普通笔笔迹'}).press('Enter');
            await expect(page.locator('.topbar-copy-reference')).toBeEnabled();
            await checkTopbar('selected-stroke');
            await page.locator('.react-flow__pane').click({position:{x:20,y:120}});
          }
        }
        if (width===1440 && lang==='zh') {
          const active = page.locator('.canvas-tool-dock [data-mode-tool][aria-pressed=true]');
          await active.press('Space');
          const focused = await measure(page);
          expect(focused.tool?.focus).toBe(true);
          expect(focused.tool?.outline).toContain('solid');
          const focusFrame = await capture(page,info,id+'-focus',focused);
          if (focusFrame.contrasts.focus! < 3) errors.push(id+' focus '+focusFrame.contrasts.focus);
          events.push(focusFrame);
          await page.locator('.thought-card:has(.project-tag[title="INTC"]) .preview').dblclick();
          await expect(page.locator('.body-editor .project-tag[title="INTC"]')).toBeInViewport();
          if (theme==='pine' && mode==='light') await checkTopbar('board-only');
          await page.getByRole('button',{name:'与画布并排'}).click();
          const split = await measure(page);
          for (const [a,b] of [[split.tag,split.board],[split.neutral,split.boardNeutral]]) {
            expect([b?.fg,b?.bg,b?.radius]).toEqual([a?.fg,a?.bg,a?.radius]);
          }
          events.push(await capture(page,info,id+'-board',split));
          if (theme==='pine' && mode==='dark') {
            await page.setViewportSize({width:1100,height:800});
            const divider = page.getByRole('separator',{name:'调整写字板宽度'});
            const rect = (await divider.boundingBox())!;
            const y = rect.y+rect.height/2;
            await page.mouse.move(rect.x+rect.width/2,y);
            await page.mouse.down();
            // 并排下实际画布宽度下限 480。跨换行处逐像素拖动，末尾恢复分隔位置。
            const widths = [702,701,700,657,656,655,560,...Array.from({length:52},(_,i)=>531-i),rect.x+rect.width/2];
            for (const x of widths) {
              await page.mouse.move(x,y);
              const reading = await measure(page);
              events.push({x,canvas:reading.canvas,dock:reading.dock,rows:reading.rows,tool:reading.tool});
              expect(reading.tool?.hit).toBe(true);
            }
            await page.mouse.up();
            await page.setViewportSize({width:1440,height:900});
          }
          await page.getByRole('button',{name:'仅显示写字板'}).click();
          await page.getByRole('button',{name:'切换到画布'}).click();
          await expect(logo).toBeVisible();
          await page.keyboard.press('Escape');
        }
      }
    }
  }
  for (const edge of [655,700,800,850,960]) {
    for (const width of [edge-1,edge,edge+1]) {
      await page.setViewportSize({width,height:800});
      const opening = await measure(page);
      for (const quick of [true,false]) {
        await open(quick);
        await dialog.locator('[data-skin=pine]').click();
        const panel = await measure(page);
        expect(panel.dialog!.x).toBeGreaterThanOrEqual(0);
        expect(panel.dialog!.x+panel.dialog!.width).toBeLessThanOrEqual(width);
        expect(panel.choices[2]?.hit).toBe(true);
        events.push(await capture(page,info,'edge-'+width+'-'+(quick?'quick':'settings'),panel));
        await escape();
        await escape();
      }
      const returned = await measure(page);
      expect(returned.transform).toBe(opening.transform);
      expect(returned.tool?.hit).toBe(true);
      events.push(await capture(page,info,'edge-'+width+'-return',returned));
    }
  }
  expect(await identity()).toEqual(original);
  expect(external).toEqual([]);
  const report = { negative, events, objectHash: sha(Buffer.from(JSON.stringify(original))), smoke, initial, external, study: sha(data), os: [platform(),release(),arch()], browser: browser.version(),
    build: JSON.parse(readFileSync('../backend/dist/workspace/build-info.json','utf8')),
    server: sha(readFileSync('../backend/dist/src/workspace-server.js')), frames, errors };
  writeFileSync(info.outputPath('report.json'),JSON.stringify(report));
  expect(errors.slice(0,8),'外观目标').toEqual([]);
});
