import { createHash } from "node:crypto";
import { constants, zstdCompressSync, zstdDecompressSync } from "node:zlib";
import type Database from "better-sqlite3";

export const hash = (input: string | Uint8Array) => createHash("sha256").update(input).digest("hex");
const logicalHash = (project: string, bytes: Buffer) =>
  createHash("sha256").update(JSON.stringify([project, bytes.length])).update(bytes).digest("hex");

type Part = { k: string; code: string; n: number; data: Buffer; pg: string; off: number; total: number; page: Buffer };
type Recipe = { v: number; sha: string; a: (string | { k: string })[] };

function loadPart(db: Database.Database, project: string, key: string) {
  const part = db.prepare(`SELECT b.*,g.n AS total,g.data AS page FROM fw_part b
    LEFT JOIN fw_page g ON b.p=g.p AND b.pg=g.pg WHERE b.p=? AND b.k=?`).get(project, key) as Part | undefined;
  if (!part) return;
  let bytes: Buffer;
  if (part.code === "plain") bytes = part.data;
  else if (part.code === "zstd") bytes = zstdDecompressSync(part.data, { maxOutputLength: part.n });
  else {
    if (hash(part.page) !== part.pg) throw new Error("历史页摘要不符");
    const page = zstdDecompressSync(part.page, { maxOutputLength: part.total });
    if (page.length !== part.total) throw new Error("历史页长度不符");
    bytes = page.subarray(part.off, part.off + part.n);
  }
  if (bytes.length !== part.n || hash(bytes) !== key) throw new Error("历史片段损坏");
  return bytes;
}

export function decode(db: Database.Database, project: string, raw: string | Buffer): string {
  if (typeof raw === "string") return raw;
  const recipe: Recipe = JSON.parse(raw.toString());
  if (recipe.v !== 1 || !Array.isArray(recipe.a)) throw new Error("历史配方无效");
  const bytes = Buffer.concat(recipe.a.map(item => {
    if (typeof item === "string") return Buffer.from(item);
    const value = loadPart(db, project, item.k);
    if (!value) throw new Error("缺失历史片段");
    return value;
  }));
  if (logicalHash(project, bytes) !== recipe.sha) throw new Error("历史记录摘要不符");
  return bytes.toString();
}

// 锁外取完整 JSON 字符串 token 并压缩。锁内只核已有内容并写入本次实际引用的片段。
export function prepareRecord(project: string, text: string) {
  const pieces: Recipe["a"] = [];
  const parts = new Map<string, { bytes: Buffer; data: Buffer }>();
  let offset = 0;
  for (const match of text.matchAll(/"(?:[^"\\]|\\.)*"/gs)) {
    const token = match[0];
    if (token.length < 1024) continue;
    const bytes = Buffer.from(token);
    if (bytes.length > 8 * 1024 * 1024) continue;
    if (offset < match.index) pieces.push(text.slice(offset, match.index));
    const k = hash(bytes);
    pieces.push({ k });
    if (pieces.length > 65536) return text;
    offset = match.index + token.length;
    const prior = parts.get(k);
    if (prior) {
      if (!prior.bytes.equals(bytes)) throw new Error("历史片段冲突");
    } else {
      const packed = zstdCompressSync(bytes, { params: { [constants.ZSTD_c_compressionLevel]: 3 } });
      parts.set(k, { bytes, data: packed.length < bytes.length ? packed : bytes });
    }
  }
  if (!offset) return text;
  if (offset < text.length) pieces.push(text.slice(offset));
  if (pieces.length > 65536) return text;
  const recipe = Buffer.from(JSON.stringify({ v: 1, a: pieces, sha: logicalHash(project, Buffer.from(text)) }));
  return { project, parts, recipe };
}

export function storeRecord(db: Database.Database, record: ReturnType<typeof prepareRecord>) {
  if (typeof record === "string") return record;
  const insert = db.prepare("INSERT INTO fw_part VALUES(?,?,?,?,?,NULL,0)");
  for (const [k, { bytes, data }] of record.parts) {
    const previous = loadPart(db, record.project, k);
    if (previous) {
      if (!bytes.equals(previous)) throw new Error("历史片段冲突");
    } else {
      insert.run(record.project, k, bytes.length, data === bytes ? "plain" : "zstd", data);
    }
  }
  return record.recipe;
}
