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

test('使うモデルの選び方', () => {
  const st = { models: [{ id: 'qwen3-4b', state: 'not_loaded' }, { id: 'gemma-4-E2B-it-GGUF', state: 'not_loaded' }, { id: 'gemma-4-E4B-it-GGUF', state: 'not_loaded', fits: false }], recent: null };
  assert.equal(W.pickModel(st, ''), 'gemma-4-E2B-it-GGUF'); // E4B は大きすぎる
  assert.equal(W.pickModel(st, 'qwen3-4b'), 'qwen3-4b'); // 選んだもの
  assert.equal(W.pickModel(st, 'none'), 'gemma-4-E2B-it-GGUF'); // 無いものを選んでいたら自動
  assert.equal(W.pickModel({ ...st, recent: 'qwen3-4b' }, ''), 'qwen3-4b');
  assert.equal(W.pickModel({ models: [{ id: 'a' }, { id: 'b', state: 'loaded' }] }, ''), 'b');
  assert.equal(W.pickModel({ models: [] }, ''), null);
  assert.equal(W.pickModel(null, ''), null);
});

test('はじめに入れるモデルはメモリで決める', () => {
  assert.equal(W.recommendedModel(8 * 1024 ** 3).id, 'gemma-4-E2B-it-GGUF');
  assert.equal(W.recommendedModel(16 * 1024 ** 3).id, 'gemma-4-E4B-it-GGUF');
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
