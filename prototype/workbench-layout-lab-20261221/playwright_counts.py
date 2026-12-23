"""保留所有 Playwright 终态；空结果不能作为通过证据。"""
import re


def playwright_counts(log):
    counts = {label: int(count) for count, label in re.findall(
        r'^  (\d+) (passed|failed|skipped|interrupted|flaky|did not run)\b', log, re.M
    )}
    fatal = re.search(r'^  (\d+) (?:error was|errors were) not a part of any test\b', log, re.M)
    if fatal:
        counts['errors'] = int(fatal[1])
    # 旧批次只有报告文本；新批次还记录进程终态。保留负对照已有的 failed 计数。
    exit_code = re.search(r'^实验进程退出码：(-?\d+)$', log, re.M)
    if exit_code:
        code = int(exit_code[1])
        if code and not (code == 1 and counts.get('failed')):
            counts['exitCode'] = code
    return counts
