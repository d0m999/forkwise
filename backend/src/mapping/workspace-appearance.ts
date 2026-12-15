import { z } from 'zod';
import { ConnectorPathSchema, ConnectorStyleSchema } from './connector-contracts.js';
import { ShapeContentSchema } from './shape-contracts.js';
import { StrokeContentSchema } from './stroke-contracts.js';

const penStyle = StrokeContentSchema.pick({ color: true, width: true, opacity: true });
const connectorStyle = z.object({ path: ConnectorPathSchema, style: ConnectorStyleSchema }).strict();
const shapeStyle = ShapeContentSchema.omit({ shapeType: true, shortText: true })
  .required({ stroke: true, strokeWidth: true, opacity: true });

export const recentStyles = z.object({
  defaultConnector: connectorStyle,
  defaultShape: shapeStyle,
  defaultPen: penStyle,
  defaultHighlighter: penStyle,
  recentConnector: connectorStyle,
  recentShape: shapeStyle,
  recentPen: penStyle,
  recentHighlighter: penStyle,
}).strict().partial();

const appearance = recentStyles.extend({
  theme: z.enum(['apricot', 'mist', 'pine']),
  mode: z.enum(['light', 'dark', 'system']),
  tooltips: z.boolean(),
  language: z.enum(['zh-CN', 'en']).optional(),
}).strict();
export type WorkspaceAppearance = z.infer<typeof appearance>;
export const appearancePatch = appearance.partial().refine(value => Object.keys(value).length > 0);
export type AppearancePatch = z.infer<typeof appearancePatch>;
export const initialAppearance: WorkspaceAppearance = { theme: 'apricot', mode: 'light', tooltips: true };
