# Issue tracker

- 类型：GitHub Issues
- 仓库：`d0m999/forkwise`
- 入口：https://github.com/d0m999/forkwise/issues
- PRs as a request surface: off

## 读写方式

使用已授权的 GitHub connector；具备已登录的 CLI 环境时，可使用 `gh issue`，并显式指定 `--repo d0m999/forkwise`。创建、修改、评论和关闭均遵守本次用户授权；配置本文件本身不授权发布事项。

读取用 `--json`：`gh issue view <n> --json number,title,body,labels,comments`；列表按 `--label` / `--state` 过滤。只往本仓库建事项；fork 或克隆里 `gh` 可能默认指向上游父仓库，故首次 `gh issue create` 前用 `gh repo view --json nameWithOwner` 核对目标，不是本仓库时先停下确认。

裸编号 `#N` 属于本仓库。先核实它是 issue 还是 PR；日常分诊队列只纳入 issues，用户明确指定的 PR 可单独处理。规格与工单发布前先搜索现有事项，保留既有讨论和依赖，避免重复创建。

## 依赖与关闭

- **父子事项**：`gh issue create --parent <parent>` 或 `gh issue edit <parent> --add-sub-issue <child>`（gh 2.94+）。旧版 gh 走 `repos/<owner>/<repo>/issues/<parent>/sub_issues`，`sub_issue_id` 传子事项的数据库 id。不支持子事项时，在子事项正文首行写 `Part of #<parent>`。
- **阻塞**：用 GitHub 原生依赖，`gh issue create --blocked-by <n>,<n>` 或 `gh issue edit <child> --add-blocked-by <blocker>`（gh 2.94+）。旧版 gh 走 `repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by`，其中 `issue_id` 传阻塞方的**数据库 id**（`gh api repos/<owner>/<repo>/issues/<n> --jq .id`），不是 `#number` 或 `node_id`。不可用时退化为正文首行 `Blocked by: #<n>, #<n>`。所有阻塞方关闭才算解除。
- **数开放阻塞**：`gh api repos/<owner>/<repo>/issues/<n> --jq .issue_dependencies_summary.blocked_by`（只计未关闭的，0 表示可开工）。`gh issue view <n> --json blockedBy` 会带出已关闭的阻塞方，需按 `state == "OPEN"` 过滤后再计数。
- **关闭**：先 `gh issue comment <n> --body "..."` 写说明，再 `gh issue close <n>`。对已关闭事项执行 `gh issue close --comment` 会丢掉评论但仍然退出 0，不能当作写入成功。
- **PR 读取**（`PRs as a request surface` 为 on 时）：先 `gh pr view <number>` 取正文，再 `gh pr view <number> --comments` 取评论（非 TTY 下 `--comments` 只打印评论、不含正文），diff 用 `gh pr diff <number>`。列外部 PR 时按 `author_association` 排除 OWNER / MEMBER / COLLABORATOR。

## 内容边界

仓库现有隐私规则继续适用。引用私有 PRD、计划或研究结论时，先核实当前任务授权与接收范围；不能因选用了 GitHub Issues 就把私有正文复制到远端。未确认的产品提案保留待决定状态。
