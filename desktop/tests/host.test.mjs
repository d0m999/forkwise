import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const bundle = resolve("dist/Forkwise.app");
const executable = "Contents/MacOS/Forkwise";
const resources = "Contents/Resources/app";

function fingerprint() {
  return [executable, resources + "/node", resources + "/better_sqlite3.node",
    resources + "/skia.darwin-arm64.node", resources + "/bin/age", resources + "/bin/age-keygen",
    resources + "/workspace.cjs", resources + "/w3.sql", resources + "/main.cjs", resources + "/service.cjs", resources + "/preload.cjs", resources + "/renderer.js"]
    .map(file => {
      const path = join(bundle, file);
      return [file, createHash("sha256").update(readFileSync(path)).digest("hex"), statSync(path).mode & 0o7777];
    });
}

function listener(pid) {
  const result = spawnSync("lsof", ["-nP", "-a", "-p", String(pid), "-iTCP", "-sTCP:LISTEN", "-Fn"], { encoding: "utf8" });
  return Number(result.stdout.match(/^n127\.0\.0\.1:(\d+)$/m)?.[1]);
}

async function waitFor(check) {
  for (let i = 0; i < 300; i++) {
    const result = check();
    if (result) return result;
    await delay(100);
  }
  assert.fail("等待桌面应用超时");
}

for (const inspect of [false, true]) {
  test(inspect ? "隐藏窗口权限、服务失联与重试、关窗释放" : "原包服务监听、父进程意外退出", async () => {
    const before = fingerprint();
    const home = mkdtempSync(join(tmpdir(), "fw-host-"));
    const target = inspect ? join(home, "Forkwise.app") : bundle;
    const children = new Map();
    let frozen;
    let host;
    const marker = name => waitFor(() => {
      assert.equal(host.exitCode, null, "观察入口提前退出");
      return statSync(join(home, name), { throwIfNoEntry: false });
    });
    try {
      if (inspect) {
        // 仅测试副本替换入口，实际运行同一份主进程、预加载、渲染和服务产物。
        execFileSync("cp", ["-cR", bundle, target]);
        copyFileSync("tests/inspect.cjs", join(target, resources, "inspect.cjs"));
        writeFileSync(join(target, resources, "package.json"), JSON.stringify({ name: "test", main: "inspect.cjs" }));
      }
      host = spawn(join(target, executable), ["--hidden", "--user-data-dir=" + join(home, "profile")], {
        cwd: home, env: { FW_TEST_OUTPUT: process.env.FW_TEST_OUTPUT, HOME: home, CFFIXED_USER_HOME: home, TMPDIR: home + "/", PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
        stdio: ["ignore", "inherit", "inherit"],
      });
      const exited = once(host, "exit");
      const service = () => waitFor(() => {
        assert.equal(host.exitCode, null, "桌面主进程已退出");
        const result = spawnSync("pgrep", ["-P", String(host.pid), "-x", "node"], { encoding: "utf8" });
        const pid = Number(result.stdout.trim());
        if (!pid) return;
        const port = listener(pid);
        if (port) {
          children.set(pid, port);
          return pid;
        }
      });
      const pid = await service();
      const loaded = execFileSync("lsof", ["-a", "-p", String(pid), "-d", "txt", "-Fn"], { encoding: "utf8" });
      for (const name of ["better_sqlite3.node", "skia.darwin-arm64.node"]) {
        assert.ok(loaded.split("\n").includes("n" + realpathSync(join(target, resources, name))), name);
      }
      console.log("服务已装载随包 SQLite 和 Canvas，age 与 age-keygen 版本自检通过");
      const url = "http://127.0.0.1:" + children.get(pid) + "/status";
      assert.equal((await fetch(url)).status, 401);
      assert.equal((await fetch(url, { headers: { Origin: "https://example.invalid" } })).status, 403);
      if (inspect) {
        writeFileSync(join(home, "probe"), url);
        await marker("ready");
        process.kill(pid, "SIGSTOP");
        frozen = pid;
        await marker("offline");
        assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
        frozen = undefined;
        writeFileSync(join(home, "retry"), "");
        assert.notEqual(await service(), pid);
      } else {
        host.kill("SIGKILL");
      }
      await waitFor(() => host.exitCode !== null || host.signalCode !== null);
      assert.deepEqual(await exited, inspect ? [0, null] : [null, "SIGKILL"]);
    } finally {
      if (frozen && listener(frozen) === children.get(frozen)) {
        // 父进程可能先异常退出。仅清理仍在本次临时目录中运行的冻结服务。
        const files = execFileSync("lsof", ["-a", "-p", String(frozen), "-d", "txt", "-Fn"], { encoding: "utf8" });
        const node = realpathSync(join(target, resources, "node"));
        if (files.split("\n").includes("n" + node)) process.kill(frozen, "SIGKILL");
      }
      if (host?.exitCode === null && host.signalCode === null) {
        host.kill("SIGKILL");
        await once(host, "exit");
      }
      try {
        for (const [pid, port] of children) {
          await waitFor(() => {
            try { process.kill(pid, 0); } catch (error) { return error.code === "ESRCH"; }
          });
          const server = createServer().listen(port, "127.0.0.1");
          await once(server, "listening");
          server.close();
        }
        console.log("已释放进程与端口", [...children]);
      } finally {
        rmSync(home, { recursive: true, force: true });
        assert.deepEqual(fingerprint(), before);
      }
    }
  });
}

test("原包关停时回收准入中冻结的服务及其检查文件", async () => {
  const before = fingerprint();
  const home = mkdtempSync(join(tmpdir(), "fw-opening-"));
  const profile = join(home, "profile");
  const stage = join(profile, "Workspace Admission");
  let host;
  let pid;
  try {
    mkdirSync(profile, { mode: 0o700 });
    const { openWorkspace } = await import("../dist/Forkwise.app/Contents/Resources/app/workspace.cjs");
    const store = openWorkspace(profile);
    try {
      for (let index = 0; index < 500; index++) {
        const id = "synthetic-" + index;
        const project = { id, name: "合成研究", versionId: "v", revision: 1 };
        const receipt = { projectId: id, commandId: "new", revision: 1, changedIds: [id] };
        store.commit({ project, request: "{}", receipt,
          change: { ...receipt, actor: { id: "local", type: "human" }, before: null, after: project, writtenAt: "2026-12-26T00:00:00Z" },
          history: { undo: [], redo: [] }, updates: [{ doc: "canvas", bytes: Buffer.from([0, 0]), previous: "" }] });
      }
    } finally { store.close(); }
    host = spawn(join(bundle, executable), ["--hidden", "--user-data-dir=" + profile], {
      cwd: home, env: { HOME: home, CFFIXED_USER_HOME: home, TMPDIR: home + "/", PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
      stdio: ["ignore", "inherit", "inherit"],
    });
    const exited = once(host, "exit");
    for (let n = 0; n < 3000; n++) {
      if (readdirSync(stage).length) {
        pid = Number(execFileSync("pgrep", ["-P", String(host.pid), "-x", "node"], { encoding: "utf8" }).trim());
        assert.ok(Number.isInteger(pid) && pid > 0);
        process.kill(pid, "SIGSTOP");
        break;
      }
      await delay(5);
    }
    assert.ok(pid && readdirSync(stage).length, "未在准入时冻结");
    console.log("已冻结准入进程", pid, "检查文件数", readdirSync(stage).length);
    host.kill("SIGTERM");
    await waitFor(() => host.exitCode !== null || host.signalCode !== null);
    const code = await exited;
    console.log("原包已退出", code);
    assert.deepEqual(code, [0, null]);
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    pid = undefined;
    assert.deepEqual(readdirSync(stage), []);
    const reopened = openWorkspace(profile);
    try { assert.equal(reopened.readReceipt("synthetic-499", "new").receipt.revision, 1); }
    finally { reopened.close(); }
  } finally {
    if (pid) {
      const files = spawnSync("lsof", ["-a", "-p", String(pid), "-Fn"], { encoding: "utf8" });
      if (files.stdout.includes(profile + "/Workspace/lease")) process.kill(pid, "SIGKILL");
    }
    if (host?.exitCode === null && host.signalCode === null) {
      host.kill("SIGKILL");
      await once(host, "exit");
    }
    rmSync(home, { recursive: true, force: true });
    assert.deepEqual(fingerprint(), before);
  }
});
