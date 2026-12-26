import { app, BrowserWindow, ipcMain, Menu, protocol, session } from "electron";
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
  // 工作台暂存于内存，不提供会丢弃本次编辑的默认刷新菜单。
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: "appMenu" },
    { label: "文件", submenu: [{ role: "close" }] },
    { role: "editMenu", label: "编辑" },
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
    width: 1320, height: 820, minWidth: 480, minHeight: 420,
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
  void service.stop().then(() => app.quit());
});
