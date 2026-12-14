"""Score free-running generation. Write auditable rows for the course report."""
from collections import Counter
import csv
import json
from pathlib import Path
import random
import sys

import torch
from addition import SEED, column_add, read_data, prompt
from model import Adder, predict


def paired(seen):
    """Six-digit inputs and answers, changing only the units digit."""
    rng = random.Random(SEED+1)
    rows = []
    for length in range(1,6):
        accepted = 0
        while accepted < 300:
            a = b = 0
            for i in range(6):
                low = int(i==5)
                total = 9 if i<length else rng.randint(low*2,8)
                x = rng.randint(low,min(8 if i==0 else 9,total-low))
                a += x*10**i
                b += (total-x)*10**i
            keys = {tuple(sorted((v,b))) for v in (a,a+1)}
            if keys & seen:
                continue
            seen.update(keys)
            assert column_add(a,b)[1:]==(0,0)
            assert column_add(a+1,b)[1:]==(length,length)
            rows.extend([(a,b),(a+1,b)])
            accepted += 1
    return rows


def measure(rows,guesses):
    lines = []
    for (a,b),g in zip(rows,guesses):
        true,count,chain = column_add(a,b)
        assert true==str(a+b)
        hit = sum(x==y for x,y in zip(true[::-1],g[::-1])) if g.isdigit() else 0
        kind = ('correct' if g==true else 'format' if not g.isdigit() else
                'short' if len(g)<len(true) else 'long' if len(g)>len(true) else
                'one_digit' if hit+1==len(true) else 'multi_digit')
        lines.append(dict(a=a,b=b,width=len(str(max(a,b))),carry=count,chain=chain,
                          true=true,predicted=g,correct=int(true==g),digits_ok=hit,
                          digits_total=max(len(true),len(g) if g.isdigit() else 0),kind=kind))
    return lines


def score(lines):
    return [sum(x['correct'] for x in lines),len(lines)]


def save(path,lines):
    with path.open('w',newline='') as f:
        w = csv.DictWriter(f,fieldnames=lines[0])
        w.writeheader()
        w.writerows(lines)


def main(folder):
    cfg = json.loads((folder/'config.json').read_text())
    test = read_data(folder,'test')
    seen = {tuple(sorted(x)) for group in ['train','val','test'] for x in read_data(folder,group)}
    pairs = paired(seen)
    short = [(a,b) for a,b in test if max(a,b)<10**6]
    swap = [(b,a) for a,b in short]
    zero = [(a,0) for a in range(111111,112111) if (0,a) not in seen][:500]
    assert len(zero)==500
    for mode in cfg['modes']:
        path = folder/mode
        net = Adder()
        net.load_state_dict(torch.load(path/f"step-{cfg['steps']}.pt",map_location='cpu',weights_only=True))
        net.eval()
        torch.set_num_threads(2)
        sample = test[:10]+test[8100:8120]+test[-2:]+[(2777,1222),(2778,1222)]
        cpu = predict(net,sample,mode,16)
        save(path/'cpu.csv',measure(sample,cpu))
        net.cuda()
        result = {}
        result['cpu_matches_gpu'] = [sum(x==y for x,y in zip(cpu,predict(net,sample,mode))),len(sample)]
        print(mode,'CPU replay',result['cpu_matches_gpu'],flush=True)
        main = measure(test,predict(net,test,mode))
        save(path/'predictions.csv',main)
        small = main[:len(short)]
        result['in'] = score(small)
        result['out'] = score(main[len(short):])
        result['width'] = {n:score([x for x in main if x['width']==n]) for n in range(1,21)}
        result['in_digits'] = [sum(x[k] for x in small) for k in ('digits_ok','digits_total')]
        result['in_errors'] = dict(Counter(x['kind'] for x in small))
        result['out_errors'] = dict(Counter(x['kind'] for x in main[len(short):]))
        result['by_carry'] = {n:{k:score([r for r in small if r['width']==n and r['chain']==k])
                                for k in range(n+1)} for n in range(1,7)}
        special = measure(pairs,predict(net,pairs,mode))
        save(path/'carry_pairs.csv',special)
        result['paired'] = {i:score([r for r in special if r['chain']==i]) for i in range(6)}
        swapped = measure(swap,predict(net,swap,mode))
        save(path/'swapped.csv',swapped)
        result['exchange'] = [sum(x['predicted']==y['predicted'] and x['predicted'].isdigit()
                                  for x,y in zip(small,swapped)),len(short)]
        result['both_correct'] = [sum(x['correct']*y['correct'] for x,y in zip(small,swapped)),len(short)]
        zeros = measure(zero,predict(net,zero,mode))
        save(path/'zeros.csv',zeros)
        result['zero'] = score(zeros)
        (path/'metrics.json').write_text(json.dumps(result,indent=2))
        print(mode,result['in'],result['out'],result['paired'],flush=True)


if __name__=='__main__':
    main(Path(sys.argv[1]) if len(sys.argv)>1 else Path('runs/first'))

