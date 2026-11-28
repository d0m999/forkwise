import type Database from 'better-sqlite3';
import type { Card } from './contracts.js';

export interface SelectionMember {
  cardId:string;
  title:string;
  titleVersion:string;
  bodyId:string;
  bodyVersion:string;
  endpoint?:'start'|'end';
}
// Keep ordinary bodies inside SQLite. Imported opaque blocks may exceed SQLite's JSON depth
// limit, so those rows use the project's normal JSON parser to resolve the same identities.
export function selectedCardIdentities(db:Database.Database,projectId:string,itemIds:ReadonlySet<string>) {
  if (!itemIds.size) return [];
  const rows = db.prepare(`SELECT CASE WHEN json_valid(value) THEN json_object(
    'cardId',id,'itemId',value ->> '$.item.id','title',value ->> '$.title','titleVersion',value ->> '$.versionId',
    'bodyId',value ->> '$.body.id','bodyVersion',value ->> '$.body.versionId') END AS identity,
    CASE WHEN NOT json_valid(value) THEN value END AS opaque
    FROM mapping_cards WHERE project_id=? AND CASE WHEN json_valid(value)
    THEN value ->> '$.item.id' IN (SELECT value FROM json_each(?)) ELSE 1 END ORDER BY rowid`)
    .all(projectId,JSON.stringify([...itemIds])) as {identity:string | null;opaque:string | null}[];
  return rows.flatMap(row=>{
    if (row.identity) return [JSON.parse(row.identity) as SelectionMember & {itemId:string}];
    const card = JSON.parse(row.opaque!) as Card;
    return itemIds.has(card.item.id) ? [{cardId:card.id,itemId:card.item.id,title:card.title,titleVersion:card.versionId,
      bodyId:card.body.id,bodyVersion:card.body.versionId}] : [];
  });
}
