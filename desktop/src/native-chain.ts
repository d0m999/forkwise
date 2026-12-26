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
export function replay(db: Database.Database, project: string, doc: string) {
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
    const rows = db.prepare<[string, string], Row>("SELECT * FROM fw_native WHERE project=? AND doc=? ORDER BY seq");
    for (const row of rows.iterate(project, doc)) {
      const digest = apply(row.update_bytes);
      if (row.seq !== ++seq || row.prev !== prev || row.state_digest !== digest ||
          nativeDigest(project, doc, seq, row.cmd, prev, digest, row.update_bytes) !== row.digest) {
        throw new Error("原生版本链不完整");
      }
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
