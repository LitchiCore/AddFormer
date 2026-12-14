const fs=require('fs'),crypto=require('crypto'),create=require('./web/engine');
const binary=fs.readFileSync('web/data.js','utf8').split('"')[1];
let count=0,mismatches=[],max=0,total=0;
const hashes=fs.readFileSync('web/weights.sha256','utf8');
for(const mode of 'JABCDEFGHIK')for(const seed of [1214,1215,1216]){
  const key=mode+seed;
  const buf=Buffer.from(fs.readFileSync('web/weights/'+key+'.js','utf8').split('"')[3],'base64');
  const bytes=buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.length);
  if(!hashes.includes(crypto.createHash('sha256').update(buf).digest('hex')+'  '+key+' ')) throw Error('hash');
  const path=mode==='K'?'runs/followup/'+seed+'/K.csv':'runs/second/'+seed+'/'+mode+'/result.csv';
  const rows=fs.readFileSync(path,'utf8').trim().split(/\r?\n/);
  const keys=rows[0].split(',');
  const run=create(binary);
  if(key==='J1214') {
    let r=run({key,bytes,a:'35847',b:'27635'});
    console.log(key,r.raw,r.backend,r.steps.map(s=>s.prob[s.token]));
    for(const [head,expected,score] of [[8,2,19.547],[11,7,6.890]]){
      const t=run({key,a:'35847',b:'27635',probe:{row:12,head,source:11}});
      if(t.att[head][11]!==0||t.token!==expected||Math.abs(t.rawScores[2]-score)>.001)throw Error('probe');
      if(Math.abs(t.att[head].reduce((s,x)=>s+x,0)-1)>1e-5)throw Error('probe normalization');
    }
    if(run({key,a:'35847',b:'27635'}).raw!==r.raw)throw Error('probe changed baseline');
  }
  const ids=mode==='K'?[1,2,1001,1002,2001,2002,3001,3002,3111,4000]:[1,211,3000,7800,8511,8512,11300,11511,18111,21511,21512,22510,24899,28510];
  for(let n=0;n<ids.length;n++){
    const row=rows[ids[n]].split(','), data={key,bytes:n?null:bytes,a:row[keys.indexOf('a')],b:row[keys.indexOf('b')]};
    const start=performance.now(),r=run(data),ms=performance.now()-start;
    total+=ms;max=Math.max(max,ms);
    if(r.backend!=='WASM')throw Error('WASM');
    const seq=r.steps.map(s=>s.token).join(' ');
    if(row[keys.indexOf('tokens')]!==seq)mismatches.push([key,ids[n],seq,row[keys.indexOf('tokens')]]);
    if(!n && create('')(data).steps.map(s=>s.token).join(' ')!==seq)throw Error('Fallback mismatch');
    for(const [q,s] of r.steps.entries()){
      const index=r.prompt.length-1+q;
      for(const w of [s.prob,...s.att]){
        if(!(Math.abs(w.reduce((a,b)=>a+b,0)-1)<1e-5))throw Error('invalid probability');
      }
      for(const [i,layer] of s.layers.entries()){
        const input=i?s.layers[i-1].after:r.embeddings[index];
        for(let j=0;j<128;j++){
          if(!n){
            const w=s.att[i*4+Math.floor(j/32)];
            const sum=w.reduce((a,t,b)=>a+t*r.qkv[i][b][256+j],0);
            if(Math.fround(sum)!==layer.heads[j])throw Error('weighted value');
          }
          if(layer.before[j]!==input[j] ||
            layer.merged[j]!==Math.fround(input[j]+layer.attention[j]) ||
            layer.after[j]!==Math.fround(layer.merged[j]+layer.delta[j])) throw Error('residual');
        }
      }
    }
    if(!n)for(const [i,row] of r.matrices.entries())for(const [head,w] of row.entries()){
      const score=r.scores[i][head],maximum=Math.max(...score);
      const sum=score.reduce((s,x)=>s+Math.exp(x-maximum),0);
      if(w.length!==i+1||!Number.isFinite(r.values[i][head])||
         !w.every((value,j)=>Math.abs(value-Math.exp(score[j]-maximum)/sum)<1e-6))throw Error('matrix');
    }
    count++;
  }
}
console.log({count,mismatches,mean:total/count,max});
if(mismatches.length)process.exitCode=1;
