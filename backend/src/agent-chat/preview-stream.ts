import type { AgentChat, NativePreviewUpdate } from './chat.js';

const batchDelay = 40;
const authorizationInterval = 1000;

export function nativePreviewStream(chat: AgentChat, id: string, projectId: string, authorize: () => void, signal: AbortSignal) {
  const encoder = new TextEncoder();
  let stop: () => void;
  let schedule: () => void;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      let pending = true;
      let closed = false;
      let generation = 0;
      let checking = false;
      let scheduled: ReturnType<typeof setTimeout> | undefined;
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      let unsubscribe: () => void;
      let last: NativePreviewUpdate | undefined;

      function cleanup() {
        closed = true;
        clearTimeout(scheduled);
        clearInterval(heartbeat);
        signal.removeEventListener('abort', stop);
        unsubscribe();
      }

      stop = () => {
        if (closed) return;
        cleanup();
        // cancel() may already have closed the readable side.
        try { controller.close(); } catch {}
      };

      function fail(error: unknown) {
        if (closed) return;
        cleanup();
        // A revoked stream must discard its unread frames.
        controller.error(error);
      }

      async function flush() {
        scheduled = undefined;
        const ticket = generation;
        pending = false;
        checking = true;
        try {
          authorize();
          await chat.publishNativePreview(id, projectId, update => {
            if (closed || ticket !== generation) return;
            authorize();
            if (last?.revision === update.revision && last.state === update.state &&
                (last.state === 'idle' || update.state === 'idle' ||
                  (last.activities?.length ?? 0) === (update.activities?.length ?? 0))) return;
            last = update;
            controller.enqueue(encoder.encode('data: ' + JSON.stringify(update) + '\n\n'));
          });
        } catch (error) {
          if (ticket === generation) fail(error);
        } finally {
          if (ticket === generation) {
            checking = false;
            schedule();
          }
        }
      }

      schedule = () => {
        if (!closed && pending && !checking && !scheduled && (controller.desiredSize ?? 0) > 0)
          scheduled = setTimeout(() => void flush(), last ? batchDelay : 0);
      };

      unsubscribe = chat.observeNativePreview(id, projectId, {
        changed(urgent) {
          pending = true;
          if (urgent) {
            generation++;
            checking = false;
          }
          schedule();
        },
        close: stop,
      });
      if (signal.aborted) { stop(); return; }
      signal.addEventListener('abort', stop, { once: true });
      heartbeat = setInterval(() => {
        try {
          authorize();
          if (!checking && !pending && (controller.desiredSize ?? 0) > 0)
            controller.enqueue(encoder.encode(': keepalive\n\n'));
        } catch (error) { fail(error); }
      }, authorizationInterval);
      schedule();
    },
    pull() { schedule(); },
    cancel() { stop(); },
  });
}
