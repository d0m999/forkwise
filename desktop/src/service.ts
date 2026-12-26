import { execFileSync } from "node:child_process";
import { getRequestListener } from "@hono/node-server";
import { createCanvas } from "@napi-rs/canvas";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { join } from "node:path";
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
const serve = getRequestListener((_request, { incoming }) => {
  const { headers, method, url } = incoming;
  const address = server.address();
  if (!address || typeof address === "string" ||
      headers.host !== "127.0.0.1:" + address.port || headers.origin !== undefined) {
    return new Response(null, { status: 403 });
  }
  if (headers.authorization !== "Bearer " + token) return new Response(null, { status: 401 });
  return new Response(null, { status: method === "GET" && url === "/status" ? 204 : 404 });
}, { overrideGlobalObjects: false });
const server = createServer(serve);

process.once("disconnect", () => {
  server.close(() => workspace.close());
  server.closeAllConnections();
});
server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  if (address && typeof address !== "string" && process.connected) {
    process.send!({ port: address.port, token });
  }
});
