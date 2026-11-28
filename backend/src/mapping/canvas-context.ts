import type Database from 'better-sqlite3';
import { z } from 'zod';
import { selectedCardIdentities, type SelectionMember } from './selection-cards.js';
import { endpointKind, type ConnectorEndpoint } from './connector-contracts.js';
import { readFrames } from './frame.js';
import { frameDescendants } from './frame-spatial.js';
import { readContainment, readGroupRecords } from './group.js';

export const canvasTarget = z.strictObject({kind:z.enum(['group','frame','connector']),id:z.string().min(1).max(160)});
export type CanvasTarget = z.infer<typeof canvasTarget>;
export const contextTarget = canvasTarget.extend({kind:z.enum(['group','frame','connector','image'])});
export type ContextTarget = z.infer<typeof contextTarget>;
export const canvasChip = contextTarget.extend({title:z.string()});
export type CanvasChip = z.infer<typeof canvasChip>;

export type CanvasSelectionSnapshot = CanvasTarget & {title:string} & {version:string; members:SelectionMember[];hasImages?:true};

export function readImageChips(db: Database.Database, projectId: string, ids: string[]) {
  const rows = db.prepare(`WITH requested(id) AS (SELECT DISTINCT value FROM json_each(?)),
    images(id, ordering) AS (SELECT value ->> '$.item.id', value ->> '$.item.createdOrder' FROM mapping_images WHERE project_id=?)
    SELECT requested.id, image.ordering, parent.id AS parent
    FROM requested LEFT JOIN images image ON image.id=requested.id
    LEFT JOIN mapping_attachments link ON link.project_id=? AND link.item_id=requested.id
    LEFT JOIN images parent ON parent.id=link.value ->> '$.target.itemId'
    WHERE image.id IS NOT NULL OR parent.id IS NOT NULL`)
    .all(JSON.stringify(ids),projectId,projectId) as {id:string;ordering:number | null;parent:string | null}[];
  return rows.map(row=>({kind:'image' as const,id:row.id,title:row.parent ? '图片批注' : '图片 '+row.ordering}));
}
export function readCanvasSelection(db:Database.Database,projectId:string,target:CanvasTarget,includeMembers:boolean):CanvasSelectionSnapshot | null {
  const {kind,id} = target;
  const table = {group:'mapping_groups',frame:'mapping_frames',connector:'mapping_connectors'}[kind];
  const row = db.prepare(`SELECT json_extract(value,'$.versionId') AS version, json_extract(value,'$.name') AS name,
    json_extract(value,'$.createdOrder') AS createdOrder, json_extract(value,'$.itemId') AS groupItemId
    FROM ${table} WHERE project_id=? AND id=?`).get(projectId,id) as
    {version:string;name:string | null;createdOrder:number | null;groupItemId:string | null} | undefined;
  if (!row) return null;
  const title = kind === 'group' ? '组合 ' + row.createdOrder : kind === 'frame' ? row.name || '未命名分区' : '普通连线';
  const identity = {kind,id,title,version:row.version};
  if (!includeMembers) return {...identity,members:[]};
  const itemIds = new Set<string>(), endpoints = new Map<string,'start'|'end'>();
  if (kind === 'connector') {
    const ends = db.prepare(`SELECT value -> '$.start' AS start, value -> '$.end' AS end
      FROM mapping_connectors WHERE project_id=? AND id=?`).get(projectId,id) as {start:string;end:string};
    for (const which of ['start','end'] as const) {
      const end = JSON.parse(ends[which]) as ConnectorEndpoint;
      if (end.kind === 'bound' && endpointKind(end) === 'item') {
        itemIds.add(end.itemId);
        endpoints.set(end.itemId,which);
      }
    }
  } else {
    const containment = readContainment(db,projectId);
    const groupItems = new Set<string>();
    if (kind === 'group') groupItems.add(row.groupItemId!);
    else {
      const descendants = frameDescendants({frames:readFrames(db,projectId),containment,cards:[]},[id]);
      for (const member of containment) if (member.parent?.kind === 'frame' && descendants.has(member.parent.id)) itemIds.add(member.id);
      for (const group of readGroupRecords(db,projectId)) if (itemIds.has(group.itemId)) groupItems.add(group.itemId);
    }
    for (const member of containment) if (member.parent?.kind === 'group' && groupItems.has(member.parent.id)) itemIds.add(member.id);
  }
  const rows = selectedCardIdentities(db,projectId,itemIds);
  const members = rows.map(({itemId,...card}) => {
    const endpoint = endpoints.get(itemId);
    return endpoint ? {...card,endpoint} : card;
  });
  if (target.kind === 'connector') members.sort((a,b) => Number(a.endpoint === 'end') - Number(b.endpoint === 'end'));
  const hasImages = kind === 'group' && itemIds.size && readImageChips(db,projectId,[...itemIds]).length > 0;
  return {...identity,members,...(hasImages ? {hasImages:true} : {})};
}
