export const youtubePlayerPath = '/player/youtube.html';

export function youtubePlayerOrigin(workspace: URL) {
  return 'http://forkwise-player.localhost:' + workspace.port;
}
