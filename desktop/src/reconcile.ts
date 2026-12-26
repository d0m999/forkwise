import assert from "node:assert/strict";
import type Database from "better-sqlite3";
import type { Card, Change, Receipt } from "../../backend/src/mapping/contracts";
import { decode, hash } from "./history-codec";
import { replay } from "./native-chain";
import { checkDocuments, owners, records } from "./records";

type Stored = string | Buffer;

// 准入时在同一只读视图对账。fw_mark 是本地行清单，不是外部真实性凭据。
export function reconcile(db: Database.Database) {
  assert.equal(db.pragma("integrity_check", { simple: true }), "ok");
  assert.equal(db.prepare("PRAGMA foreign_key_check").get(), undefined);
  assert.equal(db.prepare("SELECT 1 FROM fw_pending LIMIT 1").get(), undefined, "归属登记未完成");
  const get = db.prepare("SELECT v FROM fw_mark WHERE p=? AND t=? AND k=?").pluck();
  let count = 0;
  function verify(project: string, type: string, keys: (string | number)[], ...data: string[]) {
    const digest = hash(JSON.stringify([project, ...keys, ...data]));
    assert.equal(get.get(project, type, JSON.stringify(keys)), digest, "记录摘要不符");
    count++;
    return digest;
  }
  const reader = records(db);
  const known = new Set<string>();
  const retained = new Map<string, string>();
  const versions = db.prepare<[], [string, string, string, string, Stored]>("SELECT * FROM mapping_versions").raw();
  for (const [p, domain, id, version, raw] of versions.iterate()) {
    const text = decode(db, p, raw);
    verify(p, "versions", [domain, id, version], text);
    const value = JSON.parse(text);
    if (domain === "body" || domain === "pose") {
      retained.set(JSON.stringify([p, domain, id, version]), hash(text));
      assert.equal(value.id, id);
      assert.equal(value.versionId, version);
      if (domain === "body") for (const entry of owners(value)) known.add(JSON.stringify([...entry, p]));
    }
  }
  for (const row of db.prepare("SELECT * FROM fw_owners").raw().iterate()) {
    assert.ok(known.delete(JSON.stringify(row)), "归属索引与版本不符");
  }
  assert.equal(known.size, 0, "缺少归属索引");

  const commands = new Map<string, { cmd: string; docs: Set<string> }>();
  const latestCards = new Map<string, Card>();
  const latestProjects = new Map<string, { name: string; versionId: string }>();
  const nativeEntry = db.prepare<[string, string, string], [string, Buffer]>(
    "SELECT prev,update_bytes FROM fw_native WHERE project=? AND doc=? AND cmd=?").raw();
  let boundCount = 0;
  const receipts = db.prepare<[], [string, string, string, Stored, Stored]>("SELECT * FROM mapping_receipts").raw();
  for (const [p, cmd, actor, rawRequest, rawReceipt] of receipts.iterate()) {
    const request = decode(db, p, rawRequest);
    const text = decode(db, p, rawReceipt);
    verify(p, "receipts", [cmd], actor, request, text);
    const receipt: Receipt = JSON.parse(text);
    assert.equal(receipt.projectId, p);
    assert.equal(receipt.commandId, cmd);
    const key = JSON.stringify([p, receipt.revision]);
    assert.ok(!commands.has(key), "同一修订有多份变更回执");
    const [, bound] = JSON.parse(request) as [string, string[][]];
    const names = new Set<string>();
    commands.set(key, { cmd, docs: names });
    assert.ok(bound.length, "原生命令集合为空");
    for (const [doc, prev, digest] of bound) {
      assert.ok(doc && !names.has(doc), "原生命令关联重复");
      names.add(doc);
      const entry = nativeEntry.get(p, doc, cmd);
      assert.ok(entry && entry[0] === prev && hash(entry[1]) === digest, "原生命令参数不符");
      boundCount++;
    }
  }
  assert.equal(db.prepare("SELECT count(*) FROM fw_native").pluck().get(), boundCount, "原生命令集合不完整");
  const changes = db.prepare<[], [string, number, Stored]>("SELECT * FROM mapping_changes ORDER BY project_id,revision").raw();
  for (const [p, revision, raw] of changes.iterate()) {
    const text = decode(db, p, raw);
    verify(p, "changes", [revision], text);
    const change: Change = JSON.parse(text);
    const saved = reader.readReceipt(p, change.commandId);
    const key = JSON.stringify([p, revision]);
    const command = commands.get(key);
    assert.ok(command && command.cmd === change.commandId, "修订关联的命令不符");
    checkDocuments(change, command.docs);
    commands.delete(key);
    assert.ok(change.after);
    if ("body" in change.after) {
      // 每张卡从空前态起连续演进，历史引用须能回到已对账的不可变版本。
      const card = change.after;
      const cardKey = JSON.stringify([p, card.id]);
      assert.deepEqual(change.before, latestCards.get(cardKey) ?? null, "卡片前后版本不连续");
      for (const [domain, value] of [["body", card.body], ["pose", card.item]] as const) {
        const reference = JSON.stringify([p, domain, value.id, value.versionId]);
        assert.equal(retained.get(reference), hash(JSON.stringify(value)), "缺少或不匹配的历史版本");
      }
      latestCards.set(cardKey, card);
    } else {
      assert.equal(change.after.id, p);
      assert.equal(change.after.revision, revision);
      latestProjects.set(p, change.after);
    }
    assert.equal(change.projectId, p);
    assert.equal(change.revision, revision);
    assert.equal(saved?.receipt.revision, revision);
    assert.equal(saved?.actor, change.actor.id);
    assert.deepEqual(saved?.receipt.changedIds, change.changedIds);
  }

  assert.equal(commands.size, 0, "回执缺少对应修订");
  const docs = db.prepare<[], [string, string]>("SELECT DISTINCT project,doc FROM fw_native").raw();
  for (const [p, doc] of docs.iterate()) {
    if (doc !== "canvas") {
      assert.ok(db.prepare("SELECT 1 FROM mapping_cards WHERE project_id=? AND id=?").get(p, doc.slice(5)), "正文缺少卡片");
    }
    replay(db, p, doc);
  }
  const native = db.prepare<[], [string, string, number, string, string]>("SELECT project,doc,seq,cmd,digest FROM fw_native").raw();
  for (const [p, doc, seq, cmd, digest] of native.iterate()) {
    const receipt = get.get(p, "receipts", JSON.stringify([cmd]));
    assert.equal(typeof receipt, "string");
    verify(p, "native", [doc, seq], cmd, digest, receipt as string);
  }
  assert.equal(db.prepare("SELECT count(*) FROM fw_mark").pluck().get(), count, "记录清单未闭合");
  const snapshots = db.prepare<[], [Buffer, string, string, string]>(`SELECT s.bytes,s.digest,n.digest,n.state_digest
    FROM fw_snapshot s JOIN fw_native n USING(project,doc,seq)`).raw();
  for (const [state, digest, target, expected] of snapshots.iterate()) {
    assert.equal(digest, target);
    assert.equal(hash(state), expected);
  }
  const first = db.prepare("SELECT 1 FROM fw_native WHERE project=? AND doc=? AND seq=1");
  const projects = db.prepare<[], [string, number, string, string]>("SELECT id, revision, name, version_id FROM mapping_projects").raw();
  for (const [p, revision, name, version] of projects.iterate()) {
    assert.equal(latestProjects.get(p)?.name, name);
    assert.equal(latestProjects.get(p)?.versionId, version);
    assert.ok(first.get(p, "canvas"), "缺少画布");
    const range = db.prepare("SELECT count(*),min(revision),max(revision) FROM mapping_changes WHERE project_id=?").raw().get(p);
    assert.deepEqual(range, [revision, 1, revision], "修订不连续");
    const history = reader.readHistory(p);
    assert.ok(history && Array.isArray(history.undo) && Array.isArray(history.redo), "缺少历史");
  }
  const cards = db.prepare<[], [string, string, string]>("SELECT project_id,id,value FROM mapping_cards").raw();
  for (const [p, id, raw] of cards.iterate()) {
    const card: Card = JSON.parse(raw);
    assert.equal(card.id, id);
    const key = JSON.stringify([p, id]);
    assert.deepEqual(latestCards.get(key), card, "当前卡片与末次变更不符");
    latestCards.delete(key);
    assert.ok(db.prepare("SELECT 1 FROM mapping_card_ids WHERE project_id=? AND id=?").get(p, id), "卡片身份缺失");
    assert.ok(first.get(p, "body:" + id), "缺少正文");
  }
  assert.equal(latestCards.size, 0, "变更缺少当前卡片");
}
