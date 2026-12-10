import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { DomainError } from '../src/domain/errors.js';
import { formatPdfReference } from '../src/mapping/card-reference.js';
import { createWorkspaceApp } from '../src/mapping/http.js';
import { assetHash } from '../src/mapping/media.js';
import type { ExternalPdfTarget, PdfSegmentRequest } from '../src/mapping/pdf-segment-contracts.js';
import { openMapping } from '../src/mapping/storage.js';
import { WORKSPACE_DATABASE_FILENAME } from '../src/mapping/workspace-storage-contract.js';
import * as pdfParser from '../src/services/pdf-parser.js';
import { pdf } from './fixtures/pdf.js';

// Empty document encrypted by pypdf with a nonempty password and RC4-40.
const passwordPdf = Buffer.from(`
JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovUHJvZHVjZXIgPGVhZTI2NTY4NGE+Cj4+CmVuZG9iagoyIDAgb2JqCjw8Ci9U
eXBlIC9QYWdlcwovQ291bnQgMQovS2lkcyBbIDQgMCBSIF0KPj4KZW5kb2JqCjMgMCBvYmoKPDwKL1R5cGUgL0NhdGFsb2cK
L1BhZ2VzIDIgMCBSCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9SZXNvdXJjZXMgPDwKPj4KL01lZGlhQm94
IFsgMC4wIDAuMCAyMDAgMjAwIF0KL1BhcmVudCAyIDAgUgo+PgplbmRvYmoKNSAwIG9iago8PAovViAxCi9SIDIKL0xlbmd0
aCA0MAovUCA0Mjk0OTY3MjkyCi9GaWx0ZXIgL1N0YW5kYXJkCi9PIDw2N2M4MDg5MDI1ODRmNTVhZGJmYjllMjhhZGNkNjdl
NGE2ZTk3MzQzNWJjYTNjNTMyNWYxOWNiODRkNzVjNGNlPgovVSA8MGY0MWZjMjQyOTg1YmIzOGU1ZWJkMDVmNWRmMjNmNjRk
NjJmYzAyOGFjOGZiMzZmMDFlYjc5OTJiMjFlZTMyZT4KPj4KZW5kb2JqCnhyZWYKMCA2CjAwMDAwMDAwMDAgNjU1MzUgZiAK
MDAwMDAwMDAxNSAwMDAwMCBuIAowMDAwMDAwMDU5IDAwMDAwIG4gCjAwMDAwMDAxMTggMDAwMDAgbiAKMDAwMDAwMDE2NyAw
MDAwMCBuIAowMDAwMDAwMjYxIDAwMDAwIG4gCnRyYWlsZXIKPDwKL1NpemUgNgovUm9vdCAzIDAgUgovSW5mbyAxIDAgUgov
SUQgWyA8MzUzOTYzMzIzMDYyNjI2MTY1NjMzODMyNjUzMTYyMzU2MzM2MzM2MzYxNjI2NTY2MzU2MTY2NjE2NTY2MzEzMT4g
PDM1Mzk2MzMyMzA2MjYyNjE2NTYzMzgzMjY1MzE2MjM1NjMzNjMzNjM2MTYyNjU2NjM1NjE2NjYxNjU2NjMxMzE+IF0KL0Vu
Y3J5cHQgNSAwIFIKPj4Kc3RhcnR4cmVmCjQ3NQolJUVPRgo=
`, 'base64');

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'forkwise-pdf-segment-'));
  const mapping = openMapping(directory);
  const ownerToken = mapping.access.issue('human', ['*']);
  const owner = mapping.access.authenticate(ownerToken);
  const origin = 'http://127.0.0.1:38138';
  const app = createWorkspaceApp(mapping, origin, () => new Response(''));
  const apply = (type: string, payload: object) => mapping.execute({
    type, expected: null, payload, commandId: crypto.randomUUID(), projectId: 'p',
  }, owner);
  apply('project.create', { name: 'Synthetic' });
  const save = (assetId: string, bytes: Buffer): ExternalPdfTarget => {
    apply('asset.save', { id: assetId, name: assetId + '.pdf', kind: 'file', mime: 'application/pdf', base64: bytes.toString('base64') });
    return { assetId, version: assetHash(bytes), firstPage: 1, lastPage: 1 };
  };
  const open = (targets: ExternalPdfTarget[]) => {
    const { token, session } = mapping.access.openExternal(owner, 'p', { label: 'PDF only', lifetimeMinutes: 30 });
    mapping.access.manageExternal(owner, 'p', session.id, { action: 'approve',
      scope: { objects: { kind: 'project' }, actions: ['pdf.segment'], pdf: targets } });
    return { token, id: session.id };
  };
  const read = async (token: string, request: PdfSegmentRequest, projectId = 'p') => {
    const response = await app.request(origin + '/api/mapping/external-access/projects/' + projectId + '/pdf-segment', {
      method:'POST', headers: { Origin: origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
    return { status: response.status, body: await response.json() };
  };
  const close = () => {
    mapping.close();
    rmSync(directory, { recursive: true });
  };
  return { directory, mapping, owner, ownerToken, save, open, read, close };
}

it('真实 UTF-16 页文本在授权边界内读取，省略范围按最早连续授权和预算返回', async () => {
  const t = fixture();
  try {
    const original = t.save('unicode', pdf(['neighbor', 'X@ ABCDEFGHIJKLM'], true));
    const tail = t.save('budget', pdf(['SAFE'.repeat(749) + 'abc@after-budget'], true));
    const { token } = t.open([
      { ...original, firstPage: 2, lastPage: 2, range: { start: 8, end: 11 } },
      { ...original, firstPage: 2, lastPage: 2, range: { start: 2, end: 7 } },
      tail,
    ]);
    const request = { reference: formatPdfReference('p', original.assetId), version: original.version, page: 2 };
    const first = await t.read(token, request);
    expect(first).toMatchObject({ status: 200, body: { text: ' ABC', page: 2, range: {start: 3, end: 7},
      coverage: { complete: false, limitedBy: 'character-boundary' } } });
    expect((await t.read(token, { reference: first.body.reference })).body).toMatchObject({
      text: ' ABC', range: first.body.range, coverage: { complete: true, limitedBy: null },
    });
    expect(await t.read(token, { ...request, range: {start: 6, end: 9} })).toMatchObject({
      status: 403, body: { code: 'PDF_SEGMENT_FORBIDDEN' },
    });
    expect(await t.read(token, { ...request, range: {start: 8, end: 10} })).toMatchObject({ status: 200, body: { text: 'EF' } });
    const long = { reference: formatPdfReference('p', tail.assetId), version: tail.version, page: 1 };
    expect(await t.read(token, long)).toMatchObject({ status: 200, body: {
      range: {start: 0, end: 2999}, text: 'SAFE'.repeat(749) + 'abc', coverage: { complete: false, limitedBy: 'budget' },
    } });
    expect(await t.read(token, { ...long, range: {start: 0, end: 3001} })).toMatchObject({
      status: 422, body: { code: 'PDF_SEGMENT_BUDGET_EXCEEDED' },
    });
  } finally { t.close(); }
}, 25_000);

it('报告 PDF 无文本、加密、损坏、缺失、页码和文字越界的独立原因', async () => {
  const t = fixture();
  try {
    const scanned = t.save('image-only', pdf([null]));
    const encrypted = t.save('password', passwordPdf);
    const corrupt = t.save('corrupt', Buffer.from('%PDF-1.7 broken synthetic fixture'));
    const absent = t.save('absent', pdf(['once there']));
    const text = t.save('text', pdf(['Normal text']));
    const { token } = t.open([scanned, encrypted, corrupt, absent, { ...text, lastPage: 2 }]);
    const db = new Database(join(t.directory, WORKSPACE_DATABASE_FILENAME));
    try {
      expect(db.prepare('DELETE FROM mapping_assets WHERE project_id=? AND id=?').run('p', absent.assetId).changes).toBe(1);
    } finally { db.close(); }
    const cases = [
      { target: scanned, code: 'PDF_NO_TEXT' },
      { target: encrypted, code: 'PDF_PASSWORD_REQUIRED' },
      { target: corrupt, code: 'PDF_INVALID' },
      { target: absent, code: 'PDF_NOT_AVAILABLE', status: 404 },
      { target: text, page: 2, code: 'PDF_PAGE_OUT_OF_BOUNDS' },
      { target: text, range: {start: 0, end: 50}, code: 'PDF_RANGE_OUT_OF_BOUNDS' },
    ];
    for (const { target, page = 1, range, code, status = 422 } of cases)
      expect(await t.read(token, { reference: formatPdfReference('p', target.assetId), version: target.version, page,
        ...(range ? { range } : {}) })).toMatchObject({ status, body: { code } });
  } finally { t.close(); }
}, 25_000);

it('真实 PDF worker 触发截止时间时返回提取超时', async () => {
  const t = fixture();
  try {
    const original = t.save('timeout', pdf(['text']));
    const { token } = t.open([original]);
    const request = { reference: formatPdfReference('p', original.assetId), version: original.version, page: 1 };
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const actor = t.mapping.access.authenticate(token);
    const read = t.mapping.readPdfSegment('p', request, actor, new AbortController().signal);
    const checked = expect(read).rejects.toMatchObject({ code: 'PARSE_TIMEOUT', status: 503 });
    vi.advanceTimersByTime(20_000);
    await checked;
  } finally {
    vi.useRealTimers();
    t.close();
  }
});

it.each(['revoked', 'expired'] as const)('提取过程中授权 %s 时优先拒绝交付内容或解析诊断', async state => {
  const t = fixture();
  const now = vi.spyOn(t.mapping.access, 'clock');
  const parse = vi.spyOn(pdfParser, 'parsePdf');
  try {
    const original = t.save('slow', pdf(['before renewal or revoke']));
    const { token, id } = t.open([original]);
    const request = { reference: formatPdfReference('p', original.assetId), version: original.version, page: 1 };
    const actor = t.mapping.access.authenticate(token);
    const completed = await pdfParser.parsePdf(pdf(['worker value']), new AbortController().signal);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    parse.mockImplementationOnce(async () => {
      await gate;
      if (state === 'expired') throw new DomainError('PDF_PASSWORD_REQUIRED', 'private parser diagnostic', 422);
      return completed;
    });
    const read = t.mapping.readPdfSegment('p', request, actor, new AbortController().signal);
    const code = state === 'revoked' ? 'EXTERNAL_ACCESS_INACTIVE' : 'UNAUTHORIZED';
    const checked = expect(read).rejects.toMatchObject({ code });
    expect(parse).toHaveBeenLastCalledWith(expect.any(Buffer), expect.any(AbortSignal), 1, 1, { segment: true });
    if (state === 'revoked') {
      t.mapping.access.manageExternal(t.owner, 'p', id, { action: 'revoke' });
    } else {
      now.mockReturnValue(Date.now() + 31 * 60_000);
    }
    release();
    await checked;
  } finally {
    parse.mockRestore();
    now.mockRestore();
    t.close();
  }
});
