import { execFile } from 'node:child_process';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { youtubeSystemProxy } from './youtube-system-proxy.js';
import { readBilibiliShortLink, readDirectVideoLink } from './video-link.js';
import { parseHTML } from 'linkedom';
import { publicRequest, readSiteBytes, type BilibiliTransport } from './bilibili-short-link.js';
import { CoverLicense, VideoAspect, coverMimeTypes, type CanvasVideo, type MetadataField, type MetadataResult } from './video-contracts.js';

function metadataSource(content: CanvasVideo['content']) {
  const id = content.contentId;
  if (!id || content.shortLink && content.shortLink.state !== 'confirmed') return null;
  const direct = content.shortLink ? null : readDirectVideoLink(content.originalUrl);
  const link = content.shortLink ? readBilibiliShortLink(content.originalUrl) : direct;
  if (!link || link.content.site !== content.site || !content.shortLink && link.content.contentId !== id) return null;
  if (content.site === 'YouTube' && /^[\w-]{11}$/u.test(id)) return { site: 'youtube' as const };
  if (content.site === '哔哩哔哩' && /^(?:BV[\da-zA-Z]{10}|av\d+)$/u.test(id))
    return { site: 'bilibili' as const, cid: direct?.player?.cid, part: direct ? direct.content.part : content.part };
  return null;
}

// macOS curl verifies the origin certificate through the configured CONNECT proxy.
const curl = promisify(execFile);
const youtubeRequest: BilibiliTransport = async (url, signal) => {
  const proxy = await youtubeSystemProxy(url.origin, signal);
  if (!proxy) return publicRequest(url, signal);
  const limit = url.hostname === 'i.ytimg.com' ? 512 * 1024 : 1024 * 1024;
  const headerLimit = 32 * 1024;
  const { stdout } = await curl('/usr/bin/curl', ['-q', '--silent', '--proto', '=https', '--proxy', proxy,
    '--http1.1', '--suppress-connect-headers', '--include', '--globoff', '--max-time', '8',
    '--max-filesize', String(limit), '--', url.href], { env: {}, signal, encoding: 'buffer', maxBuffer: limit + headerLimit });
  const end = stdout.indexOf('\r\n\r\n');
  if (end < 0 || end > headerLimit) throw new Error('Invalid site response headers');
  const [status, ...fields] = stdout.subarray(0, end).toString('latin1').split('\r\n');
  const headers = new Headers();
  for (const field of fields) {
    const colon = field.indexOf(':');
    if (colon <= 0) throw new Error('Invalid site response header');
    headers.append(field.slice(0, colon), field.slice(colon + 1).trim());
  }
  const body = Readable.from([stdout.subarray(end + 4)]);
  return { status: Number(status?.split(' ')[1]), headers, body, close: () => { body.destroy(); } };
};

// Parse each link and its parameters together so commas in URIs or quoted text
// cannot transfer a relation or its anchor to a different resource (RFC 8288).
function licensesImage(header: string, image: URL) {
  const target = /\s*<([^>]*)>\s*/y;
  const parameter = /;\s*([!#$%&'*+.^_\x60|~\w-]+)(?:\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([!#$%&'*+.^_\x60|~\w-]+)))?\s*/y;
  let pos = 0, licensed = false;
  while (pos < header.length) {
    target.lastIndex = pos;
    const link = target.exec(header);
    if (!link) return false;
    pos = target.lastIndex;
    const params = new Map<string, string>();
    while (header[pos] === ';') {
      parameter.lastIndex = pos;
      const pair = parameter.exec(header);
      if (!pair) return false;
      const key = pair[1]!.toLowerCase();
      if (!params.has(key)) params.set(key, pair[2]?.replace(/\\(.)/g, '$1') ?? pair[3] ?? '');
      pos = parameter.lastIndex;
    }
    const anchor = params.get('anchor');
    if (URL.parse(link[1]!, image)?.href === CoverLicense &&
        params.get('rel')?.toLowerCase().split(/\s+/).includes('license') &&
        (anchor === undefined || URL.parse(anchor, image)?.href === image.href)) licensed = true;
    if (pos < header.length && header[pos++] !== ',') return false;
  }
  return licensed;
}

export async function fetchVideoMetadata(content: CanvasVideo['content'], field: MetadataField, signal: AbortSignal,
  transport?: BilibiliTransport): Promise<{ result: MetadataResult; preview?: MetadataResult['cover']; unsupported?: true }> {
  const source = metadataSource(content), id = content.contentId;
  const result: MetadataResult = {};
  if (!source || !id) return { result, unsupported: true };
  const { site } = source;
  const wantsTitle = !content.title && (field === 'missing' || field === 'title');
  const wantsCover = !content.coverAssetId && (field === 'missing' || field === 'cover');
  const wantsAspect = !content.aspect && (field === 'missing' || field === 'aspect');
  if (!(wantsTitle || wantsCover || wantsAspect && site === 'bilibili')) return { result };
  const lifetime = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
  // Each request uses its exact official endpoint or the video-specific media path.
  // Redirects are deliberately not followed. An unconfirmed destination supplies no metadata.
  const endpoint = new URL(site === 'youtube' ? 'https://www.youtube.com/oembed' : 'https://api.bilibili.com/x/web-interface/view');
  if (site === 'youtube') {
    endpoint.searchParams.set('url', 'https://www.youtube.com/watch?v=' + id);
    endpoint.searchParams.set('format', 'json');
  } else endpoint.searchParams.set(id.startsWith('av') ? 'aid' : 'bvid', id.startsWith('av') ? id.slice(2) : id);
  try {
    const request = transport ?? (site === 'youtube' ? youtubeRequest : publicRequest);
    const response = await request(endpoint, lifetime);
    let title: unknown, picture: unknown;
    try {
      if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return { result };
      const data = JSON.parse((await readSiteBytes(response, 1024 * 1024)).toString('utf8'),
        (key, value, context?: { source?: string }) => (key === 'aid' || key === 'cid') && typeof value === 'number' ? context?.source : value);
      if (site === 'youtube') {
        if (data?.type !== 'video' || data.provider_name !== 'YouTube' || typeof data.html !== 'string') return { result };
        const frame = parseHTML(data.html).document.querySelector('iframe')?.getAttribute('src');
        const src = frame && URL.parse(frame);
        if (!src || src.origin !== 'https://www.youtube.com' || src.pathname !== '/embed/' + id) return { result };
        title = data.title;
        picture = data.thumbnail_url;
        // oEmbed sizes the iframe and thumbnail. Neither measures the original video.
      } else {
        const video = data?.data;
        if (data?.code !== 0 || video?.state !== 0 || id !== (id.startsWith('av') ? 'av' + video.aid : video.bvid) ||
            !Array.isArray(video.pages) || !video.pages.length) return { result };
        const page = video.pages.find((p: { page?: number; cid?: string } | null) =>
          source.cid ? p?.cid === source.cid : p?.page === (source.part ?? 1));
        title = video.title;
        picture = video.pic;
        const singleFirst = video.pages.length === 1 && (source.cid ? page?.page === 1 : (source.part ?? 1) === 1);
        const dimension = page?.dimension ?? (singleFirst ? video.dimension : null);
        const aspect = VideoAspect.safeParse({ width: dimension?.width, height: dimension?.height });
        if (wantsAspect && aspect.success && [undefined, 0, 1].includes(dimension.rotate))
          result.aspect = dimension.rotate === 1 ? { width: aspect.data.height, height: aspect.data.width } : aspect.data;
      }
    } finally { response.close(); }
    if (wantsTitle && typeof title === 'string' && title.trim() && title.trim().length <= 1000) result.title = title.trim();
    if (!wantsCover || typeof picture !== 'string') return { result };
    const url = URL.parse(picture);
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return { result };
    url.protocol = 'https:';
    if (site === 'youtube') {
      const [, directory, videoId, image, ...rest] = url.pathname.split('/');
      if (url.hostname !== 'i.ytimg.com' || !['vi', 'vi_webp'].includes(directory ?? '') || videoId !== id ||
          rest.length || !/^[a-z0-9_-]+\.(jpg|webp|png)$/iu.test(image ?? '')) return { result };
      url.search = '';
      url.hash = '';
    } else if (!/^i[012]\.hdslb\.com$/u.test(url.hostname) || !/^\/bfs\/archive\/[\da-f]+\.(?:jpg|jpeg|webp|png)$/iu.test(url.pathname)) return { result };
    const image = await request(url, lifetime);
    try {
      const mime = coverMimeTypes.find(type => type === image.headers.get('content-type')?.split(';')[0]?.trim());
      if (image.status !== 200 || !mime) return { result };
      const bytes = await readSiteBytes(image, 512 * 1024);
      if (!bytes.length) return { result };
      const cover = { mime, base64: bytes.toString('base64') };
      // The license must apply to this exact image, never to the page or the video.
      const licenseLink = image.headers.get('link')?.trim() ?? '';
      const licensed = licensesImage(licenseLink, url);
      if (licensed && !/(?:^|,)\s*no-store\b/i.test(image.headers.get('cache-control') ?? '')) result.cover = cover;
      return { result, preview: cover };
    } finally { image.close(); }
  } catch (error) {
    if (signal.aborted) throw error;
    return { result };
  }
}
