import type Database from 'better-sqlite3';
import type { CanvasVideo, VideoPlacementArchive } from './video-contracts.js';

type Item = Pick<CanvasVideo['item'], 'id' | 'versionId' | 'pose'>;
type Action = 'move' | 'resize';
type Placement = Action | 'auto' | 'keep';
type LegacyAction = {
  source: number; item: string; revision: number; before: string | null; after: string | null;
  operation: Action | null; legacy: number; travel: Action | null; label: string | null; oldestUndo: number | null; retained: 'undo' | 'redo' | null;
};
type Timeline = { current: Placement; versions: Map<string, Placement> };

function readSteps(db: Database.Database, projectId: string, itemId: string | null, extra: string | null) {
  return db.prepare(`WITH logs(source, receipt) AS (
      SELECT 1, receipt FROM mapping_changes WHERE project_id=@project
      UNION ALL SELECT 0, entry.value -> '$.receipt' FROM mapping_import_archive,
        json_each(mapping_import_archive.changes) AS entry WHERE project_id=@project
      UNION ALL SELECT 1, value -> '$.receipt' FROM json_each(@extra,'$.changes')
    ), stacks(source, stack) AS (
      SELECT 1, value FROM mapping_history WHERE project_id=@project
      UNION ALL SELECT 0, history FROM mapping_import_archive WHERE project_id=@project
      UNION ALL SELECT 1, json_extract(@extra,'$.history') WHERE @extra IS NOT NULL
    ), retained(source, id, side, label) AS (
      SELECT source, value ->> '$.id', 'undo', value ->> '$.label' FROM stacks, json_each(stack,'$.undo')
      UNION ALL SELECT source, value ->> '$.id', 'redo', value ->> '$.label' FROM stacks, json_each(stack,'$.redo')
    ), oldest AS (
      SELECT logs.source, logs.receipt ->> '$.revision' AS revision FROM stacks JOIN logs
        ON logs.source=stacks.source AND logs.receipt ->> '$.commandId'=stacks.stack ->> '$.undo[0].id'
    ), pairs AS (
      SELECT source, receipt, p.value AS pair FROM logs, json_each(receipt,'$.videoChanges') p
      UNION ALL SELECT source, receipt, receipt -> '$.videoChange' FROM logs WHERE json_type(receipt,'$.videoChange')='object'
    ), frames AS (
      SELECT source, receipt, pair -> '$.before.item' AS old, pair -> '$.after.item' AS new FROM pairs
      WHERE coalesce(pair ->> '$.after.item.id', pair ->> '$.before.item.id')=@id OR @id IS NULL
    ) SELECT frames.source, coalesce(new ->> '$.id',old ->> '$.id') AS item, receipt ->> '$.revision' AS revision, old ->> '$.versionId' AS before, new ->> '$.versionId' AS after,
      CASE receipt ->> '$.historyTarget.label' WHEN 'video.resize' THEN 'resize' WHEN 'canvas.move' THEN 'move'
        WHEN 'canvas.move-selection' THEN 'move' WHEN 'group.move' THEN 'move' END AS travel, retained.side AS retained, oldest.revision AS oldestUndo,
      CASE WHEN old IS NOT NULL AND new IS NOT NULL AND json_type(receipt,'$.videoChanges')='array'
        AND json_type(receipt,'$.historyTarget') IS NULL THEN CASE
          WHEN retained.label='video.resize' OR old ->> '$.pose.width' != new ->> '$.pose.width' OR old ->> '$.pose.height' != new ->> '$.pose.height' THEN 'resize'
          WHEN old ->> '$.pose.x' != new ->> '$.pose.x' OR old ->> '$.pose.y' != new ->> '$.pose.y' THEN 'move' END
      END AS operation, json_type(new,'$.pose.manualPosition') IS NULL AND json_type(new,'$.pose.manualSize') IS NULL AS legacy,
      retained.label AS label FROM frames LEFT JOIN retained
        ON retained.source=frames.source AND retained.id=receipt ->> '$.commandId'
      LEFT JOIN oldest ON oldest.source=frames.source ORDER BY frames.source, revision`).all({ project: projectId, id: itemId, extra }) as LegacyAction[];
}

function combine(a: Placement, b: Placement): Placement {
  if (a === 'resize' || b === 'resize') return 'resize';
  if (a === 'move' || b === 'move') return 'move';
  return a === 'keep' || b === 'keep' ? 'keep' : 'auto';
}

// At a travel receipt without a direction, the number of applied layout actions
// can advance or retreat one step between zero and the length of its branch.
// A single resize therefore has an exact 1 -> 0 -> 1 history. Two adjacent moves
// can still have ambiguous directions once their original stack entries expire.
function placementStates(steps: LegacyAction[], only?: Action): Placement[] {
  const lastTravel = steps.findLastIndex(step => step.travel && (!only || step.travel === only));
  let leastApplied = 0, mostApplied = 0, branchLength = 0;
  const kinds = new Set<Action>();
  const states: Placement[] = [];
  let state: Placement = 'auto', retained: Placement = 'auto';
  for (const [index, step] of steps.entries()) {
    if (step.operation) {
      if (!only || step.operation === only) {
        kinds.add(step.operation);
        leastApplied++;
        mostApplied++;
        state = combine(state, step.operation);
        if (index < lastTravel) {
          if (step.retained === 'undo') retained = combine(retained, step.operation);
          else if (!step.retained && step.revision < (step.oldestUndo ?? Infinity)) retained = combine(retained, 'keep');
        }
      }
      // Starting a new action abandons the redo branch.
      branchLength = mostApplied;
    } else if (step.travel && (!only || step.travel === only) && branchLength) {
      leastApplied = leastApplied === 0 ? 1 : leastApplied - 1;
      mostApplied = mostApplied === branchLength ? mostApplied - 1 : mostApplied + 1;
      state = mostApplied === 0 ? 'auto' : leastApplied > 0 && kinds.size === 1 ? kinds.values().next().value! : 'keep';
      if (index === lastTravel) {
        // Stack IDs identify original commands, unlike historyTarget.id. A
        // missing command before the retained prefix may have been evicted.
        if (retained !== 'keep') state = retained;
        else if (state !== 'auto') state = combine(state, retained);
      }
    }
    states.push(state);
  }
  return states;
}

function applyLayer(timeline: Timeline, steps: LegacyAction[]) {
  const base = timeline.current;
  // A retained resize label proves an x/y-only resize. Once the label is lost,
  // a resize travel might address that same unlabelled position change. Count
  // all placements together in that case instead of guessing its command type.
  const uncertainKind = steps.some(step => step.operation === 'move' && !step.label) && steps.some(step => step.travel === 'resize');
  const positions = placementStates(steps, uncertainKind ? undefined : 'move');
  const sizes = uncertainKind ? [] : placementStates(steps, 'resize');
  for (const [index, step] of steps.entries()) {
    if (step.before && !timeline.versions.has(step.before)) timeline.versions.set(step.before, timeline.current);
    timeline.current = combine(base, combine(positions[index]!, sizes[index] ?? 'auto'));
    if (step.after && step.after !== step.before) timeline.versions.set(step.after, timeline.current);
  }
}

function timelineFor(steps: LegacyAction[], saved?: VideoPlacementArchive[number]): Timeline {
  const timeline: Timeline = { current: 'auto', versions: new Map() };
  applyLayer(timeline, steps.filter(step => step.source === 0));
  if (saved) {
    for (const [version, placement] of saved.versions) timeline.versions.set(version, placement);
    timeline.current = timeline.versions.get(saved.currentVersionId) ?? 'auto';
  }
  applyLayer(timeline, steps.filter(step => step.source === 1));
  return timeline;
}

// The general import archive deliberately keeps the first generation verbatim.
// Before the current generation's executable stack is dropped, retain only the
// resolved placements, keyed by the stable CanvasItem and immutable pose IDs.
export function retainImportedVideoPlacements(db: Database.Database, projectId: string,
  items: Item[], history: unknown, changes: unknown, previous: VideoPlacementArchive = []): VideoPlacementArchive {
  const byItem = new Map<string, LegacyAction[]>();
  for (const step of readSteps(db, projectId, null, JSON.stringify({ history, changes }))) {
    const rows = byItem.get(step.item);
    if (rows) rows.push(step);
    else byItem.set(step.item, [step]);
  }
  const saved = new Map(previous.map(row => [row.itemId, row]));
  const live = new Map(items.map(item => [item.id, item.versionId]));
  for (const [itemId, steps] of byItem) {
    if (!steps.some(step => step.source === 1 && step.operation && step.legacy)) continue;
    const timeline = timelineFor(steps, saved.get(itemId));
    const last = steps.at(-1)!;
    const currentVersionId = live.get(itemId) ?? last.after ?? last.before!;
    timeline.versions.set(currentVersionId, timeline.versions.get(currentVersionId) ?? timeline.current);
    saved.set(itemId, { ...saved.get(itemId), itemId, currentVersionId, versions: [...timeline.versions] });
  }
  return [...saved.values()];
}

export function videoCopyPose(db: Database.Database, projectId: string, item: Item): Item['pose'] {
  const { pose } = item;
  if (pose.manualSize || pose.keepFrame) return pose;
  const row = db.prepare(`SELECT v.value AS value FROM mapping_import_archive, json_each(extensions,'$.forkwiseVideoPlacement') v
    WHERE project_id=? AND v.value ->> '$.itemId'=?`).get(projectId, item.id) as { value: string } | undefined;
  const saved = row && JSON.parse(row.value) as VideoPlacementArchive[number];
  let state = saved?.versions.find(([version]) => version === item.versionId)?.[1];
  if (!state) {
    const steps = readSteps(db, projectId, item.id, null);
    if (!saved && !steps.some(step => step.operation && step.legacy)) return pose;
    const timeline = timelineFor(steps, saved);
    state = timeline.versions.get(item.versionId) ?? timeline.current;
  }
  if (state === 'resize') return { ...pose, manualSize: true };
  if (state === 'move') return { ...pose, manualPosition: true };
  return state === 'keep' ? { ...pose, keepFrame: true } : pose;
}
