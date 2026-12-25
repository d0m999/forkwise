# ADR 0038 桌面写字板复用 AFFiNE 的 BlockSuite Page 编辑器

2026-12-24 已确认。依据为[设计访谈 D586](../design-interview.md#d586-写字板正文直接复用-affine-的-blocksuite-page-编辑器)，适用于 [ADR 0036](0036-electron-desktop.md) 的桌面应用。

## 决定与理由

在 React 工作台的单卡正文区直接接入 AFFiNE 的 `PageEditor`。优先复用其 React 封装和 BlockSuite 的富文本、内容块、拖动手柄及格式工具栏，减少自行维护的编辑交互。与 [Edgeless 画布](0037-affine-edgeless-canvas.md) 配套使用时，按 D585 从同一张卡片的正文生成画布预览。

## 适用边界

- [ADR 0026](0026-writing-board-and-paragraph-body.md) 的原生 `contenteditable` 段落编辑器选型仅适用于原 Web 工作台。桌面端继续遵守卡片与正文块身份、未知内容保全、原卡草稿和自动保存规则。
- 见岔负责当前卡片、独立标题与标签、阅读导航、排版设置和研究操作。编辑器只展示当前卡片的正文。画布单选、写字板切卡、Codex 引用分别遵守 D154、D575 和 D582。
- 按 D283 统一处理撤销。正文编辑和画布操作按实际先后撤销，一次按键只执行一次。阅读后退与前进独立于编辑历史。
- 本次选型不改变项目存储、权限或 Agent 读写规则。具体版本、正文与 BlockSuite Store 的转换、保存和历史衔接仍需验证。接入时需核对块与图片重开后保持完整、切卡时保存不串写、中文输入和跨视图撤销符合既有规则。
