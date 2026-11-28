import { z } from 'zod';
import { answerReference } from '../mapping/chat-candidate.js';
import { requireThat } from '../domain/errors.js';
import type { ChatModel } from './codex.js';

const id = z.string().min(1).max(160);
export const handoffRequest = z.strictObject({requestId:z.uuid(),targetProjectId:id,answerRef:answerReference,paragraph:z.int().positive()});
export const handoffMaterial = z.strictObject({kind:z.enum(['card','pdf']),id});
export type HandoffMaterial = z.infer<typeof handoffMaterial>;
export const handoffAccess = handoffMaterial.extend({allow:z.boolean()});
export const savedHandoff = z.strictObject({sourceProjectId:id,sourceConversationId:z.uuid(),answerRef:answerReference,
  paragraph:z.int().positive(),text:z.string().min(1).max(200000),grants:z.array(handoffMaterial)});
export type Handoff = z.infer<typeof savedHandoff>;
export type HandoffPermission = (sample:{sourceProjectId:string;targetProjectId:string;conversationId:string;model:ChatModel;sha256:string})=>boolean;
export function requireHandoffAccess(handoff:Handoff | undefined,projectId:string,kind:HandoffMaterial['kind'],id:string) {
  requireThat(handoff?.sourceProjectId === projectId && handoff.grants.some(row=>row.kind === kind && row.id === id),
    'HANDOFF_SOURCE_FORBIDDEN','此对话尚未获准读取这项原项目材料。',403);
}
