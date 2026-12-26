# 见岔（Forkwise）桌面工作台

S04-01 / S04-02 本机开发包。打开 `dist/Forkwise.app` 后，可拖动画布上的临时卡片，双击进入写字板，选择「并排」查看首段摘录随正文更新。点击「Codex」可编辑独立草稿。切换视图和缩放窗口会保留本次输入。

**关闭窗口后，画布、写字板和 Codex 草稿内容会丢失。** 仅供试用一张临时卡片。服务已能打开 W3 工作台，当前界面只读取服务状态，尚未连接研究读写、附件或模型发送。请勿用它记录需要保留的内容。

## 构建与启动

在 macOS arm64 的 `desktop/` 目录下，使用 Node 24.4.1、npm 11.5.2、Python 3、curl 和系统 tar。Node 安装根目录须含对应的 LICENSE。另备 Node 22.15.1 用于前端依赖与 UI 构建，可用 `UI_NODE` 指定路径。

```sh
export UI_NODE=/usr/local/bin/node
"$UI_NODE" "$(command -v npm)" ci --ignore-scripts
npm run build
npm test
npm start
```

安装时用 Node 22 满足 `@blocksuite/icons` 的版本要求，npm 会提示根包要求 Node 24.4.1。构建命令在 Node 24 下检查版本、同步前端源码、执行本包严格类型检查并替换 `dist/Forkwise.app`。开发包未做发布签名或公证。

首次构建会下载 Electron 45.8.0、age 1.4.0 和锁定提交的 AFFiNE、Orca 源码包，校验 SHA-256。每次构建会复核上游源码缓存的内容摘要。若已安装 npm 依赖，设置以下环境变量可离线重建。

| 变量 | 路径 |
| --- | --- |
| `ELECTRON_ARCHIVE` | `electron-v45.8.0-darwin-arm64.zip` |
| `AGE_ARCHIVE` | `age-v1.4.0-darwin-arm64.tar.gz` |
| `EDITOR_ARCHIVES` | 含 `affine.tgz` 和 `orca.tgz` 的目录 |

工作台使用 AFFiNE Edgeless、Page 和 Orca NativeChatPromptEditor。Electron 主进程启动随包 Node 24.4.1（ABI 137），由其加载 better-sqlite3 13.0.3 和 @napi-rs/canvas 1.0.10。服务启动前检查绘图、age 和 age-keygen 版本，打开主库后通过 @hono/node-server 1.19.17 处理本机连接。版本、来源、许可证和主题源码见包内 `Contents/Resources/app/licenses/` 及 `sources.json`。

## 工作台数据

新工作台在 Electron 的 `userData` 下创建私有 `Workspace/` 目录，主文件为 `workspace.sqlite`。只有本次新建的空库会建表。现有文件须匹配启用记录和完整 W3 结构，通过外键、回执、版本、原生链和当前卡片核对后才允许写入。准入使用单写租约和 `Workspace Admission/` 中的私有副本，避免 SQLite 在被拒绝的目录中改写 WAL 旁文件。异常退出后重开会回收遗留检查文件。遇到旧库、结构损坏或其他实例占用，服务会拒绝打开。请保留原始文件，关闭其他实例后再点击「重新连接」。

当前只在服务端提供研究与单卡的事务存储，支持不可变正文及画布项版本、历史配方、原生 Yjs 更新和回执。未提供迁移旧库、用户操作保存、跨卡命令或备份恢复入口。

## 隐藏验证

`npm test` 使用隔离的 HOME、临时目录和 profile。原包测试验证服务实际装载、父进程异常退出、准入中冻结服务的关停回收。观察副本模拟 Chromium 离线、焦点、拖动与键盘输入，核对卡面回显、草稿隔离、缩窗恢复、权限与服务重连。W3 测试调用与随包服务相同的 `workspace.cjs`，仅写临时合成研究，验证正常提交、回滚、重开、拒绝损坏或旧库和合法 WAL 恢复。日志中的「拒绝访问」和 ERR_BLOCKED_BY_CLIENT 是预期的阻断结果。隐藏验证未覆盖整机断网、真实系统输入法或前台操作。
