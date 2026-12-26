import { contextBridge, ipcRenderer } from "electron";
import { entry, type DesktopBridge } from "./bridge";

if (process.isMainFrame && location.href === entry) {
  contextBridge.exposeInMainWorld("forkwise", {
    getServiceStatus: () => ipcRenderer.invoke("service:status"),
    retryService: () => ipcRenderer.invoke("service:retry"),
  } satisfies DesktopBridge);
}
