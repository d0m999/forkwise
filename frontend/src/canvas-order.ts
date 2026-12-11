import type { Node } from "@xyflow/react";
import type { SharedExportScene } from "../../backend/src/mapping/external-export-contracts";

type Scene = Pick<SharedExportScene, 'cards' | 'texts' | 'shapes' | 'images' | 'strokes'> & {
  videos?: SharedExportScene['videos'];
};

export function canvasRanks(
  state: Scene,
  selection: string[],
  options: { temporaryRaise?: boolean } = {},
): Map<string, number> {
  const items = [...state.cards, ...(state.texts ?? []), ...(state.shapes ?? []), ...(state.images ?? []), ...(state.strokes ?? []), ...(state.videos ?? [])].map(
    (value) => value.item,
  );
  items.sort((a, b) => (a.createdOrder ?? 0) - (b.createdOrder ?? 0));
  const rank = new Map(items.map((item, index) => [item.id, index + 1]));
  const cardsOnly = selection.length > 0 && selection.every((id) =>
    state.cards.some((card) => card.item.id === id),
  );
  const raise = options.temporaryRaise !== false && cardsOnly;
  if (raise) for (const id of selection) rank.set(id, rank.get(id)! + items.length);
  return rank;
}

export function orderCanvas(nodes: Node[], state: Scene, selection: string[], options: { temporaryRaise?: boolean } = {}): Node[] {
  const rank = canvasRanks(state, selection, options);
  return nodes.map(node => ({ ...node, zIndex: rank.get(node.id) ?? 0 }));
}
