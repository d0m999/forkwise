import { expect, type Page } from '@playwright/test';

async function blankPoint(page: Page) {
  const pane = page.locator('.react-flow__pane');
  const point = await pane.evaluate(element => {
    const box = element.getBoundingClientRect();
    const top = document.querySelector('.topbar')!.getBoundingClientRect().bottom;
    for (let y = Math.max(0, top - box.top) + 20; y < box.height; y += 40) {
      for (let x = 20; x < box.width; x += 40) {
        if (document.elementFromPoint(box.left + x, box.top + y) === element) {
          return { position: { x, y }, left: box.left + x, top: box.top + y };
        }
      }
    }
    throw new Error('当前画布没有可点击的空白位置');
  });
  return { pane, ...point };
}

// 只用于清空选择或让画布获焦。落点有业务含义的操作仍使用明确坐标。
export async function clickBlankCanvas(page: Page, modifiers: 'Shift'[] = []) {
  const { pane, position } = await blankPoint(page);
  await pane.click({ position, modifiers });
}

// 将位于悬浮导航下的对象移入可操作区，保留原始世界坐标和像素比例。
export async function panBelowTopbar(page: Page) {
  const { left, top } = await blankPoint(page);
  const dy = await page.locator('.topbar').evaluate(el => el.getBoundingClientRect().height);
  const transform = () => page.locator('.react-flow__viewport').evaluate(el => {
    const matrix = new DOMMatrix(getComputedStyle(el).transform);
    return { x: matrix.e, y: matrix.f, zoom: matrix.a };
  });
  const before = await transform();
  await page.mouse.move(left, top);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(left, top + dy, { steps: 4 });
  await page.mouse.up({ button: 'middle' });
  await expect.poll(transform).toEqual({ ...before, y: before.y + dy });
}
