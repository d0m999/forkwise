import { isDeepStrictEqual } from "node:util";
import type { CardDirectory } from "./card-directory";
import { initialChatLayout, type ChatLayout, type ChatLayoutPatch } from "../../backend/src/mapping/chat-layout";
import type { Command } from "./commands";
import { readSearchState, saveSearchState } from "../../backend/src/mapping/search-state";
import { readTags } from "../../backend/src/mapping/tags";
import type { VerifiedRows } from "./verified-rows";
import type Database from "better-sqlite3";
import type * as Y from "yjs";
import type { Card, Change, MediaAsset, Project, Receipt } from "../../backend/src/mapping/contracts";
import { decode, hash, prepareRecord, storeRecord } from "./history-codec";
import { advance, nativeDigest, readNative, type NativeInput } from "./native-chain";

import { cardIn, type DesktopChange } from "./actions";
import { writeObjects } from "./objects";

// 仅接收服务端 Mapping 已准备的结果。IPC 和 HTTP 都不接受此类型。
export interface WriteSet {
  project: Project;
  request: string;
  receipt: Receipt;
  change: Change | DesktopChange;
  assets?: MediaAsset[];
  authorize?: () => void;
  check?: () => void;
  updates: NativeInput[];
  history: { undo: unknown[]; redo: unknown[] };
}
type Raw = string | Buffer;
type Version = { id: string; versionId: string };

export function owners(body: Card["body"]) {
  const entries: string[][] = [];
  for (const block of body.blocks) {
    entries.push(["block", block.id, body.id, block.id]);
    if (block.inlineId) entries.push(["inline", block.inlineId, body.id, block.id]);
  }
  return entries;
}

// 标题独立于内容文档。只在正文、引用或几何实际变化时要求对应原生增量。
export function checkDocuments(change: Change | DesktopChange, docs: Set<string>, historical = false) {
  if ("desktop" in change) {
    const before = cardIn(change.before);
    const after = cardIn(change.after);
    // 旧 W3 会在仅预览下限改变时重复写入同一位置。新提交只允许真实几何变化。
    const pose = change.desktop.poseChange;
    if (pose && (change.before || change.after || change.tagChange || change.cardChanges || change.desktop.page ||
        !["card.move", "history.undo", "history.redo"].includes(change.desktop.type) ||
        pose.before.id !== pose.after.id || pose.before.createdOrder !== pose.after.createdOrder ||
        pose.before.versionId === pose.after.versionId || isDeepStrictEqual(pose.before.pose, pose.after.pose))) {
      throw new Error("NATIVE_MISMATCH");
    }
    const canvas = !!pose || change.desktop.type === "project.create" ||
      change.cardChanges?.some(pair => !isDeepStrictEqual(pair.before.item.pose, pair.after.item.pose)) || !isDeepStrictEqual(before?.item.pose, after?.item.pose) ||
      historical && !!change.desktop.canvas && !isDeepStrictEqual(before?.item.heightPolicy, after?.item.heightPolicy) ||
      change.desktop.drawings.some(pair => !isDeepStrictEqual(pair.before?.native, pair.after?.native));
    const body = !!after && before?.body.versionId !== after.body.versionId;
    if (canvas !== !!change.desktop.canvas || body !== !!change.desktop.page ||
        canvas !== docs.has("canvas") || (body && !docs.has(after!.body.id)) ||
        docs.size !== Number(canvas) + Number(body)) throw new Error("NATIVE_MISMATCH");
    return;
  }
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

export function changeAt(db: Database.Database, project: string, revision: number): DesktopChange {
  const row = db.prepare<[string, number], string | Buffer>("SELECT receipt FROM mapping_changes WHERE project_id=? AND revision=?")
    .pluck().get(project, revision);
  if (!row) throw new Error("HISTORY_MISSING");
  return JSON.parse(decode(db, project, row));
}

export function records(db: Database.Database, verified?: VerifiedRows, directory?: CardDirectory) {
  const heads = new Map<string, ReturnType<typeof readNative>>();
  // 只留最近一次已提交的画布。取走后无论编辑是否成功，都不能再借出该文档。
  let saved: { project: string; seq: number; digest: string; work: Y.Doc } | undefined;
  const canvas = {
    take(project: string, base?: { seq: number; digest: string }) {
      const previous = saved;
      saved = undefined;
      if (previous?.project === project && previous.seq === base?.seq && previous.digest === base.digest) {
        return previous.work;
      }
      previous?.work.destroy();
    },
    clear() {
      saved?.work.destroy();
      saved = undefined;
    },
  };
  function head(project: string, doc: string) {
    if (doc !== "canvas") return readNative(db, project, doc);
    const key = JSON.stringify([project, doc]);
    const cached = heads.get(key);
    if (cached) return cached;
    const loaded = readNative(db, project, doc);
    if (loaded.seq) heads.set(key, loaded);
    return loaded;
  }

  const publishSnapshot = db.prepare(`INSERT INTO fw_snapshot(project,doc,seq,digest,bytes)
    SELECT project,doc,seq,digest,? FROM fw_native WHERE project=? AND doc=? AND seq=? AND digest=?
      AND seq=(SELECT max(seq) FROM fw_native WHERE project=? AND doc=?)
    ON CONFLICT(project,doc) DO UPDATE SET seq=excluded.seq,digest=excluded.digest,bytes=excluded.bytes`);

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

  // 应用偏好不产生研究修订或撤销记录，仍与其他 W3 行一起核对并签认快开。
  const chatLayout = {
    read(): ChatLayout {
      const row = db.prepare<[], Omit<ChatLayout, "visible"> & { visible: number }>(
        "SELECT visible, mode, width FROM workspace_chat_layout WHERE slot=1").get();
      return row ? { ...row, visible: Boolean(row.visible) } : initialChatLayout;
    },
    save(patch: ChatLayoutPatch, authorize: () => void) {
      const batch = verified?.valid ? verified.batch() : undefined;
      db.transaction(() => {
        authorize();
        const previous = chatLayout.read();
        const row = [1, Number(patch.visible ?? previous.visible), patch.mode ?? previous.mode, patch.width ?? previous.width] as const;
        db.prepare(`INSERT INTO workspace_chat_layout VALUES(?,?,?,?)
          ON CONFLICT(slot) DO UPDATE SET visible=excluded.visible, mode=excluded.mode, width=excluded.width`).run(...row);
        batch?.put("workspace_chat_layout", ...row);
      }).immediate();
      batch?.publish();
    },
  };

  // 搜索状态有自己的 CAS 和回执链。不推进研究修订，不参与画布的四十步历史。
  function commitSearch(command: Extract<Command, { type: `search.${string}` }>, actor: string,
    authorize: () => void, prior: () => Receipt | null) {
    const { projectId, commandId } = command;
    const request = JSON.stringify([JSON.stringify(command), []]);
    const batch = verified?.valid ? verified.batch() : undefined;
    const receipt = db.transaction(() => {
      authorize();
      const existing = prior();
      if (existing) return existing;
      const revision = db.prepare<[string], number>("SELECT revision FROM mapping_projects WHERE id=?").pluck().get(projectId);
      if (!revision) throw new Error("DENIED");
      if (command.type === "search.clear") {
        const current = readSearchState(db, projectId);
        if (current.versionId === command.expected && !current.history.length) throw new Error("NO_CHANGE");
      }
      const previous = command.type === "search.restore" ? readSearchState(db, projectId) : undefined;
      const state = saveSearchState(db, command);
      // 恢复 B 时不能解除先前删除当前条件 A 的保护。只修正本次事务的当前态和新回执。
      if (previous?.blockedIdentity && !previous.removed?.entries.some(entry => entry.id === previous.blockedIdentity)) {
        state.blockedIdentity = previous.blockedIdentity;
        db.prepare("UPDATE mapping_search_state SET value=? WHERE project_id=?").run(JSON.stringify(state), projectId);
      }
      batch?.put("mapping_search_state", projectId, JSON.stringify(state));
      const result: Receipt = { projectId, commandId, revision, changedIds: [],
        searchState: { ...state, projectRevision: revision, tags: readTags(db, projectId) } };
      const response = JSON.stringify(result);
      const args = [projectId, commandId, actor, request, response] as const;
      db.prepare("INSERT INTO mapping_receipts VALUES(?,?,?,?,?)").run(...args);
      batch?.put("mapping_receipts", ...args);
      const mark = [projectId, "receipts", JSON.stringify([commandId]), hash(JSON.stringify(args))] as const;
      db.prepare("INSERT INTO fw_mark VALUES(?,?,?,?)").run(...mark);
      batch?.put("fw_mark", ...mark);
      return result;
    }).immediate();
    batch?.publish();
    return receipt;
  }

  function commit({ project, request, receipt, change, updates, history, authorize, check, assets = [] }: WriteSet) {
    const { id, revision } = project;
    const { commandId: cmd } = receipt;
    const actor = change.actor.id;
    const after = change.after;
    const card = cardIn(after);
    const oldCard = cardIn(change.before);
    const desktop = "desktop" in change ? change : undefined;
    const travel = desktop?.desktop.type === "history.undo" || desktop?.desktop.type === "history.redo";
    const bound = JSON.stringify([request, updates.map(u => [u.doc, u.previous, hash(u.bytes)])]);
    function prior() {
      const saved = readReceipt(id, cmd);
      if (saved && (saved.actor !== actor || saved.request !== bound)) throw new Error("命令参数不符");
      return saved?.receipt;
    }
    if (!authorize) {
      const previous = prior();
      if (previous) return previous;
    }
    if (!cmd || !actor || !id || receipt.projectId !== id || change.projectId !== id || change.commandId !== cmd ||
        change.revision !== revision || receipt.revision !== revision || (!desktop && (!after || !updates.length)) ||
        JSON.stringify(receipt.changedIds) !== JSON.stringify(change.changedIds) ||
        (!card && (!desktop || after) && !isDeepStrictEqual(after, project))) throw new Error("写入对象不一致");
    checkDocuments(change, new Set(updates.map(u => u.doc)));
    const entries: [string, Version][] = [];
    const pose = desktop?.desktop.poseChange;
    if (pose) entries.push(["pose", pose.after]);
    if (card) {
      entries.push(["body", card.body], ["pose", card.item]);
      if (card.cardTags) entries.push(["cardTags", card.cardTags]);
      if (card.appearance) entries.push(["appearance", card.appearance]);
      if (desktop) entries.push(["thought", { id: card.id, versionId: card.versionId, title: card.title } as Version]);
    }
    const { tagChange, cardChanges = [] } = change;
    if (tagChange) entries.push(["tag", tagChange.after]);
    for (const { after } of cardChanges) entries.push(["cardTags", after.cardTags!], ["pose", after.item]);
    for (const pair of desktop?.desktop.drawings ?? []) {
      if (!pair.after) continue;
      const { item, attachment, ...content } = pair.after;
      entries.push([content.kind, content]);
      if (item) entries.push(["pose", item]);
      if (attachment) entries.push(["attachment", attachment]);
    }
    const versions = entries.map(([domain, value]) => {
      const text = JSON.stringify(value);
      return { domain, value, text, record: prepareRecord(id, text) };
    });
    const receiptText = JSON.stringify(receipt);
    const changeText = JSON.stringify(change);
    const requestData = prepareRecord(id, bound);
    const response = prepareRecord(id, receiptText);
    const changeData = prepareRecord(id, changeText);
    const historyData = prepareRecord(id, JSON.stringify(history));
    const cardText = card && JSON.stringify(card);
    const prepared: (NativeInput & ReturnType<typeof readNative> & { stateDigest: string })[] = [];
    const batch = desktop && verified?.valid ? verified.batch() : undefined;
    const write = db.transaction(() => {
      authorize?.();
      const existing = prior();
      if (existing) return existing;
      check?.();
      const mark = (type: string, keys: (string | number)[], ...data: string[]) => {
        const value = hash(JSON.stringify([id, ...keys, ...data]));
        db.prepare("INSERT INTO fw_mark VALUES(?,?,?,?)").run(id, type, JSON.stringify(keys), value);
        batch?.put("fw_mark", id, type, JSON.stringify(keys), value);
        return value;
      };
      if (revision === 1) {
        if (card || !updates.some(u => u.doc === "canvas")) throw new Error("新研究缺少画布");
        db.prepare("INSERT INTO mapping_projects VALUES(?,?,?,?)").run(id, project.name, project.versionId, revision);
      } else {
        const updated = card || !after
          ? db.prepare("UPDATE mapping_projects SET revision=? WHERE id=? AND name=? AND version_id=? AND revision=?")
              .run(revision, id, project.name, project.versionId, revision - 1)
          : db.prepare("UPDATE mapping_projects SET name=?,version_id=?,revision=? WHERE id=? AND revision=?")
              .run(project.name, project.versionId, revision, id, revision - 1);
        if (!updated.changes) throw new Error("研究基版已变化");
      }

      batch?.put("mapping_projects", id, project.name, project.versionId, revision);
      if (pose) {
        if (!batch) throw new Error("READMISSION_REQUIRED");
        const offset = directory!.offset(id, pose);
        const first = Buffer.from(JSON.stringify(pose.before)), last = Buffer.from(JSON.stringify(pose.after));
        // 同一语句固定锁内原始字节，只替换顶层 item。把返回行反拼成前态，逐字节核验未动部分。
        const reversed = db.prepare(`WITH prior AS MATERIALIZED (
          SELECT rowid AS rid, CAST(value AS BLOB) AS raw FROM mapping_cards WHERE project_id=@project AND id=@id
        ) UPDATE mapping_cards SET value=CAST((
          SELECT substr(raw,1,@offset)||@last||substr(raw,@offset+length(@first)+1) FROM prior
        ) AS TEXT) WHERE rowid=(SELECT rid FROM prior WHERE substr(raw,@offset+1,length(@first))=@first)
        RETURNING CAST(substr(CAST(value AS BLOB),1,@offset)||@first||
          substr(CAST(value AS BLOB),@offset+length(@last)+1) AS BLOB)=(SELECT raw FROM prior)`)
          .pluck().get({ project: id, id: pose.id, offset, first, last });
        if (reversed !== 1) throw new Error("CONFLICT");
        batch.move(pose.id, id, offset, first, last);
      }
      if (oldCard && !card) {
        const deleted = db.prepare("DELETE FROM mapping_cards WHERE project_id=? AND id=? AND value=?")
          .run(id, oldCard.id, JSON.stringify(oldCard));
        if (deleted.changes !== 1) throw new Error("CONFLICT");
        batch?.remove("mapping_cards", oldCard.id);
      }
      if (card) {
        const current = db.prepare("SELECT value FROM mapping_cards WHERE id=? AND project_id=?").pluck().get(card.id, id);
        const before: Card | null = typeof current === "string" ? JSON.parse(current) : null;
        if (!isDeepStrictEqual(before, change.before)) throw new Error("卡片基版不符");
        if (before && (before.body.id !== card.body.id || before.item.id !== card.item.id)) throw new Error("卡片身份不能更换");
        if (!before && !travel && db.prepare(`SELECT 1 FROM mapping_versions WHERE project_id=? AND
          ((domain='body' AND id=?) OR (domain IN ('pose','connector') AND id=?))`).get(id, card.body.id, card.item.id)) {
          throw new Error("正文或画布项身份已使用");
        }
        const update = db.prepare("UPDATE mapping_cards SET value=? WHERE id=? AND project_id=?");
        if (!update.run(cardText, card.id, id).changes) {
          if (travel) {
            if (!db.prepare("SELECT 1 FROM mapping_card_ids WHERE id=? AND project_id=?").get(card.id, id)) throw new Error("IDENTITY");
          } else db.prepare("INSERT INTO mapping_card_ids VALUES(?,?)").run(card.id, id);
          db.prepare("INSERT INTO mapping_cards VALUES(?,?,?)").run(card.id, id, cardText);
          batch?.put("mapping_card_ids", card.id, id);
        }
        batch?.put("mapping_cards", card.id, id, cardText);
      }
      if (tagChange) {
        const { before, after } = tagChange;
        const value = JSON.stringify(after);
        if (before) {
          if (!db.prepare("UPDATE mapping_tags SET value=? WHERE project_id=? AND id=? AND value=?")
            .run(value, id, before.id, JSON.stringify(before)).changes) throw new Error("TAG_SCOPE_CHANGED");
        } else db.prepare("INSERT INTO mapping_tags VALUES(?,?,?)").run(after.id, id, value);
        batch?.put("mapping_tags", after.id, id, value);
      }
      for (const { before, after } of cardChanges) {
        const value = JSON.stringify(after);
        if (!db.prepare("UPDATE mapping_cards SET value=? WHERE project_id=? AND id=? AND value=?")
          .run(value, id, before.id, JSON.stringify(before)).changes) throw new Error("TAG_SCOPE_CHANGED");
        batch?.put("mapping_cards", before.id, id, value);
      }
      if (desktop) writeObjects(db, desktop, assets, batch);
      for (const { domain, value, text, record } of versions) {
        const old = readVersion(id, domain, value.id, value.versionId);
        if (old) {
          if (JSON.stringify(old) !== text) throw new Error("不可变版本冲突");
          continue;
        }
        const raw = storeRecord(db, record, batch);
        db.prepare("INSERT INTO mapping_versions VALUES(?,?,?,?,?)").run(id, domain, value.id, value.versionId, raw);
        batch?.put("mapping_versions", id, domain, value.id, value.versionId, raw);
        mark("versions", [domain, value.id, value.versionId], text);
        if (domain === "body") {
          for (const [kind, key, owner, block] of owners(value as Card["body"])) {
            // 合法导入可能已有同号身份。只能在同研究中、按原五元组续写。
            const conflicts = db.prepare(`SELECT 1 FROM fw_owners WHERE kind=? AND key=? AND
              ((project=? AND (owner<>? OR block<>?)) OR (project<>? AND NOT EXISTS(
                SELECT 1 FROM fw_owners WHERE kind=? AND key=? AND owner=? AND block=? AND project=?))) LIMIT 1`);
            if (conflicts.get(kind, key, id, owner, block, id, kind, key, owner, block, id)) throw new Error("正文身份归属冲突");
            db.prepare("INSERT OR IGNORE INTO fw_owners VALUES(?,?,?,?,?)").run(kind, key, owner, block, id);
            batch?.put("fw_owners", kind!, key!, owner!, block!, id);
          }
          db.prepare("DELETE FROM fw_pending WHERE project=? AND id=? AND version=?").run(id, value.id, value.versionId);
          batch?.remove("fw_pending", id, value.id, value.versionId);
        }
      }
      const current = storeRecord(db, historyData, batch);
      const changed = storeRecord(db, changeData, batch);
      db.prepare("INSERT INTO mapping_history VALUES(?,?) ON CONFLICT(project_id) DO UPDATE SET value=excluded.value").run(id, current);
      batch?.put("mapping_history", id, current);
      db.prepare("INSERT INTO mapping_changes VALUES(?,?,?)").run(id, revision, changed);
      batch?.put("mapping_changes", id, revision, changed);
      mark("changes", [revision], changeText);
      const boundRaw = storeRecord(db, requestData, batch);
      const receiptRaw = storeRecord(db, response, batch);
      db.prepare("INSERT INTO mapping_receipts VALUES(?,?,?,?,?)").run(id, cmd, actor, boundRaw, receiptRaw);
      batch?.put("mapping_receipts", id, cmd, actor, boundRaw, receiptRaw);
      const receiptDigest = mark("receipts", [cmd], actor, bound, receiptText);
      for (const u of prepared) {
        const prev = db.prepare("SELECT digest FROM fw_native WHERE project=? AND doc=? ORDER BY seq DESC LIMIT 1")
          .pluck().get(id, u.doc) ?? "";
        if (prev !== u.previous) throw new Error("原生基版已变化");
        db.prepare("INSERT INTO fw_native VALUES(?,?,?,?,?,?,?,?)")
          .run(id, u.doc, u.seq, cmd, u.previous, u.bytes, u.digest, u.stateDigest);
        batch?.put("fw_native", id, u.doc, u.seq, cmd, u.previous, Buffer.from(u.bytes), u.digest, u.stateDigest);
        mark("native", [u.doc, u.seq], cmd, u.digest, receiptDigest);
        if (desktop && u.seq % 32 === 0) {
          publishSnapshot.run(u.state, id, u.doc, u.seq, u.digest, id, u.doc);
          batch?.put("fw_snapshot", id, u.doc, u.seq, u.digest, Buffer.from(u.state));
        }
      }
      return receipt;
    });
    let candidate: Y.Doc | undefined;
    try {
      for (const update of updates) {
        const base = head(id, update.doc);
        const { state, work } = advance(base, update);
        if (work) {
          candidate?.destroy();
          candidate = work;
        }
        const seq = base.seq + 1;
        const stateDigest = hash(state);
        const digest = nativeDigest(id, update.doc, seq, cmd, update.previous, stateDigest, update.bytes);
        prepared.push({ ...update, state, seq, stateDigest, digest });
      }
      const result = write.immediate();
      if (result === receipt) {
        directory?.committed(project, oldCard, card, !!desktop, cardChanges, pose);
        batch?.publish();
        for (const { doc, seq, digest, state } of prepared) if (doc === "canvas") heads.set(JSON.stringify([id, doc]), { seq, digest, state });
        if (candidate) {
          const { seq, digest } = head(id, "canvas");
          canvas.clear();
          saved = { project: id, seq, digest, work: candidate };
          candidate = undefined;
        }
      }
      return result;
    } finally { candidate?.destroy(); }
  }

  return {
    commit, commitSearch, chatLayout, readVersion, readReceipt, canvas,
    cards(project: Project) { return directory!.read(project); },
    readDocument(project: string, doc: string, through?: number) {
      const value = through === undefined ? head(project, doc) : readNative(db, project, doc, through);
      if (value.seq) return { ...value, state: value.state.slice() };
    },
    readHistory(project: string) {
      const raw = db.prepare("SELECT value FROM mapping_history WHERE project_id=?").pluck().get(project) as Raw | undefined;
      if (raw !== undefined) return JSON.parse(decode(db, project, raw)) as WriteSet["history"];
    },
  };
}
