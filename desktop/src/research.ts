import { SearchLibraries } from "../../backend/src/mapping/search-language";
import { searchProject } from "../../backend/src/mapping/search";
import { readSearchState } from "../../backend/src/mapping/search-state";
import { readTags } from "../../backend/src/mapping/tags";
import { tagChanges, type TagChanges } from "./tag-changes";
import { searchSegments } from "./search-content";
import type { CardDirectory } from "./card-directory";
import type { PreviewCache } from "./preview-cache";
import { graphemes, imageIds } from "./preview-slice";
import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Card, MediaAsset, Project, Receipt } from "../../backend/src/mapping/contracts";
import { attachmentMotions } from "../../backend/src/mapping/attachment-motion";
import { measuredCardLayout } from "../../backend/src/mapping/card-layout";
import { hasPreview, versions } from "./card-directory";
import { DEFAULT_APPEARANCE, DEFAULT_PREVIEW_HEIGHT, INITIAL_CARD_SIZE } from "../../backend/src/mapping/presentation-values";
import { rasterImage } from "../../backend/src/services/raster-image";
import { appendAction, cardIn, type DesktopChange, type Pair } from "./actions";
import {
  CacheCommand, Command, Endpoint, LayoutCommand, Query, connectorVersions, followerVersions, type Drawing, type QueryResults, type Research, type SearchResponse, type Stack, type Upload,
} from "./commands";
import { applyDrawing, canvasUpdate, changeRef, newAnnotation, pageUpdate, restoreBoard, verifyBoard, xywh } from "./documents";
import { cardExcerpt, editorPage, elements, projectDrawings, requireNative, tree } from "./blocks";
import { decode, hash } from "./history-codec";
import { readNative, type NativeInput } from "./native-chain";
import { checkDrawings, drawingRows, getAsset, readDrawings } from "./objects";
import { movedLabels } from "./connector-labels";
import { changeAt, type records } from "./records";

// 会话短期有效。主体、原请求及启用批次持久独立，跨端口重连不改变命令归属。
export interface Authority {
  id: string;
  validate(project?: string, creating?: boolean): void;
}

const publicTip = (tip: ReturnType<typeof readNative>) => ({ ...tip, state: Buffer.from(tip.state).toString("base64") });
function expect(ok: unknown, code = "CONFLICT"): asserts ok {
  if (!ok) throw new Error(code);
}

// 标题和正文共用同一预览规则，无图注的图片也占用预览高度。
function cardLayout(card: Card, necessaryHeight: number) {
  const policy = card.item.heightPolicy;
  if (!policy || policy.manualHeight !== null) return measuredCardLayout(card, necessaryHeight);
  const visible = hasPreview(card);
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
  requireNative(!previous || previous.native.type === native.type);
  if (native.type === "connector") {
    const source = Endpoint.safeParse(native.source), target = Endpoint.safeParse(native.target);
    requireNative(source.success && target.success && (!source.data.id || source.data.id !== target.data.id));
    return { id, kind: "connector", versionId: randomUUID(), native: { ...native, source: source.data, target: target.data } };
  }
  const coords = JSON.parse(String(native.xywh));
  requireNative(Array.isArray(coords) && coords.length === 4 && coords.every(Number.isFinite));
  const [x, y, width, height] = coords;
  requireNative(width > 0 && height > 0);
  const stroke = native.type === "brush" || native.type === "highlighter";
  if (stroke) requireNative(Array.isArray(native.points) && native.points.length &&
    native.points.every(p => Array.isArray(p) && p.length >= 2 && p.every(Number.isFinite)));
  const item = { id, createdOrder: previous?.item?.createdOrder ?? order, versionId: randomUUID(), pose: { x, y, width, height } };
  return { ...previous, id, kind: stroke ? "stroke" : "shape", versionId: randomUUID(), item, native };
}

export function research(db: Database.Database, store: ReturnType<typeof records>, activation: string, active: () => boolean,
  directory: CardDirectory, previews: PreviewCache) {
  function authorize(actor: Authority, token: string, project?: string, create = false) {
    expect(actor.id && activation === token && active(), "ACTIVATION_CHANGED");
    try { actor.validate(project, create); }
    catch (error) {
      if (project && error instanceof Error && error.message === "DENIED") previews.evict(project);
      throw error;
    }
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
  const libraries = new SearchLibraries();
  const edits = new Map<string, { through: number; dates: Map<string, string> }>();
  async function search(query: Extract<Query, { type: "search" }>, actor: Authority, original: Project): Promise<SearchResponse> {
    const { projectId } = query;
    const { language, segmentation } = await libraries.load(query.retry);
    authorize(actor, query.activation, projectId);
    const project = projectById(projectId);
    expect(project?.revision === original.revision, "STALE_READ");
    expect(language && (segmentation || query.literal), "SEARCH_UNAVAILABLE");
    const directory = store.cards(project);
    const index = edits.get(projectId) ?? { through: 0, dates: new Map<string, string>() };
    if (!index.through) {
      for (const row of db.prepare<[string], { card_id: string; edited_at: string }>(
        "SELECT card_id,edited_at FROM mapping_import_edit_times WHERE project_id=?").iterate(projectId)) {
        index.dates.set(row.card_id, row.edited_at);
      }
    }
    for (let n = index.through + 1; n <= project.revision; n++) {
      const change = changeAt(db, projectId, n);
      const a = cardIn(change.before), b = cardIn(change.after);
      if (b && (!a ? !index.dates.has(b.id) : a.title !== b.title || a.body.versionId !== b.body.versionId)) {
        index.dates.set(b.id, change.writtenAt);
      }
    }
    index.through = project.revision;
    edits.set(projectId, index);
    const tags = readTags(db, projectId);
    const cards: Card[] = [];
    const pictures = new Map<string, string[]>();
    if (query.tagIds.every(id => tags.some(tag => tag.id === id && !tag.deleted))) {
      for (const item of directory.values()) {
        if (query.tagIds.some(id => !item.cardTags?.tagIds.includes(id))) continue;
        const card = currentCard(projectId, item.id);
        expect(card && card.body.versionId === item.body.versionId, "STALE_READ");
        if (card.body.blocks.some(block => block.type === "table" && Object.hasOwn((block.native as { props: object }).props, "rows"))) {
          const tip = store.readDocument(projectId, item.body.id);
          expect(tip, "NATIVE_MISSING");
          card.body.blocks = editorPage(tip.state, card.body.blocks).blocks;
        }
        pictures.set(card.id, card.body.blocks.flatMap(block => block.type === "image" ? [String(block.assetId)] : []));
        cards.push(card);
      }
    }
    const result = searchProject({ project, tags, cards }, query, language, index.dates, card => searchSegments(card.body.blocks));
    authorize(actor, query.activation, projectId);
    expect(projectById(projectId)?.revision === project.revision, "STALE_READ");
    return { ...result, results: result.results.map(({ segments, ...row }) => {
      const first = row.bodyHits[0];
      const source = first ? segments[first.segment]!.text : segments.find(segment => segment.text.trim())?.text ?? "";
      // 窄屏带图的结果只有两行。只回看命中同行的少量字素，仍按原文码元定位高亮。
      const parts = graphemes.segment(source);
      let offset = first?.start ?? 0;
      for (let i = 0; i < 8 && offset; i++) {
        const previous = parts.containing(offset - 1)!;
        if (/[\r\n\t\u2028\u2029]/.test(previous.segment)) break;
        offset = previous.index;
      }
      const end = parts.containing(Math.max(offset + 120, first?.end ?? 0) - 1);
      const limit = end ? end.index + end.segment.length : source.length;
      const images = pictures.get(row.cardId)!;
      const bodyHits = row.bodyHits.map(hit => {
        const cell = segments[hit.segment]!;
        return cell.row === undefined ? hit : { ...hit, row: cell.row, column: cell.column! };
      });
      return { ...row, bodyHits, summary: source.slice(offset, limit), offset, more: limit < source.length,
        imageCount: images.length, ...(images.length && { firstImage: images[0]! }) };
    }) };
  }

  function read(input: unknown, actor: Authority): QueryResults[keyof QueryResults] | Promise<SearchResponse> {
    const parsed = Query.safeParse(input);
    expect(parsed.success, "INVALID_QUERY");
    const query = parsed.data;
    if (query.type === "directory") return db.transaction(() => {
      authorize(actor, query.creation?.activation ?? activation);
      const permitted = (project: string, creating = false) => {
        try { actor.validate(project, creating); return true; }
        catch (failure) {
          if (!(failure instanceof Error) || failure.message !== "DENIED") throw failure;
          if (!creating) previews.evict(project);
          actor.validate(); // 整个会话失效时不返回局部目录。
          return false;
        }
      };
      const projects = db.prepare<[], Project>(projectSql + " ORDER BY rowid").all().filter(row => permitted(row.id));
      // 未提交的创建不在目录中，须与现有项目在同一次读取中核实，不能靠目录缺项推断权限。
      return query.creation ? { projects, activation, creationAllowed: permitted(query.creation.projectId, true) }
        : { projects, activation };
    }).deferred();
    if (query.type === "chat.layout") {
      authorize(actor, query.activation, "*");
      return store.chatLayout.read();
    }
    if (query.type === "preview.info") {
      authorize(actor, query.activation);
      return previews.info();
    }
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
    const cards = store.cards(project);
    if (query.type === "search") return search(query, actor, project);
    if (query.type === "search.state") return { ...readSearchState(db, projectId), projectRevision: project.revision, tags: readTags(db, projectId) };
    if (query.type === "previews") {
      // 递交请求之后可能刚删掉其中一张。只跳过已失效的身份，不能连带拒绝同批其他卡。
      const requested = query.ids.flatMap(id => cards.get(id) ?? []);
      expect(!query.ids.length || requested.length, "DELETED");
      return previews.read(projectId, requested);
    }
    if (query.type === "body.access") {
      expect(cards.get(query.id)?.body.versionId === query.version, "PREVIEW_EXPIRED");
      return true;
    }
    if (query.type === "asset") {
      const { mime, base64 } = getAsset(db, projectId, query.id);
      return { mime, base64 };
    }
    if (query.type === "body" || query.type === "preview.body") {
      if (query.type === "preview.body") previews.check(projectId, query.epoch, query.id, query.version);
      const card = currentCard(projectId, query.id);
      expect(card, "DELETED");
      const tip = store.readDocument(projectId, card.body.id);
      expect(tip, "NATIVE_MISSING");
      return { id: query.id, ...publicTip(tip), blocks: card.body.blocks, version: card.body.versionId, excerpt: cardExcerpt(card.body.blocks) };
    }
    const canvas = store.readDocument(projectId, "canvas");
    expect(canvas, "NATIVE_MISSING");
    const legacy = directory.legacy.has(projectId);
    const history: Stack = legacy ? { undo: [], redo: [] } : store.readHistory(projectId) as Stack;
    return {
      project, history, ...(legacy && { legacyHistory: true as const }), canvas: publicTip(canvas), drawings: readDrawings(db, projectId),
      cards: structuredClone([...cards.values()]), tags: readTags(db, projectId),
      deleted: history.undo.filter(a => a.type === "card.delete").map(a => ({ id: a.target, action: a.id })),
    } satisfies Research;
  }

  async function cache(input: unknown, actor: Authority) {
    const parsed = CacheCommand.safeParse(input);
    expect(parsed.success, "INVALID_PREVIEW");
    const cmd = parsed.data;
    if (cmd.type === "preview.clear" || cmd.type === "preview.retry") {
      authorize(actor, cmd.activation);
      if (cmd.type === "preview.retry") return previews.retry();
      for (const { id } of db.prepare<[], Project>(projectSql).iterate()) authorize(actor, cmd.activation, id);
      return previews.clear();
    }
    const { projectId, id, version, epoch } = cmd;
    const validate = () => {
      authorize(actor, cmd.activation, projectId);
      const project = projectById(projectId);
      expect(project, "DENIED");
      store.cards(project);
      return previews.check(projectId, epoch, id, version);
    };
    const card = validate();
    if (cmd.type === "preview.thumbnail") {
      expect(directory.permits(projectId, id, cmd.asset), "DENIED");
      return previews.thumbnail(projectId, cmd.asset, validate);
    }
    for (const asset of imageIds(cmd.preview.snapshot)) expect(directory.permits(projectId, id, asset), "DENIED");
    previews.put(projectId, card, cmd.preview);
    return previews.info();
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
    expect(!directory.legacy.has(id), "LEGACY_HISTORY");
    if (cmd.type === "search.save" || cmd.type === "search.record" || cmd.type === "search.delete" ||
        cmd.type === "search.clear" || cmd.type === "search.restore") {
      return store.commitSearch(cmd, actor.id, auth, () => prior(cmd, actor));
    }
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
    let tagEdit: TagChanges | undefined;
    const tags = readTags(db, id);
    let projectEdit = false;
    let targetCanvas: number | undefined;
    let targetPage: number | undefined;
    let travel: DesktopChange[] = [];
    const canvas = store.readDocument(id, "canvas");
    const checkFollowers = (card: Pick<Card, "item">, expected: unknown) =>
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
      const priorPose = travel[0]!.desktop.poseChange;
      if (priorPose) {
        const current = store.cards(base!).get(action.target);
        expect(current && current.id === priorPose.id && current.item.id === priorPose.before.id, "HISTORY_MISSING");
        // 中间的正文或标签操作可能已撤回并产生新版本。只还原这次几何，沿用所有现行引用。
        const desired = undo ? priorPose.before : priorPose.after;
        meta.poseChange = { id: current.id, title: current.title, body: current.body, before: current.item,
          after: { ...desired, versionId: randomUUID() } };
      } else if (action.type.startsWith("tag.") || action.type === "card.tags") {
        tagEdit = tagChanges({ original: travel[0]!, undo }, tags, store.cards(base!), key => currentCard(id, key));
      } else if (action.type === "project.rename") {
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
          if (before?.cardTags) after.cardTags = before.cardTags;
          else if (after.cardTags && !before) after.cardTags.versionId = randomUUID();
          else delete after.cardTags;
          if (action.type !== "card.preview" && before?.appearance) after.appearance = before.appearance;
          else if (after.appearance && after.appearance.versionId !== before?.appearance?.versionId) after.appearance.versionId = randomUUID();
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
            if (copy.item) copy.item.versionId = randomUUID();
            if (copy.attachment) copy.attachment.versionId = randomUUID();
            next.set(copy.id, copy);
          }
        }
      }
    } else if (cmd.type === "tag.update" || cmd.type === "tag.create" || cmd.type === "tag.delete" || cmd.type === "card.tags") {
      if (cmd.type !== "tag.update") expect(cmd.revision === base!.revision, "TAG_SCOPE_CHANGED");
      tagEdit = tagChanges(cmd, tags, store.cards(base!), key => currentCard(id, key));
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
      // 普通图形和文字共用 shape 身份表。只有同研究历史能证明原对象确为独立文字。
      const entry = cmd.drawings.length === 1 && cmd.drawings[0];
      if (canvas?.digest !== cmd.previous && entry && entry.value?.type === "text" && !next.has(entry.id)) {
        const version = db.prepare("SELECT value FROM mapping_versions WHERE project_id=? AND domain='shape' AND id=? LIMIT 1")
          .pluck().get(id, entry.id) as Buffer | string | undefined;
        if (version !== undefined && JSON.parse(decode(db, id, version)).native?.type === "text") throw new Error("TEXT_DELETED");
      }
      expect(canvas && canvas.digest === cmd.previous);
    } else if (cmd.type === "card.move") {
      const current = store.cards(base!).get(cmd.id);
      expect(current, "DELETED");
      const item = current.item;
      expect(cmd.expected === item.versionId && (!cmd.native || cmd.native.previous === canvas?.digest));
      checkFollowers(current, cmd.followers);
      const pose = { ...item.pose, x: cmd.x, y: cmd.y, ...(cmd.size && { width: cmd.size.width, height: cmd.size.height }) };
      expect(!isDeepStrictEqual(pose, item.pose), "NO_CHANGE");
      const moved = { ...item, pose, versionId: randomUUID() };
      if (cmd.size) {
        const { layout } = cmd.size;
        const policy = item.heightPolicy;
        const necessaryHeight = layout ? layout.titleHeight + (current.cardTags?.tagIds.length ? 26 : 0) :
          policy?.necessaryHeight ?? 52;
        expect(pose.height >= necessaryHeight, "INVALID_SIZE");
        if (layout?.widthOnly) {
          const floor = policy?.manualHeight ?? policy?.previewFloor ?? item.pose.height;
          expect(pose.height === Math.max(floor, necessaryHeight), "INVALID_SIZE");
          moved.heightPolicy = { ...(policy ?? { manualHeight: floor }), necessaryHeight };
        } else moved.heightPolicy = { necessaryHeight, manualHeight: pose.height };
      }
      meta.poseChange = { id: current.id, title: current.title, body: current.body, before: item, after: moved };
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
          const layout = cardLayout(before, cmd.layout.height + (before.cardTags?.tagIds.length ? 26 : 0));
          if (layout) {
            after.item.pose.height = layout.height;
            after.item.heightPolicy = layout.heightPolicy;
            after.item.versionId = randomUUID();
          }
        }
      } else if (cmd.type === "card.preview") {
        expect((before.appearance?.versionId ?? null) === cmd.expected && before.item.versionId === cmd.pose);
        expect((before.appearance?.showPreview ?? true) !== cmd.enabled, "NO_CHANGE");
        checkFollowers(before, cmd.followers);
        after.appearance = { id: before.appearance?.id ?? randomUUID(), versionId: randomUUID(),
          titleColor: before.appearance?.titleColor ?? DEFAULT_APPEARANCE.titleColor, showPreview: cmd.enabled };
        const layout = cardLayout(after, after.item.heightPolicy?.necessaryHeight ?? 52);
        if (layout) {
          after.item.pose.height = layout.height;
          after.item.heightPolicy = layout.heightPolicy;
          after.item.versionId = randomUUID();
        }
      } else if (cmd.type === "card.delete") {
        expect(isDeepStrictEqual(cmd.expected, versions(before)));
        checkFollowers(before, cmd.followers);
        expect(isDeepStrictEqual(cmd.connectors ?? [], connectorVersions(beforeDrawings, before.item.id)), "FOLLOWERS_CHANGED");
        after = null;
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
    const tagCards = tagEdit?.cardChanges ?? [];
    for (const { before, after } of tagCards) {
      const lines = Number(!!after.cardTags?.tagIds.length) - Number(!!before.cardTags?.tagIds.length);
      if (!lines) continue;
      const layout = cardLayout(after, Math.max(52, (before.item.heightPolicy?.necessaryHeight ?? 52) + lines * 26));
      if (layout) after.item = { ...before.item, versionId: randomUUID(),
        pose: { ...before.item.pose, height: layout.height }, heightPolicy: layout.heightPolicy };
    }
    const pose = meta.poseChange;
    const from = pose ? { item: pose.before, body: pose.body, id: pose.id } : before;
    const to = pose ? { item: pose.after, body: pose.body, id: pose.id } : after;
    const changes = from ? [{ before: from, after: to }] : tagCards;
    const movedItems = new Set<string>();
    if (!travel.length) for (const { before, after } of changes) {
      const a = before.item.pose, b = after?.item.pose ?? a;
      if (!isDeepStrictEqual(a, b)) movedItems.add(before.item.id);
      const motions = attachmentMotions(beforeDrawings.flatMap(d => d.attachment ?? []), [{
        itemId: before.item.id, dx: b.x - a.x + (b.width - a.width) / 2, dy: b.y - a.y + (b.height - a.height) / 2,
      }]);
      for (const row of beforeDrawings) {
        if (row.kind === "connector") {
          if (!after && (row.native.source.id === before.item.id || row.native.target.id === before.item.id)) next.delete(row.id);
          continue;
        }
        const motion = motions.get(row.item.id);
        if (!motion) continue;
        const copy = structuredClone(row);
        if (!after) delete copy.attachment;
        else if (motion.dx || motion.dy) {
          movedItems.add(row.item.id);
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
      !isDeepStrictEqual(from?.item.pose, to?.item.pose) || tagCards.some(p => p.before.item.pose.height !== p.after.item.pose.height) ||
      targetCanvas !== undefined && (next.size !== beforeDrawings.length ||
        beforeDrawings.some(row => !isDeepStrictEqual(row.native, next.get(row.id)?.native)));
    if (needsCanvas) {
      const allCards = new Map<string, Pick<Card, "item"> & { body: { id: string } }>(base && store.cards(base));
      if (from) allCards.delete(from.id);
      if (to) allCards.set(to.id, to);
      for (const pair of tagCards) allCards.set(pair.after.id, pair.after);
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
        } else if (from || to || tagCards.length) {
          const labels = movedLabels(doc, allCards.values(), next, movedItems);
          if (cmd.type === "card.move" && cmd.native) applyDrawing(doc, cmd.native.update, { item: to!.item, labels });
          else if (from || to) changeRef(doc, from, to);
          else for (const pair of tagCards) if (pair.before.item.pose.height !== pair.after.item.pose.height) {
            changeRef(doc, pair.before, pair.after);
          }
          const shapes = elements(tree(doc).surface);
          for (const [id, labelXYWH] of labels) {
            const line = structuredClone(next.get(id)!);
            const model = shapes.get(id)!;
            if (!isDeepStrictEqual(model.get("labelXYWH"), labelXYWH)) model.set("labelXYWH", labelXYWH);
            line.versionId = randomUUID();
            line.native.labelXYWH = labelXYWH;
            next.set(id, line);
          }
          for (const row of beforeDrawings) {
            const moved = next.get(row.id);
            if (!moved) shapes.delete(row.id);
            else if (row.native.xywh !== moved.native.xywh) shapes.get(row.id)!.set("xywh", moved.native.xywh);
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
      ...(tagEdit?.tagChange ? [tagEdit.tagChange.after.id] : []), ...tagCards.map(pair => pair.after.cardTags!.id),
      ...((to ?? from) ? [(to ?? from)!.id] : []), ...pairs.map(p => (p.before ?? p.after)!.id),
    ];
    const receipt: Receipt = { projectId: id, commandId, revision, changedIds };
    if (before && !after) receipt.deletedIds = [before.id];
    if (after) receipt.versions = versions(after);
    if (pose) receipt.versions = { ...store.cards(base!).get(pose.id)!.versions, pose: pose.after.versionId };
    const change: DesktopChange = {
      ...receipt, ...tagEdit, before: projectEdit ? base ?? null : before, after: projectEdit ? project : after,
      actor: { id: actor.id, type: "human" }, writtenAt: new Date().toISOString(), desktop: meta,
    };
    Object.assign(meta, appendAction(stack, change, n => changeAt(db, id, n)));
    meta.historyDigest = hash(JSON.stringify(stack));
    return store.commit({
      project, receipt, request: JSON.stringify(cmd), change, updates, history: stack, assets, authorize: auth,
      check() {
        expect(isDeepStrictEqual(base, projectById(id)));
        expect(isDeepStrictEqual(previousStack, store.readHistory(id)), "HISTORY_CHANGED");
        if (tagEdit) expect(isDeepStrictEqual(readTags(db, id), tags), "TAG_SCOPE_CHANGED");
        checkDrawings(db, id, originalRows, beforeDrawings);
        for (const [asset, digest] of uploadRefs) expect(getAsset(db, id, asset).hash === digest, "MEDIA_MISMATCH");
      },
    });
  }
  function saveLayout(input: unknown, actor: Authority) {
    const parsed = LayoutCommand.safeParse(input);
    expect(parsed.success, "INVALID_COMMAND");
    const { activation, patch } = parsed.data;
    store.chatLayout.save(patch, () => authorize(actor, activation, "*"));
    return true;
  }
  return { execute, read, cache, saveLayout, activation };
}
