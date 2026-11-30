const httpAuthority = /^https?:\/\/[^/?#]+/i;
const invalidUrlCharacters = /[\s<>"\\^`{|}\p{Cc}\p{Cs}\p{Noncharacter_Code_Point}]/u;
const malformedPercentEscape = /%(?![\da-f]{2})/i;
export const MAX_VIDEO_URL_LENGTH = 4096;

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
const youtubePlaylistId = /^(?:PL[\w-]+|RD[\w-]{11}|RDMM)$/u;
const bilibiliId = /^(?:BV[\da-zA-Z]{10}|av\d+)$/;

function youtubeWatchPage({ hostname, pathname }: URL) {
  return pathname === '/watch' && hostname !== 'youtu.be' && youtubeHosts.includes(hostname);
}

function bilibiliPathId(pathname: string) {
  return pathname.match(/^\/video\/(BV[\da-zA-Z]{10}|av\d+)(?:\/|$)/)?.[1];
}

function bilibiliPlayerPage({ hostname, pathname }: URL) {
  return hostname === 'player.bilibili.com' && !bilibiliPathId(pathname);
}

function youtubeContentId(url: URL) {
  const { hostname, pathname, searchParams } = url;
  const id = hostname === 'youtu.be' ? pathname.match(/^\/([^/]+)\/?$/)?.[1]
    : youtubeWatchPage(url) ? searchParams.get('v') : pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)\/?$/)?.[1];
  return id && youtubeId.test(id) ? id : null;
}

function bilibiliContentId(url: URL) {
  const { pathname, searchParams } = url;
  const id = bilibiliPathId(pathname)
    ?? (bilibiliPlayerPage(url) ? searchParams.get('bvid') ?? ('av' + (searchParams.get('aid') ?? '')) : '');
  return bilibiliId.test(id) ? id : null;
}

const douyinVideoPath = /^\/(?:share\/)?video\/(\d+)(?:\/|$)/;

export function isDirectVideoAddress(url: URL): boolean {
  const { hostname, pathname, port } = url;
  if (port) return false;
  if (youtubeHosts.includes(hostname)) {
    if (hostname.endsWith('youtube-nocookie.com') && !pathname.startsWith('/embed/')) return false;
    return youtubeContentId(url) !== null;
  }
  if (bilibiliHosts.includes(hostname) && hostname !== 'b23.tv') {
    const videoPage = hostname === 'player.bilibili.com'
      ? pathname === '/player.html'
      : /^\/video\/[^/]+\/?$/.test(pathname);
    return videoPage && bilibiliContentId(url) !== null;
  }
  return douyinHosts.includes(hostname) && hostname !== 'v.douyin.com' &&
    /^\/(?:share\/)?video\/\d+\/?$/.test(pathname);
}

function parsePart(value: string) {
  const part = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(part) && part > 0 ? part : null;
}

function parseStartProgress(value: string) {
  const seconds = Number(value) / 1000;
  return /^\d+$/.test(value) && Number.isFinite(seconds) ? seconds : null;
}

function videoStart({ hostname, searchParams, hash }: URL) {
  const t = searchParams.get('t');
  const start = searchParams.get('start');
  const fragment = new URLSearchParams(hash.slice(1)).get('t');
  const value = t ?? start ?? fragment;
  if (!value && bilibiliHosts.includes(hostname)) {
    return { source: 'query', name: 'start_progress', seconds: parseStartProgress(searchParams.get('start_progress') ?? '') };
  }
  const source = t !== null || start !== null ? 'query' : 'fragment';
  return { source, name: t === null && start !== null ? 'start' : 't', seconds: parseStartSeconds(value) };
}

export function hasCompleteFinalVideoParameter(url: URL): boolean {
  const { hostname, searchParams, hash } = url;
  const source = hash ? 'fragment' : 'query';
  const parameters = Array.from(hash ? new URLSearchParams(hash.slice(1)) : searchParams);
  const field = parameters.at(-1);
  if (!field || parameters.findIndex(([name]) => name === field[0]) !== parameters.length - 1) return false;

  const [name, value] = field;
  const start = videoStart(url);
  if (name === start.name && source === start.source && start.seconds !== null) return true;
  if (source !== 'query') return false;
  if (name === 'v' && youtubeWatchPage(url)) return youtubeId.test(value);
  if (name === 'p' && bilibiliHosts.includes(hostname)) return parsePart(value) !== null;
  if (bilibiliPlayerPage(url)) {
    const idParameter = searchParams.has('bvid') ? 'bvid' : 'aid';
    return name === idParameter && bilibiliContentId(url) !== null;
  }
  return false;
}

function hasFinalQueryToken({ hash, searchParams }: URL, name: string, format: RegExp): boolean {
  if (hash) return false;
  const field = Array.from(searchParams).at(-1);
  return field?.[0] === name && searchParams.getAll(name).length === 1 && format.test(field[1]);
}

export function hasFinalVideoShareToken(url: URL, format: 'recognized' | 'observed' | 'recognizedWithPrompt' = 'recognized'): boolean {
  const withPrompt = format === 'recognizedWithPrompt';
  if (youtubeHosts.includes(url.hostname)) {
    if (hasFinalQueryToken(url, 'si', format === 'observed' ? /^[\w-]{16}$/u : /^[\w-]+$/u) ||
        hasFinalQueryToken(url, 'list', youtubePlaylistId) ||
        (format !== 'observed' && hasFinalQueryToken(url, 'feature', /^shared$/u)) ||
        (withPrompt && hasFinalQueryToken(url, 'feature', /^youtu\.be$/u))) return true;
    const lists = url.searchParams.getAll('list');
    return lists.length === 1 && youtubePlaylistId.test(lists[0]!) && hasFinalQueryToken(url, 'index', /^[1-9]\d*$/u);
  }
  if (bilibiliHosts.includes(url.hostname)) {
    return hasFinalQueryToken(url, 'vd_source', /^[\da-f]{32}$/iu) ||
      hasFinalQueryToken(url, 'share_source', /^copy_web$/u) ||
      (withPrompt && hasFinalQueryToken(url, 'is_story_h5', /^false$/u));
  }
  return withPrompt && douyinHosts.includes(url.hostname) && hasFinalQueryToken(url, 'from_aid', /^6383$/u);
}

export function videoLinkSite({ hostname }: URL) {
  if (youtubeHosts.includes(hostname)) return 'YouTube';
  if (bilibiliHosts.includes(hostname)) return '哔哩哔哩';
  if (douyinHosts.includes(hostname)) return '抖音';
  if (xiaohongshuHosts.includes(hostname)) return '小红书';
  return null;
}

export function videoLinkContent(originalUrl: string) {
  const url = new URL(originalUrl);
  const { hostname: host, pathname, searchParams } = url;
  const site = videoLinkSite(url);
  const fields = {
    originalUrl, title: null, coverAssetId: null, contentId: null as string | null, part: null as number | null,
    startSeconds: videoStart(url).seconds,
  };
  if (site === 'YouTube') {
    return { ...fields, site, contentId: youtubeContentId(url) };
  }
  if (site === '哔哩哔哩') {
    return { ...fields, site, contentId: bilibiliContentId(url), part: parsePart(searchParams.get('p') ?? '') };
  }
  if (site === '抖音') {
    const id = pathname.match(douyinVideoPath)?.[1];
    return { ...fields, site, contentId: id ?? null };
  }
  return { ...fields, site: site ?? host.replace(/^www\./, '') };
}
