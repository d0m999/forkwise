const { app, BrowserWindow, Menu, session } = require("electron");
const assert = require("node:assert/strict");
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { setTimeout: delay } = require("node:timers/promises");

let focused = false;
app.on("browser-window-focus", (_, win) => {
  focused = true;
  win.hide();
  console.error("观察副本获取了系统焦点");
  app.exit(94);
});
app.on("browser-window-created", (_, win) => {
  assert.equal(win.isVisible(), false);
  win.setFocusable(false);
  win.setOpacity(0);
  win.setIgnoreMouseEvents(true);
  win.setSkipTaskbar(true);
  assert.equal(win.isFocusable(), false);
  assert.equal(win.getOpacity(), 0);
});
// 在主入口注册 whenReady 之前先同步配置默认 Session，保留 Chromium 自身沙箱。
app.whenReady().then(() => {
  session.defaultSession.enableNetworkEmulation({ offline: true });
  console.log("首次导航前已开启默认 Session 离线模拟");
});
app.once("browser-window-created", (_, window) => {
  const contents = window.webContents;
  // 先建立一个空白调试目标，等 Chromium 确认网络状态，再进入打包页。
  const load = window.loadURL.bind(window);
  window.loadURL = async url => {
    await load("about:blank");
    contents.debugger.attach("1.3");
    await contents.debugger.sendCommand("Network.enable");
    await contents.debugger.sendCommand("Network.overrideNetworkState", {
      offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
    });
    console.log("已确认 CDP 离线，加载", url);
    return load(url);
  };
  contents.on("console-message", event => console.log("渲染器", event.message));
  contents.on("did-finish-load", () => {
    if (contents.getURL() === "fw://app/index.html") inspect(window).catch(error => {
      console.error(error);
      app.exit(1);
    });
  });
});
require("./main.cjs");

async function inspect(window) {
  assert.equal(app.isPackaged, true);
  assert.equal(process.versions.electron, "45.8.0");
  assert.equal(process.versions.modules, "150");
  assert.equal(window.isVisible(), false);
  const menu = Menu.getApplicationMenu().items.flatMap(item => item.submenu?.items.map(entry => entry.role) ?? []);
  assert.ok(!menu.includes("reload") && !menu.includes("forcereload"));
  assert.ok(menu.includes("cut") && menu.includes("paste") && !menu.includes("undo"));
  const undo = Menu.getApplicationMenu().getMenuItemById("research.undo");
  assert.ok(undo && Menu.getApplicationMenu().getMenuItemById("research.redo"));
  const contents = window.webContents;
  const run = code => contents.executeJavaScript(code);
  const waitState = async state => {
    for (let i = 0; i < 100; i++) {
      if (await run("document.querySelector('[role=status]')?.dataset.state") === state) return;
      await delay(100);
    }
    throw new Error("未到达状态 " + state + " " + await run("document.body.innerText"));
  };
  await waitState("ready");
  const cdp = (name, args) => contents.debugger.sendCommand(name, args);
  assert.equal(await run("navigator.onLine"), false);
  const wait = async (value, message) => {
    for (let n = 0; n < 100; n++) {
      if (await run(value)) return;
      await delay(40);
    }
    await capture("inspect-error");
    console.log("未达状态", await run(`(async () => {
      const {projects, activation}=await window.forkwise.readResearch({type:"directory"});
      const view=document.querySelector("affine-edgeless-root");
      if(!projects[0]) return [null,document.activeElement.tagName];
      const scene=await window.forkwise.readResearch({type:"project",projectId:projects[0].id,activation});
      return [document.activeElement.tagName, scene.cards.map(c=>[c.title,c.item.pose]),scene.history.undo.map(x=>x.type),
        view?.tagName,view?.store?.spaceDoc?.getMap("blocks")?.size, document.querySelector("fw-reference-card")?.innerHTML];
    })()`));
    assert.fail(message + " " + await run("document.body.innerText"));
  };
  await wait("!!document.querySelector('.welcome .primary')", "没有空白工作台");
  await assert.rejects(run(`window.forkwise.readResearch({ type: 'directory' }).then(dir => window.forkwise.applyCommand({
    type: 'project.create', projectId: 'hidden', name: '隐藏窗口', activation: dir.activation, commandId: 'denied'
  }))`), /DENIED/);
  assert.equal(await run("window.forkwise.readResearch({type:'directory'}).then(d => d.projects.length)"), 0);
  window.showInactive();
  assert.equal(window.isVisible(), true);
  assert.equal(window.getOpacity(), 0);
  assert.equal(window.isFocusable(), false);
  assert.equal(window.isFocused(), false);
  await cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  console.log("隐藏写入已拒绝，观察窗口透明且无系统焦点");
  async function key(code, windowsVirtualKeyCode) {
    for (const type of ["keyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key: code, code, windowsVirtualKeyCode });
    await delay(160);
  }
  async function center(selector) {
    return run(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      const rect = element.getBoundingClientRect();
      return { x: Math.round(rect.x + rect.width/2), y: Math.round(rect.y + rect.height/2) };
    })()`);
  }
  async function click(selector, count = 1) {
    const point = await center(selector);
    for (let n = 1; n <= count; n++) {
      for (const type of ["mousePressed", "mouseReleased"]) {
        await cdp("Input.dispatchMouseEvent", { type, button: "left", ...point, clickCount: n });
      }
    }
    await delay(250);
  }
  async function panels(expected) {
    await delay(200);
    const visible = await run("[...document.querySelectorAll('.panes > :not([hidden], [role=separator])')].map(e => e.className)");
    assert.deepEqual(visible, expected);
    const separators = await run("[...document.querySelectorAll('.panes > [role=separator]:not([hidden])')].map(e => e.className)");
    assert.deepEqual(separators, expected.slice(1).map(panel => panel === "paper" ? "board-resizer" : "chat-divider"));
    assert.equal(await run("document.querySelectorAll('nav [aria-pressed=true]').length"), expected.length === 1 && expected[0] === "codex" ? 0 : 1);
  }
  async function capture(name) {
    if (process.env.FW_TEST_OUTPUT) {
      const image = await contents.capturePage();
      writeFileSync(join(process.env.FW_TEST_OUTPUT, name + ".png"), image.toPNG());
    }
  }
  const body = "需求回升后，先观察库存变化。";
  const draft = "哪些数据可以验证这个判断？";
  const visiblePreview = () => wait("document.querySelector('.canvas:not([hidden]) .reference-card p')?.innerText.trim() === " +
    JSON.stringify(body), "可见卡面未显示正文");
  async function checkDrafts() {
    await visiblePreview();
    const content = await run(`[".reference-card p", "affine-paragraph", "[data-native-chat-prompt-editor]"]
      .map(selector => document.querySelector(selector).innerText.trim())`);
    assert.deepEqual(content, [body, body, draft]);
  }

  await click(".welcome .primary");
  await cdp("Input.insertText", { text: "合成研究" });
  await click("dialog .primary");
  await wait("!!document.querySelector('.create-card')", "没能创建研究");
  await click(".create-card");
  await click(".canvas");
  await wait("document.activeElement.matches('.card-title-editor')", "没能放置卡片");
  await cdp("Input.insertText", { text: "库存何时回落？" });
  assert.equal(await run("document.querySelector('.card-title-editor').value"), "库存何时回落？");
  await key("Enter", 13);
  await wait("document.querySelector('.reference-card strong')?.innerText === '库存何时回落？' && !!document.querySelector('[data-save=saved]')", "标题未提交");
  await panels(["canvas"]);
  assert.equal(await run("!!document.querySelector('affine-edgeless-root edgeless-toolbar-widget')"), true);
  const registrations = ["dv-table-view-ui", "dv-table-view-ui-virtual", "affine-data-view-calendar", "affine-add-block-widget"];
  assert.equal(await run(`${JSON.stringify(registrations)}.every(name => !!customElements.get(name))`), true);
  console.log("已注册", registrations.join(", "));
  await capture("canvas");
  const card = "fw-reference-card";
  const start = await center(card);
  await cdp("Input.dispatchMouseEvent", { ...start, type: "mouseMoved" });
  await cdp("Input.dispatchMouseEvent", { ...start, type: "mousePressed", button: "left", buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 10; i++) {
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", button: "left", buttons: 1, x: start.x + 6*i, y: start.y - 4*i });
    await delay(25);
  }
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", x: start.x + 60, y: start.y - 40, clickCount: 1 });
  await delay(250);
  const moved = await center(card);
  console.log("引用卡拖动", start, moved);
  assert.ok(moved.x - start.x > 35 && start.y - moved.y > 20);
  await click(card);
  const backspace = async () => {
    for (const type of ["keyDown", "keyUp"]) {
      await cdp("Input.dispatchKeyEvent", { type, key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    }
    await delay(180);
  };
  await backspace();
  await wait("!document.querySelector('.reference-card') && !!document.querySelector('[data-save=saved]')", "删除卡片未提交");
  undo.click();
  await wait("!!document.querySelector('.reference-card') && !!document.querySelector('[data-save=saved]')", "菜单撤销删除未成功");
  assert.deepEqual(await center(card), moved);
  await click(card);
  console.log("成功删除研究卡片，菜单撤销已恢复原位");
  const tool = () => run("document.querySelector('affine-edgeless-root').gfx.tool.currentToolName$.value");
  async function press(key, modifiers = 0, text = "") {
    for (const type of ["keyDown", "keyUp"]) {
      await cdp("Input.dispatchKeyEvent", { type, key, modifiers, text: type === "keyDown" ? text : "", code: "Key" + key.toUpperCase(), windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) });
    }
    await delay(150);
  }
  // 只验证浏览器剪切事件被取消，不写系统剪贴板。
  assert.equal(await run(`document.activeElement.dispatchEvent(new ClipboardEvent("cut", { bubbles: true, cancelable: true }))`), false);
  await press("e");
  assert.equal(await tool(), "default");
  await press("p");
  assert.equal(await tool(), "brush");
  const project = `(async () => {
    const {projects, activation} = await window.forkwise.readResearch({type:"directory"});
    return window.forkwise.readResearch({type:"project",projectId:projects[0].id,activation});
  })()`;
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", buttons: 1, x: 270, y: 290, clickCount: 1 });
  for (let i = 1; i <= 10; i++) {
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", button: "left", buttons: 1, x: 270+5*i, y: 290+3*i });
    await delay(20);
  }
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", x: 320, y: 320, clickCount: 1 });
  await wait(project + ".then(s => s.drawings.length === 1 && s.drawings[0].kind === 'stroke')", "画笔未提交");
  console.log("画笔实际笔迹已提交");
  await press("P", 8);
  assert.equal(await tool(), "highlighter");
  await press("e");
  assert.equal(await tool(), "highlighter");
  assert.deepEqual(await run(`(() => {
    const elements = [];
    function collect(root) {
      for (const el of root.querySelectorAll("*")) {
        if (el.tagName === "EDGELESS-ERASER-TOOL-BUTTON" || el.tagName === "EDGELESS-PEN-TOOL-BUTTON") elements.push(el.tagName);
        if (el.shadowRoot) collect(el.shadowRoot);
      }
    }
    collect(document);
    return elements;
  })()`), ["EDGELESS-PEN-TOOL-BUTTON"]);
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await delay(180);
  assert.equal(await tool(), "default");
  console.log("画布 E 未切换工具，普通画笔和荧光笔可用");
  await click(".reference-card strong", 2);
  await wait("document.activeElement.matches('.card-title-editor')", "双击标题未命中");
  await key("Enter", 13);
  await click(".card-tools button:nth-child(2)");
  await panels(["paper"]);
  assert.notEqual(await run("document.activeElement.tagName"), "AFFINE-PAGE-ROOT");
  await click(".paper affine-paragraph");
  assert.equal(await run("document.activeElement.tagName"), "AFFINE-PAGE-ROOT");
  await cdp("Input.insertText", { text: body });
  await press("e", 0, "e");
  assert.equal(await run("document.querySelector('affine-paragraph').innerText.trim()"), body + "e");
  await backspace();
  // 写字板单栏不渲染离屏卡片。先核正文保存，再切换到并排核对卡面。
  await wait("!!document.querySelector('[data-save=saved]') && document.querySelector('.paper affine-paragraph')?.innerText.trim() === " +
    JSON.stringify(body), "写字板正文未保存");
  await click("nav button:nth-child(3)");
  await panels(["canvas", "paper"]);
  await wait("!!document.querySelector('[data-save=saved]') && document.querySelector('.reference-card p')?.innerText.trim() === " + JSON.stringify(body), "正文未保存或卡面未更新");
  await click("nav button:nth-child(2)");
  await panels(["paper"]);
  await click(".paper affine-paragraph");
  async function pasteImage(invalid) {
    await run(`(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 96; canvas.height = 60;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ff3355"; ctx.fillRect(0,0,96,60);
      const blob = await new Promise(resolve => canvas.toBlob(resolve));
      const file = new File([${invalid === "footer" ? "blob, new Uint8Array([0])" : invalid ? '"invalid"' : "blob"}], "test.png", {type:"image/png"});
      const data = new DataTransfer();
      data.items.add(file);
      document.querySelector('affine-page-root').dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    })()`);
  }
  const beforeImage = await run(project + ".then(s => s.project.revision)");
  await pasteImage(true);
  await wait("document.querySelector('[data-save=failed]') && document.querySelector('.feedback')?.textContent.includes('test.png')", "坏图片没有可恢复的失败提示");
  assert.equal(await run(project + ".then(s => s.project.revision)"), beforeImage);
  await click(".feedback button:nth-of-type(1)");
  await wait("!!document.querySelector('[data-save=failed]')", "坏图片重试状态错误");
  await click(".feedback button:nth-of-type(2)");
  await wait("!!document.querySelector('[data-save=saved]')", "移除失败任务后没有恢复");
  assert.equal(await run(project + ".then(s => s.project.revision)"), beforeImage);
  console.log("无效原件失败、重试与移除均未写主库");
  // Chromium 能预览带多余尾字节的 PNG，服务端会拒绝这份不完整的原件。
  await pasteImage("footer");
  await wait("document.querySelector('[data-save=failed]') && document.querySelector('.feedback')?.textContent.includes('移除失败图片')", "服务拒收后无法移除图片");
  await click(".feedback button:first-of-type");
  await wait("document.querySelector('[data-save=saved]') && !document.querySelector('affine-image')", "服务拒收后没能重载原版");
  assert.equal(await run(project + ".then(s => s.project.revision)"), beforeImage);
  assert.equal(await run("document.querySelector('affine-paragraph').innerText.trim()"), body);
  console.log("服务端拒绝原件后，移除失败图片会恢复正文且不产生修订");
  await pasteImage(false);
  await wait(project + ".then(s => s.history.undo.at(-1).type === 'body.edit' && document.querySelector('affine-image') && !!document.querySelector('[data-save=saved]'))", "图片未保存");
  const asset = await run(`(async () => {
    const {projects, activation} = await window.forkwise.readResearch({type:"directory"});
    const scope = { projectId:projects[0].id, activation };
    const scene = await window.forkwise.readResearch({type:"project", ...scope});
    const body = await window.forkwise.readResearch({type:"body", ...scope, id:scene.cards[0].id});
    const block = body.blocks.find(b => b.type === "image");
    return block && window.forkwise.readResearch({type:"asset", ...scope, id:block.assetId});
  })()`);
  assert.equal(asset?.mime, "image/png");
  assert.ok(asset.base64.length > 100);
  assert.equal(await run(project + ".then(s => s.project.revision)"), beforeImage + 1);
  undo.click();
  await wait("!document.querySelector('affine-image') && !!document.querySelector('[data-save=saved]')", "撤销插图失败");
  Menu.getApplicationMenu().getMenuItemById("research.redo").click();
  await wait("document.querySelector('affine-image') && !!document.querySelector('[data-save=saved]')", "重做插图失败");
  assert.equal(await run(project + ".then(s => s.project.revision)"), beforeImage + 3);
  console.log("合成粘贴的正文图片与原件已提交，撤销重做通过");
  await click("nav button:first-child");
  await visiblePreview();
  await click(".reference-card p", 2);
  await panels(["paper"]);
  assert.notEqual(await run("document.activeElement.tagName"), "AFFINE-PAGE-ROOT");
  await click(".paper affine-paragraph");
  assert.equal(await run("document.activeElement.tagName"), "AFFINE-PAGE-ROOT");
  await key("Escape", 27);
  assert.notEqual(await run("document.activeElement.tagName"), "AFFINE-PAGE-ROOT");
  assert.equal(await run("document.querySelector('.paper affine-paragraph').innerText.trim()"), body);
  await panels(["paper"]);
  await click("nav button:nth-child(3)");
  await panels(["canvas", "paper"]);
  await click(".codex-toggle");
  const three = ["canvas", "paper", "codex"];
  await panels(three);
  await click("[data-native-chat-prompt-editor]");
  await cdp("Input.insertText", { text: draft });
  await press("e", 0, "e");
  assert.equal(await run("document.querySelector('[data-native-chat-prompt-editor]').innerText.trim()"), draft + "e");
  await backspace();
  await delay(200);
  await checkDrafts();
  console.log("写字板和 Codex 草稿均可按键输入 e 并退格");
  await capture("three-panes");
  window.setContentSize(880, 680);
  await panels(["paper", "codex"]);
  window.setContentSize(740, 680);
  await panels(["codex"]);
  window.setContentSize(1320, 780);
  await panels(three);
  await click("nav button:first-child");
  await panels(["canvas", "codex"]);
  await click(".codex-toggle");
  await panels(["canvas"]);
  await click("nav button:nth-child(2)");
  await panels(["paper"]);
  await click("nav button:nth-child(3)");
  await click(".codex-toggle");
  await panels(three);
  await checkDrafts();
  console.log("离线渲染、双击后直接输入、卡面回显、独立草稿和缩窗恢复通过");
  session.defaultSession.disableNetworkEmulation();
  await cdp("Network.overrideNetworkState", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await delay(250);
  assert.equal(await run("navigator.onLine"), true);
  assert.deepEqual(await run("Object.keys(window.forkwise).sort()"), ["applyCommand", "getServiceStatus", "onClosing", "onHistory", "readResearch", "retryService"]);
  assert.equal(await run("typeof process + '/' + typeof require"), "undefined/undefined");
  assert.equal(await run("window.forkwise.getServiceStatus()"), "ready");
  assert.equal(await run("window.open('https://example.invalid')"), null);
  await run("location.href = 'fw://app/renderer.js'; void 0");
  await delay(150);
  assert.equal(contents.getURL(), "fw://app/index.html");
  assert.equal(BrowserWindow.getAllWindows().length, 1);
  const renderer = app.getAppMetrics().find(entry => entry.pid === contents.getOSProcessId());
  assert.equal(renderer.sandboxed, true);
  const probeFile = join(process.env.HOME, "probe");
  while (!existsSync(probeFile)) await delay(50);
  const url = readFileSync(probeFile, "utf8");
  assert.equal((await fetch(url)).status, 401);
  assert.equal(await run(`fetch(${JSON.stringify(url)}, { mode: "no-cors" }).then(() => true, () => false)`), false);
  assert.equal(await run("Notification.requestPermission()"), "denied");
  const other = new BrowserWindow({ show: false, webPreferences: { preload: join(__dirname, "preload.cjs"), sandbox: true } });
  await other.loadURL("fw://app/index.html");
  await assert.rejects(other.webContents.executeJavaScript("window.forkwise.getServiceStatus()"), /拒绝访问/);
  await assert.rejects(other.loadURL("fw://app/service.cjs"), /ERR_BLOCKED_BY_CLIENT/);
  await assert.rejects(other.loadURL(pathToFileURL(join(__dirname, "service.cjs")).href), /ERR_BLOCKED_BY_CLIENT/);
  other.destroy();
  writeFileSync(join(process.env.HOME, "ready"), "");
  await waitState("offline");
  writeFileSync(join(process.env.HOME, "offline"), "");
  while (!existsSync(join(process.env.HOME, "retry"))) await delay(100);
  await run("[...document.querySelectorAll('.service button')].find(button => button.textContent === '重新连接').click()");
  await waitState("ready");
  await checkDrafts();
  await click("[data-native-chat-prompt-editor]");
  const token = "[Pasted text](orca-paste:00000000-0000-0000-0000-000000000000)";
  await run(`(() => {
    const data = new DataTransfer();
    data.setData("text/plain", ${JSON.stringify(token)});
    document.querySelector("[data-native-chat-prompt-editor]").dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  })()`);
  await delay(250);
  assert.ok(await run(`document.querySelector("[data-native-chat-prompt-editor]").innerText.includes(${JSON.stringify(token)})`));
  console.log("合成粘贴中的 Orca 引用按原文显示");
  assert.equal(focused, false);
  await delay(400);
  window.close();
}
