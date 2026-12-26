import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import * as Y from "yjs";
import { hash } from "./history-codec";

export type NativeInput = { doc: string; bytes: Uint8Array; previous: string };
type Row = {
  seq: number; cmd: string; prev: string; update_bytes: Buffer; digest: string; state_digest: string;
};
type Tip = { seq: number; digest: string; state: Uint8Array };

export function nativeDigest(project: string, doc: string, seq: number, cmd: string, prev: string,
  stateDigest: string, bytes: Uint8Array) {
  return createHash("sha256").update(JSON.stringify([project, doc, seq, cmd, prev, stateDigest, bytes.length]))
    .update(bytes).digest("hex");
}

function apply(y: Y.Doc, bytes: Uint8Array) {
  Y.applyUpdate(y, bytes);
  if (y.store.pendingStructs || y.store.pendingDs) throw new Error("原生更新缺少前序");
}

// 只从空文档或已核对过的助读点回放。每版的前态都保留写入时的确切字节。
export function replay(db: Database.Database, project: string, doc: string, through = Number.MAX_SAFE_INTEGER,
  verify?: (doc: Y.Doc, seq: number, cmd: string) => void, base?: Tip): Tip {
  const guid = JSON.stringify([project, doc]);
  let y = new Y.Doc({ guid });
  let seq = base?.seq ?? 0;
  let prev = base?.digest ?? "";
  let state = base?.state ?? Y.encodeStateAsUpdate(y);
  try {
    if (base) apply(y, state);
    const rows = db.prepare<[string, string, number, number], Row>(
      "SELECT * FROM fw_native WHERE project=? AND doc=? AND seq>? AND seq<=? ORDER BY seq");
    for (const row of rows.iterate(project, doc, seq, through)) {
      if (row.seq !== ++seq || row.prev !== prev ||
          nativeDigest(project, doc, seq, row.cmd, prev, row.state_digest, row.update_bytes) !== row.digest) {
        throw new Error("原生版本链不完整");
      }
      apply(y, row.update_bytes);
      let next = Y.encodeStateAsUpdate(y);
      if (hash(next) !== row.state_digest) {
        // Yjs 在重新载入时可能合并相邻的已删除结构。严格复现 advance 的加载与追加顺序，
        // 仍要求原始增量、完整状态及链摘要逐字节匹配，不能用相同投影替代。
        y.destroy();
        y = new Y.Doc({ guid });
        if (seq > 1) apply(y, state);
        apply(y, row.update_bytes);
        next = Y.encodeStateAsUpdate(y);
        if (hash(next) !== row.state_digest) throw new Error("原生版本链不完整");
      }
      state = next;
      verify?.(y, seq, row.cmd);
      prev = row.digest;
    }
    return { seq, digest: prev, state };
  } finally {
    y.destroy();
  }
}

// 日常追加从已提交的完整状态起步，不把候选写进热态。
export function advance(base: Tip, append: NativeInput) {
  if (base.digest !== append.previous) throw new Error("原生基版已变化");
  const y = new Y.Doc();
  let retain = false;
  try {
    if (base.seq) apply(y, base.state);
    apply(y, append.bytes);
    const state = Y.encodeStateAsUpdate(y);
    // 独立重放完成后才移交画布，提交者负责在失败时销毁它。
    retain = append.doc === "canvas";
    return { state, work: retain ? y : undefined };
  } finally {
    if (!retain) y.destroy();
  }
}

// 已经完成准入的本机文档可以从同一条链上的助读点继续。历史定位严格读取
// 指定序号，检查逐版原始字节、前序和收尾状态。完整准入仍然逐版计算状态。
export function readNative(db: Database.Database, project: string, doc: string, through?: number) {
  if (through !== undefined && (!Number.isSafeInteger(through) || through < 1)) throw new Error("原生版本号无效");
  const snapshot = db.prepare<[string, string, number], { bytes: Buffer; seq: number; digest: string;
    target: string; state_digest: string }>(`SELECT s.*,n.digest AS target,n.state_digest FROM fw_snapshot s
      JOIN fw_native n USING(project,doc,seq) WHERE s.project=? AND s.doc=? AND s.seq<=?`)
    .get(project, doc, through ?? Number.MAX_SAFE_INTEGER);
  if (snapshot && (snapshot.digest !== snapshot.target || hash(snapshot.bytes) !== snapshot.state_digest)) {
    throw new Error("原生助读点损坏");
  }
  let seq = snapshot?.seq ?? 0;
  let digest = snapshot?.digest ?? "";
  const rows = db.prepare<[string, string, number, number], Row>(
    "SELECT * FROM fw_native WHERE project=? AND doc=? AND seq>? AND seq<=? ORDER BY seq");
  const y = new Y.Doc();
  let expected = "";
  try {
    for (const row of rows.iterate(project, doc, seq, through ?? Number.MAX_SAFE_INTEGER)) {
      if (seq === snapshot?.seq) apply(y, snapshot.bytes);
      if (row.seq !== ++seq || row.prev !== digest ||
          nativeDigest(project, doc, seq, row.cmd, digest, row.state_digest, row.update_bytes) !== row.digest) {
        throw new Error("原生版本链不完整");
      }
      apply(y, row.update_bytes);
      digest = row.digest;
      expected = row.state_digest;
    }
    if (through !== undefined && seq !== through) throw new Error("原生版本不存在");
    const state = seq === snapshot?.seq ? new Uint8Array(snapshot.bytes) : Y.encodeStateAsUpdate(y);
    if (expected && hash(state) !== expected) {
      const base = snapshot && { seq: snapshot.seq, digest: snapshot.digest, state: snapshot.bytes };
      return replay(db, project, doc, seq, undefined, base);
    }
    return { seq, digest, state };
  } finally { y.destroy(); }
}
