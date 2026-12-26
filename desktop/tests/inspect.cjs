const { app, BrowserWindow, Menu, session } = require("electron");
const assert = require("node:assert/strict");
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { setTimeout: delay } = require("node:timers/promises");

let focused = false;
app.on("browser-window-focus", () => { focused = true; });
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
  assert.ok(menu.includes("cut") && menu.includes("paste") && menu.includes("undo"));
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
  await cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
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
    const visible = await run("[...document.querySelectorAll('.panes > :not([hidden])')].map(e => e.className)");
    assert.deepEqual(visible, expected);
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
  async function checkDrafts() {
    const content = await run(`[".reference-card p", "affine-paragraph", "[data-native-chat-prompt-editor]"]
      .map(selector => document.querySelector(selector).innerText.trim())`);
    assert.deepEqual(content, [body, body, draft]);
  }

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
  assert.deepEqual(await center(card), moved);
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
  await click(card, 2);
  await panels(["paper"]);
  assert.equal(await run("document.activeElement.tagName"), "AFFINE-PAGE-ROOT");
  await cdp("Input.insertText", { text: body });
  await press("e", 0, "e");
  assert.equal(await run("document.querySelector('affine-paragraph').innerText.trim()"), body + "e");
  await backspace();
  await delay(200);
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
  assert.deepEqual(await run("Object.keys(window.forkwise).sort()"), ["getServiceStatus", "retryService"]);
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
  await run("document.querySelector('.service button').click()");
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
