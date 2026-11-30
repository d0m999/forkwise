import { isDirectVideoAddress, parseVideoUrl } from '../../backend/src/mapping/video-link';

// Bilibili's web Share and precise-jump controls copy a title, a space,
// an optional timestamp marker, and the full video URL (share_source=copy_web).
const bilibiliShare = /^【(?<title>[^\r\n]+)】 (?:【(?:精准空降到|精準空降到) (?<timestamp>(?:[1-9]\d*:)?[0-5]\d:[0-5]\d)】)?(?<url>https:\/\/www\.bilibili\.com\/video\/\S+)$/u;

export function extractVideoShare(input: string) {
  const text = input.trim();
  const share = bilibiliShare.exec(text)?.groups;
  const originalUrl = share?.url ?? text;
  const url = parseVideoUrl(originalUrl);
  if (!url || !isDirectVideoAddress(url)) return null;
  if (share) {
    const sources = url.searchParams.getAll('share_source');
    if (sources.length !== 1 || sources[0] !== 'copy_web' || /https?:\/\//iu.test(share.title!)) return null;
    if (share.timestamp) {
      const seconds = share.timestamp.split(':').reduce((total, unit) => total * 60 + Number(unit), 0);
      const times = url.searchParams.getAll('t');
      if (times.length !== 1 || times[0] !== String(seconds)) return null;
    }
  }
  return { originalUrl };
}
