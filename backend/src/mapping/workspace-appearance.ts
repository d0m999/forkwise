import { z } from 'zod';
import { ConnectorPathSchema, ConnectorStyleSchema } from './connector-contracts.js';
import { ShapeContentSchema } from './shape-contracts.js';
import { StrokeContentSchema } from './stroke-contracts.js';

const penStyle = StrokeContentSchema.pick({ color: true, width: true, opacity: true });
const connectorStyle = z.object({ path: ConnectorPathSchema, style: ConnectorStyleSchema }).strict();
const shapeStyle = ShapeContentSchema.omit({ shapeType: true, shortText: true })
  .required({ stroke: true, strokeWidth: true, opacity: true });

// 兼容旧版 recent_styles，只保存主动设置过的编辑器偏好。
export const toolPreferences = z.object({
  reduceMotion: z.enum(['system', 'always']),
  codeSize: z.literal([12, 14, 16, 18, 20]),
  codeNumbers: z.boolean(),
  codeTab: z.literal([2, 4]),
  bodyFont: z.enum(['system', 'pingfang', 'song', 'kai', 'helvetica', 'georgia', 'times', 'mono']),
  bodySize: z.literal([14, 16, 18, 20, 22]),
  bodyLineHeight: z.literal([24, 28, 32, 36, 40]),
  boardWidth: z.enum(['standard', 'full']),
  toolLock: z.boolean(),
  edgeAutoScroll: z.boolean(),
  fullCardSelection: z.boolean(),
  pasteAtCursor: z.boolean(),
  inputDevice: z.enum(['auto', 'mouse', 'trackpad']),
  canvasDots: z.boolean(),
  alignmentSnap: z.boolean(),
  defaultConnector: connectorStyle,
  defaultShape: shapeStyle,
  defaultPen: penStyle,
  defaultHighlighter: penStyle,
  recentConnector: connectorStyle,
  recentShape: shapeStyle,
  recentPen: penStyle,
  recentHighlighter: penStyle,
}).strict().partial();

const appearance = toolPreferences.extend({
  theme: z.enum(['apricot', 'mist', 'pine']),
  mode: z.enum(['light', 'dark', 'system']),
  tooltips: z.boolean(),
  language: z.enum(['zh-CN', 'en']).optional(),
}).strict();
export type WorkspaceAppearance = z.infer<typeof appearance>;
export const appearancePatch = appearance.partial().extend({
  // PUT 的 browser 指令清除手动选择。GET 仍省略未指定的语言。
  language: z.union([appearance.shape.language, z.literal('browser').transform(() => undefined)]),
}).refine(value => Object.keys(value).length > 0);
export type AppearancePatch = z.infer<typeof appearancePatch>;
export const initialAppearance: WorkspaceAppearance = { theme: 'apricot', mode: 'light', tooltips: true };
