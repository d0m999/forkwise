import { execFile } from 'node:child_process';
import { isIP } from 'node:net';
import { promisify } from 'node:util';

const run = promisify(execFile);
// CFNetwork applies the active macOS proxy exceptions to this official origin.
const settings = `
ObjC.import('CFNetwork');
function run(argv) {
  const url = $.NSURL.URLWithString(argv[0]);
  const proxies = $.CFNetworkCopyProxiesForURL(url, $.CFNetworkCopySystemProxySettings());
  const first = ObjC.deepUnwrap(ObjC.castRefToObject(proxies))[0];
  if (!first || first.kCFProxyTypeKey !== 'kCFProxyTypeHTTPS') return '';
  return JSON.stringify([first.kCFProxyHostNameKey, first.kCFProxyPortNumberKey]);
}`;

export async function youtubeSystemProxy(origin: string, signal: AbortSignal): Promise<string | undefined> {
  if (process.platform !== 'darwin') return;
  try {
    const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', settings, origin], {
      env: {}, encoding: 'utf8', timeout: 2000, maxBuffer: 4096, signal,
    });
    if (!stdout.trim()) return;
    const [host, port] = JSON.parse(stdout);
    if (typeof host !== 'string' || !Number.isInteger(port) || port < 1 || port > 65535) return;
    const address = host.replace(/^\[(.*)\]$/, '$1');
    if (isIP(address) === 6) return `http://[${address}]:${port}`;
    if (/^[a-z0-9.-]+$/iu.test(address)) return `http://${address}:${port}`;
  } catch { signal.throwIfAborted(); }
}
