import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { AgentChat, openAgentChatDirectory } from '../src/agent-chat/chat.js';
import { createWorkspaceApp } from '../src/mapping/http.js';
import { openMapping } from '../src/mapping/storage.js';

it('公开查证收到完整批准前重查人类会话撤权', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'forkwise-verification-auth-'));
  const mapping = openMapping(directory);
  const chat = new AgentChat(openAgentChatDirectory(directory), 'test');
  try {
    const origin = 'http://127.0.0.1:8790';
    const token = mapping.access.issue('human', ['*']);
    const actor = mapping.access.authenticate(token);
    let entered!: () => void;
    const waitingForBody = new Promise<void>(resolve => { entered = resolve; });
    const { human } = mapping.access;
    vi.spyOn(mapping.access, 'human').mockImplementation(principal => {
      human.call(mapping.access, principal);
      entered();
    });
    const decide = vi.spyOn(chat, 'decidePublicVerification');
    const app = createWorkspaceApp(mapping, origin, () => new Response(), chat);
    const decision = new TextEncoder().encode(JSON.stringify({ decision: 'approve' }));
    let input!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: controller => { input = controller; } });
    const request = new Request(`${origin}/api/agent-chat/conversations/${randomUUID()}/public-verifications/${randomUUID()}`, {
      method: 'POST',
      duplex: 'half',
      headers: { Origin: origin, Authorization: 'Bearer ' + token, 'Content-Length': String(decision.length), 'Content-Type': 'application/json' },
      body,
    } as RequestInit & { duplex: 'half' });
    const responding = app.fetch(request);
    await waitingForBody;
    mapping.access.revoke(actor.tokenHash);
    input.enqueue(decision);
    input.close();
    const response = await responding;
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'UNAUTHORIZED' });
    expect(decide).not.toHaveBeenCalled();
  } finally {
    await chat.close();
    mapping.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
