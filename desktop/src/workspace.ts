import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  closeSync, constants, copyFileSync, lstatSync, mkdirSync, openSync, readdirSync,
  readFileSync, writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { clearAdmission, identity } from "./admission-files";
import { verifyWal } from "./wal";
import { isAbsolute, join } from "node:path";
import Database from "better-sqlite3";
import { checkCurrent, reconcile } from "./reconcile";
import { fileDigest, inventory, verification, VerifiedRows } from "./verified-rows";
import { PreviewCache } from "./preview-cache";
import { CardDirectory } from "./card-directory";
import { records } from "./records";
import { research } from "./research";
import { hash } from "./history-codec";

const binding = { nativeBinding: join(__dirname, "better_sqlite3.node") };
const ddl = readFileSync(join(__dirname, "w3.sql"), "utf8");
const filename = "workspace.sqlite";
const allowed = new Set([filename, filename + "-shm", filename + "-wal", "active.json", "lease"]);

function schema(db: Database.Database) {
  return db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name").raw().all();
}

// 即使 readonly，SQLite 也可能建 WAL 旁文件或重写 SHM。只用持有独占租约时
// 复制的主文件和 WAL 做准入，SHM 由 SQLite 在私有临时目录重建。
function inspectSnapshot<T>(file: string, hasWal: boolean, dir: string, attempt: string,
  inspect: (db: Database.Database, copy: string) => T) {
  clearAdmission(dir);
  const copy = join(dir, attempt + ".sqlite");
  try {
    if (process.platform === "darwin") {
      // 随包 Node 24 在 macOS 不实现 FICLONE。由系统 cp 请求独立的写时复制文件，
      // 不允许覆盖或把已有目录当作目的地。是否可用仍由下方的只读检查决定。
      const source = lstatSync(file, { bigint: true });
      if (lstatSync(copy, { throwIfNoEntry: false })) throw new Error("检查目标已存在");
      execFileSync("/bin/cp", ["-c", "-n", file, copy], { env: {}, stdio: "ignore" });
      const target = lstatSync(copy, { bigint: true });
      if (!target.isFile() || target.nlink !== 1n || target.uid !== source.uid || (target.mode & 0o077n) ||
          target.size !== source.size || target.dev === source.dev && target.ino === source.ino) {
        throw new Error("检查副本无效");
      }
    } else copyFileSync(file, copy, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
    if (hasWal) copyFileSync(file + "-wal", copy + "-wal", constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
    const db = new Database(copy, { ...binding, fileMustExist: true, readonly: true });
    try {
      db.pragma("trusted_schema=OFF");
      db.pragma("query_only=ON");
      db.pragma("mmap_size=268435456");
      const result = db.transaction(() => {
        assert.equal(db.pragma("application_id", { simple: true }), 1179472720);
        assert.equal(db.pragma("user_version", { simple: true }), 3);
        const reference = new Database(":memory:", binding);
        try {
          reference.exec(ddl);
          assert.deepEqual(schema(db), schema(reference), "工作台结构不符");
        } finally { reference.close(); }
        return inspect(db, copy);
      }).deferred();
      if (hasWal) verifyWal(db, copy + "-wal");
      return result;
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
  function inspectEntries() {
    const names = readdirSync(root);
    for (const name of names) {
      const info = lstatSync(join(root, name));
      if (!allowed.has(name) || !info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || (info.mode & 0o077)) {
        throw new Error("工作台包含旧资料或不安全文件");
      }
    }
    return names;
  }
  const entries = inspectEntries();
  const activation = () => ({ phase: "active", directory: identity(root), target: identity(file), lease: identity(lock), stage: identity(stage) });
  const expected = activation();
  if (!fresh) {
    assert.deepEqual(JSON.parse(readFileSync(marker, "utf8")), expected, "工作台未启用或身份不符");
    assert.ok(!entries.includes(filename + "-shm") || entries.includes(filename + "-wal"), "缺少 WAL");
  }
  const batch = JSON.stringify(expected);
  const activationId = hash(batch);
  const proof = verification(join(profile, "Workspace Verified.json"), activationId, hash(ddl));
  const lease = new Database(lock, { ...binding, fileMustExist: true, timeout: 0 });
  try {
    // 仅借助操作系统锁协调单写者，租约文件永远不存业务数据，不产生独立回滚日志。
    lease.pragma("journal_mode=MEMORY");
    lease.exec("BEGIN EXCLUSIVE");
    const files = inspectEntries();
    const wal = files.includes(filename + "-wal");
    const shm = files.includes(filename + "-shm");
    assert.ok(!shm || wal, "缺少 WAL");
    let admission = "new";
    if (fresh) assert.equal(lstatSync(file).size, 0);
    const { rows, directory } = fresh ? { rows: new Map<string, string>(), directory: new CardDirectory() } : inspectSnapshot(file, wal, stage, attempt, (db, copy) => {
      admission = !wal && !shm && proof.matches(copy) ? "verified" : "full";
      const directory = admission === "verified" ? checkCurrent(db) : reconcile(db);
      return { rows: inventory(db), directory };
    });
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
      const verified = new VerifiedRows(db, rows);
      const cache = new PreviewCache(profile, db, activationId, (project, doc) => directory.document(project, doc));
      directory.cache = cache;
      const store = records(db, verified, directory);
      const { canvas, cards: _, commitSearch: _search, chatLayout: _layout, ...workspace } = store;
      const active = () => JSON.stringify(activation()) === batch && readFileSync(marker, "utf8") === batch;
      let firstSession = true;
      function ownerSession() {
        // 对齐 AccessService 的本机 human 通配授权、时限和数据库撤权语义。
        // 服务端自己持有短会话标识。客户端无法指定主体或替换项目范围。
        const id = "local-owner";
        // 独占工作台中一次只有一个本机所有者服务。异常退出留下的旧凭据已不再有效。
        if (firstSession) {
          const expired = db.prepare<[string], string>(
            "DELETE FROM sessions WHERE actor_id=? AND type='human' RETURNING token_hash").pluck().all(id);
          for (const key of expired) verified.rows.delete(JSON.stringify(["sessions", key]));
          firstSession = false;
        }
        const tokenHash = hash(randomBytes(32));
        db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?,?)").run(tokenHash, id, "human", '["*"]',
          new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(), "{}");
        const session = db.prepare<[string, string, string], string>(
          "SELECT projects FROM sessions WHERE token_hash=? AND actor_id=? AND type='human' AND expires_at>?").pluck();
        return {
          id, validate(project?: string) {
            const scope = session.get(tokenHash, id, new Date().toISOString());
            if (!scope) throw new Error("DENIED");
            const allowed: string[] = JSON.parse(scope);
            if (project && !allowed.includes("*") && !allowed.includes(project)) throw new Error("DENIED");
          },
          close() {
            db.prepare("DELETE FROM sessions WHERE token_hash=?").run(tokenHash);
            verified.changed = true;
          },
        };
      }
      return {
        ...workspace, ...research(db, store, activationId, active, directory, cache), ownerSession, admission,
        // 测试夹具和旧接口没有走完整业务命令。调用过它们的会话不能签认快开。
        commit(input: Parameters<typeof store.commit>[0]) {
          verified.valid = false;
          return store.commit(input);
        },
        close() {
          try {
            cache.close();
            canvas.clear();
            const publish = verified.canPublish() && active();
            const truncate = publish && (db.pragma("wal_checkpoint(TRUNCATE)") as [{ busy: number }])[0].busy === 0;
            db.close();
            if (!truncate || !active() || lstatSync(file + "-wal", { throwIfNoEntry: false }) ||
                lstatSync(file + "-shm", { throwIfNoEntry: false })) return;
            const digest = inspectSnapshot(file, false, stage, attempt, (snapshot, copy) => {
              checkCurrent(snapshot);
              const actual = inventory(snapshot, verified.moved);
              if (actual.size !== rows.size) return;
              for (const [key, value] of actual) if (rows.get(key) !== value) return;
              return fileDigest(copy);
            });
            if (digest && active() && JSON.stringify(digest) === JSON.stringify(fileDigest(file))) proof.publish(attempt, digest);
          } finally {
            if (db.open) db.close();
            lease.close();
          }
        },
      };
    } catch (error) { db.close(); throw error; }
  } catch (error) { lease.close(); throw error; }
}
