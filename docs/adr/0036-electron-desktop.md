# ADR 0036 见岔采用 Electron、React 和 TypeScript 构建独立桌面应用

2026-12-24 已确认。依据为[设计访谈 D583](../design-interview.md#d583-见岔采用-electron--react--typescript-独立桌面应用)。

## 决定与理由

用户直接启动见岔（Forkwise），在应用窗口内完成研究。Electron 提供桌面窗口与运行环境，工作台界面采用 React 和 TypeScript。这一组合便于复用现有前端代码以及 AFFiNE、Orca 等项目中许可允许的组件和实现。引入第三方代码时按实际文件、包和资源保留所需的版权与许可声明。

## 影响范围

- 取代 D29、[ADR 0011](0011-frontend-stack-and-canvas-engine.md) 和 [ADR 0015](0015-deployment-backup-and-retention.md) 中以本机浏览器为主要入口的安排。本机运行、项目隔离、访问控制和备份要求继续适用。
- [ADR 0035](0035-workbench-frontend-layers.md) 的布局、工具、浮层与输入职责继续适用。桌面运行环境的选择不决定画布和写字板由哪个编辑器实现。
- 画布复用范围见后续 [ADR 0037](0037-affine-edgeless-canvas.md)。桌面进程与本机服务的连接方式、具体依赖版本和旧入口退役安排仍待确定。现有数据、统一历史和 Agent 读写规则不变。

## 开发路线

2026-12-25，依据[设计访谈 D612](../design-interview.md#d612-桌面版采用同仓独立开发)，桌面版在原仓库使用独立分支和 worktree。独立的 Electron 前端可以单独构建，同时沿用见岔的后端、权限规则和测试。这样能保留同一份项目历史，也能让旧 Web 工作台继续运行，供迁移时对照。

旧 Web 工作台冻结功能开发。桌面端按功能选用旧前端代码和回归用例，保留有效的行为要求。工具位置等与新设计冲突的部分按 [ADR 0037](0037-affine-edgeless-canvas.md) 处理。桌面版采用 [ADR 0043](0043-desktop-data-architecture.md) 的 C1 增强版数据架构，正式接入和迁移仍待验收。
