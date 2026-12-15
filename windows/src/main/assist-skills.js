'use strict';
// 「AI に聞く」のスキル：問題の分野（微分・積分・線形代数・関数）を問題の文から見分けて、その分野の解き方・説明のしかた・
// 計算の道具（calc.js の diff・integrate・行列など）の使い方を、指示に足す。
// lisorizon のスキル（SKILL.md）は API（/v1/chat/completions）からは使えないので、キャンパスハブの中で指示に足す。
// Mac 版 Services/AssistPrompts.swift の AssistSkills と同じ文・同じ見分け方（試験 tools.test.js が Swift の文と比べる）。
// 文に " と \ は使わない（Swift の文字列にそのまま書くため）。

const MAX_SKILLS = 3;
const MAX_SCAN = 20000;

const SKILLS = [
  {
    id: 'diff',
    name: '微分',
    pattern: /微分|導関数|接線|増減|極値|極大|極小|変曲点|d\/dx|dy\/dx|f'|f′/,
    rules: [
      '【微分のスキル】',
      '- 式を calc の書き方に直してから計算する：掛け算は *（2x は 2*x でもよい）、べき乗は ^、√ は sqrt( )、n 乗根は x^(1/n)、sin^3 x は sin(x)^3、分数は分子と分母をそれぞれかっこで囲む。',
      '- 大学・高校の微分積分で底の書かれていない log は自然対数なので、calc では ln と書く（log は常用対数になる）。',
      '- 導関数は calc で diff(式, x)、x = a での微分係数は diff(式, x, a)、2 階の導関数は diff(diff(式, x), x) で求める。答えの数は calc が返した値を使う。',
      '- 「微分係数を α とするとき √2α の値」のように、求めた値をさらに計算する問題は、sqrt(2)*diff(式, x, a) のように 1 つの式にして calc に渡す。',
    ],
    explain: [
      '- 解き方では、使う公式を名前つきで示す（積の微分 (fg)′ = f′g + fg′、商の微分 (f/g)′ = (f′g − fg′)/g^2、合成関数の微分 {f(g(x))}′ = f′(g(x))·g′(x)、(x^n)′ = n x^(n−1) など）。',
      '- 合成関数は、外側と内側に分けて u = … と置き、外側の微分 × 内側の微分を 1 段ずつ書く。',
      '- 導関数を求めたら x = a を代入する式を書き、calc の diff(式, x, a) の値と合っていることを確かめる。',
    ],
  },
  {
    id: 'integral',
    name: '積分',
    pattern: /積分|∫|原始関数|面積|体積|dx|dt/,
    rules: [
      '【積分のスキル】',
      '- 定積分の値は calc の integrate(式, x, 下端, 上端) で求める（下端と上端の順に注意。上端が下にあれば符号が変わる）。',
      '- 式は calc の書き方に直す：n 乗根は x^(1/n)、1/√(x^3) は 1/sqrt(x^3) か x^(-3/2)、e^(−2x+1) は e^(-2*x+1)、sin^3 x は sin(x)^3。',
      '- 底の書かれていない log は自然対数なので、端の log2・log5 は ln(2)・ln(5) と書く。',
      '- 「∫… = a として 6a の値」のような問題は、6*integrate(式, x, 下端, 上端) のように 1 つの式にして calc に渡す。',
      '- 不定積分は calc では計算できない。原始関数 F(x) を自分で求めたら、diff(F, x) がもとの式になるかで確かめる。',
    ],
    explain: [
      '- 解き方では、まず式を積分しやすい形に直す（根号や分数は x^r の形へ、sin^3 x = (1 − cos^2 x) sin x など）。',
      '- 使う公式を示す（∫x^r dx = x^(r+1)/(r+1)、∫e^(ax+b) dx = e^(ax+b)/a、∫sin x dx = −cos x、置換積分、部分積分 ∫f g′ dx = f g − ∫f′ g dx）。',
      '- 置換積分は t = … と置き、dt = … dx と端の値の置きかえ（x: a → b のとき t: … → …）を表にして書く。',
      '- 原始関数 F(x) を書き、[F(x)] を 上端 と 下端 で F(上端) − F(下端) と代入する式を省かずに書き、最後に calc の integrate の値と合っていることを確かめる。',
    ],
  },
  {
    id: 'linalg',
    name: '線形代数',
    pattern: /行列|固有値|固有ベクトル|ベクトル|一次独立|線形独立|一次従属|階数|ランク|掃き出し|連立一次|基底|内積|外積|対角化|\b(?:det|rank)\b/i,
    rules: [
      '【線形代数のスキル】',
      '- 行列は calc で [[1,2],[3,4]]（1 行ずつ）、ベクトルは [1,2,3] と書く。A*B は行列の積、A^2 はべき乗。',
      '- calc で使えるもの：det（行列式）・inv（逆行列）・transpose（転置）・trace・rank（階数）・rref（掃き出した結果）・linsolve(A, b)（Ax = b の解）・eig（固有値）・charpoly（固有多項式）・dot（内積）・cross（外積）・norm（大きさ）・eye(n)（単位行列）。',
      '- 行列式・逆行列・固有値・連立方程式の答えは、calc の結果を使う（分数は calc が書いた形のまま）。',
    ],
    explain: [
      '- 解き方では、行列式は 2 次なら ad − bc、3 次はサラスの方法か余因子展開の式を書く。',
      '- 逆行列・連立方程式・階数は、掃き出し法の行の操作（第 1 行を 2 倍して第 2 行から引く、など）を 1 つずつ書き、途中の行列も書く。rref(…) の結果と合っていることを確かめる。',
      '- 固有値は det(A − λE) = 0（固有多項式は charpoly で確かめる）を解き、固有ベクトルは λ ごとに (A − λE)v = 0 を掃き出して求め、v = t(…)（t ≠ 0）の形で書く。',
    ],
  },
  {
    id: 'functions',
    name: '関数・方程式',
    pattern: /指数|対数|三角関数|方程式|不等式|極限|数列|Σ|漸化式|(?<![A-Za-z])(?:lim|log|sin|cos|tan)(?=\s*[(\dxθπ_^])/,
    rules: [
      '【関数・方程式のスキル】',
      '- calc で使えるもの：極限 limit(式, x, a)（a は inf・-inf も）、和 sigma(式, k, 1, n)、方程式 式 = 0 の実数解 solve(式, x)（範囲を決めるなら solve(式, x, 下, 上)）。左辺 = 右辺 の方程式は solve(左辺 - (右辺), x) と書く。',
      '- 三角関数の角度は、ラジアンなら sin・cos・tan、度なら sind・cosd・tand を使う。',
      '- 底の書かれていない log は、微分積分の問題では自然対数（ln）、底のある log は log(真数, 底)、常用対数は log10。',
    ],
    explain: [
      '- 解き方では、指数・対数の法則（a^m·a^n = a^(m+n)、log(MN) = log M + log N、log_a b = log b / log a など）や三角関数の公式（加法定理・2 倍角）を名前つきで示してから式を変形する。',
      '- 式の変形は 1 行に 1 つずつ書き、どの法則を使ったかを添える。',
    ],
  },
];

/** 問題の文からスキルを選ぶ（最大 3 つ。並びは SKILLS の順） */
function pick(text) {
  const t = String(text ?? '').slice(0, MAX_SCAN).normalize('NFKC');
  if (!t.trim()) return [];
  return SKILLS.filter(s => s.pattern.test(t)).slice(0, MAX_SKILLS);
}

/** 指示に足す文（解き方モードでは説明のしかたも） */
function block(skills, mode) {
  return skills.map(s => [...s.rules, ...(mode === 'explain' ? s.explain : [])].join('\n')).join('\n');
}

/** やりとりの中の学生の質問（文・ページ・OCR）をつなぐ（スキルを選ぶため） */
function historyText(history) {
  return (history ?? []).filter(h => h.role === 'user')
    .map(h => [h.text, h.page?.text, h.ocr].filter(Boolean).join('\n')).join('\n');
}

module.exports = { SKILLS, MAX_SKILLS, pick, block, historyText };
