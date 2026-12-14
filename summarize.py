"""Audit saved predictions and aggregate performance across matched seeds."""
from collections import Counter,defaultdict
import csv
import hashlib
import json
from pathlib import Path
from statistics import median

from addition import ALL_MODES, STOP, expected
from round2 import ROOT, SEEDS, STEPS
from challenge import read_cases

LABELS = dict(zip(ALL_MODES,['普通正序','答案逆序','全部逆序','数位对齐','只补加数','只补答案',
                             '两端补零','更改编号','算盘式嵌入','随机缩放']))
OUTPUT = Path('results')


def read_results(root=ROOT,modes=ALL_MODES,seeds=SEEDS):
    return {m:[json.loads((root/str(seed)/m/'result.json').read_text()) for seed in seeds]
            for m in modes}


def audit(root=ROOT,modes=ALL_MODES,seeds=SEEDS):
    cases = [c for c in read_cases(root) if c['suite']!='extra']
    keys={(min(c['a'],c['b']),max(c['a'],c['b'])) for c in cases}
    assert len(keys)==len(cases)==28510
    results=read_results(root,modes,seeds)
    checks=Counter()
    for m in modes:
        for seed,stats in zip(seeds,results[m]):
            path=root/str(seed)/m
            csv_path=path/'result.csv'
            assert hashlib.sha256(csv_path.read_bytes()).hexdigest()==stats['csv_sha256']
            assert hashlib.sha256((path/f'step-{STEPS}.pt').read_bytes()).hexdigest()==stats['checkpoint_sha256']
            check=stats['check']
            checks['cpu_diff']+=check['cpu_disagree']
            checks['cache_diff']+=check['cache_disagree']
            checks['samples']+=len(check['cpu'])
            counts=Counter()
            with csv_path.open() as f:
                for case,line in zip(cases,csv.DictReader(f),strict=True):
                    assert int(line['id'])==case['id'] and int(line['a'])==case['a'] and int(line['b'])==case['b']
                    ans=str(int(line['a'])+int(line['b']))
                    if m in 'FGH':
                        ans=ans.zfill(int(line['width'])+1)
                    label=ans if m=='A' else ans[::-1]
                    truth=' '.join([*label,str(STOP)])
                    ok=int(truth==line['tokens'])
                    assert ok==int(line['correct']) and line['expected']==ans
                    key=line['width'] if line['suite'] in ('regression','long') else '-'.join(
                        [line['suite'],line['width'],line['k']])
                    counts[key]+=ok
                    checks['predictions']+=1
                for key in counts:
                    assert counts[key]==stats[key]['right']
            checks['checkpoints']+=1
    return checks


def pc(stat):
    return 100*stat['right']/stat['n']


def values(res,mode,key):
    return [pc(s[str(key)]) for s in res[mode]]


def center(res,mode,key):
    return median(values(res,mode,key))


def limit(res,mode):
    last=6
    for n in range(7,21):
        if center(res,mode,n)<95:
            break
        last=n
    return last


def write_csv(path,rows):
    with path.open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=rows[0])
        w.writeheader()
        w.writerows(rows)


def export(res,out=OUTPUT,seeds=SEEDS):
    out.mkdir(exist_ok=True)
    overview=[]
    grouped=[]
    for m in res:
        for key,stat in res[m][0].items():
            if not isinstance(stat,dict) or 'right' not in stat:
                continue
            scores=values(res,m,key)
            row={'组别':m,'设置':LABELS[m],'子集':key,'每次题数':stat['n']}
            row.update({f'种子{s}正确数':r[key]['right'] for s,r in zip(seeds,res[m])})
            row.update({'中位正确率%':round(median(scores),4),'最低%':round(min(scores),4),
                        '最高%':round(max(scores),4)})
            overview.append(row)
        for seed,run in zip(seeds,res[m]):
            for w in range(1,21):
                data=run[str(w)]
                count=data['kinds']
                grouped.append({'组别':m,'种子':seed,'位数':w,'题数':data['n'],'整题答对':data['right'],
                                '错在第一步':data['first_wrong'].get('1',0),
                                '可评分个位':data['units_scored'],'个位不符':data['units_wrong'],
                                '同长度数字错误':count.get('digit',0),'输出过短':count.get('short',0),
                                '输出过长':count.get('long',0),'缺结束符':count.get('no_end',0),
                                '无效数字串':count.get('invalid',0),'其中只差高位长度':data['high_length_only'],
                                **{f'第{i}步首次出错':data['first_wrong'].get(str(i),0) for i in range(1,23)}})
    write_csv(out/'scores.csv',overview)
    write_csv(out/'errors.csv',grouped)


def show(res):
    for m in res:
        print(m, ' '.join(f'{center(res,m,k):.2f}' for k in ['regression',7,10,12,15,20,'long']),
              'limit',limit(res,m),'20d',values(res,m,'20'))


if __name__=='__main__':
    checks=audit()
    print(checks)
    res=read_results()
    export(res)
    show(res)
    (OUTPUT/'audit.json').write_text(json.dumps(checks,indent=2))

