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
  queue.journal.put = async (key, value, settle) => {
    journal.set(key, value);
    if (settle?.request) journal.delete("pending:" + settle.request.commandId);
    if (settle?.draft) await queue.journal.remove("draft:" + settle.draft.kind + ":" + settle.draft.card, settle.draft);
  };
  queue.journal.remove = async (key, draft) => {
    const saved = journal.get(key);
    if (!draft || (saved?.generation === draft.generation && saved.group === draft.group)) journal.delete(key);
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
  assert.equal(queue.copy(0).hasSaved, false);
  await queue.compareCopy(0, false);
  assert.equal(states.at(-1).status, "saved");
});

test("冲突副本中真实的空标题可恢复，旧稿无法证明有已保存版时禁止恢复为空", async t => {
  const { queue, scene, title, states } = fixture(t, async (req, db) => {
    if (req.expected !== "a0") return;
    db.cards[0].versionId = "a1";
    db.project.revision++;
    throw new Error("CONFLICT");
  });
  title("a", "新标题");
  assert.equal(await queue.drain(), false);
  await queue.resolve(true);
  assert.equal(scene.cards[0].title, "新标题");
  assert.equal(queue.copy(0).hasSaved, true);
  assert.equal(queue.copy(0).original, "");
  await queue.compareCopy(0, false);
  assert.equal(states.at(-1).status, "conflict");
  await queue.resolve(true);
  assert.equal(scene.cards[0].title, "");
  queue.initialize({ drafts: [], pending: [], images: [], copies: [
    { draft: { card: "a", kind: "title", state: "历史副本" }, saved: "", time: 1 },
  ] });
  assert.equal(queue.copy(0).hasSaved, false);
});

for (const interrupt of [false, true]) {
  test("甲卡在途删除，乙一、乙二按边界写入" + (interrupt ? "，乙一断线重建后保留乙二" : ""), async t => {
    const started = Promise.withResolvers(), gate = Promise.withResolvers();
    let offline = interrupt;
    const { queue, scene, journal, writes, states, title } = fixture(t, async (request, db) => {
      if (request.id === "a") {
        started.resolve();
        await gate.promise;
        db.cards.shift();
        db.project.revision++;
        throw new Error("DELETED");
      }
      if (offline && request.title === "乙一") { offline = false; throw new Error("OFFLINE"); }
    });
    title("a", "甲");
    await started.promise;
    title("a", "甲新");
    title("b", "乙一");
    title("b", "乙二");
    gate.resolve();
    assert.equal(await queue.drain(), !interrupt);
    assert.equal(queue.copyCount, 1);
    assert.equal(queue.copy(0).draft, "甲新");
    if (interrupt) {
      assert.equal(journal.get("draft:title:b").state, "乙二");
      const restored = new SaveQueue(queue.scope.activation, structuredClone(scene), async () => {}, state => states.push(state));
      restored.journal.put = queue.journal.put;
      restored.journal.remove = queue.journal.remove;
      const load = prefix => structuredClone([...journal].filter(([k]) => k.startsWith(prefix)).map(([, v]) => v));
      restored.initialize({ drafts: load("draft:"), pending: load("pending:"), copies: load("copy:"), images: [] });
      await restored.retry();
      assert.ok(await restored.drain());
      assert.deepEqual(writes[2], writes[1]);
    }
    assert.deepEqual(writes.map(w => w.title), interrupt ? ["甲", "乙一", "乙一", "乙二"] : ["甲", "乙一", "乙二"]);
    assert.equal(scene.cards[0].title, "乙二");
    assert.equal(states.at(-1).status, "saved");
    assert.equal(journal.size, 1);
  });
}

for (const phase of ["读取项目", "刷新编辑器", "写副本"]) {
  test("甲卡删除后" + phase + "期间的乙卡批次按序保存，切换等待新增批次", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    const { queue, scene, journal, title, writes, states } = fixture(t, async (request, db) => {
      if (request.id !== "a") return;
      db.cards.shift();
      db.project.revision++;
      throw new Error("DELETED");
    });
    const wait = () => { entered.resolve(); return release.promise; };
    const read = window.forkwise.readResearch, put = queue.journal.put;
    if (phase === "读取项目") window.forkwise.readResearch = async query => { await wait(); return read(query); };
    if (phase === "刷新编辑器") queue.publish = wait;
    if (phase === "写副本") queue.journal.put = async (key, ...args) => {
      if (key.startsWith("copy:")) await wait();
      return put(key, ...args);
    };
    title("a", "甲");
    title("b", "乙一");
    const leaving = queue.drain();
    await entered.promise;
    assert.ok(queue.paused);
    assert.equal(queue.canRetry, false);
    assert.equal(queue.canCancelCommand, false);
    title("b", "乙二");
    queue.type("b", "title", "乙三", []);
    t.mock.timers.tick(400);
    await queue.command({ type: "history.undo", expected: 1, action: "不可越过暂停" });
    assert.deepEqual(writes.map(r => r.title), ["甲"]);
    assert.equal(journal.get("draft:title:b").state, "乙三");
    release.resolve();
    assert.ok(await leaving);
    assert.deepEqual(writes.map(r => [r.title, r.expected]), [["甲", "a0"], ["乙一", "b0"], ["乙二", "乙一"], ["乙三", "乙二"]]);
    assert.equal(scene.cards[0].title, "乙三");
    assert.equal(queue.copy(0).draft, "甲");
    assert.equal(journal.size, 1);
    assert.equal(states.at(-1).status, "saved");
  });
}

test("删卡副本失败时不放行后续输入，立即重试先查原号再保存乙卡", async t => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers(), failed = Promise.withResolvers();
  const { queue, scene, title, journal, writes } = fixture(t, async (request, db) => {
    if (request.id !== "a") return;
    if (db.cards[0].id === "a") { db.cards.shift(); db.project.revision++; }
    throw new Error("DELETED");
  });
  const read = window.forkwise.readResearch, put = queue.journal.put;
  const checked = [];
  window.forkwise.readResearch = async query => {
    if (query.type === "receipt") checked.push({ request: query.request, writes: writes.length });
    return read(query);
  };
  queue.journal.put = async (key, ...args) => {
    if (key.startsWith("copy:")) {
      entered.resolve();
      await release.promise;
      throw new Error("RECOVERY_FAILED");
    }
    return put(key, ...args);
  };
  queue.report = state => { if (state.status === "failed") failed.resolve(); };
  title("a", "甲");
  title("b", "乙一");
  await entered.promise;
  title("b", "乙二");
  release.resolve();
  await failed.promise;
  assert.equal(queue.copyCount, 0);
  assert.deepEqual(journal.get("pending:" + writes[0].commandId).request, writes[0]);
  assert.equal(journal.get("draft:title:b").state, "乙二");
  queue.journal.put = put;
  await queue.retry();
  assert.ok(await queue.drain());
  assert.deepEqual(checked, [{ request: writes[0], writes: 1 }]);
  assert.deepEqual(writes[1], writes[0]);
  assert.deepEqual(writes.map(w => w.title), ["甲", "甲", "乙二"]);
  assert.equal(scene.cards[0].title, "乙二");
  assert.equal(queue.copyCount, 1);
  assert.equal(journal.size, 1);
});

test("按输入代次回查多个原号，首个回查断线后仍处理其余原号", async t => {
  const { queue, scene, journal, writes } = fixture(t);
  const drafts = ["a", "b"].map((card, i) => ({
    kind: "title", card, generation: i + 1, state: "草稿" + card, expected: card + "0", group: card, uploads: [],
  }));
  const pending = drafts.map(draft => ({ draft, request: { ...queue.scope, commandId: draft.card === "a" ? "z" : "c",
    type: "card.title", id: draft.card, expected: draft.expected, title: draft.state, group: draft.group } }));
  for (const p of pending) {
    journal.set("draft:title:" + p.draft.card, p.draft);
    journal.set("pending:" + p.request.commandId, p);
  }
  const queries = [];
  const read = window.forkwise.readResearch;
  window.forkwise.readResearch = async q => {
    if (q.type !== "receipt") return read(q);
    queries.push(q.request);
    if (queries.length === 1) throw new Error("OFFLINE");
    return null;
  };
  queue.initialize({ drafts, pending: [pending[1], pending[0]], copies: [], images: [] });
  await queue.retry();
  assert.equal(journal.size, 4);
  await queue.retry();
  assert.ok(await queue.drain());
  assert.deepEqual(queries, [pending[0].request, pending[0].request, pending[1].request]);
  assert.deepEqual(writes, pending.map(p => p.request));
  assert.deepEqual(scene.cards.map(c => c.title), ["草稿a", "草稿b"]);
  assert.equal(journal.size, 0);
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

test("旧命令本体超限时，副本写失败保持原号与草稿，成功后原号原参与最新稿一起留存", async t => {
  const { queue, journal, states, writes } = fixture(t);
  const draft = { kind: "body", card: "a", generation: 3, group: "g", expected: "v", state: "旧稿", uploads: [] };
  const request = { ...queue.scope, type: "body.edit", commandId: "old", id: "a", group: draft.group,
    expected: "v", previous: "a".repeat(64), blocks: [{}], update: "x".repeat(MAX_COMMAND), uploads: [], followers: [] };
  const latest = { ...draft, generation: 4, state: "新稿" };
  const pending = { request, draft };
  journal.set("pending:old", pending);
  journal.set("draft:body:a", latest);
  const read = window.forkwise.readResearch;
  window.forkwise.readResearch = async query => {
    assert.notEqual(query.type, "receipt");
    return query.type === "body" ? { version: "v", state: "保存稿" } : read(query);
  };
  queue.initialize({ drafts: [latest], pending: [pending], copies: [], images: [] });
  await queue.retry();
  assert.equal(queue.canKeepDraft, true);
  const put = queue.journal.put;
  queue.journal.put = async () => { throw new Error("RECOVERY_FAILED"); };
  await queue.cancelCommand();
  assert.equal(states.at(-1).status, "failed");
  assert.equal(journal.get("pending:old"), pending);
  assert.equal(journal.get("draft:body:a"), latest);
  assert.equal(queue.copyCount, 0);
  queue.journal.put = put;
  await queue.cancelCommand();
  assert.ok(await queue.drain());
  assert.equal(queue.recovering("a", "body"), false);
  assert.equal(journal.size, 1);
  const [copy] = journal.values();
  assert.deepEqual(copy.request, request);
  assert.deepEqual(copy.originalDraft, draft);
  assert.deepEqual(copy.draft, latest);
  assert.equal(writes.length, 0);
});

test("旧 pending 只有回查信封超限时，先按原号原参回查，断线不取消，已提交不重发", async t => {
  const { queue, scene, journal, writes } = fixture(t);
  const request = { ...queue.scope, type: "canvas.draw", commandId: "old", previous: "b".repeat(64),
    update: "", drawings: [{ id: "one", value: { caption: "转义\"、表情📌" } }] };
  request.update = "A".repeat(MAX_COMMAND - Buffer.byteLength(JSON.stringify(request)));
  const pending = { request };
  journal.set("pending:old", pending);
  queue.initialize({ pending: [pending], drafts: [], copies: [], images: [] });
  const read = window.forkwise.readResearch;
  let checked = 0;
  window.forkwise.readResearch = async query => {
    if (query.type !== "receipt") return read(query);
    assert.equal(query.legacyReceipt, true);
    assert.deepEqual(query.request, request);
    if (!checked++) throw new Error("OFFLINE");
    return { commandId: "old", projectId: "p", revision: ++scene.project.revision };
  };
  await queue.retry();
  assert.ok(queue.paused);
  assert.equal(queue.canCancelCommand, false);
  assert.equal(queue.canKeepDraft, false);
  await queue.cancelCommand();
  assert.deepEqual(journal.get("pending:old"), pending);
  await queue.retry();
  assert.ok(await queue.drain());
  assert.equal(checked, 2);
  assert.equal(journal.size, 0);
  assert.equal(writes.length, 0);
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
