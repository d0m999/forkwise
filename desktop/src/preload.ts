import { contextBridge, ipcRenderer } from "electron";
import { entry, type DesktopBridge, type Travel } from "./bridge";

if (process.isMainFrame && location.href === entry) {
  contextBridge.exposeInMainWorld("forkwise", {
    getServiceStatus: () => ipcRenderer.invoke("service:status"),
    retryService: () => ipcRenderer.invoke("service:retry"),
    readResearch: query => ipcRenderer.invoke("research:read", query),
    applyCommand: request => ipcRenderer.invoke("research:write", request),
    onHistory(callback) {
      const receive = (_: Electron.IpcRendererEvent, direction: Travel) => callback(direction);
      ipcRenderer.on("research:history", receive);
      return () => { ipcRenderer.removeListener("research:history", receive); };
    },
    onClosing(callback) {
      const receive = async (_: Electron.IpcRendererEvent, nonce: string) => {
        let ready = false;
        try { ready = await callback(); } finally { ipcRenderer.send("research:closed", nonce, ready); }
      };
      ipcRenderer.on("research:closing", receive);
      ipcRenderer.send("research:mounted");
      return () => { ipcRenderer.removeListener("research:closing", receive); };
    },
  } satisfies DesktopBridge);
}
