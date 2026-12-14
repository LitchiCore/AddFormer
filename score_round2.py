"""Evaluate every finished checkpoint. Predictions include the unaltered token sequence."""
import csv
import json
import time
import statistics
from collections import Counter
from pathlib import Path
import argparse
import hashlib

import torch

from addition import STOP,decode,expected,target
from challenge import read_cases
from inference import generate,load_model
from model import predict
from round2 import ROOT,ORDER,SEEDS,STEPS


def classify(a,b,seq,mode):
    label = target(a,b,mode)
    string = expected(a,b,mode)
    decoded = decode(seq,mode)
    assert (decoded==string)==(seq==label)
    ok = int(label==seq)
    # Position 1 is the first output token in the model's generation order.
    first_wrong = next((i+1 for i,(g,t) in enumerate(zip(seq,label)) if g!=t),0)
    if not ok and not first_wrong:
        first_wrong = min(len(label),len(seq))+1
    if mode=='A':
        unit_error = None if not decoded.isdigit() else int(decoded[-1]!=string[-1])
    else:
        unit_error = int(seq[0]!=label[0])
    kind = 'correct'
    if not ok:
        if STOP not in seq:
            kind='no_end'
        elif not decoded.isdigit():
            kind='invalid'
        elif len(decoded)!=len(string):
            kind='short' if len(decoded)<len(string) else 'long'
        else:
            kind='digit'
    high_only = int(kind in ('long','short') and
                    (decoded.endswith(string) or string.endswith(decoded)))
    return dict(tokens=' '.join(map(str,seq)),predicted=decoded,expected=string,
                correct=ok,first_wrong=first_wrong,units_wrong=unit_error,kind=kind,
                high_length_only=high_only)


def score(rows):
    counts = Counter(x['kind'] for x in rows)
    return dict(n=len(rows),right=counts['correct'],kinds=dict(counts),
                units_wrong=sum(x['units_wrong']==1 for x in rows),
                units_scored=sum(x['units_wrong'] is not None for x in rows),
                first_wrong=dict(Counter(x['first_wrong'] for x in rows if not x['correct'])),
                high_length_only=sum(x['high_length_only'] for x in rows))


def summarize(lines):
    main = [x for x in lines if x['suite'] in ('regression','long','extra')]
    stats={}
    for group in ('regression','long','extra'):
        sub=[x for x in lines if x['suite']==group]
        if sub:
            stats[group]=score(sub)
    for w in sorted({x['width'] for x in main}):
        part=[x for x in main if x['width']==w]
        stats[str(w)]=score(part)
        for equal in (True,False):
            sub=[x for x in part if (len(str(x['a']))==len(str(x['b'])))==equal]
            if sub:
                stats[f'{w}-'+('equal' if equal else 'mixed')]=score(sub)
    for suite in ('off','direct','relay'):
        special=[x for x in lines if x['suite']==suite]
        for n in (6,7):
            for k in range(1,6):
                part=[x for x in special if x['width']==n and x['k']==k]
                if part:
                    stats[f'{suite}-{n}-{k}']=score(part)
    return stats


def evaluate(folder,mode,cases,extra=False):
    path = folder/mode
    stem = 'extra' if extra else 'result'
    if (path/(stem+'.json')).exists():
        return
    tic=time.perf_counter()
    ckpt=path/f'step-{STEPS}.pt'
    rows=[(c['a'],c['b']) for c in cases]
    net=load_model(folder,mode,'cpu')
    # Preselected cases, independently recomputed by original full forward passes.
    sample_ids = ([0,1,1000,1001] if extra else
                  [0,4,100,1200,3050,6700,8509,8510,8511,8512,8513,9509,9510,11510,11511,
                   14511,21510,21511,22509,22510,23011,25022,27033,28509])
    sample=[rows[i] for i in sample_ids]
    cpu=predict(net,sample,mode,8)
    net.cuda()
    original=predict(net,sample,mode,8)
    outputs=list(generate(net,rows,128 if extra else 768))
    lines=[dict(**case,**classify(a,b,ds,mode)) for case,(a,b),ds in zip(cases,rows,outputs,strict=True)]
    cached=[lines[i]['predicted'] for i in sample_ids]
    check=dict(sample_ids=sample_ids,cpu=cpu,gpu=original,cached=cached,
               cpu_disagree=sum(x!=y for x,y in zip(cpu,cached)),
               cache_disagree=sum(x!=y for x,y in zip(original,cached)))
    assert not check['cache_disagree'],check
    fname=path/(stem+'.csv')
    with fname.open('w',newline='') as f:
        out=csv.DictWriter(f,fieldnames=lines[0])
        out.writeheader()
        out.writerows(lines)
    stats=summarize(lines)
    stats['check']=check
    stats['checkpoint_sha256']=hashlib.sha256(ckpt.read_bytes()).hexdigest()
    stats['csv_sha256']=hashlib.sha256(fname.read_bytes()).hexdigest()
    stats['seconds']=round(time.perf_counter()-tic,2)
    tmp=path/(stem+'.tmp')
    tmp.write_text(json.dumps(stats,indent=2))
    tmp.replace(path/(stem+'.json'))
    widths = ('50','100') if extra else ('regression','7','10','20')
    print(folder.name,mode,[(w,stats[w]['right']) for w in widths],
          'cpu_diff',check['cpu_disagree'],stats['seconds'],'s',flush=True)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--follow',action='store_true')
    args=parser.parse_args()
    torch.set_num_threads(2)
    cases=read_cases()
    main_rows=[x for x in cases if x['suite']!='extra']
    extras=[x for x in cases if x['suite']=='extra']
    assert len(main_rows)==28510 and len(extras)==2000
    for seed in SEEDS:
        folder=ROOT/str(seed)
        for mode in ORDER:
            limit=time.monotonic()+180
            while not (folder/mode/'complete').exists():
                if not args.follow:
                    return
                if time.monotonic()>limit:
                    raise TimeoutError((seed,mode))
                time.sleep(3)
            evaluate(folder,mode,main_rows)
    for mode in ORDER:
        correct=[json.loads((ROOT/str(seed)/mode/'result.json').read_text())['20']['right']
                 for seed in SEEDS]
        if statistics.median(correct)>=950:
            for seed in SEEDS:
                evaluate(ROOT/str(seed),mode,extras,extra=True)


if __name__=='__main__':
    main()

