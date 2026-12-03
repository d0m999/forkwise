import { expect, type Locator, type Page } from '@playwright/test';
import { CANVAS_CLIPBOARD_TYPE } from '../src/canvas-snapshot';

export function deliver(target: Locator, payload: { text: string; html?: string; custom?: string; file?: { name: string; type: string; text: string } }) {
  return target.evaluate((element, { text, html, custom, file, canvasType }) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    if (html) data.setData('text/html', html);
    if (custom) data.setData(canvasType, custom);
    if (file) data.items.add(new File([file.text], file.name, { type: file.type }));
    const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    return { prevented: event.defaultPrevented, trusted: event.isTrusted, types: data.types };
  }, { ...payload, canvasType: CANVAS_CLIPBOARD_TYPE });
}

export async function makeTextPaste(page: Page, headed: boolean) {
  if (headed) {
    await page.evaluate(() => Object.defineProperty(navigator.clipboard, 'read', {
      configurable: true, value: async () => { throw new DOMException('fixture clipboard read unavailable', 'NotAllowedError'); },
    }));
    return async (text: string) => {
      const result = await deliver(page.locator('.react-flow__pane'), { text });
      expect(result).toMatchObject({ prevented: true, trusted: false, types: ['text/plain'] });
    };
  }
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  return async (text: string) => {
    await page.evaluate(async value => {
      await navigator.clipboard.writeText(value);
      Reflect.set(window, '__videoPaste', new Promise(resolve => window.addEventListener('paste', event => resolve({
        text: event.clipboardData?.getData('text/plain'), trusted: event.isTrusted,
      }), { once: true, capture: true })));
    }, text);
    await page.locator('.canvas').press('Meta+v');
    expect(await page.evaluate(() => Reflect.get(window, '__videoPaste'))).toEqual({ text, trusted: true });
  };
}
