import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createWorkspaceApp } from '../src/mapping/http.js';
import { openMapping } from '../src/mapping/storage.js';

it('聊天偏好属于本机工作台，换服务端口重开恢复；受限用户和 Agent 无法读写', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forkwise-layout-'));
  let mapping = openMapping(root);
  const human = mapping.access.issue('human', ['*']);
  const limited = mapping.access.issue('human', ['one']);
  const agent = mapping.access.issue('agent', []);
  const settings = (port: number) => {
    const origin = 'http://127.0.0.1:' + port;
    const app = createWorkspaceApp(mapping, origin, () => new Response(''));
    return (token: string, body?: object) => app.request(origin + '/api/workspace/chat-layout', {
      method: body ? 'PUT' : 'GET',
      headers: { Origin: origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  };
  try {
    let request = settings(12341);
    expect(await (await request(human)).json()).toEqual({ visible: false, mode: 'sidebar', width: 360 });
    const saved = { visible: true, mode: 'full', width: 490 };
    for (const token of [limited, agent]) {
      expect((await request(token)).status).toBe(403);
      expect((await request(token, saved)).status).toBe(403);
    }
    expect((await request(human, { ...saved, width: 900 })).status).toBe(400);
    expect((await request(human, saved)).status).toBe(204);
    mapping.close();
    mapping = openMapping(root);
    request = settings(12342);
    expect(await (await request(human)).json()).toEqual(saved);
    expect((await request(human, { width: 530 })).status).toBe(204);
    const closed = { ...saved, width: 530, visible: false };
    expect((await request(human, { visible: false })).status).toBe(204);
    expect(await (await request(human)).json()).toEqual(closed);
  } finally {
    mapping.close();
    rmSync(root, { recursive: true, force: true });
  }
});
