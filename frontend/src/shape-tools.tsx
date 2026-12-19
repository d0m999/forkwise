import { CanvasPresetTool } from "./canvas-tool-button";
import type { CanvasShape } from "../../backend/src/mapping/shape-contracts";

export type ShapeType = CanvasShape["content"]["shapeType"];
export const shapeLabels: Record<ShapeType, string> = {
  rectangle: "矩形", roundedRectangle: "圆角矩形", ellipse: "椭圆", diamond: "菱形", triangle: "三角形",
};

export function ShapeTools({ toolLock, placing, disabled, choose }: {
  toolLock: boolean; placing: ShapeType | null; disabled: boolean; choose: (type: ShapeType) => void;
}) {
  return <CanvasPresetTool toolLock={toolLock} label="形状" menuLabel="形状预设" active={placing !== null}
    disabled={disabled} options={shapeLabels} choose={choose} />;
}
