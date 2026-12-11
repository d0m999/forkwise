import { expect, test } from "./writing-board-fixture";

test("平移与缩放复用笔迹路径，缩放后点击区仍按屏幕像素计算", async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: "stroke.create", expected: null,
    payload: { id: "viewport-stroke", content: { penKind: "pen", path: [{ x: 1, y: 2 }, { x: 37, y: 13 }, { x: 41, y: 23 }],
      color: "#123456", width: 2, opacity: 1 }, pose: { x: 100, y: 120, width: 42, height: 24 } } });
  await page.reload();
  const hit = page.getByRole("img", { name: "普通笔笔迹" }).locator("path[aria-hidden]");
  await expect(hit).toHaveAttribute("d", "M1 2 L37 13 L41 23");
  // Count actual SVG path construction for this fixture, including work that
  // produces an identical attribute and therefore causes no DOM mutation.
  const count = await page.evaluateHandle(() => {
    const original = Array.prototype.join;
    const result = { builds: 0 };
    Array.prototype.join = function (separator?: string) {
      if (this.length === 3 && this[0] === "M1 2" && separator === " ") result.builds++;
      return original.call(this, separator);
    };
    return result;
  });
  const viewport = page.locator(".react-flow__viewport");
  const before = await viewport.getAttribute("style");
  const pane = await page.locator(".react-flow__pane").boundingBox();
  const x = pane!.x + pane!.width * 0.7, y = pane!.y + pane!.height * 0.5;
  await page.mouse.move(x, y);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(x - 60, y + 20, { steps: 6 });
  await page.mouse.up({ button: "middle" });
  await expect(viewport).not.toHaveAttribute("style", before!);
  const initialHit = Number(await hit.getAttribute("stroke-width"));
  await page.getByRole("button", { name: "放大", exact: true }).click();
  await expect.poll(async () => Number(await hit.getAttribute("stroke-width"))).toBeLessThan(initialHit);
  expect(await count.evaluate(value => value.builds)).toBe(0);
});
