import { randomUUID } from 'node:crypto';
import type { ProjectState } from '../src/mapping/contracts.js';
import { readZip, writeZip } from '../src/mapping/zip-store.js';

export const cardExtension = { kind: 'video', unknownCardField: { keep: true } };
export const videoExtension = { title: false, body: false, vendorExtension: { nested: [1, '内容'] } };
export const videoPoseExtension = { vendorLayout: { nested: [2, '位置'] } };

export function extendVideoPackage(bytes: Buffer, poseExtension: Record<string, unknown> = {}) {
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
  const card = Object.assign(cards[0]!, cardExtension);
  stored.cards[0]!.json = JSON.stringify(card);
  const video = Object.assign(videos![0]!, videoExtension);
  video.item = { ...video.item, versionId: randomUUID(), pose: { ...video.item.pose, ...videoPoseExtension, ...poseExtension } };
  stored.videos[0]!.json = JSON.stringify(video);
  // The existing pose version still identifies the original command and its archived history.
  const pose = { domain: 'pose', id: video.item.id, versionId: video.item.versionId };
  versions.push({ ...pose, value: video.item });
  stored.versions.push({ ...pose, json: JSON.stringify(video.item) });
  entries.set(entry, Buffer.from(JSON.stringify(manifest)));
  return writeZip([...entries].map(([name, data]) => ({ name, data })));
}
