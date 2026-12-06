// R2 合入收尾：9 项指定修复的严格浏览器回归。
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,path.resolve(__dirname,'../../../frontend')]}));
const preview=new URL(process.argv[2]||'http://127.0.0.1:48933/');preview.searchParams.set('isolated','1');preview.searchParams.set('agent-demo','1');
let browser;
async function pageFor(t,width=1440,height=900){
  if(!browser)browser=await chromium.launch({channel:'chrome'});t.after(()=>{});
  const page=await browser.newPage({viewport:{width,height}});page.setDefaultTimeout(8000);const errors=[];page.on('pageerror',error=>{errors.push(error.message);console.log('PAGEERROR',error.stack||error.message)});page.on('requestfailed',request=>console.log('REQUESTFAILED',request.url(),request.failure()?.errorText));page.on('response',response=>{if(response.status()>=400)console.log('HTTPERROR',response.status(),response.url())});t.after(()=>{assert.deepEqual(errors,[])});t.after(()=>page.close());
  await page.goto(preview.href);await page.locator('#agent-draft').waitFor();return page;
}
async function selectConversation(page,id){await page.locator('#agent-list-toggle').click();await page.locator(`#agent-list-view [data-agent-session="${id}"]`).click();await page.waitForTimeout(50)}
async function closePanel(page){if(await page.locator('#agentHost').isVisible())await page.locator('#agent-collapse').click()}
async function enableFailure(page){await page.locator('#agent-more').click();await page.locator('[data-agent-menu="simulate-failure"]').click()}
const css=(locator,property)=>locator.evaluate((el,p)=>getComputedStyle(el).getPropertyValue(p),property);

test.after(async()=>{if(browser)await browser.close()});

test('P0-1 顶栏只聚焦；重置需确认并可撤销草稿、新会话和固定项',async t=>{
  const page=await pageFor(t);
  await page.locator('#agent-new').click();await page.locator('#agent-draft').fill('不应被入口重置的草稿');
  await page.locator('[data-node="card-3"]').click({button:'right'});await page.getByRole('menuitem',{name:'固定到本对话',exact:true}).click();
  await page.locator('#agentDemo').click();assert.equal(await page.locator('#agent-draft').innerText(),'不应被入口重置的草稿');assert.equal(await page.evaluate(()=>document.activeElement.id),'agent-draft');
  await page.locator('#agent-more').click();await page.locator('[data-agent-menu="reset-demo"]').click();
  const dialog=page.locator('[data-agent-overlay="reset"]');assert.match(await dialog.innerText(),/草稿/);assert.match(await dialog.innerText(),/新会话/);assert.match(await dialog.innerText(),/固定项/);
  await page.locator('#agent-reset-confirm').click();assert.equal(await page.locator('#agent-draft').innerText(),'');assert.match(await page.locator('.agent-title').innerText(),/^INTC/);
  await page.getByRole('button',{name:'撤销重置',exact:true}).click();assert.equal(await page.locator('#agent-draft').innerText(),'不应被入口重置的草稿');assert.match(await page.locator('.agent-title').innerText(),/新对话/);assert.match(await page.locator('details.agent-fixed').innerText(),/1 项/);
});

test('P0-2 卡片 roving 焦点、方向键、Space、Enter、Delete/撤销及菜单等价',async t=>{
  const page=await pageFor(t);await closePanel(page);
  const first=page.locator('[data-node="card-1"]'),second=page.locator('[data-node="card-2"]');
  assert.equal(await first.getAttribute('role'),'button');assert.equal(await first.getAttribute('tabindex'),'0');
  await first.focus();await first.press('ArrowRight');assert.equal(await second.evaluate(el=>el===document.activeElement),true);
  await second.press('Space');assert.deepEqual(await page.evaluate(()=>window.FW.state.selected),['card-2']);
  await second.press('Enter');assert.equal(await page.locator('#fp-title').inputValue(),'把进展与预期分开');await page.locator('#fp-close').click();
  await page.locator('[data-node="card-3"]').focus();await page.locator('[data-node="card-3"]').press('Space');await page.locator('[data-node="card-3"]').press('Delete');assert.equal(await page.locator('[data-node="card-3"]').count(),0);await page.keyboard.press('ControlOrMeta+z');assert.equal(await page.locator('[data-node="card-3"]').count(),1);
  await page.locator('[data-node="card-3"]').focus();await page.locator('[data-node="card-3"]').press('Space');await page.locator('#objectBar [data-action="more"]').click();assert.equal(await page.getByRole('menuitem',{name:'打开写字板',exact:true}).count(),1);assert.equal(await page.getByRole('menuitem',{name:'删除所选对象',exact:true}).count(),1);
  await page.keyboard.press('Escape');await first.focus();await page.screenshot({path:'/tmp/forkwise-redesign/r2-fix-keyboard-card.png'});
});

test('P0-3 已处理审批在320/360/400/520及全宽保持单行头与下移命令',async t=>{
  const page=await pageFor(t,1600,900);
  for(const width of [320,360,400,520]){
    await page.setViewportSize({width,height:900});const card=page.locator('[data-message-id="finance-receipt-0"]'),head=card.locator('.agent-request-heading'),title=card.locator('h3'),command=card.locator('.agent-command');
    const [h,tb,cb,hb]=await Promise.all([head.boundingBox(),title.boundingBox(),command.boundingBox(),card.boundingBox()]);assert.ok(tb.height<=22&&tb.width>=39,`标题 ${width}px: ${JSON.stringify(tb)}`);assert.equal(await css(title,'white-space'),'nowrap');assert.ok(cb.y>=h.y+h.height+11);assert.ok(Math.abs(cb.width-(hb.width-30))<=1.5);
    if(width===320||width===400){await card.scrollIntoViewIfNeeded();await page.screenshot({path:`/tmp/forkwise-redesign/r2-fix-receipt-${width}.png`});}
  }
  await page.setViewportSize({width:1440,height:900});await page.locator('#agent-expand').click();assert.equal(await page.locator('#agent-expand').getAttribute('aria-pressed'),'true');const title=page.locator('[data-message-id="finance-receipt-0"] h3');assert.equal(await css(title,'white-space'),'nowrap');
});

test('P0-4 外传禁用/可用态与16px勾选热区明确',async t=>{
  const page=await pageFor(t);await selectConversation(page,'external-demo');await page.locator('#agent-draft').fill('核对这两份材料');await page.locator('#agent-primary').click();
  const button=page.locator('[data-agent-export="confirm"]'),auth=page.locator('#agent-export-auth');assert.equal(await button.isDisabled(),true);assert.equal(await css(button,'background-color'),'rgb(233, 225, 215)');assert.equal(await css(button,'color'),'rgb(138, 123, 109)');assert.equal(await css(button,'border-top-color'),'rgb(222, 212, 199)');
  const box=await auth.boundingBox();assert.equal(box.width,16);assert.equal(box.height,16);assert.ok((await auth.evaluate(el=>el.closest('label').getBoundingClientRect().height))>=24);await page.screenshot({path:'/tmp/forkwise-redesign/r2-fix-export-disabled.png'});
  await auth.check();await page.waitForTimeout(200);assert.equal(await button.isEnabled(),true);assert.equal(await css(button,'background-color'),'rgb(243, 172, 100)');await button.hover();await page.waitForTimeout(200);assert.equal(await css(button,'background-color'),'rgb(233, 155, 78)');await page.screenshot({path:'/tmp/forkwise-redesign/r2-fix-export-enabled.png'});
});

test('P0-5 写字板与搜索辅助文字达到指定颜色和字号',async t=>{
  const page=await pageFor(t);await page.locator('.agent-source-open').first().click();
  for(const selector of ['#fp-save','.fp-eyebrow','.fp-doc-footer']){const el=page.locator(selector);assert.equal(await css(el,'color'),'rgb(111, 113, 107)',selector);assert.ok(parseFloat(await css(el,'font-size'))>=11,selector);assert.ok(parseFloat(await css(el,'line-height'))>=16,selector)}
  await page.locator('#fp-close').click();await page.locator('#search').click();const foot=page.locator('.fp-search-foot');assert.equal(await css(foot,'color'),'rgb(111, 113, 107)');assert.ok(parseFloat(await css(foot,'font-size'))>=12);assert.ok(parseFloat(await css(foot,'line-height'))>=18);
});

test('P1-6 失败卡保留部分内容；空草稿自动恢复，重试不复制用户回合',async t=>{
  const page=await pageFor(t);await enableFailure(page);await page.locator('#agent-draft').fill('失败快照原始问题');await page.locator('#agent-primary').click();
  const error=page.locator('.agent-error').last();await error.waitFor();assert.match(await error.innerText(),/模拟连接中断/);assert.match(await page.locator('.agent-turn-divider').last().innerText(),/生成失败 · 保留当前内容/);assert.doesNotMatch(await page.locator('.agent-message-ai').last().innerText(),/失败原因/);assert.ok((await page.locator('.agent-message-ai').last().locator('.agent-message-text').innerText()).length>0);assert.equal(await page.locator('#agent-draft').innerText(),'失败快照原始问题');assert.equal(await page.locator('.agent-message-user').count(),3);await page.screenshot({path:'/tmp/forkwise-redesign/r2-fix-failure.png'});
  await error.locator('[data-agent-retry]').click();await page.locator('.agent-message-ai:not(.agent-message-streaming)').last().waitFor();assert.equal(await page.locator('.agent-message-user').count(),3);assert.ok(await page.locator('.agent-message-ai').count()>=4);
});

test('P1-6 新草稿不被失败恢复覆盖，重试只复用失败快照',async t=>{
  const page=await pageFor(t);await enableFailure(page);await page.locator('#agent-draft').fill('原始失败问题');await page.locator('#agent-primary').click();await page.locator('#agent-draft').fill('独立的新草稿');const error=page.locator('.agent-error').last();await error.waitFor();assert.equal(await page.locator('#agent-draft').innerText(),'独立的新草稿');
  await error.locator('[data-agent-restore]').click();assert.equal(await page.locator('#agent-draft').innerText(),'原始失败问题');await page.locator('#agent-draft').fill('保留给下一轮');await error.locator('[data-agent-retry]').click();assert.equal(await page.locator('#agent-draft').innerText(),'保留给下一轮');
});

test('P1-7 新空卡提供写正文动作，工具栏主操作有文字',async t=>{
  const page=await pageFor(t);await closePanel(page);const tool=page.locator('#toolDock [data-tool="card"]');await tool.focus();await tool.press('Enter');await tool.press('Enter');const title=page.locator('[contenteditable="true"][aria-label="卡片标题"]');await title.fill('键盘新建的研究卡');await title.press('Enter');
  const write=page.getByRole('button',{name:'写正文',exact:true});assert.equal(await write.isVisible(),true);await page.screenshot({path:'/tmp/forkwise-redesign/r2-fix-empty-card.png'});await write.click();assert.equal(await page.locator('#fp-title').inputValue(),'键盘新建的研究卡');await page.locator('#fp-close').click();assert.match(await page.locator('#objectBar [data-action="edit"]').innerText(),/写字板/);
});

test('P1-8 模型菜单向上8px、左对齐、168px且选项36px',async t=>{
  const page=await pageFor(t,1440,900);await page.locator('#agent-model').click();await page.waitForTimeout(220);const trigger=await page.locator('#agent-model').boundingBox(),menu=await page.locator('.agent-model-menu').boundingBox();assert.equal(menu.width,168);assert.ok(Math.abs(menu.x-trigger.x)<=1);assert.ok(Math.abs(menu.y+menu.height-(trigger.y-8))<=1);for(const option of await page.locator('.agent-model-menu [role="menuitemradio"]').all())assert.equal((await option.boundingBox()).height,36);assert.match(await page.locator('.agent-model-menu [aria-checked="true"]').innerText(),/✓/);
  // 无勾选项（Terra）名称不得被 span:last-child 残留规则推到右缘：两项名称左缘一致。
  const nameXs=await page.locator('.agent-model-menu [data-agent-model] > span:first-of-type').evaluateAll(els=>els.map(e=>Math.round(e.getBoundingClientRect().x)));assert.equal(nameXs[0],nameXs[1]);await page.screenshot({path:'/tmp/forkwise-redesign/r2-fix-model-menu.png'});
});

test('P1-9 来源编号在侧栏与全宽均保持26×20紧凑尺寸',async t=>{
  const page=await pageFor(t,1600,900);for(const full of [false,true]){if(full)await page.locator('#agent-expand').click();const sources=page.locator('.agent-source-number');assert.equal(await sources.count(),2);for(const source of await sources.all()){const box=await source.boundingBox();assert.equal(box.width,26);assert.equal(box.height,20);assert.equal(await css(source,'font-size'),'11px');assert.equal(await css(source,'line-height'),'16px');assert.equal(await css(source,'flex-shrink'),'0')}assert.equal(await css(page.locator('.agent-source-inline'),'column-gap'),'6px');}await page.screenshot({path:'/tmp/forkwise-redesign/r2-fix-sources-full.png'});
});
