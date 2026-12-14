"""Exploratory 2x2 experiment: fixed output width and rotary angle augmentation."""
import csv
import random
import json
import hashlib
from pathlib import Path

import torch

from addition import read_data,column_add,decode
from round2 import FIRST,ROOT,SEEDS,STEPS
from challenge import read_cases
from train import batches,run
from model import predict
from inference import load_model,generate
from score_round2 import classify,score

EXTRA = Path('runs/followup')
WIDTHS=(7,10,15,20)
HELDOUT_SEED=20261214


def holdout():
    seen={tuple(sorted((r['a'],r['b']))) for r in read_cases()}
    seen.update(tuple(sorted(pair)) for pair in read_data(FIRST,'test'))
    rng=random.Random(HELDOUT_SEED)
    rows=[]
    for n in WIDTHS:
        for i in range(1000):
            while True:
                k=n if i%2==0 else rng.randrange(1,n)
                a=rng.randrange(10**(n-1),10**n)
                b=rng.randrange(10**(k-1) if k>1 else 0,10**k)
                key=min(a,b),max(a,b)
                if key not in seen:
                    seen.add(key)
                    break
            if rng.randrange(2):
                a,b=b,a
            assert column_add(a,b)[0]==str(a+b)
            rows.append((a,b))
    return rows


def compare(seed,mode,rows):
    folder=(EXTRA if mode=='K' else ROOT)/str(seed)
    net=load_model(folder,mode)
    sample=[i*1000+j for i in range(len(WIDTHS)) for j in (0,1,2,3,501,502)]
    cpu=predict(net,[rows[i] for i in sample],mode,8)
    net.cuda()
    predictions=list(generate(net,rows))
    cached=[decode(predictions[i],mode) for i in sample]
    metrics={'cpu_diff':sum(a!=b for a,b in zip(cpu,cached)),'cpu_samples':len(cpu)}
    results=[]
    for (a,b),seq in zip(rows,predictions,strict=True):
        data=classify(a,b,seq,mode)
        n=len(str(max(a,b)))
        results.append(dict(a=a,b=b,width=n,answer=str(a+b),**data))
    for n in WIDTHS:
        part=[r for r in results if r['width']==n]
        metrics[n]=score(part)
        metrics[n]['final_column_first_error']=sum(r['first_wrong']==n+1 for r in part)
        metrics[n]['earlier']=sum(1<=r['first_wrong']<=n for r in part)
        metrics[n]['later']=sum(r['first_wrong']>n+1 for r in part)
    base=EXTRA/str(seed)
    with (base/(mode+'.csv')).open('w',newline='') as f:
        writer=csv.DictWriter(f,fieldnames=results[0])
        writer.writeheader()
        writer.writerows(results)
    (base/(mode+'.json')).write_text(json.dumps(metrics,indent=2))
    print(seed,mode,[metrics[n]['right'] for n in WIDTHS],metrics['cpu_diff'],flush=True)


def main():
    torch.set_num_threads(2)
    torch.cuda.set_stream(torch.cuda.Stream())
    EXTRA.mkdir(exist_ok=True,parents=True)
    rows=holdout()
    payload='a,b\n'+''.join(f'{a},{b}\n' for a,b in rows)
    meta=dict(heldout_seed=HELDOUT_SEED,widths=list(WIDTHS),training_seeds=list(SEEDS),
              cases_sha256=hashlib.sha256(payload.encode()).hexdigest(),
              code={k:hashlib.sha256(Path(k).read_bytes()).hexdigest() for k in
                    ['train.py','addition.py','model.py','followup.py']})
    if (EXTRA/'config.json').exists():
        assert meta==json.loads((EXTRA/'config.json').read_text())
    (EXTRA/'config.json').write_text(json.dumps(meta,indent=2))
    (EXTRA/'cases.csv').write_bytes(payload.encode())
    groups={key:read_data(FIRST,key) for key in ('train','val')}
    for seed in SEEDS:
        base=EXTRA/str(seed)
        base.mkdir(exist_ok=True)
        if not (base/'K'/'complete').exists():
            order=batches(groups['train'],STEPS,seed)
            conf=json.loads((ROOT/str(seed)/'config.json').read_text())
            assert hashlib.sha256(order.tobytes()).hexdigest()==conf['order_sha256']
            print('Training K',seed,flush=True)
            run(base,'K',groups,order,'cuda',seed)
            (base/'K'/'complete').write_text('ok')
            torch.cuda.empty_cache()
    for seed in SEEDS:
        for mode in 'DFJK':
            assert ((EXTRA if mode=='K' else ROOT)/str(seed)/mode/'complete').exists()
            compare(seed,mode,rows)


if __name__=='__main__':
    main()

