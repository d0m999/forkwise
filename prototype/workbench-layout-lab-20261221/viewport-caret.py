"""只读比较同一标题的原图，列出文本区内连续改变的竖线，不改图。"""
import lab_guard
import json, math, stat, sys
from pathlib import Path
from PIL import Image

results = {}
for source in sorted(Path(sys.argv[1]).glob('*-??.jsonl')):
    assert stat.S_ISREG(source.lstat().st_mode)
    rows = {j['stage']:j['data'] for j in map(json.loads,source.read_text().splitlines())}
    band = rows['editing']['band']
    def pixels(stage):
        file = source.with_name(source.stem+'-'+stage+'.png')
        assert stat.S_ISREG(file.lstat().st_mode)
        with Image.open(file) as image:
            return image.convert('RGB').load()
    hidden = pixels('hidden')
    result = {}
    for stage in ['input','home']:
        actual = pixels(stage)
        changed = []
        for x in range(math.floor(band['left'])-1,math.ceil(band['right'])+1):
            ys = [y for y in range(math.floor(band['top']),math.ceil(band['bottom'])) if actual[x,y]!=hidden[x,y]]
            if ys:
                changed.append([x,min(ys),max(ys),len(ys)])
        result[stage] = changed
    results[source.stem] = result
print(json.dumps(results, ensure_ascii=False,indent=1))
