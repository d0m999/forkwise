import { z } from 'zod';

const appearance = z.object({
  theme: z.enum(['apricot', 'mist', 'pine']),
  mode: z.enum(['light', 'dark', 'system']),
  tooltips: z.boolean(),
  language: z.enum(['zh-CN', 'en']).optional(),
}).strict();
export type WorkspaceAppearance = z.infer<typeof appearance>;
export const appearancePatch = appearance.partial().refine(value => Object.keys(value).length > 0);
export type AppearancePatch = z.infer<typeof appearancePatch>;
export const initialAppearance: WorkspaceAppearance = { theme: 'apricot', mode: 'light', tooltips: true };
