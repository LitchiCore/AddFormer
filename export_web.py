"""Build local classic scripts usable via file:// without fetch or a server."""
import base64
import csv
import hashlib
import json
from pathlib import Path
import torch
import wasmtime

web=Path('web')
dest=web/'weights'
dest.mkdir(exist_ok=True)
seeds=['1214','1215','1216']
stats={}
hashes={}
for m in 'ABCDEFGHIJK':
    stats[m]=[]
    for seed in seeds:
        folder=Path('runs')/('followup' if m=='K' else 'second')/seed/m
        weights=torch.load(folder/'step-4000.pt',map_location='cpu',weights_only=True)
        keys=['cos','sin','embed.weight']
        for i in range(4):
            prefix=f'blocks.{i}.'
            keys.extend(prefix+name for name in ['norm.weight','norm.bias','qkv.weight','proj.weight',
                'mlp.0.weight','mlp.0.bias','mlp.1.weight','mlp.1.bias','mlp.3.weight','mlp.3.bias'])
        keys+=['out.0.weight','out.0.bias','out.1.weight','out.1.bias']
        if m=='I':
            keys.append('abacus.weight')
        assert set(keys)==set(weights)
        raw=b''.join(weights[k].numpy().astype('<f4').tobytes() for k in keys)
        key=m+seed
        hashes[key]=hashlib.sha256(raw).hexdigest()
        (dest/(key+'.js')).write_bytes(b'weightsReady("'+key.encode()+b'","'+base64.b64encode(raw)+b'");')
        with (folder/'history.csv').open() as f:
            trace=[[int(row['step']),int(row['validation_correct'])] for row in csv.DictReader(f)]
        record={'trace':trace}
        if m!='K':
            scores=json.loads((folder/'result.json').read_text())
            record['length']=[scores[str(i)]['right']/scores[str(i)]['n']*100 for i in range(1,21)]
            record['score']=scores['regression']['right']/8510*100
            record['carry']={s:[scores[f'{s}-6-{i}']['right']/2 for i in range(1,6)]
                             for s in ('direct','relay','off')}
        if m in 'DFJK':
            aux=json.loads((Path('runs/followup')/seed/(m+'.json')).read_text())
            record['extra']=[aux[str(i)]['right']/10 for i in (7,10,15,20)]
        stats[m].append(record)
wasm=base64.b64encode(wasmtime.wat2wasm((web/'dense.wat').read_text())).decode()
(web/'data.js').write_text('const denseBinary="'+wasm+'";\nconst stats='+json.dumps(stats,separators=(',',':'))+';\n',encoding='utf8')
(web/'weights.sha256').write_text(''.join(v+'  '+k+' (raw f32)\n' for k,v in hashes.items()))
print('Exported',len(hashes),'models')
