import { createHash } from 'node:crypto';
import { z } from 'zod';

const nativeStatus = z.enum(['inProgress', 'completed', 'failed', 'declined']);
export const nativeToolItem = z.object({
  id: z.string(), type: z.enum(['commandExecution', 'fileChange']), command: z.string().optional(), cwd: z.string().optional(),
  aggregatedOutput: z.string().nullish(), status: z.string().optional(), exitCode: z.number().nullish(),
  changes: z.array(z.object({ path: z.string(), diff: z.string(),
    kind: z.object({ type: z.string(), move_path: z.string().nullish(), movePath: z.string().nullish() }).optional() })).optional(),
});
export const nativeToolEvent = z.object({ threadId: z.string(), turnId: z.string(), item: nativeToolItem });
export type NativeToolItem = z.infer<typeof nativeToolItem>;

const activityScope = z.object({ projectId: z.string().optional(), conversationId: z.string(), threadId: z.string(),
  turnId: z.string(), itemId: z.string(), model: z.string().optional() });
type ActivityScope = z.infer<typeof activityScope>;
export type NativeToolStatus = z.infer<typeof nativeStatus> | 'blocked' | 'interrupted' | 'waitingApproval' | 'waitingInput' | 'unverified';
export type NativeToolActivity = ActivityScope & {
  kind: NativeToolItem['type'] | 'requestUserInput'; status: NativeToolStatus; summary: string;
  // UTF-16 offsets into the original text. Never infer labels from command output or patches.
  labelRanges?: [number, number][];
};
const inputQuestions = z.array(z.object({ header: z.string(), question: z.string() }));
export function questionFingerprint(questions: readonly { id: string; header: string; question: string;
  isOther: boolean; isSecret: boolean; options?: { label: string; description: string }[] | null | undefined }[]) {
  const shape = questions.map(({ id, header, question, isOther, isSecret, options }) =>
    [id, header, question, isOther, isSecret, options?.map(({ label, description }) => [label, description]) ?? null]);
  return createHash('sha256').update(JSON.stringify(shape)).digest('hex');
}
export const inputActivityReceipt = activityScope.extend({
  questions: inputQuestions, turnStatus: z.enum(['completed', 'failed', 'interrupted']).optional(),
  status: z.enum(['completed', 'interrupted', 'unverified']),
  nativeOrder: z.int().positive().optional(),
  afterItemId: z.string().optional(),
  beforeItemId: z.string().optional(),
  awaitingAnswer: z.literal(true).optional(),
  questionFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  start: z.object({ size: z.int().nonnegative(), checkpoint: z.string().regex(/^[a-f0-9]{64}$/) }).optional(),
});
export type InputActivityReceipt = z.infer<typeof inputActivityReceipt>;

const labels: Record<NativeToolStatus, string> = {
  inProgress: '执行中', completed: '已完成', failed: '失败', declined: '已拒绝', blocked: '执行被阻止',
  interrupted: '已中断', waitingApproval: '等待审批', waitingInput: '等待回答', unverified: '结果未确认',
};

type ToolLine = string | { label: string; value?: string };

export function toolActivityMessage(tool: NativeToolActivity, details: ToolLine[], label = labels[tool.status]) {
  let text = label;
  const labelRanges: [number, number][] = [[0, label.length]];
  for (const line of details) {
    if (!line) continue;
    text += '\n';
    if (typeof line === 'string') text += line;
    else {
      labelRanges.push([text.length, text.length + line.label.length]);
      text += line.label + (line.value === undefined ? '' : ' ' + line.value);
    }
  }
  return { id: tool.itemId, role: 'tool' as const, text, tool: { ...tool, labelRanges } };
}

export function nativeToolMessage(item: NativeToolItem, scope: Omit<ActivityScope, 'itemId'>,
  turnStatus: string, approval?: 'waiting' | 'recorded') {
  const native = nativeStatus.safeParse(item.status).data;
  const status = approval === 'waiting' && native === 'inProgress' ? 'waitingApproval'
    : native === 'declined' && !approval ? 'blocked'
    : native === 'inProgress' && turnStatus !== 'inProgress' ? 'unverified'
    : native ?? 'unverified';
  const summary = item.command ?? item.changes?.[0]?.path ?? '';
  const changes = item.changes?.flatMap<ToolLine>(({ path, diff, kind }) => {
    const destination = kind?.move_path ?? kind?.movePath;
    const operation = kind?.type === 'add' ? '新增' : kind?.type === 'delete' ? '删除' : kind?.type === 'update' ? '修改' : '';
    return [operation ? { label: operation, value: path } : path, destination ? { label: '移动至', value: destination } : '', diff];
  }) ?? [];
  return toolActivityMessage({ ...scope, itemId: item.id, kind: item.type, status, summary },
    [item.command ?? '', item.cwd ? { label: '工作目录', value: item.cwd } : '', item.exitCode != null ? { label: '退出码', value: String(item.exitCode) } : '',
      item.aggregatedOutput ?? '', ...changes],
    status === 'unverified' && turnStatus === 'interrupted' ? '本轮已中断，工具结果未确认' : undefined);
}

export function inputActivityMessage(scope: ActivityScope, questions: z.infer<typeof inputQuestions>,
  status: NativeToolStatus, positionUnknown = false) {
  const summary = questions[0]?.header || questions[0]?.question || '';
  return toolActivityMessage({ ...scope, kind: 'requestUserInput', status, summary },
    [...questions.flatMap(({ header, question }) => [header, question]), ...(positionUnknown ? [{ label: '同回合内的具体位置未确认。' }] : [])]);
}
