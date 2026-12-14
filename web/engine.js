// Self-contained CPU implementation of model.py. The same code runs inside a
// dedicated worker, on the main thread in restricted browsers, and in Node tests.
function createEngine(binary) {
  'use strict';
  let wasm=null, model=null, key;
  try {
    const bytes=Uint8Array.from(atob(binary),c=>c.charCodeAt(0));
    wasm=new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
  } catch(e) { /* JavaScript GEMV fallback */ }
  const vec=n=>new Float32Array(n);
  function load(k,bytes) {
    let data=new Float32Array(bytes), off=0;
    if(wasm) {
      const mem=new Float32Array(wasm.mem.buffer,0,data.length);
      mem.set(data); data=mem;
    }
    const take=n=>data.subarray(off,(off+=n));
    const norm=()=>[take(128),take(128)];
    const cos=take(1536),sin=take(1536),embedding=take(2048);
    const blocks=Array.from({length:4},()=>({
      n:norm(),qkv:take(384*128),proj:take(128*128),f:norm(),
      u:take(512*128),ub:take(512),v:take(128*512),vb:take(128)
    }));
    const out=norm(),head=take(16*128),bias=take(16),abacus=k[0]==='I'?take(16384):null;
    if(off!==data.length)throw Error('权重文件不完整');
    model={cos,sin,embedding,blocks,out,head,bias,abacus}; key=k;
  }
  function dense(w,x,b) {
    const cols=x.length, rows=w.length/cols;
    let out;
    if(wasm) {
      new Float32Array(wasm.mem.buffer,3600000,cols).set(x);
      wasm.dense(w.byteOffset,3600000,3610000,rows,4*cols);
      out=new Float32Array(wasm.mem.buffer,3610000,rows).slice();
    } else {
      out=vec(rows);
      for(let j=0,p=0;j<rows;j++){
        let s=0;
        for(let i=0;i<cols;i++)s+=x[i]*w[p++];
        out[j]=s;
      }
    }
    if(b)for(let j=0;j<rows;j++)out[j]+=b[j];
    return out;
  }
  function norm(x,params){
    let sum=0,sq=0;
    for(const v of x){sum+=v;sq+=v*v;}
    const avg=sum/128, std=Math.sqrt(sq/128-avg*avg+1e-5),y=vec(128);
    for(let j=0;j<128;j++) y[j]=(x[j]-avg)/std*params[0][j]+params[1][j];
    return y;
  }
  // GELU using an erf approximation (maximum absolute erf error ~1.5e-7).
  function gelu(v){
    const a=Math.abs(v)/Math.SQRT2,t=1/(1+0.3275911*a);
    const erfc=(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-0.284496736)*t+0.254829592)*t*Math.exp(-a*a);
    return v*(v<0?erfc:2-erfc)/2;
  }
  function softmax(a){
    const m=Math.max.apply(null,a);
    let s=0;
    for(let i=0;i<a.length;i++)s+=(a[i]=Math.exp(a[i]-m));
    for(let i=0;i<a.length;i++)a[i]/=s;
    return a;
  }
  function run(a,b,probe){
    const m=key[0], width=Math.max(a.length,b.length), reverse=m!=='A';
    const formats='EGH'.includes(m), turn='CI'.includes(m);
    function operand(s) {
      const arr=Array.from(formats?s.padStart(width,'0'):s,Number);
      return turn?arr.reverse():arr;
    }
    const X=operand(a),Y=operand(b);
    const ids=[14,...X,11,...Y,12], prompt=ids.slice();
    const range=n=>Array.from({length:n},(_,i)=>i);
    let pos=range(ids.length+width+1);
    if('DEFGJK'.includes(m))pos=[X.length,...range(X.length).reverse(),Y.length,...range(Y.length).reverse(),...range(width+2)];
    if(m==='H'){
      const t=range(width).map(i=>i+2);
      pos=[0,...t,width+2,...t,...range(width+2).map(i=>width+2-i)];
    }
    const cache=[[],[],[],[]],steps=[],generated=[],embeddings=[],matrices=[];
    const scores=[],values=[],states=[];
    let digit=0;
    for(let t=0;t<pos.length;t++){
      const id=ids[t],r=pos[t]*16, capture=t>=prompt.length-1;
      let x=model.embedding.slice(128*id,128*(id+1));
      digit=id<10?digit+1:0;
      if(model.abacus)for(let i=0;i<128;i++)x[i]+=model.abacus[128*digit+i];
      // Record the same intermediate values used in prediction. Each row only
      // contains the prefix available to its query (causal self-attention).
      embeddings.push(x.slice());
      const att=[],layers=[],logits=[],first=[],outputs=[];
      model.blocks.forEach((blk,l)=>{
        const qkv=dense(blk.qkv,norm(x,blk.n));
        for(let h=0;h<256;h+=32)for(let j=0;j<16;j++){
          const u=qkv[h+j],v=qkv[h+j+16],c=model.cos[r+j],s=model.sin[r+j];
          qkv[h+j]=u*c-v*s; qkv[h+j+16]=u*s+v*c;
        }
        const history=cache[l]; history.push(qkv);
        const z=vec(128);
        for(let h=0;h<128;h+=32){
          const w=vec(t+1);
          for(let j=0;j<=t;j++){
            let dot=0;
            const prev=history[j];
            for(let i=h;i<h+32;i++)dot+=qkv[i]*prev[128+i];
            w[j]=dot/Math.sqrt(32);
          }
          // A probe changes one directed edge of one query, before softmax.
          // The prefix is identical to the reference run. Stop at this query.
          if(probe&&t===probe.row&&4*l+h/32===probe.head){
            if(!Number.isInteger(probe.source)||probe.source<0||probe.source>t||t===0)throw Error('来源位置无效');
            w[probe.source]=-Infinity;
          }
          logits.push(w.slice());
          first.push(qkv[256+h]);
          softmax(w);
          att.push(w);
          for(let i=h;i<h+32;i++){
            let v=0;
            for(let j=0;j<=t;j++)v+=w[j]*history[j][256+i];
            z[i]=v;
          }
        }
        const res=dense(blk.proj,z);
        const before=capture?x.slice():null;
        for(let i=0;i<128;i++)x[i]+=res[i];
        const ff=dense(blk.u,norm(x,blk.f),blk.ub);
        for(let i=0;i<512;i++)ff[i]=gelu(ff[i]);
        const y=dense(blk.v,ff,blk.vb);
        if(capture)layers.push({before,heads:z,attention:res,merged:x.slice(),hidden:ff,delta:y});
        for(let i=0;i<128;i++)x[i]+=y[i];
        outputs.push(x.slice());
        if(capture)layers[l].after=outputs[l];
      });
      matrices.push(att);scores.push(logits);values.push(first);states.push(outputs);
      if(capture){
        const rawScores=dense(model.head,norm(x,model.out),model.bias);
        const prob=softmax(rawScores.slice());
        const token=prob.indexOf(Math.max.apply(null,prob));
        steps.push({token,prob,att,layers,rawScores});
        if(probe&&t===probe.row)return {token,prob,att,layers,rawScores};
        if(token===13)break;
        generated.push(token);ids.push(token);
      }
    }
    const stopped=steps[steps.length-1].token===13;
    const raw=(!stopped||!generated.length||generated.some(v=>v>9))?null:
      (reverse?generated.slice().reverse():generated).join('');
    if(probe)throw Error('当前步超出预测范围');
    return {steps,raw,prompt,generated,stopped,key,pos,embeddings,matrices,scores,values,states,qkv:cache,format:formats,reverse,backend:wasm?'WASM':'JS'};
  }
  return function(data){
    if(data.bytes)load(data.key,data.bytes);
    if(data.key!==key)throw Error('请重新加载模型');
    return run(data.a,data.b,data.probe);
  };
}
if(typeof module!=='undefined') module.exports=createEngine;
