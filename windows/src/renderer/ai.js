'use strict';
/* global assist, icon, AIMD */
// 「AI に聞く」の窓。状態はメインプロセス（main/assist.js）から受け取り、操作は assist.act() で送る。

let A = null;
const opened = new Map(); // やりとりの番号 → 開いた答えの番号（描き直しても開いたまま）
const esc = AIMD.esc;
const $ = id => document.getElementById(id);

const MODE_LABEL = { answer: '答えだけ', explain: '解き方' };

function header() {
  const seg = ['answer', 'explain'].map(m => `<button class="${A.mode === m ? 'on' : ''}" data-act="mode" data-m="${m}" title="${m === 'answer'
    ? '答えだけを短く出します' : 'ポイント → ヒント → 解き方 → 答え の順に出します（答えは押すまで隠れています）'}">${MODE_LABEL[m]}</button>`).join('');
  return `<span class="ttl">${icon('sparkles')}AI に聞く</span><span class="sp"></span><div class="seg">${seg}</div>`
    + `<button class="iconbtn${A.pinned ? ' on' : ''}" data-act="pin" title="${A.pinned ? 'ほかの窓の上に出すのをやめる' : 'いつもほかの窓の上に出す'}">${icon('tack')}</button>`
    + `<button class="iconbtn" data-act="reset" title="新しい質問（これまでのやりとりを消す）">${icon('plus')}</button>`;
}

function progress(t) {
  const pct = Number(t.percent) || 0;
  return `<div class="progress"><i style="width:${t.phase === 'download' ? pct : 100}%"></i></div>`;
}

/** 返答専用のモデル（main/winx.js の TIERS）：この PC で使うもの・入っているもの・足りないもの */
function tierInfo() {
  const all = A.tiers ?? [];
  const wanted = all.filter(t => t.wanted), have = all.filter(t => t.installed), missing = wanted.filter(t => !t.installed);
  const list = ts => ts.map(t => `${esc(t.title)}（${esc(t.label)}）`).join('・');
  const gb = ts => Math.round(ts.reduce((n, t) => n + t.gb, 0) * 10) / 10;
  return { wanted, have, missing, list, gb };
}
let hideMoreModels = false;

/** lisorizon-winX の準備（入っていない・止まっている・モデルが無い） */
function setup() {
  const w = A.winx, t = A.task;
  const box = (msg, buttons = '', extra = '') => `<section class="card"><div class="msg">${msg}</div>${extra}${buttons ? `<div class="row">${buttons}</div>` : ''}</section>`;
  const b = (text, act, kind = 'soft') => `<button class="btn ${kind}" data-act="${act}">${text}</button>`;
  if (t && !t.error) {
    const what = t.kind === 'install'
      ? (t.phase === 'install' ? 'lisorizon-winX を入れています…' : `lisorizon-winX をダウンロードしています…（${t.percent ?? 0}%）`)
      : t.kind === 'pull' ? `モデル ${esc(t.model ?? '')} をダウンロードしています…（${t.percent ?? 0}%）。数分かかります`
        : 'lisorizon-winX を起こしています…';
    return box(`<span class="spin"></span> ${what}`, '', progress(t));
  }
  const err = t?.error ? `<div class="err small" style="color:var(--alert);margin-bottom:6px">${icon('triangle')} ${esc(t.error)}</div>` : '';
  if (!w.checked) return '';
  if (!w.installed) {
    const T = tierInfo();
    return box(`${err}<b>AI を使うには、lisorizon-winX のインストールをお願いします。</b><br><span class="small">lisorizon-winX は、この PC の中で動く無料の AI です。問題や画面は PC の外に出ません。`
      + `下のボタンで、lisorizon-winX（約 15 MB）と、この PC のメモリで動く返答用のモデル ${T.list(T.wanted)}（合計 約 ${T.gb(T.wanted)} GB）を続けて入れます。`
      + '作業中で空きメモリが少ないときは軽いモデル、余裕があるときは賢いモデルに、聞くたびに自動で切り替えます。'
      + 'メモリ 8 GB 以上の PC で動きます。管理者の権限は要りません。</span>',
    b(icon('plus') + 'lisorizon-winX を入れて使えるようにする', 'setupAll', 'primary') + b('自分で入れる（配布ページ）', 'releases'));
  }
  if (!w.running) {
    return box(`${err}lisorizon-winX が止まっています（聞くと自動で起こします）。`, b(icon('refresh') + '起こす', 'start', 'primary') + b('lisorizon-winX を開く', 'openWinX'));
  }
  const T = tierInfo();
  if (!T.have.length) {
    return box(`${err}<b>返答に使うモデル（AI の本体）がありません。</b><br><span class="small">この PC のメモリで動く ${T.list(T.wanted)}（合計 約 ${T.gb(T.wanted)} GB・どれも画像を読めます）を入れます。`
      + '空きメモリに合わせて、聞くたびに自動で切り替えます。</span>',
    b(icon('plus') + `モデルを入れる（約 ${T.gb(T.missing)} GB）`, 'pullModel', 'primary'));
  }
  if (T.missing.length && !hideMoreModels && !t?.error) {
    return box(`<span class="small">この PC では ${T.list(T.missing)} も使えます。空きメモリに余裕があるとき、より賢く答えます。</span>`,
      b(icon('plus') + `残りのモデルを入れる（約 ${T.gb(T.missing)} GB）`, 'pullModel') + b('あとで', 'hideMoreModels'));
  }
  if (t?.error) return box(err, b('閉じる', 'clearTaskNote'));
  if (A.winx.protection === 'paused') return box(`${icon('clock')} PC を守るため、lisorizon-winX が一時停止しています。しばらくすると動きます。`);
  return '';
}

function emptyView() {
  return `<div class="empty"><b>わからない問題を、この PC の中の AI に聞けます。</b><br>`
    + `${icon('scan')} <b>画面から</b>：問題をドラッグで囲むと、読み取って答えます。Chrome の Google フォームなど、どのアプリでも使えます（<b>${esc(A.shortcut)}</b> でどこからでも）。<br>`
    + `${icon('textbook')} <b>このページから</b>：キャンパスハブのブラウザで開いている Moodle のページ（小テスト・課題の説明など）の文を読みます。一部を選んでから押すと、そこだけを読みます。<br>`
    + `<div class="tip"><b>答えだけ</b>：答えを短く出します。<br><b>解き方</b>：ポイント・ヒント・解き方を出し、答えは「答えを見る」を押すまで隠します。</div>`
    + `<div class="tip">AI はまちがえることがあります。答えは自分で確かめてください。授業や試験で AI を使ってよいかは、先生の指示に従ってください。</div></div>`;
}

function userView(h) {
  const parts = [];
  if (h.thumb) parts.push(`<img src="${esc(h.thumb)}" alt="選んだ画面">`);
  if (h.page) parts.push(`<div class="src">${icon('textbook')}${h.page.selected ? '選んだ部分' : 'ページ'}「${esc(h.page.title || h.page.host)}」の文（${h.page.chars.toLocaleString()} 字）</div>`);
  if (h.text) parts.push(`<div class="txt">${esc(h.text)}</div>`);
  if (h.course) parts.push(`<div class="src">${icon('book')}${esc(h.course)}</div>`);
  return `<div class="msg-user">${parts.join('')}</div>`;
}

function aiView(h, i) {
  const meta = `<div class="meta">${icon('sparkles')}<span>${MODE_LABEL[h.mode] ?? ''}${h.model ? `・${esc(h.model)}` : ''}</span><span class="sp"></span>`
    + (h.done && h.content ? `<button class="iconbtn" data-act="copy" data-i="${i}" title="答えをコピー">${icon('copy')}</button>` : '') + '</div>';
  let body = '';
  if (h.content) {
    body = AIMD.render(h.content, { hideAnswers: h.mode === 'explain', open: opened.get(i) ?? new Set(), streaming: !h.done });
    if (!h.done) body += '<span class="cursor"></span>';
  } else if (!h.done) {
    body = `<div class="thinking"><span class="spin"></span>${h.status ? esc(h.status) : h.calcs?.length ? '計算の結果を使って答えています…' : h.reasoning ? `考えています…（${h.reasoning.toLocaleString()} 字）` : '読んでいます…（はじめは AI の読み込みに少しかかります）'}</div>`;
  }
  // 計算の道具で計算したもの（AI は式を立て、計算はアプリが正確に行った）
  if (h.calcs?.length) {
    body += `<details class="calcs"><summary>${icon('checklist')} 計算はアプリで正確に行いました（${h.calcs.length} 回）</summary>${h.calcs.map(c => `<div>${esc(c)}</div>`).join('')}</details>`;
  }
  if (h.note) body = `<div class="tiny">${icon('leaf')} ${esc(h.note)}</div>` + body;
  if (h.error) body += `<div class="err">${icon('triangle')}<span>${esc(h.error)}</span></div>`;
  // 最後の答えが終わっていて失敗していなければ、文字を打たずに続けて聞けるボタン
  if (i === A.history.length - 1 && h.done && h.content && !h.error && !A.busy) {
    body += `<div class="followups">${(A.followUps ?? []).map((f, n) => `<button class="btn soft" data-act="followUp" data-n="${n}">${esc(f.label)}</button>`).join('')}</div>`;
  }
  return `<div class="msg-ai" data-i="${i}">${meta}${body}</div>`;
}

function renderMsgs() {
  const box = $('msgs');
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  box.innerHTML = A.history.length ? A.history.map((h, i) => (h.role === 'user' ? userView(h) : aiView(h, i))).join('') : emptyView();
  if (nearBottom) box.scrollTop = box.scrollHeight;
}

function renderComposer() {
  // モデルを取っているあいだも、入っているモデルがあれば聞ける
  const working = A.task && !A.task.error && !(A.task.kind === 'pull' && tierInfo().have.length);
  const canAsk = A.enabled && !A.busy && A.winx.installed && !working;
  $('screen').innerHTML = icon('scan') + '画面から';
  $('page').innerHTML = icon('textbook') + 'このページから';
  $('send').innerHTML = icon('send') + '送る';
  $('stop').innerHTML = icon('stop') + '止める';
  $('screen').disabled = $('page').disabled = !canAsk;
  $('send').disabled = !canAsk;
  // .btn の display が hidden 属性より強いので、style で出し入れする
  $('stop').style.display = A.busy ? '' : 'none';
  $('send').style.display = A.busy ? 'none' : '';

  const sel = $('course');
  const opts = [['', '自動（ページから探す）'], ['-', '指定しない'], ...A.courses.map(c => [c.fullName, c.fullName])];
  const key = JSON.stringify(opts) + A.course;
  if (sel.dataset.key !== key) {
    sel.innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}" ${A.course === v ? 'selected' : ''}>${esc(l)}</option>`).join('');
    sel.dataset.key = key;
  }

  const cur = (A.tiers ?? []).find(t => t.id === A.model);
  const modelSel = `<span title="聞くたびに、そのときの空きメモリで動くいちばん賢いモデルを選びます">${cur ? `自動：${esc(cur.title)}` : esc(A.winx.running ? 'モデルなし' : 'lisorizon-winX は止まっています')}</span>`;
  $('foot').innerHTML = `<span class="tiny">モデル</span>${modelSel}`
    + `<label class="switch small" title="答える前に考えます。正しくなりやすいかわりに、時間がかかります"><input type="checkbox" data-act-change="think" ${A.think ? 'checked' : ''}><span>よく考えてから答える</span></label>`
    + `<span style="flex:1"></span><button class="iconbtn" data-act="settings" title="キャンパスハブの設定">${icon('sliders')}</button>`;
}

function render() {
  if (!A) return;
  if (!A.enabled) {
    $('head').innerHTML = `<span class="ttl">${icon('sparkles')}AI に聞く</span>`;
    $('setup').innerHTML = '<section class="card"><div class="msg">「AI に聞く」は切ってあります。キャンパスハブの設定でオンにしてください。</div></section>';
    return;
  }
  $('head').innerHTML = header();
  $('setup').innerHTML = setup();
  renderMsgs();
  renderComposer();
}

// MARK: - 操作

const q = $('q');
function takeText() { const t = q.value.trim(); q.value = ''; return t; }

const actions = {
  mode: d => assist.act('setMode', d.m),
  pin: () => assist.act('setPinned', !A.pinned),
  reset: () => { opened.clear(); assist.act('reset'); },
  install: () => assist.act('install'),
  setupAll: () => assist.act('setupAll'),
  start: () => assist.act('start'),
  pullModel: () => assist.act('pullModel'),
  openWinX: () => assist.act('openWinX'),
  releases: () => assist.act('openWinX'),
  settings: () => assist.act('openSettings'),
  clearTaskNote: () => { A.task = null; render(); },
  hideMoreModels: () => { hideMoreModels = true; render(); },
  followUp: d => { const f = A.followUps?.[Number(d.n)]; if (f && !A.busy) assist.act('send', f.text); },
  copy: d => {
    const h = A.history[Number(d.i)];
    if (h?.content) assist.act('copyText', h.content);
  },
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  actions[el.dataset.act]?.(el.dataset, el);
});

// 開いた答えを覚える（描き直しても開いたまま）
document.addEventListener('toggle', e => {
  const d = e.target;
  if (!d.matches?.('details.ans')) return;
  const i = Number(d.closest('.msg-ai')?.dataset.i), n = Number(d.dataset.ans);
  if (!opened.has(i)) opened.set(i, new Set());
  if (d.open) opened.get(i).add(n); else opened.get(i).delete(n);
}, true);

document.addEventListener('change', e => {
  const el = e.target;
  if (el.id === 'course') assist.act('setCourse', el.value);
  if (el.dataset.actChange === 'think') assist.act('setThink', el.checked);
});

$('screen').addEventListener('click', () => assist.act('askScreen', takeText()));
$('page').addEventListener('click', () => assist.act('askPage', takeText()));
$('send').addEventListener('click', () => { const t = takeText(); if (t) assist.act('send', t); });
$('stop').addEventListener('click', () => assist.act('cancel'));
q.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    if (!A?.busy) { const t = takeText(); if (t) assist.act('send', t); }
  }
});

assist.onState(s => { A = s; render(); });
assist.act('init').then(s => { A = s; render(); q.focus(); });
