import { defineConfig } from '@playwright/test';

// 独立校准，不进入产品回归发现集合。只在独立导出的正式构建运行。
export default defineConfig({
  testDir: '../tests',
  testMatch: 'visual-baseline.ts',
  workers: 1,
  timeout: 120000,
  reporter: 'list',
  use: {
    headless: false,
    locale: 'zh-CN',
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: 'light',
    contextOptions: { reducedMotion: 'reduce' },
    serviceWorkers: 'block',
    launchOptions: { args: ['--disable-partial-raster'] },
  },
});
