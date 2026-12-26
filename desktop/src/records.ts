import { isDeepStrictEqual } from "node:util";
import type Database from "better-sqlite3";
import type { Card, Change, Project, Receipt } from "../../backend/src/mapping/contracts";
import { decode, hash, prepareRecord, storeRecord } from "./history-codec";
import { advance, nativeDigest, replay, type NativeInput } from "./native-chain";

// 仅接收后台已准备的 Mapping 结果。没有渲染器或 HTTP 写入口。
export interface WriteSet {
  project: Project;
  request: string;
  receipt: Receipt;
  change: Change;
  updates: NativeInput[];
  history: { undo: unknown[]; redo: unknown[] };
}
type Raw = string | Buffer;
type Version = Card["body"] | Card["item"];

export function owners(body: Card["body"]) {
  const entries: string[][] = [];
  for (const block of body.blocks) {
    entries.push(["block", block.id, body.id, block.id]);
    if (block.inlineId) entries.push(["inline", block.inlineId, body.id, block.id]);
  }
  return entries;
}

// 当前存储入口只接收单卡或项目变更。正文必须与本次变更归属一致。
export function checkDocuments(change: Change, docs: Set<string>) {
  const card = change.after && "body" in change.after ? change.after : undefined;
  const before = change.before && "body" in change.before ? change.before : undefined;
  if (!docs.has("canvas") && (!card || !isDeepStrictEqual(before?.item, card.item))) {
    throw new Error("画布项缺少对应的原生更新");
  }
  const bodyDoc = card && card.body.versionId !== before?.body.versionId ? "body:" + card.id : undefined;
  if (bodyDoc && !docs.has(bodyDoc)) throw new Error("正文缺少对应的原生更新");
  for (const doc of docs) {
    if (doc !== "canvas" && doc !== bodyDoc) throw new Error("文档不属于本次变更");
  }
}

export function records(db: Database.Database) {
  const heads = new Map<string, ReturnType<typeof replay>>();
  function head(project: string, doc: string) {
    const key = JSON.stringify([project, doc]);
    const cached = heads.get(key);
    if (cached) return cached;
    const loaded = replay(db, project, doc);
    if (loaded.seq) heads.set(key, loaded);
    return loaded;
  }

  function readVersion(project: string, domain: string, id: string, version: string) {
    const raw = db.prepare("SELECT value FROM mapping_versions WHERE project_id=? AND domain=? AND id=? AND version_id=?")
      .pluck().get(project, domain, id, version) as Raw | undefined;
    return raw === undefined ? undefined : JSON.parse(decode(db, project, raw)) as Version;
  }

  function readReceipt(project: string, cmd: string) {
    const row = db.prepare("SELECT actor_id,request,receipt FROM mapping_receipts WHERE project_id=? AND command_id=?")
      .get(project, cmd) as { actor_id: string; request: Raw; receipt: Raw } | undefined;
    if (!row) return;
    return { actor: row.actor_id, request: decode(db, project, row.request), receipt: JSON.parse(decode(db, project, row.receipt)) as Receipt };
  }

  function commit({ project, request, receipt, change, updates, history }: WriteSet) {
    const { id, revision } = project;
    const { commandId: cmd } = receipt;
    const actor = change.actor.id;
    const after = change.after;
    const card = after && "body" in after ? after : undefined;
    const bound = JSON.stringify([request, updates.map(u => [u.doc, u.previous, hash(u.bytes)])]);
    function prior() {
      const saved = readReceipt(id, cmd);
      if (saved && (saved.actor !== actor || saved.request !== bound)) throw new Error("命令参数不符");
      return saved?.receipt;
    }
    const previous = prior();
    if (previous) return previous;
    if (!cmd || !actor || !id || receipt.projectId !== id || change.projectId !== id || change.commandId !== cmd ||
        change.revision !== revision || receipt.revision !== revision || !after || !updates.length ||
        JSON.stringify(receipt.changedIds) !== JSON.stringify(change.changedIds) ||
        (!card && !isDeepStrictEqual(after, project))) throw new Error("写入对象不一致");
    checkDocuments(change, new Set(updates.map(u => u.doc)));
    const versions = card ? (["body", "pose"] as const).map(domain => {
      const value = domain === "body" ? card.body : card.item;
      const text = JSON.stringify(value);
      return { domain, value, text, record: prepareRecord(id, text) };
    }) : [];
    const receiptText = JSON.stringify(receipt);
    const changeText = JSON.stringify(change);
    const requestData = prepareRecord(id, bound);
    const response = prepareRecord(id, receiptText);
    const changeData = prepareRecord(id, changeText);
    const historyData = prepareRecord(id, JSON.stringify(history));
    const prepared = updates.map(update => {
      const base = head(id, update.doc);
      const state = advance(base, update);
      const seq = base.seq;
      const digest = hash(state);
      return { ...update, state, seq: seq + 1, stateDigest: digest,
        digest: nativeDigest(id, update.doc, seq + 1, cmd, update.previous, digest, update.bytes) };
    });

    const result = db.transaction(() => {
      const existing = prior();
      if (existing) return existing;
      const mark = (type: string, keys: (string | number)[], ...data: string[]) => {
        const value = hash(JSON.stringify([id, ...keys, ...data]));
        db.prepare("INSERT INTO fw_mark VALUES(?,?,?,?)").run(id, type, JSON.stringify(keys), value);
        return value;
      };
      if (revision === 1) {
        if (card || !updates.some(u => u.doc === "canvas")) throw new Error("新研究缺少画布");
        db.prepare("INSERT INTO mapping_projects VALUES(?,?,?,?)").run(id, project.name, project.versionId, revision);
      } else {
        const updated = card
          ? db.prepare("UPDATE mapping_projects SET revision=? WHERE id=? AND name=? AND version_id=? AND revision=?")
              .run(revision, id, project.name, project.versionId, revision - 1)
          : db.prepare("UPDATE mapping_projects SET name=?,version_id=?,revision=? WHERE id=? AND revision=?")
              .run(project.name, project.versionId, revision, id, revision - 1);
        if (!updated.changes) throw new Error("研究基版已变化");
      }

      if (card) {
        const current = db.prepare("SELECT value FROM mapping_cards WHERE id=? AND project_id=?").pluck().get(card.id, id);
        const before: Card | null = typeof current === "string" ? JSON.parse(current) : null;
        if (!isDeepStrictEqual(before, change.before)) throw new Error("卡片基版不符");
        if (before && (before.body.id !== card.body.id || before.item.id !== card.item.id)) throw new Error("卡片身份不能更换");
        if (!before && db.prepare(`SELECT 1 FROM mapping_versions WHERE project_id=? AND
          ((domain='body' AND id=?) OR (domain='pose' AND id=?))`).get(id, card.body.id, card.item.id)) {
          throw new Error("正文或画布项身份已使用");
        }
        const update = db.prepare("UPDATE mapping_cards SET value=? WHERE id=? AND project_id=?");
        if (!update.run(JSON.stringify(card), card.id, id).changes) {
          db.prepare("INSERT INTO mapping_card_ids VALUES(?,?)").run(card.id, id);
          db.prepare("INSERT INTO mapping_cards VALUES(?,?,?)").run(card.id, id, JSON.stringify(card));
        }
      }
      for (const { domain, value, text, record } of versions) {
        const old = readVersion(id, domain, value.id, value.versionId);
        if (old) {
          if (JSON.stringify(old) !== text) throw new Error("不可变版本冲突");
          continue;
        }
        db.prepare("INSERT INTO mapping_versions VALUES(?,?,?,?,?)")
          .run(id, domain, value.id, value.versionId, storeRecord(db, record));
        mark("versions", [domain, value.id, value.versionId], text);
        if ("blocks" in value) {
          for (const [kind, key, owner, block] of owners(value)) {
            const conflicts = db.prepare("SELECT 1 FROM fw_owners WHERE kind=? AND key=? AND (project<>? OR owner<>? OR block<>?)");
            if (conflicts.get(kind, key, id, owner, block)) throw new Error("正文身份归属冲突");
            db.prepare("INSERT OR IGNORE INTO fw_owners VALUES(?,?,?,?,?)").run(kind, key, owner, block, id);
          }
          db.prepare("DELETE FROM fw_pending WHERE project=? AND id=? AND version=?").run(id, value.id, value.versionId);
        }
      }
      db.prepare("INSERT INTO mapping_history VALUES(?,?) ON CONFLICT(project_id) DO UPDATE SET value=excluded.value")
        .run(id, storeRecord(db, historyData));
      db.prepare("INSERT INTO mapping_changes VALUES(?,?,?)").run(id, revision, storeRecord(db, changeData));
      mark("changes", [revision], changeText);
      db.prepare("INSERT INTO mapping_receipts VALUES(?,?,?,?,?)")
        .run(id, cmd, actor, storeRecord(db, requestData), storeRecord(db, response));
      const receiptDigest = mark("receipts", [cmd], actor, bound, receiptText);
      for (const u of prepared) {
        const prev = db.prepare("SELECT digest FROM fw_native WHERE project=? AND doc=? ORDER BY seq DESC LIMIT 1")
          .pluck().get(id, u.doc) ?? "";
        if (prev !== u.previous) throw new Error("原生基版已变化");
        db.prepare("INSERT INTO fw_native VALUES(?,?,?,?,?,?,?,?)")
          .run(id, u.doc, u.seq, cmd, u.previous, u.bytes, u.digest, u.stateDigest);
        mark("native", [u.doc, u.seq], cmd, u.digest, receiptDigest);
      }
      return receipt;
    }).immediate();
    if (result === receipt) {
      for (const { doc, seq, digest, state } of prepared) heads.set(JSON.stringify([id, doc]), { seq, digest, state });
    }
    return result;
  }

  return {
    commit, readVersion, readReceipt,
    readDocument(project: string, doc: string) {
      const value = head(project, doc);
      if (value.seq) return { ...value, state: value.state.slice() };
    },
    readHistory(project: string) {
      const raw = db.prepare("SELECT value FROM mapping_history WHERE project_id=?").pluck().get(project) as Raw | undefined;
      if (raw !== undefined) return JSON.parse(decode(db, project, raw)) as WriteSet["history"];
    },
  };
}
