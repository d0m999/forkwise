import { test, expect, place } from './writing-board-fixture';
import { twoFrameGif } from './image-reading-fixtures';

test('减少动态偏好跨入口和重开同步，跟随系统时实时改变，重置只恢复偏好', async ({ page, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const motion = page.getByRole('combobox', { name: '减少动态效果' });
  const transition = () => page.locator('.canvas-tool-button[data-mode-tool]').first().evaluate(el => getComputedStyle(el).transitionDuration);
  const read = async () => (await page.request.get(workspace.origin + '/api/workspace/appearance')).json();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await button('项目导航').click();
  await button('偏好设置').click();
  await expect(page.getByRole('heading', { name: '无障碍' })).toBeVisible({ timeout: 3000 });
  await expect(motion).toHaveValue('system');
  await expect.poll(transition).toBe('0.12s');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(transition).toBe('0s');
  expect(await read()).not.toHaveProperty('reduceMotion');
  await motion.selectOption('always');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(read).toMatchObject({ reduceMotion: 'always' });
  await expect.poll(transition).toBe('0s');
  await page.reload();
  await button('项目导航').click();
  await button('设置').click();
  await page.getByRole('searchbox', { name: '搜索设置' }).fill('减少动态');
  await page.getByRole('button', { name: /减少动态效果.*外观/ }).click();
  await expect(motion).toBeFocused();
  await expect(motion).toHaveValue('always');
  await expect.poll(transition).toBe('0s');
  await motion.selectOption('system');
  await expect.poll(transition).toBe('0.12s');
  await motion.selectOption('always');
  await button('恢复本页默认值').click();
  await expect(page.locator('tbody tr')).toContainText(['减少动态效果始终减少跟随系统']);
  await button('确认恢复').click();
  await expect.poll(read).toMatchObject({ reduceMotion: 'system' });
  await expect.poll(transition).toBe('0.12s');
});

test('始终减少时正文动图初始暂停，手动播放和暂停仍可用', async ({ page, workspace }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('项目导航').click();
  await button('偏好设置').click();
  const motion = page.getByRole('combobox', { name: '减少动态效果' });
  await expect(motion).toBeVisible({ timeout: 3000 });
  await motion.selectOption('always');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await place(page, '动图');
  await button('编辑正文').click();
  await page.getByRole('textbox', { name: '卡片正文', exact: true }).click();
  await button('插入块').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: '图片', exact: true }).click();
  await (await chooser).setFiles({ name: '双帧.gif', mimeType: 'image/gif', buffer: twoFrameGif() });
  const frame = page.locator('.body-image canvas');
  await expect(frame).toHaveAttribute('data-playing', 'false');
  await button('项目导航').click();
  await button('偏好设置').click();
  await motion.selectOption('system');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(frame).toHaveAttribute('data-playing', 'true');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(frame).toHaveAttribute('data-playing', 'false');
  await button('播放动图').click();
  await expect(frame).toHaveAttribute('data-playing', 'true');
  await button('暂停动图').click();
  await expect(frame).toHaveAttribute('data-playing', 'false');
  await button('播放动图').dblclick();
  await expect(frame).toHaveAttribute('data-playing', 'false');
  const viewer = page.getByRole('dialog', { name: '正文大图' });
  await expect(viewer).toHaveCount(0);
  await frame.dblclick();
  await expect(viewer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(frame).toHaveAttribute('data-playing', 'false');
});

test('重开时偏好尚未读回，不提前播放过渡', async ({ page, workspace }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  let resume!: () => void;
  const ready = new Promise<void>(resolve => { resume = resolve; });
  await page.route('**/api/workspace/appearance', async route => {
    await ready;
    await route.fulfill({ json: { theme: 'apricot', mode: 'light', tooltips: true, reduceMotion: 'always' } });
  });
  try {
    await page.reload();
    await expect(page.locator('.canvas-tool-button[data-mode-tool]').first()).toHaveCSS('transition-duration', '0s', { timeout: 2500 });
  } finally {
    resume();
  }
});
