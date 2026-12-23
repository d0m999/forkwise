"""复算工具相对位置、提示与实际溢出、导航、命中区和独立障碍。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from pathlib import Path
import sys,json,itertools,stat
root=Path(sys.argv[1])
result={}
for prefix in ['reference','v2-limit','final-limit']:
    checks=[]
    for f in sorted((root/('A-'+prefix)).glob('mixed-*.jsonl')):
        assert stat.S_ISREG(f.lstat().st_mode)
        touch='touch' in f.name
        for r in map(json.loads,f.read_text().splitlines()):
            if r['stage']!='audit':continue
            d=r['data'];v=d['current'];t=d['tools']
            if t['modal']:continue
            groups=t['groups']
            if any(not g.get('box')for g in groups):continue
            boxes={g['sel']:g['box'] for g in groups}
            boxes.update({n:t[n] for n in ['nav','save','attribution'] if t.get(n)})
            overlap=[]
            for i,j in itertools.combinations(boxes,2):
                a,b=boxes[i],boxes[j]
                if all(min(a[r],b[r])-max(a[l],b[l])>.51 for l,r in [('left','right'),('top','bottom')]):overlap.append([i,j])
            dock,quick=[g['box'] for g in groups[:2]]
            buttons=[b for g in groups for b in g['buttons']]
            checks.append(dict(touch=touch,key=d['key'],screen=v['screen'],overlap=overlap,
              center=dock['x']+dock['width']/2-v['canvas'][0]/2,left=dock['x']-quick['x'],gap=dock['y']-quick['bottom'],
              over=sum(g['max']>1 for g in groups),cues=[g['sel'] for g in groups if 'cue' in g and g['cue']!=(g['max']>1)],
              leaks=[b['label']for b in buttons if b['leak']],small=[b['label']for b in buttons if touch and min(b['w'],b['h'])<43.99],
              navPartial=t.get('projects',{}).get('partial'),navFull=t.get('projects',{}).get('full'),direct=sum(d['direct'])))
    if not checks:continue
    result[prefix]=dict(count=len(checks),centered=sum(abs(a['center'])<=1 for a in checks),
        aligned=sum(abs(a['left'])<=1 and a['gap']>=0 for a in checks),partial=sum(bool(a['navPartial']) for a in checks),
        overflow=sum(a['over'] for a in checks),cuesMiss=sum(len(a['cues'])for a in checks),
        direct=sum(a['direct']for a in checks),overlaps=sum(len(a['overlap'])for a in checks),
        small=sum(len(a['small'])for a in checks),leaks=sum(len(a['leaks'])for a in checks),checks=checks)
# 早期两轮未记录列表完整性和背景提示，未知值不得写成零。
for name in ['reference','v2-limit']:
    if name not in result or name=='reference' and any(row['navFull'] is not None for row in result[name]['checks']):continue
    result[name]['partial']=result[name]['cuesMiss']=None
    for row in result[name]['checks']:row['cues']=None
print(json.dumps(result,indent=2,ensure_ascii=False))
c=result['final-limit']
if not(c['count']==c['centered']==c['aligned']==62 and not any(c[k] for k in ['cuesMiss','overlaps','leaks','small'])):sys.exit(1)
