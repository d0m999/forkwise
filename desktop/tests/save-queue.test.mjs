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
    export { CanvasPreviews } from "./src/canvas-previews";
    export { limitPreview, quantity } from "./src/preview-slice";
    export { SearchSession } from "./src/search-session";
    export { SaveQueue } from "./src/save-queue";
    export { MAX_COMMAND } from "./src/bridge";
    export { pageUpdate, canvasUpdate, changeRef, restoreBoard } from "./src/documents";
    export { editorPage, projectBody, elements, tree } from "./src/blocks";
    export * as Y from "yjs";
  `, resolveDir: process.cwd() },
  outfile: entry, nodePaths: [join(process.cwd(), "node_modules")], platform: "node", format: "cjs", bundle: true,
  plugins: [{ name: "test-journal", setup(context) {
    context.onResolve({ filter: /^\.\/static-preview$/ }, () => ({ path: "preview", namespace: "test" }));
    context.onLoad({ filter: /^preview$/, namespace: "test" }, () => ({ contents: "export function fitPreview() {}" }));
    context.onResolve({ filter: /^idb$/ }, () => ({ path: "idb", namespace: "test" }));
    context.onLoad({ filter: /.*/, namespace: "test" }, () => ({ contents: "export function openDB() {}" }));
  } }],
});
const { CanvasPreviews, limitPreview, quantity, SearchSession, SaveQueue, MAX_COMMAND, pageUpdate, editorPage, projectBody,
  canvasUpdate, changeRef, restoreBoard, elements, tree, Y } = createRequire(import.meta.url)(entry);

function fixture(t, apply) {
  const scene = { project: { id: "p", revision: 1 }, drawings: [], canvas: { digest: "a".repeat(64), state: "AAA=", seq: 1 },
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
    if (settle?.gesture) journal.delete("gesture:" + settle.gesture);
    for (const id of settle?.gestures ?? []) journal.delete("gesture:" + id);
    if (settle?.draft) await queue.journal.remove("draft:" + settle.draft.kind + ":" + settle.draft.card, settle.draft);
  };
  queue.journal.remove = async (key, draft, gestures) => {
    const saved = journal.get(key);
    for (const id of gestures ?? []) journal.delete("gesture:" + id);
    if (!draft || (saved?.generation === draft.generation && saved.group === draft.group)) journal.delete(key);
  };
  const title = (card, text) => { queue.type(card, "title", text, []); queue.boundary(); };
  return { queue, scene, states, writes, journal, title };
}

for (const scenario of ["独立文字", "形状增高", "连线标签", "同文重建", "仅格式", "外端仅移动", "本机仅移动", "连续续写", "新建后写字"]) {
  test("前笔回执合并前只核当前画布排队中的首个文字基版 · " + scenario, async t => {
    const fresh = scenario === "新建后写字", independent = scenario === "独立文字" || scenario === "本机仅移动";
    const line = scenario === "连线标签";
    const original = { id: "owner", type: independent ? "text" : line ? "connector" : "shape", index: "a1",
      ...(line ? { mode: 0, source: { position: [0, 0] }, target: { position: [200, 0] } } : { xywh: "[0,0,200,55]" }) };
    const initial = canvasUpdate(undefined, doc => {
      if (!fresh) elements(tree(doc).surface).set(original.id, new Y.Map(Object.entries({ ...original, text: new Y.Text("甲") })));
    });
    const doc = new Y.Doc();
    t.after(() => doc.destroy());
    Y.applyUpdate(doc, initial.bytes);
    const shape = elements(tree(doc).surface).get(original.id);
    const text = shape?.get("text"), origin = text && Y.createRelativePositionFromTypeIndex(text, 0, -1).type;
    const base = text?.toDelta() ?? [];
    const authority = () => ({ digest: "b".repeat(64), state: Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64") });
    const { queue, scene, writes } = fixture(t, request => {
      if (request.type === "canvas.draw") {
        Y.applyUpdate(doc, Buffer.from(request.update, "base64"));
        scene.drawings = [{ id: original.id, native: request.drawings.at(-1).value }];
        scene.canvas = authority();
      }
    });
    const start = queue.scene;
    start.canvas.state = Buffer.from(initial.bytes).toString("base64");
    if (!fresh) {
      start.drawings = [{ id: original.id, native: { ...original, text: { delta: base } } }];
      if (scenario === "同文重建") shape.set("text", new Y.Text("甲"));
      else if (scenario === "仅格式") text.format(0, 1, { bold: true });
      else if (scenario === "外端仅移动") shape.set("xywh", "[30,30,200,55]");
      else if (scenario !== "连续续写") text.insert(1, "丙");
      scene.drawings = [{ id: original.id, native: { ...original, xywh: shape.get("xywh"), text: { delta: shape.get("text").toDelta() } } }];
    }
    scene.canvas = authority();
    const active = new Set(), checks = [];
    queue.publish = async (next, request) => {
      active.delete(request.commandId);
      checks.push(queue.conflictsWithQueuedText(start, next, active, doc));
      assert.equal(queue.conflictsWithQueuedText(start, next, new Set(), doc), false);
    };
    const moving = queue.command({ type: "card.move", id: "a", x: 40, y: 80, expected: "a0", followers: [] }, start, "move");
    const issue = (key, value, caption) => {
      active.add(key);
      const drawings = [{ id: value.id, value }];
      if (scenario === "形状增高") drawings.unshift({ id: "follower", value: { type: "connector", labelXYWH: [1, 2, 3, 4] } });
      return queue.command({ type: "canvas.draw", previous: start.canvas.digest, update: "AAA=", drawings }, start, key,
        undefined, independent ? origin : undefined, caption);
    };
    if (fresh) void issue("create", original);
    const delta = [{ insert: "甲乙" }];
    void issue("edit", { ...original, text: { delta: scenario === "本机仅移动" ? base : delta } },
      independent ? undefined : { id: original.id, origin, base });
    if (scenario === "连续续写") void issue("continue", { ...original, text: { delta: [{ insert: "甲乙丁" }] } },
      { id: original.id, origin, base: delta });
    await moving;
    assert.equal(await queue.drain(), true);
    const conflict = !["外端仅移动", "本机仅移动", "连续续写", "新建后写字"].includes(scenario);
    assert.deepEqual(checks, [conflict, ...Array(writes.length - 1).fill(false)]);
    if (fresh) assert.deepEqual(writes.map(w => w.commandId), ["move", "create", "edit"]);
  });
}

for (const scenario of ["文字在前", "连线在前", "同容器重打原字", "还改了线宽"]) {
  test("独立文字带动标签框，确拒重开仍只取回文字 · " + scenario, async t => {
    const { queue, scene, journal, writes } = fixture(t, request => {
      if (request.type === "canvas.draw") throw new Error("CONFLICT");
      scene.project.revision++;
    });
    const owner = { id: "owner", type: "text", index: "a1", xywh: "[0,0,100,32]", text: { delta: [{ insert: "甲" }] } };
    const line = { id: "line", type: "connector", index: "a2", mode: 0, source: { id: owner.id, position: [1, 0.5] },
      target: { position: [600, 16] }, text: { delta: [{ insert: "标签" }] }, labelXYWH: [325, 6, 50, 20] };
    const initial = canvasUpdate(undefined, doc => {
      for (const value of [owner, line]) elements(tree(doc).surface).set(value.id,
        new Y.Map(Object.entries({ ...value, text: new Y.Text(value.text.delta[0].insert) })));
    });
    const encode = bytes => Buffer.from(bytes).toString("base64");
    const local = new Y.Doc(), other = new Y.Doc();
    t.after(() => { local.destroy(); other.destroy(); });
    for (const d of [local, other]) Y.applyUpdate(d, initial.bytes);
    const rows = elements(tree(local).surface), text = rows.get(owner.id).get("text");
    const origin = Y.createRelativePositionFromTypeIndex(text, 0, -1).type;
    const remote = elements(tree(other).surface).get(owner.id).get("text");
    for (const char of scenario === "同容器重打原字" ? ["丙", "甲"] : ["丙"]) {
      other.transact(() => { remote.delete(0, 1); remote.insert(0, char); });
    }
    const base = queue.scene;
    base.canvas.state = encode(initial.bytes);
    base.drawings = [{ id: owner.id, kind: "shape", native: owner }, { id: line.id, kind: "connector", native: line }];
    scene.drawings = structuredClone(base.drawings);
    scene.drawings[0].native.text.delta = remote.toDelta();
    scene.canvas = { state: encode(Y.encodeStateAsUpdate(other)), digest: "b".repeat(64) };
    const editing = scenario !== "还改了线宽";
    let pause;
    queue.publish = async (next, request) => {
      if (request?.commandId === "move") pause = queue.conflictsWithQueuedText(base, next, new Set(["edit"]), local);
    };
    const moving = queue.command({ type: "card.move", id: "a", x: 40, y: 80, expected: "a0", followers: [] }, base, "move");
    const vector = Y.encodeStateVector(local);
    text.delete(0, 1);
    text.insert(0, "乙");
    rows.get(owner.id).set("xywh", "[0,0,300,32]");
    rows.get(line.id).set("labelXYWH", [425, 6, 50, 20]);
    if (!editing) rows.get(line.id).set("strokeWidth", 8);
    const drawings = [...rows].map(([id, row]) => ({ id, value: { ...row.toJSON(), text: { delta: row.get("text").toDelta() } } }));
    if (scenario !== "文字在前") drawings.reverse();
    await queue.command({ type: "canvas.draw", previous: base.canvas.digest,
      update: encode(Y.encodeStateAsUpdate(local, vector)), drawings }, base, "edit", undefined, origin);
    await moving;
    const pending = journal.get("pending:edit");
    assert.deepEqual(pending.request.drawings, drawings);
    if (!editing) {
      assert.equal(pending.textOrigin, undefined);
      assert.equal(queue.deletedText, undefined);
      return;
    }
    assert.equal(pause, true);
    assert.deepEqual(pending.textBase, owner);
    const reopened = new SaveQueue(queue.scope.activation, structuredClone(scene), async () => {}, () => {});
    reopened.journal = queue.journal;
    reopened.initialize({ pending: [structuredClone(pending)], copies: [], drafts: [], gestures: [], images: [] });
    await reopened.retry();
    assert.equal(reopened.deletedText.linked, true);
    await reopened.resolveText("keep");
    assert.equal(reopened.copy(0).draft, "乙");
    assert.equal(reopened.copy(0).original, remote.toString());
    assert.deepEqual([...journal.values()][0].request, writes[1]);
    assert.equal(writes.length, 2);
  });
}

for (const scenario of ["首次输入后续写", "清空后重输", "另一对象续写"]) {
  test("形状文字确拒后按原生身份保护后继 · " + scenario, async t => {
    const { queue, journal, scene, writes } = fixture(t, () => { throw new Error("CONFLICT"); });
    const shape = (id, text) => ({ id, type: "shape", index: "a1", xywh: "[1,2,100,55]",
      ...(text && { text: { delta: [{ insert: text }] } }) });
    const clearing = scenario === "清空后重输";
    const nextId = scenario === "另一对象续写" ? "other" : "first";
    scene.drawings = ["first", "other"].map(id => ({ id, kind: "shape", native: shape(id, "甲丙"), versionId: "saved" }));
    scene.canvas.digest = "b".repeat(64);
    const written = Y.createID(1, 30);
    const edit = (number, value, meta) => queue.command({ type: "canvas.draw", previous: queue.scene.canvas.digest,
      update: "AAA=", drawings: [{ id: value.id, value }] }, queue.scene, number, undefined, undefined, { id: value.id, ...meta });
    const first = edit("start", shape("first", clearing ? "" : "甲"),
      clearing ? { base: [{ insert: "旧" }], origin: written } : { base: [], written });
    const second = edit("continue", shape(nextId, "甲乙"),
      clearing ? { base: [], written: Y.createID(1, 40) } : { base: [{ insert: "甲" }], origin: written });
    await Promise.all([first, second]);
    assert.equal(queue.captionConflict.request.commandId, "start");
    assert.equal(journal.has("gesture:continue"), true);
    if (nextId !== "first") {
      assert.equal(queue.captionConflict.caption.id, "first");
      await queue.resolveCaption();
      assert.equal(queue.captionConflict.request.commandId, "continue");
      assert.equal(journal.has("gesture:continue"), true);
    }
    assert.deepEqual(queue.captionConflict.caption, shape(nextId, "甲乙"));
    assert.equal(queue.canCancelCommand, false);
    await queue.resolveCaption();
    assert.equal(queue.copy(0).draft, "甲乙");
    assert.equal(queue.copyCount, nextId === "first" ? 1 : 2);
    assert.equal(journal.size, queue.copyCount);
    assert.equal(writes.length, 1);
  });
}

test("已存折线两端均无固定位置，按原生折线路径取最近锚点对", async t => {
  const { queue, scene } = fixture(t, () => { throw new Error("CONFLICT"); });
  const original = globalThis.DOMRect;
  globalThis.DOMRect = class {
    constructor(x, y, width, height) { Object.assign(this, { x, y, width, height }); }
  };
  t.after(() => { if (original) globalThis.DOMRect = original; else delete globalThis.DOMRect; });
  const shape = (id, x, y) => ({ id, kind: "shape", native: { id, type: "shape", xywh: JSON.stringify([x, y, 200, 100]) },
    item: { pose: { x, y, width: 200, height: 100 } } });
  const native = { id: "line", type: "connector", mode: 1, source: { id: "start" }, target: { id: "end" },
    labelXYWH: [20, 50, 40, 20], text: { delta: [{ insert: "远端" }] } };
  scene.drawings = [shape("start", -100, -50), shape("end", 200, 330), { id: native.id, kind: "connector", native }];
  const value = { ...native, text: { delta: [{ insert: "本地" }] } };
  await queue.command({ type: "canvas.draw", previous: queue.scene.canvas.digest, update: "AAA=",
    drawings: [{ id: native.id, value }] }, queue.scene, "edit", undefined, undefined, { id: native.id, base: [], ends: [[0, 50], [200, 380]] });
  const [a, b] = queue.captionConflict.savedEnds;
  assert.equal(Math.hypot(a[0] - b[0], a[1] - b[1]), Math.hypot(200, 330));
});

for (const scenario of ["多项形状", "身份重建", "绑定连线", "仅格式", "原件已删", "文字清空", "读失败", "复核失权",
  "选择时变版", "同值后分歧", "副本保护失败", "结果未知", "副本丢回执", "重开后主动恢复副本", "副本确拒"]) {
  test("形状文字与连线标签的对照和显式取回 · " + scenario, async t => {
    const { queue, journal, scene, writes, states } = fixture(t, request => {
      if (request.commandId === "edit") throw new Error(scenario === "结果未知" ? "ACK_UNKNOWN" : "CONFLICT");
      if (scenario === "副本丢回执" || scenario === "重开后主动恢复副本") throw new Error("ACK_UNKNOWN");
      if (scenario === "副本确拒") throw new Error("CONFLICT");
    });
    const line = scenario === "绑定连线";
    const raw = { id: "old", index: "a1", ...(line ? { type: "connector", mode: 0,
      source: { id: "pose-a", position: [1, 0.5] }, target: { position: [680, 26] },
      labelXYWH: [460, 16, 40, 20], labelOffset: { distance: 0.5 }, labelStyle: { fontSize: 19 } }
      : { type: "shape", xywh: "[40,50,200,80]", rotate: 33, shapeType: "rect", color: "blue" }) };
    const initial = canvasUpdate(undefined, doc => {
      elements(tree(doc).surface).set(raw.id, new Y.Map(Object.entries({ ...raw, text: new Y.Text("甲") })));
    });
    const doc = new Y.Doc();
    t.after(() => doc.destroy());
    Y.applyUpdate(doc, initial.bytes);
    const shapes = elements(tree(doc).surface), owner = shapes.get(raw.id), text = owner.get("text");
    const origin = Y.createRelativePositionFromTypeIndex(text, 0, -1).type;
    const meta = { id: raw.id, origin, written: origin, base: text.toDelta(), ...(line && { ends: [[250, 26], [680, 26]] }) };
    if (scenario === "身份重建") owner.set("text", new Y.Text("甲"));
    else if (scenario === "仅格式") text.format(0, 1, { italic: true });
    else if (scenario === "原件已删") shapes.delete(raw.id);
    else text.insert(1, "丙");
    const saved = shapes.has(raw.id) ? { ...raw, text: { delta: owner.get("text").toDelta() } } : undefined;
    const local = { ...raw, ...(scenario !== "文字清空" && { text: { delta: [
      { insert: scenario === "仅格式" ? "甲" : "甲乙", attributes: { bold: true } },
    ] } }) };
    scene.cards[0].item.pose = { x: 0, y: 0, width: 280, height: 52 };
    scene.drawings = saved ? [{ id: raw.id, kind: raw.type, native: saved, versionId: "current" }] : [];
    if (scenario === "同值后分歧") scene.drawings[0].native = local;
    scene.canvas = { state: Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64"), digest: "b".repeat(64) };
    const read = window.forkwise.readResearch, queries = [];
    window.forkwise.readResearch = async query => {
      queries.push(query);
      if (query.type === "receipt") return { projectId: "p", commandId: query.request.commandId, revision: 2 };
      if (scenario === "复核失权") throw new Error("DENIED");
      if (scenario === "读失败" && queries.length === 1) throw new Error("OFFLINE");
      return read(query);
    };
    const drawings = [{ id: raw.id, value: local }];
    if (scenario === "多项形状") drawings.unshift({ id: "line", value: { type: "connector", labelXYWH: [1, 2, 3, 4] } });
    await queue.command({ type: "canvas.draw", previous: queue.scene.canvas.digest, update: "AAA=", drawings },
      queue.scene, "edit", undefined, undefined, meta);
    const pending = journal.get("pending:edit");
    if (scenario === "同值后分歧") {
      assert.equal(queue.canCancelCommand, true);
      assert.equal(queue.captionConflict, undefined);
      scene.drawings[0].native = saved;
      scene.canvas.digest = "d".repeat(64);
      await queue.cancelCommand();
      assert.equal(journal.has("pending:edit"), true);
    }
    assert.equal("caption" in writes[0], false);
    assert.deepEqual(pending.caption, meta);
    assert.equal(queue.canCancelCommand, false);
    if (scenario === "结果未知") {
      assert.equal(pending.textConflict, undefined);
      await queue.retry();
      assert.deepEqual(queries[0].request, writes[0]);
      assert.equal(writes.length, 1);
      assert.equal(journal.size, 0);
      return;
    }
    assert.equal(pending.textConflict, true);
    if (scenario === "复核失权") {
      assert.equal(states.at(-1).status, "denied");
      assert.equal(queue.captionConflict, undefined);
      return;
    }
    if (scenario === "读失败") {
      assert.equal(queue.captionConflict, undefined);
      await queue.retry();
    }
    assert.deepEqual(queue.captionConflict.caption, local);
    assert.deepEqual(queue.captionConflict.savedCaption, saved);
    const reopened = new SaveQueue(queue.scope.activation, structuredClone(scene), async () => {}, s => states.push(s));
    reopened.journal = queue.journal;
    reopened.initialize({ pending: [structuredClone(pending)], copies: [], drafts: [], gestures: [], images: [] });
    await reopened.retry();
    assert.equal(reopened.canRetry, false);
    if (scenario === "选择时变版") {
      scene.canvas.digest = "c".repeat(64);
      scene.drawings[0].native = { ...saved, rotate: 44 };
      await reopened.resolveCaption();
      assert.equal(reopened.captionConflict.savedCaption.rotate, 44);
      assert.equal(journal.has("pending:edit"), true);
    }
    if (scenario === "副本保护失败") {
      const put = queue.journal.put;
      queue.journal.put = async () => { throw new Error("RECOVERY_FAILED"); };
      await reopened.resolveCaption();
      assert.equal(journal.has("pending:edit"), true);
      assert.equal(reopened.canCancelCommand, false);
      queue.journal.put = put;
      await reopened.retry();
    }
    await reopened.resolveCaption();
    assert.equal(writes.length, 1);
    assert.equal(queries.some(q => q.type === "receipt"), false);
    assert.equal(journal.size, 1);
    const [copy] = journal.values();
    assert.deepEqual(copy.request, writes[0]);
    assert.deepEqual(copy.caption, local);
    if (line) {
      assert.deepEqual(copy.savedEnds, [[280, 26], [680, 26]]);
      scene.cards[0].item.pose.x = 300;
    }
    const selected = [];
    let active = new SaveQueue(queue.scope.activation, structuredClone(scene), async () => {}, () => {}, undefined, id => selected.push(id));
    active.journal = queue.journal;
    active.initialize({ pending: [], copies: [structuredClone(copy)], drafts: [], gestures: [], images: [] });
    for (const mine of saved ? [true, false] : [true]) {
      await Promise.all([active.compareCopy(0, mine), active.compareCopy(0, mine)]);
      const request = writes.at(-1);
      assert.equal(request.drawings.length, 1);
      const [{ id, value }] = request.drawings;
      assert.notEqual(id, raw.id);
      if (scenario === "副本确拒") {
        assert.equal(active.canRetry, false);
        assert.equal(active.captionCopyRejected, true);
        await active.retry();
        await active.cancelCommand();
        assert.deepEqual(selected, []);
        assert.equal(writes.length, 2);
        assert.equal(journal.size, 1);
        return;
      }
      if (scenario === "副本丢回执" || scenario === "重开后主动恢复副本") {
        const count = writes.length;
        assert.equal(selected.includes(id), false);
        if (scenario === "重开后主动恢复副本") {
          const pending = journal.get("pending:" + request.commandId);
          active = new SaveQueue(queue.scope.activation, structuredClone(scene), async () => {}, () => {}, undefined, id => selected.push(id));
          active.journal = queue.journal;
          active.initialize({ pending: [structuredClone(pending)], copies: [structuredClone(copy)], drafts: [], gestures: [], images: [] });
          assert.equal(selected.includes(id), false);
          await active.retry({ selectRecoveredCopy: true });
        } else await active.retry();
        assert.deepEqual(queries.findLast(query => query.type === "receipt").request, request);
        assert.equal(writes.length, count);
        assert.deepEqual(selected.filter(value => value === id), [id]);
      }
      assert.equal(selected.at(-1), id);
      const source = mine ? local : copy.savedCaption;
      const expected = { ...source, id, index: value.index, ...(line ? {
        source: { position: [mine ? 274 : 304, 50] }, target: { position: [704, 50] }, labelXYWH: [484, 40, 40, 20],
      } : { xywh: "[64,74,200,80]" }) };
      assert.deepEqual(value, expected);
      Y.applyUpdate(doc, Buffer.from(request.update, "base64"));
      assert.deepEqual(shapes.get(id).get("text")?.toDelta(), source.text?.delta);
      assert.equal(shapes.has(raw.id), !!saved);
      assert.equal(journal.size, 1);
    }
    assert.equal(writes.length, saved ? 3 : 2);
  });
}

test("文字确定删除先收口续写再发布，重开仅显式恢复一份，副本丢回执沿新原号核实", async t => {
  const { queue, journal, scene, writes, states } = fixture(t, request => {
    if (request.drawings[0].id === "old") throw new Error("TEXT_DELETED");
    throw new Error("ACK_UNKNOWN");
  });
  const initial = canvasUpdate(undefined, () => {});
  scene.canvas = { state: Buffer.from(initial.bytes).toString("base64"), digest: "b".repeat(64) };
  const value = { id: "old", type: "text", index: "a1", xywh: "[1,2,410,55]", fontSize: 26, fontWeight: "700",
    hasMaxWidth: true, textAlign: "right", color: "#ad343e", text: { delta: [{ insert: "甲" }] } };
  const latest = { ...value, text: { delta: [{ insert: "甲" }, { insert: "乙", attributes: { bold: true } }] } };
  const op = text => ({ type: "canvas.draw", previous: queue.scene.canvas.digest,
    update: "AAA=", drawings: [{ id: text.id, value: text }] });
  const sequence = [];
  queue.beforeFailure = async () => {
    sequence.push("保护");
    await queue.command(op(latest), queue.scene, "late");
  };
  queue.publish = async () => { sequence.push("发布"); };
  await queue.command(op(value), queue.scene, "first");
  assert.deepEqual(sequence, ["保护", "发布"]);
  assert.equal(states.at(-1).error, "TEXT_DELETED");
  assert.deepEqual(queue.deletedText.value, latest);
  const reopened = new SaveQueue(queue.scope.activation, structuredClone(scene), async () => {}, state => states.push(state));
  reopened.journal = queue.journal;
  reopened.initialize({ pending: [structuredClone(journal.get("pending:first"))],
    gestures: [structuredClone(journal.get("gesture:late"))], drafts: [], images: [], copies: [] });
  assert.equal(states.at(-1).status, "recover");
  assert.equal(reopened.canRetry, false);
  assert.equal(reopened.canCancelCommand, false);
  await reopened.retry();
  assert.equal(writes.length, 1);
  assert.deepEqual(reopened.deletedText.value, latest);
  await reopened.resolveText("copy");
  assert.equal(writes.length, 2);
  const copy = writes[1], { id, value: restored } = copy.drawings[0];
  assert.notEqual(id, value.id);
  assert.equal(copy.previous, scene.canvas.digest);
  assert.deepEqual(restored, { ...latest, id, index: "a0", xywh: "[25,26,410,55]" });
  const doc = new Y.Doc();
  t.after(() => doc.destroy());
  Y.applyUpdate(doc, initial.bytes);
  Y.applyUpdate(doc, Buffer.from(copy.update, "base64"));
  const drawings = elements(tree(doc).surface);
  assert.deepEqual([...drawings.keys()], [id]);
  assert.deepEqual(drawings.get(id).get("text").toDelta(), latest.text.delta);
  assert.deepEqual([...journal.keys()], ["pending:" + copy.commandId]);
  assert.equal(states.at(-1).error, "ACK_UNKNOWN");
  window.forkwise.readResearch = async query => {
    if (query.type !== "receipt") return structuredClone(scene);
    assert.deepEqual(query.request, copy);
    return { projectId: "p", commandId: copy.commandId, revision: 2 };
  };
  await reopened.retry();
  assert.equal(writes.length, 2);
  assert.equal(journal.size, 0);
  assert.equal(await reopened.drain(), true);
});

for (const scenario of ["同编号重建", "原对象仍在", "结果未知", "断网重试", "断网重开", "复核失权", "清空原文"]) {
  test("单笔文字修改按原生身份核对删除撤销 · " + scenario, async t => {
    const { queue, journal, scene, writes, states } = fixture(t, request => {
      if (request.commandId === "edit") throw new Error(scenario === "结果未知" ? "ACK_UNKNOWN" : "CONFLICT");
    });
    const saved = { id: "old", type: "text", index: "a1", xywh: "[1,2,400,55]",
      color: { light: "#000000", dark: "#ffffff" }, text: { delta: [{ insert: "甲" }] } };
    const initial = canvasUpdate(undefined, doc => {
      elements(tree(doc).surface).set(saved.id, new Y.Map(Object.entries({ ...saved, text: new Y.Text("甲") })));
    });
    const doc = new Y.Doc();
    t.after(() => doc.destroy());
    Y.applyUpdate(doc, initial.bytes);
    const shapes = elements(tree(doc).surface);
    const origin = Y.createRelativePositionFromTypeIndex(shapes.get(saved.id).get("text"), 0, -1).type;
    if (scenario !== "原对象仍在") {
      shapes.delete(saved.id);
      restoreBoard(doc, initial.bytes);
    }
    scene.drawings = [{ id: saved.id, kind: "shape", native: saved, versionId: "returned", item: { versionId: "pose" } }];
    scene.canvas = { state: Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64"), digest: "b".repeat(64) };
    const local = { ...saved, text: { delta: [{ insert: "甲" }, { insert: "乙", attributes: { bold: true, color: "#ad343e" } }] } };
    const op = { type: "canvas.draw", previous: queue.scene.canvas.digest, update: "AAA=",
      drawings: [{ id: saved.id, value: scenario === "清空原文" ? null : local }] };
    const read = window.forkwise.readResearch;
    const queries = [];
    let unavailable = scenario.startsWith("断网") || scenario === "复核失权";
    let protectedGesture = false;
    queue.beforeFailure = async () => { protectedGesture = true; };
    window.forkwise.readResearch = async query => {
      queries.push(query.type);
      if (unavailable) {
        assert.equal(journal.get("pending:edit").textConflict, true);
        throw new Error(scenario === "复核失权" ? "DENIED" : "OFFLINE");
      }
      return read(query);
    };
    await queue.command(op, queue.scene, "edit", undefined, structuredClone(origin));
    assert.equal("textOrigin" in writes[0], false);
    assert.deepEqual(journal.get("pending:edit").textOrigin, structuredClone(origin));
    if (scenario === "结果未知" || scenario === "原对象仍在") {
      assert.equal(queue.deletedText, undefined);
      assert.equal(queue.canCancelCommand, scenario === "原对象仍在");
      if (scenario === "结果未知") {
        assert.equal(journal.get("pending:edit").textConflict, undefined);
        assert.deepEqual(queries, []);
      } else {
        await queue.retry();
        assert.equal(writes.length, 1);
        assert.equal(queue.canCancelCommand, true);
        await queue.cancelCommand();
        assert.equal(journal.size, 0);
        assert.equal(queries.includes("receipt"), false);
      }
      return;
    }
    let active = queue;
    if (unavailable) {
      const rejected = structuredClone(journal.get("pending:edit"));
      assert.equal(rejected.textConflict, true);
      assert.equal(rejected.deletedText, undefined);
      assert.equal(queue.canCancelCommand, false);
      if (scenario === "复核失权") {
        assert.deepEqual(states.at(-1), { status: "denied", error: "DENIED" });
        assert.equal(protectedGesture, false);
        return;
      }
      assert.deepEqual(states.at(-1), { status: "failed", error: "OFFLINE" });
      if (scenario === "断网重开") {
        active = new SaveQueue(queue.scope.activation, structuredClone(scene), async () => {}, state => states.push(state));
        active.journal = queue.journal;
        active.initialize({ pending: [rejected], gestures: [], drafts: [], images: [], copies: [] });
        assert.equal(states.at(-1).status, "recover");
      }
      unavailable = false;
      await active.retry();
      assert.equal(writes.length, 1);
      assert.equal(queries.includes("receipt"), false);
      assert.equal(journal.get("pending:edit").deletedText, true);
    }
    assert.deepEqual(active.deletedText.savedText, saved);
    if (scenario === "清空原文") {
      assert.equal(active.deletedText.value, null);
      await active.resolveText("keep");
      assert.equal(writes.length, 1);
      assert.equal(journal.size, 0);
      return;
    }
    assert.deepEqual(active.deletedText.value, local);
    await active.resolveText("copy");
    assert.equal(writes.length, 2);
    const copy = writes[1];
    Y.applyUpdate(doc, Buffer.from(copy.update, "base64"));
    assert.equal(shapes.size, 2);
    assert.deepEqual(shapes.get(saved.id).get("text").toDelta(), saved.text.delta);
    assert.deepEqual(shapes.get(copy.drawings[0].id).get("text").toDelta(), local.text.delta);
    assert.equal(journal.size, 0);
    assert.equal(await active.drain(), true);
  });
}

for (const scenario of ["本地改固定宽", "外部改固定宽", "本地切固定宽", "外部切固定宽", "自动尺寸变化", "固定宽仅移动增高"]) {
  test("独立文字只把手调宽度纳入三方比较 · " + scenario, async t => {
    const { queue, journal, scene, writes } = fixture(t, () => { throw new Error("CONFLICT"); });
    const original = { id: "old", type: "text", index: "a1", xywh: "[0,0,400,55]",
      hasMaxWidth: scenario.includes("改固定宽") || scenario.startsWith("固定宽"), text: { delta: [{ insert: "甲" }] } };
    const initial = canvasUpdate(undefined, doc => {
      elements(tree(doc).surface).set(original.id, new Y.Map(Object.entries({ ...original, text: new Y.Text("甲") })));
    });
    const encode = bytes => Buffer.from(bytes).toString("base64");
    const base = queue.scene;
    base.canvas.state = encode(initial.bytes);
    const row = { id: original.id, kind: "shape", native: original, versionId: "base", item: { versionId: "pose" } };
    base.drawings = [row];
    const branch = changeWidth => {
      const doc = new Y.Doc();
      t.after(() => doc.destroy());
      Y.applyUpdate(doc, initial.bytes);
      const vector = Y.encodeStateVector(doc);
      const model = elements(tree(doc).surface).get(original.id);
      const text = model.get("text");
      if (changeWidth) {
        model.set("index", "a2");
        model.set("hasMaxWidth", scenario !== "自动尺寸变化");
        model.set("xywh", scenario.includes("切固定宽") || scenario.startsWith("固定宽") ? "[5,9,400,67]" : "[5,9,500,67]");
      } else text.insert(1, "乙");
      return { value: { ...model.toJSON(), text: { delta: text.toDelta() } }, origin: Y.createRelativePositionFromTypeIndex(text, 0, -1).type,
        state: encode(Y.encodeStateAsUpdate(doc)), update: encode(Y.encodeStateAsUpdate(doc, vector)) };
    };
    const local = branch(scenario.startsWith("本地")), remote = branch(!scenario.startsWith("本地"));
    scene.drawings = [{ ...row, native: remote.value, versionId: "current" }];
    scene.canvas = { state: remote.state, digest: "b".repeat(64) };
    await queue.command({ type: "canvas.draw", previous: base.canvas.digest, update: local.update,
      drawings: [{ id: original.id, value: local.value }] }, base, "edit", undefined, local.origin);
    if (scenario === "自动尺寸变化" || scenario === "固定宽仅移动增高") {
      assert.equal(queue.deletedText, undefined);
      assert.equal(queue.canCancelCommand, true);
      return;
    }
    assert.equal(queue.canCancelCommand, false);
    assert.deepEqual(queue.deletedText.value, local.value);
    assert.deepEqual(queue.deletedText.savedText, remote.value);
    await queue.resolveText("keep");
    assert.equal(writes.length, 1);
    assert.equal(journal.size, 1);
    assert.deepEqual(queue.copy(0).text, local.value);
    assert.deepEqual(queue.copy(0).savedText, remote.value);
  });
}

for (const scenario of ["另存副本", "放弃后取回续写", "断线重开", "副本重开", "重开后主动恢复副本", "旧拒绝记录", "复核断线", "选择时断线",
  "仅格式", "清空", "同值", "仅其他对象", "初建", "前笔夹带外改", "已排队后继续输入"]) {
  test("同一份原生文字的三方比较 · " + scenario, async t => {
    const reopenedCopy = scenario === "副本重开" || scenario === "重开后主动恢复副本";
    const { queue, journal, scene, writes, states } = fixture(t, request => {
      if (request.commandId === "edit") throw new Error("CONFLICT");
      if (scenario === "断线重开" || reopenedCopy) throw new Error("ACK_UNKNOWN");
      if (request.commandId === "move") scene.project.revision++; // 移卡之后、读回之前又提交了一次外改
    });
    const original = { id: "old", type: "text", index: "a1", xywh: "[0,0,400,55]", text: { delta: [{ insert: "甲" }] } };
    const initial = canvasUpdate(undefined, doc => {
      elements(tree(doc).surface).set(original.id, new Y.Map(Object.entries({ ...original, text: new Y.Text("甲") })));
    });
    const encode = bytes => Buffer.from(bytes).toString("base64");
    const branch = () => {
      const doc = new Y.Doc();
      t.after(() => doc.destroy());
      Y.applyUpdate(doc, initial.bytes);
      return { doc, text: elements(tree(doc).surface).get(original.id).get("text") };
    };
    const local = branch(), remote = branch(), origin = Y.createRelativePositionFromTypeIndex(local.text, 0, -1).type;
    const vector = Y.encodeStateVector(local.doc);
    const row = { id: original.id, kind: "shape", native: original, versionId: "base", item: { versionId: "pose" } };
    const base = queue.scene;
    base.canvas.state = encode(initial.bytes);
    if (scenario !== "初建") base.drawings = [row];
    if (scenario === "仅格式") {
      remote.text.format(0, 1, { bold: true });
      local.text.format(0, 1, { italic: true });
    } else {
      if (scenario === "仅其他对象") elements(tree(remote.doc).surface).set("another", new Y.Map());
      else remote.text.insert(1, scenario === "同值" ? "乙" : "丙");
      if (scenario === "清空") elements(tree(local.doc).surface).delete(original.id);
      else local.text.insert(1, "乙");
    }
    const saved = { ...original, text: { delta: remote.text.toDelta() } };
    scene.drawings = scenario === "初建" ? [] : [{ ...row, native: saved, versionId: "current" }];
    scene.canvas = { state: encode(Y.encodeStateAsUpdate(remote.doc)), digest: "b".repeat(64) };
    const edit = commandId => queue.command({ type: "canvas.draw", previous: base.canvas.digest,
      update: encode(Y.encodeStateAsUpdate(local.doc, vector)), drawings: [{ id: original.id,
        value: scenario === "清空" ? null : { ...original, text: { delta: local.text.toDelta() } } }] }, base, commandId, undefined, origin);
    const read = window.forkwise.readResearch;
    let offline = scenario === "断线重开" || scenario === "旧拒绝记录";
    const queries = [];
    window.forkwise.readResearch = async query => {
      queries.push(query);
      if (offline || scenario === "复核断线" && queries.length === 2) throw new Error("OFFLINE");
      return read(query);
    };
    if (scenario === "放弃后取回续写" || scenario === "已排队后继续输入") queue.beforeFailure = async () => {
      local.text.insert(2, "丁");
      await edit("late");
    };
    if (scenario === "前笔夹带外改" || scenario === "已排队后继续输入") {
      const observed = [];
      queue.publish = async (_, request) => {
        if (request?.commandId !== "move") return;
        if (scenario === "前笔夹带外改") void edit("edit");
        observed.push(queue.hasQueuedTextEdit(original.id, origin), queue.hasQueuedTextEdit("other", origin),
          queue.hasQueuedTextEdit(original.id, Y.createID(origin.client, origin.clock + 1)));
      };
      const moving = queue.command({ type: "card.move", id: "a", x: 40, y: 80, expected: "a0", followers: [] }, base, "move");
      if (scenario === "已排队后继续输入") void edit("edit");
      await moving;
      await queue.drain();
      assert.deepEqual(observed, [true, false, false]);
    } else await edit("edit");
    const pending = journal.get("pending:edit");
    assert.ok(pending.textConflict);
    assert.equal("textBase" in pending.request, false);
    assert.equal(pending.request.previous, base.canvas.digest);
    if (["同值", "仅其他对象", "初建"].includes(scenario)) {
      assert.equal(queue.deletedText, undefined);
      assert.equal(queue.canCancelCommand, true);
      await queue.cancelCommand();
      assert.equal(journal.size, 0);
      assert.equal(writes.length, 1);
      assert.ok(!queries.some(q => q.type === "receipt"));
      return;
    }
    let active = queue;
    if (scenario === "选择时断线") {
      offline = true;
      await active.resolveText("keep");
    }
    if (offline || scenario === "复核断线") {
      assert.equal(states.at(-1).error, "OFFLINE");
      assert.equal(queue.canCancelCommand, false);
      await queue.cancelCommand();
      assert.deepEqual([...journal.keys()], ["pending:edit"]);
      if (scenario === "旧拒绝记录") delete pending.textBase;
      active = new SaveQueue(queue.scope.activation, structuredClone(scene), async () => {}, state => states.push(state));
      active.journal = queue.journal;
      active.initialize({ pending: [structuredClone(pending)], gestures: [], drafts: [], images: [], copies: [] });
      offline = false;
      await active.retry();
    }
    const selected = [];
    active.selectCopy = id => selected.push(id);
    assert.deepEqual(active.deletedText.savedText, saved);
    assert.equal(active.canCancelCommand, false);
    assert.equal(active.canRetry, false);
    assert.equal(writes.filter(q => q.commandId === "edit").length, 1);
    assert.ok(!queries.some(q => q.type === "receipt"));
    if (scenario === "清空") {
      assert.equal(active.deletedText.value, null);
      await active.resolveText("clear");
      assert.deepEqual(writes.at(-1).drawings[1], { id: original.id, value: null });
      assert.deepEqual(writes.at(-1).drawings[0].value.text, saved.text);
      assert.deepEqual(selected, [writes.at(-1).drawings[0].id]);
      return;
    }
    const intent = local.text.toDelta();
    if (scenario === "已排队后继续输入") assert.deepEqual(intent, [{ insert: "甲乙丁" }]);
    assert.deepEqual(active.deletedText.value.text.delta, intent);
    if (scenario === "放弃后取回续写" || scenario === "仅格式") {
      await active.resolveText("keep");
      assert.equal(writes.length, 1);
      assert.equal(journal.size, 1);
      assert.ok([...journal.keys()][0].startsWith("copy:"));
      assert.deepEqual(selected, []);
      active = new SaveQueue(queue.scope.activation, structuredClone(scene), async () => {}, state => states.push(state),
        undefined, id => selected.push(id));
      active.journal = queue.journal;
      active.initialize({ pending: [], gestures: [], drafts: [], images: [], copies: structuredClone([...journal.values()]) });
      assert.deepEqual(active.copy(0).text.text.delta, intent);
      assert.deepEqual(active.copy(0).savedText, saved);
      assert.equal(active.copy(0).draft, scenario === "仅格式" ? "甲" : "甲乙丁");
      assert.equal(active.copy(0).original, scenario === "仅格式" ? "甲" : "甲丙");
      const held = Promise.withResolvers(), started = Promise.withResolvers();
      const apply = window.forkwise.applyCommand;
      window.forkwise.applyCommand = async request => {
        const receipt = await apply(request);
        started.resolve();
        await held.promise;
        return receipt;
      };
      const restore = active.compareCopy(0, true);
      await started.promise;
      assert.deepEqual(selected, []);
      const again = active.compareCopy(0, true);
      held.resolve();
      await Promise.all([restore, again]);
      assert.equal(writes.length, 2);
    } else await active.resolveText("copy");
    const copy = writes.at(-1);
    assert.notEqual(copy.commandId, "edit");
    assert.equal(copy.previous, scene.canvas.digest);
    Y.applyUpdate(remote.doc, Buffer.from(copy.update, "base64"));
    const items = elements(tree(remote.doc).surface);
    assert.equal(items.size, 2);
    assert.deepEqual(items.get(original.id).get("text").toDelta(), saved.text.delta);
    assert.deepEqual(items.get(copy.drawings[0].id).get("text").toDelta(), intent);
    if (scenario === "断线重开" || reopenedCopy) {
      assert.equal(states.at(-1).error, "ACK_UNKNOWN");
      assert.deepEqual(selected, []);
      if (reopenedCopy) {
        active = new SaveQueue(queue.scope.activation, structuredClone(scene), async () => {}, state => states.push(state),
          undefined, id => selected.push(id));
        active.journal = queue.journal;
        active.initialize({ pending: structuredClone([...journal.values()]), gestures: [], drafts: [], images: [], copies: [] });
        assert.deepEqual(selected, []);
      }
      window.forkwise.readResearch = async query => {
        if (query.type !== "receipt") return read(query);
        assert.deepEqual(query.request, copy);
        return { projectId: "p", commandId: copy.commandId, revision: 2 };
      };
      if (scenario === "重开后主动恢复副本") await active.retry({ selectRecoveredCopy: true });
      else await active.retry();
      assert.equal(writes.length, 2);
    }
    assert.deepEqual(selected, scenario === "副本重开" ? [] : [copy.drawings[0].id]);
    assert.equal(await active.drain(), true);
    if (scenario === "放弃后取回续写") {
      await active.compareCopy(0, false);
      const old = writes.at(-1).drawings[0];
      assert.deepEqual(old.value.text, saved.text);
      assert.deepEqual(selected, [copy.drawings[0].id, old.id]);
    }
    assert.equal(journal.size, scenario === "放弃后取回续写" || scenario === "仅格式" ? 1 : 0);
  });
}

for (const scenario of ["本地同时删除", "刷新失败", "启用批次改变", "副本冲突"]) {
  test("确定删除的独立文字 · " + scenario, async t => {
    const { queue, journal, scene, writes, states } = fixture(t, request => {
      if (request.drawings[0].id === "old") throw new Error("TEXT_DELETED");
      if (writes.length === 2) throw new Error("CONFLICT");
    });
    scene.canvas = { state: Buffer.from(canvasUpdate(undefined, () => {}).bytes).toString("base64"), digest: "b".repeat(64) };
    const value = { id: "old", type: "text", index: "a1", xywh: "[1,2,400,55]", text: { delta: [{ insert: "原稿" }] } };
    const op = text => ({ type: "canvas.draw", previous: queue.scene.canvas.digest,
      update: "AAA=", drawings: [{ id: "old", value: text }] });
    const read = window.forkwise.readResearch;
    if (scenario === "刷新失败" || scenario === "启用批次改变") {
      window.forkwise.readResearch = async () => { throw new Error(scenario === "刷新失败" ? "OFFLINE" : "ACTIVATION_CHANGED"); };
    }
    const first = queue.command(op(value), queue.scene, "first");
    if (scenario === "本地同时删除") await queue.command(op(null), queue.scene, "remove");
    await first;
    if (scenario === "本地同时删除") {
      assert.equal(await queue.drain(), true);
      assert.equal(writes.length, 1);
      assert.equal(journal.size, 0);
      assert.equal(queue.deletedText, undefined);
      return;
    }
    if (scenario !== "副本冲突") {
      assert.equal(queue.deletedText, undefined);
      assert.equal(journal.get("pending:first").deletedText, true);
      assert.equal(writes.length, 1);
      if (scenario === "启用批次改变") {
        assert.deepEqual(states.at(-1), { status: "denied", error: "ACTIVATION_CHANGED" });
        return;
      }
      assert.equal(states.at(-1).error, "OFFLINE");
      window.forkwise.readResearch = read;
      await queue.retry();
      assert.equal(writes.length, 1);
      assert.deepEqual(queue.deletedText.value, value);
      return;
    }
    const selected = [];
    queue.selectCopy = id => selected.push(id);
    await queue.resolveText("copy");
    assert.deepEqual(selected, []);
    assert.equal(states.at(-1).error, "CONFLICT");
    assert.equal(queue.canRetry, false);
    assert.equal(queue.canCancelCommand, false);
    assert.equal(queue.deletedText.source, "old");
    assert.equal(queue.deletedText.value.xywh, value.xywh);
    assert.equal(journal.size, 1);
    await queue.resolveText("copy");
    assert.equal(writes.length, 3);
    assert.notEqual(writes[1].commandId, writes[2].commandId);
    assert.notEqual(writes[1].drawings[0].id, writes[2].drawings[0].id);
    assert.equal(writes[2].drawings[0].value.xywh, "[25,26,400,55]");
    assert.deepEqual(selected, [writes[2].drawings[0].id]);
    assert.equal(journal.size, 0);
    assert.equal(await queue.drain(), true);
  });
}

for (const choice of ["keep", "clear", "linked", "pose", "conflict"]) {
  test("本地清空后远端已撤销删除，重新比较并明确处理 · " + choice, async t => {
    const { queue, scene, journal, states, writes } = fixture(t, request => {
      if (request.commandId === "first") throw new Error("TEXT_DELETED");
      if (choice === "conflict" && writes.length === 2) throw new Error("CONFLICT");
    });
    const restored = { id: "old", type: "text", index: "a1", xywh: "[1,2,400,55]", fontWeight: "700",
      text: { delta: [{ insert: "已恢复的原文" }] } };
    const initial = canvasUpdate(undefined, doc => {
      elements(tree(doc).surface).set("old", new Y.Map(Object.entries({ ...restored, text: new Y.Text("已恢复的原文") })));
    });
    scene.canvas = { state: Buffer.from(initial.bytes).toString("base64"), digest: "b".repeat(64) };
    scene.drawings = [{ id: "old", kind: "shape", native: restored, versionId: "returned", item: { versionId: "pose" } }];
    if (choice === "linked") scene.drawings.push({ id: "line", kind: "connector", versionId: "edge",
      native: { source: { id: "old" }, target: { position: [0, 0] } } });
    const op = value => ({ type: "canvas.draw", previous: queue.scene.canvas.digest, update: "AAA=", drawings: [{ id: "old", value }] });
    const first = queue.command(op({ ...restored, text: { delta: [{ insert: "本地改稿" }] } }), queue.scene, "first");
    await queue.command(op(null), queue.scene, "cleared");
    await first;
    assert.equal(await queue.drain(), false);
    assert.deepEqual(queue.deletedText.savedText, restored);
    assert.equal(queue.deletedText.value, null);
    assert.equal(queue.canRetry, false);
    assert.equal(journal.size, 2);
    assert.equal(writes.length, 1);
    if (choice === "pose") scene.drawings[0].item.versionId = "moved";
    const selected = [];
    queue.selectCopy = id => selected.push(id);
    await queue.resolveText(choice === "keep" ? "keep" : "clear");
    if (choice !== "clear") assert.deepEqual(selected, []);
    if (choice === "linked" || choice === "pose") {
      assert.equal(writes.length, 1);
      assert.equal(journal.size, 2);
      assert.equal(queue.deletedText.linked, choice === "linked");
      assert.equal(queue.deletedText.saved.item.versionId, choice === "linked" ? "pose" : "moved");
      await queue.resolveText("keep");
    }
    if (choice === "conflict") {
      assert.equal(states.at(-1).status, "failed");
      assert.equal(queue.deletedText.value, null);
      assert.equal(queue.deletedText.source, "old");
      assert.equal(journal.size, 1);
      await queue.resolveText("clear");
    }
    assert.equal(await queue.drain(), true);
    assert.equal(journal.size, 0);
    if (choice !== "clear" && choice !== "conflict") {
      assert.deepEqual(selected, []);
      return assert.equal(writes.length, 1);
    }
    const command = writes.at(-1);
    assert.equal(command.previous, scene.canvas.digest);
    assert.equal(command.drawings.length, 2);
    const { id, value } = command.drawings[0];
    assert.notEqual(id, "old");
    assert.deepEqual(selected, [id]);
    assert.deepEqual(value, { ...restored, id, index: "a2", xywh: "[25,26,400,55]" });
    assert.deepEqual(command.drawings[1], { id: "old", value: null });
    const doc = new Y.Doc();
    t.after(() => doc.destroy());
    Y.applyUpdate(doc, initial.bytes);
    Y.applyUpdate(doc, Buffer.from(command.update, "base64"));
    const shapes = elements(tree(doc).surface);
    assert.deepEqual([...shapes.keys()], [id]);
    assert.deepEqual(shapes.get(id).get("text").toDelta(), restored.text.delta);
  });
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

test("撤权后 400 ms 自动保存停止，原草稿留在原槽", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { queue, journal, writes } = fixture(t);
  queue.type("a", "title", "未确认", []);
  const draft = journal.get("draft:title:a");
  queue.revoke();
  t.mock.timers.tick(400);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes.length, 0);
  assert.equal(journal.size, 1);
  assert.equal(journal.get("draft:title:a"), draft);
});

test("原请求登记期间撤权，不新发，保留原号原参和草稿", async t => {
  const { queue, journal, writes, title } = fixture(t);
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const put = queue.journal.put;
  queue.journal.put = async (slot, value, settle) => {
    await put(slot, value, settle);
    if (slot.startsWith("pending:")) { entered.resolve(value); await release.promise; }
  };
  title("a", "未确认");
  const pending = await entered.promise;
  queue.revoke();
  release.resolve();
  assert.equal(await queue.drain(), false);
  assert.equal(writes.length, 0);
  assert.equal(journal.get("pending:" + pending.request.commandId), pending);
  assert.equal(journal.get("draft:title:a"), pending.draft);
});

test("撤权时甲已在途，允许它按回执结清，未发送的乙保留原稿", async t => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const { queue, journal, writes, title } = fixture(t, async () => { entered.resolve(); await release.promise; });
  title("a", "甲");
  await entered.promise;
  title("b", "乙");
  queue.revoke();
  release.resolve();
  assert.equal(await queue.drain(), false);
  assert.deepEqual(writes.map(r => r.title), ["甲"]);
  assert.equal(journal.size, 1);
  assert.equal(journal.get("draft:title:b").state, "乙");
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

test("删卡核实期间结束画布手势，原卡保留副本后手势须有明确结果", async t => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const { queue, scene, title, journal, writes, states } = fixture(t, async (request, current) => {
    if (request.type === "card.title") {
      current.cards.shift();
      current.project.revision++;
      current.canvas = { ...current.canvas, digest: "b".repeat(64) };
      throw new Error("DELETED");
    }
    if (request.previous !== current.canvas.digest) throw new Error("CONFLICT");
  });
  const read = window.forkwise.readResearch;
  window.forkwise.readResearch = async query => {
    if (query.type === "project") { entered.resolve(); await release.promise; }
    return read(query);
  };
  title("a", "已被删除的卡片");
  await entered.promise;
  const gesture = queue.command({ type: "canvas.draw", previous: queue.scene.canvas.digest, update: "AAA=",
    drawings: [{ id: "s", value: { id: "s" } }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes.length, 1);
  assert.equal([...journal.keys()].filter(k => k.startsWith("gesture:")).length, 1);
  release.resolve();
  await gesture;
  assert.equal(await queue.drain(), false);
  assert.equal(queue.copy(0).draft, "已被删除的卡片");
  assert.equal(states.at(-1).error, "CONFLICT");
  assert.ok(queue.paused && queue.canReloadCanvas);
  await queue.cancelCommand();
  assert.ok(await queue.drain());
  assert.equal(scene.project.revision, 2);
  assert.equal(queue.busy, false);
  assert.equal(states.at(-1).status, "saved");
  assert.deepEqual([...journal.keys()].map(k => k.split(":")[0]), ["copy"]);
});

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

for (const external of [false, true]) {
  test("第一笔回执迟到，第二笔" + (external ? "遇到外部修订仍保留原冲突" : "只提交自己的原生变化"), async t => {
    const doc = new Y.Doc();
    t.after(() => doc.destroy());
    const snapshot = marker => ({ digest: marker.repeat(64), state: Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64") });
    const initial = snapshot("a");
    doc.getMap("strokes").set("one", 1);
    const first = snapshot("b");
    const vector = Y.encodeStateVector(doc);
    doc.getMap("strokes").set("two", 2);
    const second = snapshot("c");
    const onlySecond = Buffer.from(Y.encodeStateAsUpdate(doc, vector)).toString("base64");
    const gate = Promise.withResolvers();
    const { queue, scene, journal, writes, states } = fixture(t, async (request, current) => {
      if (request.drawings[0].id === "one") {
        await gate.promise;
        current.canvas = first;
      } else {
        if (request.previous !== current.canvas.digest) throw new Error("CONFLICT");
        current.canvas = second;
      }
    });
    scene.canvas = queue.scene.canvas = initial;
    if (external) {
      const read = window.forkwise.readResearch;
      window.forkwise.readResearch = async query => {
        if (query.type === "project" && scene.project.revision === 2) {
          scene.project.revision++;
          scene.canvas = snapshot("d");
        }
        return read(query);
      };
    }
    const draw = (id, update) => queue.command({ type: "canvas.draw", previous: initial.digest, update, drawings: [{ id, value: { id } }] });
    const a = draw("one", first.state);
    const b = draw("two", second.state);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(writes.length, 1);
    gate.resolve();
    await Promise.all([a, b]);
    assert.equal(writes.length, 2);
    assert.notEqual(writes[0].commandId, writes[1].commandId);
    assert.equal(writes[1].previous, external ? initial.digest : first.digest);
    assert.equal(writes[1].update, external ? second.state : onlySecond);
    assert.equal(await queue.drain(), !external);
    if (external) {
      assert.equal(states.at(-1).error, "CONFLICT");
      assert.deepEqual(journal.get("pending:" + writes[1].commandId), { request: writes[1] });
    } else {
      assert.equal(journal.size, 0);
      assert.equal(states.at(-1).status, "saved");
    }
  });
}

for (const scenario of ["标题时钟优先", "拖动时钟优先", "旧日志无标签字段", "旧日志仅存中间框", "拖动夹带错误框"]) {
  test("已确认标题增高后恢复移卡，" + scenario, async t => {
    const { queue, scene, journal } = fixture(t);
    const block = "pose-a";
    const card = { id: "a", body: { id: "body:a" }, item: { id: block, versionId: "before",
      pose: { x: 0, y: 0, width: 280, height: 52 } } };
    const original = [460, 16, 40, 20], confirmed = [460, 46, 40, 20], intermediate = [560, 66, 40, 20];
    const line = { id: "line", type: "connector", mode: 0, source: { id: block, position: [1, 0.5] },
      target: { position: [680, 26] }, labelXYWH: original, labelOffset: { distance: 0.5 } };
    const initial = canvasUpdate(undefined, doc => {
      changeRef(doc, null, card);
      elements(tree(doc).surface).set("line", new Y.Map(Object.entries({ ...line, text: new Y.Text("标签") })));
    });
    const title = new Y.Doc(), drag = new Y.Doc();
    t.after(() => { title.destroy(); drag.destroy(); });
    title.clientID = 20;
    drag.clientID = scenario === "标题时钟优先" ? 10 : 30;
    for (const doc of [title, drag]) Y.applyUpdate(doc, initial.bytes);
    const nativeLine = doc => elements(tree(doc).surface).get("line");
    const vector = Y.encodeStateVector(drag);
    tree(drag).blocks.get(block).set("prop:xywh", "[200,100,280,52]");
    const wrong = [561, 66, 40, 20];
    const legacy = scenario === "旧日志无标签字段", forged = scenario === "拖动夹带错误框";
    if (!legacy) nativeLine(drag).set("labelXYWH", forged ? wrong : intermediate);
    tree(title).blocks.get(block).set("prop:xywh", "[0,0,280,172]");
    nativeLine(title).set("labelXYWH", confirmed);
    const bytes = update => Buffer.from(update).toString("base64");
    scene.canvas = { digest: "b".repeat(64), state: bytes(Y.encodeStateAsUpdate(title)) };
    scene.project.revision = 2;
    scene.cards = [{ ...card, item: { ...card.item, versionId: "after", pose: { ...card.item.pose, height: 172 } } }];
    scene.drawings = [{ id: "line", kind: "connector", native: { ...line, labelXYWH: confirmed } }];
    queue.scene = structuredClone(scene);
    const gesture = { commandId: "move", generation: 1, predecessor: "title", confirmed: { from: 1, through: 2 },
      base: { revision: 1, digest: "a".repeat(64), pose: "before",
        ...(!legacy && (scenario === "旧日志仅存中间框" ? { labels: new Map([["line", intermediate]]) }
          : { originalPoses: new Map([[block, card.item.pose]]) })) },
      op: { type: "card.move", id: card.id, expected: "before", x: 200, y: 100, followers: [],
        native: { previous: "a".repeat(64), update: bytes(Y.encodeStateAsUpdate(drag, vector)) } } };
    journal.set("gesture:move", gesture);
    const requests = [];
    window.forkwise.applyCommand = async request => {
      requests.push(request);
      return { projectId: "p", commandId: request.commandId, revision: ++scene.project.revision };
    };
    queue.initialize({ pending: [], drafts: [], copies: [], images: [], gestures: [structuredClone(gesture)] });
    await queue.retry();
    assert.ok(await queue.drain());
    assert.equal(journal.size, 0);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request.expected, "after");
    assert.equal(request.native.previous, scene.canvas.digest);
    Y.applyUpdate(title, Buffer.from(request.native.update, "base64"));
    assert.equal(tree(title).blocks.get(block).get("prop:xywh"), "[200,100,280,172]");
    // 夹带的框必须送达原有整图校验，不能被重基当成原生中间帧抹去。
    assert.deepEqual(nativeLine(title).get("labelXYWH"), forged ? wrong : confirmed);
    assert.equal(Y.decodeStateVector(Y.encodeStateVector(title)).get(drag.clientID), legacy ? 1 : 2);
  });
}

for (const scenario of ["移标签后拖卡", "旧偏移错误框", "移批注后拖卡", "改绑后拖卡", "移卡后改线宽", "移卡后拖标签",
  "移卡后切折线", "移卡后拖标签再改线宽", "移卡后改绑", "移卡后从无关卡改绑到批注"]) {
  test("本卡连向随动批注，前笔回执迟到：" + scenario, async t => {
    const mark = scenario === "移批注后拖卡", forged = scenario === "旧偏移错误框";
    const reverse = scenario.startsWith("移卡后"), resize = scenario === "移卡后改线宽";
    const route = scenario === "移卡后切折线", triple = scenario === "移卡后拖标签再改线宽";
    const rebind = scenario === "改绑后拖卡", retarget = scenario === "移卡后改绑";
    const incoming = scenario === "移卡后从无关卡改绑到批注";
    const { queue, scene, journal } = fixture(t);
    const card = { id: "a", body: { id: "body:a" }, item: { id: "pose-a", versionId: "a0",
      pose: { x: 0, y: 0, width: 280, height: 52 } } };
    const shape = { id: "mark", kind: "shape", native: { id: "mark", type: "shape", xywh: "[680,0,100,52]" }, item: { id: "mark", versionId: "s0",
      pose: { x: 680, y: 0, width: 100, height: 52 } },
      attachment: { id: "link", versionId: "f0", target: { itemId: card.item.id } } };
    const line = { id: "line", type: "connector", mode: 0, source: { id: card.item.id, position: [1, 0.5] },
      target: { id: shape.id, position: [0, 0.5] }, labelXYWH: [460, 16, 40, 20], labelOffset: { distance: 0.5 } };
    const other = { ...card, id: "b", body: { id: "body:b" }, item: { ...card.item, id: "pose-b" } };
    const thirdCard = { ...card, id: "c", body: { id: "body:c" }, item: { ...card.item, id: "pose-c",
      pose: { ...card.item.pose, x: 580 } } };
    if (rebind || incoming) line.source.id = other.item.id;
    if (incoming) {
      line.target.id = thirdCard.item.id;
      line.labelXYWH = [410, 16, 40, 20];
    }
    const initial = canvasUpdate(undefined, doc => {
      changeRef(doc, null, card);
      if (rebind || retarget || incoming) changeRef(doc, null, other);
      if (incoming) changeRef(doc, null, thirdCard);
      elements(tree(doc).surface).set(shape.id, new Y.Map(Object.entries(shape.native)));
      elements(tree(doc).surface).set(line.id, new Y.Map(Object.entries({ ...line, text: new Y.Text("标签") })));
    });
    const bytes = update => Buffer.from(update).toString("base64");
    const board = new Y.Doc(), saved = new Y.Doc();
    t.after(() => { board.destroy(); saved.destroy(); });
    for (const doc of [board, saved]) Y.applyUpdate(doc, initial.bytes);
    scene.cards = incoming ? [card, other, thirdCard] : rebind || retarget ? [card, other] : [card];
    scene.drawings = [shape, { id: line.id, kind: "connector", native: line }];
    scene.canvas.state = bytes(initial.bytes);
    queue.scene = structuredClone(scene);
    const started = Promise.withResolvers(), resume = Promise.withResolvers();
    const requests = [];
    const fields = mark ? { labelOffset: line.labelOffset, labelXYWH: [510, 16, 40, 20] }
      : { labelOffset: { distance: 0.25 }, labelXYWH: [360, 16, 40, 20] };
    const markX = mark ? 780 : 680;
    const nativeLine = doc => elements(tree(doc).surface).get(line.id);
    const nativeMark = doc => elements(tree(doc).surface).get(shape.id);
    window.forkwise.applyCommand = async request => {
      requests.push(request);
      if (requests.length === 1) {
        Y.applyUpdate(saved, Buffer.from(request.update ?? request.native.update, "base64"));
        if (reverse) {
          // 写入端自动随动，但画布仍显示拖动时的旧批注。
          scene.cards[0] = { ...card, item: { ...card.item, pose: { ...card.item.pose, x: 200, y: 100 } } };
          if (!incoming) nativeLine(saved).set("labelXYWH", [660, 116, 40, 20]);
          nativeMark(saved).set("xywh", "[880,100,100,52]");
        }
        scene.drawings[0] = { ...shape, native: nativeMark(saved).toJSON(), item: { ...shape.item,
          pose: { ...shape.item.pose, x: reverse ? 880 : markX, y: reverse ? 100 : 0 } } };
        scene.drawings[1].native = nativeLine(saved).toJSON();
        scene.canvas = { digest: "b".repeat(64), state: bytes(Y.encodeStateAsUpdate(saved)) };
        started.resolve();
        await resume.promise;
      } else if (triple && requests.length === 2) {
        Y.applyUpdate(saved, Buffer.from(request.update, "base64"));
        scene.drawings[1].native = nativeLine(saved).toJSON();
        assert.deepEqual(request.drawings[0].value, scene.drawings[1].native);
        scene.canvas = { digest: "c".repeat(64), state: bytes(Y.encodeStateAsUpdate(saved)) };
      }
      return { projectId: "p", commandId: request.commandId, revision: ++scene.project.revision };
    };
    const vector = Y.encodeStateVector(board), previous = scene.canvas.digest;
    const update = () => bytes(Y.encodeStateAsUpdate(board, vector));
    const wrong = [560, 66, 40, 20];
    const move = prior => {
      tree(board).blocks.get(card.item.id).set("prop:xywh", "[200,100,280,52]");
      if (!incoming) nativeLine(board).set("labelXYWH", forged || reverse ? wrong : mark ? [610, 66, 40, 20] : [510, 91, 40, 20]);
      return queue.command({ type: "card.move", id: card.id, expected: "a0", x: 200, y: 100,
        followers: [{ id: shape.id, pose: "s0", attachment: "f0" }], native: { previous, update: update() } }, queue.scene, "move", prior);
    };
    const draw = (prior, widthOnly = false) => {
      if (mark) nativeMark(board).set("xywh", "[780,0,100,52]");
      if (rebind) nativeLine(board).set("source", { ...line.source, id: card.item.id });
      // 真实最近点与用偏移反算的位置可能只差浮点末位。
      const changes = incoming ? { target: { ...line.target, id: shape.id }, labelXYWH: [460, 16, 40, 20] }
        : retarget ? { source: { ...line.source, id: other.item.id }, labelXYWH: [460, 16, 40, 20] }
        : resize || widthOnly ? { strokeWidth: 10 } : route ? { mode: 1, labelXYWH: wrong }
        : reverse ? { ...fields, labelXYWH: [triple ? 510.00000000000006 : 510, 91, 40, 20] } : fields;
      for (const [key, value] of Object.entries(changes)) nativeLine(board).set(key, value);
      const drawings = [{ id: line.id, value: nativeLine(board).toJSON() }];
      if (mark) drawings.push({ id: shape.id, value: nativeMark(board).toJSON() });
      return queue.command({ type: "canvas.draw", previous, update: update(), drawings }, queue.scene, widthOnly ? "width" : "draw", prior);
    };
    const first = reverse ? move() : draw();
    await started.promise;
    const prior = () => ({ cards: new Map([[card.id, tree(board).blocks.get(card.item.id).get("prop:xywh")]]),
      drawings: new Map([[shape.id, nativeMark(board).toJSON()], [line.id, nativeLine(board).toJSON()]]) });
    const second = reverse ? draw(prior()) : move(prior());
    const third = triple && draw(prior(), true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests.length, 1);
    const pending = journal.get(reverse ? "gesture:draw" : "gesture:move");
    assert.deepEqual(pending.base.originalPoses.get(shape.id), { ...shape.item.pose, x: markX });
    resume.resolve();
    await Promise.all([first, second, third]);
    assert.ok(await queue.drain());
    assert.equal(journal.size, 0);
    assert.equal(requests.length, triple ? 3 : 2);
    const change = requests.at(-1).native ?? requests.at(-1);
    assert.equal(change.previous, scene.canvas.digest);
    Y.applyUpdate(saved, Buffer.from(change.update, "base64"));
    if (reverse) {
      const actual = nativeLine(saved).toJSON();
      assert.deepEqual(change.drawings[0].value, actual);
      assert.deepEqual(actual.labelXYWH, retarget || incoming ? [560, 66, 40, 20] : resize || route ? [660, 116, 40, 20] : [560, 116, 40, 20]);
      assert.equal(actual.labelOffset.distance, resize || route || retarget || incoming ? 0.5 : 0.25);
      assert.equal(actual.source.id, retarget || incoming ? other.item.id : card.item.id);
      assert.equal(actual.target.id, shape.id);
      assert.equal(actual.mode, route ? 1 : 0);
      if (resize || triple) assert.equal(actual.strokeWidth, 10);
      return;
    }
    assert.deepEqual(nativeLine(saved).get("labelXYWH"), forged ? wrong : fields.labelXYWH);
    assert.deepEqual(nativeLine(saved).get("labelOffset"), fields.labelOffset);
  });
}

for (const scenario of ["原窗口重试", "首笔后重开", "第二笔登记失败后重开", "第二笔已打包后重开", "外部插入修订", "两笔间编辑正文",
  "首笔失败时收第三笔", "恢复期间再添一笔"]) {
  test("三笔连画丢失首笔回执，" + scenario, async t => {
    const { queue, scene, journal, states } = fixture(t);
    const board = new Y.Doc(), page = new Y.Doc();
    t.after(() => { board.destroy(); page.destroy(); });
    const bytes = update => Buffer.from(update).toString("base64");
    const snapshots = [], increments = [];
    for (let i = 0; i <= 4; i++) {
      const vector = Y.encodeStateVector(board);
      if (i) board.getMap("strokes").set("s" + i, i);
      snapshots.push({ digest: "abcde"[i].repeat(64), state: bytes(Y.encodeStateAsUpdate(board)) });
      increments.push(bytes(Y.encodeStateAsUpdate(board, vector)));
    }
    queue.scene.canvas = scene.canvas = snapshots[0];
    const initial = pageUpdate({ body: { id: "body:a" } });
    Y.applyUpdate(page, initial.native.bytes);
    const paragraph = [...page.getMap("blocks").values()].find(b => b.get("sys:flavour") === "affine:paragraph");
    paragraph.get("prop:text").insert(0, "穿插正文");
    const body = { version: "v0", digest: "e".repeat(64), state: bytes(initial.native.bytes), blocks: initial.blocks };
    scene.cards[0].body = queue.scene.cards[0].body = { id: "body:a", versionId: body.version };
    const receipts = new Map(), calls = [], checks = [];
    const first = Promise.withResolvers(), release = Promise.withResolvers();
    const second = Promise.withResolvers(), resume = Promise.withResolvers();
    const read = window.forkwise.readResearch;
    window.forkwise.readResearch = async query => {
      if (query.type === "body") return body;
      if (query.type !== "receipt") return read(query);
      checks.push(JSON.stringify(query.request));
      return receipts.get(query.request.commandId) ?? null;
    };
    window.forkwise.applyCommand = async request => {
      calls.push(request);
      assert.deepEqual(journal.get("pending:" + request.commandId).request, request);
      assert.ok(!journal.has("gesture:" + request.commandId));
      const n = Number(request.drawings?.[0].id.slice(1));
      if (request.type === "body.edit") {
        assert.equal(request.expected, body.version);
        scene.cards[0].body = { ...scene.cards[0].body, versionId: "v1" };
      } else {
        if (request.previous !== scene.canvas.digest) throw new Error("CONFLICT");
        assert.equal(request.update, increments[n]);
        scene.canvas = snapshots[n];
      }
      const receipt = { projectId: "p", commandId: request.commandId, revision: ++scene.project.revision,
        ...(request.type === "body.edit" ? { versions: { body: "v1" } } : {}) };
      receipts.set(request.commandId, receipt);
      if (n === 1) { first.resolve(); await release.promise; throw new Error("OFFLINE"); }
      if (n === 2 && scenario === "恢复期间再添一笔") { second.resolve(); await resume.promise; }
      if (n === 2 && scenario === "第二笔已打包后重开") throw new Error("OFFLINE");
      return receipt;
    };
    const load = prefix => structuredClone([...journal].reverse().filter(([k]) => k.startsWith(prefix)).map(([, v]) => v));
    const reopen = () => {
      const restored = new SaveQueue(queue.scope.activation, structuredClone(scene), async () => {}, state => states.push(state));
      restored.journal.put = queue.journal.put;
      restored.journal.remove = queue.journal.remove;
      restored.initialize({ drafts: load("draft:"), pending: load("pending:"), gestures: load("gesture:"), copies: [], images: [] });
      assert.equal(states.at(-1).status, "recover");
      return restored;
    };
    const draw = n => queue.command({ type: "canvas.draw", previous: snapshots[0].digest, update: snapshots[n].state,
      drawings: [{ id: "s" + n, value: { i: n } }] });
    const a = draw(1);
    await first.promise;
    const b = draw(2);
    if (scenario === "两笔间编辑正文") queue.type("a", "body", bytes(Y.encodeStateAsUpdate(page)), []);
    const capture = scenario === "首笔失败时收第三笔";
    let captured = 0;
    if (capture) queue.beforeFailure = async () => { captured++; void draw(3); };
    const c = capture ? undefined : draw(3);
    await new Promise(resolve => setImmediate(resolve));
    const beforeFailure = load("gesture:").sort((x, y) => x.generation - y.generation);
    assert.equal(beforeFailure.length, capture ? 1 : 2);
    release.resolve();
    await Promise.all([a, b, c]);
    assert.equal(await queue.drain(), false);
    assert.equal(calls.length, 1);
    assert.equal(captured, capture ? 1 : 0);
    const waiting = load("gesture:").sort((x, y) => x.generation - y.generation);
    assert.deepEqual(waiting.slice(0, beforeFailure.length), beforeFailure);
    const ids = [calls[0].commandId, ...waiting.map(x => x.commandId)];
    assert.deepEqual(waiting.map(x => x.predecessor), ids.slice(0, 2));
    assert.deepEqual(waiting.map(x => x.op.drawings[0].id), ["s2", "s3"]);
    assert.deepEqual(load("gesture:").reverse(), waiting);
    if (scenario === "外部插入修订") {
      scene.project.revision++;
      scene.canvas = { ...scene.canvas, digest: "f".repeat(64) };
    }
    if (scenario === "第二笔登记失败后重开") {
      const put = queue.journal.put;
      queue.journal.put = async (key, ...args) => {
        if (key === "pending:" + ids[1]) {
          queue.journal.put = put;
          throw new Error("RECOVERY_FAILED");
        }
        return put(key, ...args);
      };
    }
    let q = scenario === "原窗口重试" ? queue : reopen();
    const retry = q.retry();
    const extra = scenario === "恢复期间再添一笔";
    if (extra) {
      await second.promise;
      assert.equal(q.scene.project.revision, 2);
      const vector = Y.encodeStateVectorFromUpdate(Buffer.from(q.scene.canvas.state, "base64"));
      const fourth = q.command({ type: "canvas.draw", previous: q.scene.canvas.digest, update: bytes(Y.encodeStateAsUpdate(board, vector)),
        drawings: [{ id: "s4", value: { i: 4 } }] });
      const next = load("gesture:").find(g => g.op.drawings[0].id === "s4");
      assert.equal(next.predecessor, ids[2]);
      ids.push(next.commandId);
      resume.resolve();
      await fourth;
    }
    await retry;
    assert.deepEqual(checks, [JSON.stringify(calls[0])]);
    if (scenario === "外部插入修订") {
      assert.equal(calls[1].previous, snapshots[0].digest);
      assert.equal(calls[1].update, snapshots[2].state);
      assert.deepEqual(calls.map(r => r.commandId), ids.slice(0, 2));
      assert.equal(states.at(-1).error, "CONFLICT");
      assert.ok(q.canReloadCanvas);
      await q.cancelCommand();
      assert.deepEqual(checks, calls.map(r => JSON.stringify(r)));
      assert.equal(await q.drain(), false);
      assert.deepEqual(load("gesture:"), [waiting[1]]);
      q = reopen();
      await q.retry();
      assert.ok(q.canReloadCanvas && !q.canRetry);
      assert.equal(await q.drain(), false);
      await q.cancelCommand();
      assert.equal(calls.length, 2);
      assert.equal(checks.length, 2);
    } else {
      if (scenario === "第二笔登记失败后重开") {
        assert.equal(await q.drain(), false);
        assert.deepEqual(load("pending:"), []);
        assert.equal(calls.length, 1);
        assert.deepEqual(load("gesture:").reverse(), [{ ...waiting[0], confirmed: { from: 1, through: 2 } }, waiting[1]]);
        q = reopen();
        await q.retry();
        assert.deepEqual(checks, [JSON.stringify(calls[0])]);
      }
      if (scenario === "第二笔已打包后重开") {
        assert.equal(await q.drain(), false);
        assert.deepEqual(load("pending:").map(p => p.request), [calls[1]]);
        assert.deepEqual(load("gesture:"), [waiting[1]]);
        q = reopen();
        await q.retry();
        assert.deepEqual(checks, calls.slice(0, 2).map(r => JSON.stringify(r)));
      }
      assert.deepEqual(calls.filter(r => r.type === "canvas.draw").map(r => r.commandId), ids);
      const order = scenario === "两笔间编辑正文" ? ["s1", "s2", "body.edit", "s3"] : ["s1", "s2", "s3"];
      if (extra) order.push("s4");
      assert.deepEqual(calls.map(r => r.drawings?.[0].id ?? r.type), order);
      assert.deepEqual(scene.canvas, snapshots[extra ? 4 : 3]);
    }
    assert.ok(await q.drain());
    assert.equal(states.at(-1).status, "saved");
    assert.equal(journal.size, 0);
  });
}

test("暂停后续画和重开都预留在途笔迹层级，按真实回执逐笔释放", async t => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const { queue, scene, journal, writes } = fixture(t, async request => {
    if (request.drawings[0].id === "a") {
      entered.resolve();
      await release.promise;
      throw new Error("OFFLINE");
    }
  });
  const first = queue.command({ type: "canvas.draw", previous: scene.canvas.digest,
    update: "AAA=", drawings: [{ id: "a", value: { index: "a1" } }] }, queue.scene, "a");
  await entered.promise;
  const activeIndex = queue.pendingDrawingIndex;
  release.resolve();
  await first;
  assert.equal(activeIndex, "a1");
  assert.ok(queue.paused);
  assert.equal(queue.pendingDrawingIndex, "a1");
  const pending = [...journal.values()];
  const recovered = [];
  const restored = new SaveQueue(queue.scope.activation, structuredClone(scene), async (_, cmd, draft, confirmed) => {
    if (confirmed) recovered.push([cmd?.commandId, confirmed]);
  }, () => {});
  restored.journal.put = queue.journal.put;
  restored.journal.remove = queue.journal.remove;
  restored.initialize({ pending, gestures: [], drafts: [], copies: [], images: [] });
  assert.equal(restored.pendingDrawingIndex, "a1");
  for (const [id, index] of [["b", "a2"], ["c", "a3"]]) {
    await restored.command({ type: "canvas.draw", previous: scene.canvas.digest, update: "AAA=",
      drawings: [{ id, value: { index } }] }, restored.scene, id);
    assert.equal(restored.pendingDrawingIndex, index);
  }
  assert.equal(writes.length, 1);
  assert.equal(journal.get("gesture:b").predecessor, "a");
  assert.equal(journal.get("gesture:c").predecessor, "b");
  const read = window.forkwise.readResearch;
  window.forkwise.readResearch = async query => {
    if (query.type !== "receipt") return read(query);
    assert.deepEqual(query.request, writes[0]);
    return { commandId: "a", projectId: "p", revision: ++scene.project.revision };
  };
  await restored.retry();
  assert.ok(await restored.drain());
  assert.deepEqual(recovered, [[undefined, "a"], ["b", "b"], ["c", "c"]]);
  assert.equal(restored.pendingDrawingIndex, undefined);
  assert.equal(journal.size, 0);
  assert.deepEqual(writes.map(r => r.commandId), ["a", "b", "c"]);
});

for (const [phase, reason] of [
  ["正文冲突", "DENIED"], ["标题冲突", "DENIED"], ["删除后刷新", "DENIED"],
  ["标题冲突", "OFFLINE"], ["删除后刷新", "DENIED_HIDDEN"],
]) {
  test(phase + "复核遇到 " + reason + "，只有明确失权才跳过手势并立即撤下内容，原槽保留", async t => {
    const body = phase === "正文冲突";
    const original = phase === "删除后刷新" ? "DELETED" : "CONFLICT";
    const { queue, journal, title, states, writes } = fixture(t, async () => { throw new Error(original); });
    const reads = [];
    let gestures = 0;
    queue.beforeFailure = async () => { gestures++; };
    window.forkwise.readResearch = async query => {
      reads.push(query.type);
      if (body && reads.length === 1) return { version: "v2" };
      throw new Error("读取失败 " + reason);
    };
    if (body) {
      // 首读发现正文已换版，尚未发出命令。冲突展示需要再读一次原文。
      queue.scene.cards[0].body = { id: "body:a", versionId: "v1" };
      queue.type("a", "body", tablePage(t).state(), []);
    } else title("a", "甲");
    assert.equal(await queue.drain(), false);
    assert.deepEqual(reads, body ? ["body", "body"] : ["project"]);
    assert.deepEqual(states.at(-1), reason === "DENIED"
      ? { status: "denied", error: "DENIED" } : { status: "failed", error: original });
    assert.equal(gestures, reason === "DENIED" ? 0 : 1);
    assert.equal(queue.canRetry, true);
    assert.equal(queue.copyCount, 0);
    assert.equal(writes.length, body ? 0 : 1);
    assert.equal(journal.size, body ? 1 : 2);
    const draft = journal.get(body ? "draft:body:a" : "draft:title:a");
    assert.equal(draft.card, "a");
    if (!body) {
      const pending = journal.get("pending:" + writes[0].commandId);
      assert.deepEqual(pending.request, writes[0]);
      assert.deepEqual(pending.draft, draft);
    }
  });
}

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

function tablePage(t, nested = false) {
  const card = { body: { id: "body:a" } };
  const base = { state: pageUpdate(card).native.bytes, seq: 1, digest: "a".repeat(64) };
  const doc = new Y.Doc();
  t.after(() => doc.destroy());
  Y.applyUpdate(doc, base.state);
  const vector = Y.encodeStateVector(doc);
  const blocks = doc.getMap("blocks");
  const table = new Y.Map([["sys:id", "t"], ["sys:flavour", "affine:table"], ["sys:version", 1], ["sys:children", new Y.Array()]]);
  blocks.set("t", table);
  [...blocks.values()].find(b => b.get("sys:flavour") === "affine:note").get("sys:children").push(["t"]);
  const text = new Y.Text();
  if (nested) {
    table.set("prop:rows", new Y.Map([["r", new Y.Map([["order", "a0a"]])], ["b", new Y.Map([["order", "a0Z"]])]]));
    table.set("prop:columns", new Y.Map([["c", new Y.Map([["order", "a0a"], ["width", 180]])],
      ["d", new Y.Map([["order", "a0Z"]])]]));
    table.set("prop:cells", new Y.Map([["r:c", new Y.Map([["text", text]])], ["r:d", new Y.Map([["text", new Y.Text("乙")]])],
      ["b:c", new Y.Map([["text", new Y.Text("丙")]])], ["b:d", new Y.Map([["text", new Y.Text("丁")]])]]));
  } else {
    for (const [key, id, prop, order] of [["rows", "b", "rowId", "a0a"], ["rows", "r", "rowId", "a0Z"],
      ["columns", "d", "columnId", "a0a"], ["columns", "c", "columnId", "a0Z"]]) {
      table.set("prop:" + key + "." + id + "." + prop, id);
      table.set("prop:" + key + "." + id + ".order", order);
    }
    table.set("prop:columns.c.width", 180);
    table.set("prop:rows.b.backgroundColor", undefined);
    table.set("prop:cells.r:c.text", text);
    table.set("prop:cells.r:d.text", new Y.Text(" "));
    table.set("prop:cells.b:d.text", new Y.Text());
  }
  text.insert(0, "甲", { bold: true });
  return { card, base, doc, table, state: () => Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64"),
    input: () => JSON.parse(JSON.stringify({ blocks: projectBody(doc), update: Buffer.from(Y.encodeStateAsUpdate(doc, vector)).toString("base64") })) };
}

test("表格平铺键按上游顺序投影，保留空格、惰性空格和富文本，拒绝伪造正文", t => {
  const { card, base, input } = tablePage(t);
  const command = input();
  const table = command.blocks.at(-1);
  assert.deepEqual(table.rows, [[{ text: "甲" }, { text: " " }], [{ text: "" }, { text: "" }]]);
  assert.deepEqual(table.native.props["cells.r:c.text"], { delta: [{ insert: "甲", attributes: { bold: true } }] });
  assert.equal(table.native.props["columns.c.width"], 180);
  assert.deepEqual(pageUpdate(card, base, command).blocks, command.blocks);
  table.rows[0][0].text = "伪造";
  assert.throws(() => pageUpdate(card, base, command), /NATIVE_MISMATCH/);
});

test("表格不接受新旧结构混搭、行列身份错位、非法顺序、孤格或非原生文本", t => {
  for (const [key, value] of [["rows", new Y.Map()], ["rows.r.rowId", "b"], ["columns.c.columnId", "other"],
    ["columns.c.order", 1], ["rows.b.order", ""], ["cells.x:c.text", new Y.Text("孤格")],
    ["cells.r:c.text", "伪造"], ["cells.r:d.text", undefined], ["cells.r:d.html", "伪造"], ["columns.c.width", "180"]]) {
    const { table, doc } = tablePage(t);
    table.set("prop:" + key, value);
    assert.throws(() => projectBody(doc), /NATIVE_MISMATCH/, key);
  }
});

test("旧表格行列按原显示顺序展平，编辑其他段落不颠倒表格也不改写旧稿", t => {
  const { card, input, state } = tablePage(t, true);
  const original = input().blocks;
  const rows = [[{ text: "甲" }, { text: "乙" }], [{ text: "丙" }, { text: "丁" }]];
  assert.deepEqual(original.at(-1).rows, rows);
  const saved = Buffer.from(state(), "base64");
  const doc = new Y.Doc();
  t.after(() => doc.destroy());
  Y.applyUpdate(doc, editorPage(saved, original).bytes);
  assert.deepEqual(projectBody(doc).at(-1).rows, rows);
  doc.getMap("blocks").get(original[0].id).get("prop:text").insert(0, "无关段落");
  const update = Buffer.from(Y.encodeStateAsUpdate(doc, Y.encodeStateVectorFromUpdate(saved))).toString("base64");
  const changed = pageUpdate(card, { state: saved }, { update, blocks: projectBody(doc) });
  assert.equal(changed.blocks[0].text, "无关段落");
  assert.deepEqual(changed.blocks.at(-1).rows, rows);
  assert.deepEqual(input().blocks, original);
  assert.equal(saved.toString("base64"), state());
});

test("旧表格重复排序键按旧顺序分配可插入的新键，缺格和旧字符串可编辑", t => {
  const { table, input, state } = tablePage(t, true);
  for (const group of ["rows", "columns"]) {
    table.set("prop:" + group, new Y.Map(["b", "a", "m"].map(id =>
      [id, new Y.Map([["order", id === "b" ? "a0Z" : "a0a"]])])));
  }
  table.set("prop:cells", new Y.Map([["a:m", new Y.Map([["text", "原文"]])], ["m:b", new Y.Map()]]));
  const original = input().blocks;
  const page = editorPage(Buffer.from(state(), "base64"), original);
  const doc = new Y.Doc();
  t.after(() => doc.destroy());
  Y.applyUpdate(doc, page.bytes);
  const flat = doc.getMap("blocks").get("t");
  for (const group of ["rows", "columns"]) {
    assert.deepEqual(["a", "m", "b"].map(id => flat.get("prop:" + group + "." + id + ".order")), ["a0", "a1", "a2"]);
  }
  assert.deepEqual(page.blocks.at(-1).rows, original.at(-1).rows);
  for (const key of ["a:m", "m:b", "b:b"]) {
    const text = flat.get("prop:cells." + key + ".text");
    assert.ok(text instanceof Y.Text);
    assert.equal(text.toString(), key === "a:m" ? "原文" : "");
  }
});

test("旧表格缺顺序、空轴和空格可原样准入，显示补齐不写回", async t => {
  const { queue, scene, writes, journal } = fixture(t);
  const { table, input, state } = tablePage(t, true);
  const read = window.forkwise.readResearch;
  scene.cards[0].body = queue.scene.cards[0].body = { id: "body:a", versionId: "v1" };
  for (const [row, cell] of [[new Y.Map(), new Y.Map()], [new Y.Map([["rowId", "r"]]), new Y.Map([["text", "值"]])],
    [null, null], [null, new Y.Map([["text", "保留"]])]]) {
    table.set("prop:rows", new Y.Map(row ? [["r", row]] : []));
    table.set("prop:columns", new Y.Map([["c", new Y.Map()]]));
    table.set("prop:cells", new Y.Map(cell ? [["r:c", cell]] : []));
    const stored = { version: "v1", state: state(), blocks: input().blocks };
    assert.deepEqual(stored.blocks.at(-1).rows, row ? [[{ text: cell.get("text") ?? "" }]] : []);
    window.forkwise.readResearch = async query => query.type === "body" ? structuredClone(stored) : read(query);
    const page = editorPage(Buffer.from(stored.state, "base64"), stored.blocks);
    assert.deepEqual(page.blocks.at(-1).rows, [[{ text: cell?.get("text") ?? "" }]]);
    queue.type("a", "body", Buffer.from(page.bytes).toString("base64"), []);
    assert.ok(await queue.drain());
    assert.equal(writes.length, 0);
    assert.equal(journal.size, 0);
    assert.equal(state(), stored.state);
  }
});

for (const nested of [true, false]) {
  test((nested ? "旧嵌套" : "新平铺") + "表格打开和编辑后改回原文不提交，格式变化基于原时钟提交并可对比冲突", async t => {
    const { queue, scene, writes, journal, states } = fixture(t);
    const { card, input, state } = tablePage(t, nested);
    const stored = { version: "v1", digest: "a".repeat(64), state: state(), blocks: input().blocks };
    const bytes = Buffer.from(stored.state, "base64");
    const page = editorPage(bytes, stored.blocks);
    assert.equal(bytes.toString("base64"), stored.state);
    assert.equal(page.bytes === bytes, !nested);
    const doc = new Y.Doc();
    t.after(() => doc.destroy());
    Y.applyUpdate(doc, page.bytes);
    const table = doc.getMap("blocks").get("t");
    assert.equal(table.has("prop:rows"), false);
    assert.equal(table.get("prop:rows.r.rowId"), "r");
    assert.equal(table.get("prop:columns.c.columnId"), "c");
    assert.equal(table.get("prop:columns.c.width"), 180);
    const text = table.get("prop:cells.r:c.text");
    assert.deepEqual(text.toDelta(), [{ insert: "甲", attributes: { bold: true } }]);
    const read = window.forkwise.readResearch;
    window.forkwise.readResearch = async query => query.type === "body" ? structuredClone(stored) : read(query);
    window.forkwise.applyCommand = async request => {
      writes.push(request);
      return { projectId: "p", commandId: request.commandId, revision: ++scene.project.revision, versions: { body: "v2" } };
    };
    scene.cards[0].body = queue.scene.cards[0].body = { id: "body:a", versionId: "v1" };
    const edit = () => queue.type("a", "body", Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64"), []);
    edit();
    assert.ok(await queue.drain());
    text.insert(1, "临时");
    text.delete(1, 2);
    edit();
    assert.ok(await queue.drain());
    assert.equal(writes.length, 0);
    assert.equal(journal.size, 0);
    text.format(0, 1, { bold: null, italic: true });
    edit();
    assert.ok(await queue.drain());
    assert.equal(writes.length, 1);
    assert.equal(writes[0].previous, stored.digest);
    const written = pageUpdate(card, { state: bytes, digest: stored.digest }, JSON.parse(JSON.stringify(writes[0])));
    assert.deepEqual(written.blocks.at(-1).native.props["cells.r:c.text"].delta, [{ insert: "甲", attributes: { italic: true } }]);
    assert.equal(stored.state, state());
    stored.version = "other";
    text.insert(1, "乙");
    edit();
    assert.equal(await queue.drain(), false);
    assert.equal(states.at(-1).status, "conflict");
    assert.match(states.at(-1).draft, /甲乙/);
    assert.match(states.at(-1).original, /甲/);
    assert.equal(writes.length, 1);
  });
}

test("已准入的旧表扩展可原样读取和恢复，新编辑不能新增扩展或删掉旧字段", t => {
  for (const kind of ["mixed", "comments", "cell", "rowId", "columnId", "plainRow"]) {
    const { card, base, doc, table, state } = tablePage(t, true);
    const rows = table.get("prop:rows"), columns = table.get("prop:columns"), cells = table.get("prop:cells");
    if (kind === "mixed") table.set("prop:rows.r.order", "a9");
    if (kind === "comments") table.set("prop:comments", new Y.Map([["comment-id", true]]));
    if (kind === "cell") cells.get("r:c").set("backgroundColor", "#bbffff");
    if (kind === "rowId") rows.get("r").set("rowId", "z");
    if (kind === "columnId") columns.get("c").set("columnId", "z");
    if (kind === "plainRow") {
      rows.clear();
      rows.set("r", { rowId: "r", order: "a0" });
    }
    const original = projectBody(doc);
    const props = original.at(-1).native.props;
    assert.equal(original.at(-1).rows[0][0].text, "甲");
    if (kind === "mixed") assert.equal(props["rows.r.order"], "a9");
    if (kind === "comments") assert.deepEqual(props.comments, { "comment-id": true });
    if (kind === "cell") assert.equal(props.cells["r:c"].backgroundColor, "#bbffff");
    if (kind === "rowId") assert.equal(props.rows.r.rowId, "z");
    if (kind === "columnId") assert.equal(props.columns.c.columnId, "z");
    if (kind === "plainRow") assert.deepEqual(props.rows.r, { rowId: "r", order: "a0" });
    const bytes = Buffer.from(state(), "base64");
    const view = editorPage(bytes, original);
    assert.equal(view.readOnly, true);
    assert.equal(view.bytes, bytes);
    assert.deepEqual(view.blocks, original);
    const restored = pageUpdate(card, base, { state: bytes });
    assert.equal(JSON.stringify(restored.blocks), JSON.stringify(original));
    assert.throws(() => pageUpdate(card, base, {
      update: Buffer.from(Y.diffUpdate(bytes, Y.encodeStateVectorFromUpdate(base.state))).toString("base64"), blocks: original,
    }), /NATIVE_MISMATCH/);
    const vector = Y.encodeStateVector(doc);
    table.delete("prop:rows.r.order");
    table.delete("prop:comments");
    cells.get("r:c").delete("backgroundColor");
    if (kind === "plainRow") rows.set("r", new Y.Map([["order", "a0"]]));
    else rows.get("r").delete("rowId");
    columns.get("c").delete("columnId");
    doc.getMap("blocks").get(original[0].id).get("prop:text").insert(0, "只改其他段落");
    const stripped = { blocks: projectBody(doc), update: Buffer.from(Y.encodeStateAsUpdate(doc, vector)).toString("base64") };
    assert.throws(() => pageUpdate(card, { state: bytes }, stripped), /NATIVE_MISMATCH/);
  }
});

for (const strip of [false, true]) test((strip ? "删除旧扩展" : "保留旧扩展") + "的恢复草稿都能留副本，不发送正文命令", async t => {
  const { queue, scene, journal, writes, states } = fixture(t);
  const { doc, table, state } = tablePage(t, true);
  const cell = table.get("prop:cells").get("r:c");
  cell.set("backgroundColor", "#fedcba");
  const stored = { version: "v1", state: state(), blocks: projectBody(doc) };
  if (strip) cell.delete("backgroundColor");
  doc.getMap("blocks").get(stored.blocks[0].id).get("prop:text").insert(0, "旧稿另写的一段");
  const draft = { card: "a", kind: "body", state: state(), expected: "v1", group: "g", generation: 1, uploads: [] };
  scene.cards[0].body = queue.scene.cards[0].body = { id: "body:a", versionId: "v1" };
  const read = window.forkwise.readResearch;
  window.forkwise.readResearch = async q => q.type === "body" ? stored : read(q);
  queue.initialize({ drafts: [draft], pending: [], copies: [], images: [] });
  journal.set("draft:body:a", draft);
  await queue.retry();
  assert.equal(states.at(-1).error, "NATIVE_MISMATCH");
  assert.equal(queue.canKeepDraft, true);
  assert.equal(await queue.cancelCommand(), "a");
  assert.ok(await queue.drain());
  assert.equal(writes.length, 0);
  assert.equal(journal.size, 1);
  const [copy] = journal.values();
  assert.equal(copy.saved, stored.state);
  assert.equal(copy.draft.state, draft.state);
  assert.match(queue.copy(0).draft, /旧稿另写的一段/);
  assert.match(queue.copy(0).original, /#fedcba/);
  for (const mine of [true, false]) {
    await queue.compareCopy(0, mine);
    await queue.resolve(true);
    assert.equal(queue.copyCount, 1);
    assert.equal(queue.paused, false);
    assert.ok(await queue.drain());
    assert.deepEqual([...journal.values()], [copy]);
    assert.equal(writes.length, 0);
  }
  assert.equal(queue.copy(0).draftReadOnly, !strip);
  assert.equal(queue.copy(0).originalReadOnly, true);
});

test("副本恢复按当前正文和所选版本判断只读，可写的另一侧仍可对比", async t => {
  const { queue, scene, writes, journal, states } = fixture(t);
  const { doc, table, state } = tablePage(t, true);
  const editable = state();
  table.get("prop:cells").get("r:c").set("backgroundColor", "#fedcba");
  const locked = state();
  const stored = { version: "v2", state: editable };
  scene.cards[0].body = queue.scene.cards[0].body = { id: "body:a", versionId: "v2" };
  const read = window.forkwise.readResearch;
  window.forkwise.readResearch = async q => q.type === "body" ? stored : read(q);
  const draft = { card: "a", kind: "body", state: locked, expected: "v1", group: "g", generation: 1, uploads: [] };
  queue.initialize({ drafts: [], pending: [], copies: [{ draft, saved: editable, time: 1 }], images: [] });
  assert.equal(await queue.bodyReadOnly("a"), false);
  assert.equal(await queue.compareCopy(0, true), "readOnly");
  assert.equal(queue.paused, false);
  stored.state = locked;
  assert.equal(await queue.bodyReadOnly("a"), true);
  assert.equal(await queue.compareCopy(0, false), "readOnly");
  assert.equal(queue.paused, false);
  assert.equal(queue.copyCount, 1);
  assert.equal(journal.size, 0);
  assert.equal(writes.length, 0);
  table.get("prop:cells").get("r:c").delete("backgroundColor");
  doc.getMap("blocks").get(projectBody(doc)[0].id).get("prop:text").insert(0, "另一个版本");
  stored.state = state();
  await queue.compareCopy(0, false);
  assert.equal(states.at(-1).status, "conflict");
  assert.match(states.at(-1).original, /另一个版本/);
  assert.ok(!states.at(-1).originalReadOnly && !states.at(-1).draftReadOnly);
  // 换成另一份可写正文，仍须核对新内容，不能沿用上一版的选择。
  doc.getMap("blocks").get(projectBody(doc)[0].id).get("prop:text").insert(0, "可写新版");
  stored.state = state();
  stored.version = "v3";
  scene.cards[0].body = { id: "body:a", versionId: "v3" };
  await queue.resolve(true);
  assert.equal(states.at(-1).status, "conflict");
  assert.match(states.at(-1).original, /可写新版/);
  // 对比时仍可写，确认前原件变成只读。旧副本已保护，无须再生成副本或暂停队列。
  stored.state = locked;
  stored.version = "v4";
  scene.cards[0].body = { id: "body:a", versionId: "v4" };
  assert.equal(await queue.resolve(true), "readOnly");
  assert.equal(queue.paused, false);
  assert.equal(queue.copyCount, 1);
  assert.equal(journal.size, 0);
  assert.equal(writes.length, 0);
});

test("旧草稿遇到只读新版可对比，不能覆盖，保留已保存版后仅存一份副本并继续", async t => {
  const { queue, scene, writes, journal, states } = fixture(t);
  const { doc, table, state } = tablePage(t, true);
  const draft = { card: "a", kind: "body", state: state(), expected: "v1", group: "g", generation: 1, uploads: [] };
  table.get("prop:cells").get("r:c").set("backgroundColor", "#fedcba");
  const stored = { version: "v2", state: state(), blocks: projectBody(doc) };
  scene.cards[0].body = queue.scene.cards[0].body = { id: "body:a", versionId: "v2" };
  const read = window.forkwise.readResearch;
  window.forkwise.readResearch = async q => q.type === "body" ? stored : read(q);
  queue.initialize({ drafts: [draft], pending: [], copies: [], images: [] });
  journal.set("draft:body:a", draft);
  await queue.retry();
  const conflict = states.at(-1);
  assert.equal(conflict.status, "conflict");
  assert.match(conflict.draft, /甲/);
  assert.match(conflict.original, /#fedcba/);
  await queue.resolve(true);
  assert.equal(queue.copyCount, 0);
  assert.equal(conflict.originalReadOnly, true);
  assert.equal(conflict.draftReadOnly, false);
  assert.deepEqual([...journal.values()], [draft]);
  await queue.resolve(false);
  assert.ok(await queue.drain());
  assert.equal(queue.recovering("a", "body"), false);
  assert.equal(queue.copyCount, 1);
  assert.equal(journal.size, 1);
  assert.equal(writes.length, 0);
  const [copy] = journal.values();
  assert.equal(copy.saved, stored.state);
  assert.equal(copy.draft.state, draft.state);
});

test("冲突副本逐格列出位置、格式、行列底色和列宽，区分列表类型和勾选", t => {
  const { queue } = fixture(t);
  const compare = (local, saved) => {
    queue.initialize({ drafts: [], pending: [], images: [], copies: [
      { draft: { card: "a", kind: "body", state: local }, time: 1, saved },
    ] });
    const copy = queue.copy(0);
    assert.notEqual(copy.draft, copy.original);
    return copy;
  };
  for (const nested of [true, false]) {
    const { table, state } = tablePage(t, nested);
    const original = state();
    const text = nested ? table.get("prop:cells").get("r:c").get("text") : table.get("prop:cells.r:c.text");
    text.format(0, 1, { bold: null, italic: true });
    const copy = compare(state(), original);
    assert.match(copy.draft, /R1C1.*italic.*甲/);
    assert.match(copy.original, /R1C1.*bold.*甲/);
    for (const [axis, id, key, value] of [["rows", "r", "backgroundColor", "#ffeedd"],
      ["columns", "c", "backgroundColor", "#aabbcc"], ["columns", "c", "width", 234], ["rows", "r", "order", "a9"]]) {
      const previous = state();
      if (nested) table.get("prop:" + axis).get(id).set(key, value);
      else table.set("prop:" + axis + "." + id + "." + key, value);
      const changed = compare(state(), previous);
      if (key === "order") assert.match(changed.draft, /R2C1.*甲/);
      else assert.ok(changed.draft.includes(key + "=" + value));
    }
  }
  const { doc, state } = tablePage(t, true);
  const list = [...doc.getMap("blocks").values()].find(b => b.get("sys:flavour") === "affine:paragraph");
  list.set("sys:flavour", "affine:list");
  list.set("prop:type", "bulleted");
  list.get("prop:text").insert(0, "相同文字");
  const bullets = state();
  list.set("prop:type", "todo");
  list.set("prop:checked", false);
  const todo = state();
  assert.match(compare(todo, bullets).original, /bulleted.*相同文字/);
  list.set("prop:checked", true);
  const done = compare(state(), todo);
  assert.match(done.draft, /todo.*checked=true.*相同文字/);
  assert.match(done.original, /todo.*checked=false.*相同文字/);
});

test("恢复对比沿用旧表可见格，代码注解、语言、换行和图片宽高可独立核对", t => {
  const { queue } = fixture(t);
  const { table, doc, state } = tablePage(t, true);
  const change = (apply, detail) => {
    const saved = state();
    apply();
    queue.initialize({ drafts: [], pending: [], images: [], copies: [
      { draft: { card: "a", kind: "body", state: state() }, time: 1, saved },
    ] });
    const copy = queue.copy(0);
    assert.notEqual(copy.draft, copy.original);
    assert.match(copy.draft, detail);
  };
  table.set("prop:rows", new Y.Map());
  table.set("prop:cells", new Y.Map([["r:c", new Y.Map([["text", "旧值"]])]]));
  change(() => table.get("prop:cells").get("r:c").set("text", "保留"), /R1C1.*保留/);
  const block = [...doc.getMap("blocks").values()].find(b => b.get("sys:flavour") === "affine:paragraph");
  block.set("sys:flavour", "affine:code");
  block.set("prop:caption", "");
  block.set("prop:language", "python");
  block.set("prop:wrap", false);
  block.get("prop:text").insert(0, "x");
  change(() => block.set("prop:caption", "实际注解"), /实际注解/);
  change(() => block.set("prop:language", "typescript"), /typescript/);
  change(() => block.set("prop:wrap", true), /wrap=true/);
  block.set("sys:flavour", "affine:image");
  block.set("prop:sourceId", "img");
  change(() => block.set("prop:width", 360), /width=360/);
  change(() => block.set("prop:height", 240), /height=240/);
  change(() => block.set("prop:meta:updatedBy", "作者乙"), /作者乙/);
});

test("同文无序列表只改父子关系时，对比显示每一级缩进", t => {
  const { queue } = fixture(t);
  const { doc, state } = tablePage(t);
  const blocks = doc.getMap("blocks");
  const items = [...blocks.values()].find(b => b.get("sys:flavour") === "affine:note").get("sys:children");
  for (const id of ["A", "B", "C"]) {
    blocks.set(id, new Y.Map([["sys:id", id], ["sys:flavour", "affine:list"], ["sys:children", new Y.Array()],
      ["prop:type", "bulleted"], ["prop:text", new Y.Text("同文")]]));
    items.push([id]);
  }
  const flat = state();
  items.delete(items.length - 2, 2);
  blocks.get("A").get("sys:children").push(["B"]);
  blocks.get("B").get("sys:children").push(["C"]);
  queue.initialize({ drafts: [], pending: [], images: [], copies: [
    { draft: { card: "a", kind: "body", state: state() }, time: 1, saved: flat },
  ] });
  const copy = queue.copy(0);
  assert.match(copy.original, /\[bulleted\] 同文\n\[bulleted\] 同文\n\[bulleted\] 同文/);
  assert.match(copy.draft, /\[bulleted\] 同文\n  \[bulleted\] 同文\n    \[bulleted\] 同文/);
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
  const published = [];
  queue.publish = async (next, command, _draft, confirmed) => {
    published.push([next.project.revision, command, confirmed]);
  };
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
  assert.deepEqual(published[0], [2, request, request.commandId]);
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

function titlePreview(t, apply) {
  const state = fixture(t, apply);
  const { queue, scene } = state;
  globalThis.ResizeObserver = class { disconnect() {} };
  globalThis.IntersectionObserver = class { disconnect() {} };
  t.after(() => { delete globalThis.ResizeObserver; delete globalThis.IntersectionObserver; });
  const views = new CanvasPreviews(queue, { dispose() {} }, () => {});
  t.after(() => views.dispose());
  Object.assign(scene.cards[0], { title: "原题", empty: true, body: { id: "body:a", versionId: "v1" },
    item: { id: "pose-a", versionId: "p0", pose: { width: 280, height: 52 }, heightPolicy: { necessaryHeight: 52 } } });
  queue.scene = structuredClone(scene);
  const card = queue.scene.cards[0];
  views.update([card]);
  queue.publish = async next => views.update([next.cards[0]]);
  const long = "等待确认的增高标题。".repeat(9);
  const shown = (h, w = 280) => views.title(views.views.get("body:a"), { w, h },
    text => text === long ? 292 : text === "两行" ? 100 : 52);
  return { ...state, card, views, long, shown };
}

test("卡面按原生框显示完整标题，目录先增高、续写和预览重建不串稿", t => {
  const { queue, views, card, long, shown } = titlePreview(t);
  assert.equal(shown(52), "原题");
  queue.startComposition();
  const type = (text, height) => queue.type("a", "title", text, [], "edit", height);
  type(long, 172);
  assert.equal(queue.protectedTitle("a"), long);
  assert.equal(shown(52), "原题");
  assert.equal(shown(172), long);
  assert.equal(shown(52), "原题");
  const tall = { ...card, title: long, item: { ...card.item, pose: { width: 280, height: 172 },
    heightPolicy: { necessaryHeight: 172 } } };
  views.update([tall]);
  assert.equal(shown(52), "原题");
  const changed = { ...tall, body: { ...card.body, versionId: "v2" }, appearance: { showPreview: false } };
  views.update([changed]);
  assert.equal(shown(52), "原题");
  type("短稿", 52);
  assert.equal(shown(52), "短稿");
  type("两行", 76);
  assert.equal(shown(52), "原题");
  assert.equal(shown(76), "两行");
  assert.equal(shown(76, 150), "原题");
  assert.equal(shown(100, 150), "两行");
  assert.equal(shown(76), "两行");
  const tagged = { ...changed, cardTags: { tagIds: ["x", "y"] },
    item: { ...changed.item, pose: { width: 280, height: 198 }, heightPolicy: { necessaryHeight: 198 } } };
  views.update([tagged]);
  assert.equal(shown(101), "原题");
  assert.equal(shown(102), "两行");
  type(long, 172);
  assert.equal(shown(197), "原题");
  assert.equal(shown(198), long);
  type("更长", 220);
  assert.equal(shown(198), long);
  type("短稿", 52);
  views.update([{ ...changed, item: { ...tall.item, id: "replacement" } }]);
  assert.equal(shown(52), "");
  views.update([{ ...changed, title: "新对象", item: { ...card.item, id: "replacement" } }]);
  assert.equal(shown(52), "新对象");
  views.update([]);
  assert.equal(views.views.size, 0);
  views.update([{ ...changed, item: { ...tall.item, id: "replacement" } }]);
  assert.equal(shown(52), "");
});

test("卡面按原生框等待增高，旧回执后离线短稿仍显示且沿原号重试", async t => {
  const started = Promise.withResolvers(), resume = Promise.withResolvers();
  let offline = true;
  const { queue, scene, writes, journal, long, shown } = titlePreview(t, async (request, db) => {
    const item = db.cards[0].item;
    if (request.title === long) {
      started.resolve();
      await resume.promise;
    } else if (offline) {
      offline = false;
      throw new Error("OFFLINE");
    }
    item.pose.height = item.heightPolicy.necessaryHeight = request.layout.height;
    item.versionId = request.commandId;
  });
  assert.equal(shown(52), "原题");
  queue.type("a", "title", long, [], "first", 172);
  queue.boundary();
  await started.promise;
  assert.equal(shown(52), "原题");
  queue.type("a", "title", "短稿", [], "second", 52);
  resume.resolve();
  assert.equal(await queue.drain(), false);
  assert.equal(scene.cards[0].item.pose.height, 172);
  assert.equal(shown(52), "短稿");
  assert.equal(shown(172), "短稿");
  assert.equal(journal.get("draft:title:a").state, "短稿");
  await queue.retry();
  assert.ok(await queue.drain());
  assert.equal(shown(52), "短稿");
  assert.equal(writes.length, 3);
  assert.deepEqual(writes[2], writes[1]);
  assert.deepEqual(writes.map(w => w.layout.height), [172, 52, 52]);
  assert.equal(journal.size, 0);
});

for (const [mode, from, to, height] of [
  ["收窄", 280, 149.99999523162842, 76],
  ["放宽", 150, 279.99999229113257, 52],
  ["放弃收窄", 280, 150, 76],
]) {
  test("标题测量随原生改宽 · " + mode, async t => {
    const { queue, scene, writes, journal } = titlePreview(t);
    const started = Promise.withResolvers(), resume = Promise.withResolvers();
    const item = scene.cards[0].item;
    item.pose.width = from;
    queue.scene = structuredClone(scene);
    const apply = window.forkwise.applyCommand;
    window.forkwise.applyCommand = async request => {
      if (request.type !== "card.move") return apply(request);
      started.resolve();
      await resume.promise;
      if (mode === "放弃收窄") throw new Error("INVALID_SIZE");
      item.pose.width = request.size.width;
      item.versionId = "p1";
      return { commandId: request.commandId, projectId: "p", revision: ++scene.project.revision };
    };
    const text = "甲乙丙丁戊己庚辛壬癸子丑";
    const measured = [];
    queue.measureTitle = (value, width) => { measured.push([value, width]); return 52; };
    const moving = queue.command({ type: "card.move", id: "a", expected: "p0", x: 0, y: 0,
      size: { width: to, height: 52, layout: { titleHeight: 52, widthOnly: true } }, followers: [] });
    await started.promise;
    queue.type("a", "title", text, [], "edit", height, to);
    queue.boundary();
    const draft = queue.protectedTitleDraft("a", item.id);
    assert.equal(writes.length, 0);
    resume.resolve();
    await moving;
    if (mode === "放弃收窄") await queue.cancelCommand();
    assert.ok(await queue.drain());
    assert.deepEqual(draft, { state: text, height, width: to });
    assert.deepEqual(measured, mode === "放弃收窄" ? [[text, from]] : []);
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0].layout, { height: mode === "放弃收窄" ? 52 : height, pose: item.versionId, followers: [] });
    assert.equal(journal.size, 0);
  });
}

test("标题测量随原生改宽 · 重开时已封请求保持原样，下一稿按最终宽度复量", async t => {
  const { queue, scene, journal, writes } = titlePreview(t);
  const card = scene.cards[0];
  card.item.pose.width = 150;
  const prior = { kind: "title", card: "a", generation: 1, group: "old", state: "首稿", expected: "a0", uploads: [], height: 52 };
  const draft = { ...prior, generation: 2, group: "next", state: "甲乙丙丁戊己庚辛壬癸子丑" };
  const request = { ...queue.scope, type: "card.title", id: "a", title: prior.state, expected: prior.expected,
    commandId: "sealed", group: prior.group, layout: { height: 52, pose: card.item.versionId, followers: [] } };
  const pending = { request, draft: prior };
  const restored = new SaveQueue(queue.scope.activation, structuredClone(scene), async () => {}, () => {});
  restored.journal = queue.journal;
  const measured = [];
  restored.measureTitle = (text, width) => { measured.push([text, width]); return 76; };
  await restored.journal.put("pending:sealed", pending);
  await restored.journal.put("draft:title:a", draft);
  restored.initialize(structuredClone({ drafts: [draft], pending: [pending], copies: [], images: [] }));
  await restored.retry();
  assert.ok(await restored.drain());
  assert.deepEqual(writes[0], request);
  assert.deepEqual(measured, [[draft.state, 150]]);
  assert.equal(writes.length, 2);
  assert.equal(writes[1].layout.height, 76);
  assert.equal(journal.size, 0);
});

test("离屏空卡的新草稿优先，早到回执不抢占新稿，重读冲突不复用未确认片段", async t => {
  let observer, draft;
  const drawn = [];
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.IntersectionObserver = class { constructor(callback) { observer = callback; } disconnect() {} };
  globalThis.window = { setTimeout };
  t.after(() => { delete globalThis.ResizeObserver; delete globalThis.IntersectionObserver; delete globalThis.window; });
  const queue = { protectedBody() { return draft; } };
  const views = new CanvasPreviews(queue, { render: async input => { drawn.push(input); return {}; }, dispose() {} }, () => {});
  const card = (versionId, empty = false) => ({ id: "a", empty, body: { id: "body:a", versionId } });
  const target = { dataset: { card: "a" }, isConnected: true, closest() { return null; } };
  views.update([card("blank", true)]);
  const first = { card: "a", kind: "body", generation: 1 };
  draft = { ...first, generation: 2 };
  views.draft("a", 2, "new");
  assert.deepEqual(drawn, []);
  observer([{ target, isIntersecting: true }]);
  await Promise.resolve();
  assert.deepEqual(drawn, ["new"]);
  views.update([card("first")], first, "a");
  assert.equal(views.views.get("body:a").draft.preview, "new");
  observer([{ target, isIntersecting: false }]);
  views.update([card("other")], draft);
  assert.equal(views.views.get("body:a").pending, undefined);
  views.draft("a", 2, "confirmed");
  views.update([card("saved")], draft, "a");
  assert.equal(views.views.get("body:a").pending, "confirmed");
  views.dispose();
});

test("C2 跨行内格式的区间不能拆开，表格末列为单位时整表省略，附件保留文件名", () => {
  const apply = (...content) => limitPreview({ type: "slice", workspaceId: "p", pageId: "body:a", content });
  const block = (flavour, props) => ({ type: "block", id: flavour, flavour: "affine:" + flavour, props, children: [] });
  for (const value of ["3元/股至5元/股", "3%到5%", "−12.50%", "30 m²", "30 m³", "12万kWh", "18 GWh/年", "10 kg·m⁻²", "20 Wh/m²", "65 kW⋅h", "15万千瓦时／年", "12 ㎡", "10⁻³ mol/L"]) {
    const start = "甲".repeat(601 - value.length);
    const item = apply(block("paragraph", { text: { delta: [
      { insert: start + value.slice(0, 2), attributes: { bold: true } }, { insert: value.slice(2) },
    ] } }));
    assert.equal(item.truncated, true);
    assert.equal(item.snapshot.content[0].props.text.delta.map(d => d.insert).join(""), start);
  }
  const unit = block("table", {
    rows: { h: { order: "1" }, r: { order: "2" } },
    columns: Object.fromEntries(["a", "b", "c", "d", "e"].map(order => [order, { order }])),
    cells: { "h:e": { text: { delta: [{ insert: "单位" }] } }, "r:b": { text: "10" }, "r:e": { text: "亿元" } },
  });
  const image = block("attachment", { name: "年报.pdf" });
  const result = apply(block("divider", {}), image, unit);
  assert.equal(result.truncated, true);
  assert.deepEqual(result.snapshot.content.map(item => item.id), ["divider", "attachment"]);
  assert.equal(result.snapshot.content[1].props.name, "年报.pdf");
});

test("搜索记录回执丢失时核对原命令，再按新版本排队写入，不重发旧记录", async t => {
  const writes = [], reads = [];
  let state = { versionId: null, current: { text: "", tagIds: [] } };
  globalThis.window = { forkwise: {
    readResearch: async query => {
      if (query.type === "search.state") return state;
      reads.push(query.request);
      return { searchState: state };
    },
    applyCommand: async request => {
      writes.push(request);
      assert.equal(request.expected, state.versionId);
      state = { ...state, versionId: request.commandId, current: request.payload.query };
      if (writes.length === 1) throw new Error("OFFLINE");
      return { searchState: state };
    },
  } };
  t.after(() => { delete globalThis.window; });
  const session = new SearchSession({ scope: { projectId: "p", activation: "a" } });
  await session.load();
  const save = text => session.write({ type: "search.save", payload: { query: { text, tagIds: [] } } }, result => assert.ok(result));
  await Promise.all([save("多头"), save("平仓")]);
  assert.equal(writes.length, 2);
  assert.deepEqual(reads, [writes[0]]);
  assert.equal(state.current.text, "平仓");
});

test("过期标签确认可重开后回查并取消，未知结果保留原请求，刷新后可继续写", async t => {
  const { queue, scene, journal, states, writes } = fixture(t, request => {
    if (request.type === "tag.delete") throw new Error("TAG_SCOPE_CHANGED");
  });
  const request = { type: "tag.delete", revision: 1, expected: { tag: "v", cardTags: {} }, payload: { id: "x" } };
  await queue.command(request);
  assert.equal(states.at(-1).error, "TAG_SCOPE_CHANGED");
  assert.equal(queue.canCancelCommand, true);
  const restored = new SaveQueue(queue.scope.activation, queue.scene, async () => {}, state => states.push(state));
  restored.journal = queue.journal;
  restored.initialize({ pending: [...journal.values()], drafts: [], copies: [], images: [] });
  await restored.retry();
  assert.equal(restored.canCancelCommand, true);
  const read = window.forkwise.readResearch;
  window.forkwise.readResearch = async query => {
    assert.equal(query.type, "receipt");
    assert.deepEqual(query.request, writes[0]);
    throw new Error("OFFLINE");
  };
  await restored.cancelCommand();
  assert.equal(journal.size, 1);
  assert.equal(restored.canCancelCommand, false);
  window.forkwise.readResearch = read;
  await restored.retry();
  scene.project.revision = 2;
  await restored.cancelCommand();
  assert.equal(restored.scene.project.revision, 2);
  assert.equal(journal.size, 0);
  await restored.command({ type: "card.title", id: "a", expected: "a0", title: "继续工作", group: "g" });
  assert.equal(scene.cards[0].title, "继续工作");
  assert.ok(await restored.drain());
});

test("拖动尺寸低于必要高度被拒后允许回查放弃并继续保存", async t => {
  const { queue, scene, states, journal, title } = fixture(t, request => {
    if (request.type === "card.move") throw new Error("INVALID_SIZE");
  });
  await queue.command({ type: "card.move", id: "a", expected: "p", x: 0, y: 0, size: { width: 152, height: 40 }, followers: [] });
  assert.equal(states.at(-1).error, "INVALID_SIZE");
  assert.ok(queue.canReloadCanvas);
  await queue.cancelCommand();
  assert.ok(await queue.drain());
  assert.equal(journal.size, 0);
  title("a", "再编辑");
  assert.ok(await queue.drain());
  assert.equal(scene.cards[0].title, "再编辑");
});

for (const type of ["search.record", "search.delete", "search.clear"]) {
  test(type + " 失败后自动保存条件不能抹去历史重试", async t => {
    const query = { text: "甲", tagIds: [] };
    const state = { current: query, versionId: "v1", history: [{ id: "entry" }], removed: null };
    let first = true;
    globalThis.window = { forkwise: {
      readResearch: async input => input.type === "receipt" ? null : structuredClone(state),
      applyCommand: async () => {
        if (first) { first = false; throw new Error("OFFLINE"); }
        return { searchState: { ...state, versionId: "v2" } };
      },
    } };
    t.after(() => { delete globalThis.window; });
    const session = new SearchSession({ scope: { projectId: "p", activation: "a" } });
    await session.load();
    const edit = { type, payload: { query, ...(type === "search.record" ? { intent: "exit" } :
      type === "search.delete" ? { id: "entry" } : {}) } };
    await session.write(edit, () => {});
    assert.equal(session.retry, edit);
    await session.load();
    await session.write({ type: "search.save", payload: { query } }, () => {});
    assert.equal(session.retry, edit);
    await session.write(edit, () => {});
    assert.equal(session.retry, undefined);
  });
}

test("数量保护跨倍率空格和数字分母，中文正文仍可换行和按 600 字切片", () => {
  const apply = text => limitPreview({ type: "slice", workspaceId: "p", pageId: "body:a", content: [
    { type: "block", id: "p", flavour: "affine:paragraph", props: { text }, children: [] },
  ] });
  for (const [n, value] of [[597, "12万 kWh"], [596, "12 万 kWh"], [598, "5元/100股"], [594, "15 kWh/100km"]]) {
    const prefix = "甲".repeat(n);
    const result = apply(prefix + value);
    assert.equal(result.snapshot.content[0]?.props.text, prefix, value);
  }
  for (const token of ["2026年", "30 平方米", "15 kWh/100km", "50%", "12万千瓦时"]) {
    const text = token + "市场预计公司营业收入持续增长".repeat(60);
    assert.equal([...text.matchAll(quantity)][0][0], token);
    assert.equal(apply(text).snapshot.content[0]?.props.text, text.slice(0, 600));
  }
});

test("清空历史或再次删除后淘汰失效的重试，不阻塞后续失败", async t => {
  const query = { text: "甲", tagIds: [] };
  let state = { current: query, versionId: "v1", history: [{ id: "a" }, { id: "b" }], removed: { id: "undo1" } };
  globalThis.window = { forkwise: {
    readResearch: async input => input.type === "receipt" ? null : structuredClone(state),
    applyCommand: async cmd => {
      if (cmd.type !== "search.clear") throw new Error("OFFLINE");
      state = { ...state, versionId: "v2", history: [], removed: { id: "undo2" } };
      return { searchState: state };
    },
  } };
  t.after(() => { delete globalThis.window; });
  const session = new SearchSession({ scope: { projectId: "p", activation: "a" } });
  await session.load();
  const next = { type: "search.record", payload: { query, intent: "exit" } };
  await session.write({ type: "search.delete", payload: { query, id: "a" } }, () => {});
  await session.write({ type: "search.restore", payload: { undoId: "undo1" } }, () => {});
  await session.write(next, () => {});
  await session.write({ type: "search.clear", payload: { query } }, () => {});
  assert.equal(session.retry, next);
});

test("迟到的删除回执在下笔条件保存前通知撤销入口，无需重发删除", async t => {
  const query = { text: "甲", tagIds: [] };
  let state = { current: query, versionId: "v1", history: [{ id: "a" }], removed: null };
  let prior, attempts = 0;
  globalThis.window = { forkwise: {
    readResearch: async input => {
      if (input.type !== "receipt") return structuredClone(state);
      if (!attempts++) throw new Error("OFFLINE");
      assert.deepEqual(input.request, prior);
      return { searchState: state };
    },
    applyCommand: async cmd => {
      if (cmd.type === "search.delete") {
        assert.equal(prior, undefined);
        prior = cmd;
        state = { ...state, versionId: "v2", history: [], removed: { id: "undo2" } };
        throw new Error("OFFLINE");
      }
      assert.equal(cmd.expected, "v2");
      return { searchState: { ...state, versionId: "v3" } };
    },
  } };
  t.after(() => { delete globalThis.window; });
  const session = new SearchSession({ scope: { projectId: "p", activation: "a" } });
  await session.load();
  await session.write({ type: "search.delete", payload: { query, id: "a" } }, () => {});
  const events = [];
  await session.write({ type: "search.save", payload: { query } }, (view, confirmed) =>
    events.push([confirmed?.type, view?.removed?.id]));
  assert.deepEqual(events, [["search.delete", "undo2"], ["search.save", "undo2"]]);
  assert.equal(session.retry, undefined);
});

test("分组数字和科学计数法跨行内格式时，卡面与片段都保留完整数量", () => {
  for (const value of ["1\u202f200 万元", "1 200 万元", "1\u00a0200 万元", "123\u202f456.78 美元",
    "−1 234 567.80 美元", "USD −1 234.56/股", "3元/1\u202f000股", "1.2E+6 元", "1.2E6 元",
    "1.2e-6 元", "1.2e−6 元", "1.2×10^8 元", "1.2 × 10^−8%", "1.2×10⁻³ mol/L", "1.2E+6至1.5E+6 元", "30 m²",
    "1\u2009200 万元", "1\u202f234,56 €", "1.234,56 €", "1,234.56 USD", "1’234.56 CHF", "1'234.56 CHF",
    "1\u00a0234\u00a0567,89 €", "1.234.567,89 €", "3元/1\u2009000股", "1.2\u2009×\u200910^6 元",
    "1.2\u2009×\u200910⁻³ mol/L", "١٬٢٣٤٫٥٦ USD", "１，２３４．５６ 元"]) {
    assert.deepEqual([...value.matchAll(quantity)].map(match => match[0]), [value]);
    for (let i = 1; i < value.length; i++) {
      const prefix = "甲".repeat(600 - i);
      const delta = [{ insert: prefix }, { insert: value.slice(0, i), attributes: { bold: true } }, { insert: value.slice(i) + "。下文" }];
      const { snapshot } = limitPreview({ type: "slice", workspaceId: "p", pageId: "body:a", content: [
        { type: "block", id: "p", flavour: "affine:paragraph", props: { text: { delta } }, children: [] },
      ] });
      assert.deepEqual(snapshot.content[0]?.props.text.delta, [{ insert: prefix }], value + " @" + i);
    }
  }
  for (const text of ["1 23", "1 2345", "1\u20092345", "1\n234", "1\t234", "1  234",
    "2026 2027", "2026 123 张卡片", "2026 Earnings rose"]) {
    assert.equal([...text.matchAll(quantity)][0][0], text.split(/\s/)[0]);
  }
  assert.equal([..."1, 234".matchAll(quantity)][0][0], "1");
});

test("独立和复合中文单位、币种后直接接分母、跨字母与汉字时不在单位中间截断", () => {
  for (const value of ["30 元/兆瓦时", "30兆瓦时", "100美元/桶", "$5/股", "5€/100桶", "10元/标准箱", "3.6元/万kWh", "6升/100公里", "₹5/kg", "JPY −12/件", "USD − 12.5/磅"]) {
    for (let index = 1; index < value.length; index++) {
      const prefix = "甲".repeat(600 - index);
      const result = limitPreview({ type: "slice", workspaceId: "p", pageId: "body:a", content: [
        { type: "block", id: "p", flavour: "affine:paragraph", props: { text: prefix + value + "。下文" }, children: [] },
      ] });
      assert.equal(result.snapshot.content[0]?.props.text, prefix, value + " @" + index);
    }
  }
});

for (const failure of ["none", "missing", "unknown"]) {
  test("快速连点清空或重试不覆盖首笔撤销记录 " + failure, async t => {
    const query = { text: "甲", tagIds: [] };
    const history = [{ id: "a" }, { id: "b" }];
    let state = { current: query, versionId: "v1", history, removed: null };
    const writes = [], reads = [];
    const { promise, resolve } = Promise.withResolvers();
    globalThis.window = { forkwise: {
      readResearch: async input => {
        if (input.type !== "receipt") return structuredClone(state);
        reads.push(input.request.commandId);
        if (failure === "unknown" && reads.length === 1) throw new Error("OFFLINE");
        return failure === "unknown" ? { searchState: state } : null;
      },
      applyCommand: async cmd => {
        if (cmd.type === "search.restore") {
          assert.equal(cmd.payload.undoId, state.removed.id);
          return { searchState: state = { ...state, history: state.removed.entries, removed: null } };
        }
        writes.push(cmd.commandId);
        if (writes.length === 1 && failure === "missing") throw new Error("OFFLINE");
        state = { ...state, versionId: cmd.commandId, history: [], removed: { id: cmd.commandId, entries: state.history } };
        if (writes.length === 1 && failure === "unknown") throw new Error("OFFLINE");
        await promise;
        return { searchState: state };
      },
    } };
    t.after(() => { delete globalThis.window; });
    const session = new SearchSession({ scope: { projectId: "p", activation: "a" } });
    await session.load();
    const clear = () => session.write(session.retry ?? { type: "search.clear", payload: { query } }, () => {});
    if (failure !== "none") {
      await clear();
      assert.equal(session.retry.type, "search.clear");
    }
    const both = [clear(), clear()];
    resolve();
    await Promise.all(both);
    assert.equal(writes.length, failure === "missing" ? 2 : 1);
    assert.deepEqual(reads, failure === "none" ? [] : failure === "missing" ? [writes[0]] : [writes[0], writes[0]]);
    assert.equal(session.retry, undefined);
    await session.write({ type: "search.restore", payload: { undoId: state.removed.id } }, () => {});
    assert.deepEqual(state.history, history);
  });
}

test("预览合批前撤销正文，空卡不再读正文，同批仍可见的卡照常读取", async t => {
  const reads = [];
  let enter, batch;
  globalThis.ResizeObserver = class { disconnect() {} };
  globalThis.IntersectionObserver = class { constructor(callback) { enter = callback; } disconnect() {} };
  globalThis.window = { setTimeout(fn) { batch = fn; return 1; }, forkwise: {
    async readResearch(query) {
      reads.push(query);
      return { epoch: "test", items: query.ids.map(id => ({ id, version: "v1", status: "empty", thumbnails: {} })) };
    },
  } };
  const views = new CanvasPreviews({ scope: {}, protectedBody() {} }, { dispose() {} }, () => {});
  t.after(() => { views.dispose(); delete globalThis.ResizeObserver; delete globalThis.IntersectionObserver; delete globalThis.window; });
  const cards = ["a", "b"].map(id => ({ id, body: { id: "body:" + id, versionId: "v1" }, empty: false }));
  views.update(cards);
  enter(cards.map(({ id }) => ({ isIntersecting: true, target: { isConnected: true, dataset: { card: id }, closest() {} } })));
  views.update([{ id: "a", body: { id: "body:a", versionId: "v2" }, empty: true }, cards[1]]);
  batch();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(reads, [{ type: "previews", ids: ["b"] }]);
  assert.equal(views.views.get("body:a").status, "empty");
  assert.equal(views.views.get("body:b").status, "empty");
});

test("单栏编辑已确认片段独立落缓存，迟到回执只写所属草稿，失效后不复活", async t => {
  const scope = { projectId: "p", activation: "a" };
  const reads = [], writes = [], drawn = [], reports = [];
  let draft, pending;
  const card = versionId => ({ id: "one", empty: false, body: { id: "body:one", versionId } });
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.IntersectionObserver = class { disconnect() {} };
  globalThis.window = { setTimeout, forkwise: {
    readResearch: async query => {
      reads.push(query);
      return pending ? pending.promise : { items: [], epoch: "original" };
    },
    applyCommand: async request => { writes.push(request); return { failed: false, bytes: 20 }; },
  } };
  t.after(() => { delete globalThis.ResizeObserver; delete globalThis.IntersectionObserver; delete globalThis.window; });
  const queue = { scope, protectedBody() { return draft; }, report(state) { reports.push(state); } };
  const views = new CanvasPreviews(queue, { render: async input => { drawn.push(input); return {}; }, dispose() {} }, () => {});
  const input = generation => {
    draft = { card: "one", kind: "body", generation, group: "g" };
    views.draft("one", generation, "片段" + generation);
    return draft;
  };
  const tick = () => new Promise(resolve => setImmediate(resolve));
  views.update([card("v0")]);
  const first = input(1);
  const second = input(2);
  views.update([card("v1")], first, "one");
  await tick();
  assert.equal(views.views.get("body:one").draft.preview, "片段2");
  views.update([card("v2")], second, "one");
  await tick();
  assert.deepEqual(writes.map(w => [w.type, w.id, w.version, w.epoch, w.preview]), [
    ["preview.put", "one", "v1", "original", "片段1"], ["preview.put", "one", "v2", "original", "片段2"],
  ]);
  assert.equal(views.views.get("body:one").pending, undefined);
  const conflict = input(3);
  views.update([card("conflict")], conflict);
  const cleared = input(4);
  views.reset(false);
  views.draft("one", cleared.generation, "迟到刷新");
  views.update([card("v4")], cleared, "one");
  await tick();
  assert.equal(writes.length, 2);
  for (const [n, cancel] of [
    [5, () => views.reset(false)], [6, () => views.update([])],
    [7, () => views.update([{ ...card("v7"), appearance: { showPreview: false } }])],
    [8, () => views.update([card("other-version")])], [9, () => views.dispose()],
  ]) {
    views.update([card("before-" + n)]);
    pending = Promise.withResolvers();
    views.update([card("v" + n)], input(n), "one");
    cancel();
    pending.resolve({ items: [], epoch: "late" });
    await tick();
    assert.equal(writes.length, 2);
  }
  assert.deepEqual(drawn, []);
  assert.deepEqual(reports, []);
  assert.ok(reads.length >= 7 && reads.every(query => query.type === "previews" && query.ids.length === 0));

  const denied = new CanvasPreviews(queue, { dispose() {} }, () => {});
  denied.update([card("initial")]);
  draft = { card: "one", kind: "body", generation: 10 };
  denied.draft("one", draft.generation, "待确认");
  window.forkwise.applyCommand = async () => { throw new Error("DENIED"); };
  denied.update([card("v10")], draft, "one");
  await tick();
  assert.equal(denied.views.size, 0);
  assert.deepEqual(reports, [{ status: "denied", error: "DENIED" }]);
});

for (const missing of [false, true]) {
  test("删掉最后一条历史后排队清空不会覆盖撤销 " + (missing ? "迟到回执" : "正常回执"), async t => {
    const query = { text: "甲", tagIds: [] };
    const history = [{ id: "a", query }];
    let state = { current: query, versionId: "v1", history, removed: null };
    let attempts = 0;
    const writes = [], confirmed = [];
    const wait = Promise.withResolvers();
    globalThis.window = { forkwise: {
      readResearch: async input => {
        if (input.type !== "receipt") return structuredClone(state);
        if (!attempts++) throw new Error("OFFLINE");
        assert.deepEqual(input.request, writes[0]);
        return { searchState: state };
      },
      applyCommand: async cmd => {
        writes.push(cmd);
        if (cmd.type === "search.restore") {
          assert.equal(cmd.payload.undoId, state.removed.id);
          return { searchState: state = { ...state, history: state.removed.entries, removed: null } };
        }
        state = { ...state, versionId: cmd.commandId, history: [], removed: { id: cmd.commandId, entries: state.history } };
        if (missing && writes.length === 1) throw new Error("OFFLINE");
        await wait.promise;
        return { searchState: state };
      },
    } };
    t.after(() => { delete globalThis.window; });
    const session = new SearchSession({ scope: { projectId: "p", activation: "a" } });
    await session.load();
    const write = edit => session.write(edit, (saved, done) => { if (saved) confirmed.push(done.type); });
    const remove = { type: "search.delete", payload: { id: "a", query } };
    const first = write(remove);
    if (missing) await first;
    const clear = write({ type: "search.clear", payload: { query } });
    wait.resolve();
    await Promise.all([first, clear]);
    await write(remove);
    await write({ type: "search.restore", payload: { undoId: "obsolete" } });
    assert.deepEqual(confirmed, ["search.delete"]);
    assert.equal(writes.length, 1);
    assert.equal(session.retry, undefined);
    await write({ type: "search.restore", payload: { undoId: writes[0].commandId } });
    assert.deepEqual(state.history, history);
  });
}

test("数字之后的中英文叙述和远处运算符不组成整句数量", () => {
  for (const op of ["/", "·", "×"]) {
    const text = "2026年" + "市场研究报告预计今年".repeat(60) + "收入" + op + "利润";
    const result = limitPreview({ type: "slice", workspaceId: "p", pageId: "body:a", content: [
      { type: "block", id: "p", flavour: "affine:paragraph", props: { text }, children: [] },
    ] });
    assert.equal(result.snapshot.content[0]?.props.text, text.slice(0, 600));
    for (const sentence of ["2026年我们预计这家公司全年营业收入/净利润均会增长", "2026年收入/利润增长", "2026年收入同比增长"]) {
      assert.equal([...sentence.matchAll(quantity)][0][0], "2026年");
    }
  }
  for (const text of ["2026, earnings and profits", "2026. Revenue rose.", "2026年，营收增长", "2026 the company projected revenue/profit growth",
    "2026  revenue rose", "2026 The company projected sales", "2026 Earnings/profit grew", "2026   "]) {
    assert.equal([...text.matchAll(quantity)][0][0], text.startsWith("2026年") ? "2026年" : "2026");
  }
});
