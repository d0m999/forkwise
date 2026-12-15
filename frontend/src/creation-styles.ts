import { DEFAULT_CONNECTOR_STYLE } from '../../backend/src/mapping/connector-contracts';
import type { WorkspaceAppearance } from '../../backend/src/mapping/workspace-appearance';
import type { ConnectorDefaults } from './connector-create';
import { initialPenStyles } from './stroke-draw';

const initialConnector: ConnectorDefaults = { path: 'straight', style: DEFAULT_CONNECTOR_STYLE };
const initialShape: NonNullable<WorkspaceAppearance['recentShape']> = { stroke: '#cbd5e1', strokeWidth: 1, opacity: 1 };

export function creationStyles(value: Partial<WorkspaceAppearance>, defaults: boolean) {
  return {
    connector: (defaults ? value.defaultConnector : value.recentConnector) ?? initialConnector,
    shape: (defaults ? value.defaultShape : value.recentShape) ?? initialShape,
    pen: (defaults ? value.defaultPen : value.recentPen) ?? initialPenStyles.pen,
    highlighter: (defaults ? value.defaultHighlighter : value.recentHighlighter) ?? initialPenStyles.highlighter,
  };
}

export type StyleTool = keyof ReturnType<typeof creationStyles>;

export function restoreStyle(value: Partial<WorkspaceAppearance>, tool: StyleTool) {
  const defaults = creationStyles(value, true);
  switch (tool) {
    case 'connector': return { recentConnector: defaults.connector };
    case 'shape': return { recentShape: defaults.shape };
    case 'pen': return { recentPen: defaults.pen };
    case 'highlighter': return { recentHighlighter: defaults.highlighter };
  }
}

// 控件给出完整快照。只把本次实际变化的字段带到画布，清除填充也算变化。
function syncChanges<T extends object>(recent: T, before: T, next: T) {
  const result = { ...recent };
  for (const key in { ...before, ...next }) {
    if (before[key] === next[key]) continue;
    if (next[key] === undefined) delete result[key];
    else result[key] = next[key];
  }
  return result;
}

export type StyleChange = ReturnType<typeof restoreStyle>;

export function changeDefaults(value: WorkspaceAppearance, next: StyleChange): Partial<WorkspaceAppearance> {
  const defaults = creationStyles(value, true);
  const recent = creationStyles(value, false);
  if (next.recentConnector) {
    const { path, style } = next.recentConnector;
    return { defaultConnector: next.recentConnector, recentConnector: {
      path: defaults.connector.path === path ? recent.connector.path : path,
      style: syncChanges(recent.connector.style, defaults.connector.style, style),
    } };
  }
  if (next.recentShape) return { defaultShape: next.recentShape,
    recentShape: syncChanges(recent.shape, defaults.shape, next.recentShape) };
  if (next.recentPen) return { defaultPen: next.recentPen,
    recentPen: syncChanges(recent.pen, defaults.pen, next.recentPen) };
  return { defaultHighlighter: next.recentHighlighter,
    recentHighlighter: syncChanges(recent.highlighter, defaults.highlighter, next.recentHighlighter) };
}
