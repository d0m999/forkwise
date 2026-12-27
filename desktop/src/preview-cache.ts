import { randomUUID } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import Database from "better-sqlite3";
import { createCanvas } from "@napi-rs/canvas";
import { rasterImage } from "../../backend/src/services/raster-image";
import type { CardIndex } from "./commands";
import { hash } from "./history-codec";
import { getAsset } from "./objects";
import { imageIds, limitPreview, previewBytes, type Preview, type PreviewItem } from "./preview-slice";

const rule = 2, size = 384;
const targetBytes = 256 * 1024 * 1024;
type Entry = { project: string; doc: string; version: string; payload: string; checksum: string; touched: number };
const checksum = (project: string, doc: string, version: string, payload: string) =>
  hash(JSON.stringify([rule, project, doc, version, payload]));

function usage(db: Database.Database) {
  return db.prepare<[], number>(`SELECT
    coalesce((SELECT sum(length(CAST(payload AS BLOB))) FROM slices),0) +
    coalesce((SELECT sum(length(bytes)) FROM thumbnails),0)`).pluck().get()!;
}
function orphaned(db: Database.Database) {
  db.exec(`DELETE FROM thumbnails AS t WHERE NOT EXISTS
    (SELECT 1 FROM refs WHERE project=t.project AND asset=t.asset)`);
}

function openCache(profile: string) {
  const root = join(profile, "Canvas Previews");
  const name = "previews.sqlite";
  const file = join(root, name);
  if (!lstatSync(root, { throwIfNoEntry: false })) mkdirSync(root, { mode: 0o700 });
  const info = lstatSync(root);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) || !(info.mode & 0o200)) {
    throw new Error("CACHE_DIRECTORY");
  }
  for (const entry of readdirSync(root)) {
    const stat = lstatSync(join(root, entry));
    if (![name, name + "-journal"].includes(entry) || !stat.isFile() || stat.nlink !== 1 ||
        stat.uid !== process.getuid?.() || (stat.mode & 0o077) || !(stat.mode & 0o200)) throw new Error("CACHE_FILE");
  }
  const fresh = !lstatSync(file, { throwIfNoEntry: false });
  if (fresh) closeSync(openSync(file, "wx", 0o600));
  const db = new Database(file, { nativeBinding: join(__dirname, "better_sqlite3.node"), fileMustExist: true, timeout: 0 });
  try {
    db.pragma("trusted_schema=OFF");
    db.pragma("foreign_keys=ON");
    if (fresh) db.exec(`
      PRAGMA application_id=1179472721;
      CREATE TABLE slices(project TEXT,doc TEXT,version TEXT,payload TEXT,checksum TEXT,touched INTEGER,PRIMARY KEY(project,doc));
      CREATE TABLE thumbnails(project TEXT,asset TEXT,spec INTEGER,bytes BLOB,checksum TEXT,PRIMARY KEY(project,asset));
      CREATE TABLE refs(project TEXT,doc TEXT,asset TEXT,PRIMARY KEY(project,doc,asset),
        FOREIGN KEY(project,doc) REFERENCES slices(project,doc) ON DELETE CASCADE);
      CREATE INDEX ref_asset ON refs(project,asset);
      CREATE INDEX lru ON slices(touched);`);
    if (db.pragma("application_id", { simple: true }) !== 1179472721) throw new Error("CACHE_FILE");
    return db;
  } catch (error) { db.close(); throw error; }
}

export class PreviewCache {
  private db?: Database.Database;
  private failed = false;
  private clearPending = false;
  private readonly pending: string;
  private readonly epochs = new Map<string, string>();
  private readonly deleted = new Map<string, number>();
  private generation = 0;
  private readonly sources = new Map<string, string>();
  private readonly revoked = new Set<string>();

  constructor(private profile: string, private main: Database.Database, private activation: string,
    private current: (project: string, doc: string) => CardIndex | undefined) {
    this.pending = join(profile, "Canvas Preview Cleanup");
  }

  // 撤权时缓存库可能正被占用。只记不可逆的范围摘要，不把清理凭据和正文放在一起。
  private markers() {
    if (!lstatSync(this.pending, { throwIfNoEntry: false })) return [];
    const root = lstatSync(this.pending);
    if (!root.isDirectory() || root.uid !== process.getuid?.() || root.mode & 0o077) throw new Error("CACHE_DIRECTORY");
    const entries = readdirSync(this.pending);
    for (const name of entries) {
      const stat = lstatSync(join(this.pending, name));
      if (!/^(clear|[a-f0-9]{64})$/.test(name) || !stat.isFile() || stat.nlink !== 1 ||
          stat.uid !== process.getuid?.() || stat.mode & 0o077 || stat.size) throw new Error("CACHE_FILE");
    }
    return entries;
  }

  private mark(name: string) {
    try {
      if (!lstatSync(this.pending, { throwIfNoEntry: false })) mkdirSync(this.pending, { mode: 0o700 });
      if (!this.markers().includes(name)) closeSync(openSync(join(this.pending, name), "wx", 0o600));
    } catch { this.failed = true; this.close(); }
  }

  private source(project: string) {
    let key = this.sources.get(project);
    if (!key) {
      const origin = this.main.prepare<[string], string>("SELECT digest FROM fw_native WHERE project=? AND doc='canvas' AND seq=1")
        .pluck().get(project);
      if (!origin) throw new Error("NATIVE_MISSING");
      key = JSON.stringify([this.activation, project, origin]);
      this.sources.set(project, key);
    }
    return key;
  }

  // 故障只影响缓存。重开时先核对启用批次和现行目录，清掉崩溃前没有来得及淘汰的内容。
  private use<T>(fn: (db: Database.Database) => T) {
    if (this.failed) return;
    try {
      if (!this.db) {
        const markers = this.markers();
        if (markers.includes("clear") && !this.clearPending) throw new Error("CLEAR_UNCONFIRMED");
        const db = this.db = openCache(this.profile);
        db.transaction(() => {
          if (this.clearPending) db.exec("DELETE FROM slices; DELETE FROM thumbnails");
          const stale = db.prepare("DELETE FROM slices WHERE project=? AND doc=?");
          for (const { project, doc, version } of db.prepare<[], Entry>("SELECT project,doc,version FROM slices").all()) {
            const [activation, id] = JSON.parse(project);
            if (activation !== this.activation || this.revoked.has(id) || markers.includes(hash(JSON.stringify([activation, id]))) ||
                this.current(id, doc)?.body.versionId !== version || project !== this.source(id)) stale.run(project, doc);
          }
          orphaned(db);
        }).immediate();
        for (const name of markers) unlinkSync(join(this.pending, name));
        this.revoked.clear();
        this.clearPending = false;
      }
      return fn(this.db);
    } catch {
      this.failed = true;
      this.close();
    }
  }

  info() {
    const bytes = this.use(usage) ?? 0;
    return { bytes, failed: this.failed };
  }

  clear() {
    this.epochs.clear();
    this.clearPending = true;
    this.close();
    const info = this.retry();
    if (info.failed) this.mark("clear");
    this.clearPending = false;
    return info;
  }

  retry() {
    this.failed = false;
    return this.info();
  }

  close() {
    try { this.db?.close(); } catch { this.failed = true; }
    delete this.db;
  }

  evict(project: string, doc?: string, deleted = false) {
    if (deleted) this.deleted.set(JSON.stringify([project, doc]), ++this.generation);
    if (!doc) {
      this.epochs.delete(project);
      this.revoked.add(project);
    }
    if (!this.db && doc && !deleted) return;
    this.use(db => db.transaction(() => {
      const key = this.source(project);
      if (doc) db.prepare("DELETE FROM slices WHERE project=? AND doc=?").run(key, doc);
      else db.prepare("DELETE FROM slices WHERE project=?").run(key);
      orphaned(db);
    }).immediate());
    if (!doc && this.failed) this.mark(hash(JSON.stringify([this.activation, project])));
  }

  check(project: string, epoch: string, id: string, version: string) {
    const card = this.current(project, "body:" + id);
    const [token, serial] = epoch.split("_");
    const generation = Number(serial);
    const floor = this.deleted.get(JSON.stringify([project, "body:" + id])) ?? 0;
    if (this.epochs.get(project) !== token || !Number.isSafeInteger(generation) || generation < floor ||
        generation > this.generation || !card || card.body.versionId !== version ||
        card.appearance?.showPreview === false || card.empty) throw new Error("PREVIEW_EXPIRED");
    return card;
  }

  read(project: string, cards: CardIndex[]) {
    const epoch = this.epochs.get(project) ?? randomUUID();
    this.epochs.set(project, epoch);
    const items: PreviewItem[] = cards.map(card => ({
      id: card.id, version: card.body.versionId, thumbnails: {},
      status: card.appearance?.showPreview === false ? "off" : card.empty ? "empty" : "waiting",
    }));
    const docs = items.filter(item => item.status === "waiting").map(item => "body:" + item.id);
    if (docs.length) this.use(db => {
      const key = this.source(project);
      const rows = db.prepare<[string, string], Entry>(`SELECT * FROM slices WHERE project=?
        AND doc IN (SELECT value FROM json_each(?))`).all(key, JSON.stringify(docs));
      const hits = new Map(rows.map(row => [row.doc, row]));
      const touched: string[] = [];
      const photos = new Set<string>();
      const now = Date.now();
      for (const item of items) {
        const row = hits.get("body:" + item.id);
        if (!row || row.version !== item.version || row.checksum !== checksum(key, row.doc, row.version, row.payload)) continue;
        const preview: Preview = JSON.parse(row.payload);
        item.status = "ready";
        item.preview = preview;
        for (const id of imageIds(preview.snapshot)) photos.add(id);
        if (now - row.touched >= 60_000) touched.push(row.doc);
      }
      if (photos.size) {
        const pictures = db.prepare<[string, number, string], { asset: string; bytes: Buffer; checksum: string }>(
          "SELECT asset,bytes,checksum FROM thumbnails WHERE project=? AND spec=? AND asset IN (SELECT value FROM json_each(?))")
          .all(key, size, JSON.stringify([...photos]));
        const ready = new Map(pictures.filter(p => p.checksum === hash(p.bytes)).map(p => [p.asset, p.bytes.toString("base64")]));
        for (const item of items) if (item.preview) {
          for (const id of imageIds(item.preview.snapshot)) if (ready.has(id)) item.thumbnails[id] = ready.get(id)!;
        }
      }
      if (touched.length) db.prepare("UPDATE slices SET touched=? WHERE project=? AND doc IN (SELECT value FROM json_each(?))")
        .run(now, key, JSON.stringify(touched));
    });
    return { epoch: epoch + "_" + this.generation, items };
  }

  put(project: string, card: CardIndex, preview: Preview) {
    const { snapshot } = preview;
    const { id: doc, versionId: version } = card.body;
    if (snapshot.workspaceId !== project || snapshot.pageId !== doc || Buffer.byteLength(JSON.stringify(snapshot)) > previewBytes ||
        !isDeepStrictEqual(limitPreview(snapshot).snapshot, snapshot)) throw new Error("INVALID_PREVIEW");
    const payload = JSON.stringify(preview);
    this.use(db => db.transaction(() => {
      const key = this.source(project);
      db.prepare("INSERT OR REPLACE INTO slices VALUES(?,?,?,?,?,?)")
        .run(key, doc, version, payload, checksum(key, doc, version, payload), Date.now());
      const link = db.prepare("INSERT INTO refs VALUES(?,?,?)");
      for (const id of imageIds(snapshot)) link.run(key, doc, id);
      this.collect(db);
    }).immediate());
  }

  async thumbnail(project: string, asset: string, validate: () => void) {
    const source = getAsset(this.main, project, asset);
    const { image, width, height } = rasterImage(Buffer.from(source.base64, "base64"), source.mime);
    await image.decode();
    const scale = Math.min(1, size / Math.max(width, height));
    const canvas = createCanvas(Math.max(1, Math.round(scale * width)), Math.max(1, Math.round(scale * height)));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    const bytes = canvas.toBuffer("image/png");
    validate();
    this.use(db => db.transaction(() => {
      db.prepare("INSERT OR REPLACE INTO thumbnails VALUES(?,?,?,?,?)")
        .run(this.source(project), asset, size, bytes, hash(bytes));
      this.collect(db);
    }).immediate());
    return bytes.toString("base64");
  }

  private collect(db: Database.Database) {
    orphaned(db);
    const remove = db.prepare("DELETE FROM slices WHERE rowid IN (SELECT rowid FROM slices ORDER BY touched,rowid LIMIT 1)");
    while (usage(db) > targetBytes && remove.run().changes) orphaned(db);
  }
}
