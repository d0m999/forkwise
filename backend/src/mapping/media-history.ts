import type Database from 'better-sqlite3';
import { MappingCommand, type Block } from './contracts.js';
import { imageTask, validImage } from './media-blocks.js';
import { isRecord } from './package-verify.js';

export function projectMediaHistoryBlocks(blocks: Block[], ticket: string, replacement: Block): Block[] | undefined {
  let changed = false;
  const projected = blocks.map(block => {
    if (imageTask(block)?.ticket !== ticket) return block;
    changed = true;
    if (replacement.type === 'image' && !imageTask(replacement)) {
      const { request, ...prior } = block;
      const identity = block.type === 'image' ? prior
        : { id: block.id, type: 'image', ...(block.inlineId ? { inlineId: block.inlineId } : {}) };
      return {
        ...identity,
        assetId: replacement.assetId,
        name: replacement.name,
        mime: replacement.mime,
        naturalWidth: replacement.naturalWidth,
        naturalHeight: replacement.naturalHeight,
      };
    }
    const task = structuredClone(imageTask(replacement)!);
    if (block.type === 'image') return { ...block, request: task };
    const { inlineId, ...content } = task;
    return { ...content, id: block.id, ...(block.inlineId ? { inlineId: block.inlineId } : {}) };
  });
  return changed ? projected : undefined;
}

function receiptBlock(card: unknown, cardId: string, blockId: string): Block | undefined {
  if (!isRecord(card) || card.id !== cardId || !isRecord(card.body) || !Array.isArray(card.body.blocks)) return;
  const block: unknown = card.body.blocks.find(block => isRecord(block) && block.id === blockId);
  if (isRecord(block) && typeof block.type === 'string') return block as Block;
}

export function recordedMediaResults(db: Database.Database, projectId: string, afterRevision: number) {
  const records = db.prepare(`
    SELECT command_id,request,receipt FROM mapping_receipts
    WHERE project_id=? AND instr(request, '"type":"media.') > 0
  `).iterate(projectId) as Iterable<{ command_id: string; request: string; receipt: string }>;
  const findChange = db.prepare('SELECT receipt FROM mapping_changes WHERE project_id=? AND revision=?');
  const results: { revision: number; cardId: string; ticket: string; replacement: Block }[] = [];
  for (const row of records) {
    const receipt: unknown = JSON.parse(row.receipt);
    if (!isRecord(receipt) || receipt.projectId !== projectId || receipt.commandId !== row.command_id ||
      typeof receipt.revision !== 'number' || !Number.isSafeInteger(receipt.revision) || receipt.revision <= afterRevision) continue;
    const request = MappingCommand.safeParse(JSON.parse(row.request));
    if (!request.success) continue;
    const command = request.data;
    if (command.projectId !== projectId || command.commandId !== row.command_id ||
      (command.type !== 'media.finish' && command.type !== 'media.fail' && command.type !== 'media.retry')) continue;
    const stored = findChange.get(projectId, receipt.revision) as { receipt: string } | undefined;
    if (!stored) continue;
    const change: unknown = JSON.parse(stored.receipt);
    if (!isRecord(change) || change.projectId !== projectId || change.commandId !== command.commandId || change.revision !== receipt.revision) continue;
    const { id, blockId } = command.payload;
    const before = receiptBlock(change.before, id, blockId), replacement = receiptBlock(change.after, id, blockId);
    if (!before || !replacement || imageTask(before)?.ticket !== command.expected) continue;
    const task = imageTask(replacement);
    const matches = command.type === 'media.finish'
      ? !task && validImage(replacement) && replacement.assetId === command.payload.assetId
      : command.type === 'media.fail'
        ? task?.ticket === command.expected && task.status === 'failed' && task.reason === command.payload.reason
        : task?.ticket === command.payload.ticket && task.status === 'queued';
    if (matches) results.push({ revision: receipt.revision, cardId: id, ticket: command.expected, replacement });
  }
  return results.sort((a, b) => a.revision - b.revision);
}
