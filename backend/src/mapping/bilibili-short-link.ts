import { lookup } from 'node:dns';
import { get } from 'node:https';
import { BlockList } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { parseHTML } from 'linkedom';
import { parseVideoUrl, readBilibiliShortLink, readDirectVideoLink } from './video-link.js';
import type { ShortLinkResult } from './video-contracts.js';

const maxBytes = 1024 * 1024;
const maxRedirects = 5;
const destinations = new Set(['b23.tv', 'bilibili.com', 'www.bilibili.com', 'm.bilibili.com',
  'space.bilibili.com', 'live.bilibili.com', 't.bilibili.com']);
const excluded = new BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) excluded.addSubnet(ip, bits, 'ipv4');

class DestinationDenied extends Error {}

export interface SiteResponse {
  status: number;
  headers: Headers;
  body: AsyncIterable<Uint8Array>;
  close(): void;
}
export type BilibiliTransport = (url: URL, signal: AbortSignal) => Promise<SiteResponse>;

export const publicRequest: BilibiliTransport = (url, signal) => new Promise((resolve, reject) => {
  // Resolve and check the actual socket address. TLS still verifies the original hostname.
  const req = get(url, { signal, agent: false, family: 4, maxHeaderSize: 32 * 1024,
    headers: { 'accept-encoding': 'gzip, deflate, br', 'user-agent': 'Mozilla/5.0 (compatible; Forkwise)' },
    lookup(host, _, callback) {
      lookup(host, { family: 4 }, (error, ip, family) => {
        if (error) return callback(error, '', 4);
        if (excluded.check(ip, 'ipv4')) return callback(new DestinationDenied(), '', 4);
        callback(null, ip, family);
      });
    },
  }, res => {
    const headers = new Headers();
    for (const field of ['location', 'content-type', 'content-encoding', 'content-length', 'link', 'cache-control'])
      if (typeof res.headers[field] === 'string') headers.set(field, res.headers[field]);
    resolve({ status: res.statusCode!, headers, body: res, close: () => res.destroy() });
  });
  req.on('error', reject);
});

export async function readSiteBytes(response: SiteResponse, maxBytes: number) {
  if (Number(response.headers.get('content-length')) > maxBytes) throw new RangeError();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxBytes) throw new RangeError();
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks, size);
  const encoding = response.headers.get('content-encoding');
  if (!encoding || encoding === 'identity') return raw;
  const decompress = { gzip: gunzipSync, br: brotliDecompressSync, deflate: inflateSync }[encoding];
  if (!decompress) throw new Error('Unsupported content encoding');
  return decompress(raw, { maxOutputLength: maxBytes });
}

function siteFailure(code: number): ShortLinkResult {
  if (code === 404 || code === 410 || code === -404 || code === 62002) return { reason: 'unavailable' };
  if ([401, 403, 412, 429, 451, -101, -104, -403, -412, 62004].includes(code)) return { reason: 'restricted' };
  return { reason: 'unknown' };
}

export async function resolveBilibiliShortLink(originalUrl: string, signal: AbortSignal,
  transport = publicRequest): Promise<ShortLinkResult> {
  const original = readBilibiliShortLink(originalUrl);
  if (!original) return { reason: 'destination' };
  const deadline = AbortSignal.timeout(8000);
  const lifetime = AbortSignal.any([signal, deadline]);
  const seen = new Set<string>();
  let url = original.url;
  let landing: { pathId: string; canonicalId: string; part: number | null; startSeconds: number | null } | undefined;
  let redirects = 0;
  try {
    for (;;) {
      lifetime.throwIfAborted();
      // Older official shares redirect to HTTP. Visit their HTTPS equivalent.
      if (url.port || url.username || url.password) return { reason: 'destination' };
      url.protocol = 'https:';
      const destination = new URL(url);
      destination.hash = '';
      if (seen.has(destination.href) ||
          !(landing ? url.hostname === 'api.bilibili.com' && url.pathname === '/x/web-interface/view' : destinations.has(url.hostname)))
        return { reason: 'destination' };
      seen.add(destination.href);
      const response = await transport(destination, lifetime);
      try {
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          if (++redirects > maxRedirects) return { reason: 'limit' };
          const location = response.headers.get('location');
          const next = location && URL.parse(location, url);
          if (!next || !parseVideoUrl(next.href)) return { reason: 'destination' };
          if (next.hostname === 'passport.bilibili.com' && !next.username && !next.password && !next.port)
            return { reason: 'restricted' };
          url = next;
          continue;
        }
        if (response.status !== 200) return siteFailure(response.status);
        const mediaType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
        if (landing || mediaType === 'application/json') {
          if (mediaType !== 'application/json') return { reason: 'unknown' };
          // aid may exceed Number.MAX_SAFE_INTEGER. Keep the exact numeric token.
          const result = JSON.parse((await readSiteBytes(response, maxBytes)).toString('utf8'), (key, value, context?: { source?: string }) =>
            key === 'aid' && typeof value === 'number' ? context?.source : value);
          if (result?.code !== 0) return siteFailure(result?.code);
          const video = result.data;
          if (!landing || video?.state !== 0 || !Array.isArray(video.pages) || !video.pages.length ||
              ![landing.pathId, landing.canonicalId].every(id => id === (id.startsWith('av') ? 'av' + video.aid : video.bvid)))
            return { reason: 'unknown' };
          return { contentId: landing.pathId, part: original.content.part ?? landing.part,
            startSeconds: original.content.startSeconds ?? landing.startSeconds };
        }
        if (mediaType !== 'text/html') return { reason: 'unknown' };
        const { document } = parseHTML((await readSiteBytes(response, maxBytes)).toString('utf8'));
        const scripts = [...document.querySelectorAll('script[src]')].map(script => URL.parse(script.getAttribute('src') ?? '', url))
          .filter(script => script?.hostname === 's1.hdslb.com').map(script => script!.pathname);
        // Normal video pages also load risk-captcha-sdk/CaptchaLoader.js.
        if (scripts.some(path => path.includes('/risk-captcha/')))
          return { reason: 'restricted' };
        const web = ['www.bilibili.com', 'm.bilibili.com', 'bilibili.com'].includes(url.hostname);
        const canonicalHref = document.querySelector('link[rel="canonical"]')?.getAttribute('href');
        const home = web && url.pathname === '/' && (canonicalHref === 'https://www.bilibili.com/' || canonicalHref === 'https://m.bilibili.com/') &&
          scripts.some(path => path.includes('/laputa-home/') || path.includes('/mobile-home/'));
        const space = (url.hostname === 'space.bilibili.com' && /^\/\d+(?:\/|$)/u.test(url.pathname) ||
          url.hostname === 'm.bilibili.com' && /^\/space\/\d+(?:\/|$)/u.test(url.pathname)) && scripts.some(path => path.includes('/fresh-space/'));
        const dynamic = (url.hostname === 't.bilibili.com' && /^\/\d+\/?$/u.test(url.pathname) ||
          web && /^\/(?:opus|dynamic)\/\d+\/?$/u.test(url.pathname)) && scripts.some(path => path.includes('/dyn-detail/') || path.includes('/opus/'));
        const live = url.hostname === 'live.bilibili.com' && /^\/\d+\/?$/u.test(url.pathname) &&
          document.querySelector('meta[name="application-name"]')?.getAttribute('content') === '哔哩哔哩直播' &&
          scripts.some(path => path.includes('/bilibili-live-player/room-player.'));
        if (home || space || dynamic || live) return { reason: 'non-video' };
        if (!web) return { reason: 'unknown' };
        const page = readDirectVideoLink(url.href, url);
        if (!page?.content.contentId) return { reason: 'unknown' };
        if (!document.querySelector('meta[property="og:type"][content^="video."]')) {
          // The official video error page embeds JSON before its script-removal callback.
          for (const script of document.querySelectorAll('script:not([src])')) {
            const state = /^\s*window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*\})\s*(?:;\s*(?:\(function\b|$)|$)/u.exec(script.textContent ?? '');
            if (state) {
              const error = JSON.parse(state[1]!).error;
              if (error && Number.isInteger(error.code)) return siteFailure(error.trueCode ?? error.code);
            }
          }
          return { reason: 'unknown' };
        }
        const canonical = readDirectVideoLink(document.querySelector('meta[property="og:url"]')?.getAttribute('content') ?? '');
        if (canonical?.content.site !== '哔哩哔哩' || !canonical.content.contentId) return { reason: 'unknown' };
        const id = page.content.contentId;
        landing = { pathId: id, canonicalId: canonical.content.contentId, part: page.content.part, startSeconds: page.content.startSeconds };
        url = new URL('https://api.bilibili.com/x/web-interface/view');
        url.searchParams.set(id.startsWith('av') ? 'aid' : 'bvid', id.startsWith('av') ? id.slice(2) : id);
      } finally {
        response.close();
      }
    }
  } catch (error) {
    if (signal.aborted) throw error;
    if (deadline.aborted) return { reason: 'timeout' };
    if (error instanceof DestinationDenied) return { reason: 'destination' };
    if (error instanceof RangeError || error instanceof Error && 'code' in error && error.code === 'ERR_BUFFER_TOO_LARGE') return { reason: 'limit' };
    return { reason: 'unknown' };
  }
}
