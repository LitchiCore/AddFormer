"""Dataset and decimal reference algorithm. No torch dependency."""
import random
import csv
from pathlib import Path

SEED = 1213
MODES = "ABCD"
ALL_MODES = "ABCDEFGHIJ"
SUPPORTED_MODES = ALL_MODES+"K"  # K is the follow-up experiment, outside the ten-group design.
PAD, PLUS, EQ, STOP, SOS = 10, 11, 12, 13, 14
# train, validation, test for each maximum input width
SIZES = [(40, 5, 10), (3200, 300, 500), (30000, 500, 2000)] + [
    (60000, 500, 2000)] * 3 + [(0, 0, 1000)] * 14


def column_add(a, b):
    result = []
    carry = count = chain = longest = 0
    while a or b or not result:
        a, x = divmod(a, 10)
        b, y = divmod(b, 10)
        carry, z = divmod(x + y + carry, 10)
        result.append(str(z))
        count += carry
        chain = chain + 1 if carry else 0
        longest = max(longest, chain)
    if carry:
        result.append('1')
    return ''.join(reversed(result)), count, longest


def dataset():
    rng = random.Random(SEED)
    groups = {key: [] for key in ('train', 'val', 'test')}
    for n, sizes in enumerate(SIZES, 1):
        pairs = set()
        rows = []
        while len(rows) < sum(sizes):
            def number(k):
                return rng.randrange(10**(k-1) if k > 1 else 0, 10**k)
            a = number(n)
            b = number(rng.randint(1, n) if rng.randrange(2) else n)
            if rng.randrange(2):
                a, b = b, a
            pair = min(a,b), max(a,b)
            if pair in pairs:
                continue
            pairs.add(pair)
            rows.append((a,b))
        rng.shuffle(rows)
        start = 0
        for key, size in zip(groups, sizes):
            groups[key].extend(rows[start:start+size])
            start += size
    return groups


def write_data(folder):
    groups = dataset()
    path = Path(folder) / 'pairs.csv'
    with path.open('w', newline='') as f:
        w = csv.writer(f)
        w.writerow(('split','a','b'))
        keys = set()
        for split, rows in groups.items():
            for a,b in rows:
                key = min(a,b), max(a,b)
                assert key not in keys
                keys.add(key)
                assert column_add(a,b)[0] == str(a+b)
                w.writerow((split,a,b))
    return groups


def read_data(folder, split):
    with (Path(folder)/'pairs.csv').open() as f:
        return [(int(row['a']),int(row['b'])) for row in csv.DictReader(f) if row['split']==split]


def prompt(a,b,mode,steps):
    # steps is the maximum generation budget, independent of the answer.
    if mode not in SUPPORTED_MODES or len(mode)!=1:
        raise ValueError(mode)
    width = len(str(max(a,b))) if mode in 'EGH' else 0
    x,y = list(map(int,str(a).zfill(width))), list(map(int,str(b).zfill(width)))
    if mode in 'CI':
        x.reverse()
        y.reverse()
    tok = [SOS] + x + [PLUS] + y + [EQ]
    if mode in 'DEFGJK':
        # The two extra symbols locate the upper edge of each operand.
        pos = [len(x)] + list(range(len(x)-1,-1,-1))
        pos += [len(y)] + list(range(len(y)-1,-1,-1)) + list(range(steps))
    elif mode=='H':
        # Figure 2-style digit IDs, with the same rotary embedding as G.
        # Start the most significant input digit at 2, extra carry at 1.
        operand = list(range(2,width+2))
        pos = [0] + operand + [width+2] + operand
        pos += [max(0,width+2-i) for i in range(steps)]
    else:
        pos = list(range(len(tok)-1+steps))
    return tok, pos


def expected(a,b,mode):
    width = len(str(max(a,b)))+1 if mode in 'FGHK' else 0
    return str(a+b).zfill(width)


def target(a,b,mode):
    digits = list(map(int,expected(a,b,mode)))
    return (digits if mode=='A' else digits[::-1]) + [STOP]


def decode(digits,mode):
    if STOP not in digits:
        return '<no_end>'
    ds = digits[:digits.index(STOP)]
    if not ds or max(ds)>9:
        return '<invalid>'
    return ''.join(map(str, ds if mode=='A' else ds[::-1]))

