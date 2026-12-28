import { randomBytes } from "node:crypto";
import { clearAdmission } from "./admission-files";
import { app } from "electron";
import { fork, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { MAX_COMMAND, type ServiceStatus } from "./bridge";

interface Session {
  child: ChildProcess;
  endpoint?: { port: number; token: string };
  requests: Set<Promise<unknown>>;
  started: number;
}

export class LocalService {
  private grant = "";
  private failed: ServiceStatus = "offline";
  private current: Session | undefined;

  private closing: Promise<void> = Promise.resolve();

  async start(): Promise<ServiceStatus> {
    await this.closing;
    if (this.current) return this.status();
    this.failed = "offline";
    const profile = app.getPath("userData");
    const attempt = randomBytes(16).toString("hex");
    const child = fork(join(__dirname, "service.cjs"), [profile, attempt], {
      execPath: join(__dirname, "node"),
      execArgv: [],
      env: { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR },
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    const session: Session = { child, requests: new Set(), started: 0 };
    this.current = session;
    // 核对完整历史不使用短连接超时。只在服务监听成功后探测回环状态。
    const disconnected = () => {
      this.stop("failure", session);
    };
    child.once("error", disconnected);
    child.once("exit", () => {
      try { clearAdmission(join(profile, "Workspace Admission"), attempt); }
      catch { this.failed = "unavailable"; }
      disconnected();
    });
    child.once("disconnect", disconnected);
    child.once("message", message => {
      if (session !== this.current) return;
      if (message && typeof message === "object" && "error" in message && message.error === "workspace") {
        this.failed = "unavailable";
        this.stop("failure", session);
        return;
      }
      if (!message || typeof message !== "object" || !("port" in message) || !("token" in message)) {
        this.stop("failure", session);
        return;
      }
      const { port, token } = message;
      if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535 ||
          typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) {
        this.stop("failure", session);
        return;
      }
      session.endpoint = { port, token };
      child.send({ grant: this.grant });
    });
    return "starting";
  }

  setWritable(allowed: boolean) {
    if (allowed === !!this.grant) return;
    this.grant = allowed ? randomBytes(16).toString("hex") : "";
    if (this.current?.child.connected) this.current.child.send({ grant: this.grant });
  }

  async request(operation: "read" | "write", input: unknown) {
    const session = this.current;
    if (!session?.endpoint) throw new Error("OFFLINE");
    if (operation === "write" && !this.grant) throw new Error("DENIED_HIDDEN");
    const { port, token } = session.endpoint;
    let route: "read" | "write" | "receipt" = operation;
    // 旧版可能已发出接近上限的命令。仅兼容回查可把原命令本身作为 HTTP 正文，
    // 不放宽普通读写的大小上限，也不允许借此丢掉外层作用域或附加字段。
    if (operation === "read" && input && typeof input === "object" && "legacyReceipt" in input && input.legacyReceipt === true) {
      const { type, projectId, activation, request, legacyReceipt, ...extra } = input as Record<string, unknown>;
      if (type !== "receipt" || Object.keys(extra).length || !request || typeof request !== "object") throw new Error("INVALID_QUERY");
      if (!("projectId" in request) || request.projectId !== projectId ||
          !("activation" in request) || request.activation !== activation) throw new Error("DENIED");
      route = "receipt";
      input = request;
    }
    const body = JSON.stringify(input);
    if (!body || Buffer.byteLength(body) > MAX_COMMAND) throw new Error("INVALID_SIZE");
    const pending = fetch("http://127.0.0.1:" + port + "/research/" + route, {
      method: "POST", body, redirect: "error", signal: AbortSignal.timeout(30_000),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", "X-Window": this.grant },
    }).catch(() => { throw new Error("OFFLINE"); }).then(async reply => {
      if (session !== this.current) throw new Error("OFFLINE");
      if (!reply.ok) throw new Error(await reply.text());
      return reply.json();
    });
    session.started++;
    session.requests.add(pending);
    try { return await pending; }
    finally { session.requests.delete(pending); }
  }

  async status(): Promise<ServiceStatus> {
    const session = this.current;
    if (!session) return this.failed;
    if (!session.endpoint) return "starting";
    const { port, token } = session.endpoint;
    const busy = session.requests.size > 0;
    const started = session.started;
    for (let attempt = 0; attempt < 2 && session === this.current; attempt++) {
      const signal = AbortSignal.timeout(2000);
      try {
        const response = await fetch("http://127.0.0.1:" + port + "/status", {
          headers: { Authorization: "Bearer " + token }, redirect: "error", signal,
        });
        if (response.status === 204 && session === this.current) return "ready";
        break;
      } catch (error) {
        // 大正文事务可能占满服务事件循环。仅与业务重叠的首次超时允许复探，
        // 等待当时在途的请求各自结束（原限时 30 秒），后续新请求不延长等待。
        if (attempt || !signal.aborted || signal.reason !== error || session !== this.current ||
            (!busy && started === session.started)) break;
        await Promise.allSettled(session.requests);
      }
    }
    await this.stop("failure", session);
    return "offline";
  }

  stop(reason: "failure" | "quit" = "failure", session = this.current) {
    if (!session || session !== this.current) return this.closing;
    this.current = undefined;
    const { child } = session;
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      // 正常退出时已准入的服务要核对最终清单及文件摘要。故障或准入中冻结仍快速回收。
      const grace = reason === "quit" && session.endpoint ? 10_000 : 2000;
      this.closing = new Promise<void>(resolve => {
        const deadline = setTimeout(() => child.kill("SIGKILL"), grace);
        child.once("exit", () => { clearTimeout(deadline); resolve(); });
        if (child.connected) child.disconnect();
      });
    }
    return this.closing;
  }
}
