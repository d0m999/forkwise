import type { CanvasVideo } from './video-contracts.js';

const httpAuthority = /^https?:\/\/[^/?#]+/i;
const invalidUrlCharacters = /[\s<>"\\^`{|}\p{Cc}\p{Cs}\p{Noncharacter_Code_Point}]/u;
const malformedPercentEscape = /%(?![\da-f]{2})/i;
const MAX_VIDEO_URL_LENGTH = 4096;

export function parseVideoUrl(value: string) {
  // Check the spelling we store before URL.parse can normalize it.
  if (value.length > MAX_VIDEO_URL_LENGTH || !httpAuthority.test(value)) return null;
  if (invalidUrlCharacters.test(value) || malformedPercentEscape.test(value)) return null;
  if (value.indexOf('#') !== value.lastIndexOf('#')) return null;
  const url = URL.parse(value);
  return url && !url.username && !url.password ? url : null;
}

function parseStartSeconds(start: string | null) {
  if (!start) return null;
  if (/^\d+(?:\.\d+)?$/.test(start)) {
    const seconds = Number(start);
    return Number.isFinite(seconds) ? seconds : null;
  }
  const duration = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i.exec(start);
  if (!duration) return null;
  const seconds = Number(duration[1] ?? 0) * 3600 + Number(duration[2] ?? 0) * 60 + Number(duration[3] ?? 0);
  return Number.isFinite(seconds) ? seconds : null;
}

const youtubeHosts = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com', 'youtu.be'];
const bilibiliHosts = ['bilibili.com', 'www.bilibili.com', 'm.bilibili.com', 'player.bilibili.com', 'b23.tv'];
const douyinHosts = ['douyin.com', 'www.douyin.com', 'iesdouyin.com', 'www.iesdouyin.com', 'v.douyin.com'];
const xiaohongshuHosts = ['xiaohongshu.com', 'www.xiaohongshu.com', 'm.xiaohongshu.com', 'xhslink.com', 'www.xhslink.com', 'xhslink.cn', 'www.xhslink.cn'];

const youtubeId = /^[\w-]{11}$/;
const bilibiliId = /^(?:BV[\da-zA-Z]{10}|av\d+)$/;
// Language paths used by the Bilibili web player's archiveLink.
const bilibiliLocales = new Set(['en', 'th', 'vi', 'id', 'ja', 'zh-hant', 'zh-hans', 'ar', 'pt', 'es', 'tr', 'ru', 'ms']);
const bilibiliVideoPath = /^\/(?:(?<locale>[^/]+)\/)?video\/(?<id>BV[\da-zA-Z]{10}|av\d+)(?<suffix>\/.*)?$/u;

function youtubeWatchPage({ hostname, pathname }: URL) {
  return pathname === '/watch' && hostname !== 'youtu.be' && youtubeHosts.includes(hostname);
}

function bilibiliPath(pathname: string) {
  const path = bilibiliVideoPath.exec(pathname)?.groups;
  if (path?.locale && !bilibiliLocales.has(path.locale.toLowerCase())) return undefined;
  return path;
}

function youtubeContentId(url: URL) {
  const { hostname, pathname, searchParams } = url;
  const id = hostname === 'youtu.be' ? pathname.match(/^\/([^/]+)\/?$/)?.[1]
    : youtubeWatchPage(url) ? searchParams.get('v') : pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)\/?$/)?.[1];
  return id && youtubeId.test(id) ? id : null;
}

function bilibiliContentId({ hostname, searchParams }: URL, pathId: string | undefined) {
  const id = pathId ?? (hostname === 'player.bilibili.com' ? searchParams.get('bvid') ?? ('av' + (searchParams.get('aid') ?? '')) : '');
  return bilibiliId.test(id) ? id : null;
}

const douyinVideoPath = /^\/(?:share\/)?video\/(\d+)(?:\/|$)/;

export function readDirectVideoLink(originalUrl: string, url = parseVideoUrl(originalUrl)) {
  if (!url || url.port) return null;
  const { hostname, pathname, searchParams, hash } = url;
  const timestamps = [...searchParams.getAll('t'), ...searchParams.getAll('start'), ...new URLSearchParams(hash.slice(1)).getAll('t')];
  if (timestamps.some(value => parseStartSeconds(value) === null)) return null;
  const path = bilibiliPath(pathname);
  const content = readVideoContent(originalUrl, url, path?.id);
  if (!content.contentId) return null;
  if (youtubeHosts.includes(hostname)) {
    if (hostname.endsWith('youtube-nocookie.com') && !pathname.startsWith('/embed/')) return null;
    if (searchParams.getAll('list').some(value => !/^[\w-]+$/u.test(value)) ||
        searchParams.getAll('index').some(value => !/^\d+$/u.test(value))) return null;
    return { url, content };
  }
  if (bilibiliHosts.includes(hostname) && hostname !== 'b23.tv') {
    const videoPage = hostname === 'player.bilibili.com'
      ? pathname === '/player.html'
      : !!path && (!path.suffix || path.suffix === '/');
    if (!videoPage || searchParams.getAll('p').some(value => parsePart(value) === null) ||
        searchParams.getAll('start_progress').some(value => parseStartProgress(value) === null)) return null;
    return { url, content };
  }
  return null;
}

// A package may contain older, independently recorded identity fields.
export function videoEmbedUrl(content: Pick<CanvasVideo['content'], 'site' | 'originalUrl' | 'contentId' | 'part' | 'startSeconds' | 'shortLink'>) {
  const { site, originalUrl, contentId, shortLink } = content;
  if (!contentId) return null;
  const direct = shortLink ? null : readDirectVideoLink(originalUrl);
  if (shortLink) {
    if (shortLink.state !== 'confirmed' || site !== '哔哩哔哩' || !readBilibiliShortLink(originalUrl) || !bilibiliId.test(contentId)) return null;
  } else if (!direct || direct.content.site !== site || direct.content.contentId !== contentId) return null;

  const { startSeconds, part } = direct?.content ?? content;
  if (site === 'YouTube') {
    const url = new URL('https://www.youtube-nocookie.com/embed/' + contentId);
    if (startSeconds !== null) url.searchParams.set('start', String(Math.floor(startSeconds)));
    return url.href;
  }
  const url = new URL('https://player.bilibili.com/player.html');
  if (contentId.startsWith('av')) url.searchParams.set('aid', contentId.slice(2));
  else url.searchParams.set('bvid', contentId);
  const cid = direct?.url.hostname === 'player.bilibili.com' ? direct.url.searchParams.get('cid') : null;
  if (cid && /^\d+$/u.test(cid)) url.searchParams.set('cid', cid);
  else if (part !== null) url.searchParams.set('p', String(part));
  if (startSeconds !== null) url.searchParams.set('t', String(startSeconds));
  url.searchParams.set('autoplay', '0');
  return url.href;
}

export function readBilibiliShortLink(originalUrl: string, url = parseVideoUrl(originalUrl)) {
  if (!url || url.hostname !== 'b23.tv' || url.port || !/^\/[A-Za-z0-9]+\/?$/u.test(url.pathname)) return null;
  const { searchParams } = url;
  if ([...searchParams.getAll('t'), ...searchParams.getAll('start'), ...new URLSearchParams(url.hash.slice(1)).getAll('t')]
    .some(value => parseStartSeconds(value) === null) || searchParams.getAll('p').some(value => parsePart(value) === null) ||
      searchParams.getAll('start_progress').some(value => parseStartProgress(value) === null)) return null;
  return { url, content: readVideoContent(originalUrl, url, undefined) };
}

function parsePart(value: string) {
  const part = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(part) && part > 0 ? part : null;
}

function parseStartProgress(value: string) {
  const seconds = Number(value) / 1000;
  return /^\d+$/.test(value) && Number.isFinite(seconds) ? seconds : null;
}

function videoLinkSite({ hostname }: URL) {
  if (youtubeHosts.includes(hostname)) return 'YouTube';
  if (bilibiliHosts.includes(hostname)) return '哔哩哔哩';
  if (douyinHosts.includes(hostname)) return '抖音';
  if (xiaohongshuHosts.includes(hostname)) return '小红书';
  return null;
}

function readVideoContent(originalUrl: string, url: URL, bilibiliIdFromPath: string | undefined) {
  const { hostname: host, pathname, searchParams, hash } = url;
  const site = videoLinkSite(url);
  const start = searchParams.get('t') ?? searchParams.get('start') ?? new URLSearchParams(hash.slice(1)).get('t');
  const startSeconds = !start && site === '哔哩哔哩'
    ? parseStartProgress(searchParams.get('start_progress') ?? '') : parseStartSeconds(start);
  const fields = {
    originalUrl, title: null, coverAssetId: null, contentId: null as string | null, part: null as number | null,
    startSeconds,
  };
  if (site === 'YouTube') {
    return { ...fields, site, contentId: youtubeContentId(url) };
  }
  if (site === '哔哩哔哩') {
    return { ...fields, site, contentId: bilibiliContentId(url, bilibiliIdFromPath), part: parsePart(searchParams.get('p') ?? '') };
  }
  if (site === '抖音') {
    const id = pathname.match(douyinVideoPath)?.[1];
    return { ...fields, site, contentId: id ?? null };
  }
  return { ...fields, site: site ?? host.replace(/^www\./, '') };
}

export function videoLinkContent(originalUrl: string) {
  const url = new URL(originalUrl);
  return readVideoContent(originalUrl, url, bilibiliPath(url.pathname)?.id);
}
