import ts from "typescript";

// 上游 monorepo 仅抽取编辑器子树。解析其实际类型，诊断范围保持在本包全部源文件。
const { config } = ts.readConfigFile("tsconfig.json", ts.sys.readFile);
const options = ts.parseJsonConfigFileContent(config, ts.sys, process.cwd());
const program = ts.createProgram(options.fileNames, options.options);
const diagnostics = [
  ...options.errors, ...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics(),
];
for (const file of options.fileNames) {
  const source = program.getSourceFile(file);
  if (!source) throw new Error(file);
  diagnostics.push(...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source));
}
if (diagnostics.length) {
  console.error(ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: file => file, getCurrentDirectory: process.cwd, getNewLine: () => "\n",
  }));
  process.exitCode = 1;
} else {
  console.log("严格类型检查通过", options.fileNames.length, "个源文件");
}
