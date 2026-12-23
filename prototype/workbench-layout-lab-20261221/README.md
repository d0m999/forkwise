# 工作台可用空间实验

只对临时副本操作。本目录不属于正式前端构建。验证记录见本机 `docs/plans/workbench-layout-validation-2026-12-21.md`。静态对照页只引用同次实验的图片，无远程资源。

## 复跑

在当前仓库根目录运行 `bash prototype/workbench-layout-lab-20261221/replay.sh`。本次使用 macOS、Node 24、Python 3.10、仓库已安装的前后端依赖及 Playwright 的 Chromium。脚本使用 /private/tmp 和本机 Playwright 缓存，联网只需从 npm 获取锁定的公开依赖。无需在本目录运行 npm install。A、B、C、B0 使用相同的实际工作树输入。已跟踪文件包含暂存和未暂存修改，未跟踪产品文件不复制。工作区版本变化可能导致转换失败或结果变化，按新证据判断。

- `lab.py` 创建隔离输入，记录工具身份、索引和输入摘要。C 在隔离父目录 npm ci，复用正式 React 单实例。各组使用真实后端工作台构建和项目现有的临时数据库 fixture。
- A 为原样工作区。B 的 `regions.py` 在副本中删去旧规则并接入共享测量。C 的 `components.py` 再接入非模态 Radix 复制菜单和保留原 DOM 的 Floating UI 吸附提示。B0 仅撤去 B 新增的字体、行高及组件内间距声明，用于判断这些声明的影响。
- `layout.spec.ts` 每组 96 个状态。布局用例组中如有一处失败，Playwright 将整组测试判为失败。逐场结果要读 `geometry.jsonl` 并核对条数和唯一性。主三组同跑 29 个以 `-layout.spec.ts` 结尾的邻域用例。本次 C 的邻域单列在 C-nearby，复跑统一在各自 geom 下。
- `actions.spec.ts`、`timing.spec.ts` 和仓库用例验证真实操作与保存。行为组按 `behavior.txt` 中 22 项文件名、分组和标题收集，实际清单见 `collected.log`，缺项时停止该组。执行时要求全部 22 项通过，跳过、中断和用例外错误均不计为通过。纯收集不启动工作台；实际浏览器批次必须有 `resources.jsonl` 分配和回收记录，缺失时保留临时根并报错。重复批次单 worker。 `limits.spec.ts` 测滚动、负对照及额外按钮。 `edge.spec.ts` 复核触屏右缘和仍在编辑时的首击。
- `report.py` 汇总图片，浏览 `backend/artifacts/<本次目录>/index.html`。遇到真实失败仍运行其余独立对照，最终返回非零。不可将失败报告视为全通过。调试信息、临时工作台和实验服务不会用作正式验收。关闭时按分配回执检查目录、进程和真实工具。

本次实验不修改已确认的交互、设计决策、发行依赖或工单状态。程序改写仅适用于本次源码结构，两套开源组件按包安装，没有复制 Excalidraw 或 AFFiNE 的源码。

使用默认 Python 断言模式（不要设置 `PYTHONOPTIMIZE` 或传入 `-O`）。首次运行会创建 `backend/artifacts/`，初始化失败时收回本次临时根。实验使用模拟 Codex；若本机已有 `codex`，会一并核对工具身份。运行 `python3 prototype/workbench-layout-lab-20261221/test-prepare.py` 检查准备、行为用例收集和清理保护。

## 400 × 481 窄屏隔离复跑

从仓库根目录执行 `bash prototype/workbench-layout-lab-20261221/narrow.sh`。沿用 A 的本地构建、临时数据库和模拟 Codex，不安装 C 的依赖。脚本从原有 `layout.spec.ts` 提取未修改的测量函数，在临时目录组装 `narrow-check.ts` 和 `narrow-fit.ts`，保留原有断言。工作区变更后需要重新核对实验条件。

- `A-baseline` 复现原 11 个用例，包括两个已知触控失败及文字交接。实验原型只注入 `A-final` 的 trial 页面。
- `A-final` 包括 control 原版和 trial 原型，每组分别测中英文和两种指针。普通组加一格，验证工具和建卡操作。以 `title-` 开头的组完全不加按钮，从空画布真实可点处建卡，单独检查保存后标题文字行框可命中的比例。每个用例记录独立 JSONL 和各阶段截图。
- 复跑检查包含预期能识别缺陷的对照，因此目前会以非零状态退出。请按完整测试名及原始断言区分控制组、实验组和标题可见性。所有批次结束后检查同次 `cleanup.json`。详情见本机 `docs/plans/workbench-narrow-validation-2026-12-21.md`。

## 画布可用视野隔离复跑

在仓库根执行 `bash prototype/workbench-layout-lab-20261221/viewport.sh`。使用已安装的工作台依赖、Playwright Chromium 和 Python Pillow。终端打印的临时目录名对应 `backend/artifacts/<目录名>/`。退出时核对 `cleanup.json`，测试有失败时保留非零退出状态。

- 在临时 A 副本上接通 React Flow 的视野读写。原工作区对照仅观察，其他组在聚焦新标题、输入、保存三个时刻分别尝试平移。只有 dock 组在首次聚焦后尝试让遮挡的操作栏停靠，模拟触控保留原停靠。together 组叠加上轮空画布收纳。room 为 1440 × 900 宽窗，Scaled 为 80% 画布缩放，Wrap 为 Shift+Enter 双行输入。
- 每组运行中文、英文与两种指针组合。查看 `A-final/tests.log`、各用例 JSONL 和七张原图。观察输入区、保存后文字行框和操作栏的实际命中，点击可达的编辑入口，滚动到操作栏末项，再点撤销并读回后端。未点击聊天发送或触发模型。
- `caret.json` 记录输入末尾、Home 行首与隐藏光标对照的原图差异，按列给出 x、起止 y 和差异点数。异步画面也可能造成差异，须结合原图和选区检查。对照网页与私有索引是本次核验记录，复跑时不会覆盖。详见本机 `docs/plans/workbench-viewport-validation-2026-12-21.md`。

## 编辑高度与工具让位隔离复跑

从仓库根目录运行 `bash prototype/workbench-layout-lab-20261221/adaptive.sh`，默认先测宽窗后测窄窗。`--candidate` 只复验宽窗自适应和窄窗协调组，`--wide-only` 只检查宽窗原版与自适应。沿用 viewport.sh 所需本地依赖。失败、反例均保留非零状态，另查输出目录的 `cleanup.json`。

- `adaptive-bridge.py` 仅在临时 A 副本接入视野接口和空白点击计数。建卡由捕获阶段处理。普通空白点击核对浏览器可信事件、React Flow 回调和实际选中状态。
- `adaptive-height.ts` 由测试给当前合成空卡做标记，允许标题撑开节点和卡框。只验证默认自动高度、无正文无标签的新卡。测试暂缓第一次标题写入请求，读取实际高度和服务端版本，释放后再验证保存、重开、删短、自动折行、Esc 保留和两次撤销。
- `adaptive-tools.ts` 只针对 400 × 481 画布。固定组沿用上轮停靠，提前恢复组只在输入框存在时让位，保留组由实际标题高度决定让位。协调组另给提示、导航及署名分配空间。`adaptive-scroll.ts` 以横向滚轮或模拟触摸验证各项可达。
- `adaptive-check.ts` 沿用 viewport-check.ts 的命中采样。撤销反馈不拦截点击，另记每帧可见通知和第二行文字的矩形交集。原始输入、光标对照、保存和撤销等图与 JSONL 在 `A-wide`、`A-narrow`。检查输出目录中的 `served.json` 和 `caret-*.json`。本次记录见私有 `docs/plans/workbench-adaptive-validation-2026-12-22.md`。

## 浮层避让与触控分发隔离复跑

在仓库根目录依次运行下列命令。前两条预期返回非零。每次单独运行，查看输出目录的 tests.log、JSONL、原始截图和 cleanup.json。运行期间勿改在用脚本。

```sh
bash prototype/workbench-layout-lab-20261221/layers.sh base 'coordinated-.*-en'
bash prototype/workbench-layout-lab-20261221/layers.sh overlay
bash prototype/workbench-layout-lab-20261221/layers.sh dispatch gestures
bash prototype/workbench-layout-lab-20261221/layers.sh motion
```

- base 复现英文窄窗原定位，沿用上一轮自适应高度、视野和工具协调。overlay 只加入两类提示的共享避让，保留触控漏分发断言。独立的 layer-probe.ts 对照标题全部行框、控件、提示、画布边缘和截断。故意撑宽到 1200 px 的反例单记 impossible。
- dispatch 在副本中稳定记录按下状态，让 React Flow 沿原有点击路径处理普通触控。此组专门验证旧的 1 px 位移假设，偏移 3 和 8 px 时应复现误拦，测试通过表示复现成功。motion 依据视野有无实际变化判断是否已拖动，3 和 8 px 的原生点击应各送达一次。
- motion 无过滤时执行 12 个画面、6 个手势用例及 11 项现有工具栏回归。已有回归只运行构建出的应用。浮层、标题与工具实验只注入专用用例。详见本机 docs/plans/workbench-layer-validation-2026-12-22.md。

## 工作台跨区域空间分配

从仓库根目录分别运行下列命令。第一条保留旧分配，预期以非零退出。第二条使用实验分配器并补跑既有回归。每次都创建独立根目录，结束时检查 cleanup.json。可用第二个参数传 Playwright 标题过滤表达式，此时只跑匹配的专用测试。

```sh
bash prototype/workbench-layout-lab-20261221/space.sh control
bash prototype/workbench-layout-lab-20261221/space.sh space
```

- space-bridge.py 在 motion 副本连接已有选区停靠算法，并让拖动写字板分隔条时的 Esc 到达正确控件。space-fit.ts 只注入专用布局场景，保留固定导航和主视图偏好。
- space-check.py 复用上轮完整画面断言，space-paths.ts 覆盖分栏变化、拖动、键盘和模拟触控。space-probe.ts 独立读取 DOM、边界和命中。6 条普通手势和现有回归没有注入布局脚本。
- 主要证据为各场景 JSONL 中的 space-*、drag、nav-reach、footer-*、scroll-*、rest-* 和对应原图。本机报告见 docs/plans/workbench-space-validation-2026-12-22.md。复跑时横滚补测已合并到触控拖动场景。

## 四层同页联跑

从仓库根目录运行。每条命令创建一次性副本。核心候选在页面中仅安装一次，读数函数不移动视野。两种输入、两种语言各自使用独立合成研究和测试替身。正文回执门闩在后端提交后放行，标题门闩在请求送达前暂停。

```bash
bash prototype/workbench-layout-lab-20261221/joint.sh control
bash prototype/workbench-layout-lab-20261221/joint.sh joint
```

第一条关闭标题视野协调，预计会检出遮挡并返回非零。第二条依次运行四条连续路径和 23 项邻域。旧布局邻域未加载联合脚本，切换到短窗的第一帧可能遇到卡旁按钮拦截分隔条。分别看 A-joint、A-neighbors 和 cleanup.json。复跑拖动归因与触控纵向滚入补测，可用以下命令。两次邻域使用同样的原有断言，后一次注入联合原型的分隔条边界计算。诊断失败会保留在退出码中。

```bash
(
  set -eu
  umask 077
  cd prototype/workbench-layout-lab-20261221
  work=$(python3 lab.py init)
  trap 'python3 lab.py close "$work"' EXIT
  python3 space-bridge.py "$work"
  python3 lab.py build "$work" A built
  cp joint-fit.ts joint-probe.ts "$work/A/frontend/tests/"
  python3 joint-reach.py "$work" space
  result=0
  python3 lab.py test "$work" A reach 'tests/joint.spec.ts$' --grep 'joint-touch-' || result=1
  python3 joint-rail-check.py "$work" baseline
  python3 lab.py test "$work" A rail-baseline 'tests/layer.spec.ts$' --grep 'regions-fine.*drag' || result=1
  python3 joint-rail-check.py "$work" rail
  python3 lab.py test "$work" A rail-neighbors 'tests/(board-navigation|board-layout|workspace-chat-layout|project-navigation|layer)\.spec.ts$' \
    --grep '原卡回执未到|board-layout.spec.ts|旧宽度按可用空间|聊天宽度与主动模式|800/960 双断点|缩窄时显示最近操作区|项目导航键盘在项目间循环|保持展开时常用样式|30 个研究只滚动项目列表|保持展开时在页签按 Esc|gestures|regions-' || result=1
  exit "$result"
)
```

[原始结果和边界](../../docs/plans/workbench-joint-validation-2026-12-22.md)。主流程重载后的核对只检查落盘内容，页面脚本随原文档销毁。当前适配限于该合成场景，不用于正式工作台。

## 统一布局计算与渲染稳定性

从仓库根目录运行，每条实验命令独立分配并回收临时副本。baseline 完整保留上一轮联合实现，预期会报重复定位和尺寸观察错误。unified 仅替换副本中的原型调度与必要的空间计算。每个条件均采用两名 Playwright 执行进程跑四条路径。分别核对日志与 cleanup.json。

```bash
lab=prototype/workbench-layout-lab-20261221
bash "$lab/stable.sh" baseline
bash "$lab/stable.sh" unified
bash "$lab/stable.sh" baseline film
bash "$lab/stable.sh" unified film
```

默认运行收集几何、真实命中、窗口错误、实验调用计数和 Chromium Performance 指标。film 另收 CDP PNG 帧与时间戳，核对实际采到的画面。trace 只在中文鼠标路径上记录原生 ResizeObserver 的创建栈及通知顺序。主跑之后补充了未命中元素信息，未改原判定。用下列命令重新汇总主跑，参数也可换成新的 A-baseline 和 A-unified 目录。脚本要求每组四条路径均完成重载回读，失败或中断时请同时看 tests.log。

```bash
python3 prototype/workbench-layout-lab-20261221/stable-summary.py \
  backend/artifacts/fw-layout-tmbqr7p7/A-before backend/artifacts/fw-layout-gxbb5_k5/A-after
```

[本轮报告](../../docs/plans/workbench-stability-validation-2026-12-22.md)。程序内布局写入仅覆盖插桩位置。计数减少无法直接换算成用户体验提升幅度。

## 卡片、连线起点与交互命中区域

[验证记录](../../docs/plans/workbench-geometry-validation-2026-12-22.md) · [实测图册](../../backend/artifacts/fw-layout-6mftpzpg/index.html)

从仓库根运行，每个入口创建独立临时工作台和服务，结束时核对并回收。reference 和 synced 保留负对照，遇到原问题会按失败退出。脚本不会把失败改记为通过。candidate 在 synced 的同款构建上安装空间预留。eligibility 另建诊断版本读出应用当前是否允许直接连线。

```bash
lab=prototype/workbench-layout-lab-20261221
bash "$lab/geometry.sh" reference
bash "$lab/geometry.sh" synced
bash "$lab/geometry.sh" candidate
bash "$lab/geometry.sh" eligibility
```

原始回执可单独复核。终态须同时检查目录内 tests.log、独立几何结果以及根目录 cleanup.json。脚本命令的第二个参数指定是否要求包含 32 次拖线、36 次导航检查或资格诊断。

```bash
python3 "$lab/geometry-summary.py" backend/artifacts/fw-layout-6mftpzpg/A-candidate candidate
python3 "$lab/geometry-summary.py" backend/artifacts/fw-layout-p1jvwzqu/A-eligibility eligibility
```

宽窗为 1440×900，使用两张合成卡片，在无正文自动高度的源卡上显式启用自适应实验。窄窗为 800×481 下 400×481 的实际画布，沿用联合原型的空卡入口。宽窗验证创建、持久化和重开，窄窗验证四边直接拖线预览和取消，两者独立计数。

## 窄屏空间不足时的统一收纳策略

[验证记录](../../docs/plans/workbench-compact-validation-2026-12-22.md)中的 A 和 B3 均使用一次性副本。仓库根执行以下命令，每次生成新证据目录并独立退出。两条命令应分别运行，当前两版都会因真实遮挡返回非零。

```bash
lab=prototype/workbench-layout-lab-20261221
bash "$lab/compact.sh" reference
bash "$lab/compact.sh" candidate
```

候选依次运行键盘、临界宽高、菜单命中、手势、屏外 Enter、几何和连续操作。保留所有失败码，清理在退出时进行。以下命令可独立复算本轮数据，第二个目录可选，指定时使用本轮对照的 A-baseline。当前 gate 为 false，返回 1。检查原始 tests.log 和 cleanup.json 确认所有阶段结果及资源释放。

```bash
python3 "$lab/compact-summary.py" backend/artifacts/fw-layout-jjtzts39 backend/artifacts/fw-layout-24n8dnz7
```

## 按操作优先级收纳与浮层联合避让

[隔离验证记录](../../docs/plans/workbench-priority-validation-2026-12-22.md)与[原图对照](../../backend/artifacts/fw-layout-i1a99y1k/index.html)。从仓库根执行，使用单独合成工作台与模拟 Codex。默认 candidate 包含窄屏底行、宽窗菜单和宽窗起点预留。reference 复现上轮 B3 的遮挡。narrow 只改窄屏，wide 追加宽窗菜单。对照和中间版预计会以非零状态退出，分开运行。

```bash
lab=prototype/workbench-layout-lab-20261221
bash "$lab/priority.sh" candidate
```

本次原始记录分两根，最终候选的每组目录前缀为 A-final-。下面的命令读取十组原始记录，检查日志、逐帧菜单命中、导航与起点相交、按键及重开等。新建候选实验的目录前缀为 A-，复算时去掉 A-final- 参数。另查每根的 cleanup.json 和 before.json、after.json。

```bash
python3 "$lab/priority-summary.py" backend/artifacts/fw-layout-i1a99y1k A-final- --all
```

仅验证列出的合成状态。D516 的左对齐、窗口往返视野变化、真机误触和菜单动作执行另计。脚本的 gate 只代表相应采样检查。

## 五项隔离验证 · 2026-12-23

[报告](../../docs/plans/workbench-series-validation-2026-12-23.md) · [图册](../../backend/artifacts/fw-layout-6jhgne0a/index.html)

从仓库根执行下面的命令。第一条在新建的合成工作台分阶段复跑候选及反例。现有对照、第二卡、菜单和八步横滚检查预期会返回非零，脚本仍会运行后续独立路径并清理专用临时根。第二条只读复算本次保留的实测样本。对照和失败不会折算成通过。

```bash
lab=prototype/workbench-layout-lab-20261221
bash "$lab/series.sh"
python3 "$lab/series-summary.py" backend/artifacts/fw-layout-6jhgne0a
```

## 当前操作对象与全局浮层统一避让 · 2026-12-23

[记录](../../docs/plans/workbench-active-overlay-validation-2026-12-23.md) · [图册](../../backend/artifacts/fw-layout-djkzfgqn/index.html)

从仓库根运行。第一条新建隔离副本，运行 V3 对照与候选 C，退出时清理。第二条仅按原始 JSONL 重算候选。旧反例、多卡回程和菜单初始同时可见性会导致非零退出，详见记录。

```bash
lab=prototype/workbench-layout-lab-20261221
bash "$lab/active.sh"
python3 "$lab/active-summary.py" backend/artifacts/fw-layout-djkzfgqn c
```

## 多卡视野保持与恢复 · 2026-12-23

[记录](../../docs/plans/workbench-multicard-viewport-validation-2026-12-23.md) · [原图](../../backend/artifacts/fw-layout-z5qdvj96/index.html)

从仓库根复跑。首条使用一次性副本，旧对照和严格边界失败都会使它返回非零。后两条只读已有证据，主要汇总因跨区反例仍返回非零。跨区汇总包含单变量对照。

```bash
lab=prototype/workbench-layout-lab-20261221
bash "$lab/multiview.sh"
python3 "$lab/multiview-summary.py" backend/artifacts/fw-layout-z5qdvj96 final
python3 "$lab/multiview-cross.py" backend/artifacts/fw-layout-z5qdvj96
```

## 极限空间下的工具收纳与当前操作区域联合分配 · 2026-12-23

[验证记录](../../docs/plans/workbench-extreme-space-validation-2026-12-23.md) · [原图与数据](../../backend/artifacts/fw-layout-fs1_hqom/index.html)

仓库根运行首条命令可在新副本复跑旧对照与最终候选，退出时清理。入口保留旧反例的非零退出，候选分别看三个核验脚本以及逐组日志。以下只读重算命令使用原始批次。早期迭代的开发期探针不在复跑入口重复执行。

```bash
lab=prototype/workbench-layout-lab-20261221
bash "$lab/extreme.sh"
evidence=backend/artifacts/fw-layout-fs1_hqom
python3 "$lab/extreme-summary.py" "$evidence" final
python3 "$lab/extreme-geometry.py" "$evidence"
python3 "$lab/extreme-regression.py" "$evidence"
```

### 极窄空间的常用工具与更多工具

运行 `bash prototype/workbench-layout-lab-20261221/frequent.sh`。三项常驻为实验假设。已知选中卡进入放置模式后仍有提示相交和离屏，整体验证应返回非零。按本轮两份同构建证据复算如下。

```bash
python3 prototype/workbench-layout-lab-20261221/frequent-summary.py backend/artifacts/fw-layout-5g9evvnl backend/artifacts/fw-layout-mfa_gs8e
```

### 渐进式收纳与操作提示统一避让

运行 `bash prototype/workbench-layout-lab-20261221/progressive.sh`。会为上轮固定三项对照和当前原型分别运行提示检查，保留对照失败。按本次两份同构建证据复算如下。

```bash
python3 prototype/workbench-layout-lab-20261221/progressive-summary.py backend/artifacts/fw-layout-8cm9spdj backend/artifacts/fw-layout-fnzgms7f
```

### 多组工具栏动态空间共享与收纳优先级

运行 `bash prototype/workbench-layout-lab-20261221/shared.sh`。使用同一隔离构建，先测上一轮渐进收纳，再测动态借位，保留固定入口和键盘焦点的对照失败。只复算本次已保存证据时运行下列命令。

```bash
python3 prototype/workbench-layout-lab-20261221/shared-summary.py backend/artifacts/fw-layout-pdr7gfop
```

### 动态重排连续性与四层联合压力

执行 `bash prototype/workbench-layout-lab-20261221/continuity.sh`，先跑共享原型对照和连续性，再用同一候选跑联合压力。对照失败独立记录，首项候选未通过时停止。复算已保存的两项检查可执行下列命令。

```bash
python3 prototype/workbench-layout-lab-20261221/continuity-summary.py backend/artifacts/fw-layout-1wr_yyzy
```
