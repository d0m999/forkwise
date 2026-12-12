import { CanvasPresetTool } from "./canvas-tool-button";
import type { CanvasStroke } from "../../backend/src/mapping/stroke-contracts";

export type PenKind = CanvasStroke["content"]["penKind"];

export function StrokeTools({ active, disabled, choose }: {
  active: PenKind | null; disabled: boolean; choose: (kind: PenKind) => Promise<void>;
}) {
  return <CanvasPresetTool label="画笔" menuLabel="画笔类型" active={active !== null}
    disabled={disabled} options={{ pen: "普通笔", highlighter: "荧光笔" }} choose={choose} />;
}
