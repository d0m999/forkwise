import type { Node } from "@xyflow/react";
import type { SharedExportScene } from "../../backend/src/mapping/external-export-contracts";

export function orderCanvas(
  nodes: Node[],
  state: Pick<SharedExportScene, 'cards' | 'texts' | 'shapes' | 'images' | 'strokes'> & {
    videos?: SharedExportScene['videos'];
  },
  selection: string[],
  options: { temporaryRaise?: boolean } = {},
): Node[] {
  const items = [...state.cards, ...(state.texts ?? []), ...(state.shapes ?? []), ...(state.images ?? []), ...(state.strokes ?? []), ...(state.videos ?? [])].map(
    (value) => value.item,
  );
  items.sort((a, b) => (a.createdOrder ?? 0) - (b.createdOrder ?? 0));
  const rank = new Map(items.map((item, index) => [item.id, index + 1]));
  const cardsOnly = selection.length > 0 && selection.every((id) =>
    state.cards.some((card) => card.item.id === id),
  );
  const raise = options.temporaryRaise !== false && cardsOnly;
  return nodes.map((node) => ({
    ...node,
    zIndex:
      (rank.get(node.id) ?? 0) +
      (raise && selection.includes(node.id) ? items.length : 0),
  }));
}
