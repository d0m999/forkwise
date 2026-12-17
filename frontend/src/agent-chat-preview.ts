import type { NativePreviewUpdate } from '../../backend/src/agent-chat/chat';
import type { NativeContextUsage } from '../../backend/src/agent-chat/native-context-usage';

function isNativeToolActivity(value: unknown, update: Record<string, unknown>, text: string) {
  if (!value || typeof value !== 'object') return false;
  const tool = value as Record<string, unknown>;
  if (tool.labelRanges !== undefined) {
    if (!Array.isArray(tool.labelRanges)) return false;
    let previous = 0;
    for (const range of tool.labelRanges) {
      if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isSafeInteger) ||
          range[0] < previous || range[0] >= range[1] || range[1] > text.length) return false;
      previous = range[1];
    }
  }
  return tool.projectId === update.projectId && tool.conversationId === update.conversationId &&
    tool.threadId === update.threadId && tool.turnId === update.turnId && tool.model === update.model &&
    typeof tool.itemId === 'string' && typeof tool.summary === 'string' &&
    (tool.kind === 'commandExecution' || tool.kind === 'fileChange' || tool.kind === 'requestUserInput') &&
    ['inProgress', 'completed', 'failed', 'declined', 'blocked', 'interrupted', 'waitingApproval', 'waitingInput', 'unverified'].includes(tool.status as string);
}

function isNativeContextUsage(value: unknown): value is NativeContextUsage {
  if (!value || typeof value !== 'object') return false;
  const usage = value as Record<string, unknown>;
  const count = (tokens: unknown) => typeof tokens === 'number' && Number.isSafeInteger(tokens) && tokens >= 0;
  return typeof usage.projectId === 'string' && typeof usage.conversationId === 'string' && typeof usage.threadId === 'string' &&
    typeof usage.turnId === 'string' && typeof usage.model === 'string' && count(usage.totalTokens) &&
    (usage.estimated === undefined || usage.estimated === true) &&
    ((usage.usedTokens === undefined && usage.windowTokens === undefined && usage.estimated === undefined) ||
      (count(usage.usedTokens) && typeof usage.windowTokens === 'number' && usage.windowTokens > 0 && Number.isSafeInteger(usage.windowTokens)));
}

function isNativePreviewUpdate(value: unknown): value is NativePreviewUpdate {
  if (!value || typeof value !== 'object') return false;
  const update = value as Record<string, unknown>;
  if (typeof update.projectId !== 'string' || typeof update.conversationId !== 'string' ||
      !Number.isSafeInteger(update.revision) || !Number.isSafeInteger(update.checkOrder)) return false;
  if (update.state === 'idle') return true;
  return (update.state === 'active' || update.state === 'unverified' || update.state === 'withdrawn' || update.state === 'ended') &&
    typeof update.threadId === 'string' && typeof update.turnId === 'string' && typeof update.model === 'string' &&
    (update.nativeContextUsage === undefined || isNativeContextUsage(update.nativeContextUsage)) &&
    Array.isArray(update.messages) && update.messages.every(message => message && typeof message.id === 'string' &&
      typeof message.text === 'string' && (message.nativeOrder === undefined || Number.isSafeInteger(message.nativeOrder))) &&
    (update.activities === undefined || Array.isArray(update.activities) && update.activities.every(activity => activity &&
      typeof activity.id === 'string' && typeof activity.text === 'string' &&
      (activity.nativeOrder === undefined || Number.isSafeInteger(activity.nativeOrder)) && isNativeToolActivity(activity.tool, update, activity.text)));
}

export async function readNativePreview(response: Response, onUpdate: (update: NativePreviewUpdate) => void) {
  if (!response.body || response.headers.get('Content-Type')?.split(';')[0] !== 'text/event-stream')
    throw new Error('未收到原生对话预览流。');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffered = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return;
      buffered += chunk.value;
      let boundary: number;
      // The workspace endpoint sends one JSON data line per event and SSE comments as keepalives.
      while ((boundary = buffered.indexOf('\n\n')) !== -1) {
        const event = buffered.slice(0, boundary);
        buffered = buffered.slice(boundary + 2);
        if (!event.startsWith('data: ')) continue;
        const update: unknown = JSON.parse(event.slice(6));
        if (!isNativePreviewUpdate(update)) throw new Error('原生对话预览格式无效。');
        onUpdate(update);
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
