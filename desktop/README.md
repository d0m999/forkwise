# 见岔（Forkwise）桌面工作台

S04 本机开发包。打开 `dist/Forkwise.app`，从空工作台创建研究，点击「新建卡片」再点击画布放置。按 Enter 或 Esc 结束标题编辑。双击标题可改名，双击正文文字预览或从浮栏打开「写字板」可编辑正文。选择「并排」同时查看画布和写字板。

研究、卡片、正文、随动批注、基础画笔及图片由本机工作台保存。右下角显示保存结果。保存失败时可继续输入，重试会先查回已发出的原请求。遇到版本冲突可比较两份内容并选择保留哪份。再次打开研究时如有未确认的操作，请按提示恢复。输入法正在选字或仍有未确认写入时，先处理提示再关闭窗口。

开发包只用于新建的隔离工作台和合成研究。未提供旧库迁移或工作台备份恢复。Codex 栏为独立临时草稿，切换研究或关闭窗口会丢失该栏输入，尚未接入模型发送。请勿用开发包记录真实研究。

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

每个研究使用一张 Edgeless 画布，每张卡片有独立的 Page 文档。研究命令在一次 SQLite 事务内记录业务、版本、媒体、原生 Yjs 更新、动作和回执。项目撤销最多保留最近 40 步。未确认草稿和请求由本机 IndexedDB 按工作台启用批次、研究和原卡片区分。异常退出前尚未完成保护的最后一次按键可能丢失。

正常关库时，在租约内核对受影响记录、最终全表逐行清单及主文件摘要后，服务可在 `Workspace/` 之外生成 `Workspace Verified.json`。仅当启用身份、结构版本、文件长度及完整摘要均相同且没有 WAL 或 SHM 时，重开复用已核历史并重验当前态。记录缺失、字节变化或异常退出后走完整历史核验。该记录只用于本机同文件识别。

## 隐藏验证

`npm test` 使用隔离的 HOME、临时目录和 profile。原包测试验证服务实际装载、父进程异常退出、准入中冻结服务的关停回收。观察副本先验证隐藏窗口拒写，再使用透明、不接收系统焦点与鼠标事件的窗口，通过 CDP 模拟离线、拖动、输入和粘贴，核对建卡、删除与菜单撤销、画笔、图片、草稿隔离、缩窗恢复、权限与服务重连。W3 测试调用与随包服务相同的 `workspace.cjs`，仅写临时合成研究，验证正常提交、回滚、重开、拒绝损坏或旧库和合法 WAL 恢复。日志中的「拒绝访问」和 ERR_BLOCKED_BY_CLIENT 是预期的阻断结果。隐藏验证未覆盖整机断网、真实系统输入法或前台操作。
