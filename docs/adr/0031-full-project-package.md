# 完整项目包导出

状态：工程采纳；Issue #46。本文件只登记生产实现的格式、包内布局与验证入口；产品措辞以设计访谈为准。`forkwise-project` v1（`backend/src/contracts/assets.ts` 的 `ArchiveSchema`）不因本模型放宽或收紧。ADR 0015 的 tar + age 加密归档仍属 #41，本格式不涉及加密、云端或同步。

## 为什么是 v2

v1 用 `.strict()` 描述既有研究归档，把画布字段塞进 v1 会让旧归档被拒或新字段被丢。v2 另立版本，把 v1 研究归档原样放在 `research` 下；没有旧研究行时为 `null`。开放工作台库与 `research.sqlite` 隔离，画布入口因此写 `research: null`，v1 对象由 `Mapping.fullPackage` 的调用方参数放入。验证器不把 `research` 送进 `ArchiveSchema.parse`。

## 容器

无压缩 ZIP（STORE），不新增 npm 依赖。`forkwise-project.json` 是清单，其余条目是资源字节。

## 清单

顶层包含 `format`（固定 `forkwise-project`）、`schemaVersion`（固定 2）、`exportedAt`、`projectId`、`revision`、`research`（v1 对象或 `null`）和 `extensions`（对象，可以为空）。`extensions.forkwiseOrganize` 可选，按 `[{ projectId, tasks }]` 保存 AI 整理任务快照，隔离导入与重导出保留原项目号、旧输入版本和任务记录。归档不恢复为可执行的整理任务。

`mapping`：

| 键 | 内容 |
| --- | --- |
| `project` | `id`、`name`、`versionId`、`revision` |
| `cards` / `texts` / `shapes` / `strokes` / `images` / `videos` / `connectors` / `frames` / `groups` / `containment` / `attachments` / `tags` | 当前行原文解析后的对象 |
| `assets` | `mapping_assets` 行原文，含 base64 字节 |
| `versions` | `domain`、`id`、`versionId`、`value` |
| `history` | 撤销栈原文，去掉 `SECRET_KEYS` 键 |
| `changes` | 每条回执的 `revision` 与脱敏后的 `receipt` |
| `archive` | 导入项目带出的旧历史归档（`history`、`changes`）；普通项目为 `null` |
| `editTimes` | `cardId`、`editedAt`；按变更回执与导入时沿用的时间算出的原编辑时间 |
| `membership` | 由 `containment` 算出的分区成员（帧按 `id`，组按 `itemId`） |
| `stack` | 卡片、文本、图形、笔迹、图片和视频按 `item.createdOrder` 叠放 |
| `stored` | 上述十二个集合与 `versions` 的 `json` 原文，与解析值逐条对应 |

查询顺序固定：带 `mapping_*_ids` 的结构按其 `rowid`，其余按自身 `rowid`，标签按 `id`。`stack` 以 `createdOrder`、`kind`、`id` 依次排序。`assets` 同时保留 base64 与 `resources/` 字节，是为了既满足「原件按原结构保留」又满足「资源可随包实际读取」，代价是媒体字节在包内出现两次。

## 资源与脱敏

`resources[]` 只有 `id`、`mime`、`sha256`、`path`；字节条目名与 `path` 相同，形如 `resources/<四位序号>-<sha256>`，序号按资源 `id` 排序后从 0 起。研究原件以 `research:<file.id>` 作为资源 id，文件名不参与路径。

会话与凭证类键（`SECRET_KEYS`，`backend/src/mapping/secret-keys.ts`）不进包：导出脱敏与包级校验共用同一份键集。未知块、未知键留在解析对象与 `stored` 原文里，导出不经 `.strict()`。

## 入口

`GET /api/mapping/projects/:id/export.package?revision=N`。`revision` 可选；与当前已保存版本不一致返回 409 `EXPORT_REVISION_CHANGED`，不生成包。响应 `application/zip`，文件名 `<项目名>-r<revision>.zip`。导出只读，不迁移、不删除、不推进 revision。

界面入口是导出菜单最后一项「下载完整项目包（ZIP）」，与摘要、图像共用菜单的焦点、Esc 与方向键行为。

## 验证

`npx --no-install --prefix backend tsx scripts/verify-package.ts <path>`。缺路径退出码 2，有失败退出码 1，通过为 0；每行失败是 `代码 路径 expected=… actual=…`。

检查项：容器与清单形状、`format` / `schemaVersion`、`mapping.project` 与顶层身份一致、十二个集合与 `versions` 的 `stored` 逐条对应、`membership` 与 `stack` 重算一致、资源字段与 `id` 唯一、路径形状与 `sha256` 后缀绑定、文件存在与哈希、`assetId` / `requiredAssetIds` / 连线端点 / 容器成员与父级 / 附着目标的引用闭合、文字/形状/笔迹/图片/视频 `content` 的已知字段、归属链无环、`archive` / `editTimes` 的形状、`research` 的 v1 形状与项目 ID、`SECRET_KEYS` 扫描、跨项目 ID 扫描。#47 起跨项目检查收窄为顶层 `projectId`、`mapping.project.id`、`research.project.id` 与变更回执 `projectId`；历史归档和未知内容里的旧项目号按原文保留，见 [ADR 0032](0032-isolated-package-import.md)。

视频的两份当前集合 `mapping.videos` 和 `mapping.stored.videos` 必须成对存在。真正早于视频支持的 v2 项目包可以同时省略两键，前提是版本、撤销与重做记录、当前变更回执和叠放顺序也没有视频记录。只缺一键、类型不符或省略了有视频记录的集合，校验拒绝。当前每个视频的内容和摆放必须与其 `video`、`pose` 版本一致。隔离导入重分配视频内容 ID，保留摆放 ID 和版本 ID，导入后的可执行历史从空栈开始，遵循 [ADR 0032](0032-isolated-package-import.md)。

`extensions.forkwiseOrganize` 存在时检查归档分组、任务、输入、输出、尝试历史和用量的已知字段。验证、导入预览与提交共用此检查，形状错误返回 `ORGANIZE_ARCHIVE_FIELD` 和对应字段路径。允许历史结果中的空候选和空缺口，归档内的额外键及未知扩展均原样保留。

验证器不复用导出器的派生实现，也不依赖服务端与数据库。验证器与导出器、导入器共用的只有三类基础设施：`SECRET_KEYS`（与导出器共用，避免脱敏键集两处漂移后校验静默放行）、`zip-store` 的 ZIP 编解码（导出用 `writeZip`，验证用 `readZip`）、`isRecord`（验证器导出、供 `package-import.ts` 复用的记录判定）。内容契约的导入检查 schema（`TextContentImportCheck` 等）与写入侧的 `*ContentSchema` 在同一模块里共用字段定义，导入检查本身只被验证器消费：它让预览与提交按同一份字段形状判断，避免写入契约与校验形状两处漂移；画布投影不读这些 schema，但导入前按同一形状校验，保证投影拿到的 `content` 至少具备它读取的字段。这些 schema 只描述形状、不引入数据库或服务端依赖（见 [ADR 0032](0032-isolated-package-import.md) 的「2026-11-18 审查修复」节）。

## 未纳入

#47 的导入与跨版本迁移不在本模型内；隔离导入的命令、身份映射与归档表见 [ADR 0032](0032-isolated-package-import.md)。研究归档入口尚未实现：产品导出只写 `research: null`，把 `research.sqlite` 的 v1 对象接进入口需要另立票，在此之前 AC1 的「旧研究记录按原结构保留」只能由调用方参数路径满足。后交付新类型由该功能在完成前同时扩展格式与验证器（`extensions` 预留）。是否在清单里去掉 `assets.base64` 让媒体只出现一次，留作待决定项：去掉会缩小包体，但清单不再自足，读取原件必须解 ZIP。
