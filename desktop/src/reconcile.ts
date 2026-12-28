import assert from "node:assert/strict";
import type Database from "better-sqlite3";
import type { SearchState } from "../../backend/src/mapping/search-contracts";
import type { Card, Change, Receipt, Tag } from "../../backend/src/mapping/contracts";
import { scanRecords, hash } from "./history-codec";
import { replay } from "./native-chain";
import { appendAction, cardIn, type DesktopChange } from "./actions";
import { verifyBoard } from "./documents";
import { projectBody, elements, tree } from "./blocks";
import { Command, type Drawing, type Stack } from "./commands";
import { readDrawings, getAsset } from "./objects";
import { changeAt, checkDocuments, owners, records } from "./records";
import { CardDirectory, versions as cardVersions } from "./card-directory";

type Stored = string | Buffer;

function readCurrentTags(db: Database.Database) {
  const tags = new Map<string, Tag>();
  const version = db.prepare("SELECT 1 FROM mapping_versions WHERE project_id=? AND domain='tag' AND id=? AND version_id=?");
  for (const [p, id, value] of db.prepare<[], [string, string, string]>("SELECT project_id,id,value FROM mapping_tags").raw().iterate()) {
    const tag: Tag = JSON.parse(value);
    assert.equal(tag.id, id);
    assert.ok(version.get(p, id, tag.versionId));
    tags.set(JSON.stringify([p, id]), tag);
  }
  return tags;
}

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
  const decode = scanRecords(db);
  const known = new Set<string>();
  const retained = new Map<string, string>();
  const versions = db.prepare<[], [string, string, string, string, Stored]>("SELECT * FROM mapping_versions").raw();
  for (const [p, domain, id, version, raw] of versions.iterate()) {
    const text = decode(p, raw);
    verify(p, "versions", [domain, id, version], text);
    const value = JSON.parse(text);
    {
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

  const commands = new Map<string, {
    cmd: string; docs: Set<string>; actor: string; receipt: Receipt; operation: string | undefined;
  }>();
  const stacks = new Map<string, Stack>();
  const graphics = new Map<string, Map<string, Drawing>>();
  const identities = new Set<string>();
  type Ref = { id: string; item: Card["item"]; body: { id: string } };
  const desktopCommands = new Map<string, {
    before: string | undefined; after: Ref | null; tagged: Ref[]; blocks: string | undefined;
    page: number[] | undefined; canvas: number[] | undefined; drawings: DesktopChange["desktop"]["drawings"];
  }>();
  const drawingIds = new Set<string>();
  const media = new Set<string>();
  const latestCards = new Map<string, Card>();
  const latestTags = new Map<string, Tag>();
  const searches = new Map<string, SearchState>();
  const latestProjects = new Map<string, { name: string; versionId: string }>();
  const nativeEntry = db.prepare<[string, string, string], [string, Buffer]>(
    "SELECT prev,update_bytes FROM fw_native WHERE project=? AND doc=? AND cmd=?").raw();
  let boundCount = 0;
  const receipts = db.prepare<[], [string, string, string, Stored, Stored]>("SELECT * FROM mapping_receipts ORDER BY rowid").raw();
  for (const [p, cmd, actor, rawRequest, rawReceipt] of receipts.iterate()) {
    const request = decode(p, rawRequest);
    const text = decode(p, rawReceipt);
    verify(p, "receipts", [cmd], actor, request, text);
    const receipt: Receipt = JSON.parse(text);
    assert.equal(receipt.projectId, p);
    assert.equal(receipt.commandId, cmd);
    const key = JSON.stringify([p, receipt.revision]);
    const [raw, bound] = JSON.parse(request) as [string, string[][]];
    let operation: string | undefined;
    // 旧 W3 底层记录与桌面命令分开。授权命令不允许降级成不带 desktop 的旧变更。
    if (raw.startsWith("{")) {
      const candidate = JSON.parse(raw);
      if (candidate.activation !== undefined || candidate.commandId !== undefined) {
        const input = Command.parse(candidate);
        assert.equal(input.projectId, p);
        assert.equal(input.commandId, cmd);
        operation = input.type;
        if (input.type === "search.save" || input.type === "search.record" || input.type === "search.clear" ||
            input.type === "search.restore" || input.type === "search.delete") {
          assert.deepEqual(bound, []);
          assert.deepEqual(receipt.changedIds, []);
          assert.ok(receipt.searchState && receipt.searchState.projectId === p && receipt.searchState.versionId);
          const { projectRevision, tags, ...state } = receipt.searchState;
          assert.equal(receipt.revision, projectRevision);
          assert.ok(db.prepare("SELECT 1 FROM mapping_changes WHERE project_id=? AND revision=?").get(p, projectRevision));
          assert.equal(input.expected, searches.get(p)?.versionId ?? null, "搜索状态版本不连续");
          searches.set(p, state);
          continue;
        }
      }
    }
    assert.ok(!receipt.searchState && !commands.has(key), "同一修订有多份变更回执");
    const names = new Set<string>();
    commands.set(key, { cmd, docs: names, actor, receipt, operation });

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
    const text = decode(p, raw);
    verify(p, "changes", [revision], text);
    const change: Change | DesktopChange = JSON.parse(text);
    const key = JSON.stringify([p, revision]);
    const command = commands.get(key);
    assert.ok(command && command.cmd === change.commandId, "修订关联的命令不符");
    checkDocuments(change, command.docs, true);
    commands.delete(key);
    const before = cardIn(change.before), card = cardIn(change.after);
    function version(domain: string, value: { id: string; versionId: string }) {
      const reference = JSON.stringify([p, domain, value.id, value.versionId]);
      assert.equal(retained.get(reference), hash(JSON.stringify(value)), "缺少或不匹配的历史版本");
    }
    if ("desktop" in change) {
      assert.equal(command.operation, change.desktop.type);
      const { page, canvas, poseChange } = change.desktop;
      if (poseChange) {
        const { id, title, body, before, after } = poseChange;
        const key = JSON.stringify([p, id]);
        const current = latestCards.get(key);
        assert.ok(current && current.title === title && body.id === current.body.id &&
          body.versionId === current.body.versionId, "位置变更引用不符");
        assert.deepEqual(current.item, before, "位置变更前态不连续");
        version("pose", after);
        const moved = { ...current, item: after };
        assert.deepEqual(command.receipt.versions, cardVersions(moved), "位置变更回执版本不符");
        assert.equal(command.receipt.changedIds[0], id);
        latestCards.set(key, moved);
      }
      if (page || canvas) desktopCommands.set(JSON.stringify([p, command.cmd]), {
        before: poseChange?.id ?? before?.id,
        after: poseChange ? { id: poseChange.id, item: poseChange.after, body: poseChange.body } :
          card && { id: card.id, item: card.item, body: { id: card.body.id } },
        tagged: (change.cardChanges ?? []).map(({ after }) => ({ id: after.id, item: after.item, body: { id: after.body.id } })),
        blocks: page && card ? hash(JSON.stringify(card.body.blocks)) : undefined,
        page, canvas, drawings: change.desktop.drawings,
      });
      if (change.tagChange) {
        const { before, after } = change.tagChange;
        const key = JSON.stringify([p, after.id]);
        assert.deepEqual(latestTags.get(key) ?? null, before, "标签版本不连续");
        version("tag", after);
        latestTags.set(key, after);
      }
      for (const { before, after } of change.cardChanges ?? []) {
        const key = JSON.stringify([p, after.id]);
        assert.deepEqual(latestCards.get(key), before, "标签卡片版本不连续");
        assert.deepEqual({ ...before, cardTags: after.cardTags, item: after.item }, after, "标签命令改变了正文");
        assert.ok(after.cardTags);
        version("cardTags", after.cardTags);
        version("pose", after.item);
        latestCards.set(key, after);
      }
      const stack = stacks.get(p) ?? { undo: [], redo: [] };
      // 只对记录了归并消除的变更回查最初版本，旧历史按原有动作重演。
      const merged = appendAction(stack, change, change.desktop.revertedTitle ? n => changeAt(db, p, n) : undefined);
      assert.equal(merged?.revertedTitle, change.desktop.revertedTitle, "标题归并与起始版本不符");
      if (change.desktop.displacedTitle !== undefined) {
        assert.deepEqual(merged?.displacedTitle, change.desktop.displacedTitle, "标题暂存动作与原历史不符");
      }
      assert.equal(change.desktop.historyDigest, hash(JSON.stringify(stack)), "历史动作与变更不符");
      stacks.set(p, stack);
      const drawings = graphics.get(p) ?? new Map<string, Drawing>();
      for (const pair of change.desktop.drawings) {
        const drawing = (pair.before ?? pair.after)!;
        drawingIds.add(JSON.stringify([p, drawing.kind, drawing.id]));
        assert.deepEqual(pair.before, drawings.get(drawing.id) ?? null, "绘图前后版本不连续");
        if (pair.after) {
          const { item, attachment, ...content } = pair.after;
          version(content.kind, content);
          if (item) version("pose", item);
          if (attachment) version("attachment", attachment);
          drawings.set(pair.after.id, pair.after);
        } else drawings.delete(drawing.id);
      }
      graphics.set(p, drawings);
      for (const entry of change.desktop.media) {
        const asset = getAsset(db, p, entry.id);
        assert.equal(asset.hash, entry.hash);
        assert.ok(card && entry.card === card.id);
        assert.ok(card.body.blocks.some(b => b.id === entry.block && b.assetId === entry.id));
        const ticket = db.prepare("SELECT card_id,block_id,state,request FROM mapping_media_tickets WHERE project_id=? AND ticket=?")
          .raw().get(p, entry.ticket);
        assert.deepEqual(ticket, [entry.card, entry.block, "committed", JSON.stringify([command.cmd, entry.id, entry.hash])]);
        const identity = JSON.stringify([p, entry.id]);
        assert.ok(!media.has(identity));
        media.add(identity);
      }
      if (card) {
        assert.equal(card.body.id, "body:" + card.id);
        for (const block of card.body.blocks) if (block.type === "image")
          assert.ok(media.has(JSON.stringify([p, block.assetId])), "正文缺少原件");
        if (card.cardTags) version("cardTags", card.cardTags);
        if (card.appearance) version("appearance", card.appearance);
        version("thought", { id: card.id, versionId: card.versionId, title: card.title } as Card);
      }
    } else {
      assert.ok(!command.operation && command.docs.size && change.after);
    }
    if (card || before) {
      const cardKey = JSON.stringify([p, (card ?? before)!.id]);
      assert.deepEqual(change.before, latestCards.get(cardKey) ?? null, "卡片前后版本不连续");
      identities.add(cardKey);
      if (card) {
        version("body", card.body);
        version("pose", card.item);
        latestCards.set(cardKey, card);
      } else latestCards.delete(cardKey);
    } else if (change.after && "revision" in change.after) {
      assert.equal(change.after.id, p);
      assert.equal(change.after.revision, revision);
      latestProjects.set(p, change.after);
    }
    assert.equal(change.projectId, p);
    assert.equal(change.revision, revision);
    assert.equal(command.receipt.revision, revision);
    assert.equal(command.actor, change.actor.id);
    assert.deepEqual(command.receipt.changedIds, change.changedIds);
  }

  assert.equal(commands.size, 0, "回执缺少对应修订");
  for (const [p, value] of db.prepare<[], [string, string]>("SELECT project_id,value FROM mapping_search_state").raw().iterate()) {
    assert.deepEqual(JSON.parse(value), searches.get(p), "搜索状态与回执不符");
    searches.delete(p);
  }
  assert.equal(searches.size, 0, "缺少搜索状态");
  const currentTags = readCurrentTags(db);
  assert.deepEqual(currentTags, latestTags, "当前标签与末次变更不符");
  for (const row of db.prepare("SELECT project_id,id FROM mapping_card_ids").raw().iterate())
    assert.ok(identities.delete(JSON.stringify(row)), "孤立卡片身份");
  assert.equal(identities.size, 0, "卡片身份缺失");
  assert.equal(db.prepare("SELECT count(*) FROM mapping_assets").pluck().get(), media.size, "原件记录不闭合");
  assert.equal(db.prepare("SELECT count(*) FROM mapping_media_tickets").pluck().get(), media.size, "媒体票据不闭合");
  for (const kind of ["shape", "stroke", "connector"]) {
    for (const [p,id] of db.prepare<[], [string, string]>("SELECT project_id,id FROM mapping_" + kind + "_ids").raw().iterate()) {
      assert.ok(drawingIds.delete(JSON.stringify([p, kind, id])), "孤立绘图身份");
    }
  }
  assert.equal(drawingIds.size, 0, "绘图身份缺失");
  const docs = db.prepare<[], [string, string]>("SELECT DISTINCT project,doc FROM fw_native").raw();
  for (const [p, doc] of docs.iterate()) {
    if (doc !== "canvas") {
      assert.ok(db.prepare("SELECT 1 FROM mapping_card_ids WHERE project_id=? AND id=?").get(p, doc.slice(5)), "正文缺少卡片");
    }
    const live = new Map<string, Ref>();
    const shapes = new Map<string, Drawing>();
    let observed: ReturnType<typeof elements> | undefined;
    const changed = new Set<string>();
    replay(db, p, doc, undefined, (y, seq, cmd) => {
      const event = desktopCommands.get(JSON.stringify([p, cmd]));
      if (!event) return;
      const { before, after } = event;
      if (doc === "canvas") {
        assert.deepEqual(event.canvas, [seq - 1, seq]);
        if (before) live.delete(before);
        if (after) live.set(after.id, after);
        for (const tagged of event.tagged) live.set(tagged.id, tagged);
        for (const pair of event.drawings) {
          changed.add((pair.before ?? pair.after)!.id);
          if (pair.before) shapes.delete(pair.before.id);
          if (pair.after) shapes.set(pair.after.id, pair.after);
        }
        // 首版或容器更换时核全量。之后核实际原生变化与业务变化的并集，
        // 因此未声明的几何、深层属性修改也不会被漏掉。
        const same = observed === elements(tree(y).surface);
        const current = verifyBoard(y, live.values(), shapes, same ? changed : undefined);
        if (!same) {
          observed = current;
          current.observeDeep(events => {
            for (const event of events) {
              if (event.path.length) changed.add(String(event.path[0]));
              else for (const key of event.changes.keys.keys()) changed.add(key);
            }
          });
        }
        changed.clear();
      } else {
        assert.deepEqual(event.page, [seq - 1, seq]);
        assert.ok(after && doc === after.body.id);
        assert.equal(hash(JSON.stringify(projectBody(y))), event.blocks, "原生正文与不可变版本不符");
      }
    });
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
  const directory = new CardDirectory(db);
  const first = db.prepare("SELECT 1 FROM fw_native WHERE project=? AND doc=? AND seq=1");
  const projects = db.prepare<[], [string, number, string, string]>("SELECT id, revision, name, version_id FROM mapping_projects").raw();
  for (const [p, revision, name, version] of projects.iterate()) {
    assert.equal(latestProjects.get(p)?.name, name);
    assert.equal(latestProjects.get(p)?.versionId, version);
    assert.ok(first.get(p, "canvas"), "缺少画布");
    const range = db.prepare("SELECT count(*),min(revision),max(revision) FROM mapping_changes WHERE project_id=?").raw().get(p);
    assert.deepEqual(range, [revision, 1, revision], "修订不连续");
    if (stacks.has(p)) {
      assert.deepEqual(reader.readHistory(p), stacks.get(p), "可执行历史与变更不符");
      const drawings = readDrawings(db, p);
      assert.deepEqual(new Map(drawings.map(d => [d.id, d])), graphics.get(p), "当前绘图与末版不符");
      const attachments = db.prepare<[string], [string,string]>("SELECT item_id,value FROM mapping_attachments WHERE project_id=?")
        .raw().all(p);
      assert.deepEqual(new Map(attachments.map(([key, v]) => [key, JSON.parse(v)])),
        new Map(drawings.flatMap(d => d.attachment ? [[d.item.id, d.attachment] as const] : [])), "随动关系不符");
      for (const item of drawings) {
        if (item.attachment) assert.ok([...latestCards.values()].some(c => c.item.id === item.attachment!.target.itemId &&
          latestCards.has(JSON.stringify([p, c.id]))), "随动对象缺失");
      }
    }
    if (!("desktop" in changeAt(db, p, 1))) directory.legacy.add(p);
    const history = reader.readHistory(p);
    assert.ok(history && Array.isArray(history.undo) && Array.isArray(history.redo), "缺少历史");
  }
  const cards = db.prepare<[], [string, string, string]>("SELECT project_id,id,value FROM mapping_cards ORDER BY rowid").raw();
  for (const [p, id, raw] of cards.iterate()) {
    const card: Card = JSON.parse(raw);
    assert.equal(card.id, id);
    const key = JSON.stringify([p, id]);
    assert.deepEqual(latestCards.get(key), card, "当前卡片与末次变更不符");
    latestCards.delete(key);
    assert.ok(db.prepare("SELECT 1 FROM mapping_card_ids WHERE project_id=? AND id=?").get(p, id), "卡片身份缺失");
    assert.ok(first.get(p, "body:" + id), "缺少正文");
    for (const tag of card.cardTags?.tagIds ?? []) assert.equal(currentTags.get(JSON.stringify([p, tag]))?.deleted, false);
    directory.admit(p, card, raw);
  }
  assert.equal(latestCards.size, 0, "变更缺少当前卡片");
  return directory;
}

// 仅在已启用的本机工作台、文件逐字节等于本版本核验结果时使用。
// 当前状态、目录、清单覆盖和原生序列仍在这次只读快照中独立核对。
export function checkCurrent(db: Database.Database) {
  assert.equal(db.pragma("integrity_check", { simple: true }), "ok");
  assert.equal(db.prepare("PRAGMA foreign_key_check").get(), undefined);
  assert.equal(db.prepare("SELECT 1 FROM fw_pending LIMIT 1").get(), undefined);
  assert.equal(db.prepare("SELECT 1 FROM sessions LIMIT 1").get(), undefined);
  for (const [table, project, type, columns] of [
    ["mapping_versions", "project_id", "versions", "domain,id,version_id"],
    ["mapping_changes", "project_id", "changes", "revision"],
    ["mapping_receipts", "project_id", "receipts", "command_id"],
    ["fw_native", "project", "native", "doc,seq"],
  ] as const) {
    const count = db.prepare("SELECT count(*) FROM " + table).pluck().get();
    assert.equal(db.prepare("SELECT count(*) FROM fw_mark WHERE t=?").pluck().get(type), count);
    const keys = columns.split(",").map(k => "x." + k).join(",");
    assert.equal(db.prepare(`SELECT 1 FROM ${table} x LEFT JOIN fw_mark f
      ON f.p=x.${project} AND f.t=? AND f.k=json_array(${keys}) WHERE f.k IS NULL LIMIT 1`).get(type), undefined);
  }
  assert.equal(db.prepare("SELECT 1 FROM fw_native GROUP BY project,doc HAVING min(seq)<>1 OR count(*)<>max(seq) LIMIT 1").get(), undefined);
  assert.equal(db.prepare(`SELECT 1 FROM mapping_projects p WHERE NOT EXISTS
    (SELECT 1 FROM fw_native n WHERE n.project=p.id AND n.doc='canvas' AND n.seq=1) LIMIT 1`).get(), undefined);
  assert.equal(db.prepare(`SELECT 1 FROM mapping_cards c WHERE NOT EXISTS
    (SELECT 1 FROM fw_native n WHERE n.project=c.project_id AND n.doc='body:'||c.id AND n.seq=1) LIMIT 1`).get(), undefined);
  assert.equal(db.prepare(`SELECT 1 FROM mapping_projects p LEFT JOIN mapping_changes c ON c.project_id=p.id
    GROUP BY p.id HAVING count(*)<>p.revision OR max(c.revision)<>p.revision OR min(c.revision)<>1 LIMIT 1`).get(), undefined);
  const points = db.prepare<[], [Buffer, string, string, string]>(`SELECT s.bytes,s.digest,n.digest,n.state_digest
    FROM fw_snapshot s JOIN fw_native n USING(project,doc,seq)`).raw();
  for (const [bytes, digest, expected, state] of points.iterate()) {
    assert.equal(digest, expected);
    assert.equal(hash(bytes), state);
  }
  const versions = db.prepare("SELECT 1 FROM mapping_versions WHERE project_id=? AND domain=? AND id=? AND version_id=?");
  const currentTags = readCurrentTags(db);
  const directory = new CardDirectory(db);
  // 快开凭据只由完整对账后的工作台签发。兼容低层 W3 的历史，不将旧 change 作为桌面 action。
  for (const p of db.prepare<[], string>("SELECT id FROM mapping_projects").pluck().iterate()) {
    if (!("desktop" in changeAt(db, p, 1))) directory.legacy.add(p);
  }
  const owner = db.prepare("SELECT 1 FROM fw_owners WHERE kind=? AND key=? AND owner=? AND block=? AND project=?");
  for (const [p, id, raw] of db.prepare<[], [string, string, string]>("SELECT project_id,id,value FROM mapping_cards ORDER BY rowid").raw().iterate()) {
    const card: Card = JSON.parse(raw);
    assert.equal(card.id, id);
    assert.ok(versions.get(p, "body", card.body.id, card.body.versionId));
    assert.ok(versions.get(p, "pose", card.item.id, card.item.versionId));
    if (card.cardTags) assert.ok(versions.get(p, "cardTags", card.cardTags.id, card.cardTags.versionId));
    if (card.appearance) assert.ok(versions.get(p, "appearance", card.appearance.id, card.appearance.versionId));
    for (const entry of owners(card.body)) assert.ok(owner.get(...entry, p));
    for (const tag of card.cardTags?.tagIds ?? []) assert.equal(currentTags.get(JSON.stringify([p, tag]))?.deleted, false);
    directory.admit(p, card, raw);
  }
  return directory;
}
