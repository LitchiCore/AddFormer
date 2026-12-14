"""Run the saved models on CPU and reveal the independent reference last."""
import argparse
from pathlib import Path
import torch
from addition import SUPPORTED_MODES, MODES, column_add, expected
from model import predict
from inference import display_value,load_model

if __name__=='__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('a',type=int)
    parser.add_argument('b',type=int)
    parser.add_argument('--root',type=Path,default=Path('runs/first'))
    parser.add_argument('--modes',default=MODES)
    parser.add_argument('--step',type=int,default=4000)
    args = parser.parse_args()
    a,b = args.a,args.b
    if not 0<=min(a,b)<=max(a,b)<10**100 or not args.modes or any(m not in SUPPORTED_MODES for m in args.modes):
        parser.error('Use nonnegative inputs with up to 100 digits and models A through K.')
    torch.set_num_threads(2)
    print(f'{a} + {b}')
    predictions = []
    for mode in args.modes:
        path = args.root/mode/f'step-{args.step}.pt'
        if not path.exists():
            parser.error(f'No weights at {path}. For round 2 use --root runs/second/1214')
        net = load_model(args.root,mode,step=args.step)
        predictions.append((mode,predict(net,[(a,b)],mode)[0]))
    for mode,raw in predictions:
        val = display_value(raw,mode,len(str(max(a,b))))
        status = 'OK' if raw==expected(a,b,mode) else 'WRONG'
        suffix = f' (raw: {raw})' if mode in 'FGHK' else ''
        print(f'{mode}   {val}   {status}{suffix}')
    answer, count, chain = column_add(a,b)
    print(f'Reference: {answer}  Carries: {count}  Longest chain: {chain}')

