'use strict';
// 「AI に聞く」の試験（Electron なしで動く部分：指示の組み立て・lisorizon-winX とのやりとり・答えの表示）。
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/main/assist-prompts');
const W = require('../src/main/winx');
const MD = require('../src/renderer/aimd');

test('モードごとの指示：答えだけ／解き方（答えの行の印）', () => {
  const a = P.buildMessages([{ role: 'user', text: '' , image: 'data:image/png;base64,AAAA' }], { mode: 'answer' });
  assert.equal(a[0].role, 'system');
  assert.match(a[0].content, /答えだけ/);
  const e = P.buildMessages([{ role: 'user', text: 'q' }], { mode: 'explain' });
  assert.match(e[0].content, /【答え】/);
  assert.match(e[0].content, /ヒント/);
  // 知らないモードは答えだけ
  assert.equal(P.buildMessages([], { mode: 'x' })[0].content, P.SYSTEM.answer);
});

test('画像は image_url（data: URL）で送り、質問が空なら決まった質問を入れる', () => {
  const m = P.buildMessages([{ role: 'user', text: '', image: 'data:image/jpeg;base64,QQ==' }], { mode: 'explain' });
  const c = m[1].content;
  assert.ok(Array.isArray(c));
  assert.equal(c[0].type, 'text');
  assert.match(c[0].text, /解き方を教えて/);
  assert.deepEqual(c[1], { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QQ==' } });
});

test('ページの文は題名つきで添え、長すぎれば切る', () => {
  const long = 'あ'.repeat(P.MAX_PAGE_CHARS + 100);
  const c = P.userContent({ text: '問2だけ', page: { title: '小テスト1', host: 'moodle.example', text: long } }, 'answer');
  assert.equal(typeof c, 'string');
  assert.match(c, /^問2だけ/);
  assert.match(c, /ページ「小テスト1（moodle.example）」の文/);
  assert.match(c, /ここまでにしました/);
  assert.ok(c.length < P.MAX_PAGE_CHARS + 300);
  assert.match(P.userContent({ page: { text: 'x', selected: true } }, 'answer'), /選んだ部分の文/);
});

test('授業の名前が分かれば、授業に沿って答えるよう伝える', () => {
  const m = P.buildMessages([{ role: 'user', text: 'q' }], { mode: 'answer', course: '線形代数' });
  assert.match(m[0].content, /「線形代数」/);
  assert.doesNotMatch(P.buildMessages([{ role: 'user', text: 'q' }], { mode: 'answer' })[0].content, /授業「/);
});

test('続けて聞くとき：失敗した・止めた質問は送らない', () => {
  const h = [
    { role: 'user', text: '1' }, { role: 'assistant', content: 'A1' },
    { role: 'user', text: '2' }, { role: 'assistant', content: '', error: '止めました' },
    { role: 'user', text: '3' },
  ];
  const m = P.buildMessages(h, { mode: 'answer' }).slice(1);
  assert.deepEqual(m.map(x => [x.role, x.content]), [['user', '1'], ['assistant', 'A1'], ['user', '3']]);
});

test('ページの見出し・パンくずから Moodle のコースを探す', () => {
  const courses = [{ fullName: '線形代数Ⅰ', shortName: '2026-B31L07K101' }, { fullName: '英語', shortName: 'ENG' }];
  assert.equal(P.guessCourse({ heading: '線形代数Ⅰ', crumbs: [] }, courses), '線形代数Ⅰ');
  assert.equal(P.guessCourse({ heading: '', crumbs: ['ダッシュボード', '2026-B31L07K101', '第3回小テスト'] }, courses), '線形代数Ⅰ');
  assert.equal(P.guessCourse({ heading: '物理', crumbs: [] }, courses), null);
  assert.equal(P.guessCourse({}, courses), null);
});

const G = 1024 ** 3;
const ALL3 = { models: [{ id: 'gemma-4-E2B-it-GGUF' }, { id: 'gemma-4-E4B-it-GGUF' }, { id: 'gemma-4-12B-it-GGUF' }, { id: 'qwen3-4b', state: 'loaded' }] };

test('返答専用のモデルは、PC のメモリで動くものだけ入れる', () => {
  const keys = t => W.tiersFor(t * G).map(x => x.key);
  assert.deepEqual(keys(7.8), ['light']); // 8 GB の PC
  assert.deepEqual(keys(15.7), ['light', 'mid']); // 16 GB の PC
  assert.deepEqual(keys(31.4), ['light', 'mid', 'high']); // 32 GB の PC
  assert.ok(W.TIERS.every(t => /gemma-4/.test(t.id)), '3 つとも画像を読める Gemma 4');
  const plan = W.tierPlan({ models: [{ id: 'gemma-4-E2B-it-GGUF', state: 'loaded' }] }, 15.7 * G);
  assert.deepEqual(plan.map(x => [x.key, x.wanted, x.installed, x.loaded]), [['light', true, true, true], ['mid', true, false, false], ['high', false, false, false]]);
});

test('聞くたびに、学生のぶんのメモリを残して動くいちばん賢いモデルから、軽い順に試す', () => {
  const T32 = 31.4 * G, T16 = 15.7 * G;
  // 32 GB の PC：読み込んだあとも 7.85 GB（全体の 25%）を空けておく。12B は空き 20 GB 以上のときだけ
  assert.deepEqual(W.modelOrder(ALL3, 21 * G, T32), ['gemma-4-12B-it-GGUF', 'gemma-4-E4B-it-GGUF', 'gemma-4-E2B-it-GGUF']);
  assert.deepEqual(W.modelOrder(ALL3, 15 * G, T32), ['gemma-4-E4B-it-GGUF', 'gemma-4-E2B-it-GGUF']);
  assert.deepEqual(W.modelOrder(ALL3, 12 * G, T32), ['gemma-4-E2B-it-GGUF']);
  // 16 GB の PC：12B は全体の半分を超えるので使わない。E4B は空き 11.7 GB 以上（6 GB を残す）
  assert.deepEqual(W.modelOrder(ALL3, 15 * G, T16), ['gemma-4-E4B-it-GGUF', 'gemma-4-E2B-it-GGUF']);
  assert.deepEqual(W.modelOrder(ALL3, 10 * G, T16), ['gemma-4-E2B-it-GGUF']);
  // 64 GB の PC で空きがたっぷりなら 12B
  assert.equal(W.modelOrder(ALL3, 40 * G, 63 * G)[0], 'gemma-4-12B-it-GGUF');
  // 空きがまったく無くても、いちばん軽いものを試す（lisorizon-winX が判断する）
  assert.deepEqual(W.modelOrder(ALL3, 0.5 * G, T32), ['gemma-4-E2B-it-GGUF']);
  // 読み込み済みのモデルは、それ以上メモリを使わないので使う。読み込み済みの分は空きとして数える（入れ替えられる）
  const loaded = { models: ALL3.models.map(m => (m.id === 'gemma-4-E4B-it-GGUF' ? { ...m, state: 'loaded' } : m)) };
  assert.equal(W.modelOrder(loaded, 1 * G, T32)[0], 'gemma-4-E4B-it-GGUF');
  assert.equal(W.modelOrder(loaded, 15 * G, T32)[0], 'gemma-4-12B-it-GGUF');
  // ほかのモデル（qwen3）は使わない。入っていないモデルは選ばない
  assert.deepEqual(W.modelOrder({ models: [{ id: 'gemma-4-E4B-it-GGUF' }, { id: 'qwen3-4b' }] }, 30 * G, T32), ['gemma-4-E4B-it-GGUF']);
  assert.deepEqual(W.modelOrder({ models: [{ id: 'qwen3-4b' }] }, 30 * G, T32), []);
  assert.deepEqual(W.modelOrder(null, 30 * G, T32), []);
});

test('降ろすのは、キャンパスハブが読み込ませて、今は使われていないモデルだけ', () => {
  const st = { models: [{ id: 'a', state: 'loaded' }, { id: 'b', state: 'busy' }, { id: 'c', state: 'not_loaded' }, { id: 'd', state: 'loaded' }] };
  assert.deepEqual(W.unloadTargets(new Set(['a', 'b', 'c', 'x']), st), { unload: ['a'], forget: ['b', 'c', 'x'] });
});

test('モデルの番：使い終わってから降ろす・学生が読み込んでいたものは降ろさない・使い中は降ろさない', async () => {
  const state = { e2b: 'not_loaded', mine: 'loaded' };
  const unloaded = [];
  const k = new W.Keeper({
    statusFn: async () => ({ models: Object.entries(state).map(([id, s]) => ({ id, state: s })) }),
    unloadFn: async id => { unloaded.push(id); state[id] = 'not_loaded'; },
  });
  k.begin('background');
  await k.use('e2b'); // まだ読み込まれていない → キャンパスハブが読み込ませた
  await k.use('mine'); // 学生が読み込んでいた → 降ろさない
  state.e2b = 'loaded';
  k.begin('window');
  k.end('background', 0);
  await k.release(); // 窓で使っているあいだは降ろさない
  assert.deepEqual(unloaded, []);
  k.end('window', 60000);
  assert.ok(k.timer, '3 分後に降ろす予定');
  k.end('window', 0); // 窓を閉じた → 早いほうの予定にする
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(unloaded, ['e2b']);
  assert.equal(state.mine, 'loaded');
  // 鍵の設定で断られたら、それからは降ろそうとしない
  const k2 = new W.Keeper({ statusFn: async () => ({ models: [{ id: 'e2b', state: 'loaded' }] }), unloadFn: async () => { const e = new Error('x'); e.status = 403; throw e; } });
  k2.ours.add('e2b');
  await k2.release();
  assert.ok(k2.denied);
  await k2.use('e2b');
  assert.equal(k2.ours.size, 0);
});

test('メモリが足りないエラーなら、軽いモデルで聞き直す', () => {
  assert.ok(W.isMemoryError({ code: 'memory_low' }));
  assert.ok(W.isMemoryError({ code: 'model_cooldown' }));
  assert.ok(W.isMemoryError({ message: 'failed to allocate memory' }));
  assert.ok(!W.isMemoryError({ code: 'context_length_exceeded', message: 'too long' }));
  assert.ok(!W.isMemoryError({ message: 'fetch failed' }));
  assert.equal(W.tierTitle('gemma-4-E4B-it-GGUF'), 'Gemma 4 E4B');
});

test('ストリームの行を分ける（途中で切れた行は次へ）', () => {
  let f = W.feedSSE('', 'data: {"choices":[{"delta":{"content":"赤"}}]}\n\ndata: {"choices":[{"del');
  assert.equal(f.events.length, 1);
  assert.equal(f.events[0].choices[0].delta.content, '赤');
  assert.equal(f.done, false);
  f = W.feedSSE(f.rest, 'ta":{"reasoning_content":"r"}}]}\r\n\r\ndata: [DONE]\n\n');
  assert.equal(f.events[0].choices[0].delta.reasoning_content, 'r');
  assert.equal(f.done, true);
});

test('lisorizon-winX のエラーを言葉にする', () => {
  assert.match(W.errorText('protection_paused', '', 30), /一時停止.*30 秒/);
  assert.match(W.errorText('context_length_exceeded'), /新しい質問/);
  assert.match(W.errorText(null, 'boom'), /boom/);
});

test('インストーラーは x64 の setup と SHA-256 がそろっているときだけ選ぶ', () => {
  const sha = 'a'.repeat(64);
  const rel = { tag_name: 'v0.1.2', assets: [
    { name: 'lisorizon-winX_0.1.2_x64-setup.exe.sig', digest: `sha256:${sha}`, browser_download_url: 'https://github.com/x/y/a.sig' },
    { name: 'lisorizon-winX_0.1.2_x64-setup.exe', digest: `sha256:${sha}`, size: 10, browser_download_url: 'https://github.com/Lis-louis/lisorizon-WinX/releases/download/v0.1.2/lisorizon-winX_0.1.2_x64-setup.exe' },
  ] };
  const i = W.pickInstaller(rel);
  assert.equal(i.version, '0.1.2');
  assert.equal(i.sha256, sha);
  assert.equal(W.pickInstaller({ assets: [{ ...rel.assets[1], digest: null }] }), null);
  assert.equal(W.pickInstaller({ assets: [{ ...rel.assets[1], browser_download_url: 'https://evil.example/x_x64-setup.exe' }] }), null);
});

test('答えの表示：文字は書き換えてから飾る（HTML を入れさせない）', () => {
  const h = MD.render('<img src=x onerror=alert(1)> **太字** `code`');
  assert.doesNotMatch(h, /<img/);
  assert.match(h, /&lt;img/);
  assert.match(h, /<b>太字<\/b>/);
  assert.match(h, /<code>code<\/code>/);
  assert.doesNotMatch(MD.render('2*3*4'), /<i>/);
});

test('解き方モードでは【答え】を折りたたむ。開いたものは開いたまま', () => {
  const md = '### 問題1\n**ヒント**：x\n【答え】42\n### 問題2\n【答え】\n- 7\n- 8';
  const h = MD.render(md, { hideAnswers: true, open: new Set([1]) });
  assert.equal((h.match(/<details class="ans"/g) ?? []).length, 2);
  assert.match(h, /data-ans="0"><summary>答えを見る<\/summary><div class="ansbody"><p>42<\/p>/);
  assert.match(h, /data-ans="1" open>.*<li>7<\/li><li>8<\/li>/);
  // 答えだけモードでは隠さない
  assert.doesNotMatch(MD.render(md), /details/);
  assert.equal(MD.countAnswers(md), 2);
});

test('解き方の答えは「**ポイント**」の行で閉じる。「・」は空白なしでも箇条書き', () => {
  const h = MD.render('【答え】2\n理由\n**ポイント**：次', { hideAnswers: true });
  assert.match(h, /<details[^>]*><summary>答えを見る<\/summary><div class="ansbody"><p>2<\/p><p>理由<\/p><\/div><\/details><p><b>ポイント<\/b>：次<\/p>/);
  assert.match(MD.render('・あ\n・い'), /<ul><li>あ<\/li><li>い<\/li><\/ul>/);
});

test('入れたあと、無いショートカットだけを作る', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'winx-lnk-'));
  const old = process.env.APPDATA;
  process.env.APPDATA = path.join(root, 'appdata');
  const desktop = path.join(root, 'desktop');
  fs.mkdirSync(desktop);
  fs.writeFileSync(path.join(desktop, 'lisorizon-winX.lnk'), ''); // デスクトップにはもうある
  const calls = [];
  const exe = 'C:/x/lisorizon-winX.exe';
  const made = W.ensureShortcuts(exe, { desktop, writeLink: (f, o) => { calls.push([f, o]); return true; } });
  process.env.APPDATA = old;
  assert.equal(made.length, 1);
  assert.match(made[0], /Start Menu[\\/]Programs[\\/]lisorizon-winX\.lnk$/);
  assert.equal(calls[0][1].target, exe);
  assert.equal(calls[0][1].appUserModelId, 'com.lisorizon.winx');
  fs.rmSync(root, { recursive: true, force: true });
});

test('レジストリの出力から、lisorizon-winX を入れた場所を取り出す', () => {
  const out = '\r\nHKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Uninstall\lisorizon-winX\r\n'
    + '    InstallLocation    REG_SZ    "C:\Users\a\AppData\Local\lisorizon-winX"\r\n\r\n';
  assert.equal(W.parseInstallLocation(out), 'C:\Users\a\AppData\Local\lisorizon-winX');
  assert.equal(W.parseInstallLocation('    InstallLocation    REG_SZ    D:\Apps\lisorizon-winX\r\n'), 'D:\Apps\lisorizon-winX');
  assert.equal(W.parseInstallLocation('エラー: 指定されたレジストリ キーまたは値が見つかりませんでした。'), null);
  assert.equal(W.parseInstallLocation(''), null);
});

test('AI に聞くは既定でオン', () => {
  const { DEFAULT_PREFS } = require('../src/main/config');
  assert.equal(DEFAULT_PREFS.aiEnabled, true);
});

test('lisorizon-winX が止まっていても、入っているモデルをフォルダから調べる', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'winx-models-'));
  const old = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = root;
  const m = path.join(root, 'lisorizon-winX', 'models', 'ggml-org');
  fs.mkdirSync(path.join(m, 'gemma-4-E2B-it-GGUF'), { recursive: true });
  fs.writeFileSync(path.join(m, 'gemma-4-E2B-it-GGUF', 'gemma-4-E2B-it-Q4_0.gguf'), '');
  fs.mkdirSync(path.join(m, 'gemma-4-E4B-it-GGUF'), { recursive: true });
  fs.writeFileSync(path.join(m, 'gemma-4-E4B-it-GGUF', 'mmproj-gemma-4-E4B-it-Q8_0.gguf'), ''); // 本体がまだ無い（取りかけ）
  try {
    assert.deepEqual(W.modelsOnDisk().map(x => x.id), ['gemma-4-E2B-it-GGUF']);
  } finally {
    process.env.LOCALAPPDATA = old;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('続けて聞くボタン：3 つの文。Mac 版（AssistPrompts.swift）と同じ文', () => {
  assert.deepEqual(P.FOLLOW_UPS.map(f => f.label), ['もっとくわしく', 'ヒントだけ', '別の解き方']);
  const swift = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../Sources/CampusHub/Services/AssistPrompts.swift'), 'utf8');
  for (const f of P.FOLLOW_UPS) assert.ok(swift.includes(`(label: "${f.label}", text: "${f.text}")`), f.label);
});

test('答えの表示：$x$ のような数式の印は外す', () => {
  assert.equal(MD.render('文字（$x$）と $2x+3=11$'), '<p>文字（x）と 2x+3=11</p>');
  assert.equal(MD.render('$5 と $ 6'), '<p>$5 と $ 6</p>');
});

test('答えの表示：$…$ の中の数式の書き方は、読みやすい文字にする（Mac 版 AssistMathTests と同じ例）', () => {
  const cases = [
    ['$\\text{H}_2\\text{O}$', 'H₂O'],
    ['$x^2 + 3x = 0$', 'x² + 3x = 0'],
    ['$\\frac{1}{2} \\times 4$', '1/2 × 4'],
    ['$\\frac{x+1}{2}$', '(x+1)/2'],
    ['$\\sqrt{2}$ と $\\sqrt{x+1}$', '√2 と √(x+1)'],
    ['\\(a \\le b\\)', 'a ≤ b'],
    ['$10^{-3}$', '10⁻³'],
    ['$x_{n}$ と $\\sin \\theta$', 'x_n と sin θ'],
    ['$$\\left( a \\cdot b \\right)$$', '( a · b )'],
    ['x_1 と H_2O', 'x_1 と H_2O'],
  ];
  for (const [tex, plain] of cases) assert.equal(MD.plainMath(tex), plain, tex);
});

test('答えが空のまま終わった（途中でモデルを降ろされた）ときも、軽いモデルで聞き直す', () => {
  assert.ok(W.isMemoryError({ code: 'empty_answer' }));
  assert.equal(W.retryNote('empty_answer', 'Gemma 4 E4B'), '答えが返ってこなかったため、Gemma 4 E4B で聞き直しました');
  assert.equal(W.retryNote('memory_low', 'Gemma 4 E4B'), 'メモリが足りないため、Gemma 4 E4B で聞き直しました');
});

test('答えが空：途中で切れたときだけ聞き直す。考えるのに字数を使い切ったら、オフにするよう伝える', () => {
  assert.equal(W.emptyAnswer(null).code, 'empty_answer');
  assert.ok(W.isMemoryError(W.emptyAnswer(null)));
  const long = W.emptyAnswer('length');
  assert.equal(long.code, 'thinking_too_long');
  assert.ok(!W.isMemoryError(long));
  assert.match(long.message, /「よく考えてから答える」をオフ/);
  assert.ok(!W.isMemoryError(W.emptyAnswer('stop')));
});

test('答えの表示：お金の $ とコードの中は数式にしない。番号は AI が書いたまま', () => {
  assert.equal(MD.plainMath('定価は$5で、割引後は$4です'), '定価は$5で、割引後は$4です');
  assert.equal(MD.render('`$x^2$` と $x^2$'), '<p><code>$x^2$</code> と x²</p>');
  assert.match(MD.render('1. 式\n\n2. 割る'), /<ol><li>式<\/li><\/ol><ol start="2"><li>割る<\/li><\/ol>/);
});
