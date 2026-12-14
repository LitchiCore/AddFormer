"""Greedy inference with reusable attention keys/values. No labels at inference."""
from pathlib import Path

import torch
from torch.nn import functional as F

from addition import PAD,STOP,prompt,decode
from model import D,HEADS,DIM,Adder


def load_model(folder,mode,device='cpu',step=4000):
    net = Adder(mode)
    state = torch.load(Path(folder)/mode/f'step-{step}.pt',map_location='cpu',weights_only=True)
    net.load_state_dict(state)
    # Extend deterministic rotation tables for 50/100-digit extrapolation only.
    phase = torch.arange(320)[:,None] * (10000.0**(-torch.arange(0,D,2)/D))
    assert torch.allclose(net.cos,phase[:96].cos()) and torch.allclose(net.sin,phase[:96].sin())
    net.cos,net.sin = phase.cos(),phase.sin()
    return net.eval().to(device)


def rotate(z,cos,sin):
    left,right = z.chunk(2,-1)
    return torch.cat((left*cos-right*sin,right*cos+left*sin),-1)


@torch.inference_mode()
def generate_batch(net,rows):
    """Evaluate each prompt once, then only the new token of each sequence."""
    device = net.embed.weight.device
    batch = len(rows)
    widths = [len(str(max(a,b))) for a,b in rows]
    steps = max(widths)+2
    prompts = [prompt(a,b,net.mode,steps) for a,b in rows]
    t = max(len(tok) for tok,_ in prompts)
    capacity = t+steps-1
    tokens = torch.tensor([tok+[PAD]*(t-len(tok)) for tok,_ in prompts],device=device)
    pos = torch.tensor([p+[0]*(capacity-len(p)) for _,p in prompts],device=device)
    index = torch.tensor([len(tok)-1 for tok,_ in prompts],device=device)
    row = torch.arange(batch,device=device)
    times = torch.arange(capacity,device=device)
    caches = []
    digits = []
    for i in range(steps):
        current = index+i
        if not i:
            p = pos[:,:t]
            mask = None
        else:
            p = pos[row,current,None]
            mask = (times[None,:]<=current[:,None])[:,None,None,:]
        x = net.embed(tokens)
        if net.mode=='I':
            if not i:
                delta = times[:t]-torch.where(tokens>=10,times[:t],0).cummax(1).values
                previous = delta[row,current,None]
            else:
                delta = torch.where(tokens<10,previous+1,0)
                previous = delta
            x = x+net.abacus(delta)
        cos,sin = net.cos[p].unsqueeze(1),net.sin[p].unsqueeze(1)
        for layer,block in enumerate(net.blocks):
            q,k,v = block.qkv(block.norm(x)).view(batch,-1,3,HEADS,D).permute(2,0,3,1,4).unbind(0)
            q,k = rotate(q,cos,sin),rotate(k,cos,sin)
            if not i:
                key = k.new_zeros(batch,HEADS,capacity,D)
                value = torch.zeros_like(key)
                key[:,:,:t] = k
                value[:,:,:t] = v
                caches.append((key,value))
                h = F.scaled_dot_product_attention(q,k,v,is_causal=True)
            else:
                key,value = caches[layer]
                key[row,:,current,:] = k[:,:,0,:]
                value[row,:,current,:] = v[:,:,0,:]
                h = F.scaled_dot_product_attention(q,key,value,attn_mask=mask)
            x = x+block.proj(h.transpose(1,2).reshape(batch,-1,DIM))
            x = x+block.mlp(x)
        out = net.out(x[row,current] if not i else x[:,0])
        tokens = out.argmax(-1,keepdim=True)
        digits.append(tokens)
    result = []
    for n,ds in zip(widths,torch.cat(digits,1).tolist()):
        ds = ds[:n+2]
        if STOP in ds:
            ds = ds[:ds.index(STOP)+1]
        result.append(ds)
    return result


def generate(net,rows,batch_size=768):
    for j in range(0,len(rows),batch_size):
        yield from generate_batch(net,rows[j:j+batch_size])


def display_value(raw,mode,n):
    """Remove one protocol padding zero only when the fixed-width format is valid."""
    if mode in 'FGHK' and raw.isdigit() and len(raw)==n+1 and raw.startswith('0'):
        return raw[1:]
    return raw

