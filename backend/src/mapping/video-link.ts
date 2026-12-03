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

function isBilibiliPlayer(url: URL) {
  return url.hostname === 'player.bilibili.com' && !url.port && url.pathname === '/player.html';
}

// The official desktop player reads the first literal key case-insensitively.
// Keep identifiers as text even though the player treats zero as unspecified.
function bilibiliPlayerSelection(url: URL) {
  if (!isBilibiliPlayer(url)) return null;
  const params = new Map<string, string>();
  for (const [, key, value] of url.search.slice(1).matchAll(/(?:^|&)([a-z_]+)=([^&]*)/gi)) {
    const name = key!.toLowerCase();
    if (!params.has(name)) {
      try { params.set(name, decodeURIComponent(value!)); }
      catch { params.set(name, ''); }
    }
  }
  const aid = params.get('aid'), bvid = params.get('bvid');
  const rawCid = params.get('cid'), p = params.get('p');
  const cid = rawCid && Number(rawCid) ? rawCid.replace(/^0+(?=\d)/u, '') : undefined;
  const id = Number(aid) ? 'av' + aid : bvid;
  const rawPart = Number(p) ? p : params.get('page');
  const part = cid ? null : parsePart(rawPart ?? '');
  // A nonzero kind selects a different player group. Without kind, episodeId selects PGC.
  const originalOnly = Boolean(Number(params.get('episodeid')) || Number(params.get('kind')) ||
    (cid && !/^\d+$/u.test(cid)) || (!cid && rawPart && part === null));
  return { id, cid, part, time: params.get('t'), originalOnly };
}

export function videoOriginalSite(originalUrl: string) {
  const url = parseVideoUrl(originalUrl);
  if (!url || url.port) return null;
  const site = videoLinkSite(url);
  return site === 'YouTube' || site === '哔哩哔哩' ? site : null;
}

export function bilibiliOriginalPage(originalUrl: string) {
  const url = parseVideoUrl(originalUrl);
  return url && isBilibiliPlayer(url) ? originalUrl : null;
}

const douyinVideoPath = /^\/(?:share\/)?video\/(\d+)(?:\/|$)/;

export function readDirectVideoLink(originalUrl: string, url = parseVideoUrl(originalUrl)) {
  if (!url || url.port) return null;
  const { hostname, pathname, searchParams, hash } = url;
  const player = bilibiliPlayerSelection(url);
  const times = player ? (player.time ? [player.time] : []) : searchParams.getAll('t');
  const timestamps = [...times, ...searchParams.getAll('start'), ...new URLSearchParams(hash.slice(1)).getAll('t')];
  if (timestamps.some(value => parseStartSeconds(value) === null)) return null;
  const path = bilibiliPath(pathname);
  if (player?.originalOnly) return null;
  const content = readVideoContent(originalUrl, url, path?.id, player);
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
    if (!videoPage || !player && searchParams.getAll('p').some(value => parsePart(value) === null) ||
        searchParams.getAll('start_progress').some(value => parseStartProgress(value) === null)) return null;
    return { url, content, player };
  }
  return null;
}

// A package may contain older, independently recorded identity fields.
export function videoEmbedUrl(content: Pick<CanvasVideo['content'], 'site' | 'originalUrl' | 'contentId' | 'part' | 'startSeconds' | 'shortLink'>) {
  const { site, originalUrl, shortLink } = content;
  const { contentId } = content;
  if (!contentId) return null;
  const direct = shortLink ? null : readDirectVideoLink(originalUrl);
  if (shortLink) {
    if (shortLink.state !== 'confirmed') return null;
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
  const cid = direct?.player?.cid;
  if (cid) url.searchParams.set('cid', cid);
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

function readVideoContent(originalUrl: string, url: URL, bilibiliIdFromPath: string | undefined, player = bilibiliPlayerSelection(url)) {
  const { hostname: host, pathname, searchParams, hash } = url;
  const site = videoLinkSite(url);
  const start = (player ? player.time : searchParams.get('t')) ?? searchParams.get('start') ?? new URLSearchParams(hash.slice(1)).get('t');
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
    const id = player ? player.id : bilibiliIdFromPath;
    return { ...fields, site, contentId: id && bilibiliId.test(id) && !player?.originalOnly ? id : null,
      part: player ? player.part : parsePart(searchParams.get('p') ?? '') };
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
