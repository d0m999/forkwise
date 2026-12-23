"""独立入口导入时先确认实验断言有效。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')

import json
import os
from pathlib import Path
import stat


def check_root(work):
    if work.parent != Path('/private/tmp') or not work.name.startswith('fw-layout-'):
        raise ValueError(f'不在实验临时目录内：{work}')
    entry = work.lstat()
    if not stat.S_ISDIR(entry.st_mode) or entry.st_uid != os.getuid():
        raise ValueError(f'实验根目录类型或用户不符：{work}')
    owner = work / 'owner.json'
    entry = owner.lstat()
    if not stat.S_ISREG(entry.st_mode) or entry.st_nlink != 1 or entry.st_uid != os.getuid():
        raise ValueError(owner)
    root = Path(__file__).resolve().parents[2]
    if json.loads(owner.read_text()) != dict(root=str(root), uid=os.getuid(), id=work.name):
        raise ValueError(f'实验目录归属不符：{work}')
