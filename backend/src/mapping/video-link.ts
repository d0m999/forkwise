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
  const { hostname, pathname, port, searchParams, hash } = url;
  if (port) return false;
  const timestamps = [...searchParams.getAll('t'), ...searchParams.getAll('start'), ...new URLSearchParams(hash.slice(1)).getAll('t')];
  // A note glued to a known playback or share field invalidates the candidate.
  if (timestamps.some(value => parseStartSeconds(value) === null)) return false;
  if (youtubeHosts.includes(hostname)) {
    if (hostname.endsWith('youtube-nocookie.com') && !pathname.startsWith('/embed/')) return false;
    return youtubeContentId(url) !== null &&
      [...searchParams.getAll('si'), ...searchParams.getAll('list')].every(value => /^[\w-]+$/u.test(value)) &&
      searchParams.getAll('feature').every(value => /^[\w.-]+$/u.test(value)) &&
      searchParams.getAll('index').every(value => /^\d+$/u.test(value));
  }
  if (bilibiliHosts.includes(hostname) && hostname !== 'b23.tv') {
    const videoPage = hostname === 'player.bilibili.com'
      ? pathname === '/player.html'
      : /^\/video\/[^/]+\/?$/.test(pathname);
    return videoPage && bilibiliContentId(url) !== null &&
      searchParams.getAll('p').every(value => parsePart(value) !== null) &&
      searchParams.getAll('start_progress').every(value => parseStartProgress(value) !== null) &&
      searchParams.getAll('vd_source').every(value => /^[\da-f]{32}$/iu.test(value)) &&
      searchParams.getAll('share_source').every(value => /^[\w-]+$/u.test(value));
  }
  return false;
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

export function videoLinkContent(originalUrl: string) {
  const url = new URL(originalUrl);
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
    return { ...fields, site, contentId: bilibiliContentId(url), part: parsePart(searchParams.get('p') ?? '') };
  }
  if (site === '抖音') {
    const id = pathname.match(douyinVideoPath)?.[1];
    return { ...fields, site, contentId: id ?? null };
  }
  return { ...fields, site: site ?? host.replace(/^www\./, '') };
}
