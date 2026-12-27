import type { Block } from "../../backend/src/mapping/contracts";
import type { SearchSegment } from "../../backend/src/mapping/search-contracts";

// 原生 Page 的标题、列表、表格带 native 投影，不能交给旧的可编辑块白名单。
export function searchSegments(blocks: Block[]): SearchSegment[] {
  const result: SearchSegment[] = [];
  for (const block of blocks) {
    const blockId = block.id;
    if (block.type === "table" && Array.isArray(block.rows)) {
      for (const [row, cells] of block.rows.entries()) {
        for (const [column, cell] of cells.entries()) result.push({ blockId, row, column, text: cell.text });
      }
    } else if (block.type === "image" && typeof block.caption === "string") result.push({ blockId, text: block.caption });
    else if (typeof block.text === "string") result.push({ blockId, text: block.text });
  }
  return result;
}
