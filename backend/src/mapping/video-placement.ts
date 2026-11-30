import { MAX_HISTORY_ACTIONS } from './history-contracts.js';
import type Database from 'better-sqlite3';
import type { CanvasVideo, VideoPlacementArchive } from './video-contracts.js';

type Item = Pick<CanvasVideo['item'], 'id' | 'versionId' | 'pose'>;
type Action = 'move' | 'resize';
type Placement = Action | 'auto' | 'keep';
type LegacyAction = {
  source: number; item: string; revision: number; lastClear: number | null; forcedUndo: number | null; before: string | null; after: string | null;
  oldFrame: string; newFrame: string; operation: Action | null; legacy: number; travel: Action | null; label: string | null; oldestUndo: number | null; retained: 'undo' | 'redo' | null;
};
type Timeline = { current: Placement; versions: Map<string, Placement> };

function readSteps(db: Database.Database, projectId: string, itemId: string | null, extra: string | null) {
  // A retained research action proves finishAction ran (layout measurements
  // can be retained without clearing redo). When its label has expired, v90
  // still explicitly records user pose writes and creation of cards or videos. Short-link
  // fallback can also create a card, but carries a videoChange receipt.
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
    ), projectHistory AS (
      SELECT logs.source, receipt, retained.side, retained.label,
        MAX(CASE WHEN retained.label NOT IN ('card.layout','text.layout')
          OR (json_type(receipt,'$.historyTarget') IS NULL AND (
            EXISTS (SELECT 1 FROM json_each(receipt,'$.itemPoseVersions'))
            OR (json_type(receipt,'$.videoChange.before')='null' AND json_type(receipt,'$.videoChange.after')='object')
            OR (json_type(receipt,'$.videoChange') IS NULL AND json_type(receipt,'$.after.body')='object' AND (
              json_type(receipt,'$.before')='null' OR (receipt ->> '$.before.id'=receipt ->> '$.after.id'
                AND receipt ->> '$.before.title' != receipt ->> '$.after.title')))
          )) THEN receipt ->> '$.revision' END)
        OVER (PARTITION BY logs.source ORDER BY receipt ->> '$.revision') AS lastClear
      FROM logs LEFT JOIN retained ON retained.source=logs.source AND retained.id=receipt ->> '$.commandId'
    ), targets AS (
      SELECT source, lastClear, receipt ->> '$.revision' AS revision,
        json_array(receipt ->> '$.historyTarget.label', receipt ->> '$.historyTarget.id') AS target,
        receipt ->> '$.historyTarget.label' = 'thought.delete' AS possibleOriginal
      FROM projectHistory WHERE json_type(receipt,'$.historyTarget')='object' AND receipt ->> '$.revision' > lastClear
    ), preceding AS (
      SELECT *, lag(target) OVER (PARTITION BY source,lastClear ORDER BY revision) AS previous,
        row_number() OVER (PARTITION BY source,lastClear,target ORDER BY revision) AS occurrence FROM targets
    ), directions AS (
      -- A target absent since the last clear cannot be on redo. Its first travel
      -- proves undo even after earlier ambiguity. A different target then also
      -- proves undo until a repeated key or a possible original deletion.
      SELECT source, revision,
        max(CASE WHEN occurrence=1 AND NOT possibleOriginal THEN revision ELSE 0 END) OVER timeline >
        max(CASE WHEN target=previous OR possibleOriginal THEN revision ELSE 0 END) OVER timeline AS forcedUndo
      FROM preceding WINDOW timeline AS (PARTITION BY source,lastClear ORDER BY revision)
    ), pairs AS (
      SELECT projectHistory.*, p.value AS pair FROM projectHistory, json_each(receipt,'$.videoChanges') p
      UNION ALL SELECT projectHistory.*, receipt -> '$.videoChange' FROM projectHistory WHERE json_type(receipt,'$.videoChange')='object'
    ), frames AS (
      SELECT source, receipt, side, label, lastClear, pair -> '$.before.item' AS old, pair -> '$.after.item' AS new FROM pairs
      WHERE coalesce(pair ->> '$.after.item.id', pair ->> '$.before.item.id')=@id OR @id IS NULL
    ) SELECT frames.source, lastClear, directions.forcedUndo, coalesce(new ->> '$.id',old ->> '$.id') AS item, receipt ->> '$.revision' AS revision, old ->> '$.versionId' AS before, new ->> '$.versionId' AS after,
      json_array(old ->> '$.pose.x',old ->> '$.pose.y',old ->> '$.pose.width',old ->> '$.pose.height') AS oldFrame,
      json_array(new ->> '$.pose.x',new ->> '$.pose.y',new ->> '$.pose.width',new ->> '$.pose.height') AS newFrame,
      CASE receipt ->> '$.historyTarget.label' WHEN 'video.resize' THEN 'resize' WHEN 'canvas.move' THEN 'move'
        WHEN 'canvas.move-selection' THEN 'move' WHEN 'group.move' THEN 'move' END AS travel, frames.side AS retained, oldest.revision AS oldestUndo,
      CASE WHEN old IS NOT NULL AND new IS NOT NULL AND json_type(receipt,'$.videoChanges')='array'
        AND json_type(receipt,'$.historyTarget') IS NULL THEN CASE
          WHEN frames.label='video.resize' OR old ->> '$.pose.width' != new ->> '$.pose.width' OR old ->> '$.pose.height' != new ->> '$.pose.height' THEN 'resize'
          WHEN old ->> '$.pose.x' != new ->> '$.pose.x' OR old ->> '$.pose.y' != new ->> '$.pose.y' THEN 'move' END
      END AS operation, json_type(new,'$.pose.manualPosition') IS NULL AND json_type(new,'$.pose.manualSize') IS NULL AS legacy,
      frames.label FROM frames
      LEFT JOIN oldest ON oldest.source=frames.source
      LEFT JOIN directions ON directions.source=frames.source AND directions.revision=receipt ->> '$.revision'
      ORDER BY frames.source, receipt ->> '$.revision'`).all({ project: projectId, id: itemId, extra }) as LegacyAction[];
}

function combine(a: Placement, b: Placement): Placement {
  if (a === 'resize' || b === 'resize') return 'resize';
  if (a === 'move' || b === 'move') return 'move';
  return a === 'keep' || b === 'keep' ? 'keep' : 'auto';
}

type ClassifiedAction = { kind: Action | null; known: boolean };
type Cursor = { base: Placement; undo: number[]; redo: number[]; incomplete: boolean };
type ReplayFrame = Cursor & { parents: number[] };

// Match a travel only against a legal stack head, checking both ends of the
// original command in the requested direction. Repeated coordinates elsewhere
// in the archive are irrelevant. A new layout always discards the redo branch.
function replayLayoutStep(steps: LegacyAction[], index: number, kinds: ClassifiedAction[], frontier: ReplayFrame[]): ReplayFrame[] {
  const step = steps[index]!;
  const next = new Map<string, ReplayFrame>();
  const matches = new Set<number>();
  const add = (cursor: Cursor, parent: number) => {
    const key = JSON.stringify([cursor.base, cursor.incomplete, cursor.undo, cursor.redo]);
    const existing = next.get(key);
    if (existing) existing.parents.push(parent);
    else next.set(key, { ...cursor, parents: [parent] });
  };
  const cleared = step.lastClear !== null && step.lastClear > (steps[index - 1]?.revision ?? -1);
  for (const [parent, prior] of frontier.entries()) {
    const cursor = cleared && prior.redo.length ? { ...prior, redo: [] } : prior;
    if (step.operation) {
      const undo = [...cursor.undo, index];
      const base = undo.length > MAX_HISTORY_ACTIONS ? combine(cursor.base, kinds[undo.shift()!]!.kind!) : cursor.base;
      add({ ...cursor, base, undo, redo: [] }, parent);
    } else if (step.travel) {
      let matched = false;
      for (const side of ['undo', 'redo'] as const) {
        if (step.forcedUndo && side === 'redo') continue;
        const top = cursor[side].at(-1);
        if (top === undefined) continue;
        const original = steps[top]!;
        if (kinds[top]!.known && kinds[top]!.kind !== step.travel) continue;
        const undoing = side === 'undo';
        if (step.oldFrame !== (undoing ? original.newFrame : original.oldFrame) ||
            step.newFrame !== (undoing ? original.oldFrame : original.newFrame)) continue;
        matched = true;
        matches.add(top);
        add({ ...cursor, undo: undoing ? cursor.undo.slice(0, -1) : [...cursor.undo, top],
          redo: undoing ? [...cursor.redo, top] : cursor.redo.slice(0, -1) }, parent);
      }
      if (!matched && cursor.incomplete)
        add({ base: 'keep', incomplete: true, undo: [], redo: [] }, parent);
    } else add(cursor, parent);
  }
  // An archive with indistinguishable paths beyond the bounded source stack
  // keeps its geometry. Do not search arbitrary old frames for a matching end.
  if (next.size === 0 || next.size > MAX_HISTORY_ACTIONS) {
    return [{ base: 'keep', incomplete: true, undo: [], redo: [], parents: frontier.map((_, parent) => parent) }];
  }
  const result = [...next.values()];
  if (step.travel && matches.size === 1 && !result.some(cursor => cursor.incomplete))
    kinds[matches.values().next().value!] = { kind: step.travel, known: true };
  return result;
}

function applyLayer(timeline: Timeline, steps: LegacyAction[]) {
  if (!steps.length) return;
  const initial: ReplayFrame = { base: timeline.current, undo: [], redo: [], incomplete: false, parents: [] };
  let frontier = [initial];
  const frames: ReplayFrame[][] = [];
  const kinds = steps.map(step => ({ kind: step.operation, known: !!step.label || step.operation === 'resize' }));
  for (const index of steps.keys()) {
    frontier = replayLayoutStep(steps, index, kinds, frontier);
    frames.push(frontier);
  }

  const originals = steps.flatMap((step, index) => step.operation ? [index] : []);
  let possible = frontier.flatMap((cursor, index) => {
    if (cursor.incomplete) return [index];
    const undo = new Set(cursor.undo), redo = new Set(cursor.redo);
    // Original stack IDs prove the terminal side. A command inside the retained
    // undo prefix can only disappear when its redo branch was abandoned.
    const fits = originals.every(id => {
      const step = steps[id]!;
      if (step.retained === 'undo') return undo.has(id);
      if (step.retained === 'redo') return redo.has(id);
      return !undo.has(id) || step.revision < (step.oldestUndo ?? Infinity);
    });
    return fits ? [index] : [];
  });
  if (!possible.length) possible = frontier.map((_, index) => index);
  const outcomes: Placement[] = [];
  for (let index = frames.length - 1; index >= 0; index--) {
    const parents = new Set<number>(), states = new Set<Placement>();
    for (const id of possible) {
      const cursor = frames[index]![id]!;
      let state = cursor.base;
      for (const action of cursor.undo) state = combine(state, kinds[action]!.kind!);
      states.add(state);
      for (const parent of cursor.parents) parents.add(parent);
    }
    outcomes[index] = states.size === 1 ? states.values().next().value! : 'keep';
    possible = [...parents];
  }
  for (const [index, step] of steps.entries()) {
    if (step.before && !timeline.versions.has(step.before)) timeline.versions.set(step.before, timeline.current);
    timeline.current = outcomes[index]!;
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
