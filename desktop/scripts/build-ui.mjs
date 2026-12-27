import { build } from "esbuild";
import { vanillaExtractPlugin } from "@vanilla-extract/esbuild-plugin";
import { resolve, dirname, relative, join } from "node:path";
import { writeFileSync } from "node:fs";
import notices from "./licenses/editor.json" with { type: "json" };

const orca = resolve(".upstream/orca/src");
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
