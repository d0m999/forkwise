# 开放工作台：本机第一张卡

本入口使用 ADR0011 已选择的 React Flow。现阶段支持项目创建、重命名、切换，以及普通卡片独立标题、简单正文和位置的 SQLite 自动保存。正文与位置可同时保存，互不覆盖。旧研究入口、原型及其数据库保持原样；不自动导入旧项目。本阶段提供最小拖动持久化，以及具明确项目编辑委托的调用者共用的 Mapping 写入口。完整摆放、吸附与多选（#8）、完整恢复（#5）和完整 Agent 产品交互（#38）仍待后续实施；不提供富文本或资料迁移。

## 安装与启动

需要 Node.js >=22.22.2。在仓库根目录安装锁定依赖：

```sh
npm --prefix frontend ci
npm --prefix backend ci
npm --prefix backend run build:workspace
```

选择一个新的绝对路径作为数据目录，再启动：

```sh
FORKWISE_DATA_DIR="$HOME/Library/Application Support/Forkwise/Open Workspace" npm --prefix backend run start:workspace
```

启动后，使用当前本机账户读取该目录的 `local-access.json`，在本机浏览器打开其中的 `url`。该文件仅本人可读（0600），数据目录仅本人可访问（0700）；启动不会自动放宽或更改已有权限。URL 中的临时凭证通过片段传给页面，换取 HttpOnly 会话后立即从地址栏清除；启动日志不打印凭证。直接访问裸地址不会获得项目访问权。关闭进程后，以**相同目录**启动即可重开。端口占用时显式设置 `FORKWISE_PORT`。本入口要求独立目录，拒绝旧资料目录、未知格式、符号链接、多硬链接文件及缺失主库的残留 WAL/SHM；没有自动搬运、覆盖或修复原件操作。

旧 `npm --prefix backend start` / 8787 入口没有改变。不要用旧启动命令验证新卡片，也不要把用户旧 `.data` 指定为本入口目录。新入口的构建或启动失败不会替换旧入口。

## 开启 Codex 对话

首次打开工作台时聊天收起。点顶栏「Codex 对话」后可拖动分隔线调宽，或在聊天内点「占满内容区」和「还原侧栏」。这些选择随工作台保存，窄窗可在聊天和主工作区间切换。打开已绑定工作文件夹的项目，新建空白对话，在「问本机 Codex」输入问题并发送。见岔使用本机已安装的 Codex 和它已有的 ChatGPT 登录。登录过即可使用。若本机 Codex 尚未登录或登录已失效，在终端运行 `codex login`，再回对话侧栏点「刷新」。

新对话默认使用 `gpt-6-luna`，可在「本轮模型」切换到本机 Codex 提供的 `gpt-6.1-terra`。模型不可用时仍可查看对话。按需 AI 整理使用独立的 OpenAI API key 设置。

在画布选中一张卡，或右键点击该卡，选择「加入本次提问」。引用插在草稿光标处。草稿有选区时，引用插在选区开头，原文保留。点击提示中的「去输入区」可从引用后继续写。发送后可以在原句中看到发送时的标题，点击引用打开同一卡片的当前正文。旧文字消息仍按原文显示。

多选卡片，以及图片、组合等可加入提问的其他对象，仍使用输入框上方的临时附加项，可逐项移除。发送后，本轮的临时附加项保留在用户消息下方。切换对话时，未发送的草稿、光标位置和临时项留在原对话，退出工作台会清空它们。

要在多轮提问中跟随同一张卡，选中卡片后点「固定到本对话」。每次从见岔发问时都会重新读取这张卡已保存的版本。删除卡片后，固定行保留最后的标题并标记「已删除」，发送时跳过；撤销删除后自动恢复。点「取消固定」只影响当前对话。重开见岔、重绑项目目录或从终端回到原对话后，固定项继续可用。

回答引用了项目卡片时，可在回答下方核对读取时的标题或正文版本。默认显示前两项，其他项可就地展开。点卡片名称打开当前已保存的正文，点「定位」回到画布上的原卡。聊天从当前项目按需检索卡片，材料外传仍受本轮模型和内容授权限制。

点「打开外部会话」，按原生会话 ID 和完整工作目录选择，再点「接入所选会话」。首次接入后在「无项目」查看。打开目标项目并切到「无项目」，在原会话点「归入当前项目」；只有同一工作目录可归入。归属保存在本地。外部历史未获发送资格时仍可查看。如果后续提示「原生历史中有见岔无法核实来源的记录」，仍可在已收到的回答中查看本次确认引用的卡片和版本。

「从见岔列表移除」会隐藏本地入口。Codex 终端仍可按原生 ID 恢复。需要再看时从「打开外部会话」接回；已归入的对话回到原项目，并显示终端后来新增的问答。

同一项目可以同时推进不同的对话。切换「对话列表」后，正在回答的对话会继续生成；切回时可看生成中预览或原生确认的全文。若后台对话需要批准，列表会在该对话旁显示「待批准」。返回该对话即可核对并处理请求。

回合中，右栏显示 Codex 请求审批的命令或文件更改。核对操作和理由后，按界面提供的选项处理。项目对话中的工具按已核验的原生只读权限运行，可读取当前项目文件。需要超出已核验范围的请求可拒绝。勾选「计划模式」可接收 Codex 发来的交互问题。按原问题逐项作答并点击「提交回答」。需要停止时点「中断本轮」，原生回合结束后可查看结果。

Codex 优先沿用启动环境设置的代理，macOS 上也能读取系统配置的手动 HTTP/HTTPS 代理。等待一轮回答结束后，可展开「终端续聊」并复制命令，在终端继续同一段对话。回到工作台可刷新并查看新增的问答。若见岔无法核实原生历史的来源，仍可在右栏查看已有结果。该对话在右栏和通过「生成可核验命令」连接的终端会停止发送，可新建对话继续。

项目右栏可以切换当前项目和「无项目」。开始和恢复项目对话都使用项目绑定的目录，每段对话保留自己的原生会话和历史。见岔管理的卡片、画布选区、PDF 和通过见岔工具读取的材料仍须通过各自的外传资格核验。无项目对话启动于工作台的本机独立目录。登录凭据和原生会话历史由 Codex 管理。见岔在 `agent-chat/` 保存本机对话入口，工作台加密备份的 SQLite 文件不包含这一目录。

### 经核验的 OpenAI API 单段提问（Issue #84）

在 macOS 开放工作台启用本入口前，按 D30、D493 和 [ADR 0014](adr/0014-model-provider-and-extraction-strategy.md) 核验目标 API 项目的协议、留存、不用于训练、数据共享关闭和 `gpt-6-luna` Responses API 能力。指定目标项目的核验记录和凭据后启动工作台。

| 环境变量 | 用途 |
| --- | --- |
| `FORKWISE_OPENAI_CHAT_QUALIFICATION` | 当前目标 API 项目的人工核验记录。 |
| `FORKWISE_OPENAI_CHAT_API_KEY` | 目标 API 项目的凭据。仅在启动工作台时传入此变量。 |

```json
{
  "projectId": "proj_…",
  "model": {"id":"gpt-6-luna","responses":{"passed":true,"reference":"目标项目的模型核验记录"}},
  "retentionPolicy": {"reference":"实际项目留存政策核验记录","disclosure":"选定文字与回复可能为滥用监测通常保留最多 30 天，法律等例外依适用政策。"},
  "noTraining": {"passed":true,"reference":"核验的不训练条款"},
  "dataSharingOff": {"passed":true,"reference":"目标项目的数据共享设置核验记录"},
  "agreement": {"name":"适用协议名称","url":"https://openai.com/policies/services-agreement/","effectiveDate":"YYYY-MM-DD","reference":"适用于目标项目的核验依据"}
}
```

网络需要代理时，使用 Node.js 24.5 或更新版本，以 `NODE_USE_ENV_PROXY=1` 和经核验的 `HTTPS_PROXY` 启动工作台。工作台的 Codex 子进程只连接独立的本机回环中继，直接调用 OpenAI API 的凭据保留在工作台进程内。

从当前项目新建空对话，选中一张卡片并输入问题，然后点「选择授权段落」。核对处理方、用途、实际留存告知和段落内容，选一段，再点「确认并发送给 OpenAI API」。本轮向官方 Responses API 发送问题和选中的段落，关闭可取回的响应存储。回答引用该段落时，右栏显示原卡、正文版本和段落位置。已完成对话供只读回看，右栏保留原生回合、实际接收项目和请求 ID。另一次提问需要新对话和重新选择材料。

## 使用

- 点「新建研究」，同屏确认项目名称和工作目录。直接点「创建」会使用 `~/Documents/见岔/<项目名>`。也可以点「选择或新建文件夹」打开 Mac 文件夹选择器。创建后从顶部标签切换项目；「重命名」只改显示名称。每个工作目录只能绑定一个项目。
- 在 Finder 中移动或改名后，回到项目，顶栏会显示「找不到工作目录」。画布和对话历史仍可查看。点「重新选择文件夹」选中移动后的位置。原目录仍可用时，也可以点「更换工作文件夹」选用另一个目录。原文件留在原处，后续项目会话从新位置启动或恢复。
- 点左上角「见岔」打开项目导航，可开启「保持展开」。项目编号用于区分同名项目。底部可「新建研究」，「工作台」区提供画布引导和全工作台的备份与恢复。
- 点击底部「卡片」，再点击画布放置；键盘聚焦「卡片」后按 Enter 在可见画布中央创建。
- 卡片标题可独立编辑，Enter 完成、Shift+Enter 换行、Esc 保留。中文组合输入结束前不触发完成。
- 拖动卡片的非编辑区域可保存位置；键盘聚焦卡片的移动按钮后，用方向键调整位置。写正文时可以移动卡片，两类保存独立校验版本。
- 「编辑正文」切换到当前卡的写字板。点「与画布并排」可同时操作画布和正文，聊天仍在最右侧。「返回画布」保留当前正文绑定，可从顶栏返回写字板。编辑自动保存；只有 SQLite 写入及回读成功才显示「已保存到本机」。未保存时离开页面有浏览器提示；保存失败保留当前输入。标题和正文分别保留待确认输入；旧保存回执不会清掉较新的输入。切项目须等待最新输入确认，目标项目加载期间的新输入也先保存到原项目。
- 同一标题、正文或位置被另一调用者更新时，保留本地输入并显示已保存内容或位置；明确确认后才重试保存。确认前对方再次更新时，会再次提示冲突，不直接覆盖尚未确认的新版本。

当前研究数据只写入专用目录的 `workspace.sqlite` 及其 WAL/SHM；本机启动凭证独立写入同目录的 `local-access.json`。卡片、正文、文本块和画布项有独立稳定身份；标题、正文与位置分别版本化，正文和位置保留独立不可变版本。`Mapping.read/execute/observe` 是本阶段唯一业务读写入口，UI 与可信调用者共用 `execute`：先验证会话身份、项目权限和编辑委托，不能通过请求内容自报 human 获取权限。版本、历史、成功回执和变更同事务保存，跨重启原命令重试不会重复写入。卡片保存在 SQLite 中，工作台不采集遥测。不可变版本与最近40步可撤销动作分别保留；旧版本记录不等于永久可撤销。

## 按需 AI 整理（Issue #39）

选中卡片，打开「AI」，勾选本次使用的标题和正文块。可选内容包括段落、正文标题、结构可识别的列表、引用、代码和表格的文字。模拟整理只在工作台生成示例。读完候选和资料缺口后，选择「添加为新卡」才会写入画布。新卡保留内容起点，并进入该项目的撤销历史。撤销后可以重做恢复原卡。历史已无法恢复时，可重新审阅并明确添加为新卡。若之前添加的卡片仍有首次粘贴资格，可选择「另建候选卡」。它会按整理结果生成独立的新卡，之前剪切的卡片仍可按原身份首次粘贴。

工作台默认关闭真实整理。模拟整理仅用于演示或测试，已有结果仍可审阅和添加。启用前按 D30 和 D493 核验目标 OpenAI API 项目的适用企业/API 数据处理条款、不用于训练、数据共享关闭、实际数据留存政策，以及 `gpt-6-luna` 在该项目的 Responses API 结构化输出能力。协议生效日可省略，零数据留存（ZDR）为可选措施。详见 [ADR 0033](adr/0033-openai-organize-responses-candidate.md)。

| 环境变量 | 值 |
| --- | --- |
| `FORKWISE_OPENAI_ORGANIZE_QUALIFICATION` | 人工核验完成后填写的 JSON 记录。工作台从中读取目标项目、核对固定请求模型 `gpt-6-luna`，并展示该项目的留存告知。 |
| `OPENAI_API_KEY` | 属于该项目并拥有所需模型及 Responses API 权限的凭据。 |

资格记录可写入仓库根目录的本机 `.env`。将占位内容换成该项目的实际核验记录，`reference` 填条款链接或本机非敏感核验记录的引用。`retentionPolicy.disclosure` 填实际适用政策的简短说明，最多 500 字符。下例采用 OpenAI 标准留存政策的文案。经核验采用其他留存设置时，填写对应的告知。资格记录由本人核验，工作台检查格式和必填项。设置或条款变化后须重新核验并重启。

```dotenv
FORKWISE_OPENAI_ORGANIZE_QUALIFICATION='{"projectId":"proj_…","model":{"id":"gpt-6-luna","responsesStructuredOutput":{"passed":true,"reference":"该项目的能力核验记录"}},"retentionPolicy":{"reference":"实际留存政策及项目设置核验记录","disclosure":"选定文字与回复可能为滥用监测通常保留最多 30 天，法律等例外依适用政策。"},"noTraining":{"passed":true,"reference":"适用条款"},"dataSharingOff":{"passed":true,"reference":"核验记录"},"agreement":{"reference":"适用协议及链接"}}'
```

若使用被 Git 忽略、仅本人可读的 `.env`，在仓库根目录显式运行 `node --env-file=.env backend/dist/src/workspace-server.js`，并提供同一个 `FORKWISE_DATA_DIR`。也可将配置导出到进程环境，再运行 `npm --prefix backend run start:workspace`。带凭据的配置须排除在 Git 与备份之外。资格或配置缺失时，工作台会说明原因，仍可使用模拟整理。更正启动配置后重启服务。

如果本机通过代理访问 OpenAI API，请在启动进程设置为此请求授权的 `HTTPS_PROXY` 与 `NODE_USE_ENV_PROXY=1`。使用支持环境代理的 Node.js，将 `127.0.0.1,localhost` 加入 `NO_PROXY`。

真正发送前，卡片入口和历史重试都会说明 OpenAI API、处理用途、选定范围与留存政策。请求使用 `store: false` 且无工具，只发送选定的标题和正文文字。研究项目、卡片、正文块和任务标识留在本机。整理记录可核对每次调用的请求模型 ID、响应返回的模型 ID、供应商请求编号和实际用量。响应只给出别名或缺少模型信息时，具体日期版本记为未知。

模型预检期间可以选择「取消任务」或按 Esc。点右上角「项目」，在「研究记录」中选择「AI 整理记录」，可以回看当前项目的输入版本、选中范围、结果和用量。同组的「公开查证记录」用于回看当前项目的查证结果。原卡改动或删除后，旧结果仍可阅读。如果添加回执暂时未确认，在同一对话框可以选择「确认添加结果」，沿用原请求编号核对。完整项目包保留整理记录作为归档，导入后通过导出的归档读取。

## 复制和打开卡片引用

在卡片菜单点「复制卡片引用」，得到一段以 `forkwise:card/` 开头的普通文本。在工作台顶部点「打开卡片引用」并粘贴，见岔会打开该卡片的最新正文并定位到画布。标题和位置变化后仍可使用原引用。

外部 Agent 可在具有卡片查阅权限时，将这段文本交给 MCP 工具 `forkwise_read_card_reference`。结果带项目、卡片身份及实际读取的 `card.body.versionId`。旧凭据按原项目委托通过版本接口查看旧版。

## 外部 Agent 授权

1. 从 `local-access.json` 的最新启动链接打开工作台，选中要授权的项目。点右上角「项目」，在「外部访问」中选择「外部 Agent 授权」。填写 Agent 名称和有效分钟数，生成当前项目的待授权凭据。
2. 在外部客户端配置本机 stdio 服务，以 `node` 启动已构建的 `backend/dist/src/mcp.js`。把工作台回环地址设为 `FORKWISE_URL`，把刚生成的凭据设为 `FORKWISE_AGENT_TOKEN`。凭据只在创建时显示，请交给该会话并避免写入共享配置。
3. Agent 可用 `forkwise_external_access` 查看自身状态，用 `forkwise_request_external_access` 申请所需范围。本人刷新会话列表，在「审阅授权」选择整个项目或指定卡片、允许的动作，并逐项保留或缩小申请的正文区间和 PDF 页段，然后批准或取消。会话卡片会显示实际批准的范围和可用操作。
4. 查阅授权生效后，Agent 可列出获准项目，按标题、正文和标签搜索，读取获准卡片索引、正文和引用。指定正文版本及区间可使用正文补丁。会话详情说明动作的开放状态和确认要求。撤销或到期立即停止后续访问及续页，Agent 已取得的数据仍由对方保留。

新会话的卡片投影限于获准卡片及其可见标签和文字。整项目数据、历史、原件、旧版和完整项目包需其他入口权限。使用旧凭据的项目读写、标签、布局和正文委托沿用原约定。工作台服务重启后，通过新的本机启动入口重新打开授权管理，可以查阅原会话状态。

### 从外部 Codex CLI 接入

先按本页「安装与启动」构建并打开正式工作台，再为合成项目创建待授权会话。下面的命令使用 Codex CLI 0.175.0 和本机已有登录。准备一个本人可读的空目录作为本次合成会话的工作目录，并替换示例路径。工作台若使用其他回环端口，同步修改 `FORKWISE_URL`。

```sh
(
  cd "/绝对路径/空合成工作目录" || exit
  export FORKWISE_URL=http://127.0.0.1:8790
  printf '粘贴工作台生成的待授权凭据，然后回车：'
  read -rs FORKWISE_AGENT_TOKEN
  export FORKWISE_AGENT_TOKEN
  printf '\n'
  codex exec --ignore-user-config --skip-git-repo-check --json \
    --disable shell_tool --disable apps --disable plugins --disable hooks \
    --disable memories --disable multi_agent --disable multi_agent_v2 \
    --enable skip_host_skill_discovery \
    -c 'mcp_servers.forkwise.command="/绝对路径/node"' \
    -c 'mcp_servers.forkwise.args=["/绝对路径/forkwise/backend/dist/src/mcp.js"]' \
    -c 'mcp_servers.forkwise.env_vars=["FORKWISE_URL","FORKWISE_AGENT_TOKEN"]' \
    -c 'mcp_servers.forkwise.default_tools_approval_mode="approve"' \
    '请用 Forkwise MCP 查询此会话的授权状态，等待我在工作台确认。'
)
```

示例中的 `default_tools_approval_mode` 只允许该客户端向见岔发起 MCP 请求。会话范围、写入和撤销仍由见岔工作台判断并记录。验收另外使用了临时的 Codex 状态目录，下面的续聊步骤沿用示例所用的已有登录。把 `thread.started` 给出的 `thread_id` 传给 `codex exec resume`，并沿用同一 MCP 参数和凭据，即可在后续回合接上。

在交给 Codex 前，先明确本次实际会外发给哪一个模型服务、用途、必要材料和适用留存政策。实际研究材料只交给满足项目数据处理要求且已为本次任务授权的客户端与模型服务。

工作台显示「待审批」时，按上节核对申请范围。用同一凭据重连后，Agent 可再查 `forkwise_external_access`。连接失败时，先确认工作台仍在运行、回环地址和编译入口可用。会话撤销、取消或到期时，在工作台建立并审批新的会话。重复写入前先按原命令编号查询原回执。

### 分享 PDF 的指定页段

在待授权会话的「审阅授权」里选择 PDF 所在卡片并添加原件，也可以从 Agent 已申请的页段开始。设置起始页和末页。只分享同一页的一段时，勾选「仅分享页内指定区间」，填写起点和不含终点，核对原件、版本及提取文字后批准。

Agent 尚未提交申请、且只需分享 PDF 时，对象范围可选「整个项目」。取消默认勾选的「查阅卡片」，只保留所选原件的「读取指定 PDF 页段」后批准。

Agent 可从 `forkwise_external_access` 核对 `assetId`、`version` 和获准页段。调用 `forkwise_read_pdf_segment` 时，填写 `projectId`、`reference`（`forkwise:pdf/<项目>/<原件>`）、`version` 和从 1 起的 `page`。可加单页 `range: { start, end }`，使用从 0 起的 UTF-16 半开区间。省略区间时从最早获准的连续片段开头读起，单次至多取 3000 个 UTF-16 单位，并保留完整字符。

授权区间可以超过 3000 个 UTF-16 单位。显式指定的区间超过单次上限时，Agent 读取和「核对 PDF 文本」都会提示超出预算。批准前可先核对所需的小区间，再填回要授权的完整区间。

把返回的精确 `reference` 粘贴到「打开卡片引用」，可核对原件版本和实际片段，也可在浏览器打开对应页。原件无法内嵌时会沿用附件下载，下载后按对话框标出的页码和片段核对。卡片改用新版附件后，已批准的页段及引用仍指向原件。卡片查阅、PDF 页段读取和完整原件下载分别检查各自的授权。

### 通过原引用改标题

给会话授予目标卡片的「改标题」权限。Agent 用 `forkwise_preview_card_title` 提交 `projectId`、原卡片 `reference`、`expectedTitleVersion`、新 `title` 和独立的 `commandId`。标题版本可从卡片读取的 `card.versionId`、项目搜索的 `thoughtVersion` 或分享选区搜索的 `titleVersion` 取得。同名卡各用自己的引用。

在「外部 Agent 授权」的「改标题记录」刷新并查看请求。核对原值、新值和卡面影响后，可「取消改标题」、「批准并执行」或「仅授权 Agent 执行」。本人也可选择「预先授权一次改标题」，指定会话、卡片和标题。完成核对并授权后，复制 MCP 参数给 Agent，即可用 `forkwise_execute_card_title` 直接执行。由 Agent 发起的请求也可使用此工具，需带上最新的 `previewId`。

标题撑高卡面时，预览会列出实际变化的组合轮廓和普通连线端点。受影响的组合及其成员、连线及其移动端，各自需要一份包含这些对象的固定选区分享。会移动附着批注的卡面变化仍超出改标题会话的授权范围，整笔请求会被拒绝。批准后影响发生变化，可取消原预览并重新核对。

回应丢失时，原会话在仍有目标卡片查阅权的情况下可用 `forkwise_card_title_receipt` 查询原 `commandId`，也可按原参数重试。未执行且过期的预览需刷新预览与批准。本人可从「改标题记录」核对执行者、批准人、修订和实际版本，定位原卡，并通过原有项目历史撤销或重做。

### 分享固定画布选区

在画布选中对象，点「分享选区给外部 Agent」，选择会话并核对实际分享的对象，再点「确认分享」。分区和组合按已保存的成员展开。可主动加入获准卡片的一跳连线。卡片限于会话批准的查阅范围，连线和其他非卡片对象需要「查阅本人分享的非卡片对象」。分享时的修订和对象集合会保留，随后切换选区、输入草稿或添加分区成员不会扩展它。分享不占撤销步。

确认后若连接断开，在同一标签页重新打开分享窗口，点「重试确认分享」核对原编号与结果。

- `forkwise_list_workspace_shares` 返回交给当前会话的分享编号和可用的初始快照。重启或快照过期后，用 `forkwise_open_workspace_share` 在原对象集合内读取最新保存版本。
- `forkwise_search_shared_cards` 接收 `projectId`、`shareId` 和包含 `snapshot`、`text`、`tagIds` 的 `query`，返回获准卡片的匹配片段、版本和引用。按原查询条件携带 `nextCursor` 继续。同名卡各有独立引用。
- `forkwise_read_workspace_share` 使用同一快照读取选择范围（`selection`）、单项（`object`）、标签（`tags`）、指定分区（`frame`）、指定卡片的一跳连线（`neighbors`）或卡片的可见正文文字（`body`，可加 `blockId`）。返回的 `coverage` 表示该查询的分页范围，`gap` 标明授权裁剪。正文续页按块、表格单元和码点位置拼接，媒体原件及隐藏信息有各自的权限。

选中单个非卡片对象可点「复制画布对象引用」。在工作台顶部「打开卡片引用」可粘贴卡片、PDF 或其他画布对象的引用。其他对象按其稳定身份定位，原文件与各个画布项身份仍各自独立。

### 整理分享的卡片

给会话授予「整理布局与结构」，分享本次要处理的卡片。Agent 用 `forkwise_preview_canvas_layout` 提交 `projectId`、`shareId`、`commandId` 和 `intent`。两列整理使用 `intent.kind: "two-columns"`，按期望的排列顺序提供 `targets` 中的卡片引用。

在「外部 Agent 授权」的「选区整理记录」核对布局基准、对象前后位置和连带影响。可取消、批准并执行，或「仅授权 Agent 执行整理」。Agent 执行时，`forkwise_execute_canvas_layout` 使用原请求和最新 `previewId`。成功后可在回执中定位对象，并用工作台的「撤销」一步恢复整个批次。回应丢失时，用同一会话和原 `commandId` 查询 `forkwise_canvas_layout_receipt`。对象或版本变化导致预览失效时，重新核对和批准新的预览。

### 添加已选中的 AI 候选

给会话授予「添加 AI 候选」。Agent 用 `forkwise_preview_candidate` 提议一段文字、来源引用和版本，以及目标坐标。在「外部 Agent 授权」的「外部 AI 候选记录」展开对应请求，核对实际段落、来源和目标，点「选中这段内容」。可以直接「添加到画布」，也可以「仅批准 Agent 添加」后让原会话用 `forkwise_execute_candidate` 提交原 `commandId` 和 `previewId`。

在回执中选择「定位候选卡」，可核对保存的 AI 归属、来源及来源缺口。回执丢失时，用原会话和 `commandId` 查询 `forkwise_candidate_receipt`。重新换段落、来源或位置时，发起新预览并重新选择。

### 取回分享选区的 PNG 和 Markdown

在「外部 Agent 授权」启用卡片查阅或已分享非卡片对象查阅，再勾选所需的「导出 PNG」或「导出 Markdown」，并把选区分享给该会话。用 `forkwise_prepare_selection_export` 提交 `projectId`、`shareId`、同一份 `snapshot` 和 `format`（`png` 或 `markdown`），各用一个 `requestId`（UUID）。准备请求丢失时，按原参数和编号重试。

用 `forkwise_download_selection_export` 提交 `projectId`、返回的 `taskId` 和原格式。PNG 以 MCP 图像内容返回，Markdown 以 UTF-8 文本返回。两份成品可按 `revision`、`snapshot` 和 `scopeDigest` 核对同一保存范围，并各自带覆盖、缺口和 SHA-256。Markdown 包含获准卡片的标题、正文、标签及可安全显示的关系。PNG 使用固定画布位置、叠放和已保存的获准素材。

用 Codex CLI 时，每次准备一个本人可读的空目录和一个新 JSONL 文件，用 `--json` 保存这一次分享的下载回合。两种成品分回合取回时，把本次两个回合的事件追加到同一个文件。下面的命令读取 `forkwise-download.jsonl`，校验固定范围及内容摘要，并写入当前目录的 `forkwise-selection.png` 与 `forkwise-selection.md`。目录已有同名成品时，请换一个空目录再运行。

```sh
umask 077
python3 - forkwise-download.jsonl <<'PY'
import base64, hashlib, json, sys
from pathlib import Path

exports = {}
with open(sys.argv[1], encoding="utf-8") as log:
    for line in log:
        event = json.loads(line)
        item = event.get("item", {})
        if event["type"] != "item.completed" or item.get("server") != "forkwise" or item.get("tool") != "forkwise_download_selection_export":
            continue
        result = item.get("result") or {}
        receipt = (result.get("structured_content") or {}).get("response") or {}
        if receipt.get("status") == "ready":
            content, = result["content"]
            data = base64.b64decode(content["data"], validate=True) if receipt["format"] == "png" else content["text"].encode("utf-8")
            exports[receipt["format"]] = (receipt, data)

if set(exports) != {"png", "markdown"}:
    sys.exit("需要同一次分享已取回的 PNG 和 Markdown")
if len({tuple(row[key] for key in ("projectId", "revision", "shareId", "snapshot", "scopeDigest")) for row, _ in exports.values()}) != 1:
    sys.exit("两份成品来自不同的保存范围")
for receipt, data in exports.values():
    artifact = receipt["artifact"]
    if len(data) != artifact["bytes"] or hashlib.sha256(data).hexdigest() != artifact["sha256"]:
        sys.exit("成品内容与工具回执不一致")
for format_name, (_, data) in exports.items():
    path = Path("forkwise-selection." + ("png" if format_name == "png" else "md"))
    with path.open("xb") as output:
        output.write(data)
PY
```

PNG 显示 `pending` 时，从本机启动入口打开工作台，再读取原任务。工作台可继续切项目、视口或选区，已准备任务仍用原快照。成品与快照同期限，工作台服务重启后可重开原分享并明确使用新的保存快照。尺寸超限时缩小选区后重新分享。取回时仍需原会话和有效的格式授权。准备及取回成品均不占撤销步。

## 验证

```sh
npm --prefix backend run check
npm --prefix backend test
npm --prefix backend run build
npm --prefix frontend exec -- playwright test
```

浏览器测试请从 `frontend` 执行 `npx playwright test`，先构建。它自动分配回环端口、新建临时目录、重启正式构建后的服务，并创建全新浏览器上下文；不操作用户浏览器配置或旧存档。可设置 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 使用已安装 Chromium，测试不修改浏览器二进制权限。否则按 Playwright 的标准方式安装测试 Chromium。

浏览器自动输入中文文字不等于真实系统输入法验收；此项应单独记录。完整开放画布能力按后续工单推进，不能从第一张卡的保存成功推定整个引擎适配完成。

## 项目时间线撤销（Issue #4）

顶部「撤销」「重做」及 ⌘Z / ⌘⇧Z（其他平台 Ctrl+Z / Ctrl+Shift+Z，亦支持 Ctrl+Y）操作当前项目最近40步研究动作，包含本人和具编辑委托的 Agent 修改。当前支持创建普通卡片、标题、简单正文、位置、正文与位置原子编辑及项目改名；项目创建不进入其自身研究历史。无变化保存不占步骤，新研究编辑清 redo。跨卡操作提示实际目标标题，保留已打开的正文面板；不会自动切到被撤销的卡片。

标题编辑中快捷键由文本输入处理；Enter、Esc 或离开标题后按整轮撤销。连续创建与首次标题一步撤销，重做恢复原卡片、Body、Block、Item身份。正文按1秒连续输入间隔、选区/输入类型变化、粘贴、离焦/切卡分组；400ms停止输入保存和2秒最长保存批次不决定撤销粒度。IME组合期间不触发项目快捷键，完成后保存。实际系统输入法需要另行人工验收，合成composition事件不能代替。

撤销先确认本页面待保存正文和布局，再读取最新项目修订；竞争写入造成修订不符时拒绝并提示，不越过新动作。历史操作结果未确认时暂停新输入、项目切换及普通撤销／重做按钮和快捷键；丢 ACK 保持原 commandId，通过「重试撤销」或「重试重做」恢复原动作。确认后才可发起下一次普通历史操作，不用相反方向标签重试旧动作，也不重复撤销下一步。完整跨刷新草稿恢复和冲突副本仍由 #5 及对应对象票完善。

历史查询 `Mapping.read({type:'history', projectId}, principal)` 与 `GET /api/mapping/projects/:id/history` 返回同项目修订下的有序undo/redo动作摘要，末项为下一动作。Agent可读，`history.undo` / `history.redo` 仅本人会话可执行；请求含 `expected: project.revision` 与空payload，身份只取可信会话。成功回执含 `historyTarget`，删除变化含 `deletedIds` 与 `after:null`。撤销只恢复动作实际修改域，并生成新版本，不回用旧版本ID。

`editGroup` 只接受在正文、标题、创建命令上。前端每轮生成新ID；服务端仅合并同会话、同actor、同卡片、同域的相邻写入，连续创建→首次标题是明确例外。其它命令、撤销/重做会截断合并；每次保存仍保留独立版本和delta。栈、回执、身份保留及领域版本同一SQLite事务提交，服务重启后可继续撤销。升级前专用工作台库增加新表，从空可撤销栈开始；已有卡片、版本、回执与旧changefeed保留，不猜测旧编辑组。本票兼容性只使用隔离合成前版库副本验证。

资料与资源目前仍通过旧研究入口的 `source.create/source.import`、真实文件上传/解析入口保存。它们不占该入口研究历史、不清redo、撤销不删原文件；开放工作台暂无资料/资源命令或材料UI。两种入口保留独立数据和历史，未把旧材料静默接入普通卡片。后续材料票须在真实接入时扩展合同与纵向测试。

后续每类对象操作必须在其对应票为明确写域增加同事务历史、版本、delta、身份/删除闭包，并经read/execute/observe、重启和真实UI验证完整undo/redo；不能直接把整对象旧快照覆盖所有域，也不能因为通用历史表存在就宣称新对象已支持。当前无长期历史保留或资源GC承诺。

用户主动清理了旧原型目录时，工作区可执行 `build:workspace`；完整 `build` 的 `build:canvas` 和部分原型迁移测试仍要求原目录。完整提交验证应在该提交的独立归档副本运行，不能以跳过脚本或恢复用户已清理目录掩盖工作区限制。

### 已确认输入、布局顺序与删除态

无变化保存确认只确认该命令原有的 `expected`；后续草稿可以沿该次写入回执的新版本继续保存，但不会借后续回读中另一调用者的版本自动重基。标题与正文的真实并发修改仍提示冲突，并保留本地最新输入。

同页面开始移动时，保留并按顺序提交移动前已经完整结束的正文输入组；几何预览立即响应。未结束的 IME 组合不拆分提交，也不阻塞独立 Pose 保存；组合之前已有的完整输入仍须按原顺序确认。正文已明确冲突时保留双方并允许 Pose 按自身版本保存，之后的明确正文选择作为后续动作。前序命令结果未知时保留位置和原命令，重试确认后再提交布局，不把未知结果当成冲突跳过。移动边界之后的输入在布局请求结束后继续保存；布局请求失败也不阻塞后续正文保存，原布局命令保留供重试。正文与 Pose 分别校验版本，正文 ACK 不拥有布局草稿，拖动中的回读不改变当前手势位置。这一协调限定在当前页面，不预先占用其他调用者的项目时间线。

正文前序命令从未知结果转为明确冲突后，待保存布局仍可通过「重试保存」独立恢复；不需要先采用本地正文。布局自身有版本冲突时仍须明确确认其位置。布局确认不清除正文冲突，也不会把未处理正文显示为全部已保存。

撤销创建成功并移除当前写字板卡片时，保留原卡身份和标题的面板，退出编辑，显示“这张卡片已删除”和“撤销删除”。删除失败或结果尚未确认时不展示成功删除态；晚到保存确认不能把删除对象重新写回。恢复入口先核对对应这次移除的历史动作ID，并使用同次历史查询的revision提交；后续研究编辑清空redo、下一redo属于别的动作或竞争改变修订时，不恢复无关动作，入口停用并说明“这次删除的恢复已不可用”。未知恢复结果保留原命令键供重试。当前面板不暗切别卡，用户仍可主动关闭或打开另一张卡片。
