// This static page lives on a separate loopback host. It knows only a public
// YouTube video ID and the requested start time.
const input = new URLSearchParams(location.hash.slice(1));
const id = input.get('v');
const start = input.get('start');
if (parent !== window && /^[\w-]{11}$/.test(id ?? '') && (start === null || /^\d+$/.test(start))) {
  const workspaceOrigin = 'http://127.0.0.1:' + location.port;
  const frame = document.getElementById('video');
  const embed = new URL('https://www.youtube-nocookie.com/embed/' + id);
  if (start !== null) embed.searchParams.set('start', start);
  embed.searchParams.set('enablejsapi', '1');
  embed.searchParams.set('origin', location.origin);
  frame.src = embed.href;

  let timer;
  let reported;
  function sample(player) {
    const url = URL.parse(player.getVideoUrl());
    const seconds = Math.floor(player.getCurrentTime());
    const matching = url?.searchParams.get('v') === id;
    if (matching && (![1, 2, 3].includes(player.getPlayerState()) || !Number.isSafeInteger(seconds) || seconds < 0)) return;
    const position = matching ? seconds : null;
    if (position === reported) return;
    reported = position;
    parent.postMessage({ type: 'progress', seconds: position }, workspaceOrigin);
  }

  window.onYouTubeIframeAPIReady = () => {
    new YT.Player(frame, { events: {
      onReady(event) { sample(event.target); },
      onStateChange(event) {
        clearInterval(timer);
        sample(event.target);
        if (event.data === YT.PlayerState.PLAYING) timer = setInterval(() => sample(event.target), 400);
      },
      onError(event) {
        clearInterval(timer);
        parent.postMessage({ type: 'error', restricted: event.data === 101 || event.data === 150 }, workspaceOrigin);
      },
    } });
  };
  const sdk = document.createElement('script');
  sdk.src = 'https://www.youtube.com/iframe_api';
  document.head.append(sdk);
}
