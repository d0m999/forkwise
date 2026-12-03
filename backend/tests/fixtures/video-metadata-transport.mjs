import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { createCanvas } from '@napi-rs/canvas';
import { startWorkspace } from '../../dist/src/workspace-server.js';

// Original, uniform pink test image dedicated to CC0. No platform thumbnail is bundled.
const canvas = createCanvas(32, 18);
const brush = canvas.getContext('2d');
brush.fillStyle = '#ec1377';
brush.fillRect(0, 0, 32, 18);
const png = canvas.toBuffer('image/png');
const picture = 'https://i0.hdslb.com/bfs/archive/abcd.png';
let covers = 0, gates = 0, titleOnlyAttempts = 0;
function reply(status, fields = {}, body = '') {
  return { status, headers: new Headers(fields), body: (async function* () { yield Buffer.from(body); })(), close() {} };
}
await startWorkspace({ metadataTransport: async (url, signal) => {
  if (['offline', 'unavailable'].includes(process.env.FORKWISE_METADATA_FIXTURE)) return reply(404);
  const id = url.searchParams.get('bvid');
  if (url.hostname === 'api.bilibili.com' && id === 'BV1xx411c7mE') {
    const home = process.env.HOME;
    const gate = ++gates;
    writeFileSync(join(home, 'metadata-start-' + gate), '');
    try {
      while (!existsSync(join(home, 'metadata-release-' + gate))) await pause(20, undefined, { signal });
    } finally { writeFileSync(join(home, 'metadata-end-' + gate), signal.aborted ? 'aborted' : 'delivered'); }
  }
  if (url.hostname === 'api.bilibili.com' && id === 'BV1xx411c7mF') {
    const count = join(process.env.HOME, 'restricted-attempts');
    const attempt = existsSync(count) ? Number(readFileSync(count, 'utf8')) + 1 : 1;
    writeFileSync(count, String(attempt));
    if (attempt === 1) return reply(403, { 'content-type': 'text/html' }, 'restricted');
  }
  if (url.hostname === 'api.bilibili.com' && ['BV1xx411c7mD', 'BV1xx411c7mE', 'BV1xx411c7mF', 'BV1xx411c7mG'].includes(id))
    return reply(200, { 'content-type': 'application/json' }, JSON.stringify({ code: 0, data: {
      bvid: id, state: 0, title: '竖屏分 P', pic: picture,
      pages: id === 'BV1xx411c7mG' && ++titleOnlyAttempts === 1 ? [{ page: 1 }, { page: 2 }] : [{ page: 1, cid: 1594645068, dimension: { width: 1920, height: 1080 } }, { page: 2, cid: 1572017681, dimension: { width: 360, height: 640 } }],
    } }));
  if (url.href === picture && ++covers > 1) return reply(200, {
    'content-type': 'image/png', link: '<https://creativecommons.org/publicdomain/zero/1.0/>; rel="license"',
  }, png);
  return reply(404);
} });
