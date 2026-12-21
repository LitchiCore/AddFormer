'use strict';

const $ = id => document.getElementById(id);
const one = s => document.querySelector(s);
const all = s => Array.from(document.querySelectorAll(s));
const icon = name => '<svg aria-hidden="true" class="ic" viewBox="0 0 24 24">' + paths[name] + '</svg>';
all('[data-i]').forEach(n => { n.outerHTML = icon(n.dataset.i); });

const models = {
  A: ['普通正序（基线）', '按人眼从左往右写答案；没看到低位进位就得先猜高位，超过 6 位直接崩溃。'],
  B: ['答案倒着写', '模仿列竖式先写个位，6 位以内几乎满分，但超过 6 位仍会归零。'],
  C: ['题面与答案全倒序', '加数和答案都从个位排起，学会很快，但依然算不对超过 6 位的大数。'],
  D: ['倒着写 + 数位对齐', '给同列数字贴相同位标，开始突破 6 位限制，10 位中位数约 50.8%。'],
  E: ['对齐 + 加数补零', '把较短的加数左边补零对齐，10 位表现升至 83.9%，15 位仍大幅下降。'],
  F: ['对齐 + 预留进位', '答案固定比最长加数多一位（无进位写 0），10 位中位数为 64.7%。'],
  G: ['对齐 + 两端补零', '短加数补零且答案预留最高进位，12 位中位数 62.9%，优于 D 组。'],
  H: ['对齐 + 更改编号', '在两端补零上调整已写数字编号，10 位可达 98.2%，12 位掉到 19.1%。'],
  I: ['算盘式嵌入', '全倒序并额外标记数位序号，20 位测试中全部过短提前停止。'],
  J: ['数位对齐 + 随机缩放（最佳）', '训练时随机拉伸位置刻度，只学 1–6 位就能稳步算出 12–20 位大数。'],
  K: ['随机缩放 + 预留进位（补充）', '在 J 组基础上多预留一位，独立复核时不如 J 组稳定。'],
};
const groups = Object.keys(models);
const seeds = [1214, 1215, 1216];
const tok = t => t < 10 ? String(t) : ['□', '+', '=', '终', '始', '?'][t - 10];
const friendlyTok = t => t === 13 ? '结束' : t === 14 ? '开始' : t === 10 ? '空' : tok(t);
const padded = m => 'FGHK'.includes(m);
const rate = p => p > .9999 ? '>99.99%' : (p * 100).toFixed(2) + '%';
const absRate = v => v.toFixed(1) + '%';
const median = a => a.slice().sort((x, y) => x - y)[1];
const badge = m => '<b class="badge' + (m === 'J' ? ' best' : '') + '">' + m + '</b>';
const mono = v => '<span class="mono">' + v + '</span>';

function place(i) {
  const names = ['个', '十', '百', '千', '万', '十万', '百万', '千万', '亿', '十亿'];
  return names[i] !== undefined ? names[i] + '位' : '右起第 ' + (i + 1) + ' 位';
}

const PRESETS = {
  base5: ['35847', '27635'],
  carry6: ['199999', '100001'],
  ext12: ['384729104856', '619283746519'],
  ext15: ['839204716582934', '274819365418276'],
  ext20: ['27481930562847193056', '61304827195031624831'],
};

let seed = 1214;
let page = 'arena';
let arenaPair = PRESETS.ext12.slice();
let arenaBatch = [];
let arenaEpoch = 0;
let activePreset = 'ext12';

let stepRun = null;
let stepIdx = 1; // 1-indexed
let stepEditing = false;
let stepTimer = null;
let speed = 1;
let rulerScale = 3;

let busy = false;
let toastTime = null;
let focusReturn = null;

$('sModel').innerHTML = groups.map(m => '<option value="' + m + '">' + m + ' · ' + models[m][0] + '</option>').join('');
$('sModel').value = 'J';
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

/* Offline Worker & Weight Loader (file:/// compatible) */
function workerMain() {
  let run;
  self.onmessage = e => {
    try {
      if (!run) run = createEngine(e.data.binary);
      const t = performance.now();
      const result = run(e.data);
      result.ms = performance.now() - t;
      self.postMessage(result);
    } catch (error) {
      self.postMessage({ error: error.message });
    }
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
        reject(Error('缺少权重文件 weights/' + key + '.js，请保留完整 weights 文件夹后打开'));
      }
    };
    document.head.appendChild(script);
  });
}

async function calculate(m, a, b, s) {
  const key = m + s;
  const bytes = key === cached ? null : await loadWeights(key);
  const req = { key, a, b, bytes, binary: denseBinary };
  let result;
  if (worker) {
    try {
      result = await new Promise((resolve, reject) => {
        pending = { resolve, reject };
        worker.postMessage(req, bytes ? [bytes] : []);
      });
    } catch (e) {
      if (e.message === 'worker') return calculate(m, a, b, s);
      throw e;
    }
  } else {
    if (!engine) engine = createEngine(denseBinary);
    const now = performance.now();
    result = engine(req);
    result.ms = performance.now() - now;
  }
  cached = key;

  const n = Math.max(a.length, b.length);
  const cols = [];
  let carry = 0, carries = 0, curChain = 0, longestChain = 0, truth = '';
  for (let i = 0; i < n; i++) {
    const x = Number(a[a.length - 1 - i] || 0);
    const y = Number(b[b.length - 1 - i] || 0);
    const sum = x + y + carry;
    const outCarry = Math.floor(sum / 10);
    if (outCarry) {
      carries++;
      curChain++;
      if (curChain > longestChain) longestChain = curChain;
    } else {
      curChain = 0;
    }
    cols.push({ x, y, incoming: carry, carry: outCarry, digit: sum % 10, sum });
    truth = (sum % 10) + truth;
    carry = outCarry;
  }
  if (carry) {
    truth = '1' + truth;
    cols.push({ incoming: 1, carry: 0, digit: 1, extra: true });
  }
  const correct = result.raw === (padded(m) ? truth.padStart(n + 1, '0') : truth);
  let answer = result.raw;
  if (answer && padded(m) && answer.length === n + 1 && answer[0] === '0') answer = answer.slice(1);
  const invalid = result.stopped ? '输出格式异常' : '未正常结束';
  const out = result.raw || (result.reverse ? result.generated.slice().reverse() : result.generated).map(tok).join('') || '?';
  return Object.assign(result, {
    a, b, m, s, truth, cols, carries, longestChain,
    correct, answer: answer || invalid, out, forward: m === 'A', n,
  });
}

function readPair(inputA, inputB) {
  const rows = [inputA, inputB].map(x => x.value.trim());
  const bad = rows.findIndex(x => !/^\d{1,20}$/.test(x));
  if (bad !== -1) {
    [inputA, inputB][bad].focus();
    toast('请输入 1 至 20 位的非负整数');
    return null;
  }
  return rows.map(x => x.replace(/^0+(?=\d)/, ''));
}

function randomInt(len) {
  return Array.from({ length: len }, (_, i) => i === 0 ? 1 + Math.floor(Math.random() * 9) : Math.floor(Math.random() * 10)).join('');
}

function flag(ok) {
  return '<span class="flag ' + (ok ? '' : 'bad') + '">' + icon(ok ? 'CircleCheck' : 'CircleX') + (ok ? '算对了' : '算错了') + '</span>';
}

function diagnoseResult(r) {
  if (r.correct) {
    return { cls: 'ok', label: '完全正确', displayHtml: r.answer, note: '逐位核对与标准答案完全一致。' };
  }
  if (!r.stopped) {
    return { cls: 'bad', label: '超时未结束', displayHtml: '未能正常结束', note: '已连续写出 ' + r.generated.length + ' 个符号仍未停止。' };
  }
  if (!r.raw) {
    return { cls: 'bad', label: '输出格式异常', displayHtml: r.out, note: '生成了非数字字符或空结果。' };
  }
  if (r.answer.length !== r.truth.length) {
    return {
      cls: 'bad',
      label: '位数出错',
      displayHtml: r.answer,
      note: '写出 ' + r.answer.length + ' 位，标准答案应为 ' + r.truth.length + ' 位。',
    };
  }
  let diffCount = 0;
  const marked = [...r.answer].map((ch, i) => {
    if (ch === r.truth[i]) return ch;
    diffCount++;
    return '<mark>' + ch + '</mark>';
  }).join('');
  return {
    cls: 'bad',
    label: '错在 ' + diffCount + ' 个数位',
    displayHtml: marked,
    note: '位数相同，红底标注为写错的数字。',
  };
}

function setBusy(on) {
  busy = on;
  for (const el of all('form input, form select, form button, [data-seed], [data-switch]')) el.disabled = on;
  if ($('arenaRun')) $('arenaRun').innerHTML = on ? '正在计算…' : icon('Play') + '开始同屏计算';
  if ($('stepRun')) $('stepRun').innerHTML = on ? '正在计算…' : icon('Play') + '开始演示';
}

function syncPresetHighlight(attr, key) {
  all('[' + attr + ']').forEach(btn => btn.classList.toggle('active', btn.dataset[attr.slice(5)] === key));
}

function computeTruthInfo(a, b) {
  const n = Math.max(a.length, b.length);
  let carry = 0, carries = 0, truth = '';
  for (let i = 0; i < n; i++) {
    const x = Number(a[a.length - 1 - i] || 0);
    const y = Number(b[b.length - 1 - i] || 0);
    const sum = x + y + carry;
    carry = Math.floor(sum / 10);
    if (carry) carries++;
    truth = (sum % 10) + truth;
  }
  if (carry) truth = '1' + truth;
  return { n, carries, truth };
}

/* Tab 1: Arena (default landing page) */
function renderArenaSummary(a, b, info, modes, doneCount, okCount) {
  const outOfRange = info.n > 6;
  const statusChip = outOfRange
    ? '<span class="info-chip warn">超出训练范围（仅学 1–6 位）</span>'
    : '<span class="info-chip ok">训练位数范围内（1–6 位）</span>';
  const progressText = doneCount < modes.length
    ? '计算中 ' + doneCount + '/' + modes.length
    : '<strong>' + okCount + ' / ' + modes.length + '</strong><span>组答对</span>';
  const pillCls = doneCount === modes.length && okCount === modes.length ? 'score-pill all-ok' : 'score-pill';

  $('arenaSummary').innerHTML =
    '<div class="truth-left">' +
      '<div class="truth-eq">' + a + ' + ' + b + '</div>' +
      '<div class="chip-row">' +
        '<span class="info-chip">最长 ' + info.n + ' 位</span>' +
        statusChip +
        '<span class="info-chip">共进位 ' + info.carries + ' 次</span>' +
        '<span class="info-chip">种子 ' + seed + '</span>' +
      '</div>' +
    '</div>' +
    '<div class="truth-right">' +
      '<div class="truth-answer-block">' +
        '<div class="truth-label">标准正确答案</div>' +
        '<div class="truth-val" style="font-size:' + (info.truth.length > 15 ? 20 : info.truth.length > 11 ? 23 : 26) + 'px">' + info.truth + '</div>' +
      '</div>' +
      '<div class="' + pillCls + '">' + progressText + '</div>' +
    '</div>';
}

async function runArena() {
  if (busy) return;
  const pair = readPair($('aa'), $('ab'));
  if (!pair) return;
  arenaPair = pair;
  $('aa').value = pair[0];
  $('ab').value = pair[1];
  const modes = [...$('arenaRange').value];
  const info = computeTruthInfo(pair[0], pair[1]);
  const cards = $('arenaCards');
  cards.classList.toggle('dense', modes.length > 4);
  cards.innerHTML = '';
  arenaBatch = [];

  const reqEpoch = ++arenaEpoch;
  setBusy(true);
  renderArenaSummary(pair[0], pair[1], info, modes, 0, 0);

  try {
    let okCount = 0;
    for (let i = 0; i < modes.length; i++) {
      if (reqEpoch !== arenaEpoch) break;
      const m = modes[i];
      const r = await calculate(m, pair[0], pair[1], seed);
      if (reqEpoch !== arenaEpoch) break;
      arenaBatch.push(r);
      if (r.correct) okCount++;
      $('status').innerHTML = '<i></i>本地 ' + r.backend + ' 计算 · 零联网';

      const diag = diagnoseResult(r);
      const ansLen = diag.displayHtml.replace(/<[^>]+>/g, '').length;
      const fontSize = ansLen > 16 ? 19 : ansLen > 12 ? 23 : 28;
      const cardCls = 'panel match-card ' + (r.correct ? 'is-ok ' : 'is-bad ') + (m === 'J' ? 'is-best' : '');
      cards.insertAdjacentHTML('beforeend',
        '<article class="' + cardCls + '">' +
          '<div class="card-head">' +
            '<div class="card-title">' + badge(m) + '<h3>' + models[m][0] + '</h3></div>' +
            flag(r.correct) +
          '</div>' +
          '<div class="ans-box">' +
            '<div class="ans-box-label"><span>模型输出</span><span class="diag-pill ' + diag.cls + '">' + diag.label + '</span></div>' +
            '<div class="res-big ' + diag.cls + '" style="font-size:' + fontSize + 'px">' + diag.displayHtml + '</div>' +
            '<div class="diag-note">' + diag.note + '</div>' +
          '</div>' +
          '<p class="card-desc">' + models[m][1] + '</p>' +
          '<div class="card-foot">' +
            '<span class="mono muted">耗时 ' + r.ms.toFixed(1) + ' ms</span>' +
            '<button type="button" class="text-btn" data-switch="' + m + '">看它的逐位计算过程 ' + icon('ArrowRight') + '</button>' +
          '</div>' +
        '</article>');
      renderArenaSummary(pair[0], pair[1], info, modes, i + 1, okCount);
    }
  } catch (e) {
    toast(e.message);
    $('arenaSummary').innerHTML = '<div class="muted">' + e.message + '</div>';
  } finally {
    if (reqEpoch === arenaEpoch) setBusy(false);
  }
}

$('arenaForm').onsubmit = e => {
  e.preventDefault();
  activePreset = '';
  syncPresetHighlight('data-apreset', '');
  runArena();
};
$('arenaRange').onchange = () => { if (!busy) runArena(); };
$('aa').oninput = $('ab').oninput = () => {
  activePreset = '';
  syncPresetHighlight('data-apreset', '');
};

/* Tab 2: Step-by-step plain-Chinese demonstration */
function updateStepAnswer() {
  if (!stepRun) return;
  const { correct, answer, truth, ms, backend, reverse, steps, m, s } = stepRun;
  const f = stepEditing ? '<span class="flag idle">参数已改，点开始演示更新</span>' : flag(correct);
  const styled = !correct && stepRun.raw && answer.length === truth.length
    ? [...answer].map((v, i) => v === truth[i] ? v : '<mark>' + v + '</mark>').join('')
    : answer;
  const emittedStr = steps.filter(x => x.token !== 13).map(x => tok(x.token)).join('');
  const orderNote = reverse
    ? '这个模型从<b>个位倒着往左</b>依次写出 ' + mono(emittedStr || '?') + '，最后翻过来得到 ' + mono(answer) + '。'
    : '这个模型按人眼习惯从<b>最高位正着往右</b>写出 ' + mono(emittedStr || '?') + '，直接拼成答案。';
  $('status').innerHTML = '<i></i>本地 ' + backend + ' 计算 · 零联网';
  $('stepAnswer').innerHTML =
    '<div class="res-head"><strong>最终计算结果</strong>' + f + '</div>' +
    '<div class="res-big ' + (correct ? 'ok' : 'bad') + '" style="font-size:' + (answer.length > 14 ? 20 : answer.length > 10 ? 24 : 30) + 'px">' + styled + '</div>' +
    '<div class="res-meta">' +
      '<div class="res-meta-row"><span>标准正确答案</span><strong>' + truth + '</strong></div>' +
      '<div class="res-meta-row"><span>当前模型</span><strong>' + m + ' 组 · 种子 ' + s + '</strong></div>' +
      '<div class="res-meta-row"><span>本地耗时</span><strong>' + ms.toFixed(1) + ' ms</strong></div>' +
    '</div>' +
    '<div class="res-order-note">' + orderNote + '</div>';
}

function getTargets(r) {
  const expected = padded(r.m) ? r.truth.padStart(r.n + 1, '0') : r.truth;
  return (r.forward ? expected : expected.split('').reverse().join('')).split('').map(Number).concat([13]);
}

function renderSteps() {
  if (!stepRun) return;
  const r = stepRun;
  const total = r.steps.length;
  stepIdx = Math.min(total, Math.max(1, stepIdx));
  const curIdx = stepIdx - 1;
  const current = r.steps[curIdx];
  const targets = getTargets(r);
  const isEnd = current.token === 13;
  const isRight = current.token === targets[curIdx];

  $('seek').max = total;
  $('seek').value = stepIdx;
  $('counter').textContent = stepIdx + ' / ' + total;
  one('[data-act=prev]').disabled = stepIdx === 1;
  one('[data-act=next]').disabled = stepIdx === total;
  one('[data-act=play]').disabled = total <= 1;

  $('stepPills').innerHTML = r.steps.map((s, i) => {
    const endTok = s.token === 13;
    const miss = s.token !== targets[i];
    const pIdx = r.reverse ? i : (r.truth.length - 1 - i);
    const lbl = endTok ? '结束' : (pIdx >= 0 ? place(pIdx).replace('位', '') + ':' + tok(s.token) : tok(s.token));
    return '<button type="button" class="step-pill ' + (i === curIdx ? 'active ' : '') + (miss ? 'wrong' : '') + '" data-step="' + (i + 1) + '">' + (i + 1) + '. ' + lbl + '</button>';
  }).join('');

  // Plain-Chinese narration (no Transformer internals)
  const expectedColLen = padded(r.m) ? r.n + 1 : r.truth.length;
  const activeCol = r.forward ? (expectedColLen - stepIdx) : curIdx;
  const col = (!isEnd && activeCol >= 0 && activeCol < r.cols.length) ? r.cols[activeCol] : null;
  const narEl = $('stepNarration');
  narEl.classList.toggle('is-wrong', !isRight);

  if (isEnd) {
    narEl.innerHTML = isRight
      ? '<strong>第 ' + stepIdx + '/' + total + ' 步（结束）：</strong>所有数位已经写完，AI 给出「结束」信号，整道题计算完成。'
      : '<strong>第 ' + stepIdx + '/' + total + ' 步（提前结束）：</strong>题目还没算完，但 AI 错误地给出了「结束」信号，导致答案位数不够。';
  } else if (col) {
    const humanPart = col.extra
      ? '这一位是最高进位，应写 <b>1</b>。'
      : '按竖式看，<b>' + place(activeCol) + '</b> 是 ' + col.x + ' + ' + col.y + (col.incoming ? ' + 1（进位）' : '') + ' = ' + col.sum + '，应写 <b>' + col.digit + '</b>' + (col.carry ? '，并向前进 1。' : '。');
    const aiPart = isRight
      ? 'AI 这一步写出了 <strong>「' + friendlyTok(current.token) + '」</strong>（把握度 ' + rate(current.prob[current.token]) + '），<strong>算对了！</strong>'
      : '但 AI 这一步写成了 <strong>「' + friendlyTok(current.token) + '」</strong>（正确应为「' + friendlyTok(targets[curIdx]) + '」），<strong>从这里开始出错了。</strong>';
    narEl.innerHTML = '<strong>第 ' + stepIdx + '/' + total + ' 步（' + place(activeCol) + '）：</strong>' + humanPart + ' ' + aiPart;
  } else {
    narEl.innerHTML = '<strong>第 ' + stepIdx + '/' + total + ' 步：</strong>AI 写出了 <strong>「' + friendlyTok(current.token) + '」</strong>' + (isRight ? '（与目标一致）。' : '（与标准答案不一致）。');
  }

  // Left card: Vertical addition table
  const width = Math.max(r.a.length, r.b.length, r.truth.length, padded(r.m) ? r.n + 1 : 0);
  const padA = r.a.padStart(width, ' ');
  const padB = r.b.padStart(width, ' ');
  const padT = r.truth.padStart(width, ' ');
  const aiCells = Array(width).fill('');
  const aiClasses = Array(width).fill('vs-ai-empty');

  for (let i = 0; i <= curIdx; i++) {
    const s = r.steps[i];
    if (s.token === 13) continue;
    const cIdx = r.forward ? (expectedColLen - 1 - i) : i;
    const tablePos = width - 1 - cIdx;
    if (tablePos >= 0 && tablePos < width) {
      aiCells[tablePos] = tok(s.token);
      aiClasses[tablePos] = s.token === targets[i] ? 'vs-ai-ok' : 'vs-ai-bad';
    }
  }

  const placeRow = Array.from({ length: width }, (_, k) => '<td class="vs-place">' + place(width - 1 - k).replace('位', '') + '</td>').join('');
  const carryRow = Array.from({ length: width }, (_, k) => {
    const c = r.cols[width - 1 - k]?.incoming || 0;
    return '<td class="vs-carry">' + (c ? '+1' : '') + '</td>';
  }).join('');
  const rowA = [...padA].map((ch, k) => '<td class="' + (!isEnd && width - 1 - k === activeCol ? 'vs-active' : '') + '">' + (ch === ' ' ? '' : ch) + '</td>').join('');
  const rowB = [...padB].map((ch, k) => '<td class="' + (!isEnd && width - 1 - k === activeCol ? 'vs-active' : '') + '">' + (ch === ' ' ? '' : ch) + '</td>').join('');
  const rowT = [...padT].map((ch, k) => '<td class="' + (!isEnd && width - 1 - k === activeCol ? 'vs-active' : '') + '">' + (ch === ' ' ? '' : ch) + '</td>').join('');
  const rowAI = aiCells.map((ch, k) => '<td class="' + aiClasses[k] + '">' + (ch || '·') + '</td>').join('');

  $('verticalCard').innerHTML =
    '<h3>小学列竖式 vs AI 已写出的结果</h3>' +
    '<div class="vertical-sum"><table class="vs-table">' +
      '<tr><td class="vs-row-lbl"></td>' + placeRow + '</tr>' +
      '<tr><td class="vs-row-lbl">进位</td>' + carryRow + '</tr>' +
      '<tr><td class="vs-row-lbl">加数 A</td>' + rowA + '</tr>' +
      '<tr><td class="vs-row-lbl">+ B</td>' + rowB + '</tr>' +
      '<tr class="vs-line"><td class="vs-row-lbl">正确答案</td>' + rowT + '</tr>' +
      '<tr><td class="vs-row-lbl">AI 写出</td>' + rowAI + '</tr>' +
    '</table></div>' +
    '<p class="muted">绿色格子表示这一位写对了，红色格子表示写错了；拖上方进度条或点「下一步」即可逐位对照。</p>';

  // Right card: Output stream + Top-3 confidence
  const chips = r.steps.map((s, i) => {
    const miss = s.token !== targets[i];
    return (i ? '<span class="seq-arrow">→</span>' : '') +
      '<button type="button" class="seq-chip ' + (i === curIdx ? 'active ' : '') + (miss ? 'wrong' : '') + '" data-step="' + (i + 1) + '">' + friendlyTok(s.token) + '</button>';
  }).join('');

  const top3 = Array.from(current.prob, (p, i) => ({ i, p }))
    .sort((a, b) => b.p - a.p)
    .slice(0, 3);
  const top3Html = top3.map(({ i, p }, rank) =>
    '<div class="prob-row ' + (rank === 0 && !isRight ? 'wrong-top' : '') + '">' +
      '<span>' + friendlyTok(i) + '</span>' +
      '<div class="prob-bar"><i style="width:' + Math.max(2, p * 100).toFixed(1) + '%"></i></div>' +
      '<span style="text-align:right">' + rate(p) + '</span>' +
    '</div>'
  ).join('');

  $('streamCard').innerHTML =
    '<h3>AI 逐字吐出的顺序</h3>' +
    '<div class="seq-strip">' + chips + '</div>' +
    '<p class="muted">' + (r.reverse ? 'AI 会先写个位、再写十位，全部写完后再从右往左翻成正常顺序，这样就能先算进位。' : 'A 组按从左往右写，还没算低位进位就得先写最高位，连环进位题很容易出错。') + '</p>' +
    '<div class="top3-box">' +
      '<div class="top3-title">这一步 AI 最确信写哪个符号？</div>' +
      top3Html +
    '</div>';

  renderIntuitionBox();
}

function renderIntuitionBox() {
  const marks = [2, 1, 0].map(p =>
    '<b class="ruler-mark" style="left:' + (88 - p * 13 * rulerScale) + '%">' + ['个', '十', '百'][p] + '</b>'
  ).join('');
  $('intuitionBox').innerHTML =
    '<div class="intuition-grid">' +
      '<div>' +
        '<h2>不讲公式，三句话看懂我们改了什么</h2>' +
        '<div class="idea-list">' +
          '<div class="idea-item"><span class="idea-num">1</span><div><strong>答案倒着写（B 组）：</strong>模仿小学生列竖式，先算个位再算十位，立刻解决 6 位连续进位难题。</div></div>' +
          '<div class="idea-item"><span class="idea-num">2</span><div><strong>相同数位对齐（D 组）：</strong>让同列的数字共用相同的“列编号”，模型不再靠死记位置数数，开始算对 7–12 位。</div></div>' +
          '<div class="idea-item"><span class="idea-num">3</span><div><strong>训练时随机拉尺子（J 组）：</strong>只给 1–6 位题，但每次随机把数位刻度拉宽 1× 到 5×，让它提前习惯更长跨度，成功外推到 20 位。</div></div>' +
        '</div>' +
      '</div>' +
      '<div class="ruler-card">' +
        '<div class="res-head"><h3>拖一下，直观感受“随机拉尺子”</h3><span class="mono" style="color:var(--teal);font-weight:700">' + rulerScale + '× 间距</span></div>' +
        '<p class="muted">普通模型（D 组）训练时相邻数位永远隔 1 格，题目一长就找不到对应关系；J 组训练时随机把刻度间距拉宽到 1–5 格：</p>' +
        '<div class="ruler-slider-row"><span>1×</span><input id="scaleDemo" type="range" min="1" max="5" value="' + rulerScale + '" aria-label="刻度缩放倍数"><span>5×</span></div>' +
        '<div class="ruler-box"><div class="ruler-ticks"></div>' + marks + '</div>' +
        '<p class="muted" style="font-size:12px">注：这只是帮助理解的设计直觉，实际训练中数位和答案本身没有改变。</p>' +
      '</div>' +
    '</div>';

  const slider = $('scaleDemo');
  if (slider) {
    slider.oninput = function () {
      rulerScale = +this.value;
      renderIntuitionBox();
    };
  }
}

async function runStepDemo(animate = false) {
  if (busy) return;
  const pair = readPair($('sa'), $('sb'));
  if (!pair) return;
  $('sa').value = pair[0];
  $('sb').value = pair[1];
  const m = $('sModel').value;
  $('sBadge').textContent = m;
  pause();
  setBusy(true);
  try {
    stepRun = await calculate(m, pair[0], pair[1], seed);
    stepEditing = false;
    stepIdx = 1;
    updateStepAnswer();
    renderSteps();
    if (animate && page === 'steps' && !matchMedia('(prefers-reduced-motion: reduce)').matches) play();
  } catch (e) {
    toast(e.message);
  } finally {
    setBusy(false);
  }
}

$('stepForm').onsubmit = e => { e.preventDefault(); runStepDemo(true); };
$('sa').oninput = $('sb').oninput = $('sModel').onchange = () => {
  $('sBadge').textContent = $('sModel').value;
  pause();
  stepEditing = true;
  if (stepRun) updateStepAnswer();
};

function pause() {
  clearTimeout(stepTimer);
  stepTimer = null;
  const btn = one('[data-act=play]');
  if (btn) {
    btn.innerHTML = icon('Play') + '<span>自动播放</span>';
    btn.setAttribute('aria-label', '自动播放');
  }
}

function play() {
  if (!stepRun) return;
  if (stepTimer) { pause(); return; }
  if (stepIdx >= stepRun.steps.length) stepIdx = 1;
  renderSteps();
  const btn = one('[data-act=play]');
  btn.innerHTML = icon('Pause') + '<span>暂停</span>';
  btn.setAttribute('aria-label', '暂停');
  function advance() {
    if (stepIdx < stepRun.steps.length) {
      stepIdx++;
      renderSteps();
    }
    if (stepIdx >= stepRun.steps.length) pause();
    else stepTimer = setTimeout(advance, 1300 / speed);
  }
  stepTimer = setTimeout(advance, 1300 / speed);
}

function jump(k) {
  pause();
  if (!stepRun) return;
  stepIdx = Math.min(stepRun.steps.length, Math.max(1, k));
  renderSteps();
}

$('seek').oninput = e => jump(+e.target.value);

/* Tab 3: Experiment Results & Conclusions */
let metric = 'length';
let selected = ['A', 'B', 'D', 'J'];
let dataSeed = -1;
let carryType = 'relay';

const metricLabels = {
  length: '长度泛化（1–20 位）',
  carry: '连环进位专项测试',
  trace: '训练过程曲线',
  extra: '独立补充复核（J vs K）',
};
const carryOptions = {
  relay: ['连续传递进位', '个位先产生进位，其余列相加恰好为 9，必须等低位一层层把 1 传上去。'],
  direct: ['各列独立进位', '每一列本身相加都满 10，不需要等低位传来进位。'],
  off: ['取消首次进位（对照）', '把连续传递题个位减 1，不再触发进位，用来排除“数字长相”影响。'],
};
const seriesColors = ['#0f766e', '#2563eb', '#d97706', '#dc2626', '#7c3aed', '#db2777', '#059669', '#0284c7', '#65a30d', '#475569', '#9333ea'];
function mcolor(m) { return seriesColors['JDABGHEFCIK'.indexOf(m)]; }
function seriesArr(m) {
  if (metric === 'length') return stats[m].map(s => s.length);
  if (metric === 'trace') return stats[m].map(s => s.trace.map(r => r[1] / 2305 * 100));
  if (metric === 'extra') return stats[m].map(s => s.extra);
  return stats[m].map(s => s.carry[carryType]);
}
function dataVal(r, i) { return dataSeed < 0 ? median(r.map(row => row[i])) : r[dataSeed][i]; }

function renderResults() {
  const j6 = median(stats.J.map(s => s.length[5])).toFixed(1);
  const j10 = median(stats.J.map(s => s.length[9])).toFixed(1);
  const j12 = median(stats.J.map(s => s.length[11])).toFixed(1);
  const j15 = median(stats.J.map(s => s.length[14])).toFixed(1);
  const j20 = median(stats.J.map(s => s.length[19])).toFixed(1);
  const jSeeds20 = stats.J.map(s => s.length[19].toFixed(1) + '%').join(' / ');
  const aCarry5 = median(stats.A.map(s => s.carry.relay[4])).toFixed(1);
  const bCarry5 = median(stats.B.map(s => s.carry.relay[4])).toFixed(1);

  const evoMeta = [
    { m: 'A', tag: '起点 · 基线', title: '普通正序', best: false },
    { m: 'B', tag: '第 1 步改进', title: '答案倒着写', best: false },
    { m: 'D', tag: '第 2 步改进', title: '倒着写 + 数位对齐', best: false },
    { m: 'J', tag: '第 3 步 · 最佳', title: '对齐 + 随机缩放', best: true },
  ];

  const kpis =
    '<div class="kpi-grid">' +
      '<div class="panel kpi-card"><span class="muted">J 组 10 位外推中位数</span><div class="kpi-num">' + j10 + '%</div><p class="muted">训练时只见过 1–6 位题，12 位仍有 ' + j12 + '%。</p></div>' +
      '<div class="panel kpi-card"><span class="muted">J 组 15 位外推中位数</span><div class="kpi-num">' + j15 + '%</div><p class="muted">普通正序 A 组与倒序 B 组此时均为 0%。</p></div>' +
      '<div class="panel kpi-card"><span class="muted">5 级连环进位（6 位数）</span><div class="kpi-num">' + aCarry5 + '% → ' + bCarry5 + '%</div><p class="muted">只把答案改成倒着写，A 组到 B 组就大幅反转。</p></div>' +
      '<div class="panel kpi-card"><span class="muted">诚实边界：20 位三次种子</span><div class="kpi-num sm">' + jSeeds20 + '</div><p class="muted">中位数 ' + j20 + '%，说明受训练随机性影响明显。</p></div>' +
    '</div>';

  const evoHtml =
    '<div class="evolution-grid">' +
      evoMeta.map(item => {
        const rows = stats[item.m].map(s => s.length);
        const v6 = median(rows.map(r => r[5])).toFixed(1) + '%';
        const v10 = median(rows.map(r => r[9])).toFixed(1) + '%';
        const v15 = median(rows.map(r => r[14])).toFixed(1) + '%';
        const v20 = median(rows.map(r => r[19])).toFixed(1) + '%';
        return '<div class="evo-card ' + (item.best ? 'best' : '') + '">' +
          '<div class="evo-step">' + item.tag + '</div>' +
          '<div class="evo-title">' + badge(item.m) + '<span>' + item.title + '</span></div>' +
          '<div class="evo-stats">' +
            '<div>6 位<strong>' + v6 + '</strong></div>' +
            '<div>10 位<strong>' + v10 + '</strong></div>' +
            '<div>15 位<strong>' + v15 + '</strong></div>' +
            '<div>20 位<strong>' + v20 + '</strong></div>' +
          '</div>' +
        '</div>';
      }).join('') +
    '</div>';

  const modes = [...(metric === 'extra' ? 'DFJK' : metric === 'trace' ? 'ABCDEFGHIJK' : 'ABCDEFGHIJ')];
  const captions = {
    length: ['只学 1–6 位，位数拉长到 20 位时谁还能算对？', '7 至 20 位每档测试 1,000 道全新题（等长与不等长各半），按较长加数位数统计。'],
    carry: ['同样是 6 位数，进位越多谁越容易出错？', '每档 200 道六位数加法。' + carryOptions[carryType][1]],
    trace: ['训练 4,000 步的过程中，模型什么时候突然学会？', '统一用同一组 2,305 道验证题追踪训练进度。'],
    extra: ['独立补充复核：再预留一位最高进位会更好吗？', '在全新的 4,000 道题（7 / 10 / 15 / 20 位各 1,000 题）上测试，结论是 K 组不稳定。'],
  };
  const title = captions[metric];
  const ticks = metric === 'trace'
    ? stats.A[0].trace.map(r => r[0])
    : metric === 'extra'
      ? [7, 10, 15, 20]
      : Array.from({ length: metric === 'length' ? 20 : 5 }, (_, i) => i + 1);
  const unit = metric === 'trace' ? '训练步数' : metric === 'carry' ? (carryType === 'off' ? '原进位列数' : '进位列数') : '加数位数';

  $('results').innerHTML =
    '<div class="page-head"><div><h1>实验数据与结论</h1><p class="lead">共 10 组主实验 + 1 组补充实验、33 次训练、903,300 条逐题核验预测（训练仅 1–6 位，J 组 6 位中位数 ' + j6 + '%）。</p></div>' +
    '<select id="dataSeed" aria-label="统计方式" class="std-select" style="width:auto">' +
      [-1, 0, 1, 2].map(i => '<option value="' + i + '" ' + (dataSeed === i ? 'selected' : '') + '>' + (i === -1 ? '三次训练中位数（默认）' : '仅看种子 ' + seeds[i]) + '</option>').join('') +
    '</select></div>' +
    kpis +
    evoHtml +
    '<div class="metric-tabs">' +
      Object.keys(metricLabels).map(k => '<button type="button" class="' + (metric === k ? 'active' : '') + '" data-metric="' + k + '">' + metricLabels[k] + '</button>').join('') +
    '</div>' +
    '<div class="panel">' +
      '<h2>' + title[0] + '</h2><p class="muted" style="margin-top:4px">' + title[1] + '</p>' +
      '<div class="legend-pills">' +
        modes.map(m => '<button type="button" class="pill" aria-pressed="' + selected.includes(m) + '" data-legend="' + m + '" style="--series:' + mcolor(m) + '"><i></i>' + m + ' · ' + models[m][0].replace('（最佳）', '') + '</button>').join('') +
      '</div>' +
      '<div id="graph"></div><div id="point" aria-live="polite"></div>' +
    '</div>' +
    '<div class="panel"><h2>各组完整准确率数据表</h2><div class="table-scroll"><table class="data-table"><thead><tr><th>模型</th>' +
      ticks.map(i => '<th>' + i + (metric === 'trace' ? '步' : metric === 'carry' ? '列' : '位') + '</th>').join('') +
      '</tr></thead><tbody>' +
      modes.map(m => '<tr class="' + (m === 'J' ? 'row-best' : '') + '"><th>' + badge(m) + models[m][0].replace('（最佳）', '') + '</th>' +
        ticks.map((_, i) => {
          const val = dataVal(seriesArr(m), i);
          const cls = val >= 90 ? 'cell-hi' : val === 0 ? 'cell-zero' : '';
          return '<td class="' + cls + '">' + absRate(val) + '</td>';
        }).join('') +
      '</tr>').join('') +
      '</tbody></table></div></div>';

  if (metric === 'carry') {
    const choice = document.createElement('select');
    choice.className = 'std-select';
    choice.style.width = 'auto';
    choice.setAttribute('aria-label', '进位方式');
    for (const [k, v] of Object.entries(carryOptions)) choice.add(new Option(v[0], k));
    choice.value = carryType;
    choice.onchange = () => { carryType = choice.value; renderResults(); };
    one('#results .metric-tabs').appendChild(choice);
  }
  $('dataSeed').onchange = e => { dataSeed = +e.target.value; renderResults(); };

  const graph = $('graph');
  const active = modes.filter(m => selected.includes(m));
  function drawChart() {
    if (!graph.isConnected) return;
    const w = graph.clientWidth;
    const h = 300;
    const left = w < 560 ? 44 : 54;
    const right = 48;
    const x = i => left + (w - left - right) * (ticks[i] - ticks[0]) / (ticks[ticks.length - 1] - ticks[0]);
    const y = v => h - 34 - (h - 54) * v / 100;
    let svg = '';
    for (let i = 0; i <= 100; i += 20) {
      svg += '<text x="' + (left - 8) + '" y="' + (y(i) + 4) + '" text-anchor="end" fill="#64748b" font-size="11">' + i + '%</text>';
      svg += '<path stroke="#e2e8f0" d="M' + left + ' ' + y(i) + ' H' + (w - right) + '"/>';
    }
    ticks.forEach((t, i) => {
      if (metric === 'trace' && i < 3 && i !== 0) return;
      if (w < 540 && ticks.length > 8 && i % 2 && i !== ticks.length - 1) return;
      svg += '<text x="' + x(i) + '" y="' + (h - 10) + '" text-anchor="middle" fill="#475569" font-size="11">' + t + '</text>';
    });
    if (metric === 'length') {
      const border = (x(5) + x(6)) / 2;
      svg += '<rect x="' + left + '" y="20" width="' + (border - left) + '" height="' + (h - 54) + '" fill="#0f766e" opacity=".06"/>';
      svg += '<path stroke="#0f766e" stroke-dasharray="4 4" d="M' + border + ' 20 V' + (h - 34) + '"/>';
      svg += '<text x="' + ((left + border) / 2) + '" y="36" text-anchor="middle" fill="#0f766e" font-size="11" font-weight="700">训练范围 (1–6位)</text>';
      svg += '<text x="' + ((border + w - right) / 2) + '" y="36" text-anchor="middle" fill="#64748b" font-size="11">未见过的外推测试区 (7–20位)</text>';
    }

    const endLabels = [];
    for (const m of active) {
      const r = seriesArr(m);
      const pts = ticks.map((_, i) => [x(i), y(dataVal(r, i))]);
      svg += '<polyline fill="none" stroke-linejoin="round" stroke="' + mcolor(m) + '" stroke-width="' + (m === 'J' ? 3.2 : 2.5) + '" points="' + pts.join(' ') + '"/>';
      svg += pts.map(([cx, cy]) => '<circle cx="' + cx + '" cy="' + cy + '" r="' + (m === 'J' ? 4 : 3.2) + '" fill="' + mcolor(m) + '"/>').join('');
      const last = pts[pts.length - 1];
      endLabels.push({ m, lx: last[0] + 8, ly: last[1], val: dataVal(r, ticks.length - 1), color: mcolor(m) });
    }
    // Simple vertical de-overlap for end-of-line group badges
    endLabels.sort((a, b) => a.ly - b.ly);
    for (let i = 1; i < endLabels.length; i++) {
      if (endLabels[i].ly - endLabels[i - 1].ly < 15) {
        endLabels[i].ly = Math.min(h - 34, endLabels[i - 1].ly + 15);
      }
    }
    for (const lb of endLabels) {
      svg += '<text x="' + lb.lx + '" y="' + (lb.ly + 4) + '" fill="' + lb.color + '" font-size="12" font-weight="700" font-family="Consolas,monospace">' + lb.m + ' ' + Math.round(lb.val) + '%</text>';
    }

    graph.innerHTML = '<svg width="100%" height="' + h + '" role="img" aria-label="' + title[0] + '">' + svg + '<line id="cursor" y1="18" y2="' + (h - 32) + '" stroke="#475569" stroke-dasharray="4 3"/></svg>';
    function inspect(i) {
      const bar = $('cursor');
      bar.setAttribute('x1', x(i));
      bar.setAttribute('x2', x(i));
      $('point').innerHTML = '<strong>' + unit + ' ' + ticks[i] + '：</strong>' + active.map(m => '<span style="color:' + mcolor(m) + ';font-weight:700">' + m + ' ' + absRate(dataVal(seriesArr(m), i)) + '</span>').join('');
    }
    graph.onpointermove = e => {
      let best = 0;
      const xx = e.clientX - graph.getBoundingClientRect().left;
      for (let i = 1; i < ticks.length; i++) if (Math.abs(xx - x(i)) < Math.abs(xx - x(best))) best = i;
      inspect(best);
    };
    inspect(ticks.length - 1);
  }
  drawChart();
  window.onresize = drawChart;
}

/* Navigation & Modals */
function navigate() {
  const next = location.hash.slice(1);
  page = ['steps', 'results'].includes(next) ? next : 'arena';
  pause();
  all('main > section').forEach(el => { el.hidden = el.id !== page; });
  all('.topnav a').forEach(el => el.classList.toggle('active', el.dataset.nav === page));
  if (page === 'arena') {
    if (!arenaBatch.length && !busy) runArena();
  } else if (page === 'steps') {
    if (stepRun) { updateStepAnswer(); renderSteps(); }
    else if (!busy) runStepDemo(false);
  } else if (page === 'results') {
    renderResults();
  }
  window.scrollTo(0, 0);
}

function help() {
  modal('2 分钟答辩演示指南（不讲公式版）',
    '<h3>一、按顺序点这 4 下就够了</h3>' +
    '<p><b>1. 首页默认 12 位外推题：</b>直接说“所有模型只学过 1–6 位加法”，现场指着屏幕展示 A、B、D 都算错了，只有 <b>J 组（数位对齐 + 随机缩放）</b>全对。</p>' +
    '<p><b>2. 点「6 位连环进位（199999+100001）」：</b>普通正序 A 组算错成 309000，把答案改成倒着写的 B 组立刻答对 300000。</p>' +
    '<p><b>3. 点「15 位超长外推」或「20 位极限挑战」：</b>只有 J 组还在答对，体现随机缩放的突破效果；同时诚实说明 20 位三次种子有波动。</p>' +
    '<p><b>4. 切到「实验数据与结论」：</b>展示 A → B → D → J 的曲线跃迁和 903,300 条核验数据，证明结论不是挑个别题目凑出来的。</p>' +
    '<h3>二、老师如果追问原理，用这 3 句大白话答</h3>' +
    '<div class="qa-box"><strong>问：为什么不从左往右算？</strong><span>答：人算竖式也是先算个位再处理进位。A 组从左往右得在没看到低位时先猜高位，连环进位很容易错。</span></div>' +
    '<div class="qa-box"><strong>问：为什么只学 6 位能算到 20 位？</strong><span>答：两招——先给同列数字贴相同的位标（对齐），再在训练时随机拉宽刻度间距（1×–5×），让它提前适应更长的跨度。</span></div>' +
    '<div class="qa-box"><strong>问：这个网页需要联网或调用大模型吗？</strong><span>答：完全不用。33 个小型模型权重都在本地 weights 文件夹里，浏览器直接离线实时计算。</span></div>');
}

function config() {
  modal('切换训练随机种子',
    '<p>每组方案都用三个不同随机种子（1214 / 1215 / 1216）从头训练了三次。切换后会用对应种子重新进行本地推理（尤其可以观察 20 位题的稳定性波动）。</p>' +
    '<div class="metric-tabs">' + seeds.map(s => '<button type="button" data-seed="' + s + '" class="' + (seed === s ? 'active' : '') + '">种子 ' + s + '</button>').join('') + '</div>' +
    '<p class="muted">当前所在种子：<b>' + seed + '</b>。切换后会自动刷新当前页面结果。</p>');
}

const actions = {
  help,
  config,
  close: closeModal,
  play,
  prev: () => jump(stepIdx - 1),
  next: () => jump(stepIdx + 1),
  speed: () => { speed = speed === 1 ? 2 : speed === 2 ? .5 : 1; one('[data-act=speed]').textContent = speed + '×'; },
  random12: () => {
    const a = randomInt(12), b = randomInt(12);
    $('aa').value = a;
    $('ab').value = b;
    activePreset = '';
    syncPresetHighlight('data-apreset', '');
    runArena();
  },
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

document.addEventListener('click', e => {
  if (e.target === $('shade')) { closeModal(); return; }
  const btn = e.target.closest('button');
  if (!btn || btn.disabled) return;
  const d = btn.dataset;

  if (d.act && actions[d.act]) actions[d.act]();

  if (d.apreset && PRESETS[d.apreset]) {
    activePreset = d.apreset;
    $('aa').value = PRESETS[d.apreset][0];
    $('ab').value = PRESETS[d.apreset][1];
    syncPresetHighlight('data-apreset', activePreset);
    runArena();
  }

  if (d.spreset && PRESETS[d.spreset]) {
    $('sa').value = PRESETS[d.spreset][0];
    $('sb').value = PRESETS[d.spreset][1];
    runStepDemo(true);
  }

  if (d.step) jump(+d.step);

  if (d.switch && !busy) {
    const found = arenaBatch.find(r => r.m === d.switch);
    if (found) {
      stepRun = found;
      $('sa').value = found.a;
      $('sb').value = found.b;
      $('sModel').value = found.m;
      $('sBadge').textContent = found.m;
      stepEditing = false;
      stepIdx = 1;
      location.hash = 'steps';
    }
  }

  if (d.seed && !busy) {
    seed = +d.seed;
    $('seedText').textContent = '种子 ' + seed;
    closeModal();
    if (page === 'arena') runArena();
    else if (page === 'steps') runStepDemo(false);
    else renderResults();
  }

  if (d.metric) {
    metric = d.metric;
    selected = metric === 'extra' ? ['D', 'F', 'J', 'K']
      : metric === 'carry' ? ['A', 'B']
        : metric === 'trace' ? ['A', 'B', 'D', 'J']
          : ['A', 'B', 'D', 'J'];
    renderResults();
  }

  if (d.legend) {
    if (selected.includes(d.legend) && selected.length === 1) {
      toast('请至少保留一个模型');
      return;
    }
    selected = selected.includes(d.legend) ? selected.filter(m => m !== d.legend) : selected.concat(d.legend);
    renderResults();
  }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('shade').hidden) { closeModal(); return; }
  if (page !== 'steps' || !$('shade').hidden || ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    jump(stepIdx + (e.key === 'ArrowLeft' ? -1 : 1));
  }
  if (e.code === 'Space' && e.target.tagName !== 'BUTTON') {
    e.preventDefault();
    play();
  }
});

window.onhashchange = navigate;
navigate();
