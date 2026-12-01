import { MAX_HISTORY_ACTIONS } from './history-contracts.js';
import { actionVideos, recognitionResult } from './video-recognition-history.js';
import type { CanvasVideo } from './video-contracts.js';
import { restoreCard } from './card-history.js';
import { restoreFrame } from './frame.js';
import { restoreGroupAction } from './group-history.js';
import { restoreGroups } from './group.js';
import { restoreConnector } from './connector.js';
import { restoreImage } from './image.js';
import { restoreText } from './text.js';
import { fallbackCardPose, fittedVideoPose, restoreVideo } from './video.js';
import type { CanvasText } from './text-contracts.js';
import type { CanvasStroke } from './stroke-contracts.js';
import { videoHistoryFailure } from './video-history-verify.js';
import { restoreShape } from './shape.js';
import { restoreStroke } from './stroke.js';
import { projectMediaHistoryBlocks } from './media-history.js';
import { shouldReconcileCardMediaTasks } from './media-tasks.js';
import { retainCardVersions } from './versions.js';
import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { Card, Change, Command, HistoryAction, Project, ProjectHistory } from './contracts.js';
import { requireThat } from '../domain/errors.js';
import { canonical } from '../domain/canonical.js';
import { restoreGeometry } from './geometry.js';
import { bodyContentUnchanged } from './body.js';
import { restoreTag, restoreTagCards } from './tags.js';
import { restoreAsset } from './media.js';
import { travelCutState } from './cut.js';
import { restoreAttachments } from './attachment.js';
import type { CutStateView } from './cut-contracts.js';

function foldPoseChange<T extends { before: { id: string } | null; after: { id: string } | null }>(previous: T[] | undefined, incoming: T[] | undefined) {
  if (!incoming?.length) return previous;
  const merged = [...(previous ?? [])];
  for (const change of incoming) {
    const id = (change.after ?? change.before)!.id;
    const index = merged.findIndex(value => (value.after ?? value.before)!.id === id);
    if (index < 0) merged.push(change);
    else merged[index] = { ...merged[index]!, before: merged[index]!.before, after: change.after };
  }
  return merged;
}

interface StoredAction extends HistoryAction {
  videoResults?: Record<string, string>;
  frameChanges?: Change['frameChanges'];
  cardLifecycleChanges?: Change['cardLifecycleChanges'];
  groupChanges?: Change['groupChanges'];
  containmentChanges?: Change['containmentChanges'];
  connectorChanges?: Change['connectorChanges'];
  imageChanges?: Change['imageChanges'];
  imageChange?: Change['imageChange'];
  videoChange?: Change['videoChange'];
  videoChanges?: Change['videoChanges'];
  strokeChange?: Change['strokeChange'];
  strokeChanges?: Change['strokeChanges'];
  shapeChange?: Change['shapeChange'];
  shapeChanges?: Change['shapeChanges'];
  textChange?: Change['textChange'];
  textChanges?: Change['textChanges'];
  tagChange?: Change['tagChange'];
  tagChanges?: Change['tagChanges'];
  assetChanges?: Change['assetChanges'];
  cardChanges?: Change['cardChanges'];
  attachmentChanges?: Change['attachmentChanges'];
  before: Card | Project | null;
  after: Card | Project | null;
  changedIds: string[];
  cut?: CutStateView;
  editGroup?: string;
  lastRevision: number;
  session: string;
}
interface Stack {
  undo: StoredAction[];
  redo: StoredAction[];
}
export function initializeHistory(db: Database.Database) {
  db.transaction(() => {
    db.exec(`CREATE TABLE IF NOT EXISTS mapping_history(project_id TEXT PRIMARY KEY REFERENCES mapping_projects(id), value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS mapping_card_ids(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id));
      INSERT OR IGNORE INTO mapping_card_ids SELECT id,project_id FROM mapping_cards ORDER BY rowid;`);
  }).immediate();
}
function load(db: Database.Database, id: string): Stack {
  const row = db.prepare('SELECT value FROM mapping_history WHERE project_id=?').get(id) as
    | { value: string }
    | undefined;
  return row ? (JSON.parse(row.value) as Stack) : { undo: [], redo: [] };
}
function save(db: Database.Database, id: string, stack: Stack) {
  db.prepare(
    'INSERT INTO mapping_history VALUES(?,?) ON CONFLICT(project_id) DO UPDATE SET value=excluded.value',
  ).run(id, JSON.stringify(stack));
}
function restorableCardIds(action: StoredAction, direction: 'undo' | 'redo'): string[] {
  const [restore, absent] = direction === 'undo' ? ['before', 'after'] as const : ['after', 'before'] as const;
  const card = action[restore];
  return [
    ...(card && 'body' in card && !action[absent] ? [card.id] : []),
    ...(action.cardLifecycleChanges ?? []).flatMap(change => {
      const card = change[restore];
      return card && !change[absent] ? [card.id] : [];
    }),
  ];
}

export function canRestoreAnyCard(db: Database.Database, projectId: string, cardIds: ReadonlySet<string>): boolean {
  const stack = load(db, projectId);
  return stack.undo.some(action => restorableCardIds(action, 'undo').some(id => cardIds.has(id)))
    || stack.redo.some(action => restorableCardIds(action, 'redo').some(id => cardIds.has(id)));
}

export function readHistory(db: Database.Database, project: Project): ProjectHistory {
  const stack = load(db, project.id);
  const summary = (action: StoredAction, direction: 'undo' | 'redo'): HistoryAction => {
    const projected = action.videoResults && actionVideos(action).some(pair => !pair.before || !pair.after)
      ? executableVideoAction(db, project.id, action) : action;
    const deletedCardIds = [...new Set(restorableCardIds(projected, 'undo'))];
    const restoredCardIds = direction === 'redo' && projected !== action ? restorableCardIds(projected, 'redo') : [];
    return { id: action.id, label: action.label, target: action.target, actor: action.actor,
      ...(deletedCardIds.length ? { deletedCardIds } : {}), ...(restoredCardIds.length ? { restoredCardIds } : {}) };
  };
  return {
    revision: project.revision,
    undo: stack.undo.map(action => summary(action, 'undo')),
    redo: stack.redo.map(action => summary(action, 'redo')),
  };
}

function historyTarget<T extends { id: string }>(value: T | null | undefined, title: (value: T) => string) {
  return value ? { id: value.id, title: title(value) } : undefined;
}

function textTitle(value: CanvasText) {
  return value.content.runs.map(run => run.text).join('');
}

function strokeTitle(value: CanvasStroke) {
  return value.content.penKind === 'highlighter' ? '荧光笔' : '笔迹';
}

export function recordAction(
  db: Database.Database,
  command: Command,
  change: Change,
  session: string,
) {
  if (command.type === 'project.create' || command.type === 'project.import') return;
  const stack = load(db, command.projectId);
  const finishAction = () => {
    stack.undo = stack.undo.slice(-MAX_HISTORY_ACTIONS);
    stack.redo = [];
    save(db, command.projectId, stack);
  };
  // 剪切是独立的源端动作：它可能只删一张没有归属行的卡片，不能落到后面的通用分支。
  if (command.type === 'canvas.cut') {
    const removed = change.cardLifecycleChanges?.find(value => value.before && !value.after)?.before
      ?? change.textChanges?.find(value => value.before && !value.after)?.before
      ?? change.shapeChanges?.find(value => value.before && !value.after)?.before
      ?? change.imageChanges?.find(value => value.before && !value.after)?.before
      ?? change.strokeChanges?.find(value => value.before && !value.after)?.before;
    const title = !removed ? '剪切' : 'body' in removed ? removed.title
      : removed.kind === 'text' ? '独立文字' : removed.kind === 'shape' ? removed.content.shortText || '形状'
      : removed.kind === 'stroke' ? removed.content.penKind === 'highlighter' ? '荧光笔' : '笔迹' : '图片';
    stack.undo.push({ ...change, session, lastRevision: change.revision, id: command.commandId, label: command.type,
      target: { id: removed?.id ?? command.payload.cutId, title }, actor: change.actor });
    return finishAction();
  }
  if (command.type === 'attachment.attach' || command.type === 'attachment.detach') {
    stack.undo.push({ ...change, session, lastRevision: change.revision, id: command.commandId, label: command.type,
      target: { id: command.payload.itemId, title: command.type === 'attachment.attach' ? '附着' : '解除附着' }, before: null, after: null });
    return finishAction();
  }
  if (change.frameChanges?.length) {
    const value = change.frameChanges[0]!.after ?? change.frameChanges[0]!.before!;
    stack.undo.push({ ...change, session, lastRevision: change.revision, id: command.commandId, label: command.type,
      target: { id: value.id, title: value.name }, before: null, after: null });
    return finishAction();
  }
  if (command.type === 'canvas.duplicate' || command.type === 'canvas.paste' || command.type === 'canvas.paste-cut') {
    const target = historyTarget(change.cardLifecycleChanges?.[0]?.after, card => card.title)
      ?? historyTarget(change.textChanges?.[0]?.after, textTitle)
      ?? historyTarget(change.shapeChanges?.[0]?.after, shape => shape.content.shortText || '形状')
      ?? historyTarget(change.imageChanges?.[0]?.after, () => '图片')
      ?? historyTarget(change.videoChanges?.[0]?.after, video => video.content.site)
      ?? historyTarget(change.strokeChanges?.[0]?.after, strokeTitle)
      ?? historyTarget(change.connectorChanges?.[0]?.after, () => '连线')
      ?? { id: command.commandId, title: '副本' };
    stack.undo.push({ session, lastRevision: change.revision, id: command.commandId, label: command.type, target, actor: change.actor, before: null, after: null, ...(change.cut ? { cut: change.cut } : {}), cardLifecycleChanges: change.cardLifecycleChanges, textChanges: change.textChanges, shapeChanges: change.shapeChanges, imageChanges: change.imageChanges, ...(change.videoChanges?.length ? { videoChanges: change.videoChanges } : {}), strokeChanges: change.strokeChanges, connectorChanges: change.connectorChanges, groupChanges: change.groupChanges, frameChanges: change.frameChanges, containmentChanges: change.containmentChanges, ...(change.attachmentChanges?.length ? { attachmentChanges: change.attachmentChanges } : {}), changedIds: change.changedIds, ...(change.tagChanges?.length ? { tagChanges: change.tagChanges } : {}), ...(change.assetChanges?.length ? { assetChanges: change.assetChanges } : {}) });
    return finishAction();
  }
  if (command.type === 'canvas.delete-selection' || (change.groupChanges || change.containmentChanges) && !change.textChange && command.type !== 'thought.create' && command.type !== 'organize.add' && command.type !== 'chat.candidate.add') {
    const value = change.groupChanges?.find(value => value.after)?.after ?? change.groupChanges?.[0]?.before;
    let selected = change.before && 'body' in change.before ? { id: change.before.id, title: change.before.title }
      : change.shapeChange?.before ? { id: change.shapeChange.before.id, title: change.shapeChange.before.content.shortText }
      : change.imageChange?.before ? { id: change.imageChange.before.id, title: '图片' }
      : change.strokeChange?.before ? { id: change.strokeChange.before.id, title: change.strokeChange.before.content.penKind === 'highlighter' ? '荧光笔' : '笔迹' }
      : { id: value?.id ?? command.commandId, title: '组合' };
    if (command.type === 'canvas.delete-selection') {
      const groupId = command.payload.groupIds[0];
      selected = groupId ? { id: groupId, title: '组合' }
        : historyTarget(change.cardLifecycleChanges?.[0]?.before, card => card.title)
        ?? historyTarget(change.textChanges?.[0]?.before, () => '独立文字')
        ?? historyTarget(change.shapeChanges?.[0]?.before, shape => shape.content.shortText || '形状')
        ?? historyTarget(change.imageChanges?.[0]?.before, () => '图片')
        ?? historyTarget(change.videoChanges?.[0]?.before, video => video.content.site)
        ?? historyTarget(change.strokeChanges?.[0]?.before, strokeTitle)
        ?? { id: command.commandId, title: '移除外框或连线' };
    }
    stack.undo.push({ ...change, session, lastRevision: change.revision, id: command.commandId, label: command.type, target: selected });
    return finishAction();
  }
  if (change.connectorChanges?.length && !change.before && !change.after && !change.textChange && !change.shapeChange && !change.imageChange) {
    const value = change.connectorChanges[0]!.after ?? change.connectorChanges[0]!.before!;
    const editGroup = command.type === 'connector.label' ? command.editGroup : undefined, previous = stack.undo.at(-1);
    if (editGroup && previous?.editGroup === editGroup && previous.label === 'connector.label' &&
      previous.session === session && previous.actor.id === change.actor.id && previous.target.id === value.id &&
      previous.lastRevision === change.revision - 1 && !stack.redo.length && previous.connectorChanges?.length === 1 && change.connectorChanges.length === 1) {
      previous.connectorChanges[0]!.after = change.connectorChanges[0]!.after;
      previous.lastRevision = change.revision;
    } else stack.undo.push({ session, lastRevision: change.revision, ...(editGroup ? { editGroup } : {}), id: command.commandId, label: command.type,
      target: { id: value.id, title: '连线' }, actor: change.actor, before: null, after: null,
      connectorChanges: change.connectorChanges, changedIds: change.changedIds });
    return finishAction();
  }
  if (change.imageChange) {
    const value = change.imageChange.after ?? change.imageChange.before!;
    stack.undo.push({ session, lastRevision: change.revision, id: command.commandId, label: command.type,
      target: { id: value.id, title: '图片' }, actor: change.actor, before: null, after: null,
      textChanges: change.textChanges, shapeChanges:change.shapeChanges, imageChanges:change.imageChanges, strokeChanges:change.strokeChanges,
      imageChange: change.imageChange, ...(change.connectorChanges?.length ? { connectorChanges: change.connectorChanges } : {}), ...(change.attachmentChanges?.length ? { attachmentChanges: change.attachmentChanges } : {}), changedIds: change.changedIds });
    return finishAction();
  }
  if (change.videoChange) {
    const video = (change.videoChange.after ?? change.videoChange.before)!;
    stack.undo.push({ session, lastRevision: change.revision, id: command.commandId, label: command.type,
      target: { id: video.id, title: video.content.site }, actor: change.actor, before: null, after: null,
      videoChange: change.videoChange, changedIds: change.changedIds });
    finishAction();
    return;
  }
  if (change.strokeChange) {
    const value = change.strokeChange.after ?? change.strokeChange.before!;
    stack.undo.push({ session, lastRevision: change.revision, id: command.commandId, label: command.type,
      target: { id: value.id, title: value.content.penKind === 'highlighter' ? '荧光笔' : '笔迹' },
      actor: change.actor, before: null, after: null, strokeChange: change.strokeChange, ...(change.attachmentChanges?.length ? { attachmentChanges: change.attachmentChanges } : {}), changedIds: change.changedIds });
    return finishAction();
  }
  if (change.shapeChange) {
    const value = change.shapeChange.after ?? change.shapeChange.before!;
    stack.undo.push({ session, lastRevision: change.revision, id: command.commandId, label: command.type,
      target: { id: value.id, title: value.content.shortText }, actor: change.actor, before: null, after: null,
      shapeChange: change.shapeChange, ...(change.connectorChanges?.length ? { connectorChanges: change.connectorChanges } : {}), ...(change.attachmentChanges?.length ? { attachmentChanges: change.attachmentChanges } : {}), changedIds: change.changedIds });
    return finishAction();
  }
  if (command.type === 'group.scale' || command.type === 'group.rotate90' || command.type === 'canvas.move' || command.type === 'group.move' || command.type === 'canvas.move-selection' || command.type === 'canvas.layer' || command.type === 'video.resize') {
    const changed = [
      ...(change.cardChanges ?? []).map(({ after }) => ({ kind: 'card' as const, after })),
      ...(change.textChanges ?? []).map(({ after }) => ({ kind: 'text' as const, after })),
      ...(change.shapeChanges ?? []).map(({ after }) => ({ kind: 'shape' as const, after })),
      ...(change.imageChanges ?? []).map(({ after }) => ({ kind: 'image' as const, after })),
      ...(change.strokeChanges ?? []).map(({ after }) => ({ kind: 'stroke' as const, after })),
      ...(change.videoChanges ?? []).map(({ after }) => ({ kind: 'video' as const, after })),
    ];
    const selected = command.type === 'canvas.layer'
      ? command.payload.itemIds.map(id => changed.find(value => value.after?.item.id === id)).find(Boolean) ?? changed[0]
      : changed[0];
    if (!selected?.after) return;
    const title = selected.kind === 'card' ? selected.after.title
      : selected.kind === 'text' ? textTitle(selected.after)
      : selected.kind === 'shape' ? selected.after.content.shortText
      : selected.kind === 'stroke' ? strokeTitle(selected.after)
      : selected.kind === 'video' ? selected.after.content.site
      : '图片';
    stack.undo.push({ session, lastRevision: change.revision, id: command.commandId, label: command.type, target: { id: selected.after.id, title }, actor: change.actor, before: null, after: null, cardChanges: change.cardChanges ?? [], textChanges: change.textChanges ?? [], shapeChanges: change.shapeChanges ?? [], imageChanges: change.imageChanges ?? [], ...(change.videoChanges?.length ? { videoChanges: change.videoChanges } : {}), strokeChanges: change.strokeChanges ?? [], changedIds: change.changedIds });
    return finishAction();
  }
  if (change.textChange) {
    const value = change.textChange.after ?? change.textChange.before!;
    const previous = stack.undo.at(-1);
    if (command.type === 'text.layout') {
      if (previous?.lastRevision === change.revision - 1) {
        previous.lastRevision = change.revision;
        if (previous.textChange?.after?.id === value.id) {
          previous.textChange.after.item = value.item;
          previous.changedIds = [...new Set([...previous.changedIds, value.item.id])];
        }
      }
      save(db, command.projectId, stack); return;
    }
    const editGroup = 'editGroup' in command ? command.editGroup : undefined;
    if (editGroup && previous?.editGroup === editGroup && previous.session === session && previous.actor.id === change.actor.id && previous.target.id === value.id && previous.lastRevision === change.revision - 1 && !stack.redo.length && (previous.label === command.type || (previous.label === 'text.create' && command.type === 'text.edit') || (previous.label === 'text.edit' && command.type === 'text.delete'))) {
      previous.textChange!.after = change.textChange.after;
      if (change.attachmentChanges?.length) previous.attachmentChanges = [...(previous.attachmentChanges ?? []), ...change.attachmentChanges];
      if (change.groupChanges) previous.groupChanges = change.groupChanges;
      if (change.containmentChanges) previous.containmentChanges = change.containmentChanges;
      if (change.connectorChanges?.length) previous.connectorChanges = [...(previous.connectorChanges ?? []), ...change.connectorChanges];
      previous.changedIds = [...new Set([...previous.changedIds, ...change.changedIds])];
      previous.lastRevision = change.revision;
      previous.target.title = value.content.runs.map(run => run.text).join('');
    } else stack.undo.push({ session, lastRevision: change.revision, ...(editGroup ? { editGroup } : {}), id: command.commandId, label: command.type, target: { id: value.id, title: value.content.runs.map(run => run.text).join('') }, actor: change.actor, before: null, after: null, textChange: change.textChange, ...(change.groupChanges ? { groupChanges: change.groupChanges } : {}), ...(change.containmentChanges ? { containmentChanges: change.containmentChanges } : {}), ...(change.connectorChanges?.length ? { connectorChanges: change.connectorChanges } : {}), ...(change.attachmentChanges?.length ? { attachmentChanges: change.attachmentChanges } : {}), changedIds: change.changedIds });
    return finishAction();
  }
  const after = change.after;
  const target = change.tagChange?.after ?? after ?? change.before;
  if (!target) return;
  const previous = stack.undo.at(-1);
  if (command.type === 'card.layout') {
    // Measured presentation is derived state, not another research action.
    // It must not split a title/create typing group on the project timeline.
    const hasFollowers = [change.textChanges, change.shapeChanges, change.imageChanges, change.strokeChanges].some(group => group?.length);
    const sameCard = !!(previous && previous.after && after && 'body' in previous.after && 'body' in after && previous.after.id === after.id);
    const fold = previous?.lastRevision === change.revision - 1 && sameCard && (previous.changedIds.includes(after.item.id) || hasFollowers);
    if (fold && previous && after && 'body' in after) {
      previous.lastRevision = change.revision;
      // 有随动时必须把测量后的高度写进同一条快照，否则重做会把批注放到新位置、卡片还停在旧高度。
      if ('body' in previous.after!) previous.after.item = after.item;
      if (!previous.changedIds.includes(after.item.id)) previous.changedIds = [...previous.changedIds, after.item.id];
      previous.textChanges = foldPoseChange(previous.textChanges, change.textChanges);
      previous.shapeChanges = foldPoseChange(previous.shapeChanges, change.shapeChanges);
      previous.imageChanges = foldPoseChange(previous.imageChanges, change.imageChanges);
      previous.strokeChanges = foldPoseChange(previous.strokeChanges, change.strokeChanges);
      if (hasFollowers) previous.changedIds = [...new Set([...previous.changedIds, ...change.changedIds])];
    } else if (previous?.lastRevision === change.revision - 1 && !hasFollowers) {
      previous.lastRevision = change.revision;
      if (
        previous.after && after && 'body' in previous.after &&
        'body' in after &&
        previous.after.id === after.id &&
        previous.changedIds.includes(after.item.id)
      )
        previous.after.item = after.item;
    } else if (hasFollowers && after && 'body' in after && change.before && 'body' in change.before) {
      stack.undo.push({ session, lastRevision: change.revision, id: command.commandId, label: command.type, target: { id: after.id, title: after.title }, actor: change.actor, before: change.before, after, textChanges: change.textChanges, shapeChanges: change.shapeChanges, imageChanges: change.imageChanges, strokeChanges: change.strokeChanges, changedIds: change.changedIds });
    }
    save(db, command.projectId, stack);
    return;
  }
  const editGroup = 'editGroup' in command ? command.editGroup : undefined;
  if (
    editGroup &&
    previous?.editGroup === editGroup &&
    previous.session === session &&
    previous.actor.id === change.actor.id &&
    previous.actor.type === change.actor.type &&
    after && previous.target.id === after.id &&
    (previous.label === command.type ||
      (previous.label === 'thought.create' && command.type === 'thought.title')) &&
    previous.lastRevision === change.revision - 1 &&
    !stack.redo.length
  ) {
    previous.after = after;
    previous.lastRevision = change.revision;
    previous.target.title = 'body' in after ? after.title : after.name;
    if (command.type === 'body.edit') {
      previous.changedIds = [...new Set([...previous.changedIds, ...change.changedIds])];
      previous.textChanges = foldPoseChange(previous.textChanges, change.textChanges);
      previous.shapeChanges = foldPoseChange(previous.shapeChanges, change.shapeChanges);
      previous.imageChanges = foldPoseChange(previous.imageChanges, change.imageChanges);
      previous.strokeChanges = foldPoseChange(previous.strokeChanges, change.strokeChanges);
    }
    const before = previous.before;
    if (before && 'body' in before && 'body' in after) {
      if (command.type === 'thought.title' && previous.label === 'thought.title' && before.title === after.title)
        stack.undo.pop();
      if (command.type === 'body.edit' && bodyContentUnchanged(before.body.blocks, after.body.blocks)) {
        const oldPolicy = before.item.heightPolicy, newPolicy = after.item.heightPolicy;
        const sameCardGeometry = canonical(before.item.pose) === canonical(after.item.pose) &&
          oldPolicy?.manualHeight === newPolicy?.manualHeight &&
          oldPolicy?.necessaryHeight === newPolicy?.necessaryHeight &&
          (oldPolicy?.previewFloor ?? 0) === (newPolicy?.previewFloor ?? 0);
        const sameFollowerGeometry = [
          ...(previous.textChanges ?? []), ...(previous.shapeChanges ?? []),
          ...(previous.imageChanges ?? []), ...(previous.strokeChanges ?? []),
        ].every(({ before, after }) => canonical(before?.item.pose) === canonical(after?.item.pose));
        if (sameCardGeometry && sameFollowerGeometry) stack.undo.pop();
        else previous.changedIds = previous.changedIds.filter(id => id !== after.body.id);
      }
    }
  } else
    stack.undo.push({
      session,
      lastRevision: change.revision,
      ...(editGroup ? { editGroup } : {}),
      id: command.commandId,
      label: command.type,
      target: { id: target.id, title: 'body' in target ? target.title : target.name },
      actor: change.actor,
      before: change.before,
      after,
      ...(change.tagChange ? { tagChange: change.tagChange } : {}),
      ...(change.cardChanges ? { cardChanges: change.cardChanges } : {}),
      ...(change.textChanges?.length ? { textChanges: change.textChanges } : {}),
      ...(change.shapeChanges?.length ? { shapeChanges: change.shapeChanges } : {}),
      ...(change.imageChanges?.length ? { imageChanges: change.imageChanges } : {}),
      ...(change.strokeChanges?.length ? { strokeChanges: change.strokeChanges } : {}),
      ...(change.attachmentChanges?.length ? { attachmentChanges: change.attachmentChanges } : {}),
      ...(change.containmentChanges ? { containmentChanges: change.containmentChanges } : {}),
      ...(change.connectorChanges?.length ? { connectorChanges: change.connectorChanges } : {}),
      changedIds: change.changedIds,
    });
  finishAction();
}
// redo 先补回标签与媒体再恢复对象，undo 顺序相反：撤销时对象须先离开，卡片才不会引用已删除的标签与资源。
function restorePasteLibrary(db: Database.Database, projectId: string, action: StoredAction, type: 'history.undo' | 'history.redo') {
  for (const change of action.tagChanges ?? []) restoreTag(db, projectId, change, type);
  for (const change of action.assetChanges ?? []) restoreAsset(db, projectId, change, type);
}
type RestoredAction = Pick<Change, 'before' | 'after' | 'changedIds'> & {
  [K in 'frameChanges' | 'cardLifecycleChanges' | 'groupChanges' | 'containmentChanges' | 'connectorChanges' | 'cardChanges' | 'tagChange' | 'textChange' | 'textChanges' | 'shapeChange' | 'shapeChanges' | 'strokeChange' | 'strokeChanges' | 'videoChange' | 'videoChanges' | 'imageChange' | 'imageChanges']?: Change[K] | undefined;
} & {
  deletedIds: string[];
};
type HistoryTravel = RestoredAction & {
  attachmentChanges: NonNullable<Change['attachmentChanges']>;
  target: HistoryAction['target'] & { label: string };
};
export function travelHistory(
  db: Database.Database,
  project: Project,
  type: 'history.undo' | 'history.redo',
  actionId?: string,
): HistoryTravel {
  const stack = load(db, project.id);
  const from = type === 'history.undo' ? stack.undo : stack.redo;
  requireThat(!actionId || from.at(-1)?.id === actionId, 'HISTORY_TARGET_CHANGED', '历史目标已变化，不能撤销其他操作', 409);
  const action = from.pop();
  requireThat(action, 'HISTORY_EMPTY', '没有可撤销或重做的操作', 409);
  const videoFailure = videoHistoryFailure(db, project.id, action, 'mapping.history');
  requireThat(!videoFailure, 'HISTORY_CORRUPT', `视频历史记录无法恢复（${videoFailure}）。`, 409);
  // 对象恢复与剪切资格同事务：任一步失败都整体回滚，不留“对象已恢复但资格未更新”。
  if (action.cut) travelCutState(db, project.id, action.cut.cutId, action.label, type);
  const restored = restoreHistoryAction(db, project, executableVideoAction(db, project.id, action), type);
  // 旧粘贴动作可能同时记录了附着与容器归属，按这次恢复后的归属决定能否附着。
  const attachmentChanges = restoreAttachments(db, project.id, action.attachmentChanges ?? [], type);
  (type === 'history.undo' ? stack.redo : stack.undo).push(action);
  save(db, project.id, stack);
  const changedIds = [...new Set([...restored.changedIds, ...attachmentChanges.map(change => (change.after ?? change.before!).id)])];
  return { ...restored, changedIds, attachmentChanges, target: { ...action.target, label: action.label } };
}

export function completeVideoHistory(db: Database.Database, projectId: string, videoId: string, commandId: string, revision: number) {
  const stack = load(db, projectId);
  for (const action of [...stack.undo, ...stack.redo]) {
    if (actionVideos(action).some(pair => (pair.after ?? pair.before)?.id === videoId))
      action.videoResults = { ...action.videoResults, [videoId]: commandId };
  }
  const latest = stack.undo.at(-1);
  if (latest?.lastRevision === revision - 1) latest.lastRevision = revision;
  save(db, projectId, stack);
}

function executableVideoAction(db: Database.Database, projectId: string, action: StoredAction): StoredAction {
  if (!action.videoResults) return action;
  const next = structuredClone(action);
  delete next.videoChange;
  delete next.videoChanges;
  for (const pair of actionVideos(action)) {
    const basis = (pair.after ?? pair.before)!;
    const command = Object.hasOwn(action.videoResults, basis.id) ? action.videoResults[basis.id] : undefined;
    const terminal = command ? recognitionResult(db, projectId, basis, command) : undefined;
    if (!terminal || 'video' in terminal) {
      const content = terminal ? terminal.video.content : basis.content;
      // A later title/cover receipt can reference the same already-fitted immutable pose.
      // Recover its exact recorded version pair for old actions without an opt-in.
      let fittedFrom = terminal?.fittedFrom;
      if (terminal && !fittedFrom && content.aspect && !terminal.video.item.pose.autoFit &&
          [pair.before, pair.after].some(side => side && !side.content.aspect)) {
        const id = db.prepare(`SELECT receipt ->> '$.commandId' FROM mapping_changes WHERE project_id=?
          AND receipt ->> '$.videoChange.after.item.versionId'=? AND receipt ->> '$.videoChange.after.item.id'=?
          AND receipt ->> '$.videoChange.before.item.versionId' != receipt ->> '$.videoChange.after.item.versionId'
          AND receipt ->> '$.videoChange.before.content.aspect' IS NULL
          AND receipt ->> '$.videoChange.after.content.aspect' IS NOT NULL LIMIT 1`)
          .pluck().get(projectId, terminal.video.item.versionId, terminal.video.item.id);
        if (typeof id === 'string') {
          const recorded = recognitionResult(db, projectId, basis, id);
          if (recorded && 'video' in recorded) fittedFrom = recorded.fittedFrom;
        }
      }
      const project = (side: CanvasVideo | null) => side && { ...side, content, item: {
        ...side.item, pose: terminal && fittedFrom === side.item.versionId ? terminal.video.item.pose :
          side.content.aspect ? side.item.pose : fittedVideoPose(side.item.pose, content),
      } };
      const projected = { before: project(pair.before), after: project(pair.after) };
      if (pair === action.videoChange) next.videoChange = projected;
      else (next.videoChanges ??= []).push(projected);
      continue;
    }
    const { card } = terminal;
    const at = (video: CanvasVideo): Card => ({ ...card, item: { ...card.item, pose: fallbackCardPose(video.item.pose),
      createdOrder: video.item.createdOrder, heightPolicy: { ...card.item.heightPolicy!, manualHeight: video.item.pose.height } } });
    if (pair.before && pair.after) (next.cardChanges ??= []).push({ before: at(pair.before), after: at(pair.after) });
    else {
      const cards = { before: pair.before && at(pair.before), after: pair.after && at(pair.after) };
      next.changedIds = [...new Set([...next.changedIds.filter(id => id !== basis.id), card.id, card.body.id])];
      if (pair === action.videoChange) { next.before = cards.before; next.after = cards.after; }
      else (next.cardLifecycleChanges ??= []).push(cards);
    }
  }
  return next;
}

function restoreHistoryAction(
  db: Database.Database,
  project: Project,
  action: StoredAction,
  type: 'history.undo' | 'history.redo',
): RestoredAction {
  if (action.label === 'attachment.attach' || action.label === 'attachment.detach') {
    return { before: null, after: null, changedIds: action.changedIds, deletedIds: [] };
  }
  if (action.frameChanges?.length) {
    if (type === 'history.redo') restorePasteLibrary(db, project.id, action, type);
    const frameChanges = action.frameChanges.map(change => restoreFrame(db, project.id, change, type));
    const restored = restoreGroupAction(db, project.id, action, type);
    if (type === 'history.undo') restorePasteLibrary(db, project.id, action, type);
    return { ...restored, frameChanges,
      changedIds: [...new Set([...action.changedIds, ...restored.changedIds])],
      deletedIds: [...new Set([...restored.deletedIds, ...frameChanges.filter(change => !change.after).map(change => change.before!.id)])],
    };
  }
  if (action.label === 'canvas.duplicate' || action.label === 'canvas.paste' || action.label === 'canvas.paste-cut') {
    if (type === 'history.redo') restorePasteLibrary(db, project.id, action, type);
    const restored = restoreGroupAction(db, project.id, action, type);
    if (type === 'history.undo') restorePasteLibrary(db, project.id, action, type);
    return restored;
  }
  if (action.label === 'canvas.delete-selection' || action.groupChanges || action.containmentChanges || action.videoChanges?.length) {
    return restoreGroupAction(db, project.id, action, type);
  }
  if (action.connectorChanges?.length && !action.before && !action.after && !action.textChange && !action.shapeChange && !action.imageChange) {
    const connectorChanges = action.connectorChanges.map(change => restoreConnector(db, project.id, change, type));
    return { before: null, after: null, connectorChanges, changedIds: action.changedIds,
      deletedIds: connectorChanges.filter(change => !change.after).map(change => change.before!.id),
    };
  }
  if (action.imageChange) {
    const imageChange = restoreImage(db, project.id, action.imageChange, type);
    const connectorChanges = action.connectorChanges?.map(change => restoreConnector(db, project.id, change, type));
    return { before: null, after: null, imageChange,
      textChanges:action.textChanges?.map(change=>restoreText(db,project.id,change,type)),
      shapeChanges:action.shapeChanges?.map(change=>restoreShape(db,project.id,change,type)),
      imageChanges:action.imageChanges?.map(change=>restoreImage(db,project.id,change,type)),
      strokeChanges:action.strokeChanges?.map(change=>restoreStroke(db,project.id,change,type)), ...(connectorChanges?.length ? { connectorChanges } : {}), changedIds: action.changedIds,
      deletedIds: imageChange.after ? [] : action.changedIds };
  }
  if (action.videoChange) {
    const videoChange = restoreVideo(db, project.id, action.videoChange, type);
    return { before: null, after: null, videoChange, changedIds: action.changedIds,
      deletedIds: videoChange.after ? [] : action.changedIds };
  }
  if (action.strokeChange) {
    const strokeChange = restoreStroke(db, project.id, action.strokeChange, type);
    return { before: null, after: null, strokeChange, changedIds: action.changedIds,
      deletedIds: strokeChange.after ? [] : action.changedIds };
  }
  if (action.shapeChange) {
    const shapeChange = restoreShape(db, project.id, action.shapeChange, type);
    const connectorChanges = action.connectorChanges?.map(change => restoreConnector(db, project.id, change, type));
    return { before: null, after: null, shapeChange, ...(connectorChanges?.length ? { connectorChanges } : {}), changedIds: action.changedIds,
      deletedIds: shapeChange.after ? [] : action.changedIds };
  }
  if ((action.textChanges?.length || action.shapeChanges?.length || action.imageChanges?.length || action.strokeChanges?.length) && !(action.before && 'body' in action.before) && !(action.after && 'body' in action.after)) {
    const textChanges = (action.textChanges ?? []).map(change => restoreText(db, project.id, change, type));
    const shapeChanges = (action.shapeChanges ?? []).map(change => restoreShape(db, project.id, change, type));
    const strokeChanges = (action.strokeChanges ?? []).map(change => restoreStroke(db, project.id, change, type));
    const imageChanges = (action.imageChanges ?? []).map(change => restoreImage(db, project.id, change, type));
    const cardChanges = restoreGeometry(db, project.id, action.cardChanges ?? [], type, action.label === 'group.scale');
    return { before: null, after: null, cardChanges, textChanges, shapeChanges, imageChanges, strokeChanges, changedIds: action.changedIds, deletedIds: [] };
  }
  if (action.textChange) {
    const textChange = restoreText(db, project.id, action.textChange, type);
    const connectorChanges = action.connectorChanges?.map(change => restoreConnector(db, project.id, change, type));
    const { before, after } = textChange;
    const identity = after ?? before!;
    const changedIds = [...new Set([
      ...(!before || !after || before.versionId !== after.versionId ? [identity.id] : []),
      ...(!before || !after || before.item.versionId !== after.item.versionId ? [identity.item.id] : []),
      ...(connectorChanges ?? []).map(change => (change.after ?? change.before!).id),
    ])];
    return { before: null, after: null, textChange, ...(connectorChanges?.length ? { connectorChanges } : {}), changedIds, deletedIds: after ? [] : changedIds };
  }
  const desired = type === 'history.undo' ? action.before : action.after;
  if (action.tagChange) {
    const tagChange = restoreTag(db, project.id, action.tagChange, type);
    const cardChanges = action.cardChanges ? restoreTagCards(db, project.id, action.cardChanges, type) : undefined;
    return { before: null, after: null, tagChange, cardChanges, changedIds: action.changedIds, deletedIds: tagChange.after.deleted ? [tagChange.after.id] : [] };
  }
  if (action.cardChanges) {
    const cardChanges = restoreGeometry(db, project.id, action.cardChanges, type);
    const textChanges = (action.textChanges ?? []).map(change => restoreText(db, project.id, change, type));
    const shapeChanges = (action.shapeChanges ?? []).map(change => restoreShape(db, project.id, change, type));
    const imageChanges = (action.imageChanges ?? []).map(change => restoreImage(db, project.id, change, type));
    const strokeChanges = (action.strokeChanges ?? []).map(change => restoreStroke(db, project.id, change, type));
    return {
      before: cardChanges[0]!.before,
      after: cardChanges[0]!.after,
      cardChanges,
      ...(textChanges.length ? { textChanges } : {}),
      ...(shapeChanges.length ? { shapeChanges } : {}),
      ...(imageChanges.length ? { imageChanges } : {}),
      ...(strokeChanges.length ? { strokeChanges } : {}),
      changedIds: action.changedIds,
      deletedIds: [],
    };
  }
  const identity = action.after ?? action.before!;
  let before: Card | Project | null, after: Card | Project | null;
  if ('body' in identity) {
    ({ before, after } = restoreCard(db, project.id, {
      before: action.before && 'body' in action.before ? action.before : null,
      after: action.after && 'body' in action.after ? action.after : null,
    }, type, action.changedIds, {
      reconcileMedia: shouldReconcileCardMediaTasks(action.label),
      restorePatchedText: action.label === 'body.patch',
    }));
  } else {
    before = project; after = desired ? { ...desired as Project, versionId: randomUUID(), revision: project.revision + 1 } : null;
    if (after) db.prepare('UPDATE mapping_projects SET name=?,version_id=? WHERE id=?').run(after.name, after.versionId, project.id);
  }
  const connectorChanges = action.connectorChanges?.map(change => restoreConnector(db, project.id, change, type));
  const textChanges = (action.textChanges ?? []).map(change => restoreText(db, project.id, change, type));
  const shapeChanges = (action.shapeChanges ?? []).map(change => restoreShape(db, project.id, change, type));
  const imageChanges = (action.imageChanges ?? []).map(change => restoreImage(db, project.id, change, type));
  const strokeChanges = (action.strokeChanges ?? []).map(change => restoreStroke(db, project.id, change, type));
  const lifecycleAppearance =
    (!before || !after) && 'body' in identity
      ? ((before && 'body' in before ? before.appearance?.id : undefined) ??
        (after && 'body' in after ? after.appearance?.id : undefined))
      : undefined;
  const changedIds = [
    ...new Set([...action.changedIds, ...(lifecycleAppearance ? [lifecycleAppearance] : []), ...((!before || !after) && 'body' in identity ? [before && 'body' in before ? before.cardTags?.id : undefined, after && 'body' in after ? after.cardTags?.id : undefined, before && 'body' in before ? before.attachments?.id : undefined, after && 'body' in after ? after.attachments?.id : undefined].filter((id): id is string => !!id) : [])]),
  ];
  return {
    before,
    after,
    ...(connectorChanges?.length ? { connectorChanges } : {}),
    ...(textChanges.length ? { textChanges } : {}),
    ...(shapeChanges.length ? { shapeChanges } : {}),
    ...(imageChanges.length ? { imageChanges } : {}),
    ...(strokeChanges.length ? { strokeChanges } : {}),
    changedIds,
    deletedIds: after ? [] : changedIds,
  };
}

// A no-op is not a history entry, but a different command still closes typing.
export function interruptGroup(db: Database.Database, command: Command, session: string) {
  const stack = load(db, command.projectId);
  const previous = stack.undo.at(-1);
  if (!previous?.editGroup) return;
  if (
    'editGroup' in command &&
    command.editGroup === previous.editGroup &&
    session === previous.session &&
    'id' in command.payload &&
    command.payload.id === previous.target.id &&
    (command.type === previous.label ||
      (command.type === 'thought.title' && previous.label === 'thought.create') ||
      (command.type === 'text.edit' && previous.label === 'text.create'))
  )
    return;
  delete previous.editGroup;
  save(db, command.projectId, stack);
}

// Async completion belongs to the original insertion/replacement action, even
// when another card has since been edited. Preserve the chronological stack;
// replace only snapshots that still carry that exact request ticket.
export function completeMediaHistory(
  db: Database.Database,
  projectId: string,
  cardId: string,
  ticket: string,
  replacement: import('./contracts.js').Block,
  revision: number,
) {
  const stack = load(db, projectId);
  const update = (card: Card | Project | null) => {
    if (!card || !('body' in card) || card.id !== cardId) return;
    const blocks = projectMediaHistoryBlocks(card.body.blocks, ticket, replacement);
    if (blocks) {
      card.body.blocks = blocks;
      card.body.versionId = randomUUID();
      retainCardVersions(db, projectId, card);
    }
  };
  for (const action of [...stack.undo, ...stack.redo]) {
    update(action.before);
    update(action.after);
    for (const change of [...(action.cardChanges ?? []), ...(action.cardLifecycleChanges ?? [])]) {
      update(change.before);
      update(change.after);
    }
  }
  const latest=stack.undo.at(-1);
  if(latest?.lastRevision===revision-1)latest.lastRevision=revision;
  save(db, projectId, stack);
}
