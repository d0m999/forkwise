import { randomUUID } from 'node:crypto';
import type { ProjectState } from '../src/mapping/contracts.js';
import { readZip, writeZip } from '../src/mapping/zip-store.js';

export const cardExtension = { kind: 'video', unknownCardField: { keep: true } };
export const videoExtension = { title: false, body: false, vendorExtension: { nested: [1, '内容'] } };
export const videoPoseExtension = { vendorLayout: { nested: [2, '位置'] } };

export interface VideoPackageExtensions {
  beforeManualFlag?: boolean;
  videoId?: string;
  cardPose?: Record<string, unknown>;
  videoPose?: Record<string, unknown>;
}

export function extendVideoPackage(bytes: Buffer, { cardPose, videoPose, beforeManualFlag, videoId }: VideoPackageExtensions = {}) {
  const entry = 'forkwise-project.json';
  const entries = readZip(bytes);
  type Stored = { json: string };
  const manifest = JSON.parse(entries.get(entry)!.toString('utf8')) as {
    mapping: ProjectState & {
      versions: { domain: string; id: string; versionId: string; value: unknown }[];
      stored: { cards: Stored[]; videos: Stored[]; versions: (Stored & { domain: string; id: string; versionId: string })[] };
    };
  };
  const { cards, videos, stored, versions } = manifest.mapping;
  function extendPose<T extends { id: string; versionId: string; pose: object }>(item: T, extension: Record<string, unknown>) {
    const value = { ...item, versionId: randomUUID(), pose: { ...item.pose, ...extension } };
    // Keep the original command's pose version for its archived history.
    const identity = { domain: 'pose', id: value.id, versionId: value.versionId };
    versions.push({ ...identity, value });
    stored.versions.push({ ...identity, json: JSON.stringify(value) });
    return value;
  }
  const card = Object.assign(cards[0]!, cardExtension);
  if (cardPose) card.item = extendPose(card.item, cardPose);
  stored.cards[0]!.json = JSON.stringify(card);
  const index = videoId ? videos!.findIndex(video => video.id === videoId) : 0;
  const video = Object.assign(videos![index]!, videoExtension);
  video.item = extendPose(video.item, { ...videoPoseExtension, ...videoPose });
  stored.videos[index]!.json = JSON.stringify(video);
  // Recreate the older wire format in the live record, immutable versions and
  // archived changes, including the byte-preserving stored JSON representations.
  const oldPose = (key: string, value: unknown): unknown => {
    if (key === 'json' && typeof value === 'string') return JSON.stringify(JSON.parse(value), oldPose);
    if (value && typeof value === 'object' && 'id' in value && value.id === video.item.id && 'pose' in value) {
      const { autoFit: _autoFit, manualSize: _sizeFlag, manualPosition: _positionFlag, keepFrame: _keepFrame, ...pose } = value.pose as typeof video.item.pose;
      return { ...value, pose };
    }
    return value;
  };
  entries.set(entry, Buffer.from(JSON.stringify(manifest, beforeManualFlag ? oldPose : undefined)));
  return writeZip([...entries].map(([name, data]) => ({ name, data })));
}
