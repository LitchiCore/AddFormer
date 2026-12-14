"""Train paired models on identical samples, saving curves and final weights."""
import argparse
import csv
import hashlib
import json
import time
from pathlib import Path

import numpy as np
import torch
from torch.nn import functional as F
from addition import MODES, ALL_MODES, PAD, SEED, prompt, target, expected, write_data
from model import Adder, predict

BATCH = 256


def training_set(rows, mode, device):
    data = np.zeros((len(rows),3,24),dtype=np.int64)
    data[:,0] = PAD
    data[:,2] = -100
    for i,(a,b) in enumerate(rows):
        tok,pos = prompt(a,b,mode,8)
        ans = target(a,b,mode)
        offset = len(tok)-1
        data[i,0,:offset+len(ans)] = tok + ans[:-1]
        data[i,1,:len(pos)] = pos
        data[i,2,offset:offset+len(ans)] = ans
    return torch.from_numpy(data).to(device)


def batches(rows,steps,seed=SEED):
    widths = np.array([len(str(max(a,b))) for a,b in rows])
    counts = np.bincount(widths)[1:]
    assert len(counts)==6 and np.all(np.diff(widths)>=0)
    rng = np.random.default_rng(seed)
    # Sample maximum widths uniformly, then uniformly within the selected width.
    w = rng.integers(0,6,(steps,BATCH))
    return rng.integers((counts.cumsum()-counts)[w],counts.cumsum()[w])


def run(folder,mode,groups,idx,device,seed=SEED):
    torch.manual_seed(seed)
    net = Adder(mode).to(device)
    cuda = device=='cuda'
    print(mode,'parameters',sum(p.numel() for p in net.parameters()),flush=True)
    data = training_set(groups['train'],mode,device)
    order = torch.from_numpy(idx).to(device)
    val = groups['val']
    lr = torch.tensor(0.0008,device=device) if cuda else 0.0008
    opt = torch.optim.AdamW(net.parameters(),lr=lr,weight_decay=0.01,betas=(0.9,0.98),
                            fused=cuda,capturable=cuda)
    ids = torch.empty(BATCH,device=device,dtype=torch.long)
    aug = None
    if mode in 'IJK':
        rng = np.random.default_rng(seed+10000)
        low,high = (0,100) if mode=='I' else (1,6)
        draws = torch.from_numpy(rng.integers(low,high,len(idx))).to(device)
        aug = torch.empty((),device=device,dtype=torch.long)

    def update():
        opt.zero_grad(set_to_none=True)
        tokens,pos,y = data.index_select(0,ids).unbind(1)
        with torch.autocast(device,dtype=torch.bfloat16,enabled=cuda):
            logits = net(tokens,pos,aug)
            loss = F.cross_entropy(logits.flatten(0,1),y.reshape(-1))
        loss.backward()
        torch.nn.utils.clip_grad_norm_(net.parameters(),1.0,foreach=True)
        opt.step()
        return loss.detach()

    start = time.perf_counter()
    path = folder/mode
    path.mkdir()
    with (path/'history.csv').open('w',newline='') as f:
        log = csv.writer(f)
        log.writerow(['step','loss_current_batch','validation_correct','validation_size','seconds'])
        for i in range(1,len(idx)+1):
            ids.copy_(order[i-1])
            if aug is not None:
                aug.copy_(draws[i-1])
            if cuda and i==11:
                graph = torch.cuda.CUDAGraph()
                with torch.cuda.graph(graph):
                    captured_loss = update()
            if cuda and i>=11:
                graph.replay()
                loss = captured_loss
            else:
                loss = update()
            if i in (1,50,200,500,len(idx)) or i%500==0:
                net.eval()
                guesses = predict(net,val,mode)
                right = sum(g==expected(a,b,mode) for (a,b),g in zip(val,guesses))
                sec = time.perf_counter()-start
                print(f'{mode} {i} loss={loss.item():.4f} val={right}/{len(val)} ({right/len(val):.2%}) {sec:.1f}s',flush=True)
                log.writerow([i,loss.item(),right,len(val),round(sec,3)])
                f.flush()
                if i in (50,500,len(idx)):
                    torch.save(net.state_dict(),path/f'step-{i}.pt')
                net.train()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out',type=Path,default=Path('runs/first'))
    ap.add_argument('--steps',type=int,default=4000)
    ap.add_argument('--modes',default=MODES)
    ap.add_argument('--device',choices=['cuda','cpu'],default='cuda')
    args = ap.parse_args()
    folder = args.out
    folder.mkdir(parents=True,exist_ok=False)
    groups = write_data(folder)
    print({k:len(v) for k,v in groups.items()},flush=True)
    order = batches(groups['train'],args.steps)
    config = dict(seed=SEED,steps=args.steps,batch=BATCH,modes=args.modes,torch=torch.__version__,
                  numpy=np.__version__,device=torch.cuda.get_device_name() if args.device=='cuda' else 'cpu',
                  order_sha256=hashlib.sha256(order.tobytes()).hexdigest(),
                  pairs_sha256=hashlib.sha256((folder/'pairs.csv').read_bytes()).hexdigest())
    (folder/'config.json').write_text(json.dumps(config,indent=2))
    if args.device=='cuda':
        torch.cuda.set_stream(torch.cuda.Stream())
    for mode in args.modes:
        assert mode in ALL_MODES
        run(folder,mode,groups,order,args.device)


if __name__=='__main__':
    main()

