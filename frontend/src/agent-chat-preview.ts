import type { NativePreviewUpdate } from '../../backend/src/agent-chat/chat';

function isNativePreviewUpdate(value: unknown): value is NativePreviewUpdate {
  if (!value || typeof value !== 'object') return false;
  const update = value as Record<string, unknown>;
  if (typeof update.projectId !== 'string' || typeof update.conversationId !== 'string' ||
      !Number.isSafeInteger(update.revision) || !Number.isSafeInteger(update.checkOrder)) return false;
  if (update.state === 'idle') return true;
  return (update.state === 'active' || update.state === 'unverified' || update.state === 'withdrawn' || update.state === 'ended') &&
    typeof update.threadId === 'string' && typeof update.turnId === 'string' && typeof update.model === 'string' &&
    Array.isArray(update.messages) && update.messages.every(message => message && typeof message.id === 'string' && typeof message.text === 'string');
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
