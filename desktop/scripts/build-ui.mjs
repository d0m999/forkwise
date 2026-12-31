import { build } from "esbuild";
import { vanillaExtractPlugin } from "@vanilla-extract/esbuild-plugin";
import { resolve, dirname, relative, join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import notices from "./licenses/editor.json" with { type: "json" };

const orca = resolve(".upstream/orca/src");
// 只适配当前锁定的上游源码。临时组件自己释放监听，原手势结束不注销组件监听。
const affine = resolve(".upstream/affine/blocksuite/affine");
const resizeController = "../framework/std/src/gfx/interactivity/resize/manager.ts";
const resizeHandles = "widgets/edgeless-selected-rect/src/resize-handles.ts";
const hotkey = [
  ["this.edgeless.bindHotKey(", "whileConnected(this, () => this.edgeless.std.event.bindHotkey("],
  ["},\n      { global: true }\n    );", "}\n    ));"],
];
const lifecycle = new Map([
  // 缩放和旋转都只接收发起手势的指针。取消沿用原生收尾，鼠标移出宿主后仍能收到抬手。
  [resizeController, [
    ...["currPt", "currentPt"].map(point => [
      "const onPointerMove = (e: PointerEvent) => {\n      const " + point + " =",
      "const onPointerMove = (e: PointerEvent) => {\n      if (e.pointerId !== event.pointerId) return;\n      const " + point + " =",
    ]),
    ...["onResizeEnd", "option.onRotateEnd"].map(end => {
      const cancel = "      this.host.removeEventListener('pointercancel', onPointerUp);\n";
      const remove = "      this.host.removeEventListener('pointermove', onPointerMove);\n" +
        "      this.host.removeEventListener('pointerup', onPointerUp);\n";
      return [
        "const onPointerUp = () => {\n" + remove + (end === "onResizeEnd" ? "" : cancel) + "\n      " + end,
        "const onPointerUp = (e: PointerEvent) => {\n      if (e.pointerId !== event.pointerId) return;\n" +
          remove + cancel + "\n      " + end,
      ];
    }),
    ...["", ", false"].map(flag => {
      const up = "this.host.addEventListener('pointerup', onPointerUp" + flag + ");";
      return [up, up + (flag ? "" : "\n    this.host.addEventListener('pointercancel', onPointerUp);") +
        "\n    if (event.pointerType === 'mouse') this.host.setPointerCapture(event.pointerId);"];
    }),
  ]],
  // Chromium 会调整触摸落点。让可旋转角上的两个子柄都参与命中，避免旋转被分派为缩放。
  // click 只标识候选，不消费事件。手势仍由父柄原有的 pointerdown 处理。
  [resizeHandles, [
    ["function ResizeHandleRenderer(", "const touchHandleTarget = { passive: true, handleEvent() {} };\n\nfunction ResizeHandleRenderer("],
    ['class="rotate"', 'class="rotate" @click=${touchHandleTarget}'],
    ['class="resize transparent-handle"', 'class="resize transparent-handle" @click=${rotationTpl === nothing ? nothing : touchHandleTarget}'],
  ]],
  // 退出时复用原生图形排版，忽略可能已移到别处的光标，也不重新选中图形。
  ["gfx/shape/src/text/edgeless-shape-text-editor.ts", [
    ["private _updateElementWH() {", "private _updateElementWH(finishing = false) {"],
    ["const nativeRangeRect = this.inlineEditor", "const nativeRangeRect = finishing ? null : this.inlineEditor"],
    // 固定宽只按内容的布局高度加内边距增高，避免整数 offsetHeight 和屏幕缩放改写手调框。
    ["const containerHeight = Math.max(",
      "const containerHeight = finishing && !autoWidth ? Math.max(this.element.h, editorContentHeight) : Math.max("],
    ["this.selection.set({\n      elements: [this.element.id],\n      editing: true,",
      "if (!finishing) this.selection.set({\n      elements: [this.element.id],\n      editing: true,"],
  ]],
  ["components/src/tooltip/tooltip.ts", [
    // 工作台只接管已登记的普通提示。首轮就绘出上游三角形，让定位器量到实际边框。
    ["let arrowStyles: StyleInfo = {};", `const project = canvasTooltip(this);
        let arrowStyles: StyleInfo = project && this.arrow ? { left: '0px', ...triangleMap.top } : {};`],
    ["computePosition: portalRoot => ({", `computePosition: portalRoot => project ? {
            referenceElement: this.parentElement!,
            projectTooltip: controller => project(this, portalRoot, controller),
            autoUpdate: true,
          } : ({`],
    // 已缓存的提示每次挂载会新建 HoverController。让旧控制器先退订，再移出 Lit 集合。
    ["  getPortal() {", `  override disconnectedCallback() {
    super.disconnectedCallback();
    this.removeController(this._hoverController);
  }

  getPortal() {`],
  ]],
  ["components/src/portal/helper.ts", [
    // 仍由上游 autoUpdate 跟随滚动、尺寸和卸载。两条定位路径互斥。
    ["const update = () => {", "const projectTooltip = options.projectTooltip?.(abortController);\n  const update = () => {"],
    ["computePosition(referenceElement, portalRoot, {",
      "if (projectTooltip) return projectTooltip();\n    computePosition(referenceElement, portalRoot, {"],
  ]],
  ["gfx/connector/src/components/connector-handle.ts", [
    ["viewport.viewportUpdated.subscribe(() => {", "whileConnected(this, () => { const sub = viewport.viewportUpdated.subscribe(() => {"],
    ["});\n\n    this._bindEvent();", "}); return () => sub.unsubscribe(); });\n\n    this._bindEvent();"],
  ]],
  ["widgets/edgeless-selected-rect/src/edgeless-auto-complete.ts", [
    [`this.edgeless.handleEvent('dragStart', () => {
      this._isMoving = true;
    });
    this.edgeless.handleEvent('dragEnd', () => {
      this._isMoving = false;
    });`, `for (const name of ['dragStart', 'dragEnd']) {
      whileConnected(this, () => edgeless.std.event.add(name, () => {
        this._isMoving = name === 'dragStart';
      }, { blockId: edgeless.blockId }));
    }`],
  ]],
  ["gfx/shape/src/draggable/shape-draggable.ts", hotkey],
  ["gfx/mindmap/src/toolbar/mindmap-tool-button.ts", hotkey],
  ["gfx/mindmap/src/toolbar/mindmap-menu.ts", [
    ...hotkey,
    ["icon: mindmapMenuMediaIcon,", "icon: menuIcon(mindmapMenuMediaIcon),"],
    ["icon: textIcon,", "icon: menuIcon(textIcon),"],
    ["return getMindMaps(this.theme);", "return getMindMaps(this.theme).map(item => ({ ...item, icon: menuIcon(item.icon) }));"],
  ]],
  // 专注模式可能卸载笔按钮，退场动画不会再结束。仅交还挂在这个按钮上的笔菜单。
  ["gfx/brush/src/toolbar/components/pen/pen-tool-button.ts", [
    ["  override firstUpdated() {", `  override disconnectedCallback() {
    super.disconnectedCallback();
    const popper = this.toolbar?.activePopper;
    if (popper?.element.localName === 'edgeless-pen-menu' && popper.element.getRootNode() === this.shadowRoot) {
      this.toolbar.activePopper = null;
      if (this.popper === popper) this.popper = null;
    }
  }

  override firstUpdated() {`],
  ]],
  // 笔菜单退场时按钮可能已清空，工具栏也可能已打开另一菜单。只释放仍指向本次弹层的引用。
  ["widgets/edgeless-toolbar/src/mixins/tool.mixin.ts", [
    ["this.popper = createPopper(args[0], args[1], {", "const popper = createPopper(args[0], args[1], {"],
    ["args[2]?.onDispose?.();\n          this.popper = null;", `args[2]?.onDispose?.();
          const pen = args[0] === 'edgeless-pen-menu';
          if (!pen || this.popper === popper) this.popper = null;
          if (pen && this.toolbar.activePopper === popper) this.toolbar.activePopper = null;`],
    ["this.toolbar.activePopper = this.popper;", "this.popper = popper;\n      this.toolbar.activePopper = popper;"],
  ]],
  ["widgets/edgeless-toolbar/src/edgeless-toolbar.ts", [
    [`this._seniorTools
          .slice(
            this.scrollSeniorToolIndex,
            this.scrollSeniorToolIndex + this.scrollSeniorToolSize
          )
          .map(
            tool => html\`<div class="senior-tool-item">\${tool.content}</div>\`
          )`, "seniorPage(this, this._seniorTools)"],
  ]],
]);
const result = await build({
  entryPoints: ["src/renderer.tsx"], nodePaths: [resolve("node_modules")], bundle: true, metafile: true, minify: true,
  banner: { js: notices.banner },
  outfile: process.argv[2], target: "es2022", jsx: "automatic",
  tsconfigRaw: { compilerOptions: { useDefineForClassFields: false } },
  alias: {
    "@": join(orca, "renderer/src"),
    "@shared": join(orca, "shared"),
    "@affine/core/blocksuite/manager/store": resolve("src/store-manager.ts"),
  },
  define: { "process.env.NODE_ENV": '"production"', "import.meta.env.DEV": "false", "import.meta.hot": "false" },
  loader: { ".svg": "dataurl", ".woff2": "dataurl", ".png": "dataurl", ".wasm": "binary" },
  plugins: [{
    name: "affine-component-lifetime",
    setup(api) {
      const pending = new Set(lifecycle.keys());
      api.onLoad({ filter: /\/(affine\/(gfx|widgets|components)\/.*|framework\/std\/src\/gfx\/interactivity\/resize\/manager)\.ts$/ }, ({ path }) => {
        const file = relative(affine, path);
        const edits = lifecycle.get(file);
        if (!edits) return;
        let contents = readFileSync(path, "utf8");
        for (const [source, replacement] of edits) {
          if (!contents.includes(source) || contents.indexOf(source) !== contents.lastIndexOf(source))
            throw new Error("上游组件适配位置已变更 " + file);
          contents = contents.replace(source, replacement);
        }
        pending.delete(file);
        if (file === resizeController || file === resizeHandles || file === "gfx/shape/src/text/edgeless-shape-text-editor.ts")
          return { contents, loader: "ts" };
        const helper = JSON.stringify(resolve("src/editor-lifecycle.ts"));
        return { contents: `import { whileConnected, seniorPage, menuIcon, canvasTooltip } from ${helper};\n` + contents, loader: "ts" };
      });
      api.onEnd(result => {
        if (!result.errors.length && pending.size) throw new Error("未加载上游组件 " + [...pending].join(", "));
      });
    },
  }, {
    name: "orca-local-draft",
    setup(api) {
      api.onResolve({ filter: /.*/ }, args => {
        if (!args.importer.startsWith(orca + "/")) return;
        if (args.path === "zod") return { path: resolve("node_modules/orca-zod/index.js") };
        const name = args.path.startsWith("@/") ? "renderer/src/" + args.path.slice(2)
          : relative(orca, resolve(dirname(args.importer), args.path));
        if ([
          "renderer/src/store", "renderer/src/store/index", "renderer/src/i18n/i18n",
          "renderer/src/components/agent/icons/agent-type-icon",
          "renderer/src/components/native-chat/composer/editor/NativeChatFileReferencePill",
          "renderer/src/components/native-chat/drafts/native-chat-draft-attachment-staging",
          "renderer/src/lib/syntax-highlighting/syntax-highlighter",
        ].includes(name)) return { path: resolve("src/orca-local.ts") };
      });
    },
  }, vanillaExtractPlugin({ identifiers: "short" })],
});
writeFileSync(".upstream/graph.json", JSON.stringify(result.metafile));
