import type { Page } from '@playwright/test';
import type { Workspace } from './writing-board-fixture';

export async function populateNavigation(page: Page, workspace: Workspace) {
  for (let i = 0; i < 11; i++) {
    await workspace.execute(page, {
      commandId: crypto.randomUUID(),
      projectId: crypto.randomUUID(),
      type: 'project.create',
      expected: null,
      payload: { name: 'Research and investments · 研究 ' + i, workspaceDirectory: { mode: 'default' } },
    });
  }
}
