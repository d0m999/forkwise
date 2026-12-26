import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import * as Y from "yjs";
import { hash } from "./history-codec";

export type NativeInput = { doc: string; bytes: Uint8Array; previous: string };
type Row = {
  seq: number; cmd: string; prev: string; update_bytes: Buffer; digest: string; state_digest: string;
};

export function nativeDigest(project: string, doc: string, seq: number, cmd: string, prev: string,
  stateDigest: string, bytes: Uint8Array) {
  return createHash("sha256").update(JSON.stringify([project, doc, seq, cmd, prev, stateDigest, bytes.length]))
    .update(bytes).digest("hex");
}

// 每次只在新文档里回放。失败和回滚均不会留下已应用一半的 Yjs 状态。
export function replay(db: Database.Database, project: string, doc: string, through = Number.MAX_SAFE_INTEGER,
  verify?: (doc: Y.Doc, seq: number, cmd: string) => void) {
  const y = new Y.Doc({ guid: JSON.stringify([project, doc]) });
  let seq = 0;
  let prev = "";
  let state = Y.encodeStateAsUpdate(y);
  function apply(bytes: Uint8Array) {
    Y.applyUpdate(y, bytes);
    if (y.store.pendingStructs || y.store.pendingDs) throw new Error("原生更新缺少前序");
    state = Y.encodeStateAsUpdate(y);
    return hash(state);
  }
  try {
    const rows = db.prepare<[string, string, number], Row>("SELECT * FROM fw_native WHERE project=? AND doc=? AND seq<=? ORDER BY seq");
    for (const row of rows.iterate(project, doc, through)) {
      const digest = apply(row.update_bytes);
      if (row.seq !== ++seq || row.prev !== prev || row.state_digest !== digest ||
          nativeDigest(project, doc, seq, row.cmd, prev, digest, row.update_bytes) !== row.digest) {
        throw new Error("原生版本链不完整");
      }
      verify?.(y, seq, row.cmd);
      prev = row.digest;
    }
    return { seq, digest: prev, state };
  } finally {
    y.destroy();
  }
}

// 日常追加从已提交的完整状态起步，不把候选写进热态。
export function advance(base: ReturnType<typeof replay>, append: NativeInput) {
  if (base.digest !== append.previous) throw new Error("原生基版已变化");
  const y = new Y.Doc();
  try {
    if (base.seq) Y.applyUpdate(y, base.state);
    Y.applyUpdate(y, append.bytes);
    if (y.store.pendingStructs || y.store.pendingDs) throw new Error("原生更新缺少前序");
    return Y.encodeStateAsUpdate(y);
  } finally {
    y.destroy();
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
      if (seq === snapshot?.seq) Y.applyUpdate(y, snapshot.bytes);
      if (row.seq !== ++seq || row.prev !== digest ||
          nativeDigest(project, doc, seq, row.cmd, digest, row.state_digest, row.update_bytes) !== row.digest) {
        throw new Error("原生版本链不完整");
      }
      Y.applyUpdate(y, row.update_bytes);
      if (y.store.pendingStructs || y.store.pendingDs) throw new Error("原生更新缺少前序");
      digest = row.digest;
      expected = row.state_digest;
    }
    if (through !== undefined && seq !== through) throw new Error("原生版本不存在");
    const state = seq === snapshot?.seq ? new Uint8Array(snapshot.bytes) : Y.encodeStateAsUpdate(y);
    if (expected && hash(state) !== expected) throw new Error("原生版本末态不符");
    return { seq, digest, state };
  } finally { y.destroy(); }
}
