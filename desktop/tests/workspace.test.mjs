import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync,
  symlinkSync, writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import Database from "better-sqlite3";

const app = resolve("dist/Forkwise.app/Contents/Resources/app");
const serviceNode = join(app, "node");
const library = join(app, "workspace.cjs");
const { openWorkspace } = createRequire(import.meta.url)(library);
const long = '观察“需求”\n\\回升"'.repeat(1100);
// 在子进程生成原生样本，避免在打包服务中加载第二份 Yjs。
const [canvas, addCard, move, body, delta, state] = JSON.parse(execFileSync(serviceNode, ["--input-type=module", "-e", `
  import * as Y from "yjs";
  const canvas = new Y.Doc(), body = new Y.Doc();
  canvas.getMap("items").set("settings", 1);
  const blank = Y.encodeStateAsUpdate(canvas);
  const before = Y.encodeStateVector(canvas);
  canvas.getMap("items").set("card", 5);
  const create = Y.encodeStateAsUpdate(canvas, before);
  const placed = Y.encodeStateVector(canvas);
  canvas.getMap("items").set("card", 15);
  const text = body.getText("body");
  text.insert(0, ${JSON.stringify(long)});
  const initial = Y.encodeStateAsUpdate(body);
  const vector = Y.encodeStateVector(body);
  text.insert(text.length, "。");
  console.log(JSON.stringify([blank, create, Y.encodeStateAsUpdate(canvas, placed), initial, Y.encodeStateAsUpdate(body, vector),
    Y.encodeStateAsUpdate(body)].map(data => Buffer.from(data).toString("base64"))));
`], { encoding: "utf8" })).map(value => Buffer.from(value, "base64"));

function setup(t) {
  const profile = mkdtempSync(join(tmpdir(), "fw-w3-"));
  t.after(() => rmSync(profile, { recursive: true, force: true }));
  const root = join(profile, "Workspace");
  const file = join(root, "workspace.sqlite");
  return { profile, root, file };
}

function inspect(file, fn) {
  const db = new Database(file, { fileMustExist: true });
  try { return fn(db); } finally { db.close(); }
}

function writeSet(revision, previous = "") {
  const project = { id: "p", name: "合成研究", versionId: "v1", revision };
  const receipt = { commandId: "cmd" + revision, projectId: "p", revision, changedIds: [revision === 1 ? "p" : "c"] };
  const card = n => ({
    id: "c", title: "观察需求", versionId: "title1",
    body: { id: "b", versionId: "b" + n, blocks: [{ id: "block", type: "paragraph", inlineId: "text", text: n === 2 ? long : long + "。" }] },
    item: { id: "i", versionId: "i1", pose: { x: 5, y: 6, width: 260, height: 160 } },
  });
  const change = { ...receipt, actor: { id: "local", type: "human" }, writtenAt: "2026-12-26T00:00:00Z",
    before: revision > 2 ? card(revision - 1) : null, after: revision === 1 ? project : card(revision) };
  return { project, receipt, change, request: JSON.stringify({ revision, text: revision === 1 ? null : long }),
    history: { undo: revision === 1 ? [] : [change], redo: [] },
    updates: [{ doc: revision === 1 ? "canvas" : "body:c", bytes: [null, canvas, body, delta][revision], previous }] };
}

function createCard(store) {
  const second = writeSet(2);
  assert.throws(() => store.commit(second), /画布项缺少/);
  second.updates.push({ doc: "canvas", bytes: addCard, previous: store.readDocument("p", "canvas").digest });
  store.commit(second);
}

function fill(profile) {
  const store = openWorkspace(profile);
  try {
    store.commit(writeSet(1));
    createCard(store);
    const next = writeSet(3, store.readDocument("p", "body:c").digest);
    store.commit(next);
    const fourth = writeSet(4);
    fourth.change.after = structuredClone(fourth.change.before);
    fourth.change.after.item.pose.x = 15;
    fourth.change.after.item.versionId = "i2";
    fourth.updates = [{ doc: "canvas", bytes: move, previous: store.readDocument("p", "canvas").digest }];
    store.commit(fourth);
    return next;
  } finally { store.close(); }
}

function entries(root) {
  return readdirSync(root).sort().map(name => {
    const file = join(root, name);
    const st = lstatSync(file);
    return [name, st.ino, st.mode, st.nlink, st.isSymbolicLink() ? readlinkSync(file) :
      createHash("sha256").update(readFileSync(file)).digest("hex")];
  });
}

for (const size of [8 * 1024 * 1024, 8 * 1024 * 1024 + 1, 24 * 1024 * 1024]) {
  test(`回执中含引号、转义和表情的单个 JSON 字符串为 ${size} 字节，完整重开不丢字节`, t => {
    const { profile, file } = setup(t);
    const set = writeSet(1);
    const head = '观察📌"\\\n\\\\';
    const request = JSON.stringify({ title: head, data: "" });
    const padding = size - Buffer.byteLength(JSON.stringify(request));
    set.request = JSON.stringify({ title: head, data: "A".repeat(padding) });
    const original = JSON.stringify(set.request);
    assert.equal(Buffer.byteLength(original), size);
    const store = openWorkspace(profile);
    try { store.commit(set); } finally { store.close(); }
    inspect(file, db => {
      const parts = db.prepare("SELECT k,n FROM fw_part WHERE p='p'").all();
      assert.deepEqual(parts, size > 8 * 1024 * 1024 ? [] : [{ k: createHash("sha256").update(original).digest("hex"), n: size }]);
    });
    writeFileSync(join(profile, "Workspace Verified.json"), "[]");
    const restored = openWorkspace(profile);
    try {
      assert.equal(restored.admission, "full");
      assert.equal(JSON.parse(restored.readReceipt("p", "cmd1").request)[0], set.request);
      assert.deepEqual(restored.commit(set), set.receipt);
    } finally { restored.close(); }
  });
}

test("W3 真实事务、不可变正文、原生增量、配方与回执重开", t => {
  const { profile, file } = setup(t);
  const store = openWorkspace(profile);
  let next;
  try {
    assert.throws(() => openWorkspace(profile), /locked/);
    store.commit(writeSet(1));
    assert.throws(() => store.commit(writeSet(3)), /缺少前序/);
    createCard(store);
    const initial = store.readDocument("p", "body:c");
    next = writeSet(3, initial.digest);
    const bad = structuredClone(next);
    bad.change.changedIds = [];
    assert.throws(() => store.commit(bad), /不一致/);
    const wrong = structuredClone(next);
    wrong.updates = [{ doc: "canvas", previous: store.readDocument("p", "canvas").digest, bytes: canvas }];
    assert.throws(() => store.commit(wrong), /正文缺少/);
    const stolen = structuredClone(next);
    stolen.change.after.body.id = "other";
    assert.throws(() => store.commit(stolen), /身份不能更换/);
    const laterFailure = { ...next, updates: [...next.updates, { doc: "body:other", previous: "", bytes: body }] };
    assert.throws(() => store.commit(laterFailure), /不属于/);
    const projectOnly = structuredClone(next);
    projectOnly.change.after = projectOnly.project;
    projectOnly.updates.push({ doc: "canvas", previous: store.readDocument("p", "canvas").digest, bytes: canvas });
    assert.throws(() => store.commit(projectOnly), /不属于/);
    const moved = structuredClone(next);
    moved.change.after.body = moved.change.before.body;
    moved.change.after.item.versionId = "i2";
    moved.change.after.item.pose.x += 10;
    moved.updates.push({ doc: "canvas", previous: store.readDocument("p", "canvas").digest, bytes: canvas });
    assert.throws(() => store.commit(moved), /不属于/);
    // 第二条写入在首条原生记录落库后遇到同一文档的旧基版，必须回滚此前全部写入。
    assert.throws(() => store.commit({ ...next, updates: [...next.updates, ...next.updates] }), /原生基版/);
    assert.equal(store.readReceipt("p", "cmd3"), undefined);
    assert.equal(store.readVersion("p", "body", "b", "b3"), undefined);
    assert.deepEqual(store.readDocument("p", "body:c"), initial);
    assert.deepEqual(store.commit(next), next.receipt);
  } finally { store.close(); }
  inspect(file, db => {
    assert.equal(db.pragma("journal_mode", { simple: true }), "wal");
    assert.equal(db.pragma("application_id", { simple: true }), 1179472720);
    assert.equal(db.pragma("user_version", { simple: true }), 3);
    assert.equal(db.prepare("SELECT count(*) FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'").pluck().get(), 56);
    assert.equal(db.prepare("SELECT count(*) FROM fw_native").pluck().get(), 4);
    assert.equal(db.prepare("SELECT count(*) FROM fw_owners").pluck().get(), 2);
    assert.equal(db.prepare("SELECT count(*) FROM fw_pending").pluck().get(), 0);
    assert.equal(db.prepare("SELECT typeof(value) FROM mapping_history").pluck().get(), "blob");
    assert.ok(db.prepare("SELECT 1 FROM fw_part WHERE code='zstd'").get());
    assert.throws(() => db.exec("UPDATE mapping_versions SET value='{}'"), /Immutable version/);
  });
  const reopened = openWorkspace(profile);
  try {
    assert.deepEqual(reopened.commit(next), next.receipt);
    assert.throws(() => reopened.commit({ ...next, updates: [{ ...next.updates[0], bytes: body }] }), /参数不符/);
    assert.equal(reopened.readReceipt("p", "cmd3").receipt.revision, 3);
    assert.equal(reopened.readReceipt("other", "cmd3"), undefined);
    assert.equal(reopened.readVersion("p", "body", "b", "b2").blocks[0].text, long);
    assert.deepEqual(reopened.readHistory("p"), next.history);
    assert.ok(state.equals(reopened.readDocument("p", "body:c").state));
  } finally { reopened.close(); }
});

for (const [label, sql, expected] of [
  ["旧库", "PRAGMA user_version=1"], ["错误库头", "PRAGMA application_id=0"],
  ["缺表", "DROP TABLE fw_anchor"], ["缺索引", "DROP INDEX mapping_organize_card"],
  ["缺触发器", "DROP TRIGGER mapping_versions_no_update"], ["非预期表", "CREATE TABLE extra(x)"],
  ["未完成归属", "INSERT INTO fw_pending VALUES('p','b','b3')"],
  ["错外键", "UPDATE fw_native SET cmd='alien' WHERE doc='canvas' AND seq=1"],
  ...[["旧正文", "body", "b", "b2"], ["旧位置", "pose", "i", "i1"]].map(([label, domain, id, version]) =>
    [label + "和对应版本标记同时缺失", db => {
      const trigger = db.prepare("SELECT sql FROM sqlite_schema WHERE name='mapping_versions_no_delete'").pluck().get();
      db.exec("DROP TRIGGER mapping_versions_no_delete");
      db.prepare("DELETE FROM mapping_versions WHERE domain=? AND id=? AND version_id=?").run(domain, id, version);
      db.prepare("DELETE FROM fw_mark WHERE t='versions' AND k=json_array(?,?,?)").run(domain, id, version);
      db.exec(trigger);
    }, /缺少或不匹配的历史版本/]),
  ["变更清单一致但卡片前态断开", db => {
    const change = writeSet(3).change;
    const text = JSON.stringify({ ...change, before: { ...change.before, title: "不同的前态" } });
    const digest = createHash("sha256").update(JSON.stringify(["p", 3, text])).digest("hex");
    db.prepare("UPDATE mapping_changes SET receipt=? WHERE revision=3").run(text);
    db.prepare("UPDATE fw_mark SET v=? WHERE t='changes' AND k='[3]'").run(digest);
  }, /卡片前后版本不连续/],
  ["末次原生版本及标记缺失", "DELETE FROM fw_native WHERE cmd='cmd3';DELETE FROM fw_mark WHERE t='native' AND k=json_array('body:c',2)"],
  ["缺卡片身份", "DELETE FROM mapping_card_ids"],
  ["项目名与历史不符", "UPDATE mapping_projects SET name='错误'"],
  ["卡片回到历史版", db => db.prepare("UPDATE mapping_cards SET value=?").run(JSON.stringify(writeSet(2).change.after))],
  ["缺修订", "DELETE FROM mapping_changes WHERE revision=2"],
  ["缺当前卡片", "DELETE FROM mapping_cards"], ["缺版本清单", "DELETE FROM fw_mark WHERE t='versions'"],
  ["缺前序", "DELETE FROM fw_native WHERE doc='body:c' AND seq=1"],
  ["错误原生摘要", "UPDATE fw_native SET state_digest=hex(zeroblob(32)) WHERE seq=2"],
  ["错误历史片段", "UPDATE fw_part SET data=zeroblob(8)"],
]) test("只读拒绝并保留全部文件 · " + label, t => {
  const { profile, root, file } = setup(t);
  fill(profile);
  inspect(file, db => typeof sql === "function" ? sql(db) : db.exec("PRAGMA foreign_keys=OFF;" + sql));
  const before = entries(root);
  assert.throws(() => openWorkspace(profile), expected);
  assert.deepEqual(entries(root), before);
});

test("既有空文件、待启用标记、链接和错误 WAL 不触发建表或修复", t => {
  for (const kind of ["empty", "stage", "link", "hardlink", "wal", "shm"]) {
    const { profile, root, file } = setup(t);
    if (kind === "empty") {
      mkdirSync(root, { mode: 0o700 });
      writeFileSync(file, "", { mode: 0o600 });
    } else {
      fill(profile);
      if (kind === "stage") writeFileSync(join(root, "active.json"), '{"phase":"pending"}');
      if (kind === "link") symlinkSync(file, file + "-wal");
      if (kind === "hardlink") linkSync(file, join(profile, "other"));
      if (kind === "wal" || kind === "shm") writeFileSync(file + "-" + kind, "bad", { mode: 0o600 });
    }
    const before = entries(root);
    assert.throws(() => openWorkspace(profile));
    assert.deepEqual(entries(root), before);
  }
});

for (const corruption of ["正常", "头校验", "提交帧", "盐一", "盐二", "未提交尾帧", "旧轮次"]) test("随包 Node 异常退出后的 WAL · " + corruption, t => {
  const { profile, root, file } = setup(t);
  const result = spawnSync(serviceNode, ["-e", `
    const store = require(process.argv[1]).openWorkspace(process.argv[2]);
    const input = JSON.parse(process.argv[3]);
    input.updates[0].bytes = Buffer.from(input.updates[0].bytes.data);
    store.commit(input);
    if (process.argv[4] === "旧轮次") {
      const db = new (require("better-sqlite3"))(process.argv[2] + "/Workspace/workspace.sqlite", { fileMustExist: true });
      db.pragma("wal_checkpoint(RESTART)");
      db.exec("INSERT INTO workspace_guide VALUES(1, 'skipped')");
    }
    process.kill(process.pid, "SIGKILL");
  `, library, profile, JSON.stringify(writeSet(1)), corruption]);
  assert.equal(result.signal, "SIGKILL", String(result.stderr));
  const wal = file + "-wal";
  const bytes = readFileSync(wal);
  assert.ok(bytes.length > 32);
  const stride = bytes.readUInt32BE(8) + 24;
  if (corruption === "旧轮次") {
    assert.ok(bytes.length > 32 + stride);
    assert.notEqual(bytes.readUInt32BE(16), bytes.readUInt32BE(bytes.length - stride + 8));
  }
  const damage = { 头校验: 24, 提交帧: bytes.length - 1, 盐一: bytes.length - stride + 8, 盐二: bytes.length - stride + 12 };
  if (corruption in damage) {
    bytes[damage[corruption]] ^= 1;
    writeFileSync(wal, bytes);
    const before = entries(root);
    assert.throws(() => openWorkspace(profile), /WAL/);
    assert.deepEqual(entries(root), before);
    return;
  }
  if (corruption === "未提交尾帧") {
    const tail = Buffer.from(bytes.subarray(32, 56 + bytes.readUInt32BE(8)));
    tail.writeUInt32BE(0, 4);
    writeFileSync(wal, Buffer.concat([bytes, tail]));
  }
  const store = openWorkspace(profile);
  try { assert.equal(store.readReceipt("p", "cmd1").receipt.revision, 1); }
  finally { store.close(); }
});

test("在可信目录回收上次未清理的检查文件，遇到符号链接保留原状", t => {
  const { profile, file } = setup(t);
  fill(profile);
  const stage = join(profile, "Workspace Admission");
  const name = "a".repeat(32) + ".sqlite";
  writeFileSync(join(stage, name), "stale", { mode: 0o600 });
  openWorkspace(profile).close();
  assert.deepEqual(readdirSync(stage), []);
  symlinkSync(file, join(stage, name));
  const before = entries(stage);
  assert.throws(() => openWorkspace(profile), /未知检查文件/);
  assert.deepEqual(entries(stage), before);
});

test("低层 W3 旧 change 栈保留原件，画布不下发正文或覆盖旧栈", async t => {
  const { profile } = setup(t);
  fill(profile);
  const actor = { id: "local", validate() {} };
  for (const pass of ["full", "verified"]) {
    const store = openWorkspace(profile);
    try {
      assert.equal(store.admission, pass);
      const scope = { projectId: "p", activation: store.activation };
      const scene = store.read({ type: "project", ...scope }, actor);
      assert.equal(scene.legacyHistory, true);
      assert.deepEqual(scene.history, { undo: [], redo: [] });
      assert.ok(!JSON.stringify(scene).includes("观察“需求”"));
      const original = store.readHistory("p");
      assert.equal(original.undo[0].after.body.blocks[0].text, long + "。");
      await assert.rejects(store.execute({ ...scope, commandId: "refuse", type: "project.rename",
        expected: scene.project.versionId, name: "保留历史" }, actor), /LEGACY_HISTORY/);
      assert.deepEqual(store.readHistory("p"), original);
      store.ownerSession().close();
    } finally { store.close(); }
  }
});

test("低层首版空栈在完整准入和快开均保持只读", async t => {
  const { profile } = setup(t);
  const first = openWorkspace(profile);
  first.commit(writeSet(1));
  first.close();
  for (const mode of ["full", "verified"]) {
    const store = openWorkspace(profile);
    const actor = store.ownerSession();
    try {
      assert.equal(store.admission, mode);
      const scope = { projectId: "p", activation: store.activation };
      assert.equal(store.read({ type: "project", ...scope }, actor).legacyHistory, true);
      await assert.rejects(store.execute({ ...scope, type: "project.rename", expected: "v1", name: "不改", commandId: "check" }, actor),
        /LEGACY_HISTORY/);
    } finally { actor.close(); store.close(); }
  }
});

test("授权项目的卡片目录只展示附件名称和关联版本，不传原文件身份或正文", t => {
  const { profile } = setup(t);
  const store = openWorkspace(profile);
  try {
    store.commit(writeSet(1));
    const set = writeSet(2);
    set.change.after.attachments = { id: "files", versionId: "fv", items: [{ id: "attachment", assetId: "original", name: "年报.pdf" }] };
    set.updates.push({ doc: "canvas", bytes: addCard, previous: store.readDocument("p", "canvas").digest });
    store.commit(set);
    const request = { type: "project", projectId: "p", activation: store.activation };
    assert.throws(() => store.read(request, { id: "guest", validate() { throw new Error("DENIED"); } }), /DENIED/);
    const scene = store.read(request, { id: "owner", validate(project) { assert.equal(project, "p"); } });
    assert.deepEqual(scene.cards[0].attachments, { items: [{ name: "年报.pdf" }] });
    assert.equal(scene.cards[0].versions.attachments, "fv");
    assert.equal(scene.cards[0].body.blocks, undefined);
  } finally { store.close(); }
});
