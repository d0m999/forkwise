import assert from "node:assert/strict";
import {
  closeSync, constants, copyFileSync, lstatSync, mkdirSync, openSync, readdirSync,
  readFileSync, writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { clearAdmission, identity } from "./admission-files";
import { verifyWal } from "./wal";
import { isAbsolute, join } from "node:path";
import Database from "better-sqlite3";
import { reconcile } from "./reconcile";
import { records } from "./records";

const binding = { nativeBinding: join(__dirname, "better_sqlite3.node") };
const ddl = readFileSync(join(__dirname, "w3.sql"), "utf8");
const filename = "workspace.sqlite";
const allowed = new Set([filename, filename + "-shm", filename + "-wal", "active.json", "lease"]);

function schema(db: Database.Database) {
  return db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name").raw().all();
}

// 即使 readonly，SQLite 也可能建 WAL 旁文件或重写 SHM。只用持有独占租约时
// 复制的主文件和 WAL 做准入，SHM 由 SQLite 在私有临时目录重建。
function admit(file: string, hasWal: boolean, dir: string, attempt: string) {
  clearAdmission(dir);
  const copy = join(dir, attempt + ".sqlite");
  try {
    copyFileSync(file, copy, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
    if (hasWal) copyFileSync(file + "-wal", copy + "-wal", constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
    const db = new Database(copy, { ...binding, fileMustExist: true, readonly: true });
    try {
      db.pragma("trusted_schema=OFF");
      db.pragma("query_only=ON");
      db.transaction(() => {
        assert.equal(db.pragma("application_id", { simple: true }), 1179472720);
        assert.equal(db.pragma("user_version", { simple: true }), 3);
        const reference = new Database(":memory:", binding);
        try {
          reference.exec(ddl);
          assert.deepEqual(schema(db), schema(reference), "工作台结构不符");
        } finally { reference.close(); }
        reconcile(db);
      }).deferred();
      if (hasWal) verifyWal(db, copy + "-wal");
    } finally { db.close(); }
  } finally {
    clearAdmission(dir, attempt);
  }
}

export function openWorkspace(profile: string, attempt = randomBytes(16).toString("hex")) {
  if (!isAbsolute(profile) || !lstatSync(profile).isDirectory()) throw new Error("桌面目录无效");
  if (!/^[a-f0-9]{32}$/.test(attempt)) throw new Error("工作台检查编号无效");
  const root = join(profile, "Workspace");
  const stage = join(profile, "Workspace Admission");
  const file = join(root, filename);
  const marker = join(root, "active.json");
  const lock = join(root, "lease");
  const fresh = !lstatSync(root, { throwIfNoEntry: false });
  if (fresh) {
    mkdirSync(stage, { mode: 0o700 });
    mkdirSync(root, { mode: 0o700 });
    closeSync(openSync(lock, "wx", 0o600));
    closeSync(openSync(file, "wx", 0o600));
  }
  const dir = lstatSync(root);
  if (!dir.isDirectory() || dir.uid !== process.getuid?.() || (dir.mode & 0o077)) throw new Error("工作台目录不安全");
  const entries = readdirSync(root);
  for (const name of entries) {
    const info = lstatSync(join(root, name));
    if (!allowed.has(name) || !info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || (info.mode & 0o077)) {
      throw new Error("工作台包含旧资料或不安全文件");
    }
  }
  const activation = () => ({ phase: "active", directory: identity(root), target: identity(file), lease: identity(lock), stage: identity(stage) });
  const expected = activation();
  if (!fresh) {
    assert.deepEqual(JSON.parse(readFileSync(marker, "utf8")), expected, "工作台未启用或身份不符");
    assert.ok(!entries.includes(filename + "-shm") || entries.includes(filename + "-wal"), "缺少 WAL");
  }
  const lease = new Database(lock, { ...binding, fileMustExist: true, timeout: 0 });
  try {
    // 仅借助操作系统锁协调单写者，租约文件永远不存业务数据，不产生独立回滚日志。
    lease.pragma("journal_mode=MEMORY");
    lease.exec("BEGIN EXCLUSIVE");
    if (fresh) assert.equal(lstatSync(file).size, 0);
    else admit(file, entries.includes(filename + "-wal"), stage, attempt);
    assert.deepEqual(activation(), expected, "工作台已替换");
    const db = new Database(file, { ...binding, fileMustExist: true });
    try {
      db.pragma("trusted_schema=OFF");
      db.pragma("foreign_keys=ON");
      assert.equal(db.pragma("journal_mode=WAL", { simple: true }), "wal");
      if (fresh) {
        db.transaction(() => db.exec(ddl)).immediate();
        db.pragma("wal_checkpoint(TRUNCATE)");
        writeFileSync(marker, JSON.stringify(expected), { flag: "wx", mode: 0o600 });
      }
      return { ...records(db), close() {
        try { db.close(); } finally { lease.close(); }
      } };
    } catch (error) { db.close(); throw error; }
  } catch (error) { lease.close(); throw error; }
}
