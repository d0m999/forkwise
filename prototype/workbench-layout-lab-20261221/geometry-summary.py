"""Recompute independent geometry and reachability gates from raw Playwright samples."""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
import json,stat,sys
from pathlib import Path
from collections import Counter
def rows(p):
    assert stat.S_ISREG(p.lstat().st_mode)
    return list(map(json.loads,p.read_text().splitlines()))
def summary(root):
    total=Counter()
    worst=0
    details={}
    for p in sorted(root.glob('joint-*.stability.jsonl')):
        key=p.name.split('.')[0]
        events=rows(root/(key+'.jsonl'))
        data={a['stage']:a['data'] for a in events}
        assert data['reopened']==data['final']['final'] and not data['end']['errors']
        receipts={a['commandId']:a for a in data['reopened']['receipts']}
        ids={c['commandId'] for c in data['final']['cmds']}
        assert len(ids)==len(data['final']['cmds'])==len(data['final']['acks'])
        assert ids=={a['id'] for a in data['final']['acks']}
        assert all(a['status']==200 and receipts[a['id']]==a['value'].get('receipt',a['value']) for a in data['final']['acks'])
        total['commands']+=len(ids)
        item=data['reopened']['cards'][0]['item']
        total['directEdits']+=int(data['directEdit']['opened'])
        total['oldPointHits']+=int(data['originalPoint']['hit'])
        for a in data['layers']:
            total['layerSamples']+=1
            total['layerConflicts']+=sum(len(l['conflicts'])for l in a['layers'])
        c=Counter()
        misses=[]
        raw=rows(p)
        assert [a['action'] for a in raw]==['create','grow','expand','shrink','expand2','shrink2','burst','commit','ack','return','shorten','finish-short','undo','redo1','undo2','redo3','undo4','point-edit','film']
        for a in raw:
            c['faults']+=len(a['faults'])
            frames=a.get('frames',[])
            act=a['action']
            for i,f in enumerate(frames):
                c['samples']+=1
                g=f.get('geo')
                if not g:
                    c['notVisible']+=1
                    continue
                assert g['id']==item
                c['visible']+=1
                c['titleMiss']+=int(bool(f['misses']))
                c['lowerMiss']+=int(bool(g['point']))
                c['handles']+=len(g['handles'])
                c['handleMiss']+=sum(bool(h['blocked'])for h in g['handles'])
                c['edited']+=int(g['edit'])
                es=g['entries']
                c['entrySamples']+=len(es)
                if 'eligible' in g:
                    c['diagnosed']+=1
                    c['disagreement']+=int(g['eligible']!=bool(es))
                    c['state_'+g['reason']]+=1
                    if not es and g['selected'] and not g['disabled'] and not g['edit']:
                        c['between_'+g['reason']]+=1
                if not es:
                    reason='editing' if g['edit'] else 'unselected' if not g['selected'] else 'disabled' if g['disabled'] else 'between'
                    c['absent_'+reason]+=1
                else:
                    c['presentFrames']+=1
                    assert len(es)==4 and {e['side']for e in es}=={'top','bottom','left','right'}
                if act in ('commit','ack','return','finish-short','undo','redo1','undo2','redo3','undo4','point-edit') and i>=len(frames)-5:
                    c['tailFrames']+=1
                    c['missingInTail']+=int(not es)
                for e in es:
                    worst=max(worst,e['error'])
                    c['overHalfPixel']+=int(e['error']>.5)
                    c['bandOverlap']+=int(bool(e['overlap']))
                    c['lineOverlap']+=int(e['textOverlap'])
                    c['entryBlocked']+=int(bool(e['blocked']))
                    if e['error']>.5 or e['overlap']:
                        misses.append(dict(action=act,sample=i+1,entry=e))
        total.update(c)
        gestures=[a['data'] for a in events if a['stage']=='narrow-preview']
        nav=[a['data'] for a in events if a['stage']=='navStep']
        if gestures:
            assert {(g['lines'],g['side'])for g in gestures}=={(n,s)for n in [1,2]for s in ('top','bottom','left','right')}
            assert len(gestures)==8 and len([a for a in events if a['stage']=='narrow-cancel'])==2
            assert all(g['down']==['touch' if 'touch' in key else 'mouse',True,g['side']] for g in gestures)
            assert len(nav)==9 and all(g['btn']['hits']==9 and g['btn']['visible'] for g in nav)
            total['dragChecks']+=8
            total['tabStops']+=9
        details[key]=dict(counts=c,misses=misses,gestures=gestures,nav=nav,navSingle=data['history-0']['now']['navScroll'],
            navDouble=data['undone']['now']['navScroll'],lineRight=data['layers'][-1]['lines'][-1]['right'],
            noticeLeft=data['layers'][-1]['layers'][0]['box']['left'])
    assert len(details)==4
    gate=not any(total[k]for k in ('faults','handleMiss','titleMiss','lowerMiss','missingInTail','overHalfPixel','bandOverlap','lineOverlap','entryBlocked','layerConflicts')) and total['directEdits']==total['oldPointHits']==4 and total['tailFrames']==200
    return dict(root=str(root),summary=total,maxError=worst,details=details,geometryGate=gate)
if __name__=='__main__':
    result=summary(Path(sys.argv[1]))
    counts=result['summary']
    kind=sys.argv[2] if len(sys.argv)>2 else 'probe'
    assert kind in ('candidate','eligibility','probe')
    if kind=='candidate':
        result['geometryGate'] &= counts['dragChecks']==32 and counts['tabStops']==36
    if kind=='eligibility':
        result['geometryGate'] &= counts['visible']==counts['diagnosed'] and counts['disagreement']==0 and counts['presentFrames']>0
    print(json.dumps(result,ensure_ascii=False,indent=2))
    if not result['geometryGate']:sys.exit(1)
