// 项目标签层：MRU 排序、状态点、移出标签条、项目切换器、回收站。
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,path.resolve(__dirname,'../../../frontend')]}));
const preview=new URL(process.argv[2]||'http://127.0.0.1:48933/');preview.searchParams.set('isolated','1');preview.searchParams.set('agent-demo','1');
let browser;
async function pageFor(t,width=1440,height=900){
  if(!browser)browser=await chromium.launch({channel:'chrome'});t.after(()=>{});
  const page=await browser.newPage({viewport:{width,height}});page.setDefaultTimeout(8000);const errors=[],failed=[];page.on('pageerror',error=>{errors.push(error.message);console.log('PAGEERROR',error.stack||error.message)});page.on('requestfailed',request=>failed.push(request.url()));t.after(()=>{assert.deepEqual(errors,[])});t.after(()=>page.close());
  const open=async()=>{await page.goto(preview.href);await page.locator('#projects [data-project],#projects .ptab-single').first().waitFor()};
  try{await open()}catch(error){if(!failed.length)throw error;failed.length=0;errors.length=0;await page.goto('about:blank');await open()}
  return page;
}
const tabNames=page=>page.locator('#projects [data-project]').evaluateAll(nodes=>nodes.map(node=>node.textContent.replace(/\s+/g,' ').trim()));
const order=page=>page.locator('#projects .ptab-slot:not([hidden]) [data-project]').evaluateAll(nodes=>nodes.map(node=>node.dataset.project));
async function newProject(page,name){await page.locator('#newProject').click();await page.locator('.fw-dialog input').fill(name);await page.locator('.fw-dialog [data-confirm]').click();await page.waitForTimeout(120)}

test.after(async()=>{if(browser)await browser.close()});

test('T1 标签点击切换，active 与画布标题同步',async t=>{
  const page=await pageFor(t);
  assert.equal(await page.locator('[data-project="demo-intc"]').getAttribute('class'),'active');
  assert.match(await page.locator('#projectHeading').innerText(),/INTC/);
  await page.locator('[data-project="scratch"]').click();await page.waitForTimeout(120);
  assert.equal(await page.locator('[data-project="scratch"]').getAttribute('class'),'active');
  assert.equal(await page.locator('[data-project="demo-intc"]').getAttribute('class'),'');
  assert.match(await page.locator('#projectHeading').innerText(),/随手记/);
  await page.screenshot({path:'/tmp/forkwise-redesign/r2-tabs-default.png'});
});

test('T2 × 只把项目移出标签条，可从切换器钉回',async t=>{
  const page=await pageFor(t);
  const slot=page.locator('.ptab-slot').filter({has:page.locator('[data-project="scratch"]')});
  await slot.hover();await slot.locator('.ptab-close').click();await page.waitForTimeout(160);
  assert.equal(await page.locator('#projects [data-project="scratch"]').count(),0);
  await page.locator('.ptab-single,.ptab-overflow').first().click();
  const switcher=page.locator('.fw-switcher');await switcher.waitFor();
  assert.match(await switcher.innerText(),/已移出标签条/);
  await switcher.locator('[data-pin="scratch"]').click();
  await page.locator('.fw-switcher [data-switcher-close]').click().catch(()=>{});
  await page.waitForTimeout(150);
  assert.equal(await page.locator('#projects [data-project="scratch"]').count(),1);
});

test('T3 移出当前项目时自动切到相邻项目，画布不空白',async t=>{
  const page=await pageFor(t);
  const slot=page.locator('.ptab-slot').filter({has:page.locator('[data-project="demo-intc"]')});
  await slot.hover();await slot.locator('.ptab-close').click();await page.waitForTimeout(180);
  assert.equal(await page.locator('#projectHeading').innerText(),'随手记');
  assert.equal(await page.locator('#projects .ptab-single').count(),1);
});

test('T4 拖拽排序后锁定手动顺序，菜单可恢复自动排序',async t=>{
  const page=await pageFor(t);
  await newProject(page,'第三项目');await newProject(page,'第四项目');
  const before=await order(page);
  const ids=await page.locator('.ptab-slot').evaluateAll(nodes=>nodes.map(node=>node.dataset.projectId));
  const last=ids.at(-1),first=ids[0];
  const from=page.locator(`.ptab-slot[data-project-id="${last}"] [data-project]`);
  const to=page.locator(`.ptab-slot[data-project-id="${first}"] [data-project]`);
  const a=await from.boundingBox(),b=await to.boundingBox();
  await page.mouse.move(a.x+a.width/2,a.y+a.height/2);await page.mouse.down();
  await page.mouse.move(a.x+a.width/2-14,a.y+a.height/2,{steps:3});
  await page.mouse.move(b.x+3,b.y+b.height/2,{steps:8});await page.mouse.up();
  await page.waitForTimeout(240);
  const after=await order(page);
  assert.notDeepEqual(after,before);
  assert.equal(after[0],last);
  await page.locator(`[data-project="${after[1]}"]`).click();await page.waitForTimeout(150);
  assert.deepEqual(await order(page),after);
  await page.locator('#projectMenu').click();await page.getByRole('menuitem',{name:'恢复自动排序'}).click();await page.waitForTimeout(200);
  assert.equal((await order(page))[0],after[1]);
  await page.screenshot({path:'/tmp/forkwise-redesign/r2-tabs-drag.png'});
});

test('T5 MRU：切换后项目移到最前',async t=>{
  const page=await pageFor(t);
  await newProject(page,'B 线');
  await page.locator('[data-project="scratch"]').click();await page.waitForTimeout(160);
  assert.equal((await order(page))[0],'scratch');
});

test('T6 只剩一个可见标签时折叠成 chip，新增项目后展开',async t=>{
  const page=await pageFor(t);
  await page.locator('#projectMenu').click();await page.getByRole('menuitem',{name:'移到回收站'}).click();
  await page.locator('.fw-dialog [data-confirm]').click();await page.waitForTimeout(200);
  const chip=page.locator('#projects .ptab-single');assert.equal(await chip.count(),1);assert.equal(await page.locator('#projects .ptab-slot').count(),0);
  await page.screenshot({path:'/tmp/forkwise-redesign/r2-tabs-single.png'});
  await newProject(page,'第二项目');await page.waitForTimeout(150);
  assert.ok(await page.locator('#projects .ptab-slot').count()>=2);
});

test('T7 窄宽度下溢出收进 » N，点击打开切换器',async t=>{
  const page=await pageFor(t,760);
  for(const name of ['B 线','C 线','D 线','E 线','F 线'])await newProject(page,name);
  const overflow=page.locator('.ptab-overflow');assert.equal(await overflow.isVisible(),true);
  assert.match(await overflow.innerText(),/^» \d+$/);
  await overflow.click();assert.equal(await page.locator('.fw-switcher').isVisible(),true);
  await page.screenshot({path:'/tmp/forkwise-redesign/r2-tabs-overflow.png'});
});

test('T8 快捷键：⌘2/⌘⇧[/⌘⇧]/⌘⇧P',async t=>{
  const page=await pageFor(t);
  const names=await page.evaluate(()=>window.FW.data.projects.map(project=>({id:project.id,name:project.name})));
  const ids=await order(page),nameOf=id=>names.find(item=>item.id===id).name;
  await page.locator('#canvas').click({position:{x:20,y:20}});
  await page.keyboard.press('Meta+2');await page.waitForTimeout(180);
  assert.equal(await page.locator('#projectHeading').innerText(),nameOf(ids[1]));
  await page.keyboard.press('Meta+Shift+BracketRight');await page.waitForTimeout(180);
  assert.equal(await page.locator('#projectHeading').innerText(),nameOf(ids[0]));
  await page.keyboard.press('Meta+Shift+BracketLeft');await page.waitForTimeout(180);
  assert.equal(await page.locator('#projectHeading').innerText(),nameOf(ids[1]));
  await page.keyboard.press('Meta+1');await page.waitForTimeout(180);
  assert.equal(await page.locator('#projectHeading').innerText(),nameOf(ids[1]));
  await page.keyboard.press('Meta+Shift+KeyP');await page.waitForTimeout(200);
  assert.equal(await page.locator('.fw-switcher').isVisible(),true);
});

test('T9 状态点：待审批徽记，且每个标签只显示一个最高优先级标记',async t=>{
  const page=await pageFor(t);
  await page.locator('[data-project="scratch"]').click();await page.waitForTimeout(220);
  const badge=page.locator('[data-project="demo-intc"] .agent-project-badge');
  assert.equal(await badge.count(),1);assert.equal((await badge.innerText()).trim(),'1');
  await page.locator('[data-project="demo-intc"]').click();await page.waitForTimeout(220);
  assert.equal(await page.locator('[data-project="demo-intc"] .agent-project-badge').count(),1);
  const marks=await page.locator('#projects [data-project]').evaluateAll(nodes=>nodes.map(node=>node.querySelectorAll('.agent-project-badge,.ptab-dot').length));
  assert.ok(marks.every(count=>count<=1));
});

test('T10 删除进回收站可恢复；删光自动新建未命名项目',async t=>{
  const page=await pageFor(t);
  await page.locator('#projectMenu').click();await page.getByRole('menuitem',{name:'移到回收站'}).click();
  await page.locator('.fw-dialog [data-confirm]').click();await page.waitForTimeout(200);
  await page.locator('#projectMenu').click();await page.getByRole('menuitem',{name:'移到回收站'}).click();
  await page.locator('.fw-dialog [data-confirm]').click();await page.waitForTimeout(220);
  assert.equal(await page.locator('#projectHeading').innerText(),'未命名项目');
  await page.locator('#projectMenu').click();await page.getByRole('menuitem',{name:'全部项目…'}).click();
  const switcher=page.locator('.fw-switcher');await switcher.waitFor();
  assert.match(await switcher.innerText(),/回收站 · 30 天后清除/);
  await switcher.locator('[data-restore]').first().click();await page.waitForTimeout(200);
  assert.notEqual(await page.locator('#projectHeading').innerText(),'未命名项目');
});

test('T11 切换器搜索过滤、方向键导航、Esc 关闭',async t=>{
  const page=await pageFor(t);
  await page.locator('#projectMenu').click();await page.getByRole('menuitem',{name:'全部项目…'}).click();
  const switcher=page.locator('.fw-switcher');await switcher.waitFor();
  const input=switcher.locator('input');assert.equal(await page.evaluate(()=>document.activeElement.tagName),'INPUT');
  await input.fill('随手');await page.waitForTimeout(80);
  assert.equal(await switcher.locator('.fw-switcher-row').count(),1);
  await input.fill('不存在');await page.waitForTimeout(80);
  assert.match(await switcher.innerText(),/没有匹配的项目/);
  await input.fill('');await page.waitForTimeout(80);
  await page.keyboard.press('ArrowDown');assert.equal(await page.evaluate(()=>document.activeElement.classList.contains('fw-switcher-row')),true);
  await page.keyboard.press('Escape');await page.waitForTimeout(120);
  assert.equal(await switcher.count(),0);
  await page.screenshot({path:'/tmp/forkwise-redesign/r2-tabs-switcher.png'});
});

test('T12 窄屏 ≤520 无下拉 select，chip 打开全屏 sheet 且无横向溢出',async t=>{
  const page=await pageFor(t,480);
  assert.equal(await page.locator('#projects select').count(),0);
  const chip=page.locator('#projects .ptab-single');assert.equal(await chip.count(),1);assert.equal(await chip.isVisible(),true);
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth);
  assert.equal(overflow,false);
  await chip.click();const switcher=page.locator('.fw-switcher');await switcher.waitFor();
  assert.equal(await switcher.evaluate(el=>el.classList.contains('is-sheet')),true);
  const box=await switcher.boundingBox();assert.ok(box.width>=470);
  await page.screenshot({path:'/tmp/forkwise-redesign/r2-tabs-sheet.png'});
});
