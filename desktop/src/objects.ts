import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import type { RowBatch } from "./verified-rows";
import type Database from "better-sqlite3";
import type { MediaAsset } from "../../backend/src/mapping/contracts";
import type { DesktopChange } from "./actions";
import type { Drawing } from "./commands";
import { hash } from "./history-codec";

const kinds = ["shape", "stroke", "connector"] as const;

export function drawingRows(db: Database.Database, project: string) {
  return kinds.map(kind =>
    db.prepare<[string], [string, string]>("SELECT id,value FROM mapping_" + kind + "s WHERE project_id=? ORDER BY id")
      .raw().all(project));
}

export function readDrawings(db: Database.Database, project: string, rows = drawingRows(db, project)): Drawing[] {
  return rows.flatMap((values, i) => values.map(([id, raw]) => {
    const drawing = JSON.parse(raw) as Drawing;
    assert.ok(drawing.id === id && drawing.kind === kinds[i], "DRAWING_MISMATCH");
    return drawing;
  }));
}

export function checkDrawings(db: Database.Database, project: string, before: ReturnType<typeof drawingRows>, drawings: Drawing[]) {
  const rows = drawingRows(db, project);
  for (const [i, records] of before.entries()) {
    const now = rows[i]!;
    assert.ok(now.length === records.length && records.every(([id, raw], k) =>
      id === now[k]![0] && raw === now[k]![1]), "FOLLOWERS_CHANGED");
  }
  const attachments = db.prepare<[string], [string, string]>("SELECT item_id,value FROM mapping_attachments WHERE project_id=?")
    .raw().all(project);
  const expected = new Map(drawings.flatMap(row => row.attachment ? [[row.item.id, row.attachment] as const] : []));
  if (expected.size !== attachments.length || attachments.some(([key, raw]) => !isDeepStrictEqual(JSON.parse(raw), expected.get(key)))) {
    throw new Error("FOLLOWERS_CHANGED");
  }
}

export function writeObjects(db: Database.Database, change: DesktopChange, assets: MediaAsset[], batch?: RowBatch) {
  const id = change.projectId;
  const restore = change.desktop.type === "history.undo" || change.desktop.type === "history.redo";
  for (const pair of change.desktop.drawings) {
    const drawing = (pair.after ?? pair.before)!;
    const kind = kinds.find(k => k === drawing.kind);
    assert.ok(kind, "DRAWING_MISMATCH");
    const table = "mapping_" + kind + "s";
    const ids = "mapping_" + kind + "_ids";
    const raw = db.prepare("SELECT value FROM " + table + " WHERE project_id=? AND id=?")
      .pluck().get(id, drawing.id) as string | undefined;
    if (!isDeepStrictEqual(raw ? JSON.parse(raw) : null, pair.before)) throw new Error("FOLLOWERS_CHANGED");
    if (!pair.before) {
      if (restore) assert.ok(db.prepare("SELECT 1 FROM " + ids + " WHERE id=? AND project_id=?").get(drawing.id, id));
      else {
        // 原生选区按同一画布中的 id 找对象。已删除的卡片、形状和笔迹仍有 pose 版本，线保留 connector 版本。
        if (db.prepare("SELECT 1 FROM mapping_versions WHERE project_id=? AND domain IN ('pose','connector') AND id=?")
          .get(id, drawing.id)) throw new Error("IDENTITY_USED");
        db.prepare("INSERT INTO " + ids + " VALUES(?,?)").run(drawing.id, id);
      }
      batch?.put(ids, drawing.id, id);
    }
    db.prepare("DELETE FROM " + table + " WHERE id=? AND project_id=?").run(drawing.id, id);
    if (pair.after) {
      const raw = JSON.stringify(pair.after);
      db.prepare("INSERT INTO " + table + " VALUES(?,?,?)").run(drawing.id, id, raw);
      batch?.put(table, drawing.id, id, raw);
    } else batch?.remove(table, drawing.id);
    if (drawing.kind === "connector") continue;
    db.prepare("DELETE FROM mapping_attachments WHERE project_id=? AND item_id=?").run(id, drawing.item.id);
    if (pair.after?.attachment) {
      const raw = JSON.stringify(pair.after.attachment);
      db.prepare("INSERT INTO mapping_attachments VALUES(?,?,?)").run(id, drawing.item.id, raw);
      batch?.put("mapping_attachments", id, drawing.item.id, raw);
    } else batch?.remove("mapping_attachments", id, drawing.item.id);
  }
  for (const entry of change.desktop.media) {
    const asset = assets.find(a => a.id === entry.id);
    if (!asset || asset.hash !== entry.hash) throw new Error("MEDIA_MISSING");
    const raw = JSON.stringify(asset);
    const request = JSON.stringify([change.commandId, asset.id, asset.hash]);
    db.prepare("INSERT INTO mapping_assets VALUES(?,?,?)").run(id, asset.id, raw);
    batch?.put("mapping_assets", id, asset.id, raw);
    db.prepare("INSERT INTO mapping_media_tickets VALUES(?,?,?,?,?,?)")
      .run(id, entry.ticket, entry.card, entry.block, "committed", request);
    batch?.put("mapping_media_tickets", id, entry.ticket, entry.card, entry.block, "committed", request);
  }
}

export function getAsset(db: Database.Database, project: string, id: string) {
  const record = db.prepare("SELECT value FROM mapping_assets WHERE project_id=? AND id=?")
    .pluck().get(project, id) as string | undefined;
  if (!record) throw new Error("MEDIA_MISSING");
  const asset: MediaAsset = JSON.parse(record);
  if (asset.id !== id || hash(Buffer.from(asset.base64, "base64")) !== asset.hash) throw new Error("MEDIA_CORRUPT");
  return asset;
}
