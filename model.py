import torch
from torch import nn
from torch.nn import functional as F
from addition import PAD, prompt, decode

DIM, HEADS, LAYERS = 128, 4, 4
D = DIM//HEADS


class Block(nn.Module):
    def __init__(self):
        super().__init__()
        self.norm = nn.LayerNorm(DIM)
        self.qkv = nn.Linear(DIM,3*DIM,bias=False)
        self.proj = nn.Linear(DIM,DIM,bias=False)
        self.mlp = nn.Sequential(nn.LayerNorm(DIM),nn.Linear(DIM,DIM*4),
                                 nn.GELU(),nn.Linear(DIM*4,DIM))

    def forward(self,x,cos,sin):
        b,t,_ = x.shape
        q,k,v = self.qkv(self.norm(x)).view(b,t,3,HEADS,D).permute(2,0,3,1,4).unbind(0)
        def rotate(z):
            a,c = z.chunk(2,-1)
            return torch.cat((a*cos-c*sin, c*cos+a*sin),-1)
        h = F.scaled_dot_product_attention(rotate(q),rotate(k),v,is_causal=True)
        x = x + self.proj(h.transpose(1,2).reshape(b,t,DIM))
        return x + self.mlp(x)


class Adder(nn.Module):
    def __init__(self,mode='A'):
        super().__init__()
        self.embed = nn.Embedding(16,DIM)
        self.blocks = nn.ModuleList(Block() for _ in range(LAYERS))
        self.out = nn.Sequential(nn.LayerNorm(DIM),nn.Linear(DIM,16))
        phase = torch.arange(96)[:,None] * (10000.0**(-torch.arange(0,D,2)/D))
        self.register_buffer('cos',phase.cos())
        self.register_buffer('sin',phase.sin())
        self.mode = mode
        if mode=='I':
            self.abacus = nn.Embedding(128,DIM,padding_idx=0)

    def forward(self,tokens,positions,augmentation=None):
        x = self.embed(tokens)
        if self.mode=='I':
            # Each digit run is least-significant first. Non-digits start a new run.
            t = torch.arange(tokens.shape[1],device=tokens.device)
            delta = t - torch.where(tokens>=10,t,0).cummax(1).values
            if augmentation is not None:
                delta = torch.where(tokens<10,delta+augmentation,0)
            x = x + self.abacus(delta)
        if self.mode in 'JK' and augmentation is not None:
            positions = positions * augmentation
        dtype = torch.get_autocast_dtype(x.device.type) if torch.is_autocast_enabled(x.device.type) else x.dtype
        cos = self.cos[positions].unsqueeze(1).to(dtype)
        sin = self.sin[positions].unsqueeze(1).to(dtype)
        for block in self.blocks:
            x = block(x,cos,sin)
        return self.out(x)


@torch.inference_mode()
def predict(net,rows,mode,batch=512):
    # Right padding is invisible to earlier tokens under the causal mask.
    device = net.embed.weight.device
    output = []
    for j in range(0,len(rows),batch):
        part = rows[j:j+batch]
        n = max(len(str(max(a,b))) for a,b in part)
        steps = n+2
        size = 3*n+4
        inputs, positions, starts = [], [], []
        for a,b in part:
            tok,pos = prompt(a,b,mode,steps)
            inputs.append(tok+[PAD]*(size-len(tok)))
            positions.append(pos+[0]*(size-len(pos)))
            starts.append(len(tok)-1)
        x = torch.tensor(inputs,device=device)
        p = torch.tensor(positions,device=device)
        row = torch.arange(len(part),device=device)
        start = torch.tensor(starts,device=device)
        generated = []
        for i in range(steps):
            nxt = net(x,p)[row,start+i].argmax(-1)
            generated.append(nxt)
            if i+1 < steps:
                x[row,start+i+1] = nxt
        for (a,b),seq in zip(part,torch.stack(generated,1).tolist()):
            output.append(decode(seq[:len(str(max(a,b)))+2],mode))
    return output

