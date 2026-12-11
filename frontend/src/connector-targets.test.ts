import { expect, test } from 'vitest';
import { indexConnectorTargets } from './connector-targets';

test('同一 ID 的对象、组合、分区及各条边分别解析，兼容未标类型的旧端点', () => {
  const itemId = 'chart:1';
  const base = { itemId, side: 'left' as const, label: '左' };
  const { resolve } = indexConnectorTargets([
    { ...base, point: { x: 1, y: 2 } },
    { ...base, side: 'right', point: { x: 3, y: 4 } },
    { ...base, targetKind: 'group', point: { x: 5, y: 6 } },
    { ...base, targetKind: 'frame', point: { x: 7, y: 8 } },
  ]);
  const left = { kind: 'bound' as const, itemId, side: 'left' as const };
  expect(resolve(left)).toEqual({ x: 1, y: 2 });
  expect(resolve({ ...left, targetKind: 'item' })).toEqual({ x: 1, y: 2 });
  expect(resolve({ ...left, side: 'right' })).toEqual({ x: 3, y: 4 });
  expect(resolve({ ...left, targetKind: 'group' })).toEqual({ x: 5, y: 6 });
  expect(resolve({ ...left, targetKind: 'frame' })).toEqual({ x: 7, y: 8 });
  expect(resolve({ ...left, side: 'top' })).toBeNull();
  expect(resolve({ ...left, itemId: 'missing' })).toBeNull();
  expect(resolve({ kind: 'free', point: { x: -12.5, y: 307.25 } })).toEqual({ x: -12.5, y: 307.25 });
});
