import { expect, type Locator, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The native default folder is outside the workspace database. Keep both fixtures private.
const homes = new Map<string, string>();
export function projectFixtureHome(workspace: string) {
  let home = homes.get(workspace);
  if (!home) {
    home = mkdtempSync(join(tmpdir(), "forkwise-project-home-"));
    homes.set(workspace, home);
  }
  return home;
}

export function releaseProjectFixtureHome(workspace: string) {
  const home = homes.get(workspace);
  if (home) {
    rmSync(home, { recursive: true, force: true });
    homes.delete(workspace);
  }
}

export async function createTestProject(page: Page, name = "未命名研究-" + crypto.randomUUID(),
  trigger: Locator = page.getByRole("button", { name: "新建研究", exact: true })) {
  await submitTestProject(page, name, trigger);
  const dialog = page.getByRole("dialog", { name: "创建项目" });
  await expect(page.getByRole("tab", { selected: true }).filter({ hasText: name }).or(dialog.getByRole("alert"))).toBeVisible();
}

export async function submitTestProject(page: Page, name: string,
  trigger: Locator = page.getByRole("button", { name: "新建研究", exact: true })) {
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "创建项目" });
  await dialog.getByRole("textbox", { name: "项目名称", exact: true }).fill(name);
  await dialog.getByRole("button", { name: "创建", exact: true }).click();
}
