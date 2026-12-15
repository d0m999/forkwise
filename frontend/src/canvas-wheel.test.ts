import { expect, it } from 'vitest';
import { shouldPan } from './canvas-wheel';

const slide = { ctrlKey: false, deltaMode: 0, deltaX: 0, deltaY: 12 };
const tick = { ...slide, deltaY: -100 };

it('自动模式逐次识别双指滑动与滚轮，不记住上次结果', () => {
  expect(shouldPan(undefined, tick)).toBe(false);
  expect(shouldPan('auto', slide)).toBe(true);
  expect(shouldPan('auto', { ...slide, deltaY: 83 })).toBe(true);
  expect(shouldPan('auto', { ...slide, deltaY: 120 })).toBe(false);
  expect(shouldPan('auto', { ...slide, deltaX: 12, deltaY: 80 })).toBe(true);
  expect(shouldPan('auto', { ...slide, deltaY: 85, wheelDeltaY: -255 })).toBe(true);
  expect(shouldPan('auto', { ...slide, wheelDeltaY: -120 })).toBe(false);
  expect(shouldPan('auto', { ...slide, deltaMode: 1 })).toBe(false);
  expect(shouldPan('auto', tick)).toBe(false);
});

it('手动模式覆盖自动判断，捏合始终交给画布缩放', () => {
  expect(shouldPan('mouse', slide)).toBe(false);
  expect(shouldPan('trackpad', tick)).toBe(true);
  for (const device of ['auto', 'mouse', 'trackpad'] as const) {
    expect(shouldPan(device, { ...slide, ctrlKey: true })).toBe(false);
  }
});
