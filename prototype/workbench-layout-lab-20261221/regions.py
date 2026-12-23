"""Apply the layout trial to a disposable frontend copy, never to this checkout."""
import sys
from pathlib import Path

here = Path(__file__).resolve().parent
frontend = Path(sys.argv[1])
if not frontend.is_absolute() or frontend.resolve().is_relative_to(here.parents[1]):
    raise SystemExit("expected an absolute frontend path outside the checkout")
src = frontend.resolve() / "src"
main = src / "main.tsx"
css = src / "canvas-toolbar.css"
for path in (main, css, src / "regions.ts", src / "regions.css"):
    if not path.resolve().is_relative_to(frontend.resolve()) or path.is_symlink() or (path.exists() and path.stat().st_nlink != 1):
        raise SystemExit(f"expected an isolated copy: {path}")


def replace(text, before, after):
    if text.count(before) != 1:
        raise SystemExit(f"source changed: {before}")
    return text.replace(before, after)


ts = replace(main.read_text(), 'import "./canvas-toolbar.css";', '''import "./canvas-toolbar.css";
import "./regions.css";
import { measureRegions } from "./regions";''')
ts = replace(ts, 'function observeCreationDockHeight(dock: HTMLDivElement | null) {',
             '''const observeRegionDock = (dock: HTMLDivElement | null) => observeCreationDockHeight(dock, true);

function observeCreationDockHeight(dock: HTMLDivElement | null, regions = false) {''')
ts = replace(ts, "    workspace.style.setProperty('--canvas-dock-height', `${dock.offsetHeight}px`);",
             """    workspace.style.setProperty('--canvas-dock-height', `${dock.offsetHeight}px`);
    if (regions && quick) measureRegions(workspace, canvas, dock, quick, feedback);""")
ts = replace(ts, "  if (quick) observer.observe(quick, { box: 'border-box' });",
             """  if (quick) observer.observe(quick, { box: 'border-box' });
  if (regions) {
    for (const part of workspace.querySelectorAll('.topbar, .chat-divider, .canvas > .creation-tools.connector-style-panel')) {
      observer.observe(part, { box: 'border-box' });
    }
  }""")
ts = replace(ts, '  const stylingNewObject =', '''  const labRegions = !!(nav && pinned && layout.sidebar && canvasVisible && !boardVisible && showEmptyCanvas && !showingPlacement && !focusMode && !exportVisual);
  const stylingNewObject =''')
ts = replace(ts, '      data-focus-mode={focusMode || undefined}', '''      data-lab-regions={labRegions || undefined}
      data-focus-mode={focusMode || undefined}''')
ts = replace(ts, '        {(showNoProjects || showEmptyCanvas) && (', '''        {labRegions && <div className="lab-hint-region" aria-hidden="true" />}
        {(showNoProjects || showEmptyCanvas) && (''')
ts = replace(ts, 'ref={canvasVisible ? observeCreationDockHeight : undefined}',
             'ref={canvasVisible ? (labRegions ? observeRegionDock : observeCreationDockHeight) : undefined}')

# Remove the three empty-canvas + chat blocks. Preserve single-canvas and selection rules.
old = css.read_text()
start = old.index('  .workspace[data-agent-chat-open][data-compact-navigation]:has(> .project-nav:not([aria-modal])')
if not old[start:].rstrip().endswith('  }\n}'):
    raise SystemExit('unexpected end of canvas-toolbar.css')
new = old[:start] + '}\n'
# Both earlier groups are still needed outside this trial (e.g. selected cards).
for anchor in ('  .workspace:is([data-agent-chat-open], [data-compact-topbar]):not([data-chat-only]):has(> .project-nav .nav-heading',
               '  .workspace:not([data-chat-only]):has(> .project-nav:not([aria-modal]) .nav-heading [aria-pressed=true]):has(.canvas:not([inert], .with-editor) .canvas-quick-tools)'):
    new = replace(new, anchor, anchor.replace('.workspace:', '.workspace:where(:not([data-lab-regions])):'))
for name in ('regions.css', 'regions.ts'):
    (src / name).write_bytes((here / name).read_bytes())
css.write_text(new)
main.write_text(ts)
print(f"regions: removed {len(old.splitlines()) - len(new.splitlines())} CSS lines, bypassed 2 shared groups in scoped state")
