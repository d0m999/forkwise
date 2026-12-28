import { app, BrowserWindow, ipcMain, Menu, protocol, session } from "electron";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { entry } from "./bridge";
import { LocalService } from "./connection";

const hidden = process.argv.includes("--hidden");
if (hidden) app.setActivationPolicy("accessory");
app.commandLine.appendSwitch("disable-background-networking");
protocol.registerSchemesAsPrivileged([{ scheme: "fw", privileges: { standard: true, secure: true } }]);

const assets = new Map<string, [string, string]>([
  [entry, ["index.html", "text/html; charset=utf-8"]],
  ["fw://app/renderer.js", ["renderer.js", "text/javascript"]],
  ["fw://app/renderer.css", ["renderer.css", "text/css"]],
]);
const service = new LocalService();

app.whenReady().then(async () => {
  // 研究历史与标题、搜索和对话输入各有自己的撤销范围。
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: "appMenu" },
    { label: "文件", submenu: [{ role: "close" }] },
    { label: "编辑", submenu: [
      { label: "撤销", id: "research.undo", accelerator: "CmdOrCtrl+Z", click: () => contents.send("research:history", "undo") },
      { label: "重做", id: "research.redo", accelerator: "Shift+CmdOrCtrl+Z", click: () => contents.send("research:history", "redo") },
      { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" },
    ] },
    { label: "显示", submenu: [
      { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { role: "togglefullscreen" },
    ] },
    { role: "windowMenu", label: "窗口" },
  ]));
  const local = session.defaultSession;
  local.setPermissionCheckHandler(() => false);
  local.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  local.webRequest.onBeforeRequest(({ url }, respond) => respond({ cancel: !assets.has(url) }));
  local.protocol.handle("fw", async ({ url, method }) => {
    const asset = assets.get(url);
    if (method !== "GET" || !asset) return new Response(null, { status: 403 });
    const [name, type] = asset;
    return new Response(await readFile(join(__dirname, name)), {
      headers: {
        "Content-Type": type,
        "Content-Security-Policy": "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });

  const window = new BrowserWindow({
    title: "见岔（Forkwise）",
    width: 1320, height: 820, minWidth: 320, minHeight: 320,
    show: false,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      devTools: false,
    },
  });
  const contents = window.webContents;
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-frame-navigate", event => event.preventDefault());
  contents.on("will-attach-webview", event => event.preventDefault());

  for (const [channel, operation] of [
    ["service:status", () => service.status()],
    ["service:retry", () => service.start()],
  ] as const) {
    ipcMain.handle(channel, (event, ...args) => {
      if (window.isDestroyed() || event.sender !== contents ||
          event.senderFrame !== contents.mainFrame || event.senderFrame?.url !== entry || args.length) {
        throw new Error("拒绝访问");
      }
      return operation();
    });
  }

  const allowed = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) =>
    !window.isDestroyed() && event.sender === contents &&
    event.senderFrame === contents.mainFrame && event.senderFrame?.url === entry;
  // macOS 遮挡变化也会发 hide。撤权后仅在可信窗口实际可见时重新授权。
  const visibility = () => {
    const visible = !window.isDestroyed() && window.isVisible() && !window.isMinimized() &&
      (process.platform !== "darwin" || !app.isHidden());
    service.setWritable(visible);
    return visible;
  };
  for (const operation of ["read", "write"] as const) {
    ipcMain.handle("research:" + operation, (event, ...args) => {
      if (!allowed(event) || args.length !== 1) throw new Error("DENIED");
      if (operation === "write" && !visibility()) throw new Error("DENIED_HIDDEN");
      return service.request(operation, args[0]);
    });
  }
  window.on("show", visibility);
  window.on("restore", visibility);
  window.on("hide", () => service.setWritable(false));
  window.on("minimize", () => service.setWritable(false));

  let mounted = false;
  let waiting = "";
  let drained = false;
  ipcMain.on("research:mounted", event => { if (allowed(event)) mounted = true; });
  contents.on("render-process-gone", () => {
    mounted = false;
    waiting = "";
    if (window.isDestroyed() || closing) return;
    void window.loadURL(entry);
  });
  window.on("close", event => {
    if (!mounted || drained || contents.isDestroyed() || contents.isCrashed()) return;
    event.preventDefault();
    if (waiting) return;
    waiting = randomUUID();
    contents.send("research:closing", waiting);
  });
  ipcMain.on("research:closed", (event, nonce, ready) => {
    if (!allowed(event) || !waiting || nonce !== waiting) return;
    waiting = "";
    if (ready !== true) { closing = false; return; }
    drained = true;
    window.close();
  });

  await service.start();
  await window.loadURL(entry);
  if (!hidden && !window.isDestroyed()) window.show();
}).catch(async () => {
  // 准入期间关闭窗口会中断 loadURL。不能绕过子服务回收直接退出主进程。
  await service.stop();
  if (!closing) app.exit(1);
});

let closing = false;
app.on("before-quit", () => { closing = true; });
app.on("window-all-closed", () => app.quit());
app.once("will-quit", event => {
  event.preventDefault();
  void service.stop("quit").then(() => app.quit());
});
