import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Card, MediaAsset, Project, Receipt } from "../../backend/src/mapping/contracts";
import { attachmentMotions } from "../../backend/src/mapping/attachment-motion";
import { measuredCardLayout } from "../../backend/src/mapping/card-layout";
import { hasPreviewText } from "../../backend/src/mapping/body-text";
import { DEFAULT_PREVIEW_HEIGHT, INITIAL_CARD_SIZE } from "../../backend/src/mapping/presentation-values";
import { rasterImage } from "../../backend/src/services/raster-image";
import { appendAction, cardIn, type DesktopChange, type Pair } from "./actions";
import {
  Command, Query, followerVersions, type Drawing, type QueryResults, type Research, type Stack, type Upload,
} from "./commands";
import { applyDrawing, canvasUpdate, changeRef, newAnnotation, pageUpdate, restoreBoard, verifyBoard, xywh } from "./documents";
import { cardExcerpt, elements, projectDrawings, requireNative, tree } from "./blocks";
import { hash } from "./history-codec";
import { readNative, type NativeInput } from "./native-chain";
import { checkDrawings, drawingRows, getAsset, readDrawings } from "./objects";
import { changeAt, type records } from "./records";

// 会话短期有效。主体、原请求及启用批次持久独立，跨端口重连不改变命令归属。
export interface Authority {
  id: string;
  validate(project?: string, creating?: boolean): void;
}

const versions = (c: Card) => ({ thought: c.versionId, body: c.body.versionId, pose: c.item.versionId });
const publicTip = (tip: ReturnType<typeof readNative>) => ({ ...tip, state: Buffer.from(tip.state).toString("base64") });
function expect(ok: unknown, code = "CONFLICT"): asserts ok {
  if (!ok) throw new Error(code);
}

// 标题和正文共用同一预览规则，无图注的图片也占用预览高度。
function cardLayout(card: Card, necessaryHeight: number) {
  const policy = card.item.heightPolicy;
  if (!policy || policy.manualHeight !== null) return measuredCardLayout(card, necessaryHeight);
  const visible = hasPreviewText(card.body) || card.body.blocks.some(b => b.type === "image");
  const previewFloor = visible && card.appearance?.showPreview !== false ? DEFAULT_PREVIEW_HEIGHT : 0;
  const height = Math.max(necessaryHeight, previewFloor);
  if (policy.necessaryHeight === necessaryHeight && policy.previewFloor === previewFloor && card.item.pose.height === height) return;
  return { height, heightPolicy: { ...policy, necessaryHeight, previewFloor } };
}

async function prepareImage(upload: Upload): Promise<MediaAsset> {
  const { id, name, mime, base64 } = upload;
  const bytes = Buffer.from(base64, "base64");
  expect(bytes.length && bytes.toString("base64") === base64, "MEDIA_INVALID");
  const intact = mime === "image/png" ? bytes.subarray(-12).equals(Buffer.from("0000000049454e44ae426082", "hex"))
    : mime === "image/jpeg" ? bytes.subarray(-2).equals(Buffer.from([0xff, 0xd9]))
    : mime === "image/gif" ? bytes.at(-1) === 0x3b : bytes.length > 12 && bytes.readUInt32LE(4) + 8 === bytes.length;
  expect(intact, "MEDIA_INVALID");
  try {
    const { image, width, height } = rasterImage(bytes, mime);
    await image.decode();
    return { id, name, mime, base64, width, height, hash: hash(bytes) };
  } catch { throw new Error("MEDIA_INVALID"); }
}

function drawing(id: string, native: Record<string, unknown>, order: number, previous?: Drawing): Drawing {
  const coords = JSON.parse(String(native.xywh));
  requireNative(Array.isArray(coords) && coords.length === 4 && coords.every(Number.isFinite));
  const [x, y, width, height] = coords;
  requireNative(width > 0 && height > 0 && (!previous || previous.native.type === native.type));
  const stroke = native.type === "brush" || native.type === "highlighter";
  if (stroke) requireNative(Array.isArray(native.points) && native.points.length &&
    native.points.every(p => Array.isArray(p) && p.length >= 2 && p.every(Number.isFinite)));
  const item = { id, createdOrder: previous?.item.createdOrder ?? order, versionId: randomUUID(), pose: { x, y, width, height } };
  return { ...previous, id, kind: stroke ? "stroke" : "shape", versionId: randomUUID(), item, native };
}

export function research(db: Database.Database, store: ReturnType<typeof records>, activation: string, active: () => boolean) {
  function authorize(actor: Authority, token: string, project?: string, create = false) {
    expect(actor.id && activation === token && active(), "ACTIVATION_CHANGED");
    actor.validate(project, create);
  }
  function prior(command: Command, actor: Authority) {
    const entry = store.readReceipt(command.projectId, command.commandId);
    if (!entry) return null;
    expect(entry.actor === actor.id && JSON.parse(entry.request)[0] === JSON.stringify(command), "IDEMPOTENCY_MISMATCH");
    return entry.receipt;
  }
  const projectSql = "SELECT id,name,version_id AS versionId,revision FROM mapping_projects";
  function projectById(id: string) {
    return db.prepare<[string], Project>(projectSql + " WHERE id=?").get(id);
  }
  function currentCard(project: string, id: string) {
    const data = db.prepare<[string, string], string>("SELECT value FROM mapping_cards WHERE project_id=? AND id=?").pluck().get(project, id);
    return data ? JSON.parse(data) as Card : null;
  }
  function cards(project: string) {
    return db.prepare<[string], string>("SELECT value FROM mapping_cards WHERE project_id=? ORDER BY rowid")
      .pluck().all(project).map(raw => JSON.parse(raw) as Card);
  }
  function read(input: unknown, actor: Authority): QueryResults[keyof QueryResults] {
    const parsed = Query.safeParse(input);
    expect(parsed.success, "INVALID_QUERY");
    const query = parsed.data;
    if (query.type === "directory") return db.transaction(() => {
      authorize(actor, query.creation?.activation ?? activation);
      const permitted = (project: string, creating = false) => {
        try { actor.validate(project, creating); return true; }
        catch (failure) {
          if (!(failure instanceof Error) || failure.message !== "DENIED") throw failure;
          actor.validate(); // 整个会话失效时不返回局部目录。
          return false;
        }
      };
      const projects = db.prepare<[], Project>(projectSql + " ORDER BY rowid").all().filter(row => permitted(row.id));
      // 未提交的创建不在目录中，须与现有项目在同一次读取中核实，不能靠目录缺项推断权限。
      return query.creation ? { projects, activation, creationAllowed: permitted(query.creation.projectId, true) }
        : { projects, activation };
    }).deferred();
    const { projectId } = query;
    authorize(actor, query.activation, projectId, query.type === "creation.access");
    // 未提交和无权访问的研究都可能不在目录中。只核验原创建范围，不查询项目或回执。
    if (query.type === "creation.access") return true;
    if (query.type === "receipt") {
      expect(query.request.projectId === projectId && query.request.activation === activation, "DENIED");
      return prior(query.request, actor);
    }
    const project = projectById(projectId);
    expect(project, "DENIED");
    if (query.type === "asset") {
      const { mime, base64 } = getAsset(db, projectId, query.id);
      return { mime, base64 };
    }
    if (query.type === "body") {
      const card = currentCard(projectId, query.id);
      expect(card, "DELETED");
      const tip = store.readDocument(projectId, card.body.id);
      expect(tip, "NATIVE_MISSING");
      return { id: query.id, ...publicTip(tip), blocks: card.body.blocks, version: card.body.versionId };
    }
    const canvas = store.readDocument(projectId, "canvas");
    expect(canvas, "NATIVE_MISSING");
    const history = store.readHistory(projectId) as Stack;
    return {
      project, history, canvas: publicTip(canvas), drawings: readDrawings(db, projectId),
      cards: cards(projectId).map(c => ({ ...c, excerpt: cardExcerpt(c.body.blocks), body: { id: c.body.id, versionId: c.body.versionId }, versions: versions(c) })),
      deleted: history.undo.filter(a => a.type === "card.delete").map(a => ({ id: a.target, action: a.id })),
    } satisfies Research;
  }

  async function execute(input: unknown, actor: Authority): Promise<Receipt> {
    const parsed = Command.safeParse(input);
    expect(parsed.success, "INVALID_COMMAND");
    const cmd = parsed.data;
    const { commandId, projectId: id, type } = cmd;
    const auth = () => authorize(actor, cmd.activation, id, type === "project.create");
    auth();
    // 先查已提交请求，不能因当前基版已推进而拒绝同参重试。命中也须在锁内重新验权。
    if (store.readReceipt(id, commandId)) return db.transaction(() => {
      auth();
      return prior(cmd, actor)!;
    }).immediate();
    const assets: MediaAsset[] = [];
    if (cmd.type === "body.edit") {
      for (const upload of cmd.uploads) assets.push(await prepareImage(upload));
      // 解码期间其他请求可能已提交。
      if (cmd.uploads.length) {
        auth();
        if (store.readReceipt(id, commandId)) return db.transaction(() => { auth(); return prior(cmd, actor)!; }).immediate();
      }
    }
    const base = projectById(id);
    if (cmd.type === "project.create") expect(!base, "IDENTITY_USED");
    else expect(base, "DENIED");
    const revision = (base?.revision ?? 0) + 1;
    const project: Project = base ? { ...base, revision }
      : { id, name: (cmd as Extract<Command, { type: "project.create" }>).name, versionId: randomUUID(), revision };
    const previousStack = store.readHistory(id) as Stack | undefined;
    const stack: Stack = previousStack ? structuredClone(previousStack) : { undo: [], redo: [] };
    const originalRows = drawingRows(db, id);
    const beforeDrawings = readDrawings(db, id, originalRows);
    const next = new Map(beforeDrawings.map(row => [row.id, row]));
    const updates: NativeInput[] = [];
    const meta: DesktopChange["desktop"] = { type, drawings: [], media: [], historyDigest: "" };
    if ("group" in cmd) meta.group = cmd.group;
    let before: Card | null = null;
    let after: Card | null = null;
    let projectEdit = false;
    let targetCanvas: number | undefined;
    let targetPage: number | undefined;
    let travel: DesktopChange[] = [];
    const canvas = store.readDocument(id, "canvas");
    const checkFollowers = (card: Card, expected: unknown) =>
      expect(isDeepStrictEqual(followerVersions(beforeDrawings, card.item.id), expected), "FOLLOWERS_CHANGED");
    const uploadRefs = new Map<string, string>();

    if (cmd.type === "project.create") {
      projectEdit = true;
    } else if (cmd.type === "project.rename") {
      expect(cmd.expected === base!.versionId);
      expect(cmd.name !== base!.name, "NO_CHANGE");
      projectEdit = true;
      project.name = cmd.name;
      project.versionId = randomUUID();
    } else if (cmd.type === "history.undo" || cmd.type === "history.redo") {
      const undo = cmd.type === "history.undo";
      const action = (undo ? stack.undo : stack.redo).at(-1);
      expect(cmd.expected === base!.revision && action && action.id === cmd.action, "HISTORY_CHANGED");
      meta.action = action.id;
      for (let n = action.first; n <= action.last; n++) travel.push(changeAt(db, id, n));
      if (!undo) travel.reverse();
      const target = undo ? travel[0]!.before : travel[0]!.after;
      if (action.type === "project.rename") {
        expect(target && "name" in target, "HISTORY_MISSING");
        projectEdit = true;
        project.name = target.name;
        project.versionId = randomUUID();
      } else if (action.type.startsWith("card.") || action.type === "body.edit") {
        before = currentCard(id, action.target);
        after = cardIn(target);
        if (after) {
          after = structuredClone(after);
          after.versionId = before && before.title === after.title ? before.versionId : randomUUID();
          if (before && isDeepStrictEqual(before.body.blocks, after.body.blocks)) after.body = before.body;
          else after.body.versionId = randomUUID();
          if (before && isDeepStrictEqual(before.item.pose, after.item.pose) &&
              isDeepStrictEqual(before.item.heightPolicy, after.item.heightPolicy)) after.item = before.item;
          else after.item.versionId = randomUUID();
        }
      }
      for (const entry of travel) {
        targetPage ??= entry.desktop.page?.[undo ? 0 : 1];
        targetCanvas ??= entry.desktop.canvas?.[undo ? 0 : 1];
      }
      for (const entry of [...travel].reverse()) {
        for (const pair of entry.desktop.drawings) {
          const desired = undo ? pair.before : pair.after;
          if (!desired) next.delete((pair.before ?? pair.after)!.id);
          else {
            const copy = structuredClone(desired);
            copy.versionId = randomUUID();
            copy.item.versionId = randomUUID();
            if (copy.attachment) copy.attachment.versionId = randomUUID();
            next.set(copy.id, copy);
          }
        }
      }
    } else if (cmd.type === "card.create") {
      expect(!db.prepare("SELECT 1 FROM mapping_card_ids WHERE id=?").get(cmd.id), "IDENTITY_USED");
      after = {
        id: cmd.id, title: "", versionId: randomUUID(),
        body: { id: "body:" + cmd.id, versionId: randomUUID(), blocks: [] },
        item: { id: randomUUID(), versionId: randomUUID(), createdOrder: revision,
          pose: { x: cmd.x, y: cmd.y, width: INITIAL_CARD_SIZE.width, height: 52 },
          heightPolicy: { necessaryHeight: 52, manualHeight: null, previewFloor: 0 } },
      };
    } else if (cmd.type === "annotation.add") {
      const target = currentCard(id, cmd.target);
      expect(target && target.item.versionId === cmd.expected);
      expect(!next.has(cmd.id), "IDENTITY_USED");
    } else if (cmd.type === "canvas.draw") {
      expect(canvas && canvas.digest === cmd.previous);
    } else {
      before = currentCard(id, cmd.id);
      expect(before, "DELETED");
      after = structuredClone(before);
      if (cmd.type === "card.title") {
        expect(cmd.expected === before.versionId);
        expect(cmd.title !== before.title, "NO_CHANGE");
        after.title = cmd.title;
        after.versionId = randomUUID();
        if (cmd.layout) {
          expect(cmd.layout.pose === before.item.versionId);
          checkFollowers(before, cmd.layout.followers);
          const layout = cardLayout(before, cmd.layout.height);
          if (layout) {
            after.item.pose.height = layout.height;
            after.item.heightPolicy = layout.heightPolicy;
            after.item.versionId = randomUUID();
          }
        }
      } else if (cmd.type === "card.delete") {
        expect(isDeepStrictEqual(cmd.expected, versions(before)));
        checkFollowers(before, cmd.followers);
        after = null;
      } else if (cmd.type === "card.move") {
        expect(cmd.expected === before.item.versionId && (!cmd.native || cmd.native.previous === canvas?.digest));
        expect(cmd.x !== before.item.pose.x || cmd.y !== before.item.pose.y, "NO_CHANGE");
        checkFollowers(before, cmd.followers);
        after.item.pose = { ...before.item.pose, x: cmd.x, y: cmd.y };
        after.item.versionId = randomUUID();
      } else {
        expect(cmd.expected === before.body.versionId);
        checkFollowers(before, cmd.followers);
        after.body.versionId = randomUUID();
      }
    }

    if (after && before?.body.versionId !== after.body.versionId) {
      const tip = store.readDocument(id, after.body.id);
      const seq = tip?.seq ?? 0;
      if (cmd.type === "body.edit") expect(cmd.previous === tip?.digest);
      const page = pageUpdate(after, tip, cmd.type === "body.edit" ? cmd :
        tip ? readNative(db, id, after.body.id, targetPage ?? seq) : undefined);
      if (travel.length) requireNative(isDeepStrictEqual(after.body.blocks, page.blocks));
      if (cmd.type === "body.edit") expect(!isDeepStrictEqual(before!.body.blocks, page.blocks), "NO_CHANGE");
      after.body.blocks = page.blocks;
      updates.push(page.native);
      meta.page = [seq, seq + 1];
      if (cmd.type === "body.edit") {
        const policy = after.item.heightPolicy;
        if (policy && policy.manualHeight === null) {
          const layout = cardLayout(after, policy.necessaryHeight);
          if (layout) {
            after.item.heightPolicy = layout.heightPolicy;
            after.item.pose.height = layout.height;
            after.item.versionId = randomUUID();
          }
        }
      }
      for (const block of after.body.blocks) {
        if (block.type !== "image") continue;
        const asset = String(block.assetId);
        const upload = cmd.type === "body.edit" && cmd.uploads.find(u => u.block === block.id && u.id === asset);
        if (upload) {
          const bytes = assets.find(a => a.id === asset)!;
          meta.media.push({ card: after.id, id: asset, hash: bytes.hash, ticket: upload.ticket, block: block.id });
        } else uploadRefs.set(asset, getAsset(db, id, asset).hash);
      }
      expect(meta.media.length === assets.length, "MEDIA_MISMATCH");
    }
    if (!travel.length && before) {
      const a = before.item.pose, b = after?.item.pose ?? a;
      const motions = attachmentMotions(beforeDrawings.flatMap(d => d.attachment ?? []), [{
        itemId: before.item.id, dx: b.x - a.x + (b.width - a.width) / 2, dy: b.y - a.y + (b.height - a.height) / 2,
      }]);
      for (const row of beforeDrawings) {
        const motion = motions.get(row.item.id);
        if (!motion) continue;
        const copy = structuredClone(row);
        if (!after) delete copy.attachment;
        else if (motion.dx || motion.dy) {
          copy.item.pose.x += motion.dx;
          copy.item.pose.y += motion.dy;
          copy.item.versionId = randomUUID();
          copy.versionId = randomUUID();
          copy.native.xywh = xywh(copy.item.pose);
        }
        next.set(row.id, copy);
      }
    }
    const needsCanvas = cmd.type === "project.create" || cmd.type === "canvas.draw" || cmd.type === "annotation.add" ||
      !isDeepStrictEqual(before?.item.pose, after?.item.pose) ||
      targetCanvas !== undefined && (next.size !== beforeDrawings.length ||
        beforeDrawings.some(row => !isDeepStrictEqual(row.native, next.get(row.id)?.native)));
    if (needsCanvas) {
      const allCards = new Map(cards(id).map(c => [c.id, c]));
      if (before) allCards.delete(before.id);
      if (after) allCards.set(after.id, after);
      const update = canvasUpdate(canvas, doc => {
        if (targetCanvas !== undefined) {
          restoreBoard(doc, readNative(db, id, "canvas", targetCanvas).state);
        } else if (cmd.type === "annotation.add") {
          const target = allCards.get(cmd.target)!;
          const p = target.item.pose;
          newAnnotation(doc, cmd.id, { x: p.x + p.width + 12, y: p.y + p.height / 2 - 16, width: 76, height: 32 });
          const row = drawing(cmd.id, projectDrawings(doc).get(cmd.id)!, revision);
          row.attachment = { id: cmd.id, versionId: randomUUID(), target: { itemId: target.item.id } };
          next.set(cmd.id, row);
        } else if (cmd.type === "canvas.draw") {
          applyDrawing(doc, cmd.update);
          const actual = projectDrawings(doc);
          const changed = new Set(cmd.drawings.map(d => d.id));
          requireNative(changed.size === cmd.drawings.length);
          for (const { id: key, value } of cmd.drawings) {
            const old = next.get(key);
            requireNative(isDeepStrictEqual(value, actual.get(key) ?? null) && !isDeepStrictEqual(value, old?.native ?? null));
            if (!value) next.delete(key);
            else next.set(key, drawing(key, value, revision, old));
          }
        } else if (before || after) {
          if (cmd.type === "card.move" && cmd.native) applyDrawing(doc, cmd.native.update, after!);
          else changeRef(doc, before, after);
          const shapes = elements(tree(doc).surface);
          for (const row of beforeDrawings) {
            const moved = next.get(row.id)!;
            if (row.native.xywh !== moved.native.xywh) shapes.get(row.id)!.set("xywh", moved.native.xywh);
          }
        }
        verifyBoard(doc, allCards.values(), next);
      }, store.canvas.take(id, canvas));
      updates.push(update);
      meta.canvas = [canvas?.seq ?? 0, (canvas?.seq ?? 0) + 1];
    }
    const pairs: Pair[] = [];
    const previous = new Map(beforeDrawings.map(row => [row.id, row]));
    for (const key of new Set([...previous.keys(), ...next.keys()])) {
      const a = previous.get(key) ?? null, b = next.get(key) ?? null;
      if (!isDeepStrictEqual(a, b)) pairs.push({ before: a, after: b });
    }
    meta.drawings = pairs;
    const changedIds = projectEdit ? [id] : [
      ...((after ?? before) ? [(after ?? before)!.id] : []), ...pairs.map(p => (p.before ?? p.after)!.id),
    ];
    const receipt: Receipt = { projectId: id, commandId, revision, changedIds };
    if (before && !after) receipt.deletedIds = [before.id];
    if (after) receipt.versions = versions(after);
    const change: DesktopChange = {
      ...receipt, before: projectEdit ? base ?? null : before, after: projectEdit ? project : after,
      actor: { id: actor.id, type: "human" }, writtenAt: new Date().toISOString(), desktop: meta,
    };
    Object.assign(meta, appendAction(stack, change, n => changeAt(db, id, n)));
    meta.historyDigest = hash(JSON.stringify(stack));
    return store.commit({
      project, receipt, request: JSON.stringify(cmd), change, updates, history: stack, assets, authorize: auth,
      check() {
        expect(isDeepStrictEqual(base, projectById(id)));
        expect(isDeepStrictEqual(previousStack, store.readHistory(id)), "HISTORY_CHANGED");
        checkDrawings(db, id, originalRows, beforeDrawings);
        for (const [asset, digest] of uploadRefs) expect(getAsset(db, id, asset).hash === digest, "MEDIA_MISMATCH");
      },
    });
  }
  return { execute, read, activation };
}
