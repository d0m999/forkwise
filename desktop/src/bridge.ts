export const entry = "fw://app/index.html";
export type ServiceStatus = "starting" | "ready" | "offline" | "unavailable";
export interface DesktopBridge {
  getServiceStatus(): Promise<ServiceStatus>;
  retryService(): Promise<ServiceStatus>;
}
