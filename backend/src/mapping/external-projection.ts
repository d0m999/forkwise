import type Database from 'better-sqlite3';
import { requireThat } from '../domain/errors.js';
import type { Card, Project, Tag } from './contracts.js';
import { allowsExternalCard, type ExternalScope } from './external-access-contracts.js';
import { editableBlock } from './general-blocks.js';
import { readTags } from './tags.js';

export function requireExternalCard(scope: ExternalScope, cardId: string) {
  requireThat(allowsExternalCard(scope, cardId), 'EXTERNAL_SCOPE_FORBIDDEN', '此外部授权未包含该卡片', 403);
}

export function projectExternalCard(card: Card, tags: readonly Tag[]): Card {
  const { id, title, versionId, body, item, cardTags } = card;
  const { x, y, width, height } = item.pose;
  return {
    id, title, versionId,
    item: { id: item.id, versionId: item.versionId, pose: { x, y, width, height } },
    ...(cardTags ? { cardTags: { id: cardTags.id, versionId: cardTags.versionId,
      tagIds: cardTags.tagIds.filter(id => tags.some(tag => tag.id === id && !tag.deleted)) } } : {}),
    body: { id: body.id, versionId: body.versionId, blocks: projectExternalBlocks(body.blocks) },
  };
}

export function projectExternalBlocks(blocks: Card['body']['blocks']): Card['body']['blocks'] {
  // Retain displayed text and table cells, with explicit fields. Rich media,
  // references, opaque extension JSON and material provenance have other scopes.
  return blocks.filter(block => ['text', 'heading', 'listItem', 'quote', 'code', 'table'].includes(block.type) && editableBlock(block))
    .map(({ id, type, text, rows, header, language, wrap, level, listType, checked }) => {
      if (type === 'table') return { id, type, header, rows: (rows as { text: string }[][])
        .map(row => row.map(cell => ({ text: cell.text }))) };
      if (type === 'code') return { id, type, text, language, wrap };
      if (type === 'heading') return { id, type, text, level };
      if (type === 'listItem') return { id, type, text, listType, ...(listType === 'todo' ? { checked } : {}) };
      return { id, type, text };
    });
}

export function readExternalCards(db: Database.Database, project: Project, scope: ExternalScope): { project: Project; cards: Card[]; tags: Tag[] } {
  const rows = db.prepare(`SELECT c.value FROM mapping_cards c JOIN mapping_card_ids i ON i.id=c.id
    WHERE c.project_id=@projectId AND (@cardIds IS NULL OR c.id IN (SELECT value FROM json_each(@cardIds))) ORDER BY i.rowid`)
    .all({ projectId: project.id, cardIds: scope.objects.kind === 'project' ? null : JSON.stringify(scope.objects.cardIds) }) as { value: string }[];
  const projectTags = readTags(db, project.id);
  const cards = rows.map(row => projectExternalCard(JSON.parse(row.value) as Card, projectTags));
  const tagIds = new Set(cards.flatMap(card => card.cardTags?.tagIds ?? []));
  const tags = projectTags.filter(tag => tagIds.has(tag.id));
  return { project, cards, tags };
}
