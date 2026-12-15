import { expect, it } from 'vitest';
import { initialAppearance, type WorkspaceAppearance } from '../../backend/src/mapping/workspace-appearance';
import { changeDefaults, creationStyles, restoreStyle } from './creation-styles';

it('默认连线仅同步变化的属性，整套恢复只写最近连线', () => {
  const blue = { ...creationStyles(initialAppearance, true).connector.style, width: 2, color: '#0000ff' };
  const red = { ...blue, width: 8, dash: 'dashed', color: '#ff0000', opacity: 0, startMarker: 'dot', endMarker: 'diamond' } as const;
  const value = { ...initialAppearance, defaultConnector: { path: 'straight', style: blue },
    recentConnector: { path: 'curve', style: red } } as const;
  const green = { ...blue, color: '#00ff00' };
  const next = changeDefaults(value, { recentConnector: { path: 'straight', style: green } });
  expect(next).toEqual({ defaultConnector: { path: 'straight', style: green },
    recentConnector: { path: 'curve', style: { ...red, color: green.color } } });
  expect(restoreStyle({ ...value, ...next }, 'connector')).toEqual({ recentConnector: next.defaultConnector });
  expect(changeDefaults(value, { recentConnector: value.defaultConnector }).recentConnector).toEqual(value.recentConnector);
  expect(changeDefaults(value, { recentConnector: { path: 'elbow', style: { ...blue, startMarker: 'triangle' } } }).recentConnector)
    .toEqual({ path: 'elbow', style: { ...red, startMarker: 'triangle' } });
});

it('清空默认填充同时移除最近填充，保留画布的零透明度和轮廓', () => {
  const shape = creationStyles(initialAppearance, true).shape;
  const recent = { ...shape, stroke: '#ff0000', opacity: 0 };
  const value = { ...initialAppearance, defaultShape: { ...shape, fill: '#123456' }, recentShape: { ...recent, fill: '#abcdef' } };
  const next = changeDefaults(value, { recentShape: shape });
  expect(next.recentShape).toStrictEqual(recent);
  expect(restoreStyle({ ...value, ...next }, 'shape')).toEqual({ recentShape: shape });
});

it('只有最近笔样式的旧偏好沿用初始默认，两支笔独立修改与恢复', () => {
  const defaults = creationStyles(initialAppearance, true);
  const value: WorkspaceAppearance = { ...initialAppearance, recentPen: { ...defaults.pen, width: 8 },
    recentHighlighter: { ...defaults.highlighter, color: '#ff0000' } };
  expect(restoreStyle(value, 'pen')).toEqual({ recentPen: defaults.pen });
  expect(restoreStyle(value, 'highlighter')).toEqual({ recentHighlighter: defaults.highlighter });
  const pen = { ...defaults.pen, opacity: 0 };
  expect(changeDefaults(value, { recentPen: pen })).toEqual({ defaultPen: pen, recentPen: { ...pen, width: 8 } });
  const highlighter = { ...defaults.highlighter, width: 4 };
  expect(changeDefaults(value, { recentHighlighter: highlighter })).toEqual({
    defaultHighlighter: highlighter, recentHighlighter: { ...highlighter, color: '#ff0000' },
  });
});
