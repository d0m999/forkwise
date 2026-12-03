import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { startWorkspace } from '../../dist/src/workspace-server.js';

const directory = process.env.FORKWISE_BILIBILI_FIXTURE_DIR;
if (!directory) throw new Error('须提供由测试夹具分配的独立控制目录');
const id = 'BV1WYJ46PE4S';
const landing = 'https://www.bilibili.com/video/' + id + '/?p=2&t=75';
let serial = 0;
function reply(status, fields, body = '') {
  return { status, headers: new Headers(fields), body: (async function* () { yield Buffer.from(body); })(), close() {} };
}
await startWorkspace({ metadataTransport: async () => reply(404), bilibiliTransport: async (url, signal) => {
  if (url.hostname === 'b23.tv') {
    const sample = url.pathname.slice(1);
    if (sample.startsWith('Gate')) {
      const request = ++serial;
      writeFileSync(join(directory, 'site-started-' + request), '');
      if (sample === 'GateLate') {
        // This provider delivers its redirect even after the user retires the request.
        const teardownDeadline = AbortSignal.timeout(15000);
        while (!existsSync(join(directory, 'site-release-' + request))) await pause(15, undefined, { signal: teardownDeadline });
        writeFileSync(join(directory, 'site-ended-' + request), signal.aborted ? 'delivered-after-abort' : 'delivered');
        return reply(302, { location: landing });
      }
      try {
        while (!existsSync(join(directory, 'site-release-' + request))) await pause(15, undefined, { signal });
      } finally {
        writeFileSync(join(directory, 'site-ended-' + request), signal.aborted ? 'aborted' : 'delivered');
      }
    }
    if (sample === 'GateRestricted') return reply(403);
    if (sample === 'Profile' || sample === 'GateProfile') return reply(302, { location: 'https://space.bilibili.com/1024' });
    if (sample === 'Unknown' || sample === 'GateUnknown') return reply(302, { location: 'https://example.org/article' });
    if (sample === 'Gate' || sample === 'mE1QfjS') return reply(302, { location: landing });
  }
  if (url.hostname === 'space.bilibili.com') return reply(200, { 'content-type': 'text/html' }, '<script src="//s1.hdslb.com/bfs/static/shanks/fresh-space/assets/index.js"></script>');
  if (url.href === landing) return reply(200, { 'content-type': 'text/html' }, '<meta property="og:type" content="video.other"><meta property="og:url" content="' + landing + '">');
  if (url.hostname === 'api.bilibili.com' && url.searchParams.get('bvid') === id) return reply(200, { 'content-type': 'application/json' },
    JSON.stringify({ code: 0, data: { bvid: id, state: 0, pages: [{ page: 1 }, { page: 2 }] } }));
  throw new Error('没有此公开站点样本');
} });
