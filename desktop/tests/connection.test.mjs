import assert from "node:assert/strict";
import children from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { build } from "esbuild";

// 精确交错业务和探针，只替换 Electron 路径、子进程和网络。真实进程冻结与重连由宿主测试覆盖。
const root = mkdtempSync(join(tmpdir(), "fw-connection-"));
test.after(() => rmSync(root, { recursive: true, force: true }));
const entry = join(root, "connection.cjs");
await build({
  entryPoints: ["src/connection.ts"], outfile: entry, platform: "node", format: "cjs", bundle: true,
  plugins: [{ name: "test-profile", setup(context) {
    context.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "test" }));
    context.onLoad({ filter: /.*/, namespace: "test" }, () => ({ contents: "export const app = { getPath: () => __dirname }" }));
  } }],
});
const { LocalService } = createRequire(import.meta.url)(entry);

async function fixture(t, listening = true) {
  const calls = [], workers = [], timers = new Map();
  t.mock.method(children, "fork", () => {
    const child = Object.assign(new EventEmitter(), {
      pid: workers.length + 1, connected: true, exitCode: null, signalCode: null, send() {},
      disconnect() {
        this.connected = false;
        this.emit("disconnect");
        queueMicrotask(() => { this.exitCode = 0; this.emit("exit", 0); });
      },
    });
    workers.push(child);
    if (listening) queueMicrotask(() => child.emit("message", { port: 5000 + child.pid, token: "a".repeat(64) }));
    return child;
  });
  t.mock.method(AbortSignal, "timeout", ms => {
    const timer = new AbortController();
    timers.set(timer.signal, { ms, timer });
    return timer.signal;
  });
  t.mock.method(globalThis, "fetch", (url, { signal }) => {
    const { ms, timer } = timers.get(signal), pending = Promise.withResolvers();
    signal.addEventListener("abort", () => pending.reject(signal.reason), { once: true });
    const route = new URL(url).pathname;
    assert.equal(ms, route === "/status" ? 2000 : 30000);
    calls.push({ route, timeout: () => timer.abort(new DOMException("超时", "TimeoutError")),
      reply: status => pending.resolve({ ok: status < 400, status, json: () => ({ answer: "ok" }) }) });
    return pending.promise;
  });
  const service = new LocalService();
  assert.equal(await service.start(), "starting");
  service.setWritable(true);
  t.after(() => service.stop());
  return { service, calls, workers };
}

test("连续可写时不轮换窗口凭据，隐藏后停止写入，重新显示才重新授权", async t => {
  const { service, workers, calls } = await fixture(t);
  const sent = t.mock.method(workers[0], "send");
  service.setWritable(true);
  assert.equal(sent.mock.callCount(), 0);
  service.setWritable(false);
  service.setWritable(false);
  await assert.rejects(service.request("write", {}), /DENIED_HIDDEN/);
  assert.equal(calls.length, 0);
  assert.equal(sent.mock.callCount(), 1);
  assert.equal(sent.mock.calls[0].arguments[0].grant, "");
  service.setWritable(true);
  service.setWritable(true);
  assert.equal(sent.mock.callCount(), 2);
  assert.ok(sent.mock.calls[1].arguments[0].grant);
  const write = service.request("write", {});
  calls[0].reply(200);
  await write;
});

for (const order of ["先写入", "先探测", "超时回调前读完"]) {
  test("繁忙时探针超时，等同会话业务完成后重新核对 204 · " + order, async t => {
    const { service, calls, workers } = await fixture(t);
    const first = order === "先写入";
    const probe = !first && service.status();
    const work = service.request(first ? "write" : "read", { type: "project" });
    const state = probe || service.status();
    const request = calls[first ? 0 : 1], ping = calls[first ? 1 : 0];
    if (order === "超时回调前读完") { request.reply(200); await work; }
    ping.timeout();
    await nextTurn();
    assert.ok(workers[0].connected);
    if (order !== "超时回调前读完") {
      assert.equal(calls.length, 2);
      request.reply(200);
    }
    assert.deepEqual(await work, { answer: "ok" });
    await nextTurn();
    assert.equal(calls[2].route, "/status");
    calls[2].reply(204);
    assert.equal(await state, "ready");
  });
}

test("复探仍超时，后来的业务不会延长失联等待", async t => {
  const { service, calls, workers } = await fixture(t);
  const first = service.request("read", {}), state = service.status();
  calls[1].timeout();
  await nextTurn();
  const later = service.request("read", {});
  calls[0].reply(200);
  await first;
  await nextTurn();
  assert.equal(calls[3].route, "/status");
  calls[3].timeout();
  assert.equal(await state, "offline");
  assert.equal(workers[0].connected, false);
  calls[2].reply(200);
  await assert.rejects(later, /OFFLINE/);
});

test("忙时认证拒绝直接断开，旧探针迟到不能关闭新服务", async t => {
  const { service, calls, workers } = await fixture(t);
  const work = service.request("write", {}), old = service.status(), denied = service.status();
  calls[2].reply(401);
  assert.equal(await denied, "offline");
  assert.equal(workers[0].exitCode, 0);
  assert.equal(await service.start(), "starting");
  calls[1].timeout();
  assert.equal(await old, "offline");
  calls[0].reply(200);
  await assert.rejects(work, /OFFLINE/);
  assert.ok(workers[1].connected);
  assert.equal(calls.length, 3);
});

for (const [reason, ready, exitAt, bound] of [
  ["quit", true, 3200, 10000], ["quit", true, 0, 10000],
  ["quit", false, 0, 2000], ["failure", true, 0, 2000],
]) {
  test(`关库 ${reason} / 已准入 ${ready} / ${exitAt || "未主动"}退出，回收上限 ${bound} ms`, async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { service, workers } = await fixture(t, ready);
    const child = workers[0], signals = [];
    child.disconnect = () => { child.connected = false; child.emit("disconnect"); };
    child.kill = signal => { signals.push(signal); child.emit("exit", null, signal); };
    const done = service.stop(reason);
    assert.equal(service.stop(), done);
    if (exitAt) {
      t.mock.timers.tick(exitAt);
      child.emit("exit", 0);
      t.mock.timers.tick(bound);
      assert.deepEqual(signals, []);
    } else {
      t.mock.timers.tick(bound - 1);
      assert.deepEqual(signals, []);
      t.mock.timers.tick(1);
      assert.deepEqual(signals, ["SIGKILL"]);
    }
    await done;
  });
}
