import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { requireThat } from '../domain/errors.js';
import { canvasTarget, type CanvasSelectionSnapshot } from '../mapping/canvas-context.js';
import { formatCardReference } from '../mapping/card-reference.js';
import type { ChatModel } from './codex.js';

export const selectionTool = 'forkwise_read_selection';
export const selectionArgs = canvasTarget.extend({part:z.enum(['members','label']),offset:z.int().nonnegative().optional()});
export const selectionGrant = canvasTarget.extend({version:z.string(),part:z.enum(['identity','members','label']),sha256:z.string(),
  marker:z.string().optional()});
export type SelectionGrant = z.infer<typeof selectionGrant>;
export type SelectionPermission = (sample:Omit<SelectionGrant,'marker'> & {projectId:string;model:ChatModel})=>boolean;
export function checkSelectionPermission(allow:SelectionPermission | undefined,projectId:string,model:ChatModel,grant:SelectionGrant) {
  const {kind,id,version,part,sha256} = grant;
  requireThat(allow?.({projectId,model,kind,id,version,part,sha256}),'CODEX_SELECTION_BLOCKED','本轮模型尚未获准读取此画布选区。',403);
}

export class TurnSelections {
  constructor(private readonly projectId:string,private readonly model:ChatModel,private readonly allow:SelectionPermission | undefined,
    readonly snapshots:CanvasSelectionSnapshot[], private readonly record:{selectionGrants?:SelectionGrant[] | undefined}) {}
  private authorize(snapshot:CanvasSelectionSnapshot,part:SelectionGrant['part'],value:unknown) {
    const sha256 = createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const grant = {kind:snapshot.kind,id:snapshot.id,version:snapshot.version,part,sha256};
    checkSelectionPermission(this.allow,this.projectId,this.model,grant);
    return grant;
  }
  reauthorize() {
    for (const row of this.record.selectionGrants ?? []) checkSelectionPermission(this.allow,this.projectId,this.model,row);
  }
  identities() {
    return this.snapshots.map(snapshot=>{
      const {kind,id,title,version} = snapshot;
      const value = {kind,id,title,version};
      (this.record.selectionGrants ??= []).push(this.authorize(snapshot,'identity',value));
      return value;
    });
  }
  read(args:unknown,readLabel:(id:string,version:string)=>string,publish:()=>void) {
    const {kind,id,part,offset = 0} = selectionArgs.parse(args);
    const snapshot = this.snapshots.find(row=>row.kind === kind && row.id === id);
    requireThat(snapshot,'CODEX_SELECTION_BLOCKED','对象不在本轮选区内。',403);
    const {version,members} = snapshot;
    requireThat(part !== 'label' || (kind === 'connector' && !offset),'INVALID_TOOL','仅普通连线可读取标签。',400);
    const cards = part === 'members' ? members.slice(offset,offset+20).map(member=>({
      reference:formatCardReference(this.projectId,member.cardId),...(member.endpoint ? {endpoint:member.endpoint} : {})})) : undefined;
    const value = cards ? {kind,id,version,offset,cards,nextOffset:offset+20 < members.length ? offset+20 : null}
      : {kind,id,version,text:readLabel(id,version)};
    const grant = this.authorize(snapshot,part,value);
    const grants = this.record.selectionGrants ??= [];
    const existing = grants.find(row=>row.sha256 === grant.sha256 && row.part === part);
    const marker = part === 'label' ? existing?.marker ?? '[[fw:'+randomUUID()+']]' : undefined;
    if (!existing) grants.push({...grant,...(marker ? {marker} : {})});
    try { publish(); } catch (error) { if (!existing) grants.pop(); throw error; }
    return marker ? {...value,citation:marker} : value;
  }
}
