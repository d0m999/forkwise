import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const [entry, origin, credentialPath, evidence] = process.argv.slice(2);
const log = (record) => appendFileSync(join(evidence, 'stdio.jsonl'), JSON.stringify(record) + '\n', { mode: 0o600 });
const server = spawn(process.execPath, [entry], {
  env: { PATH: process.env.PATH, FORKWISE_URL: origin, FORKWISE_AGENT_TOKEN: readFileSync(credentialPath, 'utf8') },
  stdio: ['pipe', 'pipe', 'inherit'],
});
log({ event: 'mcp-spawn', pid: server.pid, bridgePID: process.pid });
const pending = new Map();

// Inspect copies of JSON-RPC lines. The byte streams go directly between Codex and the server.
createInterface({ input: process.stdin }).on('line', line => {
  const message = JSON.parse(line);
  if (message.method === 'tools/call') pending.set(message.id, message.params);
  if (message.method === 'initialize') log({ event: 'initialize', clientInfo: message.params.clientInfo });
});
createInterface({ input: server.stdout }).on('line', line => {
  const message = JSON.parse(line);
  const call = pending.get(message.id);
  if (!call) return;
  pending.delete(message.id);
  const { structuredContent, isError, content } = message.result ?? {};
  const artifact = structuredContent?.response?.artifact;
  if (call.name === 'forkwise_download_selection_export' && artifact) {
    const [body] = content;
    const output = join(evidence, `export-${call.arguments.taskId}.${body.type === 'image' ? 'png' : 'md'}`);
    writeFileSync(output, body.type === 'image' ? Buffer.from(body.data, 'base64') : Buffer.from(body.text, 'utf8'), { mode: 0o600 });
  }
  log({ event: 'tool', call, structuredContent, isError: isError ?? false, contentTypes: content?.map(({ type, mimeType }) => ({ type, mimeType })),
    protocolError: message.error });
});
process.stdin.pipe(server.stdin);
server.stdout.pipe(process.stdout);
process.on('SIGTERM', () => server.kill('SIGTERM'));
process.on('SIGINT', () => server.kill('SIGINT'));
server.on('exit', (code, signal) => {
  log({ event: 'mcp-exit', pid: server.pid, bridgePID: process.pid, code, signal });
  process.stdin.destroy();
  process.exitCode = code ?? (signal === 'SIGTERM' ? 0 : 1);
});
