export const youtubePlayerPath = '/player/youtube.html';

export function youtubePlayerOrigin(workspace: URL) {
  return 'http://forkwise-player.localhost:' + workspace.port;
}

// The player host shares the workspace listener, but serves only these static
// resources. No request to this host reaches a project or session route.
export function serveYouTubePlayer(method: string, path: string, workspaceOrigin: string, staticFile: (path: string) => Response) {
  if (method !== 'GET' && method !== 'HEAD') return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  if (path !== youtubePlayerPath && path !== '/player/youtube.js') return new Response(null, { status: 404 });
  const file = staticFile(path);
  const headers = new Headers(file.headers);
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin');
  headers.set('Content-Security-Policy', [
    "default-src 'none'", "script-src 'self' https://www.youtube.com/iframe_api https://www.youtube.com/s/player/",
    "style-src 'unsafe-inline'", 'frame-src https://www.youtube-nocookie.com/embed/',
    "connect-src 'none'", "form-action 'none'", "base-uri 'none'", 'frame-ancestors ' + workspaceOrigin,
  ].join('; '));
  return new Response(method === 'HEAD' ? null : file.body, { status: file.status, headers });
}
