"""对应同一次运行的分组回执。对照的失败作为反例，不计入候选通过数。"""
import lab_guard
from playwright_counts import playwright_counts
import json,sys,stat,itertools
from pathlib import Path
ref=Path(sys.argv[1])
root=Path(sys.argv[2]) if len(sys.argv)>2 else ref
# 最终修订仅在空选且存在纯说明时增加卡面障碍。其余路径可复用同构建、同探针的上轮证据。
reused={'final-'+name for name in 'state panel menu zoom matrix neighbors reselect manual edge'.split()}
def source(group):
    return ref if group.startswith('before-') or group in reused else root
def read(p):
    assert stat.S_ISREG(p.lstat().st_mode)
    return p.read_text()
def rows(group,key,device=None):
    result=[]
    for mode in ([device] if device else ['fine','touch']):
        path=source(group)/('A-'+group)/('mixed-'+mode+'-zh.jsonl')
        result.extend(d['data'] for d in map(json.loads,read(path).splitlines()) if d['stage']==key)
    return result
def get(group,key):return rows('final-'+group,key)
def hit(b,touch):
    return b['full'] and b['hits']==9 and not b['leak'] and (not touch or min(b['w'],b['h'])>=43.99)
def measure(label):
    runs=[]
    for dev in ['fine','touch']:
        def stage(k):return rows(label,k,dev)
        assert stage('writes')==[[]] and stage('db')[0]['initial']==stage('db')[0]['end']
        assert len(stage('cost'))==24 and len(stage('restored'))==len(stage('audit'))==6
        for d,r in zip(stage('audit'),stage('restored')):
            w=d['current']['screen'][0]
            assert r['w']==w
            tests=[t for t in stage('cost') if t['w']==w]
            assert sorted(t['i']for t in tests)==[0,4,5,10]
            direct=[[b['label'] for b in g['buttons'] if hit(b,dev=='touch') and not b['effective']] for g in d['tools']['groups']]
            for t in tests:
                assert t['moves']==[0] and t['activated'] and hit(t['b'],dev=='touch') and not t['b']['effective']
                assert (t['opens']==0)==(t['label'] in direct[0])
            runs.append(dict(dev=dev,w=w,canvas=d['current']['canvas'],direct=direct,counts=list(map(len,direct)),
                high=sum(not t['opens']for t in tests if t['i']!=10),opens=sum(t['opens'] for t in tests),restored=r['same']))
    return dict(runs=runs,counts=[sum(g)for g in zip(*(d['counts'] for d in runs))],
        high=sum(d['high']for d in runs),opens=sum(d['opens']for d in runs),restored=sum(d['restored']for d in runs))
def hints(side):
    a=rows(side+'-hint','hint')
    assert len(a)==12
    return dict(overlap=sum(any(h['onCard']>0 for h in d['sample']['hints']) for d in a),
        outside=sum(any(not h['inside'] for h in d['sample']['hints'])for d in a),
        center=sum(d['sample']['titleHit']for d in a),stable=sum(d['sameView']for d in a))
def notices(group):
    a=rows(group,'notice')
    bad=[d for d in a if not (d['ok'] and d['stable'] and d['presence'] and d['layers'] and
        all(l['inside'] and not l['leak'] and not l['over'] for l in d['layers']))]
    return dict(total=len(a),failed=len(bad),misses=[d['key']for d in bad],tips=sum(l['tip'] for d in a for l in d['layers']),
        minFont=min(l['font'] for d in a for l in d['layers']))
# 先核对进程终态。对照可以复现预期失败，但采样写完后进程仍可能中断。
controls = {}
for group, expected, code in (
    ('before-cost', {'passed': 2}, 0),
    ('before-hint', {'failed': 2}, 1),
    ('before-notice', {'failed': 2}, 1),
):
    batch = ref / ('A-' + group)
    log = read(batch / 'tests.log')
    controls[group] = playwright_counts(log)
    # worker 意外退出也会被 Playwright 计作 failed，主进程仍返回 1。
    if 'worker process exited unexpectedly' in log:
        sys.exit(f'对照批次终态异常：{group}，Playwright worker 意外退出')
    # 退出码记录和 playwright_counts.py 同版引入；此前的历史回执只有报告文本。
    _, marker, actual = log.rstrip().rpartition('实验进程退出码：')
    legacy = not marker and 'playwright_counts.py' not in json.loads(read(batch / 'lab.json'))
    if controls[group] != expected or (not legacy and actual != str(code)):
        sys.exit(f'对照批次终态异常：{group}，实收 {controls[group]}、退出码 {actual if marker else "缺失"}，'
                 f'预期 {expected}、退出码 {code}')

widths = [800, 521, 820, 900, 641, 1280]
expected_notices = ['lock-800', *(f'place-{width}' for width in widths)]
for stage, field, expected in [('notice', 'key', expected_notices), ('hint', 'w', widths)]:
    for device in ('fine', 'touch'):
        sampled = [item[field] for item in rows('before-' + stage, stage, device)]
        if sorted(sampled) != sorted(expected):
            sys.exit(f'对照采样不完整：before-{stage} {device}，实收 {sampled}')

baseline=measure('before-cost')
current=measure('final-cost')
before=hints('before')
after=hints('after')
notice=notices('final-notice')
transitions=notices('final-transition')
assert baseline['counts'][0]==52 and before['overlap']==5 and before['outside']==1
assert current['high']==baseline['high']==36
assert all(a['w']==b['w'] and a['dev']==b['dev'] and set(a['direct'][0])<=set(b['direct'][0]) for a,b in zip(baseline['runs'],current['runs']))
for key in ['input.json','served.json','before.json','control.sha256']:
    assert read(ref/key)==read(root/key)
def hashes(p):
    return {line.split()[1]:line.split()[0] for line in read(p/'final.sha256').splitlines()}
prev,final=hashes(ref),hashes(root)
assert {n for n in prev.keys()|final.keys() if prev.get(n)!=final.get(n)}<={'overlay-fit.ts','progressive-empty.spec.ts'}
statuses={}
for lab in ('actions empty create cost repeat notice transition state panel menu zoom matrix neighbors reselect manual target mixed edge').split()+['hint']:
    name='after-hint' if lab=='hint' else 'final-'+lab
    data=read(source(name)/('A-'+name)/'tests.log')
    result=playwright_counts(data)
    statuses[lab]=dict(result=result,root=source(name).name,verification='REUSED' if source(name)!=root else 'EXECUTED')
empty=notices('final-empty')
allOK=all(v['result']==dict(passed=2) for v in statuses.values())
states=[]
for device in ('fine','touch'):
    for row in rows('final-state',key='audit',device=device):
        t=row['tools'];v=row['current']
        if t['modal']:continue
        groups=t['groups']
        boxes={g['sel']:g['box']for g in groups}
        boxes.update({k:t[k] for k in ('nav','save','attribution') if t.get(k)})
        conflicts=[]
        for (k,a),(j,b) in itertools.combinations(boxes.items(),2):
            if min(a['right'],b['right'])>max(a['left'],b['left'])+.51 and min(a['bottom'],b['bottom'])>max(a['top'],b['top'])+.51:conflicts.append([k,j])
        dock,quick=[g['box']for g in groups[:2]]
        valid=row['stable'] and row['sameTools'] and row['visible'] and all(row['access']) and not conflicts and groups[2]['buttons'][0]['ok']
        valid=valid and abs(dock['x']-quick['x'])<=1 and quick['bottom']<=dock['top'] and abs(dock['x']+dock['width']/2-v['canvas'][0]/2)<=1
        states.append(dict(valid=valid,w=v['screen'],device=device,conflicts=conflicts,partial=t['projects']['partial']))
points={}
for device in ('fine','touch'):
    def each(key):return rows('final-edge',key,device)
    cuts=each('breakpoints')[0]['edges']
    edges=each('edge')
    for d in (1,-1):
        widths={e['w']for e in edges if e['dir']==d}
        assert all({x-1,x,x+1}<=widths for x in cuts)
    points[device]=dict(window=cuts,canvas=[x-400 for x in cuts],samples=len(edges),valid=sum(e['valid']for e in edges),focus=sum(e['ok']for e in each('focusEdge')))
folds=[f for f in get('panel','fold') if f['folded']]
panels=get('panel','panel')
disclosed=sum(len(f['low']) for f in folds)
menuHits=sum(hit(b,dev=='touch')for dev in ('fine','touch')for d in rows('final-panel','panel',dev)for b in d['panel']['groups'][0]['buttons'])
keys=get('panel','key')
other=get('neighbors','pointer')
focus=get('neighbors','focus')
cycles=get('repeat','cycle')
db=get('create','committed')
activations=get('actions','activation')
out=dict(status=statuses,controls=controls,baseline=baseline,current=current,before=before,after=after,
    beforeNotice=notices('before-notice'),notice=notice,transition=transitions,empty=empty,breakpoints=points,
    geometry=len(states),geometryFailures=[d for d in states if not d['valid']],partial=sum(bool(d['partial'])for d in states),
    returns=sum(d['restored'] for d in get('state','return')),modal=sum(d['tools']['modal'] for d in get('state','audit')),
    fold=len(folds),disclosed=disclosed,menuHits=menuHits,openedFocus=sum(d['ok']for d in keys),
    closedSteps=sum(len(d['steps'])for d in get('panel','keys')),neighbors=sum(d['n']-len(d['missed']) for d in other),
    otherFocus=sum(d['ok']for d in focus),exact=sum(d['stable'] and d['exact'] and d['visible']for d in cycles),
    activations=len(activations),creation=[d['commands']for d in db],switches=sum(d['indicated']for d in get('transition','switch')))
out['passed']=bool(allOK and current['restored']==12 and current['counts'][0]>baseline['counts'][0] and
    after==dict(overlap=0,outside=0,center=12,stable=12) and all(n['total']==count and n['failed']==0 for n,count in [(notice,14),(transitions,18),(empty,8)])
    and len(states)==62 and not out['geometryFailures'] and out['returns']==18 and out['modal']==16
    and all(p['samples']==p['valid'] and p['focus']==len(p['window'])==7 for p in points.values())
    and len(folds)==len(panels) and all(d['stayed']for d in panels) and menuHits==len(folds)*11
    and len(keys)==out['openedFocus']==2*disclosed-len(folds) and out['closedSteps']==2*(len(folds)*11-disclosed)
    and out['neighbors']==192 and out['otherFocus']==len(focus)==336 and len(cycles)==out['exact']==20
    and len(activations)==14 and all(d['contained']and d['more']['focus'] for d in activations) and out['switches']==4
    and len(db)==2 and all(d['commands'].count('thought.create')==2 and d['commands'].count('connector.create')==1 for d in db))
print(json.dumps(out,ensure_ascii=False,indent=2))
if not out['passed']:sys.exit(1)
