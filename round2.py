"""Paired replication. Run from the repository root after the first experiment."""
from pathlib import Path
import hashlib
import json

import torch
import numpy as np

from addition import read_data
from train import run,batches,BATCH

ROOT = Path('runs/second')
FIRST = Path('runs/first')
SEEDS = (1214,1215,1216)
ORDER = 'DEFGHIJABC'
STEPS = 4000


def main():
    ROOT.mkdir(parents=True,exist_ok=True)
    source_hash = hashlib.sha256((FIRST/'pairs.csv').read_bytes()).hexdigest()
    assert source_hash==json.loads((FIRST/'config.json').read_text())['pairs_sha256']
    groups = {k:read_data(FIRST,k) for k in ('train','val')}
    torch.cuda.set_stream(torch.cuda.Stream())
    for seed in SEEDS:
        folder = ROOT/str(seed)
        folder.mkdir(exist_ok=True)
        idx = batches(groups['train'],STEPS,seed)
        config = dict(seed=seed,steps=STEPS,batch=BATCH,modes=ORDER,torch=torch.__version__,
                      numpy=np.__version__,device=torch.cuda.get_device_name(),
                      order_sha256=hashlib.sha256(idx.tobytes()).hexdigest(),
                      pairs_sha256=source_hash,augmentation_seed=seed+10000,
                      code={k:hashlib.sha256(Path(k).read_bytes()).hexdigest()
                            for k in ('train.py','addition.py','model.py','round2.py')})
        meta=folder/'config.json'
        if meta.exists():
            if all((folder/m/'complete').exists() and
                   (folder/m/f'step-{STEPS}.pt').exists() for m in ORDER):
                print('Completed run preserved:',seed)
                continue
            if json.loads(meta.read_text())!=config:
                raise RuntimeError('Partial run has different source or settings. Use a fresh output folder.')
        else:
            meta.write_text(json.dumps(config,indent=2))
        for mode in ORDER:
            path=folder/mode
            if (path/'complete').exists():
                assert (path/f'step-{STEPS}.pt').exists()
                continue
            if path.exists():
                serial=1
                while (folder/f'{mode}-partial-{serial}').exists():
                    serial+=1
                path.rename(folder/f'{mode}-partial-{serial}')
            print('Begin',seed,mode,flush=True)
            run(folder,mode,groups,idx,'cuda',seed)
            (path/'complete').write_text('ok')
            torch.cuda.empty_cache()


if __name__=='__main__':
    main()

