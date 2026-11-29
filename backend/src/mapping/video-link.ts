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

export function isCompleteVideoParameter(name: string, value: string): boolean {
  switch (name) {
    case 't':
    case 'start': return parseStartSeconds(value) !== null;
    case 'p': return parsePart(value) !== null;
    case 'start_progress': return parseStartProgress(value) !== null;
    case 'v': return youtubeId.test(value);
    case 'bvid': return bilibiliId.test(value) && value.startsWith('BV');
    case 'aid': return /^\d+$/.test(value);
    default: return false;
  }
}

export function videoLinkContent(originalUrl: string) {
  const url = new URL(originalUrl);
  const { hostname: host, pathname, searchParams, hash } = url;
  const start = searchParams.get('t') ?? searchParams.get('start') ?? new URLSearchParams(hash.slice(1)).get('t');
  const startSeconds = !start && bilibiliHosts.includes(host)
    ? parseStartProgress(searchParams.get('start_progress') ?? '') : parseStartSeconds(start);
  const fields = {
    originalUrl, title: null, coverAssetId: null, contentId: null as string | null, part: null as number | null,
    startSeconds,
  };
  if (youtubeHosts.includes(host)) {
    return { ...fields, site: 'YouTube', contentId: youtubeContentId(url) };
  }
  if (bilibiliHosts.includes(host)) {
    return { ...fields, site: '哔哩哔哩', contentId: bilibiliContentId(url), part: parsePart(searchParams.get('p') ?? '') };
  }
  if (douyinHosts.includes(host)) {
    const id = pathname.match(douyinVideoPath)?.[1];
    return { ...fields, site: '抖音', contentId: id ?? null };
  }
  return { ...fields, site: xiaohongshuHosts.includes(host) ? '小红书' : host.replace(/^www\./, '') };
}
