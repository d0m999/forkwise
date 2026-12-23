"""复核停稳后的按钮、边界和混合输入。只要焦点或菜单被挡，就返回非零。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
import json,sys,stat,math
from collections import Counter
from pathlib import Path

def read(p):
    assert stat.S_ISREG(p.lstat().st_mode)
    return p.read_text()

def events(p):
    return [(e['stage'],e['data']) for e in map(json.loads,read(p).splitlines())]

def panes(path,kind):
    counts=Counter()
    starts={}
    for f in sorted(path.glob('joint-*-??.jsonl')):
        rows=events(f)
        data=dict(rows)
        final=data['final']
        assert not final['errors'] and final['final']==data['reopened']
        acks=final['acks']
        receipts={r['commandId']:r for r in data['reopened']['receipts']}
        assert len(acks)==len(final['cmds'])==8
        assert {a['id'] for a in acks}=={c['commandId'] for c in final['cmds']}
        assert all(a['status']==200 and receipts[a['id']]==a['value'].get('receipt',a['value']) for a in acks)
        for stage,v in rows:
            if stage=='visited':
                assert sorted(v['visited'])==list(range(v['total']))
                counts['reachable']+=v['total']
            if stage=='resume':
                assert v['keyboard'][0]['full'] and v['keyboard'][0]['hits']==9
                counts['tabRescues']+=1
            if stage=='lock':
                assert not v['overlap'] and v['rect']['width']==v['rect']['height']==16
                counts['locks']+=1
            if stage=='pointerMenu': counts['pointerMenus']+=1
            if stage=='boundary':
                x=v['extra']
                assert not x['blocked'] and len(x['portals'])==4 and all(h['ok'] for h in x['portals'])
                counts['boundaries']+=1
            if not stage.startswith('compact-'):continue
            if kind=='edges' and '-edge-' not in stage:continue
            assert v['pinned'] and not v['issues'] and not v['railMiss']
            counts['samples']+=1
            counts['outerScroll']+=int(v['external']>0)
            bs=[b for g in v['panes'] for b in g['buttons']]
            counts['partial']+=sum(b['partial'] for b in bs)
            counts['covered']+=sum(b['full'] and b['hits']!=9 for b in bs)
            counts['textLeak']+=sum(b['textLeak'] for b in bs)
            counts['hiddenFocusSamples']+=sum(b['focus'] and not b['full'] for b in bs)
            if '-key-' in stage:
                assert len([b for b in bs if b['focus'] and b['full'] and b['hits']==9])==1
                counts['keyStops']+=1
            if stage.endswith('-restore'):
                b=v['panes'][0]['buttons'][-1]
                counts['restoredVisible']+=int(b['focus'] and b['full'] and b['hits']==9)
            if stage.endswith('-start'):
                starts[f.stem+'-'+stage.split('-')[1]]=dict(outer=v['external'],inner=v['internal'],projects=v['projects'],
                    shown=[sum(b['full'] and b['hits']==9 for b in g['buttons']) for g in v['panes']])
            if '-edge-' in stage:
                assert v['internal']>0 and v['projects']>0
                assert len([b for b in v['panes'][3]['buttons'] if b['full'] and b['hits']==9])==2
    assert counts['samples'] and (len(starts)==8 or counts['boundaries']==64)
    return dict(counts=counts,starts=starts)

def menus(root):
    result={}
    for p in sorted((root/'A-menu').glob('joint-*-??.jsonl')):
        for s,r in events(p):
            if s!='menuAudit':continue
            assert len(r['items'])==4
            result[p.stem+'-'+str(r['lines'])]=[b['hits'].count('self') for b in r['items']]
            assert all(h in ('navigation','self') for b in r['items'] for h in b['hits'])
    assert len(result)==8
    return result

if __name__=='__main__':
    root=Path(sys.argv[1])
    out={k:panes(root/('A-'+k),k) for k in ('keyboard','edges','gestures')}
    assert out['keyboard']['counts']['keyStops']==352 and out['edges']['counts']['boundaries']==64
    assert out['gestures']['counts']['reachable']==192 and out['gestures']['counts']['locks']==8
    gap=[]
    for f in (root/'A-geometry').glob('joint-*-??.jsonl'):
        for frame in dict(events(f))['layers']:
            for el in frame['layers']:
                b=el['box']
                for line in frame['lines']:
                    gap.append(math.hypot(max(b['left']-line['right'],line['left']-b['right'],0),
                                          max(b['top']-line['bottom'],line['top']-b['bottom'],0)))
    out['minGap']=min(gap)
    out['menuHits']=menus(root)
    out['mixed']={}
    for f in sorted((root/'A-focus').glob('joint-touch-??.jsonl')):
        rows=events(f)
        out['mixed'][f.stem]=dict(enterFromHidden=sum(s=='enter' and v['opened'] and not v['trigger']['full'] for s,v in rows),
            escapeVisible=sum(s=='escape' and v['trigger']['full'] and v['trigger']['focus'] for s,v in rows),
            undoHits=dict(rows)['compact-1-unlocked']['panes'][1]['buttons'][0]['hits'],completed='reopened' in dict(rows))
    assert len(out['mixed'])==2
    out['gate']=all(not out[k]['counts'][n] for k in ('keyboard','edges','gestures')
        for n in ('outerScroll','partial','covered','textLeak','hiddenFocusSamples')) and all(
        min(x)==9 for x in out['menuHits'].values()) and all(v['completed'] and not v['enterFromHidden'] for v in out['mixed'].values())
    if len(sys.argv)>2:
        base=Path(sys.argv[2])
        out['control']=panes(base/'A-baseline','keyboard')
        out['controlMenus']=menus(base)
    print(json.dumps(out,indent=2))
    if not out['gate']:sys.exit(1)
