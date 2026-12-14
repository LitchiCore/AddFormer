'use strict';

const $ = id => document.getElementById(id);
const one = s => document.querySelector(s);
const all = s => Array.from(document.querySelectorAll(s));
const icon = name => '<svg aria-hidden="true" class="ic" viewBox="0 0 24 24">' + paths[name] + '</svg>';
all('[data-i]').forEach(n => { n.outerHTML = icon(n.dataset.i); });

const models = {
  J: ['数位对齐 + 随机缩放（推荐）', '从个位开始倒着算。训练时随机拉伸数位间距，只学 1–6 位就能稳步外推到 15–20 位。'],
  D: ['数位对齐', '从个位开始倒着算，让同列数字共享位置编号；6 位以内满分，10 位降到约 50%。'],
  G: ['数位对齐 + 两端补零', '补齐短加数并在答案最高位前预留一格，12 位表现优于 D 组。'],
  H: ['更改数位编号', '在两端补零基础上让已生成数字与同列输入共享编号，10 位可达 98.2%，12 位回落。'],
  E: ['对齐 + 加数补零', '只将较短的加数左侧补零，使两个加数等宽。'],
  F: ['对齐 + 预留进位', '答案固定比最长加数多一位，没有最高进位时也输出 0。'],
  B: ['答案逆序', '题面保持正序，答案从个位倒着生成；6 位以内几乎满分，超过 6 位迅速归零。'],
  C: ['题面与答案全部逆序', '加数和答案都从个位开始排列，依然局限于训练位数。'],
  A: ['普通正序（基线）', '按人眼书写顺序从最高位硬猜；没看到低位进位就得先写开头，连续进位最容易错。'],
  I: ['算盘式嵌入', '全逆序排列并额外学习每个数内部位置，未见长度仍会提前结束。'],
  K: ['随机缩放 + 预留进位（补充）', '在 J 组基础上预留最高进位，长题表现不如 J 组稳定。'],
};
const groups = Object.keys(models);
const seeds = [1214, 1215, 1216];
const tok = t => t < 10 ? String(t) : ['□', '+', '=', '终', '始', '?'][t - 10];
const friendlyTok = t => t === 13 ? '结束' : t === 14 ? '开始' : t === 10 ? '空' : tok(t);
const axisTok = t => t === 13 ? '终' : t === 14 ? '始' : t === 10 ? '空' : tok(t);
const padded = m => 'FGHK'.includes(m);
const coupled = m => 'DEFGHJK'.includes(m);
const rate = p => p > .9999 ? '>99.99%' : (p * 100).toFixed(2) + '%';
const pct1 = p => (p * 100).toFixed(1) + '%';
const absRate = v => v.toFixed(1) + '%';
const median = a => a.slice().sort((a, b) => a - b)[1];
const badge = m => '<b class="badge">' + m + '</b>';
const mono = v => '<span class="mono">' + v + '</span>';

function place(i) {
  const names = ['个', '十', '百', '千', '万', '十万', '百万', '千万', '亿', '十亿'];
  return names[i] !== undefined ? names[i] + '位' : '右起第 ' + (i + 1) + ' 位';
}

function l2(arr) {
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i] * arr[i];
  return Math.sqrt(s);
}

let seed = 1214;
let page = 'lab';
let subview = 'carry';
let step = 1;
let layer = 2; // 0-indexed (Layer 3)
let head = 0;  // 0-indexed (Head 1)
let source = null;
let trial = null;
let epoch = 0;
let timer = null;
let speed = 1;
let run = null;
let busy = false;
let editing = false;
let toastTime = null;
let focusReturn = null;
let rulerScale = 3;

$('model').innerHTML = groups.map(m => '<option value="' + m + '">' + models[m][0] + '</option>').join('');
$('model').value = 'J';
$('seedText').textContent = '种子 ' + seed;

function toast(txt) {
  $('toast').textContent = txt;
  $('toast').hidden = false;
  clearTimeout(toastTime);
  toastTime = setTimeout(() => { $('toast').hidden = true; }, 3200);
}

function modal(title, html) {
  pause();
  if ($('shade').hidden) focusReturn = document.activeElement;
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = html;
  $('shade').hidden = false;
  one('.modal').scrollTop = 0;
  one('[data-act=close]').focus();
}

function closeModal() {
  $('shade').hidden = true;
  if (focusReturn) focusReturn.focus();
}

/* Worker & Offline Weight Loader (file:/// compatible) */
function workerMain() {
  let run;
  self.onmessage = e => {
    try {
      if (!run) run = createEngine(e.data.binary);
      const t = performance.now(), result = run(e.data);
      result.ms = performance.now() - t;
      self.postMessage(result);
    } catch (error) { self.postMessage({ error: error.message }); }
  };
}

let worker = null, engine = null, cached = '', pending = null;
try {
  const sourceCode = createEngine.toString() + '\n(' + workerMain.toString() + ')();';
  const url = URL.createObjectURL(new Blob([sourceCode], { type: 'text/javascript' }));
  worker = new Worker(url);
  URL.revokeObjectURL(url);
  worker.onmessage = e => {
    if (pending) {
      const p = pending; pending = null;
      if (e.data.error) p.reject(Error(e.data.error)); else p.resolve(e.data);
    }
  };
  worker.onerror = e => {
    e.preventDefault(); worker.terminate(); worker = null; cached = '';
    if (pending) { const p = pending; pending = null; p.reject(Error('worker')); }
  };
} catch (e) { worker = null; }

let loading = null;
window.weightsReady = function (key, data) {
  if (loading && loading.key === key) {
    const buf = atob(data), bytes = new Uint8Array(buf.length);
    for (let j = 0; j < buf.length; j++) bytes[j] = buf.charCodeAt(j);
    loading.resolve(bytes.buffer);
  }
};

function loadWeights(key) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const done = () => { loading = null; script.remove(); };
    loading = { key, resolve: bytes => { done(); resolve(bytes); } };
    script.src = 'weights/' + key + '.js';
    script.onload = script.onerror = () => {
      if (loading && loading.key === key) {
        done();
        reject(Error('缺少权重 ' + key + '，请保留完整 weights 文件夹后打开'));
      }
    };
    document.head.appendChild(script);
  });
}

async function calculate(m, a, b, s, probe) {
  const key = m + s, bytes = key === cached ? null : await loadWeights(key);
  const req = { key, a, b, bytes, binary: denseBinary, probe };
  let result;
  if (worker) {
    try {
      result = await new Promise((resolve, reject) => {
        pending = { resolve, reject };
        worker.postMessage(req, bytes ? [bytes] : []);
      });
    } catch (e) {
      if (e.message === 'worker') return calculate(m, a, b, s, probe);
      throw e;
    }
  } else {
    if (!engine) engine = createEngine(denseBinary);
    const now = performance.now();
    result = engine(req);
    result.ms = performance.now() - now;
  }
  cached = key;
  if (probe) return result;
  const n = Math.max(a.length, b.length), cols = [];
  let carry = 0, truth = '';
  for (let i = 0; i < n; i++) {
    const x = Number(a[a.length - 1 - i] || 0), y = Number(b[b.length - 1 - i] || 0), sum = x + y + carry;
    cols.push({ x, y, incoming: carry, carry: Math.floor(sum / 10), digit: sum % 10, sum });
    truth = (sum % 10) + truth;
    carry = Math.floor(sum / 10);
  }
  if (carry) { truth = '1' + truth; cols.push({ incoming: 1, carry: 0, digit: 1, extra: true }); }
  const correct = result.raw === (padded(m) ? truth.padStart(n + 1, '0') : truth);
  let answer = result.raw;
  if (answer && padded(m) && answer.length === n + 1 && answer[0] === '0') answer = answer.slice(1);
  const invalid = result.stopped ? '格式异常' : '未正常结束';
  const out = result.raw || (result.reverse ? result.generated.slice().reverse() : result.generated).map(tok).join('') || '?';
  return Object.assign(result, { a, b, m, s, truth, cols, correct, answer: answer || invalid, out, forward: m === 'A', n });
}

function read(a, b) {
  const rows = [a, b].map(x => x.value.trim());
  const bad = rows.findIndex(x => !/^\d{1,20}$/.test(x));
  if (bad !== -1) { [a, b][bad].focus(); toast('请输入 1 至 20 位的非负整数'); return null; }
  return rows.map(x => x.replace(/^0+(?=\d)/, ''));
}

function setPair(a, b) { $('a').value = a; $('b').value = b; inputs(); }
function randomInt(n) {
  return Array.from({ length: n }, (_, i) => i === 0 ? 1 + Math.floor(Math.random() * 9) : Math.floor(Math.random() * 10)).join('');
}

function inputs() {
  $('badge').innerText = $('model').value;
  pause();
  editing = true;
  if (run) showAnswer();
}

function flag(ok) {
  return '<span class="flag ' + (ok ? '' : 'bad') + '">' + icon(ok ? 'CircleCheck' : 'CircleX') + (ok ? '算对了' : '算错了') + '</span>';
}

function showAnswer() {
  if (!run) return;
  const { correct, answer, truth, ms, backend, reverse, steps, m } = run;
  const f = editing ? '<span class="flag idle">参数已改，点开始推理更新</span>' : flag(correct);
  const styled = !correct && run.raw && answer.length === truth.length
    ? [...answer].map((v, i) => v === truth[i] ? v : '<mark>' + v + '</mark>').join('')
    : answer;
  const emittedStr = steps.filter(s => s.token !== 13).map(s => tok(s.token)).join('');
  const orderNote = reverse
    ? '倒序接龙依次写出 ' + mono(emittedStr || '?') + '，把这串数字<b>从右往左倒过来</b>就得到 ' + mono(answer) + '。'
    : '正序从最高位依次写出 ' + mono(emittedStr || '?') + '，直接拼成 ' + mono(answer) + '。';
  $('status').innerHTML = '<i></i>本地 ' + backend + ' · 零联网';
  $('answer').innerHTML =
    '<div class="res-head"><strong>模型计算结果</strong>' + f + '</div>' +
    '<div class="res-big ' + (correct ? '' : 'bad') + '" style="font-size:' + (answer.length > 13 ? 20 : answer.length > 9 ? 25 : 32) + 'px">' + styled + '</div>' +
    '<div class="res-meta">' +
      '<div class="res-meta-row"><span>标准正确答案</span><strong>' + truth + '</strong></div>' +
      '<div class="res-meta-row"><span>本地推理耗时</span><strong>' + ms.toFixed(1) + ' ms · ' + backend + '</strong></div>' +
      '<div class="res-meta-row"><span>当前模型</span><strong>' + m + ' · 种子 ' + run.s + '</strong></div>' +
    '</div>' +
    '<div class="res-order-note">' + orderNote + '</div>';
}

function setBusy(on) {
  busy = on;
  for (const el of all('form input,form select,form button,[data-seed],[data-switch]')) el.disabled = on;
  $('run').innerHTML = on ? '正在推理…' : icon('Play') + '开始推理';
  if (!on && page === 'compare' && $('cards') && !$('cards').childElementCount && $('comparisonStatus')?.textContent === '等待模型空闲…') compare();
  else if (!on && page === 'lab' && !run) submit(false);
}

/* Describe any sequence position in plain Chinese */
function describeTokenPos(r, index) {
  const xLen = r.format ? r.n : r.a.length;
  const yLen = r.format ? r.n : r.b.length;
  const turn = 'CI'.includes(r.m);
  const plusIdx = 1 + xLen;
  const eqIdx = r.prompt.length - 1;
  const id = index < r.prompt.length ? r.prompt[index] : r.generated[index - r.prompt.length];
  const ch = friendlyTok(id);

  if (index === 0) return { short: '开始', full: '开始符「始」', isOperand: false, placeIdx: null, placeName: '' };
  if (index > 0 && index < plusIdx) {
    const placeIdx = turn ? (index - 1) : (plusIdx - 1 - index);
    const pName = place(placeIdx);
    return { short: 'A ' + pName, full: '加数 A 的' + pName + '「' + ch + '」（第 ' + (index + 1) + ' 格）', isOperand: true, placeIdx, placeName: pName };
  }
  if (index === plusIdx) return { short: '加号', full: '加号「+」（第 ' + (index + 1) + ' 格）', isOperand: false, placeIdx: null, placeName: '' };
  if (index > plusIdx && index < eqIdx) {
    const placeIdx = turn ? (index - plusIdx - 1) : (eqIdx - 1 - index);
    const pName = place(placeIdx);
    return { short: 'B ' + pName, full: '加数 B 的' + pName + '「' + ch + '」（第 ' + (index + 1) + ' 格）', isOperand: true, placeIdx, placeName: pName };
  }
  if (index === eqIdx) return { short: '等号', full: '等号「=」（第 ' + (index + 1) + ' 格）', isOperand: false, placeIdx: null, placeName: '' };

  const gIdx = index - r.prompt.length;
  const pIdx = r.reverse ? gIdx : (r.out.length - 1 - gIdx);
  const pName = pIdx >= 0 ? place(pIdx) : '输出';
  return { short: '已写 ' + pName, full: '已写出的' + pName + '「' + ch + '」（第 ' + (index + 1) + ' 格）', isOperand: false, placeIdx: pIdx, placeName: pName };
}

function getIdsForStep(r, stepIdx) {
  return r.prompt.concat(r.generated.slice(0, stepIdx));
}

function chooseDefaultSource(r, stepIdx) {
  const w = r.steps[stepIdx].att[4 * layer + head];
  let best = 0;
  for (let i = 1; i < w.length; i++) if (w[i] > w[best]) best = i;
  source = best;
}

function findBestHead(r, stepIdx) {
  const s = r.steps[stepIdx];
  const ids = getIdsForStep(r, stepIdx);
  let bestHead = 0, bestScore = -1;
  for (let idx = 0; idx < 16; idx++) {
    const w = s.att[idx];
    let sumOp = 0, maxOp = 0;
    for (let i = 0; i < ids.length; i++) {
      if (describeTokenPos(r, i).isOperand) {
        sumOp += w[i];
        if (w[i] > maxOp) maxOp = w[i];
      }
    }
    const score = sumOp + 0.35 * maxOp;
    if (score > bestScore) { bestScore = score; bestHead = idx; }
  }
  layer = Math.floor(bestHead / 4);
  head = bestHead % 4;
  trial = null;
  chooseDefaultSource(r, stepIdx);
  render();
  toast('已自动切到第 ' + (layer + 1) + ' 层 ' + (head + 1) + ' 号头（最盯住输入数字的注意力头）');
}

async function submit(animate = true) {
  if (busy) return;
  const pair = read($('a'), $('b'));
  if (!pair) return;
  setPair(...pair);
  setBusy(true);
  try {
    run = await calculate($('model').value, ...pair, seed);
    editing = false;
    trial = null;
    step = 1;
    // Default to Layer 3 Head 1 (matches classic 35847+27635 alignment demo) or best head for other models
    if (run.m === 'J' || run.m === 'D' || run.m === 'G') {
      layer = 2; head = 0;
    } else {
      const s = run.steps[0];
      let bestIdx = 0, bestScore = -1;
      for (let idx = 0; idx < 16; idx++) {
        let sum = 0;
        for (let i = 0; i < run.prompt.length; i++) if (run.prompt[i] < 10) sum += s.att[idx][i];
        if (sum > bestScore) { bestScore = sum; bestIdx = idx; }
      }
      layer = Math.floor(bestIdx / 4);
      head = bestIdx % 4;
    }
    chooseDefaultSource(run, 0);
    showAnswer();
    render();
    if (animate && page === 'lab' && !matchMedia('(prefers-reduced-motion: reduce)').matches) play();
  } catch (e) {
    toast(e.message);
    if (!run) $('answer').innerHTML = '<div class="muted">无法载入本地模型，请检查 weights 文件夹。</div>';
  } finally {
    setBusy(false);
  }
}

$('equation').onsubmit = e => { e.preventDefault(); submit(true); };
$('a').oninput = $('b').oninput = $('model').onchange = inputs;

function pause() {
  clearTimeout(timer);
  timer = null;
  const btn = one('[data-act=play]');
  if (btn) {
    btn.innerHTML = icon('Play') + '<span>自动播放</span>';
    btn.setAttribute('aria-label', '自动播放');
  }
}

function play() {
  if (!run) return;
  if (timer) { pause(); return; }
  if (step >= run.steps.length) step = 1;
  trial = null;
  chooseDefaultSource(run, step - 1);
  render();
  const btn = one('[data-act=play]');
  btn.innerHTML = icon('Pause') + '<span>暂停</span>';
  btn.setAttribute('aria-label', '暂停');
  function advance() {
    if (step < run.steps.length) {
      step++;
      trial = null;
      chooseDefaultSource(run, step - 1);
      render();
    }
    if (step >= run.steps.length) pause();
    else timer = setTimeout(advance, 1600 / speed);
  }
  timer = setTimeout(advance, 1600 / speed);
}

function jump(k) {
  pause();
  if (!run) return;
  step = Math.min(run.steps.length, Math.max(1, k));
  trial = null;
  chooseDefaultSource(run, step - 1);
  render();
}

$('seek').oninput = e => jump(+e.target.value);

async function toggleMask() {
  if (!run || busy) return;
  if (trial) {
    trial = null;
    render();
    return;
  }
  pause();
  const stepIdx = step - 1;
  const ids = getIdsForStep(run, stepIdx);
  if (source === null || source < 0 || source >= ids.length) return;
  const reqId = ++epoch;
  const btn = $('maskBtn');
  btn.disabled = true;
  btn.textContent = '正在重新计算整层网络…';
  setBusy(true);
  try {
    const res = await calculate(run.m, run.a, run.b, run.s, {
      row: ids.length - 1,
      head: 4 * layer + head,
      source,
    });
    if (reqId === epoch && page === 'lab') {
      trial = res;
      render();
    }
  } catch (e) {
    toast(e.message);
  } finally {
    setBusy(false);
    if (btn.isConnected) btn.disabled = false;
  }
}

function render() {
  if (!run) return;
  const total = run.steps.length;
  const stepIdx = step - 1;
  const current = run.steps[stepIdx];
  const ids = getIdsForStep(run, stepIdx);
  const headIdx = 4 * layer + head;
  const weights = trial ? trial.att[headIdx] : current.att[headIdx];
  const expected = padded(run.m) ? run.truth.padStart(run.n + 1, '0') : run.truth;
  const targets = (run.forward ? expected : expected.split('').reverse().join('')).split('').map(Number).concat([13]);

  // Toolbar & step pills
  const seek = $('seek');
  seek.max = total;
  seek.value = step;
  $('counter').textContent = step + ' / ' + total;
  one('[data-act=prev]').disabled = step === 1;
  one('[data-act=next]').disabled = step === total;
  one('[data-act=play]').disabled = total <= 1;

  $('stepPills').innerHTML = run.steps.map((s, i) => {
    const isEnd = s.token === 13;
    const miss = targets[i] !== s.token;
    const pIdx = run.reverse ? i : (run.out.length - 1 - i);
    const lbl = isEnd ? '结束' : (pIdx >= 0 ? place(pIdx) + ' ' + tok(s.token) : tok(s.token));
    return '<button type="button" class="step-pill ' + (i + 1 === step ? 'active ' : '') + (miss ? 'wrong' : '') + '" data-step="' + (i + 1) + '">' + (i + 1) + '. ' + lbl + '</button>';
  }).join('');

  // Narration banner
  const queryInfo = describeTokenPos(run, ids.length - 1);
  const topPairs = Array.from(weights, (w, i) => ({ i, w, info: describeTokenPos(run, i) }))
    .sort((a, b) => b.w - a.w)
    .slice(0, 2)
    .map(item => item.info.full + '（' + pct1(item.w) + '）')
    .join(' 和 ');
  const digitIdx = run.forward ? (run.out.length - step) : stepIdx;
  const col = !run.forward && digitIdx < run.cols.length ? run.cols[digitIdx] : null;
  let humanHint = '';
  if (current.token !== 13 && col) {
    humanHint = col.extra
      ? '人算竖式：最高位写入最后的进位 <b>1</b>。'
      : '人算竖式：<b>' + place(digitIdx) + '</b> ' + col.x + ' + ' + col.y + (col.incoming ? ' + 1(进位)' : '') + ' = ' + col.sum + '，写 <b>' + col.digit + '</b>' + (col.carry ? ' 并向前进 1。' : '。');
  }
  const predTok = friendlyTok(current.token);
  const narEl = $('narration');
  if (trial) {
    narEl.classList.add('masked');
    const srcInfo = describeTokenPos(run, source);
    const newTok = friendlyTok(trial.token);
    narEl.innerHTML = '<strong>✂ 蒙眼实验生效中：</strong>我们强制把第 ' + (layer + 1) + ' 层 ' + (head + 1) + ' 号头对 <b>' + srcInfo.full + '</b> 的连接剪断了（权重变为 0%）。' +
      (trial.token !== current.token
        ? ' 模型看不见它之后，输出立刻从 <strong>「' + predTok + '」变成了「' + newTok + '」</strong>！说明这个头在直接搬运该数字！'
        : ' 这一步输出仍为 <strong>「' + newTok + '」</strong>（其他注意力头或层在帮它兜底，可以换第 3 层其他头试试！）。');
  } else {
    narEl.classList.remove('masked');
    const stepPlace = current.token === 13 ? '收尾确认' : (digitIdx >= 0 ? place(digitIdx) : '第 ' + step + ' 步');
    narEl.innerHTML = '<strong>第 ' + step + '/' + total + ' 步（' + stepPlace + '）：</strong>' + humanHint +
      ' 模型站在 <b>' + queryInfo.full + '</b> 上，通过第 ' + (layer + 1) + ' 层 ' + (head + 1) + ' 号头回头最盯住 ' + topPairs +
      '，最终写出 <strong>「' + predTok + '」</strong>（把握度 ' + rate(current.prob[current.token]) + '）。';
  }

  // Layer & Head pickers
  $('layerBtns').innerHTML = [0, 1, 2, 3].map(i =>
    '<button type="button" data-layer="' + i + '" aria-pressed="' + (i === layer) + '">' + (i + 1) + '</button>'
  ).join('');
  $('headBtns').innerHTML = [0, 1, 2, 3].map(i =>
    '<button type="button" data-head="' + i + '" aria-pressed="' + (i === head) + '">' + (i + 1) + '</button>'
  ).join('');

  // Probe card
  if (source === null || source >= ids.length) chooseDefaultSource(run, stepIdx);
  const srcDesc = describeTokenPos(run, source);
  const origWeight = current.att[headIdx][source];
  $('probeTargetDesc').innerHTML = '当前选中目标：<b>' + srcDesc.full + '</b> · 原关注度 <strong>' + pct1(origWeight) + '</strong>';
  const maskBtn = $('maskBtn');
  maskBtn.classList.toggle('active', Boolean(trial));
  maskBtn.textContent = trial ? '恢复原连接（取消蒙眼）' : '✂ 蒙住「' + friendlyTok(ids[source]) + '」看看答案怎么变';
  const impactEl = $('probeImpact');
  if (trial) {
    impactEl.hidden = false;
    const changed = trial.token !== current.token;
    impactEl.innerHTML =
      '<div class="' + (changed ? 'impact-flip' : 'impact-keep') + '">本步预测：' + predTok + ' → ' + friendlyTok(trial.token) + (changed ? '（答案被改写！）' : '（答案未变，存在冗余备份头）') + '</div>' +
      '<div>原候选「' + predTok + '」得分：<b>' + current.rawScores[current.token].toFixed(2) + ' → ' + trial.rawScores[current.token].toFixed(2) + '</b></div>' +
      '<div class="muted">仅修改当前层当前头对这一个字的读取，不影响其他步骤。</div>';
  } else {
    impactEl.hidden = true;
  }

  // Top-5 probabilities
  const activeProb = trial ? trial.prob : current.prob;
  const top5 = Array.from(activeProb, (p, i) => ({ i, p })).sort((a, b) => b.p - a.p).slice(0, 5);
  $('top5List').innerHTML = top5.map(({ i, p }) =>
    '<div class="prob-row ' + (trial ? 'masked-row' : '') + '"><span>' + friendlyTok(i) + '</span>' +
    '<div class="prob-bar"><i style="width:' + Math.max(1, p * 100).toFixed(1) + '%"></i></div>' +
    '<span>' + rate(p) + '</span></div>'
  ).join('');

  renderArcDiagram(run, ids, weights, trial ? trial.token : current.token, targets[stepIdx]);
  renderDrawer(run, stepIdx, ids, weights);
}

function renderArcDiagram(r, ids, weights, outToken, expectedToken) {
  const svg = $('arcSvg');
  const count = ids.length;
  const queryIdx = count - 1;
  const cell = count <= 14 ? 52 : count <= 24 ? 40 : 30;
  const boxW = Math.min(36, cell - 8);
  const boxH = 32;
  const padX = 22;
  const topMargin = 26;
  const arcSpace = Math.min(130, Math.max(72, Math.round(count * 3.5 + 48)));
  const baselineY = topMargin + arcSpace;
  const predX = padX + count * cell + 30;
  const showCoupled = coupled(r.m);
  const totalW = predX + boxW + padX + 18;
  const totalH = baselineY + boxH + (showCoupled ? 48 : 26);

  svg.setAttribute('viewBox', '0 0 ' + totalW + ' ' + totalH);
  svg.setAttribute('width', String(totalW));
  svg.setAttribute('height', String(totalH));

  const ranked = Array.from(weights, (w, i) => ({ w, i })).sort((a, b) => b.w - a.w);
  const bestIdx = ranked[0]?.i ?? 0;
  const topOperandSet = new Set(
    ranked.filter(item => describeTokenPos(r, item.i).isOperand && item.w >= 0.05).slice(0, 3).map(item => item.i)
  );
  const qx = padX + queryIdx * cell + cell / 2;
  const qPos = r.pos[queryIdx];
  const parts = [];

  // Arcs
  for (let i = 0; i <= queryIdx; i++) {
    const w = weights[i];
    if (w < 0.025 && i !== bestIdx) continue;
    const kx = padX + i * cell + cell / 2;
    const isBest = i === bestIdx;
    const strokeCol = isBest ? '#d97706' : '#0f766e';
    const op = (0.18 + 0.82 * Math.sqrt(w)).toFixed(3);
    const sw = (1.3 + 7 * w).toFixed(2);
    if (i === queryIdx) {
      parts.push('<path d="M ' + (qx - 5) + ' ' + baselineY + ' C ' + (qx - 15) + ' ' + (baselineY - 34) + ', ' + (qx + 15) + ' ' + (baselineY - 34) + ', ' + (qx + 5) + ' ' + baselineY + '" fill="none" stroke="' + strokeCol + '" stroke-width="' + sw + '" stroke-opacity="' + op + '" stroke-linecap="round"/>');
    } else {
      const span = queryIdx - i;
      const lift = Math.min(arcSpace - 8, 22 + Math.sqrt(span) * 18);
      parts.push('<path d="M ' + kx + ' ' + baselineY + ' Q ' + ((kx + qx) / 2) + ' ' + (baselineY - lift) + ' ' + qx + ' ' + baselineY + '" fill="none" stroke="' + strokeCol + '" stroke-width="' + sw + '" stroke-opacity="' + op + '" stroke-linecap="round"/>');
    }
    if ((isBest || topOperandSet.has(i)) && w >= 0.06) {
      parts.push('<text x="' + kx + '" y="' + (baselineY + boxH + 14) + '" text-anchor="middle" fill="' + (isBest ? '#b45309' : '#0f766e') + '" font-size="10.5" font-family="Consolas,monospace" font-weight="700">' + Math.round(w * 100) + '%</text>');
    }
  }

  // Tokens
  for (let i = 0; i <= queryIdx; i++) {
    const cx = padX + i * cell + cell / 2;
    const rx = cx - boxW / 2;
    const info = describeTokenPos(r, i);
    const isQuery = i === queryIdx;
    const isMasked = trial && i === source;
    const isSelectedSrc = !trial && i === source;
    const isTopOp = topOperandSet.has(i) || i === bestIdx;
    const samePos = showCoupled && r.pos[i] === qPos && !isQuery && info.isOperand;

    let fill = '#ffffff', stroke = '#cbd5e1', textCol = '#1e293b', sw = 1.2;
    if (isMasked) { fill = '#fef2f2'; stroke = '#dc2626'; textCol = '#dc2626'; sw = 2.2; }
    else if (isQuery) { fill = '#fffbeb'; stroke = '#d97706'; textCol = '#b45309'; sw = 2.2; }
    else if (isTopOp) { fill = '#e6f7f4'; stroke = '#0f766e'; textCol = '#0f766e'; sw = 2; }
    else if (samePos) { fill = '#eff6ff'; stroke = '#3b82f6'; textCol = '#1d4ed8'; sw = 1.5; }

    // Place-value label above operand digits
    if (info.isOperand && (count <= 20 || info.placeIdx % 2 === 0)) {
      const shortPlace = info.placeName.replace('位', '').slice(0, 2);
      parts.push('<text x="' + cx + '" y="' + (baselineY - 8) + '" text-anchor="middle" fill="' + (isTopOp ? '#0f766e' : '#64748b') + '" font-size="10" font-family="Microsoft YaHei UI,sans-serif" font-weight="' + (isTopOp ? '700' : '500') + '">' + shortPlace + '</text>');
    }

    parts.push('<g class="arc-token" data-src="' + i + '" tabindex="0" role="button" aria-label="选中' + info.full + '做蒙眼实验">');
    parts.push('<rect x="' + rx + '" y="' + baselineY + '" width="' + boxW + '" height="' + boxH + '" rx="7" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + sw + '"/>');
    if (isSelectedSrc && !isQuery) {
      parts.push('<rect x="' + (rx - 3) + '" y="' + (baselineY - 3) + '" width="' + (boxW + 6) + '" height="' + (boxH + 6) + '" rx="9" fill="none" stroke="#d97706" stroke-dasharray="3 2" stroke-width="1.5"/>');
    }
    parts.push('<text x="' + cx + '" y="' + (baselineY + boxH / 2 + 4.5) + '" text-anchor="middle" fill="' + textCol + '" font-size="' + (boxW <= 26 ? 11 : 13) + '" font-family="Consolas,Microsoft YaHei UI,sans-serif" font-weight="700">' + axisTok(ids[i]) + '</text>');
    if (isMasked) {
      parts.push('<line x1="' + (rx + 4) + '" y1="' + (baselineY + 4) + '" x2="' + (rx + boxW - 4) + '" y2="' + (baselineY + boxH - 4) + '" stroke="#dc2626" stroke-width="2"/>');
      parts.push('<line x1="' + (rx + boxW - 4) + '" y1="' + (baselineY + 4) + '" x2="' + (rx + 4) + '" y2="' + (baselineY + boxH - 4) + '" stroke="#dc2626" stroke-width="2"/>');
    }
    parts.push('</g>');

    if (showCoupled && (info.isOperand || isQuery)) {
      const hasPct = (isTopOp || i === bestIdx) && weights[i] >= 0.06;
      const pillY = baselineY + boxH + (hasPct ? 28 : 14);
      parts.push('<text x="' + cx + '" y="' + pillY + '" text-anchor="middle" fill="' + (r.pos[i] === qPos ? '#0f766e' : '#64748b') + '" font-size="9.5" font-family="Microsoft YaHei UI,sans-serif" font-weight="' + (r.pos[i] === qPos ? '700' : '400') + '">位' + r.pos[i] + '</text>');
    }
  }

  // Arrow + predicted token
  const arrowX = padX + count * cell + 14;
  parts.push('<text x="' + arrowX + '" y="' + (baselineY + boxH / 2 + 5) + '" text-anchor="middle" fill="#0f766e" font-size="18" font-weight="700">→</text>');
  const ok = outToken === expectedToken;
  const pFill = ok ? '#ecfdf5' : '#fef2f2';
  const pStroke = ok ? '#059669' : '#dc2626';
  const pText = ok ? '#059669' : '#dc2626';
  parts.push('<rect x="' + predX + '" y="' + baselineY + '" width="' + (boxW + 10) + '" height="' + boxH + '" rx="8" fill="' + pFill + '" stroke="' + pStroke + '" stroke-width="2.2"/>');
  parts.push('<text x="' + (predX + (boxW + 10) / 2) + '" y="' + (baselineY + boxH / 2 + 4.5) + '" text-anchor="middle" fill="' + pText + '" font-size="13" font-family="Consolas,Microsoft YaHei UI,sans-serif" font-weight="700">' + friendlyTok(outToken) + '</text>');

  svg.innerHTML = parts.join('');
}

function renderDrawer(r, stepIdx, ids, weights) {
  all('#drawer [role=tab]').forEach(btn => btn.setAttribute('aria-selected', String(btn.dataset.sub === subview)));
  $('sub-carry').hidden = subview !== 'carry';
  $('sub-breakdown').hidden = subview !== 'breakdown';
  $('sub-matrix').hidden = subview !== 'matrix';
  if (subview === 'carry') renderCarryCompare(r, stepIdx);
  else if (subview === 'breakdown') renderBreakdown(r, stepIdx, ids, weights);
  else renderMatrix(r, ids, weights);
}

function renderCarryCompare(r, stepIdx) {
  const activeCol = r.forward ? (r.out.length - step) : stepIdx;
  const width = Math.max(r.a.length, r.b.length, r.truth.length);
  const padA = r.a.padStart(width, ' '), padB = r.b.padStart(width, ' '), padT = r.truth.padStart(width, ' ');
  const places = Array.from({ length: width }, (_, k) => place(width - 1 - k).replace('位', '')).map(s => '<td class="vs-place">' + s + '</td>').join('');
  const carries = Array.from({ length: width }, (_, k) => {
    const colIdx = width - 1 - k;
    const c = r.cols[colIdx]?.incoming || 0;
    return '<td class="vs-carry">' + (c ? '+1' : '') + '</td>';
  }).join('');
  const rowA = [...padA].map((ch, k) => '<td class="' + (width - 1 - k === activeCol ? 'vs-active' : '') + '">' + (ch === ' ' ? '' : ch) + '</td>').join('');
  const rowB = [...padB].map((ch, k) => '<td class="' + (width - 1 - k === activeCol ? 'vs-active' : '') + '">' + (ch === ' ' ? '' : ch) + '</td>').join('');
  const rowT = [...padT].map((ch, k) => '<td class="' + (width - 1 - k === activeCol ? 'vs-active' : '') + '">' + ch + '</td>').join('');

  const seqChips = r.steps.map((s, i) =>
    (i ? '<span>→</span>' : '') + '<button type="button" class="seq-chip ' + (i === stepIdx ? 'active' : '') + '" data-step="' + (i + 1) + '">' + friendlyTok(s.token) + '</button>'
  ).join('');

  const rulerHtml = 'JK'.includes(r.m) ? (
    '<div class="sub-card">' +
      '<div class="side-head"><h3>为什么 J 组能突破 6 位算到 20 位？</h3><span class="mono">' + rulerScale + '× 间距</span></div>' +
      '<p class="muted">把位置编码想象成一把刻度尺。D 组训练时相邻数位总隔 1 格，超过 6 位就抓瞎；J 组每次训练随机把尺子拉长 1×–5×，让 6 位数提前见过更大跨度的位置间距。</p>' +
      '<label class="picker-row"><span>拖动体验训练时的位置缩放倍数</span><input id="scaleDemo" type="range" min="1" max="5" value="' + rulerScale + '"></label>' +
      '<div class="ruler-box"><div class="ruler-ticks"></div>' +
        [2, 1, 0].map(p => '<b class="ruler-mark" style="left:' + (90 - p * 11 * rulerScale) + '%">' + ['个', '十', '百'][p] + '</b>').join('') +
      '</div>' +
    '</div>'
  ) : (
    '<div class="sub-card">' +
      '<h3>当前模型（' + r.m + ' 组）的位置设计</h3>' +
      '<p>' + models[r.m][1] + '</p>' +
      '<p class="muted">可以在顶部切换为 <b>J 组（数位对齐 + 随机缩放）</b>，对比 12 位和 20 位大数加法的效果差距。</p>' +
    '</div>'
  );

  $('sub-carry').innerHTML =
    '<div class="carry-layout">' +
      '<div class="sub-card">' +
        '<h3>人算竖式 vs 模型逐字接龙</h3>' +
        '<div class="vertical-sum"><table class="vs-table">' +
          '<tr><td></td>' + places + '</tr>' +
          '<tr><td></td>' + carries + '</tr>' +
          '<tr><td></td>' + rowA + '</tr>' +
          '<tr><td>+</td>' + rowB + '</tr>' +
          '<tr class="vs-line"><td>=</td>' + rowT + '</tr>' +
        '</table></div>' +
        '<div class="seq-strip">' + seqChips + '</div>' +
        '<p class="muted">' + (r.reverse ? '模型从个位开始倒着往左吐字，所以先算低位再收进位，更容易学对。' : 'A 组从最高位正着猜，没看到个位就得先写最高位，遇到连续进位最容易错。') + '</p>' +
      '</div>' +
      rulerHtml +
    '</div>';

  const slider = $('scaleDemo');
  if (slider) {
    slider.oninput = function () {
      rulerScale = +this.value;
      renderCarryCompare(r, stepIdx);
    };
  }
}

function stripHtml(arr) {
  const sub = Array.from(arr.slice(0, 32));
  const peak = Math.max(...sub.map(Math.abs)) || 1;
  return '<div class="vec-strip">' + sub.map((v, i) =>
    '<i title="第 ' + (i + 1) + ' 维：' + v.toFixed(3) + '" style="background:' + (v < 0 ? '#d97706' : '#0f766e') + ';opacity:' + (.16 + .84 * Math.sqrt(Math.abs(v) / peak)) + '"></i>'
  ).join('') + '</div>';
}

function renderBreakdown(r, stepIdx, ids, weights) {
  const s = r.steps[stepIdx];
  const qIdx = ids.length - 1;
  const qInfo = describeTokenPos(r, qIdx);
  const headIdx = 4 * layer + head;
  const top4 = Array.from(weights, (w, i) => ({ i, w, info: describeTokenPos(r, i), raw: r.scores[qIdx][headIdx][i] }))
    .sort((a, b) => b.w - a.w)
    .slice(0, 4);
  const samePos = ids.map((_, i) => i).filter(i => i !== qIdx && r.pos[i] === r.pos[qIdx]);
  const activeProb = trial ? trial.prob : s.prob;
  const top5 = Array.from(activeProb, (p, i) => ({ i, p, logit: (trial ? trial.rawScores : s.rawScores)[i] }))
    .sort((a, b) => b.p - a.p)
    .slice(0, 5);

  const layerCards = [0, 1, 2, 3].map(lIdx => {
    const ld = s.layers[lIdx];
    const attNorm = l2(ld.attention).toFixed(1);
    const ffNorm = l2(ld.delta).toFixed(1);
    let bestH = 0, bestW = -1, bestSrc = 0;
    for (let hh = 0; hh < 4; hh++) {
      const wRow = s.att[4 * lIdx + hh];
      for (let i = 0; i < ids.length; i++) {
        if (describeTokenPos(r, i).isOperand && wRow[i] > bestW) {
          bestW = wRow[i]; bestH = hh; bestSrc = i;
        }
      }
    }
    const bestDesc = describeTokenPos(r, bestSrc);
    return '<button type="button" class="layer-tile ' + (lIdx === layer ? 'active' : '') + '" data-layer="' + lIdx + '">' +
      '<strong>第 ' + (lIdx + 1) + ' 层' + (lIdx === layer ? '（当前）' : '') + '</strong>' +
      '<span>' + (bestH + 1) + ' 号头最看 ' + bestDesc.short + '「' + friendlyTok(ids[bestSrc]) + '」(' + pct1(bestW) + ')</span>' +
      '<span class="muted">特征更新幅：注意力 ' + attNorm + ' · 前馈 ' + ffNorm + '</span>' +
    '</button>';
  }).join('');

  $('sub-breakdown').innerHTML =
    '<div class="breakdown-grid">' +
      '<div class="sub-card">' +
        '<div><span class="step-badge">1</span> <strong style="margin-left:6px">字符变向量 + 位置编码</strong></div>' +
        '<p class="muted">把站位字符「' + friendlyTok(ids[qIdx]) + '」变成 128 维向量（青色为正、橙色为负），旋转位置编号为 <b>' + r.pos[qIdx] + '</b>。</p>' +
        stripHtml(r.embeddings[qIdx]) +
        '<p class="muted">' + (samePos.length ? '题面里共享同一个位置编号的有：' + samePos.map(i => describeTokenPos(r, i).short + '「' + friendlyTok(ids[i]) + '」').join('、') : '这个位置编号目前只出现一次。') + '</p>' +
      '</div>' +
      '<div class="sub-card">' +
        '<div class="side-head"><div><span class="step-badge">2</span> <strong style="margin-left:6px">Q·K 打分 → Softmax 权重</strong></div>' +
        '<button type="button" class="text-btn" data-act="qkv">看原始向量</button></div>' +
        '<table class="mini-table"><thead><tr><th>前文来源</th><th>匹配分</th><th>权重</th></tr></thead><tbody>' +
          top4.map((item, k) => '<tr class="' + (k === 0 ? 'top-row' : '') + '"><td>' + item.info.short + '「' + friendlyTok(ids[item.i]) + '」</td><td>' + (trial && item.i === source ? '已屏蔽' : item.raw.toFixed(2)) + '</td><td>' + pct1(item.w) + '</td></tr>').join('') +
        '</tbody></table>' +
      '</div>' +
      '<div class="sub-card">' +
        '<div><span class="step-badge">3</span> <strong style="margin-left:6px">4 层网络逐层接力加工</strong></div>' +
        '<p class="muted">每一层都包含“4 个头各自读数 + 前馈网络算进位”。点任意一层可切换上方连线图：</p>' +
        '<div class="layer-grid">' + layerCards + '</div>' +
      '</div>' +
      '<div class="sub-card">' +
        '<div><span class="step-badge">4</span> <strong style="margin-left:6px">最终打分 → 挑最高分写出</strong></div>' +
        '<p class="muted">第 4 层输出 16 个符号的原始得分（Logits），经 Softmax 变成概率后选最高分「' + friendlyTok(trial ? trial.token : s.token) + '」。</p>' +
        '<table class="mini-table"><thead><tr><th>候选符号</th><th>原始分 Logit</th><th>概率</th></tr></thead><tbody>' +
          top5.map((item, k) => '<tr class="' + (k === 0 ? 'top-row' : '') + '"><td>' + friendlyTok(item.i) + '</td><td>' + (item.logit >= 0 ? '+' : '') + item.logit.toFixed(2) + '</td><td>' + rate(item.p) + '</td></tr>').join('') +
        '</tbody></table>' +
      '</div>' +
    '</div>';
}

function renderMatrix(r, ids) {
  const headIdx = 4 * layer + head;
  const count = ids.length;
  const qRow = count - 1;
  const top3 = Array.from(r.matrices[qRow][headIdx], (w, j) => ({ w, j }))
    .filter(x => describeTokenPos(r, x.j).isOperand)
    .sort((a, b) => b.w - a.w)
    .slice(0, 3)
    .map(x => x.j);

  $('sub-matrix').innerHTML =
    '<div class="matrix-wrap">' +
      '<p class="muted">第 ' + (layer + 1) + ' 层 ' + (head + 1) + ' 号头的完整因果矩阵：每一行是站位，每一列是回头看的字；写字时不能偷看后面的答案，所以右上角永远空白。</p>' +
      '<div class="legend-bar">' +
        '<span class="legend-item"><i class="swatch-box amber"></i><strong>黄色横框</strong> = 当前选中的这一步所在行</span>' +
        '<span class="legend-item"><i class="swatch-box red"></i><strong>红色小框</strong> = 这一步最盯住的前 3 个输入数字</span>' +
      '</div>' +
      '<div class="matrix-scroll"><canvas id="matrixCanvas"></canvas></div>' +
      '<div class="muted mono" id="matrixHover">把鼠标移到格子上，查看模型从哪个字回头看哪个字。</div>' +
    '</div>';

  const cv = $('matrixCanvas');
  const g = cv.getContext('2d');
  const tile = Math.max(10, Math.min(28, Math.floor(620 / count)));
  const gap = 42;
  const size = gap + tile * count + 12;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = size * dpr;
  cv.height = size * dpr;
  cv.style.width = size + 'px';
  cv.style.height = size + 'px';
  g.scale(dpr, dpr);
  g.fillStyle = '#f8fafc';
  g.fillRect(0, 0, size, size);

  const stops = [[237, 242, 247], [94, 194, 185], [15, 118, 110]];
  const tint = w => {
    const t = Math.sqrt(w);
    const k = t < .6 ? 0 : 1;
    const u = k === 0 ? t / .6 : (t - .6) / .4;
    return 'rgb(' + stops[k].map((v, c) => Math.round(v + (stops[k + 1][c] - v) * u)).join(',') + ')';
  };

  g.font = Math.min(12, Math.max(9, tile * .5)) + 'px Consolas,"Microsoft YaHei UI",sans-serif';
  g.textBaseline = 'middle';
  for (let i = 0; i < count; i++) {
    const row = r.matrices[i][headIdx];
    for (let j = 0; j <= i; j++) {
      g.fillStyle = tint(row[j]);
      g.fillRect(gap + j * tile, gap + i * tile, tile - 1, tile - 1);
    }
    const lbl = axisTok(ids[i]);
    g.fillStyle = '#1e293b';
    g.textAlign = 'right';
    g.fillText(lbl, gap - 8, gap + i * tile + tile / 2);
    g.textAlign = 'center';
    g.fillText(lbl, gap + i * tile + tile / 2, gap - 14);
  }
  g.strokeStyle = '#d97706';
  g.lineWidth = 2;
  g.strokeRect(gap, gap + qRow * tile, tile * count, tile);
  for (const j of top3) {
    g.strokeStyle = '#dc2626';
    g.lineWidth = 2;
    g.strokeRect(gap + j * tile, gap + qRow * tile, tile, tile);
  }

  cv.onmousemove = e => {
    const rect = cv.getBoundingClientRect();
    const x = Math.floor((e.clientX - rect.left - gap) / tile);
    const y = Math.floor((e.clientY - rect.top - gap) / tile);
    if (x >= 0 && x < count && y >= 0 && y < count) {
      const yInfo = describeTokenPos(r, y), xInfo = describeTokenPos(r, x);
      $('matrixHover').textContent = x > y
        ? '站在 ' + yInfo.short + '「' + friendlyTok(ids[y]) + '」→ 无法偷看后面的「' + friendlyTok(ids[x]) + '」（因果遮罩）'
        : '站在 ' + yInfo.short + '「' + friendlyTok(ids[y]) + '」→ 回头看 ' + xInfo.short + '「' + friendlyTok(ids[x]) + '」 · 权重 ' + (r.matrices[y][headIdx][x] * 100).toFixed(2) + '%';
    }
  };
}

function showQkvModal() {
  if (!run) return;
  const ids = getIdsForStep(run, step - 1);
  const i = ids.length - 1, j = source, off = head * 32, headIdx = 4 * layer + head;
  const q = run.qkv[layer][i], k = run.qkv[layer][j];
  const row = (trial || run.steps[step - 1]).att[headIdx];
  let dot = 0;
  for (let d = 0; d < 32; d++) dot += q[off + d] * k[128 + off + d];
  modal('Q、K、V 内部计算细节',
    '<p>第 ' + (layer + 1) + ' 层 ' + (head + 1) + ' 号头：<b>' + describeTokenPos(run, i).full + '</b> 回头读取 <b>' + describeTokenPos(run, j).full + '</b>。</p>' +
    '<h3>1. 查询 Q 与键 K 匹配打分</h3>' +
    stripHtml(q.slice(off, off + 32)) + stripHtml(k.slice(128 + off, 160 + off)) +
    '<div class="kv mono">32 维内积 = ' + dot.toFixed(4) + '；除以 √32 得到原始分 ' + run.scores[i][headIdx][j].toFixed(4) + '。</div>' +
    '<h3>2. Softmax 归一化</h3>' +
    '<div class="kv">' + (trial ? '当前连接已被手动屏蔽，权重强制为 0%，其余位置重新分配总和 100%。' : '经过 Softmax 后，这条连接分到 <b>' + rate(row[j]) + '</b> 的注意力。') + '</div>' +
    '<h3>3. 乘以值向量 V 汇总带回</h3>' +
    stripHtml(k.slice(256 + off, 288 + off)) +
    '<div class="kv">用权重 ' + rate(row[j]) + ' 乘以上面这个 32 维值向量 V，与其他位置相加，得到这一步读取到的全部信息。</div>');
}

/* Tab 2: Compare Page */
let comparePair = ['35847', '27635'], batchResults = [];
function comparePage(previousRange) {
  $('compare').innerHTML =
    '<div class="page-head"><div><h1>模型同屏打擂台</h1><p class="lead">同一道加法题，让不同写法和位置编码的模型当场同台计算。</p></div>' +
    '<button class="seed-chip" type="button" data-act="config"><i data-i="Settings2"></i>训练种子 ' + seed + '</button></div>' +
    '<form class="panel compare-form" id="match">' +
      '<label class="field"><span>加数 A</span><input inputmode="numeric" maxlength="24" id="ca" value="' + comparePair[0] + '"></label>' +
      '<span class="op-plus">+</span>' +
      '<label class="field"><span>加数 B</span><input inputmode="numeric" maxlength="24" id="cb" value="' + comparePair[1] + '"></label>' +
      '<label class="field"><span>对比组</span><select class="std-select" id="range"><option value="ABDJ">核心 4 组（A / B / D / J）</option><option value="ABCDEFGHIJK">全部 11 个模型</option><option value="DEFG">补零对照（D / E / F / G）</option><option value="DFJK">随机缩放对照（D / F / J / K）</option></select></label>' +
      '<button class="cta-btn" type="submit">' + icon('Play') + '开始同屏对比</button>' +
      '<div class="presets-row" style="flex-basis:100%"><span class="muted">快速切换：</span>' +
        '<button type="button" class="preset-btn" data-cpreset="default">五位进位</button>' +
        '<button type="button" class="preset-btn" data-cpreset="chain">连续进位 199999+100001</button>' +
        '<button type="button" class="preset-btn" data-cpreset="long12">十二位外推</button>' +
        '<button type="button" class="preset-btn" data-cpreset="long20">二十位极限</button>' +
      '</div>' +
    '</form>' +
    '<div class="res-head"><h2>各模型作答结果</h2><div id="comparisonStatus" class="muted"></div></div>' +
    '<div class="compare-cards" id="cards"></div>';
  all('#compare [data-i]').forEach(n => { n.outerHTML = icon(n.dataset.i); });
  if (previousRange) $('range').value = previousRange;
  $('match').onsubmit = e => { e.preventDefault(); compare(); };
  if (!busy) compare(); else $('comparisonStatus').textContent = '等待模型空闲…';
}

async function compare() {
  if (busy) return;
  const pair = read($('ca'), $('cb'));
  if (!pair) return;
  comparePair = pair;
  const modes = [...$('range').value], cards = $('cards'), statusEl = $('comparisonStatus');
  cards.innerHTML = '';
  batchResults = [];
  setBusy(true);
  try {
    for (const m of modes) {
      if (page !== 'compare' || !cards.isConnected) break;
      statusEl.textContent = '正在运行 ' + m + ' 组…';
      const r = await calculate(m, ...pair, seed);
      batchResults.push(r);
      let ans = r.answer;
      if (!r.correct && r.raw && ans.length === r.truth.length) {
        ans = [...ans].map((v, i) => v === r.truth[i] ? v : '<mark>' + v + '</mark>').join('');
      }
      cards.insertAdjacentHTML('beforeend',
        '<article class="panel match-card">' +
          '<div class="res-head"><h3>' + badge(m) + models[m][0] + '</h3>' + flag(r.correct) + '</div>' +
          '<div class="res-big ' + (r.correct ? '' : 'bad') + '" style="font-size:' + (ans.length > 13 ? 20 : 28) + 'px">' + ans + '</div>' +
          '<p class="muted">' + models[m][1] + '</p>' +
          '<div class="res-head"><span class="mono muted">' + r.ms.toFixed(1) + ' ms</span><button type="button" class="text-btn" data-switch="' + m + '">查看它的思考过程 ' + icon('ArrowRight') + '</button></div>' +
        '</article>');
    }
    if (batchResults.length) {
      statusEl.innerHTML = '标准答案 ' + mono(batchResults[0].truth) + ' · 答对 <b>' + batchResults.filter(r => r.correct).length + ' / ' + modes.length + '</b>';
    }
  } catch (e) {
    statusEl.textContent = e.message;
  } finally {
    setBusy(false);
  }
}

/* Tab 3: Research Page */
let metric = 'length', selected = ['D', 'G', 'H', 'J'], dataSeed = -1, carryType = 'relay';
const metricLabels = { length: '长度泛化（1–20 位）', carry: '进位传播测试', trace: '训练过程曲线', extra: '独立补充实验' };
const carryOptions = {
  relay: ['连续传递进位', '个位先产生进位，其余进位列两数之和恰好为 9，必须等低位进位一层层传上去。'],
  direct: ['各列独立进位', '每一列本身相加都满 10，不需要等低位传来 1 就能单独进位。'],
  off: ['取消首次进位（对照）', '把连续传递题的个位减 1，整道题不再触发进位，用来排除“数字长相”干扰。'],
};
const seriesColors = ['#0f766e', '#2563eb', '#d97706', '#7c3aed', '#db2777', '#059669', '#dc2626', '#0284c7', '#65a30d', '#475569', '#9333ea'];
function mcolor(m) { return seriesColors['JGDHEFBCAIK'.indexOf(m)]; }
function arr(m) {
  if (metric === 'length') return stats[m].map(s => s.length);
  if (metric === 'trace') return stats[m].map(s => s.trace.map(r => r[1] / 2305 * 100));
  if (metric === 'extra') return stats[m].map(s => s.extra);
  return stats[m].map(s => s.carry[carryType]);
}
function dataVal(r, i) { return dataSeed < 0 ? median(r.map(row => row[i])) : r[dataSeed][i]; }

function researchPage() {
  const j10 = median(stats.J.map(s => s.length[9])).toFixed(1);
  const j12 = median(stats.J.map(s => s.length[11])).toFixed(1);
  const j15 = median(stats.J.map(s => s.length[14])).toFixed(1);
  const j20 = median(stats.J.map(s => s.length[19])).toFixed(1);
  const aCarry5 = median(stats.A.map(s => s.carry.relay[4])).toFixed(1);
  const bCarry5 = median(stats.B.map(s => s.carry.relay[4])).toFixed(1);
  const d10 = median(stats.D.map(s => s.length[9])).toFixed(1);
  const jSeeds20 = stats.J.map(s => s.length[19].toFixed(1) + '%').join(' / ');

  const kpis =
    '<div class="kpi-grid">' +
      '<div class="panel kpi-card"><span class="muted">J 组 12 位外推准确率</span><div class="kpi-num">' + j12 + '%</div><p class="muted">只训 1–6 位：10 位 ' + j10 + '%，15 位 ' + j15 + '%，20 位 ' + j20 + '%。</p></div>' +
      '<div class="panel kpi-card"><span class="muted">倒序破解 5 级连环进位</span><div class="kpi-num">' + aCarry5 + '% → ' + bCarry5 + '%</div><p class="muted">6 位数连环进位题上，正序 A 组几乎全崩，改为倒序 B 组立刻接近满分。</p></div>' +
      '<div class="panel kpi-card"><span class="muted">10 位外推三步跃迁</span><div class="kpi-num">0% → ' + d10 + '% → ' + j10 + '%</div><p class="muted">普通倒序 B 组（0%）→ 数位对齐 D 组（' + d10 + '%）→ 随机缩放 J 组（' + j10 + '%）。</p></div>' +
      '<div class="panel kpi-card"><span class="muted">诚实记录能力边界</span><div class="kpi-num">' + jSeeds20 + '</div><p class="muted">20 位外推受随机种子波动影响大，真实工程中精确计算仍需代码/工具兜底。</p></div>' +
    '</div>';

  const modes = [...(metric === 'extra' ? 'DFJK' : metric === 'trace' ? 'ABCDEFGHIJK' : 'ABCDEFGHIJ')];
  const captions = {
    length: ['只学到 6 位，加数变长到 20 位还能算对吗？', '7 至 20 位每档测试 1,000 道全新题（等长与不等长各半），按较长加数位数统计。'],
    trace: ['训练过程中哪一步突然“开窍”？', '所有模型统一训练 4,000 步，用同一组 2,305 道验证题追踪准确率曲线。'],
    carry: ['进位链越来越长时，谁会率先崩溃？', '每档 200 道六位数加法。' + carryOptions[carryType][1]],
    extra: ['独立补充测试（预留最高进位有效吗？）', '在全新的 4,000 道测试题（7/10/15/20 位各 1,000 题）上复核 J 组与 K 组。'],
  };
  const title = captions[metric];
  const ticks = metric === 'trace' ? stats.A[0].trace.map(r => r[0]) : metric === 'extra' ? [7, 10, 15, 20] : Array.from({ length: metric === 'length' ? 20 : 5 }, (_, i) => i + 1);
  const unit = metric === 'trace' ? '训练步数' : metric === 'carry' ? (carryType === 'off' ? '原进位列数' : '进位列数') : '加数位数';

  $('research').innerHTML =
    '<div class="page-head"><div><h1>实验发现与数据</h1><p class="lead">十组主实验 + 一组补充实验共 33 次训练、90 万条逐题预测核验。</p></div>' +
    '<select id="dataSeed" aria-label="统计方式" class="std-select" style="width:auto">' + [-1, 0, 1, 2].map(i => '<option value="' + i + '" ' + (dataSeed === i ? 'selected' : '') + '>' + (i === -1 ? '三次训练中位数' : '仅看种子 ' + seeds[i]) + '</option>').join('') + '</select></div>' +
    kpis +
    '<div class="metric-tabs">' + Object.keys(metricLabels).map(k => '<button type="button" class="' + (metric === k ? 'active' : '') + '" data-metric="' + k + '">' + metricLabels[k] + '</button>').join('') + '</div>' +
    '<div class="panel" style="margin-bottom:16px"><h2>' + title[0] + '</h2><p class="muted" style="margin-top:4px">' + title[1] + '</p>' +
      '<div class="legend-pills">' + modes.map(m => '<button type="button" class="pill" aria-pressed="' + selected.includes(m) + '" data-legend="' + m + '" style="--series:' + mcolor(m) + '"><i></i>' + m + ' · ' + models[m][0].replace('（推荐）', '') + '</button>').join('') + '</div>' +
      '<div id="graph"></div><div id="point" aria-live="polite"></div>' +
    '</div>' +
    '<div class="panel"><h2>各组完整准确率数据表</h2><div class="table-scroll"><table class="data-table"><thead><tr><th>模型</th>' + ticks.map(i => '<th>' + i + (metric === 'trace' ? '步' : metric === 'carry' ? '列' : '位') + '</th>').join('') + '</tr></thead><tbody>' +
      modes.map(m => '<tr><th>' + badge(m) + models[m][0].replace('（推荐）', '') + '</th>' + ticks.map((_, i) => '<td>' + absRate(dataVal(arr(m), i)) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table></div></div>';

  if (metric === 'carry') {
    const choice = document.createElement('select');
    choice.className = 'std-select';
    choice.style.width = 'auto';
    choice.setAttribute('aria-label', '进位方式');
    for (const [k, v] of Object.entries(carryOptions)) choice.add(new Option(v[0], k));
    choice.value = carryType;
    choice.onchange = () => { carryType = choice.value; researchPage(); };
    one('#research .metric-tabs').appendChild(choice);
  }
  $('dataSeed').onchange = e => { dataSeed = +e.target.value; researchPage(); };

  const graph = $('graph'), active = modes.filter(m => selected.includes(m));
  function chart() {
    if (!graph.isConnected) return;
    const w = graph.clientWidth, h = 290, margin = w < 560 ? 44 : 56;
    const x = i => margin + (w - margin - 20) * (ticks[i] - ticks[0]) / (ticks[ticks.length - 1] - ticks[0]);
    const y = v => h - 34 - (h - 52) * v / 100;
    let svg = '';
    for (let i = 0; i <= 100; i += 20) {
      svg += '<text x="' + (margin - 8) + '" y="' + (y(i) + 4) + '" text-anchor="end" fill="#64748b" font-size="11">' + i + '%</text>';
      svg += '<path stroke="#e2e8f0" d="M' + margin + ' ' + y(i) + ' H' + (w - 18) + '"/>';
    }
    ticks.forEach((t, i) => {
      if (metric === 'trace' && i < 3 && i !== 0) return;
      if (w < 540 && ticks.length > 8 && i % 2 && i !== ticks.length - 1) return;
      svg += '<text x="' + x(i) + '" y="' + (h - 10) + '" text-anchor="middle" fill="#475569" font-size="11">' + t + '</text>';
    });
    if (metric === 'length') {
      const border = (x(5) + x(6)) / 2;
      svg += '<rect x="' + margin + '" y="18" width="' + (border - margin) + '" height="' + (h - 52) + '" fill="#0f766e" opacity=".06"/>';
      svg += '<path stroke="#0f766e" stroke-dasharray="4 4" d="M' + border + ' 18 V' + (h - 34) + '"/>';
      svg += '<text x="' + ((margin + border) / 2) + '" y="36" text-anchor="middle" fill="#0f766e" font-size="11" font-weight="700">训练范围 (1–6位)</text>';
      svg += '<text x="' + ((border + w - 20) / 2) + '" y="36" text-anchor="middle" fill="#64748b" font-size="11">未见过的外推测试区 (7–20位)</text>';
    }
    for (const m of active) {
      const r = arr(m), pts = ticks.map((_, i) => [x(i), y(dataVal(r, i))]);
      svg += '<polyline fill="none" stroke-linejoin="round" stroke="' + mcolor(m) + '" stroke-width="2.6" points="' + pts.join(' ') + '"/>';
      svg += pts.map(([cx, cy]) => '<circle cx="' + cx + '" cy="' + cy + '" r="3.6" fill="' + mcolor(m) + '"/>').join('');
    }
    graph.innerHTML = '<svg width="100%" height="' + h + '" role="img" aria-label="' + title[0] + '">' + svg + '<line id="cursor" y1="14" y2="' + (h - 30) + '" stroke="#475569" stroke-dasharray="4 3"/></svg>';
    function inspect(i) {
      const bar = $('cursor');
      bar.setAttribute('x1', x(i));
      bar.setAttribute('x2', x(i));
      $('point').innerHTML = '<strong>' + unit + ' ' + ticks[i] + '：</strong>' + active.map(m => '<span style="color:' + mcolor(m) + ';font-weight:700">' + m + ' ' + absRate(dataVal(arr(m), i)) + '</span>').join('');
    }
    graph.onpointermove = e => {
      let j = 0;
      const xx = e.clientX - graph.getBoundingClientRect().left;
      for (let i = 1; i < ticks.length; i++) if (Math.abs(xx - x(i)) < Math.abs(xx - x(j))) j = i;
      inspect(j);
    };
    inspect(ticks.length - 1);
  }
  chart();
  window.onresize = chart;
}

/* Navigation & Modals */
function navigate() {
  const next = location.hash.slice(1);
  page = ['research', 'compare'].includes(next) ? next : 'lab';
  pause();
  all('main > section').forEach(el => { el.hidden = el.id !== page; });
  all('.topnav a').forEach(el => el.classList.toggle('active', el.dataset.nav === page));
  if (page === 'compare') {
    if (run) comparePair = [run.a, run.b];
    comparePage();
  } else if (page === 'research') {
    researchPage();
  } else if (run) {
    render();
  } else if (!busy) {
    submit(false);
  }
  window.scrollTo(0, 0);
}

function help() {
  modal('AddFormer 实验室原理与 2 分钟答辩路线',
    '<h3>1. 这个实验在研究什么？</h3><p>我们训练了 11 组（A–K）只有 4 层、4 个注意力头的微型 Transformer。所有模型在训练时<b>只学过 1 到 6 位加法</b>，用来测试两个问题：① 它真的学会了“对齐数位与进位”的算法吗？② 只靠改变写法和位置编码，能不能算对 20 位数？</p>' +
    '<h3>2. 最推荐的 2 分钟现场演示顺序</h3>' +
    '<p><b>① 默认题 35847 + 27635（J 组）：</b>停在第 1 步，用连线图展示模型怎么跳过前面所有数字、一眼盯住两个加数的个位「7」和「5」，算出个位「2」。</p>' +
    '<p><b>② ✂ 现场做“蒙眼实验”：</b>切到<b>第 3 层第 4 号头</b>，点击左侧个位「5」并点黄色的<b>「✂ 蒙住 5」</b>按钮，模型看不到 5 后立刻改口算成 <b>7</b>（按 7+0=7 算）！直接证明这个注意力头真的在搬运个位数字。</p>' +
    '<p><b>③ 切到「模型同屏打擂台」试“连续进位 199999+100001”与“十二位/二十位外推”：</b>普通正序 A 组算错成 309000，二十位只有 <b>J 组（数位对齐 + 随机缩放）</b>还能保持高准确率。</p>' +
    '<h3>3. 运行与核验说明</h3><p>所有 33 个模型权重都在你的浏览器本地通过 WASM/CPU 实时推理，零联网。结果与 PyTorch 原始权重逐题核对一致。</p>');
}

function config() {
  modal('切换训练随机种子',
    '<p>同一组方案用三个不同随机种子（1214 / 1215 / 1216）从头训练了三次。切换后会在本机重新加载对应权重并计算。</p>' +
    '<div class="metric-tabs">' + seeds.map(s => '<button type="button" data-seed="' + s + '" class="' + (seed === s ? 'active' : '') + '">种子 ' + s + '</button>').join('') + '</div>' +
    '<h3>' + models[$('model').value][0] + '</h3><p>' + models[$('model').value][1] + '</p>');
}

const actions = {
  help,
  config,
  close: closeModal,
  play,
  prev: () => jump(step - 1),
  next: () => jump(step + 1),
  speed: () => { speed = speed === 1 ? 2 : speed === 2 ? .5 : 1; one('[data-act=speed]').textContent = speed + '×'; },
  random: () => { setPair(randomInt(5), randomInt(5)); submit(true); },
  besthead: () => { if (run) findBestHead(run, step - 1); },
  mask: toggleMask,
  qkv: showQkvModal,
  async full() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch (e) { toast('浏览器未允许全屏，请按 F11'); }
  },
};

document.onfullscreenchange = () => {
  one('[data-act=full]').innerHTML = icon(document.fullscreenElement ? 'Minimize' : 'Maximize');
};

const PRESETS = {
  default: ['35847', '27635'],
  chain: ['199999', '100001'],
  long12: ['384729104856', '619283746519'],
  long20: ['12345678901234567890', '98765432109876543210'],
};

document.addEventListener('click', e => {
  if (e.target === $('shade')) { closeModal(); return; }
  const arcTok = e.target.closest('.arc-token');
  if (arcTok && run && !busy) {
    pause();
    source = +arcTok.dataset.src;
    trial = null;
    render();
    return;
  }
  const btn = e.target.closest('button');
  if (!btn || btn.disabled) return;
  const d = btn.dataset;
  if (d.act && actions[d.act]) actions[d.act]();
  if (d.preset && PRESETS[d.preset]) { setPair(...PRESETS[d.preset]); submit(true); }
  if (d.cpreset && PRESETS[d.cpreset]) { $('ca').value = PRESETS[d.cpreset][0]; $('cb').value = PRESETS[d.cpreset][1]; compare(); }
  if (d.step) jump(+d.step);
  if (d.layer !== undefined && run) { pause(); layer = +d.layer; trial = null; chooseDefaultSource(run, step - 1); render(); }
  if (d.head !== undefined && run) { pause(); head = +d.head; trial = null; chooseDefaultSource(run, step - 1); render(); }
  if (d.sub && run) { subview = d.sub; renderDrawer(run, step - 1, getIdsForStep(run, step - 1), (trial || run.steps[step - 1]).att[4 * layer + head]); }
  if (d.seed && !busy) {
    seed = +d.seed;
    $('seedText').textContent = '种子 ' + seed;
    closeModal();
    inputs();
    if (page === 'compare') {
      const p = read($('ca'), $('cb'));
      if (p) comparePair = p;
      comparePage($('range').value);
    } else submit(false);
  }
  if (d.switch && !busy) {
    run = batchResults.find(r => r.m === d.switch);
    $('model').value = run.m;
    setPair(run.a, run.b);
    editing = false;
    trial = null;
    step = 1;
    chooseDefaultSource(run, 0);
    showAnswer();
    location.hash = 'lab';
  }
  if (d.metric) {
    metric = d.metric;
    selected = metric === 'extra' ? ['D', 'F', 'J', 'K'] : metric === 'carry' ? ['A', 'B'] : metric === 'trace' ? ['A', 'B', 'D', 'J'] : ['D', 'G', 'H', 'J'];
    researchPage();
  }
  if (d.legend) {
    if (selected.includes(d.legend) && selected.length === 1) { toast('请至少保留一个模型'); return; }
    selected = selected.includes(d.legend) ? selected.filter(m => m !== d.legend) : selected.concat(d.legend);
    researchPage();
  }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('shade').hidden) { closeModal(); return; }
  if (page !== 'lab' || !$('shade').hidden || ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); jump(step + (e.key === 'ArrowLeft' ? -1 : 1)); }
  if (e.code === 'Space' && e.target.tagName !== 'BUTTON') { e.preventDefault(); play(); }
});

window.onhashchange = navigate;
navigate();
