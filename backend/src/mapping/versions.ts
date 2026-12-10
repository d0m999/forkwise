import type Database from 'better-sqlite3';
import { digest } from '../domain/canonical.js';
import { requireThat } from '../domain/errors.js';
import type { Card, Change } from './contracts.js';
import { parseCardReference } from './card-reference.js';
import { ExternalCandidateOrigin, ExternalCandidateTitleVersion, type ExternalCandidateDisplaySource } from './external-candidate-contracts.js';
import type { VerificationBinding, VerificationOrigin } from './verification-contracts.js';

export function readRetainedBody(db: Database.Database, projectId: string, body: { id: string; versionId: string }) {
  const retained = db.prepare("SELECT value FROM mapping_versions WHERE project_id=? AND domain='body' AND id=? AND version_id=?")
    .get(projectId, body.id, body.versionId) as { value: string } | undefined;
  requireThat(retained, 'SNAPSHOT_UNAVAILABLE', '固定正文版本不可读取，请保留缺口并重新开始', 503);
  return JSON.parse(retained.value) as Card['body'];
}

export function verificationBindingVersion(thoughtVersionId: string, bodyVersionId: string) {
  return JSON.stringify([thoughtVersionId, bodyVersionId]);
}

export function verificationContentHash(title: string, blocks: unknown) {
  return digest({ title, blocks });
}

export function matchesVerificationBinding(binding: VerificationBinding | undefined,
  origin: VerificationOrigin | undefined, title: string, blocks: unknown) {
  if (!binding || !origin) return !binding && !origin;
  return binding.origin.assetId === origin.assetId && binding.origin.hash === origin.hash && binding.origin.fixture === origin.fixture &&
    binding.contentHash === verificationContentHash(title, blocks);
}

// Immutable records are independent of the mutable current-card projection.
export function retainCardVersions(db: Database.Database, projectId: string, card: Card) {
  const insert = db.prepare(
    'INSERT OR IGNORE INTO mapping_versions(project_id,domain,id,version_id,value) VALUES(?,?,?,?,?)',
  );
  insert.run(projectId, 'body', card.body.id, card.body.versionId, JSON.stringify(card.body));
  if (card.verificationOrigin) {
    const binding: VerificationBinding = { id: card.id, origin: card.verificationOrigin,
      contentHash: verificationContentHash(card.title, card.body.blocks) };
    insert.run(projectId, 'verificationOrigin', card.id, verificationBindingVersion(card.versionId, card.body.versionId), JSON.stringify(binding));
  }
  insert.run(projectId, 'pose', card.item.id, card.item.versionId, JSON.stringify(card.item));
  if (card.cardTags) insert.run(projectId, 'cardTags', card.cardTags.id, card.cardTags.versionId, JSON.stringify(card.cardTags));
  if (card.attachments)
    insert.run(
      projectId,
      'attachments',
      card.attachments.id,
      card.attachments.versionId,
      JSON.stringify(card.attachments),
    );
  if (card.appearance)
    insert.run(
      projectId,
      'appearance',
      card.appearance.id,
      card.appearance.versionId,
      JSON.stringify(card.appearance),
    );
}

export function retainExternalCandidateTitles(db: Database.Database, projectId: string, sources: ExternalCandidateDisplaySource[]) {
  const insert = db.prepare(`INSERT OR IGNORE INTO mapping_versions(project_id,domain,id,version_id,value)
    VALUES(?,'externalCandidateTitle',?,?,?)`);
  for (const source of sources) {
    if (source.part !== 'title' || source.title === undefined) continue;
    // Keep the original card identity in the evidence, also after project
    // import, where the current live card receives a different identity.
    const { cardId } = parseCardReference(source.reference);
    const version: ExternalCandidateTitleVersion = { id: cardId, versionId: source.version, title: source.title };
    insert.run(projectId, cardId, source.version, JSON.stringify(version));
  }
}

export function externalCandidateSourceProblem(origin: unknown,
  readVersion: (domain: 'body' | 'externalCandidateTitle', id: string, version: string) => unknown): string | undefined {
  if (typeof origin !== 'object' || origin === null || !('external' in origin)) return;
  const parsed = ExternalCandidateOrigin.safeParse(origin.external);
  if (!parsed.success) return 'external';
  for (const [index, source] of parsed.data.sources.entries()) {
    const id = source.part === 'title' ? parseCardReference(source.reference).cardId : source.bodyId;
    const stored = readVersion(source.part === 'title' ? 'externalCandidateTitle' : 'body', id, source.version);
    if (source.part === 'title') {
      const title = ExternalCandidateTitleVersion.safeParse(stored);
      if (title.success && title.data.id === id && title.data.versionId === source.version) continue;
    } else if (matchesRetainedCandidateBody(stored, id, source.version)) {
      continue;
    }
    return `external.sources[${index}]`;
  }
}

export function matchesRetainedCandidateBody(stored: unknown, id: string, versionId: string): boolean {
  return !!stored && typeof stored === 'object' && 'id' in stored && stored.id === id &&
    'versionId' in stored && stored.versionId === versionId && 'blocks' in stored && Array.isArray(stored.blocks) &&
    stored.blocks.every(block => block && typeof block === 'object' && typeof block.type === 'string');
}

export function initializeVersions(db: Database.Database) {
  db.transaction(() => {
    if (
      db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mapping_versions'").get()
    )
      return;
    db.exec(`CREATE TABLE mapping_versions(
      project_id TEXT NOT NULL REFERENCES mapping_projects(id), domain TEXT NOT NULL,
      id TEXT NOT NULL, version_id TEXT NOT NULL, value TEXT NOT NULL,
      PRIMARY KEY(project_id,domain,id,version_id));
      CREATE TRIGGER mapping_versions_no_update BEFORE UPDATE ON mapping_versions
        BEGIN SELECT RAISE(ABORT, 'Immutable version'); END;
      CREATE TRIGGER mapping_versions_no_delete BEFORE DELETE ON mapping_versions
        BEGIN SELECT RAISE(ABORT, 'Immutable version'); END;`);
    // Additive compatibility with #2: preserve its IDs, receipts, history and
    // application/user-version markers; derive records from retained snapshots.
    for (const row of db
      .prepare('SELECT project_id,receipt FROM mapping_changes ORDER BY revision')
      .all() as { project_id: string; receipt: string }[]) {
      const change = JSON.parse(row.receipt) as Change;
      for (const value of [change.before, change.after])
        if (value && 'body' in value) retainCardVersions(db, row.project_id, value);
    }
    for (const row of db.prepare('SELECT project_id,value FROM mapping_cards').all() as {
      project_id: string;
      value: string;
    }[])
      retainCardVersions(db, row.project_id, JSON.parse(row.value) as Card);
  }).immediate();
}

export function insertCard(db: Database.Database, projectId: string, card: Card) {
  db.prepare('INSERT INTO mapping_card_ids VALUES(?,?)').run(card.id, projectId);
  db.prepare('INSERT INTO mapping_cards VALUES(?,?,?)').run(card.id, projectId, JSON.stringify(card));
  retainCardVersions(db, projectId, card);
}
