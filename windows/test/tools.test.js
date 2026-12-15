'use strict';
// AI に聞くの精度を上げる部品：計算の道具（calc.js）・道具のやりとり（assist-tools.js）・OCR の整え（ocr.js）・評価の採点（bench/ai/run.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const Calc = require('../src/main/calc');
const Tools = require('../src/main/assist-tools');
const OCR = require('../src/main/ocr');
const Prompts = require('../src/main/assist-prompts');
const Bench = require('../../bench/ai/run');

// Mac 版（CalcTests）と同じ例・同じ答え
const CASES = [
  ['3.7^3*0.17', '8.61101'], ['2^3^2', '512'], ['-2^2', '-4'], ['2pi', '6.28318530718'], ['sqrt(2)/2', '0.707106781187'],
  ['nCr(10,3)', '120'], ['log(1000)', '3'], ['log(8,2)', '3'], ['sind(30)', '0.5'], ['１２×３÷４', '9'], ['0.1+0.2', '0.3'],
  ['3(4+1)', '15'], ['fact(5)', '120'], ['1e-9*3', '3e-9'], ['max(1,500)', '500'], ['10%3', '1'], ['√2', '1.41421356237'],
  ['2**10', '1024'], ['250000*1.023^7', '293136.193909'], ['1/3', '0.333333333333'], ['1e16+1', '1e+16'],
  ['stdev(12, 15, 9, 20, 14)', '4.06201920232'], ['mean(1,2,3)', '2'], ['pstdev(2,4,4,4,5,5,7,9)', '2'], ['sum(1,2,3.5)', '6.5'],
];

// 式だけを書いた答えのうち、計算するもの・しないもの（Mac 版 AssistToolsTests と同じ）
const BARE = [
  ['(1 - 0.03)^20', ['(1 - 0.03)^20']], ['答え：250000 * (1 + 0.023)^7', ['250000 * (1 + 0.023)^7']], ['1. 0.97^20', ['0.97^20']],
  ['nCr(7,2) * nCr(5,2) =', ['nCr(7,2) * nCr(5,2)']], ['10', []], ['A C D B', []], ['水平到達距離 = 31.6 m', []],
  ['2024-12-10', []], ['12/15', []], ['(b) ネットワーク層', []], ['1. 3x + 2', []],
  ['f = integrate(exp(3*x), x, ln(2), ln(5))', ['integrate(exp(3*x), x, ln(2), ln(5))']], ['x = 3', []],
];

test('計算の道具：四則・べき乗（右から）・関数・全角の記号', () => {
  for (const [e, want] of CASES) assert.equal(Calc.format(Calc.evaluate(e)), want, e);
});

test('計算の道具：読めない式・計算できない式は、文で返す（落ちない）', () => {
  for (const e of ['1/0', '2+', 'foo(1)', 'x+1', 'sqrt(1,2)', '', 'a'.repeat(600), 'fact(171)', '(1+2']) {
    assert.match(Calc.run(e), /^計算できませんでした：/, e);
  }
  assert.equal(Calc.run(' 1+1 '), '1+1 = 2');
});

test('式だけを書いた答えは計算する（日付・分数・文は計算しない）', () => {
  for (const [t, want] of BARE) assert.deepEqual(Tools.bareExprs(t), want, t);
  assert.deepEqual(Tools.textCalls('$\\text{calc}(\\text{stdev}(12, 15, 9, 20, 14))$'), ['stdev(12, 15, 9, 20, 14)']);
});

test('「式 = 数」の計算のまちがいを見つける（丸め・約・三角関数・変数は見逃す）', () => {
  assert.deepEqual(Tools.wrongEquations('【答え】 250000 * (1 + 0.023)^7 = 366885円'), [{ expr: '250000 * (1 + 0.023)^7', stated: '366885', actual: '293136.193909' }]);
  assert.deepEqual(Tools.wrongEquations('P = V^2 / R = 12^2 / 3300 = 0.43636... 約 436.4 mW'), [{ expr: '12^2 / 3300', stated: '0.43636...', actual: '0.0436363636364' }]);
  assert.deepEqual(Tools.wrongEquations('2 + 2 = 5'), [{ expr: '2 + 2', stated: '5', actual: '4' }]);
  for (const ok of ['(18^2 * sin(70)) / 9.8 = 50.4 m', '47*68/(47+68) = 27.79 Ω', '0.97^20 = 0.544', '1/3 = 0.333...', '72 * 1000 / 3600 = 20 m/s', 'x = 3', '1,000 + 1 = 1,001', '3.7^3 * 0.17 = 8.61']) {
    assert.deepEqual(Tools.wrongEquations(ok), [], ok);
  }
});

test('道具のやりとり：計算のまちがいを見つけたら、正しい結果を返して答え直してもらう', async () => {
  const msgs = [{ role: 'user', content: 'q' }];
  const replies = [{ content: '【答え】 2 + 2 = 5' }, { content: '【答え】 4' }];
  const text = await Tools.loop(msgs, async () => replies.shift());
  assert.equal(text, '【答え】 4');
  assert.match(msgs[2].content, /^次の計算がまちがっていました（アプリで計算し直しました）：\n2 \+ 2 = 4（「5」と書いていました）/);
});

test('文で書かれた calc(式) を取り出す（かっこの入れ子・引用符）', () => {
  assert.deepEqual(Tools.textCalls('calc(3.7^3 * 0.17) と calc(nCr(7, 2) * nCr(5, 2)) と calc("2+3")'), ['3.7^3 * 0.17', 'nCr(7, 2) * nCr(5, 2)', '2+3']);
  assert.deepEqual(Tools.textCalls('calc(1+(2'), []);
  assert.deepEqual(Tools.textCalls('答えは 3'), []);
});

test('道具のやりとり：道具を呼ばれたら計算して返し、続きを聞く。文で書かれた calc も計算する', async () => {
  const msgs = [{ role: 'user', content: 'q' }];
  const replies = [
    { content: '', toolCalls: [{ id: 'c1', function: { name: 'calc', arguments: '{"expression":"2^10"}' } }] },
    { content: 'calc(3*7)' },
    { content: '答え：1024 と 21' },
  ];
  const seen = [];
  const text = await Tools.loop(msgs, async () => replies.shift(), c => seen.push(c.result));
  assert.equal(text, '答え：1024 と 21');
  assert.deepEqual(seen, ['2^10 = 1024', '3*7 = 21']);
  assert.equal(msgs[1].tool_calls[0].id, 'c1');
  assert.equal(msgs[2].role, 'tool');
  assert.equal(msgs[2].content, '2^10 = 1024');
  assert.match(msgs[4].content, /calc の結果：\n3\*7 = 21/);
});

test('道具のやりとり：呼び続けても上限で止まる', async () => {
  let n = 0;
  await Tools.loop([], async () => { n++; return { content: 'calc(1+1)' }; });
  assert.equal(n, Tools.MAX_ROUNDS + 1);
});

test('OCR の文：日本語の文字のあいだの空白と、カタカナの長音の読みまちがいを直す', () => {
  assert.equal(OCR.tidy('問 3 次 の 積 分 を 求 め よ 。\r\n(a) デ - タリンク層\n\n'), '問 3 次の積分を求めよ。\n(a) データリンク層');
});

test('OCR の文は、画像があるときだけ「画像を正とする」と添えて渡す', () => {
  const c = Prompts.userContent({ text: '', image: 'data:image/png;base64,AAAA', ocr: '問1 1+1' }, 'answer');
  assert.match(c[0].text, /画面の文字（自動で読み取ったもの。読みまちがいがあるので、記号・数字・式は画像を正としてください）：\n---\n問1 1\+1\n---/);
  assert.equal(Prompts.userContent({ text: 'q', ocr: 'x' }, 'answer'), 'q');
});

test('評価の採点：問題文に無い数が答えに近ければ正しい。選ぶ問題は expect と reject で', () => {
  assert.equal(Bench.score({ q: '3.7 cm の 17%', num: 8.61101, tol: 0.002 }, '8.61 cm³'), true);
  assert.equal(Bench.score({ q: '3.7 cm の 17%', num: 8.61101, tol: 0.002 }, '3.7^3 * 0.17 = 7.38'), false);
  assert.equal(Bench.score({ q: '', expect: '\\(b\\)', reject: '\\(a\\)' }, '(b) ネットワーク層'), true);
  assert.equal(Bench.score({ q: '', expect: '\\(b\\)', reject: '\\(a\\)' }, '(a) か (b)'), false);
});

// 微分・積分・行列（Mac 版 CalcTests.sharedMathCases と同じ例：shared/math-cases.json）
const MATH = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '../../shared/math-cases.json'), 'utf8'));
const Skills = require('../src/main/assist-skills');

test('計算の道具：微分・積分・極限・方程式・行列（いろいろな関数 第3回レポートの 10 問も）', () => {
  for (const [e, want] of MATH) assert.equal(Calc.run(e), want, e);
});

test('計算の道具：導関数の式は calc でそのまま読めて、同じ値になる', () => {
  for (const [f, at] of [['(x^3+3x+5)^3', 0.7], ['sin(2x)^3*cos(3x)', 0.3], ['2x/(x+2)', 1.5], ['x^(1/5)', 2], ['ln(x^2+1)', 0.4], ['atan(x^2)', 0.9]]) {
    const d = Calc.run(`diff(${f}, x)`).split(' = ')[1];
    const direct = Calc.evaluate(`diff(${f}, x, ${at})`);
    const viaText = Calc.evaluate(`integrate(0, t, 0, 1) + ${d.replace(/x/g, `(${at})`)}`);
    assert.ok(Math.abs(direct - viaText) < 1e-9, `${f}: ${d}`);
  }
});

test('計算の道具：組み込みの名前（toString など）や、範囲の中で数にならない積分は文で返す', () => {
  for (const e of ['toString(1)', 'constructor', 'integrate(sqrt(x), x, -1, 1)', 'diff(x^2, 2)', 'solve(x, x, 1)']) {
    assert.match(Calc.run(e), /^計算できませんでした：/, e);
  }
  // 式 = 数 の確かめ・式だけの答えも、微分積分を計算する
  assert.deepEqual(Tools.wrongEquations('diff(x^3, x, 2) = 10'), [{ expr: 'diff(x^3, x, 2)', stated: '10', actual: '12' }]);
  assert.deepEqual(Tools.bareExprs('6*integrate(sin(x)^3, x, 0, pi/2)'), ['6*integrate(sin(x)^3, x, 0, pi/2)']);
});

test('スキル：問題の文から分野を選ぶ（ログインなどの英語には反応しない）', () => {
  const ids = t => Skills.pick(t).map(s => s.id);
  assert.deepEqual(ids('【1】f(x) = (x^3 + 3x + 5)^3 の x = 0 における微分係数を求めてください'), ['diff']);
  assert.deepEqual(ids('【8】∫ sin^3x dx = c として 6c の値'), ['integral', 'functions']);
  assert.deepEqual(ids('行列 A の固有値と固有ベクトルを求めよ'), ['linalg']);
  assert.deepEqual(ids('Please login using your details'), []);
  assert.deepEqual(ids(''), []);
});

test('スキル：道具を渡すときだけ、解き方モードでは説明のしかたも、指示に足す', () => {
  const h = [{ role: 'user', text: '', image: 'data:image/png;base64,AAAA', ocr: '【6】∫ x^(1/5) dx = a として 6a の値' }];
  const answer = Prompts.buildMessages(h, { mode: 'answer', tools: true })[0].content;
  const explain = Prompts.buildMessages(h, { mode: 'explain', tools: true })[0].content;
  assert.match(answer, /【積分のスキル】/);
  assert.doesNotMatch(answer, /置換積分は t = …/);
  assert.match(explain, /置換積分は t = …/);
  assert.doesNotMatch(Prompts.buildMessages(h, { mode: 'answer', tools: false })[0].content, /スキル/);
});

test('スキル：Mac 版（AssistPrompts.swift の AssistSkills）と同じ文・同じ見分け方', () => {
  const swift = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../Sources/CampusHub/Services/AssistPrompts.swift'), 'utf8').replace(/\r\n/g, '\n');
  for (const s of Skills.SKILLS) {
    assert.ok(swift.includes(`pattern: #"${s.pattern.source}"#,\n            ignoreCase: ${s.pattern.flags.includes('i')},`), s.id);
    for (const l of [...s.rules, ...s.explain]) assert.ok(swift.includes(`"${l}",`), l);
  }
  assert.ok(swift.includes(`static let toolLine = "${Prompts.TOOL_LINE}"`));
  const tools = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../Sources/CampusHub/Services/AssistTools.swift'), 'utf8');
  assert.ok(tools.includes(`"description": "${Calc.TOOL.function.description}"`));
});
