import assert from "node:assert/strict";
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import type Database from "better-sqlite3";

// SQLite 可能忽略损坏的 WAL 并返回更早的主库。对照 WAL 格式 4.1–4.2 和
// SQLite 3.53 的只观察 checkpoint，确认所有同代提交帧都在读视图内。
export function verifyWal(db: Database.Database, path: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const size = fstatSync(fd).size;
    if (!size) return;
    const header = Buffer.alloc(32);
    assert.equal(readSync(fd, header, 0, 32, 0), 32, "WAL 头不完整");
    const magic = header.readUInt32BE();
    assert.ok(magic === 0x377f0682 || magic === 0x377f0683, "WAL 头不符");
    assert.equal(header.readUInt32BE(4), 3007000);
    const pageSize = header.readUInt32BE(8);
    assert.equal(pageSize, db.pragma("page_size", { simple: true }));
    const word = (offset: number) => magic & 1 ? header.readUInt32BE(offset) : header.readUInt32LE(offset);
    let a = 0, b = 0;
    for (let offset = 0; offset < 24; offset += 8) {
      a = (a + word(offset) + b) >>> 0;
      b = (b + word(offset + 4) + a) >>> 0;
    }
    assert.ok(header.readUInt32BE(24) === a && header.readUInt32BE(28) === b, "WAL 头校验失败");
    const [{ log }] = db.pragma("wal_checkpoint(NOOP)") as [{ log: number }];
    assert.ok(log >= 0, "WAL 不可用");
    const frame = Buffer.alloc(16);
    // 跳过已被 SQLite 验证的前缀。未提交尾帧和之前轮次遗留帧不构成提交。
    for (let offset = 32 + log * (pageSize + 24); offset + frame.length <= size; offset += pageSize + 24) {
      assert.equal(readSync(fd, frame, 0, frame.length, offset), frame.length);
      // SQLite 重用 WAL 时递增 salt-1 并更新 salt-2。只坏一个盐不能当成上轮残留。
      const sameGeneration = frame.readUInt32BE(8) === header.readUInt32BE(16) ||
        frame.readUInt32BE(12) === header.readUInt32BE(20);
      if (sameGeneration && frame.readUInt32BE(4)) {
        throw new Error("WAL 提交帧未恢复");
      }
    }
  } finally { closeSync(fd); }
}
