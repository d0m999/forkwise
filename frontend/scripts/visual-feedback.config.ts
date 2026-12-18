import { defineConfig } from '@playwright/test';
import appearance from './visual-appearance.config';

// 与外观矩阵保持相同渲染环境。粗指针与鼠标分两次独立采集。
export default defineConfig({
  ...appearance,
  testMatch: 'visual-feedback.ts',
  timeout: 1800000,
  use: {
    ...appearance.use,
    hasTouch: process.env.FW_POINTER === 'coarse',
    launchOptions: {
      ...appearance.use?.launchOptions,
      args: [...(appearance.use?.launchOptions?.args ?? []), '--force-device-scale-factor=1'],
    },
  },
});
