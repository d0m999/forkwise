import { execFileSync } from "node:child_process";
import { getRequestListener } from "@hono/node-server";
import { createCanvas } from "@napi-rs/canvas";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { join } from "node:path";
import { MAX_COMMAND } from "./bridge";
import type { Authority } from "./research";
import { openWorkspace } from "./workspace";

if (!process.send || process.versions.node !== "24.4.1" || process.versions.modules !== "137") {
  throw new Error("本机服务需要随包 Node 24.4.1");
}

const context = createCanvas(1, 1).getContext("2d");
context.fillRect(0, 0, 1, 1);
if (context.getImageData(0, 0, 1, 1).data[3] !== 255) throw new Error("画布运行时自检失败");
for (const tool of ["age", "age-keygen"]) {
  const version = execFileSync(join(__dirname, "bin", tool), ["--version"], { encoding: "utf8", timeout: 2000 });
  if (version.trim() !== "v1.4.0") throw new Error("随包工具版本不符");
}

let workspace: ReturnType<typeof openWorkspace>;
try {
  workspace = openWorkspace(process.argv[2]!, process.argv[3]);
} catch {
  process.send({ error: "workspace" });
  process.disconnect();
  throw new Error("无法打开工作台");
}

const token = randomBytes(32).toString("hex");
// 主进程只给当前可见且已获权的窗口发短期写凭据。服务端在事务内再次核验。
let grant = "";
process.on("message", value => {
  if (value && typeof value === "object" && "grant" in value && typeof value.grant === "string") grant = value.grant;
});
const owner = workspace.ownerSession();
const serve = getRequestListener(async (request, { incoming }) => {
  const { headers, method, url } = incoming;
  const address = server.address();
  if (!address || typeof address === "string" ||
      headers.host !== "127.0.0.1:" + address.port || headers.origin !== undefined) {
    return new Response(null, { status: 403 });
  }
  if (headers.authorization !== "Bearer " + token) return new Response(null, { status: 401 });
  if (method === "GET" && url === "/status") return new Response(null, { status: 204 });
  if (method !== "POST" || (url !== "/research/read" && url !== "/research/write" && url !== "/research/receipt")) {
    return new Response(null, { status: 404 });
  }
  const size = Number(headers["content-length"]);
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_COMMAND || headers["content-type"] !== "application/json") {
    return new Response("INVALID_SIZE", { status: 413, headers: { Connection: "close" } });
  }
  const write = url === "/research/write";
  const access: Authority = { id: owner.id, validate(project) {
    if (!process.connected) throw new Error("DENIED");
    if (write && (!grant || headers["x-window"] !== grant)) throw new Error("DENIED_HIDDEN");
    owner.validate(project);
  } };
  try {
    access.validate();
    const value = await request.json();
    if (!write) {
      const query = url === "/research/receipt" ?
        { type: "receipt", projectId: value?.projectId, activation: value?.activation, request: value } : value;
      return Response.json(await workspace.read(query, access));
    }
    if (value?.type === "chat.save") return Response.json(workspace.saveLayout(value, access));
    if (typeof value?.type === "string" && value.type.startsWith("preview.")) {
      return Response.json(await workspace.cache(value, access));
    }
    const receipt = await workspace.execute(value, access);
    return Response.json(receipt);
  } catch (error) {
    const code = error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : "WRITE_FAILED";
    return new Response(code, { status: code === "DENIED" || code === "DENIED_HIDDEN" ? 403 : code === "TEXT_DELETED" ? 404 : 409 });
  }
}, { overrideGlobalObjects: false });
const server = createServer(serve);

process.once("disconnect", () => {
  server.close(() => { try { owner.close(); } finally { workspace.close(); } });
  server.closeAllConnections();
});
server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  if (address && typeof address !== "string" && process.connected) {
    process.send!({ port: address.port, token });
  }
});
