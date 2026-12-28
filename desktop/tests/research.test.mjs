import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import Database from "better-sqlite3";

const app = resolve("dist/Forkwise.app/Contents/Resources/app");
const { openWorkspace } = createRequire(import.meta.url)(join(app, "workspace.cjs"));

function fixture(t) {
  const profile = mkdtempSync(join(tmpdir(), "fw-cards-"));
  let store = openWorkspace(profile);
  t.after(() => {
    store?.close();
    rmSync(profile, { recursive: true, force: true });
  });
  const projects = new Set(["first", "second"]);
  const actor = { id: "local", validate(project) {
    if (project && !projects.has(project)) throw new Error("DENIED");
  } };
  const command = (type, data = {}, projectId = "first") =>
    ({ type, projectId, commandId: randomUUID(), activation: store.activation, ...data });
  const run = input => store.execute(input, actor);
  const read = (projectId = "first") => store.read({ type: "project", projectId, activation: store.activation }, actor);
  const card = () => read().cards[0];
  const history = async direction => {
    const { project, history } = read();
    return run(command("history." + direction, { expected: project.revision, action: history[direction].at(-1)?.id ?? "none" }));
  };
  return { run, read, history, command, card, projects, actor, profile,
    get store() { return store; },
    close() { store.close(); store = undefined; },
    reopen() { store?.close(); store = openWorkspace(profile); },
    body(id = "one") { return store.read({ type: "body", projectId: "first", activation: store.activation, id }, actor); },
    inspect(fn) {
      // 同进程的多个连接使用同一份 SQLite 原生绑定，共享 POSIX 文件锁跟踪。
      const db = new Database(join(profile, "Workspace/workspace.sqlite"),
        { nativeBinding: join(app, "better_sqlite3.node"), fileMustExist: true });
      try { return fn(db); } finally { db.close(); }
    },
    async create() {
      await run(command("project.create", { name: "同名研究" }));
      const initial = command("card.create", { id: "one", x: 4, y: 6, group: "first-title" });
      await run(initial);
      return initial;
    },
  };
}

test("对话布局仅限当前工作台通配授权，重开保留偏好，不产生研究修订和撤销", async t => {
  const f = fixture(t);
  await f.create();
  const before = f.read();
  const activation = f.store.activation;
  const query = { type: "chat.layout", activation };
  const save = { type: "chat.save", activation, patch: { visible: true, mode: "full", width: 416 } };
  assert.throws(() => f.store.read(query, f.actor), /DENIED/);
  assert.throws(() => f.store.saveLayout(save, f.actor), /DENIED/);
  const owner = f.store.ownerSession();
  assert.deepEqual(f.store.read(query, owner), { visible: false, mode: "sidebar", width: 360 });
  for (const patch of [{}, { width: 721 }, { mode: "floating" }, { visible: true, projectId: "first" }]) {
    assert.throws(() => f.store.saveLayout({ ...save, patch }, owner), /INVALID_COMMAND/);
  }
  assert.throws(() => f.store.saveLayout({ ...save, activation: "0".repeat(64) }, owner), /ACTIVATION_CHANGED/);
  f.store.saveLayout(save, owner);
  owner.close();
  f.reopen();
  assert.equal(f.store.admission, "verified");
  const second = f.store.ownerSession();
  assert.deepEqual(f.store.read(query, second), save.patch);
  f.store.saveLayout({ ...save, patch: { visible: false } }, second);
  second.close();
  f.reopen();
  assert.equal(f.store.admission, "verified");
  const third = f.store.ownerSession();
  assert.deepEqual(f.store.read(query, third), { ...save.patch, visible: false });
  third.close();
  assert.deepEqual(f.read(), before);
});

test("空研究、空卡、独立标题零增量、创建分组、删除与原身份恢复", async t => {
  const f = fixture(t);
  const initial = await f.create();
  const original = f.card();
  assert.equal(original.title, "");
  assert.equal(original.body.id, "body:one");
  const before = [f.store.readDocument("first", "canvas"), f.store.readDocument("first", "body:one")];
  assert.deepEqual(before.map(d => d.seq), [2, 1]);
  const edit = f.command("card.title", { id: original.id, title: "需求\n变化", expected: original.versionId, group: initial.group });
  const receipt = await f.run(edit);
  assert.equal(f.read().history.undo.length, 1);
  assert.equal(f.card().title, edit.title);
  assert.deepEqual([f.store.readDocument("first", "canvas"), f.store.readDocument("first", "body:one")], before);
  f.reopen();
  assert.deepEqual(await f.run(edit), receipt);
  await assert.rejects(f.run({ ...edit, title: "异参" }), /IDEMPOTENCY/);
  await f.history("undo");
  assert.equal(f.read().cards.length, 0);
  f.reopen();
  await assert.rejects(f.run(f.command("card.create", { ...initial, commandId: randomUUID() })), /IDENTITY/);
  await f.history("redo");
  assert.equal(f.card().title, edit.title);
  assert.equal(f.card().item.id, original.item.id);
  const clear = f.command("card.title", { id: original.id, title: "", expected: f.card().versionId, group: "clear" });
  await f.run(clear);
  const remove = f.command("card.delete", { id: original.id, expected: f.card().versions, followers: [] });
  await f.run(remove);
  f.reopen();
  assert.equal(f.read().deleted[0].id, original.id);
  assert.equal(f.read().deleted[0].action, f.read().history.undo.at(-1).id);
  assert.deepEqual(await f.run(edit), receipt);
  assert.equal(f.read().cards.length, 0);
  await assert.rejects(f.run({ ...edit, commandId: randomUUID() }), /DELETED/);
  await f.history("undo");
  f.reopen();
  assert.equal(f.card().title, "");
  assert.equal(f.card().body.id, original.body.id);
  assert.equal(f.read().deleted.length, 0);
});

test("同轮标题跨保存改回原值不留空动作，首轮清空仍保留建卡，重开可回查中间版本", async t => {
  const f = fixture(t);
  const initial = await f.create();
  const title = (value, group) => f.run(f.command("card.title", {
    id: "one", title: value, group, expected: f.card().versionId,
  }));
  await title("临时首题", initial.group);
  await title("", initial.group);
  assert.equal(f.read().history.undo.length, 1);
  assert.equal(f.read().history.undo[0].type, "card.create");
  await title("已有标题", "edit");
  const before = f.read();
  const page = f.body();
  const temporary = await title("临时修改", "revert");
  await title("第二次保存", "revert");
  f.reopen();
  await title("已有标题", "revert");
  assert.deepEqual(f.read().history, before.history);
  assert.deepEqual(f.read().canvas, before.canvas);
  assert.deepEqual(f.body(), page);
  f.close();
  writeFileSync(join(f.profile, "Workspace Verified.json"), "[]");
  f.reopen();
  assert.equal(f.store.admission, "full");
  assert.deepEqual(f.read().history, before.history);
  assert.equal(f.store.readVersion("first", "thought", "one", temporary.versions.thought).title, "临时修改");
  await f.history("undo");
  assert.equal(f.card().title, "");
  await f.history("undo");
  assert.equal(f.read().cards.length, 0);
});

for (const depth of [0, 8]) {
  test(`满 40 步后撤销 ${depth} 步，同轮标题净零恢复原游标，重开可执行整条历史`, async t => {
    const f = fixture(t);
    const initial = await f.create();
    const title = (value, group = "edit") => f.run(f.command("card.title", {
      id: "one", expected: f.card().versionId, title: value, group,
    }));
    await title("原标题", initial.group);
    for (let i = 1; i < 40; i++) {
      await f.run(f.command("card.move", { id: "one", expected: f.card().item.versionId, x: i, y: i + 2, followers: [] }));
    }
    for (let i = 0; i < depth; i++) await f.history("undo");
    const start = f.read();
    assert.equal(start.history.undo.length, 40 - depth);
    assert.equal(start.history.redo.length, depth);
    await title("第一批");
    await title("第二批");
    assert.equal(f.read().history.redo.length, 0);
    f.reopen();
    await title("原标题");
    assert.deepEqual(f.read().history, start.history);
    f.close();
    writeFileSync(join(f.profile, "Workspace Verified.json"), "[]");
    f.reopen();
    assert.equal(f.store.admission, "full");
    assert.deepEqual(f.read().history, start.history);
    assert.deepEqual(f.read().canvas, start.canvas);
    for (let i = 0; i < depth; i++) await f.history("redo");
    assert.equal(f.card().item.pose.x, 39);
    for (let i = 0; i < 40; i++) await f.history("undo");
    assert.equal(f.read().cards.length, 0);
    await assert.rejects(f.history("undo"), /HISTORY_CHANGED/);
    await f.history("redo");
    await title("继续修改");
    assert.equal(f.read().history.redo.length, 0);
    await assert.rejects(f.history("redo"), /HISTORY_CHANGED/);
  });
}

test("工作台启用批次、主体、项目权限与原号回查都复核，拒收客户端写集合", async t => {
  const f = fixture(t);
  const initial = await f.create();
  await assert.rejects(f.run({ ...initial, activation: "0".repeat(64) }), /ACTIVATION/);
  await assert.rejects(f.run({ ...initial, change: {}, history: {}, updates: [] }), /INVALID/);
  await assert.rejects(f.store.execute(initial, { ...f.actor, id: "other" }), /IDEMPOTENCY/);
  f.projects.delete("first");
  await assert.rejects(f.run(initial), /DENIED/);
  assert.throws(() => f.read(), /DENIED/);
  await f.run(f.command("project.create", { name: "同名研究" }, "second"));
  await assert.rejects(f.run({ ...initial, projectId: "second" }), /IDENTITY/);
  assert.equal(f.read("second").cards.length, 0);
  f.projects.add("first");
  let validations = 0;
  await assert.rejects(f.store.execute(initial, { id: "local", validate() {
    if (++validations === 2) throw new Error("DENIED");
  } }), /DENIED/);
  assert.equal(f.read().project.revision, 2);
});

test("目录同时核实尚未创建的研究，区分单项撤权与整个会话失效", async t => {
  const f = fixture(t);
  await f.create();
  const { activation } = f.store;
  const directory = { type: "directory" };
  const creation = { activation, projectId: "second" };
  const expected = { activation, projects: [f.read().project] };
  assert.deepEqual(f.store.read(directory, f.actor), expected);
  const query = { ...directory, creation };
  assert.deepEqual(f.store.read(query, f.actor), { ...expected, creationAllowed: true });
  f.projects.delete("second");
  assert.deepEqual(f.store.read(query, f.actor), { ...expected, creationAllowed: false });
  assert.deepEqual(f.store.read(directory, f.actor), expected);
  assert.throws(() => f.store.read({ ...directory, creation: { ...creation, name: "其他" } }, f.actor), /INVALID_QUERY/);
  assert.throws(() => f.store.read({ ...directory, creation: { ...creation, activation: "0".repeat(64) } }, f.actor), /ACTIVATION/);
  let expired = false;
  assert.throws(() => f.store.read(query, { id: f.actor.id, validate(project, creating) {
    if (project === "second" && creating) expired = true;
    if (expired) throw new Error("DENIED");
  } }), /DENIED/);
});

test("跨重启执行最近四十步，第 41 步拒绝，截断重做仍能读取早期版本", async t => {
  const f = fixture(t);
  await f.create();
  const saved = [];
  for (let i = 1; i <= 43; i++) {
    const c = f.card();
    await f.run(f.command("card.move", { id: c.id, expected: c.item.versionId, x: i, y: i + 1, followers: [] }));
    saved.push(f.card().item);
  }
  f.reopen();
  for (let i = 0; i < 40; i++) await f.history("undo");
  assert.deepEqual(f.card().item.pose, saved[2].pose);
  await assert.rejects(f.history("undo"), /HISTORY/);
  f.reopen();
  for (let i = 0; i < 40; i++) await f.history("redo");
  assert.deepEqual(f.card().item.pose, saved.at(-1).pose);
  await assert.rejects(f.history("redo"), /HISTORY/);
  await f.history("undo");
  const c = f.card();
  await f.run(f.command("card.move", { id: c.id, expected: c.item.versionId, x: 240, y: 33, followers: [] }));
  f.reopen();
  await assert.rejects(f.history("redo"), /HISTORY/);
  for (const value of saved) assert.deepEqual(f.store.readVersion("first", "pose", value.id, value.versionId), value);
});

// 在真实的 Page 首版上产生 Yjs 增量。独立进程避免同进程重复加载打包版 Yjs。
function edit(f, text, picture = false, transferId, attributes = { bold: true }) {
  const projectId = transferId ? "second" : "first";
  const page = transferId ? f.store.read({ type: "body", projectId, id: "two", activation: f.store.activation }, f.actor) : f.body();
  const input = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", `
    import { readFileSync } from "node:fs";
    import * as Y from "yjs";
    import { createCanvas } from "@napi-rs/canvas";
    const { page, text, picture, transferId, attributes } = JSON.parse(readFileSync(0, "utf8"));
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(page.state, "base64"));
    const vector = Y.encodeStateVector(doc);
    const map = doc.getMap("blocks");
    const blocks = page.blocks;
    if (transferId && transferId !== blocks[0].id) {
      const old = blocks[0].id, copy = map.get(old).clone();
      map.delete(old);
      copy.set("sys:id", transferId);
      map.set(transferId, copy);
      const children = [...map.values()].find(b => b.get("sys:flavour") === "affine:note").get("sys:children");
      children.delete(0);
      children.insert(0, [transferId]);
      blocks[0].id = blocks[0].inlineId = transferId;
    }
    const original = map.get(blocks[0].id).get("prop:text");
    original.delete(0, original.length);
    original.insert(0, text, attributes);
    blocks[0].native.props.text.delta = original.toDelta();
    blocks[0].text = text;
    const uploads = [];
    if (picture) {
      const canvas = createCanvas(3, 2);
      canvas.getContext("2d").fillRect(0, 0, 2, 2);
      const data = canvas.toBuffer("image/png").toString("base64");
      const props = { sourceId:"png", caption:picture === "plain" ? "" : "图注", width:3, height:2 };
      const image = new Y.Map(Object.entries({ "sys:id":"image", "sys:flavour":"affine:image",
        "sys:version":1, "sys:children": new Y.Array() }));
      for (const [key, value] of Object.entries(props)) image.set("prop:" + key, value);
      map.set("image", image);
      [...map.values()].find(b => b.get("sys:flavour") === "affine:note").get("sys:children").push(["image"]);
      blocks.push({ id:"image", type:"image", native:{flavour:"affine:image",props}, assetId:"png", caption:props.caption });
      uploads.push({ id:"png", ticket:"ticket", block:"image", name:"原始图.png", mime:"image/png", base64:data });
    }
    console.log(JSON.stringify({ blocks, uploads, update:Buffer.from(Y.encodeStateAsUpdate(doc, vector)).toString("base64") }));
  `], { input: JSON.stringify({ page, text, picture, transferId, attributes }), encoding: "utf8" }));
  const followers = f.read(projectId).drawings.map(d => ({ id: d.id, pose: d.item.versionId, attachment: d.attachment.versionId }));
  return f.command("body.edit", { ...input, id: page.id, expected: page.version, previous: page.digest, group: randomUUID(), followers }, projectId);
}

test("旧表格改为平铺后重开、撤销、重做和完整准入均保留旧版与富文本", async t => {
  const f = fixture(t);
  await f.create();
  const write = nested => {
    const page = f.body();
    const data = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", `
      import { readFileSync } from "node:fs";
      import * as Y from "yjs";
      const { page, nested } = JSON.parse(readFileSync(0, "utf8"));
      const doc = new Y.Doc();
      Y.applyUpdate(doc, Buffer.from(page.state, "base64"));
      const vector = Y.encodeStateVector(doc);
      const map = doc.getMap("blocks");
      const text = new Y.Text();
      const table = map.get("t") ?? new Y.Map([["sys:id", "t"], ["sys:flavour", "affine:table"],
        ["sys:version", 1], ["sys:children", new Y.Array()]]);
      if (nested) {
        map.set("t", table);
        [...map.values()].find(b => b.get("sys:flavour") === "affine:note").get("sys:children").push(["t"]);
        table.set("prop:rows", new Y.Map([["r", new Y.Map([["order", "a0"]])]]));
        table.set("prop:columns", new Y.Map([["c", new Y.Map([["order", "a0"]])]]));
        table.set("prop:cells", new Y.Map([["r:c", new Y.Map([["text", text]])]]));
      } else {
        for (const key of ["rows", "columns", "cells"]) table.delete("prop:" + key);
        for (const [key, value] of Object.entries({ "rows.r.rowId": "r", "rows.r.order": "a0",
          "columns.c.columnId": "c", "columns.c.order": "a0", "cells.r:c.text": text, "columns.c.width": undefined })) {
          table.set("prop:" + key, value);
        }
      }
      text.insert(0, nested ? "旧值" : "新值", { bold: true });
      const plain = value => value instanceof Y.Text ? { delta: value.toDelta() } : value instanceof Y.Map
        ? Object.fromEntries([...value].map(([k, v]) => [k, plain(v)])) : value;
      const props = Object.fromEntries([...table].filter(([k]) => k.startsWith("prop:")).map(([k, v]) => [k.slice(5), plain(v)]));
      const blocks = [page.blocks[0], { id: "t", type: "table", native: { flavour: "affine:table", props },
        rows: [[{ text: text.toString() }]] }];
      console.log(JSON.stringify({ blocks, update: Buffer.from(Y.encodeStateAsUpdate(doc, vector)).toString("base64") }));
    `], { input: JSON.stringify({ page, nested }), encoding: "utf8" }));
    return f.command("body.edit", { ...data, id: page.id, expected: page.version, previous: page.digest,
      group: randomUUID(), followers: [], uploads: [] });
  };
  await f.run(write(true));
  const original = f.body();
  const oldTip = f.store.readDocument("first", "body:one");
  assert.equal(f.body().excerpt, "旧值");
  f.reopen();
  assert.deepEqual(f.body(), original);
  const command = write(false);
  const forged = structuredClone(command);
  forged.blocks[1].rows[0][0].text = "伪造";
  await assert.rejects(f.run(forged), /NATIVE_MISMATCH/);
  assert.deepEqual(f.body(), original);
  const receipt = await f.run(command);
  const edited = f.body();
  assert.equal(f.body().excerpt, "新值");
  assert.deepEqual(edited.blocks[1].native.props["cells.r:c.text"].delta, [{ insert: "新值", attributes: { bold: true } }]);
  f.reopen();
  assert.deepEqual(await f.run(command), receipt);
  assert.deepEqual(f.body(), edited);
  await f.history("undo");
  f.reopen();
  assert.deepEqual(f.body().blocks, original.blocks);
  await f.history("redo");
  f.close();
  writeFileSync(join(f.profile, "Workspace Verified.json"), "[]");
  f.reopen();
  assert.equal(f.store.admission, "full");
  assert.deepEqual(f.body().blocks, edited.blocks);
  assert.deepEqual(f.store.readDocument("first", "body:one", oldTip.seq), oldTip);
});

for (const titleFirst of [true, false]) {
  test(titleFirst ? "长标题后首写正文只改预览下限，撤销重做不产生空画布增量" :
    "预览撑开后标题测量仍进版本，清空正文恢复标题必要高度", async t => {
    const f = fixture(t);
    await f.create();
    await f.run(f.command("annotation.add", { id: "note", target: "one", expected: f.card().item.versionId }));
    const title = height => {
      const note = f.read().drawings[0];
      return f.run(f.command("card.title", {
        id: "one", title: "多行标题", group: "title", expected: f.card().versionId,
        layout: { height, pose: f.card().item.versionId,
          followers: [{ id: note.id, pose: note.item.versionId, attachment: note.attachment.versionId }] },
      }));
    };
    if (titleFirst) await title(296);
    else await f.run(edit(f, "首写"));
    const start = f.read();
    if (titleFirst) await f.run(edit(f, "首写"));
    else await title(90);
    const after = f.read();
    assert.deepEqual(after.canvas, start.canvas);
    assert.deepEqual(after.drawings, start.drawings);
    assert.notEqual(after.cards[0].item.versionId, start.cards[0].item.versionId);
    assert.equal(f.card().item.heightPolicy.previewFloor, 160);
    assert.equal(f.card().item.heightPolicy.necessaryHeight, titleFirst ? 296 : 90);
    await f.history("undo");
    assert.deepEqual(f.read().canvas, start.canvas);
    assert.deepEqual(f.card().item.heightPolicy, start.cards[0].item.heightPolicy);
    f.reopen();
    await f.history("redo");
    assert.deepEqual(f.read().canvas, start.canvas);
    assert.deepEqual(f.card().item.heightPolicy, after.cards[0].item.heightPolicy);
    await f.run(edit(f, ""));
    assert.equal(f.card().item.pose.height, titleFirst ? 296 : 90);
    assert.equal(f.read().drawings[0].item.pose.y, start.drawings[0].item.pose.y - (titleFirst ? 0 : 35));
    assert.equal(f.read().canvas.seq, start.canvas.seq + Number(!titleFirst));
    f.close();
    writeFileSync(join(f.profile, "Workspace Verified.json"), "[]");
    f.reopen();
    assert.equal(f.store.admission, "full");
    assert.equal(f.card().item.pose.height, titleFirst ? 296 : 90);
    await f.history("undo");
    assert.equal(f.card().item.pose.height, titleFirst ? 296 : 160);
    await f.history("redo");
    assert.equal(f.card().item.pose.height, titleFirst ? 296 : 90);
  });
}

test("无图注图片保持预览高度，短标题改名、撤销和重开不移动批注", async t => {
  const f = fixture(t);
  await f.create();
  await f.run(f.command("annotation.add", { id: "note", target: "one", expected: f.card().item.versionId }));
  await f.run(edit(f, "", "plain"));
  const before = f.read(), note = before.drawings[0];
  assert.equal(f.card().item.pose.height, 160);
  await f.run(f.command("card.title", { id: "one", title: "一张图", group: "rename", expected: f.card().versionId,
    layout: { height: 52, pose: f.card().item.versionId,
      followers: [{ id: note.id, pose: note.item.versionId, attachment: note.attachment.versionId }] } }));
  function unchanged() {
    assert.deepEqual(f.read().canvas, before.canvas);
    assert.deepEqual(f.card().item, before.cards[0].item);
    assert.deepEqual(f.read().drawings[0], note);
  }
  unchanged();
  await f.history("undo");
  unchanged();
  f.reopen();
  await f.history("redo");
  unchanged();
});

test("混合正文核对原生投影、媒体与随动，失败后重试和连续撤销跨重开保持同一身份", async t => {
  const f = fixture(t);
  await f.create();
  const card = f.card();
  await f.run(f.command("annotation.add", { id: "note", target: card.id, expected: card.item.versionId }));
  const before = f.read();
  const empty = f.body();
  const command = edit(f, "观察供需", true);
  const mismatch = structuredClone(command);
  mismatch.blocks[0].text = "另一份正文";
  await assert.rejects(f.run(mismatch), /NATIVE_MISMATCH/);
  await assert.rejects(f.run({ ...command, uploads: [] }), /MEDIA_MISSING/);
  await assert.rejects(f.run({ ...command, uploads: [{ ...command.uploads[0], base64: "YQ==" }] }), /MEDIA_INVALID/);
  await assert.rejects(f.run({ ...command, followers: [] }), /FOLLOWERS_CHANGED/);
  assert.deepEqual(f.read(), before);
  assert.deepEqual(f.body(), empty);
  assert.equal(f.store.readReceipt("first", command.commandId), undefined);
  const receipt = await f.run(command);
  const written = f.read();
  const asset = () => f.store.read({ type: "asset", id: "png", projectId: "first", activation: f.store.activation }, f.actor);
  assert.equal(asset().base64, command.uploads[0].base64);
  assert.deepEqual(f.body().blocks, command.blocks);
  assert.ok(!("excerpt" in written.cards[0]) && !("blocks" in written.cards[0].body));
  assert.equal(f.body().excerpt, "观察供需 图注");
  assert.equal(written.cards[0].item.pose.height, 160);
  assert.equal(written.drawings[0].item.pose.y, before.drawings[0].item.pose.y + 54);
  const note = written.drawings[0];
  await f.run(f.command("card.move", { id: card.id, x: 25, y: 55, expected: f.card().item.versionId,
    followers: [{ id: note.id, pose: note.item.versionId, attachment: note.attachment.versionId }] }));
  assert.equal(f.read().drawings[0].item.pose.y, note.item.pose.y + 49);
  f.reopen();
  assert.equal(f.store.admission, "verified");
  assert.deepEqual(await f.run(command), receipt);
  await assert.rejects(f.run({ ...command, update: command.update + "A" }), /IDEMPOTENCY_MISMATCH/);
  await f.history("undo");
  assert.deepEqual(f.card().item.pose, written.cards[0].item.pose);
  assert.deepEqual(f.read().drawings[0].item.pose, note.item.pose);
  await f.history("undo");
  assert.deepEqual(f.card().item.pose, card.item.pose);
  assert.deepEqual(f.read().drawings[0].item.pose, before.drawings[0].item.pose);
  assert.deepEqual(f.body().blocks, empty.blocks);
  assert.equal(asset().base64, command.uploads[0].base64);
  f.reopen();
  await f.history("redo");
  assert.deepEqual(f.body().blocks, command.blocks);
  assert.equal(f.store.readDocument("first", card.body.id, 1).digest, empty.digest);
  assert.throws(() => f.store.readDocument("first", card.body.id, 999), /不存在/);
});

test("锁内再次核实独立随动表，第二条原生插入失败时整笔回滚", async t => {
  const f = fixture(t);
  await f.create();
  await f.run(f.command("annotation.add", { id: "note", target: "one", expected: f.card().item.versionId }));
  const first = edit(f, "不能残留", true);
  const body = f.body(), scene = f.read();
  const original = f.inspect(db => db.prepare("SELECT value FROM mapping_attachments").pluck().get());
  f.inspect(db => db.prepare("UPDATE mapping_attachments SET value='{}'").run());
  await assert.rejects(f.run(first), /FOLLOWERS_CHANGED/);
  f.inspect(db => {
    assert.equal(db.prepare("UPDATE mapping_attachments SET value=?").run(original).changes, 1);
    assert.equal(db.prepare("SELECT value FROM mapping_attachments").pluck().get(), original);
    db.exec(`CREATE TRIGGER synthetic_failure BEFORE INSERT ON fw_native WHEN NEW.doc='canvas'
      BEGIN SELECT RAISE(ABORT,'原生画布插入失败'); END`);
  });
  await assert.rejects(f.run(first), /原生画布插入失败/);
  assert.deepEqual(f.body(), body);
  assert.deepEqual(f.read(), scene);
  assert.equal(f.store.readReceipt("first", first.commandId), undefined);
  f.inspect(db => {
    for (const table of ["mapping_media_tickets", "mapping_assets", "fw_pending"])
      assert.equal(db.prepare("SELECT count(*) FROM " + table).pluck().get(), 0);
    db.exec("DROP TRIGGER synthetic_failure");
  });
  await f.run(edit(f, "后续成功"));
  f.reopen();
  assert.equal(f.store.admission, "full");
  assert.equal(f.body().blocks[0].text, "后续成功");
});

function drawingUpdate(state, value, unset = []) {
  return execFileSync(process.execPath, ["--input-type=module", "-e", `
    import * as Y from "yjs";
    import { readFileSync } from "node:fs";
    const { state, value, unset } = JSON.parse(readFileSync(0, "utf8"));
    for (const key of unset) value[key] = undefined;
    if (value.type === "text" && value.text?.delta) {
      const text = new Y.Text();
      text.applyDelta(value.text.delta);
      value.text = text;
    }
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(state, "base64"));
    const vector = Y.encodeStateVector(doc);
    const surface = [...doc.getMap("blocks").values()].find(b => b.get("sys:flavour") === "affine:surface");
    surface.get("prop:elements").get("value").set(value.id, new Y.Map(Object.entries(value)));
    process.stdout.write(Buffer.from(Y.encodeStateAsUpdate(doc, vector)).toString("base64"));
  `], { input: JSON.stringify({ state, value, unset }), encoding: "utf8" });
}

test("图形仅省略原生未设的三个文字属性，已设的值必须与画布一致", async t => {
  const f = fixture(t);
  await f.create();
  const first = f.read();
  const value = { id: "rect", type: "shape", index: "a1", xywh: "[1,2,80,55]" };
  const keys = ["text", "textHorizontalAlign", "textVerticalAlign"];
  const draw = (update, expected) => f.command("canvas.draw", {
    previous: first.canvas.digest, update, drawings: [{ id: value.id, value: expected }],
  });
  for (const fields of [{ text: "标题" }, { textHorizontalAlign: "left" }, { textVerticalAlign: "top" }, { text: null }]) {
    const mismatched = draw(drawingUpdate(first.canvas.state, { ...value, ...fields }), value);
    await assert.rejects(f.run(mismatched), /NATIVE_MISMATCH/);
    assert.equal(f.store.readReceipt("first", mismatched.commandId), undefined);
  }
  await assert.rejects(f.run(draw(drawingUpdate(first.canvas.state, value, ["strokeColor"]), value)), /NATIVE_MISMATCH/);
  assert.deepEqual(f.read(), first);
  await f.run(draw(drawingUpdate(first.canvas.state, value, keys), value));
  assert.deepEqual(f.read().drawings[0].native, value);
  f.reopen();
  assert.deepEqual(f.read().drawings[0].native, value);
});

test("独立文字必须来自原生 Y.Text，撤销重做和重开保留分段与格式", async t => {
  const f = fixture(t);
  await f.create();
  const { canvas } = f.read();
  const field = { id: "caption", type: "text", index: "a1", xywh: "[1,2,80,55]" };
  const draw = text => {
    const value = { ...field, text };
    return f.command("canvas.draw", { previous: canvas.digest,
      update: drawingUpdate(canvas.state, value), drawings: [{ id: value.id, value }] });
  };
  await assert.rejects(f.run(draw("甲乙")), /NATIVE_MISMATCH/);
  const text = { delta: [{ insert: "甲", attributes: { bold: true } }, { insert: "乙" }] };
  await f.run(draw(text));
  await f.history("undo");
  assert.deepEqual(f.read().drawings, []);
  await f.history("redo");
  f.reopen();
  assert.deepEqual(f.read().drawings[0].native, { ...field, text });
});

test("同研究历史仅为已删除的原生独立文字返回确定删除，普通图形沿用版本冲突", async t => {
  const f = fixture(t);
  await f.create();
  for (const type of ["text", "shape"]) {
    const { canvas } = f.read();
    const value = { id: "old-" + type, type, index: "a1", xywh: "[1,2,400,55]",
      ...(type === "text" && { text: { delta: [{ insert: "原文" }] } }) };
    await f.run(f.command("canvas.draw", { previous: canvas.digest,
      update: drawingUpdate(canvas.state, value), drawings: [{ id: value.id, value }] }));
    const stale = f.read().canvas;
    await f.history("undo");
    const before = f.read();
    assert.deepEqual(before.drawings, []);
    const changed = { ...value, type: "text", text: { delta: [{ insert: "本地新增" }] } };
    const request = f.command("canvas.draw", { previous: stale.digest, update: drawingUpdate(stale.state, changed),
      drawings: [{ id: changed.id, value: changed }] });
    await assert.rejects(f.run(request), type === "text" ? /TEXT_DELETED/ : /CONFLICT/);
    assert.equal(f.store.readReceipt("first", request.commandId), undefined);
    assert.deepEqual(f.read(), before);
  }
});

test("随卡移动只允许带字连线的原框或原生新框，补写、版本和撤销覆盖三种路径", async t => {
  const f = fixture(t);
  await f.run(f.command("project.create", { name: "随动标签" }));
  for (const [id, x] of [["one", -450], ["two", 140]]) {
    await f.run(f.command("card.create", { id, x, y: 16, group: id }));
  }
  const { canvas, cards: [a, b] } = f.read();
  const lines = [0, 1, 2].map(mode => ({
    id: "line" + mode, index: "a" + mode, type: "connector", mode, strokeWidth: 4,
    source: { id: a.item.id, position: [1, 0.5] }, target: { id: b.item.id, position: [0, 0.5] },
    text: { delta: [{ insert: "Follow-05" }] }, labelXYWH: [-53.5, 30.5, 77, 23],
    labelOffset: { distance: mode ? 0.25 : 0.5, anchor: "center" },
  }));
  lines.push({ ...lines[0], id: "other", index: "a3", target: { position: [140, 42] } });
  // 旧折线在末端拖动会多计四个拐点，换成直线或曲线后旧距离也可能保留下来。
  for (const mode of [0, 1, 2]) lines.push({ ...lines[mode], id: "legacy" + mode, index: "a" + (4 + mode),
    labelOffset: { distance: 613 / 609, anchor: "center" } });
  const update = (state, changes) => execFileSync(process.execPath, ["--input-type=module", "-e", `
    import * as Y from "yjs";
    import { readFileSync } from "node:fs";
    const { state, lines, changes, item } = JSON.parse(readFileSync(0, "utf8"));
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(state, "base64"));
    const vector = Y.encodeStateVector(doc), blocks = doc.getMap("blocks");
    const surface = [...blocks.values()].find(b => b.get("sys:flavour") === "affine:surface");
    const shapes = surface.get("prop:elements").get("value");
    if (!changes) {
      for (const line of lines) {
        const text = new Y.Text(line.text.delta[0].insert);
        shapes.set(line.id, new Y.Map(Object.entries({ ...line, text })));
      }
    } else {
      blocks.get(item).set("prop:xywh", "[-610,-118,280,52]");
      for (const [id, fields] of Object.entries(changes)) {
        for (const [key, value] of Object.entries(fields)) shapes.get(id).set(key, key === "text" ? new Y.Text(value) : value);
      }
    }
    process.stdout.write(Buffer.from(Y.encodeStateAsUpdate(doc, vector)).toString("base64"));
  `], { input: JSON.stringify({ state, lines, changes, item: b.item.id }), encoding: "utf8" });
  await f.run(f.command("canvas.draw", { previous: canvas.digest, update: update(canvas.state),
    drawings: lines.map(value => ({ id: value.id, value })) }));
  const before = f.read();
  const boxes = [[-428.5, -36.5, 77, 23], [-265, -36.5, 77, 23], [-236, 9.5625, 77, 23]];
  const endpoint = [-648.5, -103.5, 77, 23];
  const move = changes => f.command("card.move", { id: b.id, expected: b.item.versionId, followers: [], x: -610, y: -118,
    native: { update: update(before.canvas.state, changes), previous: before.canvas.digest } });
  for (const changes of [{ line0: { labelXYWH: [-428, -36.5, 77, 23] } }, { line0: { labelXYWH: [-428.5, -36.5, 78, 23] } },
    { line0: { labelXYWH: boxes[0], strokeWidth: 6 } }, { line0: { text: "改字" } },
    { legacy0: { labelXYWH: [-649, -103.5, 77, 23] } }, { legacy2: { labelOffset: { distance: 1, anchor: "center" } } },
    { line0: { labelOffset: { distance: 0.3, anchor: "center" } } }, { other: { labelXYWH: boxes[0] } }]) {
    const rejected = move(changes);
    await assert.rejects(f.run(rejected), /NATIVE_MISMATCH/);
    assert.equal(f.store.readReceipt("first", rejected.commandId), undefined);
    assert.deepEqual(f.read(), before);
  }
  // 部分原生监听已完成，其余仍保留原框，由写入端统一补齐。
  await f.run(move({ line0: { labelXYWH: boxes[0] }, legacy0: { labelXYWH: endpoint } }));
  const after = f.read();
  for (const row of before.drawings) {
    const moved = after.drawings.find(d => d.id === row.id);
    if (row.id === "other") { assert.deepEqual(moved, row); continue; }
    assert.notEqual(moved.versionId, row.versionId);
    assert.deepEqual(moved.native, { ...row.native, labelXYWH: row.id.startsWith("legacy") ? endpoint : boxes[row.native.mode] });
    assert.deepEqual(f.store.readVersion("first", "connector", row.id, row.versionId), row);
  }
  const labels = scene => scene.drawings.map(row => row.native);
  f.reopen();
  assert.deepEqual(f.read(), after);
  await f.history("undo");
  assert.deepEqual(labels(f.read()), labels(before));
  f.reopen();
  await f.history("redo");
  assert.deepEqual(labels(f.read()), labels(after));
  await f.run(f.command("card.move", { id: b.id, expected: f.read().cards[1].item.versionId,
    followers: [], x: 140, y: 16 }));
  assert.deepEqual(f.read().drawings.find(d => d.id === "line0").native, lines[0]);
});

test("普通连线按端点保存，删卡仅连带关联线，重开后一次撤销或重做恢复同一身份", async t => {
  const f = fixture(t);
  await f.create();
  await f.run(f.command("project.create", { name: "另一研究" }, "second"));
  await f.run(f.command("card.create", { id: "two", x: 0, y: 0, group: "two" }, "second"));
  const card = f.card(), other = f.read("second");
  const draw = value => {
    const { canvas } = f.read();
    return f.command("canvas.draw", { previous: canvas.digest,
      update: drawingUpdate(canvas.state, value, value.type === "connector" ? ["text", "labelXYWH", "labelConstraints", "labelDisplay", "labelOffset"] : []),
      drawings: [{ id: value.id, value }] });
  };
  await f.run(draw({ id: "rect", type: "shape", index: "a1", xywh: "[450,2,80,55]" }));
  const line = { id: "line", type: "connector", index: "a2", mode: 0, strokeWidth: 4,
    frontEndpointStyle: "None", rearEndpointStyle: "Arrow",
    source: { id: card.item.id, position: [1, 0.5] }, target: { id: "rect", position: [0, 0.5] } };
  const before = f.read();
  for (const target of [{ id: card.item.id }, { id: other.cards[0].item.id }, {}, { position: [3, "4"] },
    { id: "rect", position: [0, 2] }]) {
    const invalid = draw({ ...line, target });
    await assert.rejects(f.run(invalid), /NATIVE_MISMATCH/);
    assert.equal(f.store.readReceipt("first", invalid.commandId), undefined);
    assert.deepEqual(f.read(), before);
  }
  for (const source of [{ id: card.item.id }, { id: card.item.id, position: [0.5, 0.5] }]) {
    await assert.rejects(f.run(draw({ ...line, source })), /NATIVE_MISMATCH/);
    assert.deepEqual(f.read(), before);
  }
  for (const kind of ["shape", "connector"]) {
    await assert.rejects(f.run(draw({ ...line, id: card.item.id, type: kind, xywh: "[4,8,21,47]" })), /NATIVE_MISMATCH/);
    assert.deepEqual(f.read(), before);
  }
  const stale = f.command("card.delete", { id: card.id, expected: card.versions, followers: [] });
  const create = draw(line);
  let checks = 0;
  await assert.rejects(f.store.execute(create, { id: f.actor.id, validate() {
    if (++checks === 2) throw new Error("DENIED");
  } }), /DENIED/);
  assert.deepEqual(f.read(), before);
  assert.equal(f.store.readReceipt("first", create.commandId), undefined);
  const receipt = await f.run(create);
  assert.deepEqual(await f.run(create), receipt);
  await assert.rejects(f.run({ ...create, drawings: [{ id: line.id, value: null }] }), /IDEMPOTENCY/);
  const free = { ...line, id: "free", index: "a3", source: { position: [12, 18] }, target: { position: [78, 18] } };
  const vertical = { ...free, id: "vertical", index: "a4", target: { position: [12, 56] } };
  await f.run(draw(free));
  await f.run(draw(vertical));
  const original = f.read(), linked = original.drawings.find(d => d.id === line.id);
  assert.equal(linked.kind, "connector");
  assert.ok(!("item" in linked));
  assert.deepEqual(linked.native, line);
  f.inspect(db => assert.deepEqual(db.prepare("SELECT value FROM mapping_connectors WHERE project_id=? ORDER BY id")
    .pluck().all("first").map(raw => JSON.parse(raw)), original.drawings.filter(d => d.kind === "connector")));
  const base = { id: card.id, expected: card.versions, followers: [] };
  const connectors = [{ id: line.id, versionId: linked.versionId }];
  for (const pending of [stale, f.command("card.delete", { ...base, connectors: [] }),
    f.command("card.delete", { ...base, connectors: [{ id: line.id, versionId: "old" }] })]) {
    await assert.rejects(f.run(pending), /FOLLOWERS_CHANGED/);
    assert.deepEqual(f.read(), original);
    assert.equal(f.store.readReceipt("first", pending.commandId), undefined);
  }
  const remove = f.command("card.delete", { ...base, connectors });
  const deleted = await f.run(remove);
  assert.deepEqual(await f.run(remove), deleted);
  await assert.rejects(f.run({ ...remove, connectors: [] }), /IDEMPOTENCY/);
  const removed = f.read();
  assert.deepEqual(removed.drawings, original.drawings.filter(d => d.id !== line.id));
  f.reopen();
  assert.equal(f.store.admission, "verified");
  assert.deepEqual(f.read(), removed);
  await f.history("undo");
  const restored = f.read();
  assert.equal(restored.cards[0].item.id, card.item.id);
  assert.deepEqual(restored.drawings.map(d => d.native), original.drawings.map(d => d.native));
  f.close();
  const proof = join(f.profile, "Workspace Verified.json");
  const marker = JSON.parse(readFileSync(proof, "utf8"));
  assert.equal(marker[0], "forkwise.w3.verified.4");
  marker[0] = "forkwise.w3.verified.3";
  writeFileSync(proof, JSON.stringify(marker));
  f.reopen();
  assert.equal(f.store.admission, "full");
  assert.deepEqual(f.read(), restored);
  assert.deepEqual(f.store.readVersion("first", "connector", line.id, linked.versionId).native, line);
  assert.equal(f.store.readDocument("first", "canvas", original.canvas.seq).digest, original.canvas.digest);
  await f.history("redo");
  assert.deepEqual(f.read().drawings, removed.drawings);
  f.reopen();
  assert.equal(f.store.admission, "verified");
  for (const id of [line.id, card.item.id]) {
    for (const value of [{ ...free, id }, { id, type: "shape", index: "a5", xywh: "[4,8,21,47]" }]) {
      const reuse = draw(value);
      await assert.rejects(f.run(reuse), /IDENTITY_USED/);
      assert.equal(f.store.readReceipt("first", reuse.commandId), undefined);
    }
  }
  f.reopen();
  assert.deepEqual(f.read().drawings, removed.drawings);
  assert.deepEqual(f.read("second"), other);
});

test("关联线在删除排队期间改绑或修改样式时，原卡删除不得携带新版本", async t => {
  const f = fixture(t);
  await f.create();
  const card = f.card();
  const draw = async value => {
    const { canvas } = f.read();
    await f.run(f.command("canvas.draw", { previous: canvas.digest,
      update: drawingUpdate(canvas.state, value), drawings: [{ id: value.id, value }] }));
  };
  const free = { id: "line", type: "connector", mode: 0, index: "a2",
    source: { position: [10, 20] }, target: { position: [200, 20] } };
  await draw(free);
  const linked = { ...free, source: { id: card.item.id, position: [1, 0.5] } };
  const base = { id: card.id, expected: card.versions, followers: [] };
  for (const next of [linked, { ...linked, strokeWidth: 8 }]) {
    const prior = f.read().drawings[0];
    const pending = f.command("card.delete", { ...base, connectors: prior.native.source.id
      ? [{ id: prior.id, versionId: prior.versionId }] : [] });
    await draw(next);
    const current = f.read();
    await assert.rejects(f.run(pending), /FOLLOWERS_CHANGED/);
    assert.equal(f.store.readReceipt("first", pending.commandId), undefined);
    assert.deepEqual(f.read(), current);
  }
});

test("荧光笔按笔迹保存、撤销、重做和重开，拒绝不完整或非数值的点", async t => {
  const f = fixture(t);
  await f.create();
  const first = f.read();
  const draw = points => {
    const value = { id: "mark", type: "highlighter", index: "a1", xywh: "[1,2,80,55]", points };
    return f.command("canvas.draw", { previous: first.canvas.digest,
      update: drawingUpdate(first.canvas.state, value), drawings: [{ id: value.id, value }] });
  };
  for (const points of [[], [[1]], [[1, 2], [3, "4"]]]) {
    const invalid = draw(points);
    await assert.rejects(f.run(invalid), /NATIVE_MISMATCH/);
    assert.equal(f.store.readReceipt("first", invalid.commandId), undefined);
    assert.deepEqual(f.read(), first);
  }
  const valid = draw([[1, 2], [80, 55]]);
  await f.run(valid);
  const [stroke] = f.read().drawings;
  assert.equal(stroke.kind, "stroke");
  assert.deepEqual(stroke.native, valid.drawings[0].value);
  await f.history("undo");
  assert.deepEqual(f.read().drawings, []);
  await f.history("redo");
  f.reopen();
  const [restored] = f.read().drawings;
  assert.equal(restored.kind, "stroke");
  assert.deepEqual(restored.native, stroke.native);
});

test("原生绘图在写锁内撤权后可用原号重试，切换同序号画布不串写", async t => {
  const f = fixture(t);
  await f.create();
  const first = f.read();
  const value = { id: "drawing", type: "shape", index: "a1", xywh: "[1,2,80,55]" };
  const update = drawingUpdate(first.canvas.state, value);
  const draw = f.command("canvas.draw", { previous: first.canvas.digest, update, drawings: [{ id: value.id, value }] });
  let checks = 0;
  await assert.rejects(f.store.execute(draw, { id: f.actor.id, validate() {
    if (++checks === 2) throw new Error("DENIED");
  } }), /DENIED/);
  assert.deepEqual(f.read(), first);
  assert.equal(f.store.readReceipt("first", draw.commandId), undefined);
  const receipt = await f.run(draw);
  assert.deepEqual(await f.run(draw), receipt);
  const drawn = f.read();
  assert.equal(drawn.canvas.seq, first.canvas.seq + 1);
  assert.deepEqual(drawn.drawings[0].native, value);
  await f.run(f.command("project.create", { name: "另一研究" }, "second"));
  await f.run(f.command("card.create", { id: "two", x: 0, y: 0, group: "two" }, "second"));
  await f.run(f.command("card.move", { id: "two", expected: f.read("second").cards[0].item.versionId,
    x: 1, y: 2, followers: [] }, "second"));
  const second = f.read("second");
  assert.equal(second.canvas.seq, drawn.canvas.seq);
  await f.history("undo");
  assert.deepEqual(f.read().drawings, []);
  await f.history("redo");
  const restored = f.read();
  assert.deepEqual(restored.drawings[0].native, value);
  f.close();
  writeFileSync(join(f.profile, "Workspace Verified.json"), "[]");
  f.reopen();
  assert.equal(f.store.admission, "full");
  assert.deepEqual(f.read(), restored);
  assert.deepEqual(f.read("second"), second);
  assert.equal(f.store.readDocument("first", "canvas", drawn.canvas.seq).digest, drawn.canvas.digest);
});

test("外部同长修改原件时快开失效，拒绝且不改字节", async t => {
  const f = fixture(t);
  await f.create();
  await f.run(edit(f, "照片", true));
  f.close();
  f.inspect(db => {
    const raw = db.prepare("SELECT value FROM mapping_assets").pluck().get();
    const data = JSON.parse(raw);
    data.base64 = "A" + data.base64.slice(1);
    db.prepare("UPDATE mapping_assets SET value=?").run(JSON.stringify(data));
  });
  const path = join(f.profile, "Workspace/workspace.sqlite");
  const bad = readFileSync(path);
  assert.throws(() => openWorkspace(f.profile), /MEDIA_CORRUPT/);
  assert.deepEqual(readFileSync(path), bad);
});

for (const moves of [1, 13, 29, 38]) {
  test(`附着批注移动 ${moves} 次再撤完重做建卡，快开、完整准入和各版原生字节一致`, async t => {
    const f = fixture(t);
    await f.create();
    const versions = [f.store.readDocument("first", "canvas")];
    await f.run(f.command("annotation.add", { id: "note", target: "one", expected: f.card().item.versionId }));
    versions.push(f.store.readDocument("first", "canvas"));
    for (let i = 0; i < moves; i++) {
      const note = f.read().drawings[0];
      await f.run(f.command("card.move", { id: "one", expected: f.card().item.versionId, x: 200 + i, y: 400 + i,
        followers: [{ id: note.id, pose: note.item.versionId, attachment: note.attachment.versionId }] }));
      versions.push(f.store.readDocument("first", "canvas"));
    }
    for (let i = 0; i < moves + 2; i++) {
      await f.history("undo");
      versions.push(f.store.readDocument("first", "canvas"));
    }
    assert.equal(f.read().cards.length, 0);
    await f.history("redo");
    versions.push(f.store.readDocument("first", "canvas"));
    const final = f.read();
    assert.equal(final.canvas.seq, moves * 2 + 6);
    f.reopen();
    assert.equal(f.store.admission, "verified");
    assert.deepEqual(f.read(), final);
    for (const row of versions) assert.deepEqual(f.store.readDocument("first", "canvas", row.seq), row);
    f.close();
    writeFileSync(join(f.profile, "Workspace Verified.json"), "[]");
    f.reopen();
    assert.equal(f.store.admission, "full");
    assert.deepEqual(f.read(), final);
    if (moves === 1) {
      // 末版伪造状态摘要，连同该行的链摘要一起更新，仍须由实际回放拒绝。
      f.close();
      f.inspect(db => {
        const row = db.prepare("SELECT * FROM fw_native WHERE doc='canvas' AND seq=8").get();
        const invalid = "0".repeat(64);
        const digest = createHash("sha256").update(JSON.stringify([
          row.project, row.doc, row.seq, row.cmd, row.prev, invalid, row.update_bytes.length,
        ])).update(row.update_bytes).digest("hex");
        db.prepare("UPDATE fw_native SET state_digest=?,digest=? WHERE doc='canvas' AND seq=8").run(invalid, digest);
      });
      assert.throws(() => openWorkspace(f.profile), /原生版本链不完整/);
    }
  });
}

test("关闭后重开复核助读点，外部更改旧原生行不因末版可读而放行", async t => {
  const f = fixture(t);
  await f.create();
  const versions = [f.store.readDocument("first", "canvas")];
  for (let i = 0; i < 34; i++) {
    await f.run(f.command("card.move", { id: "one", expected: f.card().item.versionId, x: i, y: i + 10, followers: [] }));
    versions.push(f.store.readDocument("first", "canvas"));
  }
  f.reopen();
  assert.equal(f.store.admission, "verified");
  assert.equal(f.inspect(db => db.prepare("SELECT seq FROM fw_snapshot WHERE doc='canvas'").pluck().get()), 32);
  for (const row of versions) assert.deepEqual(f.store.readDocument("first", "canvas", row.seq), row);
  const owner = f.store.ownerSession();
  const second = f.store.ownerSession();
  owner.validate("first");
  owner.close();
  second.validate("first");
  second.close();
  f.reopen();
  assert.equal(f.store.admission, "verified");
  f.close();
  writeFileSync(join(f.profile, "Workspace Verified.json"), "[]");
  const full = openWorkspace(f.profile);
  assert.equal(full.admission, "full");
  full.close();
  f.inspect(db => db.prepare("UPDATE fw_native SET state_digest=lower(hex(zeroblob(32))) WHERE doc='canvas' AND seq=2").run());
  assert.throws(() => openWorkspace(f.profile), /原生版本链/);
});

test("跨研究同号块不得借用，已按本研究完整五元组登记的合法同号可以续写", async t => {
  const f = fixture(t);
  await f.create();
  await f.run(f.command("project.create", { name: "同名研究" }, "second"));
  await f.run(f.command("card.create", { id: "two", group: "other", x: 0, y: 0 }, "second"));
  const key = f.body().blocks[0].id;
  const input = edit(f, "独立内容", false, key);
  await assert.rejects(f.run(input), /身份归属冲突/);
  assert.equal(f.store.readReceipt("second", input.commandId), undefined);
  // 用同一独立连接模拟已经从历史中重建的两项合法登记。只登记一种仍须拒绝。
  const grant = kind => f.inspect(db => db.prepare("INSERT INTO fw_owners VALUES(?,?,?,?,?)")
    .run(kind, key, "body:two", key, "second"));
  grant("block");
  await assert.rejects(f.run(input), /身份归属冲突/);
  grant("inline");
  await f.run(input);
  await f.run(edit(f, "仅在第二个研究更新", false, key));
  f.reopen();
  assert.equal(f.store.admission, "full");
  assert.equal(f.body().blocks[0].text, "");
  assert.equal(f.store.read({ type: "body", projectId: "second", id: "two", activation: f.store.activation },
    f.actor).blocks[0].text, "仅在第二个研究更新");
});

test("长中文和表情允许在字节中间分片，原文与各版摘要不变", async t => {
  const f = fixture(t);
  await f.create();
  const text = "合成研究📌".repeat(1400);
  const receipt = await f.run(edit(f, text));
  const version = receipt.versions.body;
  const value = f.store.readVersion("first", "body", "body:one", version);
  const bytes = Buffer.from(JSON.stringify(value));
  const split = bytes.indexOf(Buffer.from("📌")) + 2;
  // 替换一份合成数据配方，逻辑记录不变。DDL 的不可变触发器在同一事务中复原。
  f.inspect(db => db.transaction(() => {
    const trigger = db.prepare("SELECT sql FROM sqlite_schema WHERE name='mapping_versions_no_update'").pluck().get();
    db.exec("DROP TRIGGER mapping_versions_no_update");
    const parts = [bytes.subarray(0, split), bytes.subarray(split)].map(buf => {
      const k = createHash("sha256").update(buf).digest("hex");
      db.prepare("INSERT INTO fw_part VALUES(?,?,?,'plain',?,NULL,0)").run("first", k, buf.length, buf);
      return { k };
    });
    const sha = createHash("sha256").update(JSON.stringify(["first", bytes.length])).update(bytes).digest("hex");
    db.prepare("UPDATE mapping_versions SET value=? WHERE version_id=?")
      .run(Buffer.from(JSON.stringify({ v: 1, a: parts, sha })), version);
    db.exec(trigger);
  })());
  f.reopen();
  assert.equal(f.store.admission, "full");
  assert.deepEqual(f.store.readVersion("first", "body", "body:one", version), value);
  assert.equal(f.body().blocks[0].text, text);
});

for (const afterCommit of [false, true]) {
  test(afterCommit ? "真实 COMMIT 返回、回执返回前强杀写端" : "真实两份原生文档插入之间强杀写端", async t => {
    const f = fixture(t);
    await f.create();
    await f.run(f.command("annotation.add", { id: "note", target: "one", expected: f.card().item.versionId }));
    const before = f.read(), empty = f.body();
    const cmd = edit(f, "事务内中断和恢复", true);
    f.close();
    // 仅在独立测试写端观察随包 SQLite 真实语句返回点。生产服务和提交路径没有测试开关。
    const writer = spawnSync(join(app, "node"), ["-e", `
      const assert = require("node:assert/strict");
      const fs = require("node:fs");
      const { join } = require("node:path");
      const Database = require("better-sqlite3");
      const { app, profile, cmd, afterCommit } = JSON.parse(fs.readFileSync(0, "utf8"));
      const binding = { nativeBinding: join(app, "better_sqlite3.node") };
      const store = require(join(app, "workspace.cjs")).openWorkspace(profile);
      const probe = new Database(":memory:", binding);
      const statements = Object.getPrototypeOf(probe.prepare("SELECT 1"));
      probe.close();
      const run = statements.run;
      const docs = [];
      statements.run = function(...args) {
        const result = run.apply(this, args);
        if (this.source.startsWith("INSERT INTO fw_native ") && args[3] === cmd.commandId) docs.push(args[1]);
        if (afterCommit ? this.source === "COMMIT" && docs.length === 2 : docs.length === 1) {
          const writer = this.database;
          assert.equal(writer.inTransaction, !afterCommit);
          const reader = new Database(join(profile, "Workspace/workspace.sqlite"), { ...binding, readonly: true });
          const counts = db => [
            db.prepare("SELECT revision FROM mapping_projects").pluck().get(),
            db.prepare("SELECT count(*) FROM fw_native WHERE cmd=?").pluck().get(cmd.commandId),
            db.prepare("SELECT count(*) FROM mapping_receipts WHERE command_id=?").pluck().get(cmd.commandId),
            db.prepare("SELECT count(*) FROM mapping_media_tickets").pluck().get(),
            db.prepare("SELECT count(*) FROM mapping_assets").pluck().get(),
          ];
          fs.writeSync(1, JSON.stringify({ transaction: writer.inTransaction, docs,
            own: counts(writer), visible: counts(reader) }));
          process.kill(process.pid, "SIGKILL");
        }
        return result;
      };
      store.execute(cmd, { id:"local", validate(){} }).then(() => { throw new Error("未捕获中断点"); });
    `], { input: JSON.stringify({ app, profile: f.profile, cmd, afterCommit }), encoding: "utf8", timeout: 20_000 });
    assert.equal(writer.signal, "SIGKILL", writer.stderr);
    const trace = JSON.parse(writer.stdout);
    console.log("随包写端中断", { pid: writer.pid, ...trace });
    assert.deepEqual(trace, {
      transaction: !afterCommit, docs: afterCommit ? ["body:one", "canvas"] : ["body:one"],
      own: [4, afterCommit ? 2 : 1, 1, 1, 1], visible: afterCommit ? [4, 2, 1, 1, 1] : [3, 0, 0, 0, 0],
    });
    f.reopen();
    assert.equal(f.store.admission, "full");
    const prior = f.store.readReceipt("first", cmd.commandId);
    if (!afterCommit) {
      assert.equal(prior, undefined);
      assert.deepEqual(f.read(), before);
      assert.deepEqual(f.body(), empty);
      f.inspect(db => {
        for (const table of ["mapping_media_tickets", "mapping_assets", "fw_pending"])
          assert.equal(db.prepare("SELECT count(*) FROM " + table).pluck().get(), 0);
      });
    } else {
      assert.equal(prior.receipt.revision, 4);
      assert.deepEqual(f.body().blocks, cmd.blocks);
    }
    const receipt = await f.run(cmd);
    if (prior) assert.deepEqual(receipt, prior.receipt);
    assert.equal(receipt.revision, 4);
    f.reopen();
    assert.deepEqual(await f.run(cmd), receipt);
    await assert.rejects(f.run({ ...cmd, update: cmd.update + "A" }), { message: "IDEMPOTENCY_MISMATCH" });
    assert.equal(f.read().project.revision, 4);
    assert.deepEqual(f.body().blocks, cmd.blocks);
    assert.equal(f.read().drawings[0].item.pose.y, before.drawings[0].item.pose.y + 54);
  });
}

test("预览独立于研究回执与历史，缺缩略图只补图，失效任务不能越过清理、撤权和删卡", async t => {
  const f = fixture(t);
  await f.create();
  const scope = { projectId: "first", activation: f.store.activation };
  const read = () => f.store.read({ type: "previews", ...scope, ids: ["one"] }, f.actor);
  assert.equal(read().items[0].status, "empty");
  await f.run(edit(f, "正文", true));
  const scene = f.read();
  const target = { ...scope, id: "one", version: f.card().body.versionId };
  const put = () => ({ type: "preview.put", ...target, epoch: read().epoch, preview: { truncated: false, snapshot: {
    type: "slice", workspaceId: "first", pageId: "body:one", content: [
      { type: "block", id: "image", flavour: "affine:image", props: { sourceId: "png", caption: "图注" }, children: [] },
    ],
  } } });
  const write = input => f.store.cache(input, f.actor);
  const first = put();
  assert.equal(read().items[0].status, "waiting");
  assert.ok((await write(first)).bytes > 0);
  assert.equal(read().items[0].status, "ready");
  assert.deepEqual(read().items[0].thumbnails, {});
  const png = await write({ type: "preview.thumbnail", ...target, asset: "png", epoch: first.epoch });
  assert.ok(png.startsWith("iVBOR"));
  assert.equal(read().items[0].thumbnails.png, png);
  assert.deepEqual(f.read(), scene);
  f.reopen();
  assert.equal(read().items[0].thumbnails.png, png);
  await assert.rejects(write(first), /EXPIRED/);
  const clear = put();
  assert.deepEqual(await write({ type: "preview.clear", activation: scope.activation, confirmed: true }), { bytes: 0, failed: false });
  await assert.rejects(write(clear), /EXPIRED/);
  assert.equal(read().items[0].status, "waiting");
  const deny = put();
  await write(deny);
  f.projects.delete("first");
  assert.throws(read, /DENIED/);
  f.projects.add("first");
  assert.equal(read().items[0].status, "waiting");
  await assert.rejects(write(deny), /EXPIRED/);
  const pending = put();
  await f.run(f.command("card.delete", { id: "one", expected: f.card().versions, followers: [] }));
  await assert.rejects(write(pending), /EXPIRED/);
  await f.history("undo");
  assert.equal(read().items[0].status, "waiting");
  await assert.rejects(write(pending), /EXPIRED/);
});

test("关闭预览不补建，调宽沿用同一正文片段，撤销重开不改正文", async t => {
  const f = fixture(t);
  await f.create();
  await f.run(edit(f, "−12.50%"));
  const scope = { projectId: "first", activation: f.store.activation };
  const read = () => f.store.read({ type: "previews", ...scope, ids: ["one"] }, f.actor);
  const target = { ...scope, id: "one", version: f.card().body.versionId, epoch: read().epoch };
  const body = f.body();
  await f.store.cache({ ...target, type: "preview.put", preview: { snapshot: { type: "slice", workspaceId: "first",
    pageId: "body:one", content: [{ id: body.blocks[0].id, type: "block", flavour: "affine:paragraph",
      props: { text: { delta: [{ insert: "−12.50%" }] } }, children: [] }] }, truncated: false } }, f.actor);
  const hit = read().items[0];
  for (const width of [150, 450, 280]) {
    await f.run(f.command("card.move", { id: "one", expected: f.card().item.versionId, x: 4, y: 6, followers: [],
      size: { width, height: 200 } }));
    assert.deepEqual(read().items[0], hit);
  }
  await f.run(f.command("card.preview", { id: "one", expected: null, pose: f.card().item.versionId, enabled: false, followers: [] }));
  assert.equal(read().items[0].status, "off");
  assert.throws(() => f.store.read({ ...target, type: "preview.body" }, f.actor), /EXPIRED/);
  f.reopen();
  assert.equal(read().items[0].status, "off");
  await f.history("undo");
  assert.deepEqual(read().items[0], hit);
  assert.deepEqual(f.body(), body);
});

test("多卡标签整组删除、失效条件、缩回与撤销逐卡保序，随动批注和原生画布一起恢复", async t => {
  const f = fixture(t);
  await f.create();
  const run = (type, payload, expected) => f.run(f.command(type, { payload, expected,
    ...(type !== "tag.update" && { revision: f.read().project.revision }) }));
  await f.run(f.command("card.create", { id: "two", x: 50, y: 80, group: "g2" }));
  await f.run(f.command("annotation.add", { id: "arrow", target: "one", expected: f.card().item.versionId }));
  const top = f.read().drawings[0].item.pose.y;
  await run("tag.create", { id: "tagA", name: "GPU", cardId: "one" }, { cardTags: null });
  assert.equal(f.card().item.pose.height, 78);
  assert.equal(f.read().drawings[0].item.pose.y, top + 13);
  await run("tag.create", { id: "tagB", name: "半导体" }, null);
  await run("tag.create", { id: "other", name: "gpu", cardId: "two" }, { cardTags: null });
  assert.equal(f.read().tags.length, 2);
  const order = (idx, ...tagIds) => {
    const card = f.read().cards[idx];
    return run("card.tags", { id: card.id, tagIds }, card.cardTags.versionId);
  };
  const remove = () => f.command("tag.delete", { revision: f.read().project.revision, payload: { id: "tagA" }, expected: { tag: f.read().tags[0].versionId,
    cardTags: Object.fromEntries(f.read().cards.map(c => [c.id, c.cardTags.versionId])) } });
  const stale = remove();
  await order(1, "tagB", "tagA");
  await assert.rejects(f.run(stale), /TAG_SCOPE_CHANGED/);
  await run("tag.update", { id: "tagA", name: "加速卡", color: "#dce8dd" }, f.read().tags[0].versionId);
  const earlier = f.read();
  await f.run(remove());
  assert.equal(f.read().drawings[0].item.pose.y, top);
  assert.deepEqual(f.read().cards.map(c => c.cardTags.tagIds), [[], ["tagB"]]);
  const result = await f.store.read({ type: "search", text: "", tagIds: ["tagA"], projectId: "first", activation: f.store.activation }, f.actor);
  assert.equal(result.state, "invalid_tags");
  f.reopen();
  await f.history("undo");
  assert.equal(f.read().tags[0].name, "加速卡");
  assert.equal(f.read().tags[0].color, "#dce8dd");
  assert.deepEqual(f.read().cards.map(c => c.cardTags.tagIds), [["tagA"], ["tagB", "tagA"]]);
  assert.deepEqual(f.read().drawings[0].item.pose, earlier.drawings[0].item.pose);
  await f.history("redo");
  f.close();
  f.inspect(db => db.pragma("user_version=3"));
  f.reopen();
  assert.equal(f.store.admission, "full");
  assert.equal(f.read().tags[0].deleted, true);
});

test("窄屏摘要保留首个命中的原文和有限的同行字素，即使正文带图或换行", async t => {
  const f = fixture(t);
  await f.create();
  const long = "LONG".repeat(40);
  const source = "前言" + "观察".repeat(365) + "尾段繁體供應鏈 ALPHA\n\n\t  return BETA\n" +
    "Ｗ".repeat(40) + " GAMMA\n" + "e\u0301".repeat(15) + " " + long + "。下文";
  await f.run(edit(f, source, true));
  for (const [text, original] of [["供应链 alpha", "供應鏈"], ["beta", "BETA"], ["gamma", "GAMMA"], [long, long]]) {
    const result = await f.store.read({ type: "search", projectId: "first", activation: f.store.activation, text, tagIds: [] }, f.actor);
    const { offset, summary, bodyHits, more, imageCount } = result.results[0];
    const first = bodyHits[0];
    assert.equal(imageCount, 1);
    assert.equal(summary, source.slice(offset, offset + summary.length));
    assert.equal(summary.slice(first.start - offset, first.end - offset), original);
    assert.equal(more, offset + summary.length < source.length);
    const before = source.slice(offset, first.start);
    assert.doesNotMatch(before, /[\n\t]|^\p{M}/u);
    const count = [...new Intl.Segmenter().segment(before)].length;
    assert.ok(count > 0 && count <= 8, text + " " + count);
  }
});

test("全文检索保留尾段原文和跨字段命中，整组历史清理独立于项目撤销、回执和重启", async t => {
  const f = fixture(t);
  await f.create();
  const scope = { projectId: "first", activation: f.store.activation };
  await f.run(f.command("card.title", { id: "one", title: "多頭 GPU", group: "g", expected: f.card().versionId }));
  await f.run(edit(f, "正文".repeat(1100) + "平倉 NVIDIA"));
  const query = text => f.store.read({ type: "search", ...scope, text, tagIds: [] }, f.actor);
  const scene = f.read();
  for (const text of ["多头 平仓", "多头平仓", 'GPU "平仓"', "gpu nvidia", "多頭 平倉"]) {
    const result = await query(text);
    assert.equal(result.results.length, 1, text);
    const row = result.results[0];
    assert.ok(row.offset > 2000 && row.summary.includes("平倉 NVIDIA"));
    assert.equal(row.bodyHits[0].blockId, f.body().blocks[0].id);
    assert.ok(!("segments" in row));
  }
  assert.equal((await query('"多头平仓"')).results.length, 0);
  const state = () => f.store.read({ type: "search.state", ...scope }, f.actor);
  const record = (text, intent = "exit") => f.command("search.record", { expected: state().versionId, payload: { query: { text, tagIds: [] }, intent } });
  const first = record("多头 GPU", "open");
  const receipt = await f.run(first);
  await f.run(record("多頭 gpu"));
  assert.equal(state().history.length, 1);
  assert.equal(state().history[0].query.text, "多頭 gpu");
  const clear = f.command("search.clear", { expected: state().versionId, payload: { query: state().current } });
  const cleared = await f.run(clear);
  await assert.rejects(f.run({ ...clear, expected: state().versionId, commandId: randomUUID() }), /NO_CHANGE/);
  assert.deepEqual(await f.run(clear), cleared);
  assert.equal(state().removed.id, clear.commandId);
  await f.run(record("多头 GPU"));
  assert.equal(state().history.length, 0);
  assert.deepEqual(f.read(), scene);
  f.reopen();
  assert.deepEqual(await f.run(first), receipt);
  await assert.rejects(f.run({ ...first, type: "search.save", payload: { query: state().current } }), /IDEMPOTENCY/);
  await f.run(f.command("search.restore", { expected: state().versionId, payload: { undoId: clear.commandId } }));
  assert.equal(state().history.length, 1);
  f.close();
  f.inspect(db => db.pragma("user_version=3"));
  f.reopen();
  assert.equal(f.store.admission, "full");
  assert.deepEqual(f.read(), scene);
  assert.equal(state().history.length, 1);
});

test("确认删除标签后移动卡片会令旧确认失效，交错撤销不复活旧关联版本", async t => {
  const f = fixture(t);
  await f.create();
  const revision = () => f.read().project.revision;
  await f.run(f.command("tag.create", { revision: revision(), expected: { cardTags: null },
    payload: { id: "chip", name: "GPU", cardId: "one" } }));
  const first = f.card().cardTags.versionId;
  const stale = f.command("tag.delete", { revision: revision(), expected: { tag: f.read().tags[0].versionId, cardTags: { one: first } },
    payload: { id: "chip" } });
  await f.run(f.command("card.move", { id: "one", x: 200, y: 300, expected: f.card().item.versionId, followers: [] }));
  await assert.rejects(f.run(stale), /TAG_SCOPE_CHANGED/);
  await f.run({ ...stale, commandId: randomUUID(), revision: revision() });
  await f.history("undo");
  const fresh = f.card().cardTags.versionId;
  assert.notEqual(first, fresh);
  await f.history("undo");
  assert.equal(f.card().cardTags.versionId, fresh);
  await f.history("redo");
  assert.equal(f.card().cardTags.versionId, fresh);
  f.reopen();
  assert.equal(f.card().cardTags.versionId, fresh);
});

test("重启后直接删除卡片，不等首次预览读取就清掉片段和独占图", async t => {
  const f = fixture(t);
  await f.create();
  await f.run(edit(f, "预览", true));
  const scope = { projectId: "first", activation: f.store.activation };
  const { epoch } = f.store.read({ type: "previews", ...scope, ids: ["one"] }, f.actor);
  const target = { ...scope, id: "one", version: f.card().body.versionId, epoch };
  await f.store.cache({ type: "preview.put", ...target, preview: { truncated: false, snapshot: {
    type: "slice", workspaceId: "first", pageId: "body:one", content: [
      { type: "block", id: "image", flavour: "affine:image", props: { sourceId: "png", caption: "图注" }, children: [] },
    ],
  } } }, f.actor);
  await f.store.cache({ type: "preview.thumbnail", ...target, asset: "png" }, f.actor);
  const count = () => {
    const db = new Database(join(f.profile, "Canvas Previews/previews.sqlite"), {
      readonly: true, fileMustExist: true, nativeBinding: join(app, "better_sqlite3.node"),
    });
    try { return db.prepare("SELECT (SELECT count(*) FROM slices), (SELECT count(*) FROM thumbnails)").raw().get(); }
    finally { db.close(); }
  };
  assert.deepEqual(count(), [1, 1]);
  f.reopen();
  await f.run(f.command("card.delete", { id: "one", expected: f.card().versions, followers: [] }));
  assert.deepEqual(count(), [0, 0]);
});

test("删卡后的合批旧请求仍返回另一张卡的命中或待补片段", async t => {
  const f = fixture(t);
  await f.create();
  await f.run(edit(f, "继续可用"));
  const scope = { projectId: "first", activation: f.store.activation };
  const read = () => f.store.read({ type: "previews", ...scope, ids: ["two", "one"] }, f.actor);
  const remove = async () => {
    await f.run(f.command("card.create", { id: "two", x: 400, y: 0, group: "other" }));
    const card = f.read().cards[1];
    assert.equal(read().items.length, 2);
    await f.run(f.command("card.delete", { id: card.id, expected: card.versions, followers: [] }));
  };
  await remove();
  assert.throws(() => f.store.read({ type: "previews", ...scope, ids: ["two"] }, f.actor), /DELETED/);
  const batch = read();
  assert.deepEqual(batch.items.map(i => [i.id, i.status]), [["one", "waiting"]]);
  await f.store.cache({ type: "preview.put", ...scope, id: "one", version: f.card().body.versionId, epoch: batch.epoch,
    preview: { truncated: false, snapshot: { type: "slice", workspaceId: "first", pageId: "body:one", content: [
      { type: "block", id: "p", flavour: "affine:paragraph", props: { text: "继续可用" }, children: [] },
    ] } } }, f.actor);
  await f.history("undo");
  assert.equal(read().items.length, 2);
  await f.history("redo");
  assert.deepEqual(read().items.map(i => [i.id, i.status]), [["one", "ready"]]);
});

test("历史清理保护只由对应的恢复解除，恢复 B 后退出不补回先删的 A", async t => {
  const f = fixture(t);
  await f.create();
  const scope = { projectId: "first", activation: f.store.activation };
  const state = () => f.store.read({ type: "search.state", ...scope }, f.actor);
  const run = (type, payload) => f.run(f.command(type, { expected: state().versionId, payload }));
  const record = text => run("search.record", { query: { text, tagIds: [] }, intent: "exit" });
  await record("B");
  await record("A");
  const { current: query, history: [a, b] } = state();
  await run("search.delete", { query, id: a.id });
  const deleted = await run("search.delete", { query, id: b.id });
  await run("search.restore", { undoId: deleted.commandId });
  assert.equal(state().blockedIdentity, a.id);
  await record("A");
  assert.deepEqual(state().history, [b]);
  f.reopen();
  assert.deepEqual(state().history, [b]);
  assert.equal(state().blockedIdentity, a.id);
  await run("search.record", { query, intent: "open" });
  assert.deepEqual(state().history.map(item => item.id), [a.id, b.id]);
});

test("调宽只改位置版本，撤销正文后再撤销调宽仍保留现行正文与关联", async t => {
  const f = fixture(t);
  await f.create();
  await f.run(edit(f, "原文含 .item、引号与换行\n原文"));
  await f.run(f.command("tag.create", { payload: { id: "tagA", name: "GPU", cardId: "one" },
    expected: { cardTags: null }, revision: f.read().project.revision }));
  const original = f.card();
  for (const width of [150, 450]) {
    const previous = f.card();
    const move = f.command("card.move", { id: "one", expected: previous.item.versionId, x: 40, y: 30,
      followers: [], size: { width, height: 200 } });
    const receipt = await f.run(move);
    assert.deepEqual(receipt.versions, { ...previous.versions, pose: f.card().item.versionId });
    assert.deepEqual(await f.run(move), receipt);
    assert.deepEqual(f.store.readVersion("first", "pose", original.item.id, receipt.versions.pose), f.card().item);
  }
  const wide = f.read();
  f.reopen();
  assert.equal(f.store.admission, "verified");
  assert.deepEqual(f.read(), wide);
  await f.run(edit(f, "改稿"));
  await f.history("undo");
  const restored = f.body();
  assert.notEqual(restored.version, original.body.versionId);
  const current = f.card().versions;
  const receipt = await f.history("undo");
  assert.deepEqual(receipt.versions, { ...current, pose: f.card().item.versionId });
  assert.equal(f.card().item.pose.width, 150);
  assert.deepEqual(f.body(), restored);
  f.close();
  const file = join(f.profile, "Workspace Verified.json");
  const marker = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(marker[0], "forkwise.w3.verified.4");
  marker[0] = "forkwise.w3.verified.2";
  writeFileSync(file, JSON.stringify(marker));
  f.reopen();
  assert.equal(f.store.admission, "full");
  assert.deepEqual(f.body(), restored);
  await f.history("redo");
  assert.equal(f.card().item.pose.width, 450);
  assert.deepEqual(f.body(), restored);
  await f.history("redo");
  assert.equal(f.body().blocks[0].text, "改稿");
});

test("几何提交在锁内拒绝另一连接未换版本的正文修改，原件、目录与回执不前进", async t => {
  const f = fixture(t);
  await f.create();
  const before = f.read();
  const move = f.command("card.move", { id: "one", expected: f.card().item.versionId, x: 9, y: 10, followers: [] });
  const external = f.inspect(db => db.prepare(`UPDATE mapping_cards SET value=json_set(value,'$.body.blocks[0].text','外部修改')
    WHERE id='one' RETURNING value`).pluck().get());
  assert.equal(JSON.parse(external).body.blocks[0].text, "外部修改");
  await assert.rejects(f.run(move), /CONFLICT/);
  assert.deepEqual(f.read(), before);
  f.inspect(db => {
    assert.equal(db.prepare("SELECT value FROM mapping_cards WHERE id='one'").pluck().get(), external);
    assert.equal(db.prepare("SELECT count(*) FROM mapping_receipts WHERE command_id=?").pluck().get(move.commandId), 0);
  });
});

test("多字节标题与正文内存在完全相同的嵌套 item，移动只替换顶层并能重演", async t => {
  const f = fixture(t);
  await f.create();
  await f.run(f.command("card.title", { id: "one", expected: f.card().versionId, group: "title", title: "甲🧭\n乙" }));
  await f.run(edit(f, "先有预览，保持高度"));
  const original = f.card().item;
  await f.run(edit(f, "前缀🎯与中文", false, undefined, { item: original }));
  const body = f.body();
  const raw = () => f.inspect(db => db.prepare("SELECT value FROM mapping_cards WHERE id='one'").pluck().get());
  const before = raw();
  const token = '"item":' + JSON.stringify(original);
  assert.equal(before.split(token).length, 3);
  f.reopen();
  assert.equal(f.store.admission, "verified");
  await f.run(f.command("card.move", { id: "one", expected: original.versionId, x: 12345.75, y: -33, followers: [] }));
  const after = f.card().item;
  assert.equal(raw(), before.slice(0, before.lastIndexOf(token)) + '"item":' + JSON.stringify(after) +
    before.slice(before.lastIndexOf(token) + token.length));
  assert.deepEqual(f.body(), body);
  f.close();
  writeFileSync(join(f.profile, "Workspace Verified.json"), "[]");
  f.reopen();
  assert.equal(f.store.admission, "full");
  assert.deepEqual(f.card().item, after);
  await f.history("undo");
  assert.deepEqual(f.card().item.pose, original.pose);
  assert.deepEqual(f.body(), body);
});

test("只调宽按新标题和标签增高，保留手调下限，撤销重做与再调宽不改正文", async t => {
  const f = fixture(t);
  await f.create();
  await f.run(f.command("card.title", { id: "one", expected: f.card().versionId, group: "title", title: "甲".repeat(12) }));
  await f.run(f.command("tag.create", { payload: { id: "tagA", name: "GPU", cardId: "one" },
    expected: { cardTags: null }, revision: f.read().project.revision }));
  const move = size => f.run(f.command("card.move", { id: "one", expected: f.card().item.versionId,
    x: 4, y: 6, followers: [], size }));
  await move({ width: 300, height: 78 });
  const body = f.body();
  const original = f.card();
  const narrow = { width: 150, height: 102, layout: { titleHeight: 76, widthOnly: true } };
  await assert.rejects(move({ ...narrow, height: 78 }), /INVALID_SIZE/);
  await move(narrow);
  assert.deepEqual(f.card().item.heightPolicy, { manualHeight: 78, necessaryHeight: 102 });
  assert.deepEqual(f.card().item.pose, { x: 4, y: 6, width: 150, height: 102 });
  await f.history("undo");
  assert.deepEqual(f.card().item.pose, original.item.pose);
  await f.history("redo");
  assert.equal(f.card().item.pose.height, 102);
  f.reopen();
  await move({ width: 300, height: 78, layout: { titleHeight: 52, widthOnly: true } });
  assert.deepEqual(f.card().item.pose, original.item.pose);
  assert.deepEqual(f.body(), body);
});

for (const [rule, value, cut] of [[4, "30 m²", "30 m"], [5, "1\u202f200 万元", "1"], [6, "1\u202f234,56 €", "1\u202f234"]]) {
  test("同版正文的旧规则片段失效，按需重建后可复用 " + rule, async t => {
    const prefix = "甲".repeat(600 - cut.length);
    const f = fixture(t);
    await f.create();
    await f.run(edit(f, prefix + value));
    const scope = { projectId: "first", activation: f.store.activation };
    const read = () => f.store.read({ type: "previews", ...scope, ids: ["one"] }, f.actor);
    const body = f.body();
    const put = () => f.store.cache({ type: "preview.put", ...scope, id: "one", version: body.version, epoch: read().epoch,
      preview: { truncated: true, snapshot: { type: "slice", workspaceId: "first", pageId: "body:one", content: [
        { type: "block", id: body.blocks[0].id, flavour: "affine:paragraph", props: { text: prefix }, children: [] },
      ] } } }, f.actor);
    await put();
    f.close();
    const db = new Database(join(f.profile, "Canvas Previews/previews.sqlite"), {
      fileMustExist: true, nativeBinding: join(app, "better_sqlite3.node"),
    });
    try {
      const { project, doc, version, payload } = db.prepare("SELECT * FROM slices").get();
      const old = JSON.parse(payload);
      old.snapshot.content[0].props.text += cut;
      const text = JSON.stringify(old);
      const checksum = createHash("sha256").update(JSON.stringify([rule, project, doc, version, text])).digest("hex");
      db.prepare("UPDATE slices SET payload=?,checksum=?").run(text, checksum);
    } finally { db.close(); }
    f.reopen();
    assert.equal(read().items[0].status, "waiting");
    await put();
    f.reopen();
    assert.equal(read().items[0].status, "ready");
    assert.deepEqual(f.body(), body);
  });
}
