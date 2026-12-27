import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import type Database from "better-sqlite3";
import { hash } from "./history-codec";

type Field = string | number | Buffer | null;
type Key = string | number;
type Keys = Map<string, number[]>;
export type Inventory = Map<string, string>;

function primaryKeys(db: Database.Database) {
  const columns = db.prepare<[string], number>("SELECT cid FROM pragma_table_info(?) WHERE pk>0 ORDER BY pk").pluck();
  const tables = db.prepare<[], string>("SELECT name FROM sqlite_schema WHERE type='table'").pluck();
  const keys: Keys = new Map();
  for (const table of tables.all()) {
    const ids = columns.all(table);
    assert.ok(ids.length, "W3 表缺少主键");
    keys.set(table, ids);
  }
  return keys;
}

const keyOf = (table: string, keys: Key[]) => JSON.stringify([table, ...keys]);
// SQLite 列按固定顺序读取。JSON 只编码整数、文本和 null；BLOB 绑定类别、原长和字节。
const rowHash = (row: Field[]) => hash(JSON.stringify(row.map(value =>
  Buffer.isBuffer(value) ? ["blob", value.length, hash(value)] : value)));

type MovedRows = Map<string, { first: string; last: string }>;

export function inventory(db: Database.Database, moved?: MovedRows) {
  const prior = db.prepare<[string, string, string, string], string>(
    "SELECT json_replace(?, '$.item', json(?)) WHERE (? -> '$.item') = ?").pluck();
  const rows: Inventory = new Map();
  for (const [table, ids] of primaryKeys(db)) {
    const scan = db.prepare<[], Field[]>("SELECT * FROM " + table).raw();
    for (const row of scan.iterate()) {
      const key = keyOf(table, ids.map(i => row[i] as Key));
      assert.ok(!rows.has(key), "W3 主键重复");
      const movement = moved?.get(key);
      if (movement) {
        // 只在原有全表核对阶段取完整行。以首个 item 还原整行，核对未动字节的原始摘要。
        const text = row[2] as string;
        const original = prior.get(text, movement.first, text, movement.last);
        assert.ok(original, "几何与末版不一致");
        row[2] = original;
      }
      rows.set(key, rowHash(row));
    }
  }
  return rows;
}

// 正式命令从“应写什么”生成期望，在提交前逐行回读。只有 COMMIT 成功后才更新
// 内存清单。故障回滚、外部写入、低层维护及最终未声明差异均不能取得日常快开凭据。
export class VerifiedRows {
  private readonly keys: Keys;
  private readonly reads = new Map<string, Database.Statement<Key[], Field[]>>();
  private readonly initialVersion: unknown;
  readonly moved: MovedRows = new Map();
  valid = true;
  changed = false;

  constructor(private db: Database.Database, readonly rows: Inventory) {
    this.initialVersion = db.pragma("data_version", { simple: true });
    this.keys = primaryKeys(db);
  }

  canPublish() {
    return this.valid && this.changed && this.db.pragma("data_version", { simple: true }) === this.initialVersion &&
      !this.db.prepare("SELECT 1 FROM sessions LIMIT 1").get();
  }

  batch() {
    const verified = new Map<string, string | undefined>();
    let movement: { key: string; first: string; last: string } | undefined;
    const verify = (table: string, keys: Key[], expected?: Field[]) => {
      let read = this.reads.get(table);
      if (!read) {
        const names = this.db.prepare<[string], string>("SELECT name FROM pragma_table_info(?) WHERE pk>0 ORDER BY pk")
          .pluck().all(table);
        read = this.db.prepare<Key[], Field[]>("SELECT * FROM " + table + " WHERE " + names.map(k => k + "=?").join(" AND ")).raw();
        this.reads.set(table, read);
      }
      const row = read.get(...keys);
      assert.deepEqual(row, expected, "W3 事务实存结果与预期不符 " + table);
      verified.set(keyOf(table, keys), row && rowHash(row));
    };
    return {
      move: (id: string, project: string, first: string, last: string) => {
        const key = keyOf("mapping_cards", [id]);
        const current = this.db.prepare<[string, string], string>(
          "SELECT value -> '$.item' FROM mapping_cards WHERE id=? AND project_id=?").pluck().get(id, project);
        if (current !== last || this.db.pragma("data_version", { simple: true }) !== this.initialVersion ||
            !this.rows.has(key) || (this.moved.get(key)?.last ?? first) !== first) throw new Error("CONFLICT");
        movement = { key, first: this.moved.get(key)?.first ?? first, last };
      },
      put: (table: string, ...row: Field[]) => verify(table, this.keys.get(table)!.map(i => row[i] as Key), row),
      remove: (table: string, ...keys: Key[]) => verify(table, keys),
      publish: () => {
        if (movement) this.moved.set(movement.key, { first: movement.first, last: movement.last });
        for (const [key, digest] of verified) {
          this.moved.delete(key);
          if (digest) this.rows.set(key, digest);
          else this.rows.delete(key);
        }
        this.changed = true;
      },
    };
  }
}
export type RowBatch = ReturnType<VerifiedRows["batch"]>;

// 这是已启用本机工作台的同字节识别记录。它不证明外部来源，也不供恢复、导入或迁移复用。
export function fileDigest(file: string) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  const sha = createHash("sha256");
  const block = Buffer.allocUnsafe(1024 * 1024);
  try {
    const before = fstatSync(fd, { bigint: true });
    let size = 0;
    for (;;) {
      const n = readSync(fd, block);
      if (!n) break;
      sha.update(block.subarray(0, n));
      size += n;
    }
    const after = fstatSync(fd, { bigint: true });
    assert.ok(before.ctimeNs === after.ctimeNs && BigInt(size) === after.size, "工作台检查期间文件变化");
    return [size, sha.digest("hex")];
  } finally { closeSync(fd); }
}

export function verification(path: string, activation: string, schema: string) {
  // 几何增量扩展了历史格式。旧版不能凭同一份 DDL 跳过这类操作的重演。
  const record = (digest: (string | number)[]) => JSON.stringify(["forkwise.w3.verified.2", activation, schema, ...digest]);
  const safe = () => {
    const info = lstatSync(path, { throwIfNoEntry: false });
    return !info || info.isFile() && info.uid === process.getuid?.() && info.nlink === 1 &&
      !(info.mode & 0o077) && info.size < 1024 && readFileSync(path, "utf8").startsWith('["forkwise.w3.verified.');
  };
  return {
    matches(file: string) {
      return safe() && !!lstatSync(path, { throwIfNoEntry: false }) && readFileSync(path, "utf8") === record(fileDigest(file));
    },
    publish(attempt: string, digest: (string | number)[]) {
      if (!safe()) return;
      const temp = path + "." + attempt;
      writeFileSync(temp, record(digest), { flag: "wx", mode: 0o600 });
      try { renameSync(temp, path); }
      catch (error) { unlinkSync(temp); throw error; }
    },
  };
}
