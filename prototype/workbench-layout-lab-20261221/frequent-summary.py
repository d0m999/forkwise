"""从两份同构建实验回执重算直达、焦点、业务操作、状态和剩余边界。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from playwright_counts import playwright_counts
import json,sys,stat,itertools
from pathlib import Path
ref,root=map(Path,sys.argv[1:])
def read(path):
    assert stat.S_ISREG(path.lstat().st_mode)
    return path.read_text()
def rows(folder,label,device,stage):
    p=folder/('A-'+label)/('mixed-'+device+'-zh.jsonl')
    return [v['data'] for v in map(json.loads,read(p).splitlines()) if v['stage']==stage]
for k in ['input.json','served.json','before.json']:
    assert read(ref/k)==read(root/k)
def costs(folder,label):
    result=[]
    for device in ('fine','touch'):
        stage=lambda k:rows(folder,label,device,k)
        assert stage('writes')==[[]] and stage('db')[0]['end']==stage('db')[0]['initial']
        assert len(stage('initial'))==len(stage('restored'))==6
        for a,b,r in zip(stage('initial'),stage('audit'),stage('restored')):
            w=a['w']
            assert r['w']==w==b['current']['screen'][0]
            tests={}
            for v in stage('cost'):
                if v['w']!=w:continue
                assert v['moves'][0]==0 and v['ok'] and v['activated'] and v['b']['hits']==9 and not v['b']['effective']
                assert v['i'] not in tests
                tests[v['i']]=[len(v['moves'])-1,v['opens']+1,v['back']]
            assert sorted(tests)==[0,4,5,10]
            result.append(dict(input=device,w=w,canvas=b['current']['canvas'],initial=a['direct'],cost=tests,
              restored=r['same'],x=[b['current']['actual']['x'],r['restored']['actual']['x']]))
    return dict(runs=result,activated=len(result)*4,restored=sum(a['restored']for a in result),
        oneTap=sum(v['cost'][k][:2]==[0,1] for v in result for k in (0,4,5)),
        gestures=sum(v['cost'][k][0] for v in result for k in (0,4,5)),
        videoGestures=sum(v['cost'][10][0] for v in result),videoTaps=sum(v['cost'][10][1] for v in result),
        directTools=sum(len(v['initial']) for v in result))
baseline=costs(ref,'baseline')
current=costs(root,'final-cost')
assert baseline['runs'][6]['cost'][10][0]==10
assert current['oneTap']==36 and current['videoGestures']==0
def get(group,key):
    return [v for device in ('fine','touch') for v in rows(root,'final-'+group,device,key)]
def complete(b,touch):
    return b['full'] and b['hits']==9 and not b['leak'] and (not touch or min(b['w'],b['h'])>=43.99)
checks=[]
for dev in ('touch','fine'):
    for d in rows(root,'final-state',dev,'audit'):
        t=d['tools'];v=d['current']
        if t['modal']:continue
        groups=t['groups']
        boxes={g['sel']:g['box'] for g in groups}
        boxes.update({k:t[k] for k in ('nav','save','attribution') if t.get(k)})
        overlap=[]
        for i,j in itertools.combinations(boxes,2):
            a,b=boxes[i],boxes[j]
            if min(a['right'],b['right'])>max(a['left'],b['left'])+.51 and min(a['bottom'],b['bottom'])>max(a['top'],b['top'])+.51:
                overlap.append((i,j))
        dock,quick=[g['box'] for g in groups[:2]]
        sizes=[b['label'] for g in groups for b in g['buttons'] if b['w'] and (b['leak'] or dev=='touch' and min(b['w'],b['h'])<43.99)]
        entry=v['entries']
        valid=d['stable'] and d['sameTools'] and d['visible'] and v['inside'] and not v['blocked'] and v['title'] and v['selected']==1 and len(entry)==4 and {e['side'] for e in entry if e['ok']}=={'left','right','top','bottom'}
        aligned=abs(dock['x']-quick['x'])<=1 and quick['bottom']<=dock['y'] and abs(dock['x']+dock['width']/2-v['canvas'][0]/2)<=1
        usable=all(d['access']) and groups[2]['buttons'][0]['ok'] and t['projects']['full']>0 and not t['railMiss']
        checks.append(dict(device=dev,w=v['screen'],valid=valid,overlap=overlap,sizes=sizes,aligned=aligned,usable=usable,partial=t['projects']['partial']))
cycles=get('repeat','cycle')
panels=get('panel','panel')
focus=get('panel','key')
neighbors=get('neighbors','pointer')
neighborFocus=get('neighbors','focus')
activation=get('actions','activation')
created=get('create','committed')
menus=get('menu','menu')
presets=get('actions','preset')
status={}
for k in 'actions create cost repeat state panel menu zoom matrix neighbors reselect manual target mixed'.split():
    s=read(root/('A-final-'+k)/'tests.log')
    status[k]=playwright_counts(s)
checksOK=[d for d in checks if all(d[k] for k in ('valid','aligned','usable')) and not d['overlap'] and not d['sizes']]
summary=dict(status=status,baseline=baseline,current=current,failedGeometry=[d for d in checks if d not in checksOK],
    active=len(checks),passedGeometry=len(checksOK),modal=sum(d['tools']['modal'] for d in get('state','audit')),
    partialNav=sum(bool(d['partial']) for d in checks),restored=sum(r['restored'] for r in get('state','return')),
    cycles=len(cycles),exactCycles=sum(d['exact'] and d['visible'] and d['stable'] for d in cycles),
    panels=len(panels),menuHits=sum(complete(b,j>=5) for j,d in enumerate(panels) for b in d['panel']['groups'][0]['buttons']),
    menuFocus=sum(d['ok'] for d in focus),closedTabSteps=sum(len(d['steps'])for d in get('panel','keys')),
    otherButtons=sum(d['n']-len(d['missed']) for d in neighbors),otherFocus=sum(d['ok'] for d in neighborFocus),
    activated=len(activation),focusAfterUse=sum(d['more']['focus']for d in activation),
    feedbackCovered=sum(bool(f['over'])for d in activation for f in d['feedback']),
    commands=[d['commands']for d in created],snapWrites=[d['writes']for d in get('actions','snap') if d['expected']=='true'],
    presets=sum(b['hits']==9 and not b['leak'] for d in presets for b in d['checks']),
    otherMenus=sum(d['opened'] and d['restored'] and d['focused'] and d['closed']for d in menus))
ok=(all(d=={'passed':2} for d in status.values()) and current['restored']==12 and len(checksOK)==len(checks)==62
    and summary['modal']==16 and summary['restored']==18 and len(cycles)==summary['exactCycles']==20
    and len(panels)==10 and all(d['stayed']for d in panels) and summary['menuHits']==110
    and len(focus)==summary['menuFocus']==150 and summary['closedTabSteps']==60
    and summary['otherButtons']==192 and len(neighborFocus)==summary['otherFocus']==336
    and len(activation)==summary['focusAfterUse']==14 and not summary['feedbackCovered'] and all(d['contained']for d in activation)
    and len(created)==2 and all(d['commands'].count('thought.create')==2 and d['commands'].count('connector.create')==1 for d in created)
    and summary['snapWrites']==[['PUT /api/workspace/appearance']*2]*2 and summary['presets']==28 and summary['otherMenus']==16)
hints={}
for step in ('before','after'):
    tests=[]
    for dev in ('fine','touch'):
        for d in rows(ref,step+'-hint',dev,'hint'):
            v=d['sample']
            tests.append(dict(input=dev,w=d['w'],onCard=sum(h['onCard']for h in v['hints']),
                  outside=[h['box']['x'] for h in v['hints'] if not h['inside']],titleHit=v['titleHit'],sameView=d['sameView']))
    hints[step]=dict(cases=tests,overlap=sum(d['onCard']>0 for d in tests),
        outside=sum(bool(d['outside'])for d in tests),center=sum(d['titleHit'] for d in tests))
    assert len(tests)==12
after=hints['after']
passed=(ok and not after['outside'] and not after['overlap'] and after['center']==12
        and all(d['sameView']for d in after['cases']) and playwright_counts(read(ref/'A-after-hint/tests.log'))=={'passed':2})
print(json.dumps(dict(passed=passed,toolbarAndRegression=ok,hints=hints,**summary),ensure_ascii=False,indent=2))
if not passed:sys.exit(1)
