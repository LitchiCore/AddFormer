"""Verify the separate holdout, tabulate results, and contrast the final carry slot."""
import csv
import json
import hashlib
from statistics import median

from followup import EXTRA,WIDTHS,SEEDS
from addition import STOP
from summarize import OUTPUT,write_csv


def verify():
    payload=(EXTRA/'cases.csv').read_bytes()
    assert hashlib.sha256(payload).hexdigest()==json.loads((EXTRA/'config.json').read_text())['cases_sha256']
    cases=list(csv.DictReader(payload.decode().splitlines()))
    assert len(cases)==4000
    summary=[]
    diffs=0
    for m in 'DFJK':
        for seed in SEEDS:
            folder=EXTRA/str(seed)
            scores=json.loads((folder/(m+'.json')).read_text())
            diffs+=scores['cpu_diff']
            with (folder/(m+'.csv')).open() as f:
                results=list(csv.DictReader(f))
            for r,q in zip(results,cases,strict=True):
                assert (r['a'],r['b'])==(q['a'],q['b'])
                a,b=int(r['a']),int(r['b'])
                n=max(len(r['a']),len(r['b']))
                label=str(a+b).zfill(n+1 if m in 'FK' else 0)
                expected=[int(v) for v in label[::-1]]+[STOP]
                got=list(map(int,r['tokens'].split()))
                assert int(r['correct'])==int(got==expected)
                error=next((j for j,pair in enumerate(zip(got,expected),1) if pair[0]!=pair[1]),0)
                assert error==int(r['first_wrong'])
            for n in WIDTHS:
                data=scores[str(n)]
                rows=[r for r in results if int(r['width'])==n]
                assert data['n']==len(rows)==1000
                assert data['right']==sum(int(r['correct']) for r in rows)
                assert data['right']+data['earlier']+data['final_column_first_error']+data['later']==1000
                summary.append({'组别':m,'种子':seed,'位数':n,'题数':1000,
                                '正确':data['right'],'较低数位首次出错':data['earlier'],
                                '预留进位或结束位置首次出错':data['final_column_first_error'],
                                '以后首次出错':data['later']})
    OUTPUT.mkdir(exist_ok=True)
    write_csv(OUTPUT/'followup.csv',summary)
    print('Verified',len(cases)*12,'CPU differences',diffs)
    for m in 'DFJK':
        group=[r for r in summary if r['组别']==m]
        print(m,{n:[r['正确'] for r in group if r['位数']==n] for n in WIDTHS})
        last=[r for r in group if r['位数']==20]
        print('20-digit totals', {k:sum(r[k] for r in last) for k in list(last[0])[3:]})
    return summary


if __name__=='__main__':
    verify()

