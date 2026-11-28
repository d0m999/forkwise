import { z } from 'zod';

export const chatLayoutSchema = z.object({
  visible: z.boolean(),
  mode: z.enum(['sidebar', 'full']),
  width: z.number().int().min(280).max(720),
}).strict();
export const chatLayoutPatch = chatLayoutSchema.partial().refine(value => Object.keys(value).length > 0);
export type ChatLayoutPatch = z.infer<typeof chatLayoutPatch>;
export type ChatLayout = z.infer<typeof chatLayoutSchema>;
export const initialChatLayout: ChatLayout = { visible: false, mode: 'sidebar', width: 360 };
