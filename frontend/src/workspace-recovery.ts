// Capture the document's batch once. Another tab may change localStorage
// while this page still owns an edit, a pending request or a late response.
export const workspaceMarker = typeof document === 'undefined' ? null
  : document.querySelector<HTMLMetaElement>('meta[name="workspace-generation"]');

export function recoveryScope(generation?: string | null) {
  return generation ? 'workspace-recovery:' + generation + ':' : '';
}

export const recoveryPrefix = recoveryScope(workspaceMarker?.content);
