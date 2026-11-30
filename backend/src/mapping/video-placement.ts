import type Database from 'better-sqlite3';
import type { CanvasVideo } from './video-contracts.js';

type Item = Pick<CanvasVideo['item'], 'id' | 'versionId' | 'pose'>;
type LegacyAction = {
  source: number; revision: number; before: string | null; after: string | null;
  operation: 'move' | 'resize' | null; travel: string | null; oldestUndo: number | null; retained: 'undo' | 'redo' | null;
};

// Older project packages retain the original commands and the active undo/redo
// stacks. History travel creates new immutable pose versions. A position alone
// cannot distinguish an applied move from a move that has since been undone.
export function videoCopyPose(db: Database.Database, projectId: string, item: Item): Item['pose'] {
  const { pose } = item;
  if (pose.manualSize || pose.keepFrame) return pose;
  const steps = db.prepare(`WITH logs(source, receipt) AS (
      SELECT 1, receipt FROM mapping_changes WHERE project_id=@project
      UNION ALL SELECT 0, entry.value -> '$.receipt' FROM mapping_import_archive,
        json_each(mapping_import_archive.changes) AS entry WHERE project_id=@project
    ), stacks(source, stack) AS (
      SELECT 1, value FROM mapping_history WHERE project_id=@project
      UNION ALL SELECT 0, history FROM mapping_import_archive WHERE project_id=@project
    ), retained(source, id, side) AS (
      SELECT source, value ->> '$.id', 'undo' FROM stacks, json_each(stack,'$.undo')
      UNION ALL SELECT source, value ->> '$.id', 'redo' FROM stacks, json_each(stack,'$.redo')
    ), oldest AS (
      SELECT logs.source, logs.receipt ->> '$.revision' AS revision FROM stacks JOIN logs
        ON logs.source=stacks.source AND logs.receipt ->> '$.commandId'=stacks.stack ->> '$.undo[0].id'
    ), pairs AS (
      SELECT source, receipt, p.value AS pair FROM logs, json_each(receipt,'$.videoChanges') p
      UNION ALL SELECT source, receipt, receipt -> '$.videoChange' FROM logs WHERE json_type(receipt,'$.videoChange')='object'
    ), frames AS (
      SELECT source, receipt, pair -> '$.before.item' AS old, pair -> '$.after.item' AS new FROM pairs
      WHERE coalesce(pair ->> '$.after.item.id', pair ->> '$.before.item.id')=@id
    ) SELECT frames.source, receipt ->> '$.revision' AS revision, old ->> '$.versionId' AS before, new ->> '$.versionId' AS after,
      receipt ->> '$.historyTarget.label' AS travel, retained.side AS retained, oldest.revision AS oldestUndo,
      CASE WHEN old IS NOT NULL AND new IS NOT NULL AND json_type(receipt,'$.videoChanges')='array'
        AND json_type(receipt,'$.historyTarget') IS NULL AND json_type(new,'$.pose.manualPosition') IS NULL
        AND json_type(new,'$.pose.manualSize') IS NULL THEN CASE
          WHEN old ->> '$.pose.width' != new ->> '$.pose.width' OR old ->> '$.pose.height' != new ->> '$.pose.height' THEN 'resize'
          WHEN old ->> '$.pose.x' != new ->> '$.pose.x' OR old ->> '$.pose.y' != new ->> '$.pose.y' THEN 'move' END
      END AS operation FROM frames LEFT JOIN retained
        ON retained.source=frames.source AND retained.id=receipt ->> '$.commandId'
      LEFT JOIN oldest ON oldest.source=frames.source ORDER BY frames.source, revision`).all({ project: projectId, id: item.id }) as LegacyAction[];
  if (!steps.some(step => step.operation)) return pose;

  // A clipboard read or historical projection may refer to an earlier immutable
  // frame. A vendor-only extension can instead have a final, unmentioned version.
  let end = steps.findLastIndex(step => step.after === item.versionId && step.after !== step.before);
  if (end < 0) {
    const next = steps.findIndex(step => step.before === item.versionId);
    end = next < 0 ? steps.length - 1 : next - 1;
  }
  const travelAfterSnapshot = new Set<string>(), travelBeforeSnapshot = new Set<string>();
  let moved = false, uncertain = false;
  for (let index = steps.length - 1; index >= 0; index--) {
    const step = steps[index]!;
    const direction = step.travel === 'video.resize' ? 'resize'
      : step.travel === 'canvas.move' || step.travel === 'canvas.move-selection' || step.travel === 'group.move' ? 'move' : null;
    if (direction) (index > end ? travelAfterSnapshot : travelBeforeSnapshot).add(step.source + direction);
    if (index > end || !step.operation) continue;
    const operation = step.source + step.operation;
    if (travelBeforeSnapshot.has(operation)) {
      // Stack IDs name the original actions. A travel receipt's target ID names
      // the canvas object and cannot identify which original action was reversed.
      if (travelAfterSnapshot.has(operation)) { uncertain = true; continue; }
      if (step.retained === 'redo') continue;
      if (step.retained !== 'undo') {
        if (step.revision < (step.oldestUndo ?? Infinity)) uncertain = true;
        continue;
      }
    }
    if (step.operation === 'resize') return { ...pose, manualSize: true };
    moved = true;
  }
  if (moved) return { ...pose, manualPosition: true };
  // Direction can be unrecoverable after the 40-action stack has rolled over.
  // Preserve that frame without attributing a manual move or resize to its owner.
  return uncertain ? { ...pose, keepFrame: true } : pose;
}
