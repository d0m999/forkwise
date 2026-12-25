# ADR 0037 新桌面画布整体复用 AFFiNE Edgeless

2026-12-24 已确认。依据为[设计访谈 D584](../design-interview.md#d584-新桌面画布整体沿用-affine-edgeless)，适用于 [ADR 0036](0036-electron-desktop.md) 的独立桌面应用。

## 决定

新桌面工作台选用 AFFiNE 的 BlockSuite Edgeless 作为画布引擎，整体复用其界面和通用交互。工具栏、菜单、选区浮栏与编辑器一起接入，再针对见岔的功能范围做适配。这样可以直接使用上游已有的绘图、选择、视口和工具组织代码，减少自行维护的通用交互。

## 适用边界

- 本决定取代 [ADR 0011](0011-frontend-stack-and-canvas-engine.md) 中 React Flow 作为新桌面画布引擎的安排。现有 Web 实现和历史验收记录仍按原版本解释。
- [ADR 0035](0035-workbench-frontend-layers.md) 的工作台分栏、浮层焦点、输入归属与保存交接约束继续适用。桌面画布内部的通用工具布局以 D584 为准。涉及见岔特有的并排操作，仍须核对画布、写字板和 Codex 之间的空间与焦点。
- [D585](../design-interview.md#d585-桌面画布采用文档引用卡片) 确认普通卡片采用文档引用卡片交互。优先复用 AFFiNE 的文档引用卡片视图与浮栏，画布预览和写字板正文指向同一张见岔卡片。
- 本决定的复用范围限于画布。写字板正文选型见 [ADR 0038](0038-affine-page-editor.md)。卡片数据与项目历史按 [ADR 0043](0043-desktop-data-architecture.md) 统一提交。具体上游版本、打包方式与接入验证另行确定。项目隔离、卡片身份、统一撤销和 Agent 读写规则不变。
