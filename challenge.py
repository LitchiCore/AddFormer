"""Frozen, shared test cases. Generation has no access to trained models."""
import csv
import hashlib
import json
import random
from pathlib import Path

from addition import column_add, read_data
from round2 import FIRST, ROOT

TEST_SEED = 20261213


def propagation(a,b):
    """Longest run of columns with raw sum 9 relaying an incoming carry."""
    incoming = longest = run = 0
    while a or b:
        a,x = divmod(a,10)
        b,y = divmod(b,10)
        run = run+1 if incoming and x+y==9 else 0
        longest = max(longest,run)
        incoming = int(x+y+incoming>=10)
    return longest


def make_cases():
    rng = random.Random(TEST_SEED)
    seen = {tuple(sorted(pair)) for split in ('train','val','test') for pair in read_data(FIRST,split)}
    for filename in ('carry_pairs','zeros','cpu'):
        with (FIRST/'D'/(filename+'.csv')).open() as f:
            for row in csv.DictReader(f):
                seen.add(tuple(sorted((int(row['a']),int(row['b'])))))
    cases = []
    def add(suite,a,b,k=0,pair=-1):
        s,c,chain = column_add(a,b)
        assert s==str(a+b)
        key = min(a,b),max(a,b)
        if suite!='regression':
            assert key not in seen
            seen.add(key)
        cases.append(dict(id=len(cases),suite=suite,width=len(str(max(a,b))),
                          a=a,b=b,answer=s,carry=c,chain=chain,propagate=propagation(a,b),
                          k=k,pair=pair))

    for a,b in read_data(FIRST,'test'):
        if max(a,b)<10**6:
            add('regression',a,b)

    def number(k):
        return rng.randrange(10**(k-1) if k>1 else 0,10**k)

    for n in [*range(7,21),50,100]:
        for i in range(1000):
            while True:
                a = number(n)
                b = number(n if i%2==0 else rng.randrange(1,n))
                if (min(a,b),max(a,b)) not in seen:
                    break
            if rng.randrange(2):
                a,b = b,a
            add('long' if n<=20 else 'extra',a,b)

    def split(total,leading=False):
        lo = int(leading)
        x = rng.randint(max(lo,total-9),min(9,total-lo))
        return x,total-x

    # Three cases share the same high columns. Off vs relay changes only the units by one.
    # Direct vs relay has identical carry bits, but different raw sums in the relay columns.
    for n in (6,7):
        for k in range(1,6):
            done = 0
            while done<200:
                a = rng.randint(0,8)
                b = 9-a
                c,d = a+1,b
                for j in range(1,n):
                    x,y = split(9 if j<k else rng.randint(2 if j==n-1 else 0,8),j==n-1)
                    u,v = split(rng.randint(10,18)) if j<k else (x,y)
                    a += x*10**j
                    b += y*10**j
                    c += u*10**j
                    d += v*10**j
                # k=1 has no relay columns. Use an independent direct-carry example.
                if k==1:
                    x,y = split(rng.randint(11,18))
                    c,d = c//10*10+x,d//10*10+y
                triplet = [('off',a,b),('relay',a+1,b),('direct',c,d)]
                keys = {tuple(sorted((x,y))) for _,x,y in triplet}
                if len(keys)!=3 or keys & seen:
                    continue
                for suite,x,y in triplet:
                    assert len(str(x))==len(str(y))==len(str(x+y))==n
                    assert column_add(x,y)[1:]==((0,0) if suite=='off' else (k,k))
                    assert propagation(x,y)==(k-1 if suite=='relay' else 0)
                    add(suite,x,y,k,done)
                done+=1
    return cases


def generate(root=ROOT):
    root.mkdir(exist_ok=True,parents=True)
    path = root/'cases.csv'
    cases = make_cases()
    with path.open('x',newline='') as f:
        writer = csv.DictWriter(f,fieldnames=cases[0])
        writer.writeheader()
        writer.writerows(cases)
    config = dict(test_seed=TEST_SEED,count=len(cases),sha256=hashlib.sha256(path.read_bytes()).hexdigest())
    (root/'cases.json').write_text(json.dumps(config,indent=2))
    print(config)


def read_cases(root=ROOT):
    path = root/'cases.csv'
    config = json.loads((root/'cases.json').read_text())
    assert hashlib.sha256(path.read_bytes()).hexdigest()==config['sha256']
    with path.open() as f:
        cases = [{k:(v if k in ('suite','answer') else int(v)) for k,v in row.items()}
                 for row in csv.DictReader(f)]
    assert len(cases)==config['count']
    return cases


if __name__=='__main__':
    generate()

