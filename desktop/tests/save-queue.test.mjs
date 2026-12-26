import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

// 单独控制两次回执之间的输入时序。真实 IndexedDB、重开和服务事务由桌面入口另验。
const root = mkdtempSync(join(tmpdir(), "fw-save-queue-"));
test.after(() => rmSync(root, { recursive: true, force: true }));
const entry = join(root, "queue.cjs");
await build({
  stdin: { contents: `
    export { SaveQueue } from "./src/save-queue";
    export { MAX_COMMAND } from "./src/bridge";
    export { pageUpdate } from "./src/documents";
    export * as Y from "yjs";
  `, resolveDir: process.cwd() },
  outfile: entry, platform: "node", format: "cjs", bundle: true,
  plugins: [{ name: "test-journal", setup(context) {
    context.onResolve({ filter: /^idb$/ }, () => ({ path: "idb", namespace: "test" }));
    context.onLoad({ filter: /.*/, namespace: "test" }, () => ({ contents: "export function openDB() {}" }));
  } }],
});
const { SaveQueue, MAX_COMMAND, pageUpdate, Y } = createRequire(import.meta.url)(entry);

function fixture(t, apply) {
  const scene = { project: { id: "p", revision: 1 }, drawings: [],
    cards: ["a", "b"].map(id => ({ id, versionId: id + "0", title: "", item: { id: "pose-" + id } })) };
  const states = [], journal = new Map(), writes = [];
  globalThis.window = { setTimeout, forkwise: {
    readResearch: async query => query.type === "receipt" ? null : structuredClone(scene),
    applyCommand: async request => {
      writes.push(request);
      await apply?.(request, scene);
      const card = scene.cards.find(c => c.id === request.id);
      if (card) {
        assert.equal(request.expected, card.versionId);
        card.versionId = request.title;
        card.title = request.title;
      }
      return { projectId: "p", commandId: request.commandId, revision: ++scene.project.revision, versions: { thought: card?.versionId } };
    },
  } };
  t.after(() => { delete globalThis.window; });
  const queue = new SaveQueue("a".repeat(64), structuredClone(scene), async () => {}, state => states.push(state));
  queue.journal.put = async (key, value) => { journal.set(key, value); };
  queue.journal.remove = async (key, draft) => {
    if (!draft || journal.get(key)?.generation === draft.generation) journal.delete(key);
  };
  const title = (card, text) => { queue.type(card, "title", text, []); queue.boundary(); };
  return { queue, scene, states, writes, journal, title };
}

test("空闲 399/400 ms、连续输入 1999/2000 ms 精确分批，输入法组合期间不提交", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const { queue, writes, journal, states } = fixture(t);
  const type = text => queue.type("a", "title", text, []);
  async function tick(milliseconds) {
    clock += milliseconds;
    t.mock.timers.tick(milliseconds);
    await new Promise(resolve => setImmediate(resolve));
  }
  type("开始");
  for (let i = 1; i <= 5; i++) {
    await tick(350);
    type("连续" + i);
  }
  await tick(249);
  assert.equal(clock, 1999);
  assert.equal(writes.length, 0);
  await tick(1);
  assert.deepEqual(writes.map(w => w.title), ["连续5"]);
  type("空闲");
  await tick(399);
  assert.equal(writes.length, 1);
  await tick(1);
  assert.deepEqual(writes.map(w => w.title), ["连续5", "空闲"]);
  assert.equal(writes[0].group, writes[1].group);
  queue.startComposition();
  type("zhong");
  await tick(2100);
  assert.equal(writes.length, 2);
  assert.equal(journal.get("draft:title:a").state, "zhong");
  assert.equal(states.at(-1).status, "saving");
  type("中");
  queue.endComposition();
  assert.ok(await queue.drain());
  assert.deepEqual(writes.map(w => w.title), ["连续5", "空闲", "中"]);
  assert.equal(journal.size, 0);
});

test("恢复时第一张卡已超出删除历史，保留其原稿并继续第二张卡", async t => {
  const { queue, scene, writes, journal, states } = fixture(t);
  const drafts = ["a", "b"].map((card, i) => ({
    kind: "title", card, generation: i + 1, state: "草稿" + card, expected: card + "0", group: card, uploads: [],
  }));
  queue.scene.cards.shift();
  scene.cards.shift();
  queue.initialize({ drafts, pending: [], copies: [], images: [] });
  for (const draft of drafts) await queue.journal.put("draft:title:" + draft.card, draft);
  await queue.retry();
  assert.ok(await queue.drain());
  assert.deepEqual(writes.map(r => r.id), ["b"]);
  assert.deepEqual([...journal.values()].map(v => v.draft), [drafts[0]]);
  assert.equal(scene.cards[0].title, "草稿b");
  assert.equal(queue.recovering("b", "title"), false);
  assert.equal(states.at(-1).status, "saved");
});

test("未发出的损坏正文可以原样留副本，查看不抛异常，也不改写主库", async t => {
  const { queue, journal, writes } = fixture(t);
  const draft = { card: "a", kind: "body", generation: 1, state: "AQEC", expected: "v", group: "g", uploads: [] };
  const read = window.forkwise.readResearch;
  window.forkwise.readResearch = async query => query.type === "body"
    ? { version: "v", state: Buffer.from(pageUpdate({ body: { id: "body:a" } }).native.bytes).toString("base64") }
    : read(query);
  queue.initialize({ drafts: [draft], pending: [], copies: [], images: [] });
  await queue.journal.put("draft:body:a", draft);
  await queue.retry();
  assert.ok(queue.canKeepDraft);
  assert.equal(journal.get("draft:body:a"), draft);
  assert.equal(await queue.cancelCommand(), "a");
  assert.ok(await queue.drain());
  assert.equal(queue.copy(0).draft, undefined);
  assert.equal(queue.copy(0).original, "");
  assert.equal(queue.recovering("a", "body"), false);
  assert.deepEqual([...journal.values()].map(v => v.draft), [draft]);
  assert.equal(writes.length, 0);
});

test("A 在途排入 B、C，B 在途再排入 D，每个本地输入使用紧邻的确认版本", async t => {
  const gates = ["A", "B"].map(() => ({ started: Promise.withResolvers(), resume: Promise.withResolvers() }));
  const { queue, states, journal, title, writes } = fixture(t, async request => {
    const gate = gates[["A", "B"].indexOf(request.title)];
    if (gate) { gate.started.resolve(); await gate.resume.promise; }
  });
  title("a", "A");
  await gates[0].started.promise;
  title("a", "B");
  title("a", "C");
  gates[0].resume.resolve();
  await gates[1].started.promise;
  title("a", "D");
  gates[1].resume.resolve();
  assert.ok(await queue.drain());
  assert.deepEqual(writes.map(r => [r.title, r.expected]), [["A", "a0"], ["B", "A"], ["C", "B"], ["D", "C"]]);
  assert.equal(journal.size, 0);
  assert.equal(states.at(-1).status, "saved");
});

for (const mine of [false, true]) {
  test("甲卡冲突后保留" + (mine ? "本地版" : "已保存版") + "，继续提交在途期间排队的乙卡", async t => {
    const gate = Promise.withResolvers();
    const { queue, scene, states, journal, title, writes } = fixture(t, async (request, scene) => {
      if (request.id !== "a" || request.expected !== "a0") return;
      await gate.promise;
      Object.assign(scene.cards[0], { versionId: "a1", title: "已保存" });
      scene.project.revision++;
      throw new Error("CONFLICT");
    });
    title("a", "甲");
    title("b", "乙");
    gate.resolve();
    assert.equal(await queue.drain(), false);
    assert.equal(states.at(-1).status, "conflict");
    await queue.resolve(mine);
    assert.ok(await queue.drain());
    assert.deepEqual(scene.cards.map(c => c.title), [mine ? "甲" : "已保存", "乙"]);
    assert.equal(writes.filter(r => r.id === "b").length, 1);
    assert.deepEqual([...journal.keys()].map(k => k.split(":")[0]), ["copy"]);
  });
}

test("写入本身未超限但完整 UTF-8 回查信封超限，原请求不能入队或发出", async t => {
  const { queue, writes, journal, states } = fixture(t);
  const drawing = { id: "shape", value: { caption: "中文与引号\"" } };
  const op = { type: "canvas.draw", previous: "a".repeat(64), drawings: [drawing], update: "" };
  const request = { ...queue.scope, commandId: crypto.randomUUID(), ...op };
  const lookup = { ...queue.scope, type: "receipt", request };
  op.update = "A".repeat(MAX_COMMAND + 1 - Buffer.byteLength(JSON.stringify(lookup)));
  assert.ok(Buffer.byteLength(JSON.stringify({ ...request, ...op })) < MAX_COMMAND);
  await queue.command(op);
  assert.equal(states.at(-1).error, "INVALID_SIZE");
  assert.equal(writes.length, 0);
  assert.equal(journal.size, 0);
  assert.equal(queue.canCancelCommand, true);
  assert.equal(queue.canRetry, false);
  await queue.cancelCommand();
  await queue.command({ ...op, update: op.update.slice(1) });
  assert.equal(writes.length, 1);
  assert.equal(Buffer.byteLength(JSON.stringify({ ...lookup, request: writes[0] })), MAX_COMMAND);
  assert.ok(await queue.drain());
});

test("恢复对比保留同文异格式、表格内容和无图注图片身份", t => {
  const { queue } = fixture(t);
  function body(format, cell, image) {
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, pageUpdate({ body: { id: "body:a" } }).native.bytes);
      const blocks = doc.getMap("blocks");
      const get = name => [...blocks.values()].find(b => b.get("sys:flavour") === "affine:" + name);
      get("paragraph").get("prop:text").insert(0, "同一段", { [format]: true });
      const row = new Y.Map([["r", new Y.Map([["order", "a0"]])]]);
      const col = new Y.Map([["c", new Y.Map([["order", "a0"]])]]);
      const cells = new Y.Map([["r:c", new Y.Map([["text", new Y.Text(cell)]])]]);
      for (const [type, props] of [["table", { rows: row, columns: col, cells }], ["image", { sourceId: image, caption: "" }]]) {
        const block = new Y.Map([["sys:id", type], ["sys:flavour", "affine:" + type], ["sys:children", new Y.Array()]]);
        for (const [k, v] of Object.entries(props)) block.set("prop:" + k, v);
        blocks.set(type, block);
        get("note").get("sys:children").push([type]);
      }
      return Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
    } finally { doc.destroy(); }
  }
  const draft = { card: "a", kind: "body", state: body("bold", "甲行", "img-a") };
  queue.initialize({ drafts: [], pending: [], images: [], copies: [
    { draft, time: 1, saved: body("italic", "乙行", "img-b") },
  ] });
  const copy = queue.copy(0);
  assert.match(copy.draft, /bold.*同一段.*甲行.*img-a/s);
  assert.match(copy.original, /italic.*同一段.*乙行.*img-b/s);
});

test("回执未知时不允许取消，查回原号后不再派发一次", async t => {
  const { queue, journal, writes, scene } = fixture(t, async () => { throw new Error("OFFLINE"); });
  await queue.command({ type: "history.undo", expected: 1, action: "one" });
  assert.equal(queue.canCancelCommand, false);
  await queue.cancelCommand();
  const request = writes[0];
  assert.deepEqual(journal.get("pending:" + request.commandId), { request });
  window.forkwise.readResearch = async query => {
    if (query.type !== "receipt") return { ...scene, project: { id: "p", revision: 2 } };
    assert.deepEqual(query.request, request);
    return { commandId: request.commandId, projectId: "p", revision: 2 };
  };
  await queue.retry();
  assert.equal(writes.length, 1);
  assert.equal(journal.size, 0);
  assert.ok(await queue.drain());
});

test("收到随动集合过期后核对原号，回查失联不能抹掉待确认命令", async t => {
  const { queue, journal, writes } = fixture(t, async () => { throw new Error("FOLLOWERS_CHANGED"); });
  await queue.command({ type: "card.delete", id: "a", expected: {}, followers: [] });
  assert.equal(queue.canCancelCommand, true);
  const key = "pending:" + writes[0].commandId;
  const read = window.forkwise.readResearch;
  window.forkwise.readResearch = async () => { throw new Error("OFFLINE"); };
  await queue.cancelCommand();
  assert.ok(queue.paused);
  assert.deepEqual(journal.get(key).request, writes[0]);
  assert.equal(queue.canCancelCommand, false);
  window.forkwise.readResearch = read;
  await queue.retry();
  assert.deepEqual(writes[1], writes[0]);
  assert.equal(queue.canCancelCommand, true);
  await queue.cancelCommand();
  assert.ok(await queue.drain());
  assert.equal(journal.size, 0);
});
