import { MAX_HISTORY_ACTIONS } from './history-contracts.js';
import type Database from 'better-sqlite3';
import type { CanvasVideo, VideoPlacementArchive } from './video-contracts.js';

type Item = Pick<CanvasVideo['item'], 'id' | 'versionId' | 'pose'>;
type Action = 'move' | 'resize';
type Placement = Action | 'auto' | 'keep';
type LegacyAction = {
  source: number; item: string; revision: number; lastClear: number | null; forcedUndo: boolean; created: boolean; before: string | null; after: string | null;
  oldFrame: string; newFrame: string; operation: Action | null; legacy: number; travel: Action | null; label: string | null; oldestUndo: number | null; retained: 'undo' | 'redo' | null;
};
type Timeline = { current: Placement; versions: Map<string, Placement> };

type Prefix = { parent: Prefix | null; key: string | null; children: Map<string, Prefix>; endings: Set<string> };

// A redo of K needs an earlier undo of K whose intervening travels cancel in
// equal adjacent pairs. Equal reduced prefixes identify exactly those suffixes.
export class LegacyRedoEvidence {
  private head: Prefix = { parent: null, key: null, children: new Map(), endings: new Set() };

  travel(key: string): boolean {
    const prior = this.head;
    const undoOnly = !prior.endings.has(key);
    if (prior.key === key) this.head = prior.parent!;
    else {
      let child = prior.children.get(key);
      if (!child) {
        child = { parent: prior, key, children: new Map(), endings: new Set() };
        prior.children.set(key, child);
      }
      this.head = child;
    }
    this.head.endings.add(key);
    return undoOnly;
  }
}

function deletionEffect(receipt: string) {
  type Card = { id: string; body: unknown };
  type Pair = { before: Card | null; after: Card | null };
  const change = JSON.parse(receipt) as Pair & { historyTarget: { id: string }; cardLifecycleChanges?: Pair[] };
  const id = change.historyTarget.id;
  const matches = (pair: Pair) => pair.before?.id === id || pair.after?.id === id;
  const pairs = matches(change) ? [change] : change.cardLifecycleChanges?.filter(matches);
  const pair = pairs?.length === 1 ? pairs[0] : undefined;
  if (pair?.before === null && pair.after?.id === id && pair.after.body) return 'restore';
  if (pair?.after === null && pair.before?.id === id && pair.before.body) return 'remove';
  return 'unknown';
}

function readSteps(db: Database.Database, projectId: string, itemId: string | null, extra: string | null, declared?: { source: number; head: number }) {
  // A retained research action proves finishAction ran (layout measurements
  // can be retained without clearing redo). When its label has expired, v90
  // still explicitly records user pose writes and creation of cards or videos. Short-link
  // fallback can also create a card, but carries a videoChange receipt.
  const query = db.prepare(`WITH logs(source, receipt) AS (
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
    ), missingReceipts AS (
      SELECT DISTINCT retained.source FROM retained LEFT JOIN logs
        ON logs.source=retained.source AND logs.receipt ->> '$.commandId'=retained.id
      WHERE logs.receipt IS NULL
    ), oldest AS (
      SELECT logs.source, logs.receipt ->> '$.revision' AS revision FROM stacks JOIN logs
        ON logs.source=stacks.source AND logs.receipt ->> '$.commandId'=stacks.stack ->> '$.undo[0].id'
    ), projectHistory AS (
      SELECT logs.source, receipt, retained.side, retained.label,
        CASE WHEN retained.label NOT IN ('card.layout','text.layout')
          OR (json_type(receipt,'$.historyTarget') IS NULL AND (
            EXISTS (SELECT 1 FROM json_each(receipt,'$.itemPoseVersions'))
            OR (json_type(receipt,'$.videoChange.before')='null' AND json_type(receipt,'$.videoChange.after')='object')
            OR (json_type(receipt,'$.videoChange') IS NULL AND json_type(receipt,'$.after.body')='object' AND (
              json_type(receipt,'$.before')='null' OR (receipt ->> '$.before.id'=receipt ->> '$.after.id'
                AND receipt ->> '$.before.title' != receipt ->> '$.after.title')))
          )) THEN 1 ELSE 0 END AS clearsRedo
      FROM logs LEFT JOIN retained ON retained.source=logs.source AND retained.id=receipt ->> '$.commandId'
    ), frames AS (
      -- Keep one row even for a receipt without a selected video. Gaps and
      -- travels of other objects constrain project-wide redo direction.
      SELECT projectHistory.*, pair.value -> '$.before.item' AS old, pair.value -> '$.after.item' AS new
      FROM projectHistory LEFT JOIN json_each(CASE WHEN json_type(receipt,'$.videoChange')='object'
        THEN json_insert(coalesce(receipt -> '$.videoChanges','[]'),'$[#]',receipt -> '$.videoChange')
        ELSE receipt -> '$.videoChanges' END) pair
      ON @id IS NULL OR coalesce(pair.value ->> '$.after.item.id',pair.value ->> '$.before.item.id')=@id
    ) SELECT frames.source, clearsRedo, missingReceipts.source IS NOT NULL AS missingReceipt,
      CASE WHEN json_type(receipt,'$.historyTarget')='object'
        THEN json_array(receipt ->> '$.historyTarget.label',receipt ->> '$.historyTarget.id') END AS target,
      CASE WHEN receipt ->> '$.historyTarget.label'='thought.delete' THEN receipt END AS deletion,
      coalesce(new ->> '$.id',old ->> '$.id') AS item, receipt ->> '$.revision' AS revision,
      old ->> '$.versionId' AS before, new ->> '$.versionId' AS after,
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
      LEFT JOIN missingReceipts ON missingReceipts.source=frames.source
      LEFT JOIN oldest ON oldest.source=frames.source
      ORDER BY frames.source, receipt ->> '$.revision'`);
  type ProjectRow = Omit<LegacyAction, 'item' | 'created' | 'forcedUndo' | 'lastClear'> & {
    item: string | null; missingReceipt: number; clearsRedo: number; target: string | null; deletion: string | null;
  };
  const steps: LegacyAction[] = [];
  const incompleteSources = new Set<number>();
  let source = -1, revision = -1, declaredSourceHead = 0, forcedUndo = false;
  let lastClear: number | null = null;
  let lastUndoTarget: string | null = null;
  let evidence: LegacyRedoEvidence | undefined;
  for (const row of query.iterate({ project: projectId, id: itemId, extra }) as Iterable<ProjectRow>) {
    const { clearsRedo, target, deletion, missingReceipt, ...step } = row;
    if (source !== step.source || revision !== step.revision) {
      const expected = source === step.source ? revision + 1 : 1;
      const gap = step.revision !== expected;
      if (missingReceipt || gap) incompleteSources.add(step.source);
      if (source !== step.source || gap) {
        evidence = undefined;
        lastClear = null;
        lastUndoTarget = null;
      }
      source = step.source;
      revision = step.revision;
      if (declared?.source === source) declaredSourceHead = revision;
      forcedUndo = false;
      let clear = !!clearsRedo;
      if (!clear && target && evidence) {
        const effect = deletion ? deletionEffect(deletion) : null;
        const cannotRedo: boolean = evidence.travel(target) || (lastUndoTarget !== null && lastUndoTarget !== target);
        // Removing a card can be its original delete or its redo. Restoration
        // of the identified card is necessarily undo, so it fixes the redo top.
        clear = effect === 'remove' && cannotRedo;
        if (effect === 'unknown') evidence = undefined;
        forcedUndo = effect === 'restore' || (effect === null && cannotRedo);
        lastUndoTarget = forcedUndo ? target : null;
      }
      if (clear) {
        evidence = new LegacyRedoEvidence();
        lastClear = revision;
        lastUndoTarget = null;
      }
    }
    if (step.item !== null) steps.push({ ...step, item: step.item, lastClear, forcedUndo,
      created: step.before === null && step.after !== null && target === null });
  }
  // The manifest supplies the endpoint only for its own generation. An
  // archived inner generation has no independently declared head.
  if (declared && declared.head !== declaredSourceHead) incompleteSources.add(declared.source);
  return { steps, incompleteSources };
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

function applySegment(timeline: Timeline, steps: LegacyAction[]) {
  const first = steps[0]!;
  const entryVersion = first.before ?? first.after;
  const known = entryVersion ? timeline.versions.get(entryVersion) : undefined;
  const base = known ?? (first.created ? 'auto' : 'keep');
  if (first.before) timeline.versions.set(first.before, base);
  const initial: ReplayFrame = { base, undo: [], redo: [], incomplete: false, parents: [] };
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
    timeline.current = step.after ? timeline.versions.get(step.after) ?? outcomes[index]! : outcomes[index]!;
    if (step.after) timeline.versions.set(step.after, timeline.current);
  }
}

function applyLayer(timeline: Timeline, steps: LegacyAction[]) {
  // Each new generation or break in pose-version continuity starts a new
  // replay. Undo can only return to the basis of that particular segment.
  let start = 0;
  for (let end = 1; end <= steps.length; end++) {
    if (end < steps.length && steps[end]!.before === steps[end - 1]!.after) continue;
    applySegment(timeline, steps.slice(start, end));
    start = end;
  }
}

function timelineFor(steps: LegacyAction[], incompleteSources: Set<number>, saved?: VideoPlacementArchive[number]) {
  const timeline: Timeline = { current: 'auto', versions: new Map() };
  applyLayer(timeline, steps.filter(step => step.source === 0));
  if (saved) {
    for (const [version, placement] of saved.versions) timeline.versions.set(version, placement);
    timeline.current = timeline.versions.get(saved.currentVersionId) ?? 'auto';
  }
  applyLayer(timeline, steps.filter(step => step.source === 1));
  return { versions: timeline.versions, fallback: incompleteSources.size ? 'keep' as const : timeline.current };
}

// The general import archive deliberately keeps the first generation verbatim.
// Before the current generation's executable stack is dropped, retain only the
// resolved placements, keyed by the stable CanvasItem and immutable pose IDs.
export function retainImportedVideoPlacements(db: Database.Database, projectId: string,
  items: Item[], history: unknown, changes: unknown, hasArchive: boolean, head: number,
  previous: VideoPlacementArchive = []): VideoPlacementArchive {
  const byItem = new Map<string, LegacyAction[]>();
  const source = hasArchive ? 1 : 0;
  const extra = hasArchive ? JSON.stringify({ history, changes }) : null;
  const { steps: events, incompleteSources } = readSteps(db, projectId, null, extra, { source, head });
  for (const step of events) {
    const rows = byItem.get(step.item);
    if (rows) rows.push(step);
    else byItem.set(step.item, [step]);
  }
  const saved = new Map(previous.map(row => [row.itemId, row]));
  const live = new Map(items.map(item => [item.id, item.versionId]));
  for (const itemId of live.keys()) if (!byItem.has(itemId)) byItem.set(itemId, []);
  for (const [itemId, steps] of byItem) {
    const timeline = timelineFor(steps, incompleteSources, saved.get(itemId));
    const last = steps.at(-1);
    const currentVersionId = live.get(itemId) ?? last?.after ?? last?.before;
    if (!currentVersionId) continue;
    // A complete original export or a recorded layout in this generation can
    // carry its placement through a vendor extension. An import receipt alone
    // says nothing about intermediate generations dropped by the old exporter.
    const hasLocalLayout = steps.some(step => step.source === source && (step.operation || step.travel));
    const fallback = hasArchive && !hasLocalLayout ? 'keep' : timeline.fallback;
    timeline.versions.set(currentVersionId, timeline.versions.get(currentVersionId) ?? fallback);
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
    const { steps, incompleteSources } = readSteps(db, projectId, item.id, null);
    const timeline = timelineFor(steps, incompleteSources, saved);
    state = timeline.versions.get(item.versionId) ?? (saved ? 'keep' : timeline.fallback);
  }
  if (state === 'resize') return { ...pose, manualSize: true };
  if (state === 'move') return { ...pose, manualPosition: true };
  return state === 'keep' && !pose.manualPosition ? { ...pose, keepFrame: true } : pose;
}
