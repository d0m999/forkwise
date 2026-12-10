import { hasPreviewText } from './body-text.js';
import type { Card } from './contracts.js';

// A fitting measurement on an old card must not invent manual-height provenance.
export function measuredCardLayout(card: Card, necessaryHeight: number) {
  const policy = card.item.heightPolicy ?? { manualHeight: card.item.pose.height, necessaryHeight: 0 };
  const previewFloor = hasPreviewText(card.body) ? (policy.previewFloor ?? 0) : 0;
  const height = Math.max(necessaryHeight, policy.manualHeight ?? previewFloor);
  if (height === card.item.pose.height && (!card.item.heightPolicy || policy.necessaryHeight === necessaryHeight)) return;
  return { height, heightPolicy: { ...policy, necessaryHeight, previewFloor } };
}
