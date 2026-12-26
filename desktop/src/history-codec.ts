import { createHash } from "node:crypto";
import { isUtf8, transcode } from "node:buffer";
import { constants, zstdCompressSync, zstdDecompressSync } from "node:zlib";
import type { RowBatch } from "./verified-rows";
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

export function decode(db: Database.Database, project: string, raw: string | Buffer,
  part = (key: string) => loadPart(db, project, key)): string {
  if (typeof raw === "string") return raw;
  const recipe: Recipe = JSON.parse(raw.toString());
  if (recipe.v !== 1 || !Array.isArray(recipe.a)) throw new Error("历史配方无效");
  const bytes = Buffer.concat(recipe.a.map(item => {
    if (typeof item === "string") return Buffer.from(item);
    const value = part(item.k);
    if (!value) throw new Error("缺失历史片段");
    return value;
  }));
  if (logicalHash(project, bytes) !== recipe.sha) throw new Error("历史记录摘要不符");
  // 片段可能跨过 UTF-8 字符边界，先按原字节拼接并校验，再一次转换。
  // 随包 Node 的 ICU 批量转换显著减少长中文历史的逐字节解码成本。
  if (!isUtf8(bytes)) throw new Error("历史记录编码无效");
  return bytes.length >= 16384 ? transcode(bytes, "utf8", "utf16le").toString("utf16le") : bytes.toString();
}

// 锁外取完整 JSON 字符串 token 并压缩。锁内只核已有内容并写入本次实际引用的片段。
export function prepareRecord(project: string, text: string) {
  const pieces: Recipe["a"] = [];
  const parts = new Map<string, { bytes: Buffer; data: Buffer }>();
  let offset = 0, start = -1;
  // 输入来自 JSON.stringify。逐个找引号，避免大原件的单个长字符串耗尽正则栈。
  // 引号前有奇数个连续反斜杠时，它仍在字符串内（包括被再次编码的请求）。
  for (let end = text.indexOf('"'); end !== -1; end = text.indexOf('"', end + 1)) {
    if (start < 0) { start = end; continue; }
    let escaped = end;
    while (text[escaped - 1] === "\\") escaped--;
    if ((end - escaped) % 2) continue;
    const index = start;
    start = -1;
    const token = text.slice(index, end + 1);
    if (token.length < 1024 || token.length > 8 * 1024 * 1024) continue;
    const bytes = Buffer.from(token);
    if (bytes.length > 8 * 1024 * 1024) continue;
    if (offset < index) pieces.push(text.slice(offset, index));
    const k = hash(bytes);
    pieces.push({ k });
    if (pieces.length > 65536) return text;
    offset = end + 1;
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

export function storeRecord(db: Database.Database, record: ReturnType<typeof prepareRecord>, batch?: RowBatch) {
  if (typeof record === "string") return record;
  const insert = db.prepare("INSERT INTO fw_part VALUES(?,?,?,?,?,NULL,0)");
  for (const [k, { bytes, data }] of record.parts) {
    const previous = loadPart(db, record.project, k);
    if (previous) {
      if (!bytes.equals(previous)) throw new Error("历史片段冲突");
    } else {
      const code = data === bytes ? "plain" : "zstd";
      insert.run(record.project, k, bytes.length, code, data);
      batch?.put("fw_part", record.project, k, bytes.length, code, data, null, 0);
      if (batch && !loadPart(db, record.project, k)?.equals(bytes)) throw new Error("新写片段校验失败");
    }
  }
  return record.recipe;
}

// 仅供同一只读事务的完整校验。换研究或结束事务即释放，按实际解压后字节计。
export function scanRecords(db: Database.Database) {
  const parts = new Map<string, Buffer>();
  let scope = "", size = 0;
  return (project: string, raw: string | Buffer) => {
    if (project !== scope) { parts.clear(); size = 0; scope = project; }
    return decode(db, project, raw, key => {
      const cached = parts.get(key);
      if (cached) return cached;
      const value = loadPart(db, project, key);
      if (!value) return;
      while (size + value.length > 32 * 1024 * 1024) {
        const oldest = parts.keys().next().value!;
        size -= parts.get(oldest)!.length;
        parts.delete(oldest);
      }
      // 子片不能牵连缓存整页。
      const own = value.byteLength === value.buffer.byteLength ? value : Buffer.from(value);
      parts.set(key, own);
      size += own.length;
      return own;
    });
  };
}
