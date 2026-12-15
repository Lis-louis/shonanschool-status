'use strict';
// AI に聞くで AI が使う「計算」の道具。小さいモデルは計算をまちがえやすいので、数式は AI に作らせ、計算はここで行う。
// eval は使わない（自分で読む）。Mac 版 Sources/CampusHub/Services/Calc.swift と同じ規則・同じ答え
// （同じ例 shared/math-cases.json を両方の試験で確かめる）。Python などは使わない（学生の PC に無い・AI が書いたプログラムを動かさない）。
//
// 使えるもの：+ - * / ^（べき乗、右から）、%（剰余）、かっこ、単項の + -、数（1.5e-3 も）、
//   定数 pi・e、関数 sqrt cbrt abs exp ln log（log(x) は常用対数、log(x, b) は底 b）log2 log10
//   sin cos tan asin acos atan（ラジアン）、sind cosd tand（度）、floor ceil round min max、fact（階乗）、nCr nPr
//   sum mean var stdev（標本：n−1 で割る）pvar pstdev（母集団：n で割る）
// 微分積分：diff(式, x)（導関数の式）・diff(式, x, a)（x = a の微分係数）・integrate(式, x, a, b)（定積分）
//   limit(式, x, a)（a は inf・-inf も）・sigma(式, k, a, b)（和）・solve(式, x[, 下, 上])（式 = 0 の実数解）
// 行列：[[1,2],[3,4]]（行ごと）・ベクトル [1,2,3]。+ - *（行列の積）^（整数乗）、det inv transpose trace rank rref
//   linsolve(A, b) eig（固有値）charpoly（固有多項式）dot cross norm eye(n)
// 全角の数字・記号、×・÷・−・√・π も受け付ける。答えが分数・根号・π などで書けそうなときは「（= 5/6）」のように添える。

const MAX_LEN = 500;
const MAX_STEPS = 3e6; // 1 つの式で計算する回数の上限（積分の中の積分などで止まらなくならないように）

class CalcError extends Error {}

function normalize(src) {
  return String(src ?? '').normalize('NFKC')
    .replace(/[×✕]/g, '*').replace(/[÷]/g, '/').replace(/[−–—ー]/g, '-')
    .replace(/√\s*(\d+\.?\d*)/g, 'sqrt($1)').replace(/√/g, 'sqrt').replace(/π/g, 'pi').replace(/\*\*/g, '^');
}

function tokenize(s) {
  const out = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(i));
    if (num) { out.push({ t: 'num', v: Number(num[0]) }); i += num[0].length; continue; }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
    if (id) { out.push({ t: 'id', v: id[0] }); i += id[0].length; continue; }
    if ('+-*/^%(),[]'.includes(c)) { out.push({ t: c }); i++; continue; }
    throw new CalcError(`使えない文字です：${c}`);
  }
  return out;
}

// ---- 式の木 ----
// { k:'num', v } { k:'name', v } { k:'neg', a } { k:'op', o, a, b } { k:'call', f, args } { k:'list', items }

function parse(src) {
  const s = normalize(src);
  if (!s.trim()) throw new CalcError('式が空です');
  if (s.length > MAX_LEN) throw new CalcError('式が長すぎます');
  const toks = tokenize(s);
  let p = 0;
  const peek = () => toks[p]?.t;
  const take = t => {
    if (peek() !== t) throw new CalcError(`「${t}」が足りません`);
    p++;
  };
  // 足し算・引き算
  function expr() {
    let v = term();
    while (peek() === '+' || peek() === '-') { const o = toks[p++].t; v = { k: 'op', o, a: v, b: term() }; }
    return v;
  }
  // 掛け算・割り算・剰余（「2pi」「3(4)」「2x」のような掛け算の省略も）
  function term() {
    let v = unary();
    for (;;) {
      const t = peek();
      if (t === '*' || t === '/' || t === '%') { p++; v = { k: 'op', o: t, a: v, b: unary() }; }
      else if (t === 'num' || t === 'id' || t === '(') v = { k: 'op', o: '*', a: v, b: unary() };
      else return v;
    }
  }
  function unary() {
    if (peek() === '-') { p++; return { k: 'neg', a: unary() }; }
    if (peek() === '+') { p++; return unary(); }
    return power();
  }
  // べき乗は右から（2^3^2 = 2^9）。-2^2 = -4
  function power() {
    const b = atom();
    if (peek() === '^') { p++; return { k: 'op', o: '^', a: b, b: unary() }; }
    return b;
  }
  function atom() {
    const k = toks[p];
    if (!k) throw new CalcError('式が途中で終わっています');
    if (k.t === 'num') { p++; return { k: 'num', v: k.v }; }
    if (k.t === '(') { p++; const v = expr(); take(')'); return v; }
    if (k.t === '[') {
      p++;
      const items = [];
      if (peek() !== ']') {
        items.push(expr());
        while (peek() === ',') { p++; items.push(expr()); }
      }
      take(']');
      if (!items.length) throw new CalcError('空の [ ] は書けません');
      return { k: 'list', items };
    }
    if (k.t === 'id') {
      p++;
      if (peek() === '(') {
        p++;
        const args = [];
        if (peek() !== ')') {
          args.push(expr());
          while (peek() === ',') { p++; args.push(expr()); }
        }
        take(')');
        return { k: 'call', f: k.v, args };
      }
      return { k: 'name', v: k.v };
    }
    throw new CalcError(`ここに「${k.t}」は書けません`);
  }
  const v = expr();
  if (p < toks.length) throw new CalcError(`余分なものがあります：${toks[p].t === 'num' || toks[p].t === 'id' ? toks[p].v : toks[p].t}`);
  return v;
}

// ---- 数の関数 ----

const fact = n => {
  if (!Number.isInteger(n) || n < 0 || n > 170) throw new CalcError('階乗は 0〜170 の整数だけです');
  let r = 1;
  for (let k = 2; k <= n; k++) r *= k;
  return r;
};
/** 分散（ddof=1 は標本：n−1 で割る、0 は母集団：n で割る） */
const variance = (a, ddof) => {
  const m = a.reduce((x, y) => x + y, 0) / a.length;
  return a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - ddof);
};
const rad = d => (d * Math.PI) / 180;
const FUNCS = {
  sqrt: [1, x => Math.sqrt(x)], cbrt: [1, x => Math.cbrt(x)], abs: [1, x => Math.abs(x)], exp: [1, x => Math.exp(x)],
  ln: [1, x => Math.log(x)], log2: [1, x => Math.log2(x)], log10: [1, x => Math.log10(x)],
  log: [[1, 2], (x, b) => (b === undefined ? Math.log10(x) : Math.log(x) / Math.log(b))],
  sin: [1, x => Math.sin(x)], cos: [1, x => Math.cos(x)], tan: [1, x => Math.tan(x)],
  asin: [1, x => Math.asin(x)], acos: [1, x => Math.acos(x)], atan: [1, x => Math.atan(x)],
  sind: [1, x => Math.sin(rad(x))], cosd: [1, x => Math.cos(rad(x))], tand: [1, x => Math.tan(rad(x))],
  floor: [1, x => Math.floor(x)], ceil: [1, x => Math.ceil(x)], round: [1, x => Math.round(x)],
  min: [[1, 20], (...a) => Math.min(...a)], max: [[1, 20], (...a) => Math.max(...a)],
  fact: [1, fact],
  sum: [[1, 100], (...a) => a.reduce((x, y) => x + y, 0)],
  mean: [[1, 100], (...a) => a.reduce((x, y) => x + y, 0) / a.length],
  var: [[2, 100], (...a) => variance(a, 1)], stdev: [[2, 100], (...a) => Math.sqrt(variance(a, 1))],
  pvar: [[1, 100], (...a) => variance(a, 0)], pstdev: [[1, 100], (...a) => Math.sqrt(variance(a, 0))],
  nCr: [2, (n, r) => fact(n) / (fact(r) * fact(n - r))], nPr: [2, (n, r) => fact(n) / fact(n - r)],
};
const CONSTS = { pi: Math.PI, e: Math.E };
const SPECIAL = ['diff', 'integrate', 'limit', 'sigma', 'solve'];
const MATFUNCS = ['det', 'inv', 'transpose', 'trace', 'rank', 'rref', 'linsolve', 'eig', 'charpoly', 'dot', 'cross', 'norm', 'eye'];

const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined); // toString などの組み込みの名前を拾わない
const funcOf = name => own(FUNCS, name) ?? own(FUNCS, name.toLowerCase());
const constOf = name => own(CONSTS, name) ?? own(CONSTS, name.toLowerCase());

// ---- 値：数・行列（{ m: [[…]], vec }）・文（{ text }。ほかの計算には使えない） ----

const isMat = v => typeof v === 'object' && v !== null && Array.isArray(v.m);
const mat = (m, vec = false) => ({ m, vec });
const num = v => {
  if (typeof v !== 'number') throw new CalcError(isMat(v) ? '行列・ベクトルはここでは使えません' : 'この結果は計算に使えません');
  return v;
};

function checkShape(m) {
  const w = m[0].length;
  if (m.some(r => r.length !== w)) throw new CalcError('行列の行の長さがそろっていません');
  if (m.length > 10 || w > 10) throw new CalcError('行列は 10×10 までです');
}
const cols = v => v.m[0].length;
const square = v => {
  if (!isMat(v)) throw new CalcError('行列を渡してください');
  if (v.m.length !== cols(v)) throw new CalcError('正方行列だけです');
  return v.m;
};
const scale = m => Math.max(1, ...m.flat().map(Math.abs));
const clean = (x, s) => (Math.abs(x) < 1e-12 * s ? 0 : x);

function matMul(a, b) {
  let A = a.m, B = b.m;
  if (A[0].length !== B.length) {
    if (a.vec && A.length === B.length) A = [A.map(r => r[0])]; // ベクトル × 行列は、ベクトルを横に
    else throw new CalcError(`行列の積の大きさが合いません（${A.length}×${A[0].length} と ${B.length}×${B[0].length}）`);
  }
  const out = A.map(r => B[0].map((_, j) => r.reduce((s, x, k) => s + x * B[k][j], 0)));
  return mat(out, b.vec && out[0].length === 1);
}

/** 掃き出し（部分ピボット）。reduced なら行の簡約形まで。返すのは { m, pivots, det } */
function eliminate(m0, reduced) {
  const m = m0.map(r => r.slice());
  const n = m.length, w = m[0].length, s = scale(m0);
  let det = 1, row = 0;
  const pivots = [];
  for (let c = 0; c < w && row < n; c++) {
    let best = row;
    for (let r = row + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[best][c])) best = r;
    if (Math.abs(m[best][c]) <= 1e-10 * s) { det = 0; continue; }
    if (best !== row) { [m[best], m[row]] = [m[row], m[best]]; det = -det; }
    const pv = m[row][c];
    det *= pv;
    if (reduced) for (let j = 0; j < w; j++) m[row][j] /= pv;
    for (let r = reduced ? 0 : row + 1; r < n; r++) {
      if (r === row) continue;
      const f = m[r][c] / m[row][c];
      if (f !== 0) for (let j = 0; j < w; j++) m[r][j] -= f * m[row][j];
    }
    pivots.push(c);
    row++;
  }
  if (pivots.length < Math.min(n, w) || pivots.length < n) det = 0;
  return { m: m.map(r => r.map(x => clean(x, s))), pivots, det };
}

function inverse(m) {
  const n = m.length;
  const aug = m.map((r, i) => [...r, ...r.map((_, j) => (i === j ? 1 : 0))]);
  const e = eliminate(aug, true);
  if (e.pivots.length < n || e.pivots[n - 1] !== n - 1) throw new CalcError('逆行列はありません（行列式が 0）');
  return e.m.map(r => r.slice(n));
}

/** 固有多項式 det(λE − A) の係数（λ^n, λ^(n-1), …, 定数）。Faddeev–LeVerrier */
function charCoeffs(A) {
  const n = A.length;
  const c = new Array(n + 1).fill(0);
  c[n] = 1;
  let M = A.map(r => r.map(() => 0));
  for (let k = 1; k <= n; k++) {
    M = A.map((r, i) => r.map((_, j) => r.reduce((s, x, t) => s + x * M[t][j], 0) + (i === j ? c[n - k + 1] : 0)));
    const AM = A.map(r => r.map((_, j) => r.reduce((s, x, t) => s + x * M[t][j], 0)));
    c[n - k] = -AM.reduce((s, r, i) => s + r[i], 0) / k;
  }
  return c.reverse(); // 高い次数から
}

/** 多項式（高い次数から）の根。Durand–Kerner。近い根（重根）は平均にまとめる。返すのは [re, im] の配列 */
function polyRoots(coef) {
  const n = coef.length - 1;
  const a = coef.map(x => x / coef[0]);
  const f = (zr, zi) => { // ホーナー法（複素数）
    let r = 1, i = 0;
    for (let k = 1; k <= n; k++) { const t = r * zr - i * zi + a[k]; i = r * zi + i * zr; r = t; }
    return [r, i];
  };
  let z = Array.from({ length: n }, (_, k) => [0.4 ** k * Math.cos(0.9 * k) * 1.3 + 0.1 * k, 0.9 ** k * Math.sin(0.9 * k + 0.5)]);
  const R = 1 + Math.max(...a.slice(1).map(Math.abs));
  z = z.map(([x, y]) => [x * R, y * R]);
  for (let it = 0; it < 2000; it++) {
    let moved = 0;
    for (let k = 0; k < n; k++) {
      let [nr, ni] = f(...z[k]);
      let dr = 1, di = 0;
      for (let j = 0; j < n; j++) if (j !== k) {
        const xr = z[k][0] - z[j][0], xi = z[k][1] - z[j][1];
        const t = dr * xr - di * xi; di = dr * xi + di * xr; dr = t;
      }
      const den = dr * dr + di * di || 1e-300;
      const qr = (nr * dr + ni * di) / den, qi = (ni * dr - nr * di) / den;
      z[k] = [z[k][0] - qr, z[k][1] - qi];
      moved = Math.max(moved, Math.hypot(qr, qi));
    }
    if (moved < 1e-15 * R) break;
  }
  // 重根：近いものを平均にまとめる（平均は根の誤差が打ち消し合って正確になる）
  const used = new Array(n).fill(false), out = [];
  for (let k = 0; k < n; k++) {
    if (used[k]) continue;
    const grp = [k];
    for (let j = k + 1; j < n; j++) if (!used[j] && Math.hypot(z[j][0] - z[k][0], z[j][1] - z[k][1]) < 1e-4 * R) grp.push(j);
    for (const g of grp) used[g] = true;
    const re = grp.reduce((s, g) => s + z[g][0], 0) / grp.length, im = grp.reduce((s, g) => s + z[g][1], 0) / grp.length;
    for (const _ of grp) out.push([re, Math.abs(im) < 1e-7 * R ? 0 : im]); // 実の行列なので、ごく小さい虚部は誤差
  }
  return out.sort((p, q) => p[0] - q[0] || q[1] - p[1]);
}

function matFunc(name, args) {
  const need = (lo, hi = lo) => { if (args.length < lo || args.length > hi) throw new CalcError(`${name} の引数の数がちがいます`); };
  const vecOf = v => {
    if (!isMat(v)) throw new CalcError(`${name} にはベクトルを渡してください`);
    if (v.vec || cols(v) === 1) return v.m.map(r => r[0]);
    if (v.m.length === 1) return v.m[0];
    throw new CalcError(`${name} にはベクトルを渡してください`);
  };
  switch (name) {
    case 'det': { need(1); return eliminate(square(args[0]), false).det; }
    case 'inv': { need(1); return mat(inverse(square(args[0]))); }
    case 'transpose': {
      need(1);
      const v = args[0];
      if (!isMat(v)) throw new CalcError('行列を渡してください');
      if (v.vec) return mat([v.m.map(r => r[0])]);
      return mat(v.m[0].map((_, j) => v.m.map(r => r[j])));
    }
    case 'trace': { need(1); const m = square(args[0]); return m.reduce((s, r, i) => s + r[i], 0); }
    case 'rank': { need(1); if (!isMat(args[0])) throw new CalcError('行列を渡してください'); return eliminate(args[0].m, false).pivots.length; }
    case 'rref': { need(1); if (!isMat(args[0])) throw new CalcError('行列を渡してください'); return mat(eliminate(args[0].m, true).m); }
    case 'linsolve': {
      need(2);
      const A = square(args[0]);
      const b = args[1];
      if (!isMat(b) || b.m.length !== A.length) throw new CalcError('linsolve(A, b) の b は、A の行の数と同じ長さのベクトルです');
      const e = eliminate(A.map((r, i) => [...r, ...b.m[i]]), true);
      if (e.pivots.length < A.length || e.pivots[A.length - 1] !== A.length - 1) throw new CalcError('解が 1 つに決まりません（rref で調べてください）');
      return mat(e.m.map(r => r.slice(A.length)), b.vec);
    }
    case 'charpoly': {
      need(1);
      const c = charCoeffs(square(args[0]));
      return { text: polyText(c, 'λ') };
    }
    case 'eig': {
      need(1);
      const A = square(args[0]);
      if (A.length > 6) throw new CalcError('固有値は 6×6 までです');
      const r = polyRoots(charCoeffs(A));
      if (r.every(z => z[1] === 0)) return mat(r.map(z => [z[0]]), true);
      return { text: `[${r.map(([re, im]) => complexText(re, im)).join(', ')}]` };
    }
    case 'dot': {
      need(2);
      const a = vecOf(args[0]), b = vecOf(args[1]);
      if (a.length !== b.length) throw new CalcError('dot のベクトルの長さがちがいます');
      return a.reduce((s, x, i) => s + x * b[i], 0);
    }
    case 'cross': {
      need(2);
      const a = vecOf(args[0]), b = vecOf(args[1]);
      if (a.length !== 3 || b.length !== 3) throw new CalcError('cross は 3 次元のベクトルだけです');
      return mat([[a[1] * b[2] - a[2] * b[1]], [a[2] * b[0] - a[0] * b[2]], [a[0] * b[1] - a[1] * b[0]]], true);
    }
    case 'norm': {
      need(1);
      if (!isMat(args[0])) return Math.abs(num(args[0]));
      return Math.sqrt(args[0].m.flat().reduce((s, x) => s + x * x, 0));
    }
    case 'eye': {
      need(1);
      const n = num(args[0]);
      if (!Number.isInteger(n) || n < 1 || n > 10) throw new CalcError('eye(n) の n は 1〜10 です');
      return mat(Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))));
    }
  }
  throw new CalcError(`知らない関数です：${name}`);
}

// ---- 計算（木を読む） ----

function evaluator() {
  let steps = 0;
  const tick = () => { if (++steps > MAX_STEPS) throw new CalcError('計算が多すぎます（式を分けてください）'); };

  function arith(o, a, b) {
    if (typeof a === 'number' && typeof b === 'number') {
      return o === '+' ? a + b : o === '-' ? a - b : o === '*' ? a * b : o === '/' ? a / b : o === '%' ? a % b : a ** b;
    }
    if (!isMat(a) && typeof a !== 'number') num(a);
    if (!isMat(b) && typeof b !== 'number') num(b);
    if (o === '+' || o === '-') {
      if (!isMat(a) || !isMat(b)) throw new CalcError('行列と数は足し引きできません');
      if (a.m.length !== b.m.length || cols(a) !== cols(b)) throw new CalcError('大きさのちがう行列は足し引きできません');
      return mat(a.m.map((r, i) => r.map((x, j) => (o === '+' ? x + b.m[i][j] : x - b.m[i][j]))), a.vec && b.vec);
    }
    if (o === '*') {
      if (!isMat(a)) return mat(b.m.map(r => r.map(x => a * x)), b.vec);
      if (!isMat(b)) return mat(a.m.map(r => r.map(x => x * b)), a.vec);
      if (a.vec && b.vec) throw new CalcError('ベクトルどうしの積は dot(a, b) か cross(a, b) で書いてください');
      return matMul(a, b);
    }
    if (o === '/') {
      if (isMat(b)) throw new CalcError('行列では割れません（inv を使ってください）');
      return mat(a.m.map(r => r.map(x => x / b)), a.vec);
    }
    if (o === '^') {
      const m = square(a);
      const n = num(b);
      if (!Number.isInteger(n) || Math.abs(n) > 50) throw new CalcError('行列のべき乗は -50〜50 の整数だけです');
      let base = mat(n < 0 ? inverse(m) : m);
      let out = mat(m.map((r, i) => r.map((_, j) => (i === j ? 1 : 0))));
      for (let k = 0; k < Math.abs(n); k++) out = matMul(out, base);
      return out;
    }
    throw new CalcError('行列に % は使えません');
  }

  function ev(node, env) {
    tick();
    switch (node.k) {
      case 'num': return node.v;
      case 'name': {
        if (env && Object.prototype.hasOwnProperty.call(env, node.v)) return env[node.v];
        const c = constOf(node.v);
        if (c === undefined) throw new CalcError(`知らない名前です：${node.v}`);
        return c;
      }
      case 'neg': {
        const v = ev(node.a, env);
        return isMat(v) ? mat(v.m.map(r => r.map(x => -x)), v.vec) : -num(v);
      }
      case 'op': return arith(node.o, ev(node.a, env), ev(node.b, env));
      case 'list': {
        const items = node.items.map(it => ev(it, env));
        if (items.every(isMat)) {
          if (items.some(it => !it.vec)) throw new CalcError('行列は [[1,2],[3,4]] のように書いてください');
          const m = items.map(it => it.m.map(r => r[0]));
          checkShape(m);
          return mat(m);
        }
        const m = items.map(it => [num(it)]);
        checkShape(m);
        return mat(m, true);
      }
      case 'call': {
        const name = SPECIAL.find(s => s === node.f.toLowerCase()) ?? null;
        if (name) return special(name, node.args, env);
        const args = node.args.map(a => ev(a, env));
        const mf = MATFUNCS.find(s => s === node.f.toLowerCase());
        if (mf) return matFunc(mf, args);
        const f = funcOf(node.f);
        if (!f) throw new CalcError(`知らない関数です：${node.f}`);
        const [n, fn] = f;
        const [lo, hi] = Array.isArray(n) ? n : [n, n];
        if (args.length < lo || args.length > hi) throw new CalcError(`${node.f} の引数の数がちがいます`);
        return fn(...args.map(num));
      }
    }
    throw new CalcError('読めない式です');
  }

  const varName = (node, fname) => {
    if (node?.k !== 'name' || constOf(node.v) !== undefined || funcOf(node.v)) throw new CalcError(`${fname} の 2 番目には変数の名前（x など）を書いてください`);
    return node.v;
  };
  const numAt = (node, env, x, v) => num(ev(node, { ...env, [x]: v }));
  const realNum = (node, env) => {
    const v = num(ev(node, env));
    if (!Number.isFinite(v)) throw new CalcError('範囲の値が数になりません');
    return v;
  };

  function special(name, args, env) {
    const need = (lo, hi = lo) => { if (args.length < lo || args.length > hi) throw new CalcError(`${name} の引数の数がちがいます`); };
    switch (name) {
      case 'diff': {
        need(2, 3);
        const x = varName(args[1], name);
        const d = derivative(expandDiff(args[0]), x);
        if (args.length === 2) return { text: show(d), expr: d };
        return num(ev(d, { ...env, [x]: realNum(args[2], env) }));
      }
      case 'integrate': {
        if (args.length === 2) throw new CalcError('不定積分は計算できません。定積分 integrate(式, x, 下端, 上端) にするか、原始関数 F を diff(F, x) で確かめてください');
        need(4);
        const x = varName(args[1], name);
        const a = realNum(args[2], env), b = realNum(args[3], env);
        const f = expandDiff(args[0]);
        return integrate(t => numAt(f, env, x, t), a, b);
      }
      case 'limit': {
        need(3);
        const x = varName(args[1], name);
        const f = expandDiff(args[0]);
        const target = args[2];
        const inf = target.k === 'name' && /^inf$/i.test(target.v) ? 1
          : target.k === 'neg' && target.a.k === 'name' && /^inf$/i.test(target.a.v) ? -1 : 0;
        if (inf) return limitAt(h => numAt(f, env, x, inf / h), [1]);
        const a = realNum(target, env);
        return limitAt(h => numAt(f, env, x, a + h), [1, -1]);
      }
      case 'sigma': {
        need(4);
        const k = varName(args[1], name);
        const a = realNum(args[2], env), b = realNum(args[3], env);
        if (!Number.isInteger(a) || !Number.isInteger(b)) throw new CalcError('sigma の範囲は整数です');
        if (b - a > 1e6) throw new CalcError('sigma の範囲は 100 万個までです');
        let s = 0;
        for (let i = a; i <= b; i++) s += numAt(args[0], env, k, i);
        return s;
      }
      case 'solve': {
        need(2, 4);
        if (args.length === 3) throw new CalcError('solve の範囲は 下・上 の 2 つを書いてください');
        const x = varName(args[1], name);
        const lo = args.length === 4 ? realNum(args[2], env) : -100, hi = args.length === 4 ? realNum(args[3], env) : 100;
        if (!(hi > lo)) throw new CalcError('solve の範囲は 下 < 上 にしてください');
        const f = expandDiff(args[0]);
        const roots = findRoots(t => numAt(f, env, x, t), lo, hi);
        if (!roots.length) return { text: `[]（${format(lo)}〜${format(hi)} に実数解は見つかりませんでした。重解は見つからないことがあります）` };
        return mat(roots.map(r => [r]), true);
      }
    }
    throw new CalcError(`知らない関数です：${name}`);
  }

  return { ev };
}

// ---- 数値の積分・極限・方程式 ----

/** 定積分（二重指数型：端で発散する x^(-1/2) なども正確に）。a > b なら符号を変える。
 *  収まらないとき（とがった点など）は区間を半分ずつに分ける（6 回まで） */
function integrate(f, a, b) {
  if (a === b) return 0;
  if (a > b) return -integrate(f, b, a);
  const rec = (lo, hi, depth) => {
    const [I, d] = tanhSinh(f, lo, hi);
    const tol = Math.max(1, Math.abs(I));
    if (d <= 1e-12 * tol) return I;
    if (depth >= 6) {
      if (d <= 1e-8 * tol) return I;
      throw new CalcError('積分がうまく計算できませんでした（発散する・とがった点がある）。区間を分けてください');
    }
    const m = (lo + hi) / 2;
    return rec(lo, m, depth + 1) + rec(m, hi, depth + 1);
  };
  return rec(a, b, 0);
}

/** 二重指数型の積分 1 回分。返すのは [値, 最後の 2 段の差] */
function tanhSinh(f, a, b) {
  const c = (a + b) / 2, h = (b - a) / 2;
  const TMAX = 3.8;
  const sample = t => {
    const u = (Math.PI / 2) * Math.sinh(t);
    const d = Math.exp(-u) / Math.cosh(u); // 1 − tanh(u)：端までの近さ（端の近くでも正確に）
    const w = (Math.PI / 2) * Math.cosh(t) / (Math.cosh(u) ** 2);
    let s = 0;
    for (const x of t === 0 ? [c] : [b - h * d, a + h * d]) {
      if (x <= a || x >= b) continue;
      const y = f(x);
      if (Number.isNaN(y)) throw new CalcError('積分する式が、範囲の中で数になりません（√ の中が負・log の中が負など）');
      if (Number.isFinite(y)) s += y; // 端で ∞ になるところ（1/√x の 0 など）は飛ばす
    }
    return s * w;
  };
  let sum = sample(0), prev = NaN, step = 1;
  for (let t = step; t <= TMAX; t += step) sum += sample(t);
  let I = h * step * sum;
  for (let level = 1; level <= 8; level++) {
    step /= 2;
    for (let t = step; t <= TMAX; t += 2 * step) sum += sample(t);
    prev = I;
    I = h * step * sum;
    if (level >= 3 && Math.abs(I - prev) <= 1e-12 * Math.max(1, Math.abs(I))) return [I, 0];
  }
  return [I, Math.abs(I - prev)];
}

/** 極限：h → 0 の値を、h を半分ずつにしながら外挿する（Neville）。sides は 1（右から）・-1（左から） */
function limitAt(g, sides) {
  const vals = sides.map(sd => {
    const hs = [], ys = [];
    for (let k = 0; k < 12; k++) {
      const h = sd * 0.1 / 2 ** k;
      const y = g(h);
      if (!Number.isFinite(y)) throw new CalcError('極限が数になりません（発散するかもしれません）');
      hs.push(h); ys.push(y);
    }
    // Neville の外挿（h = 0）。いちばん変化の小さい段を使う
    let best = ys[ys.length - 1], bestErr = Infinity;
    const T = ys.slice();
    for (let m = 1; m < 6; m++) {
      for (let i = ys.length - 1; i >= m; i--) T[i] = (hs[i - m] * T[i] - hs[i] * T[i - 1]) / (hs[i - m] - hs[i]);
      const err = Math.abs(T[ys.length - 1] - T[ys.length - 2]);
      if (err < bestErr) { bestErr = err; best = T[ys.length - 1]; }
    }
    if (bestErr > 1e-6 * Math.max(1, Math.abs(best))) throw new CalcError('極限が決まりません（発散する・振動するかもしれません）');
    return best;
  });
  if (vals.length === 2 && Math.abs(vals[0] - vals[1]) > 1e-6 * Math.max(1, Math.abs(vals[0]))) {
    throw new CalcError(`右からと左からの極限がちがいます（右 ${format(vals[0])}、左 ${format(vals[1])}）`);
  }
  return vals.length === 2 ? (vals[0] + vals[1]) / 2 : vals[0];
}

/** 式 = 0 の実数解（符号が変わるところを 2 分法で。分母が 0 になるところは外す） */
function findRoots(f, lo, hi) {
  const N = 4000, out = [];
  const val = x => { try { const y = f(x); return Number.isFinite(y) ? y : NaN; } catch (e) { if (e instanceof CalcError && /計算が多すぎ/.test(e.message)) throw e; return NaN; } };
  let x0 = lo, y0 = val(lo);
  const push = r => { if (!out.some(q => Math.abs(q - r) <= 1e-9 * Math.max(1, Math.abs(r)))) out.push(r); };
  for (let i = 1; i <= N; i++) {
    const x1 = lo + ((hi - lo) * i) / N, y1 = val(x1);
    if (y0 === 0) push(x0);
    else if (Number.isFinite(y0) && Number.isFinite(y1) && y0 * y1 < 0) {
      let a = x0, b = x1, fa = y0;
      for (let k = 0; k < 200 && b - a > 0; k++) {
        const m = (a + b) / 2;
        if (m === a || m === b) break;
        const fm = val(m);
        if (!Number.isFinite(fm)) break;
        if (fm === 0) { a = b = m; break; }
        if (fa * fm < 0) b = m; else { a = m; fa = fm; }
      }
      const r = (a + b) / 2, fr = Math.abs(val(r));
      if (fr <= 1e-6 * Math.max(1, Math.abs(y0), Math.abs(y1))) push(r); // 分母が 0 のところ（符号は変わるが値は大きい）は外す
    }
    if (out.length >= 20) break;
    x0 = x1; y0 = y1;
  }
  if (Number.isFinite(y0) && y0 === 0) push(x0);
  return out.map(r => (Math.abs(r) < 1e-12 ? 0 : r)).sort((p, q) => p - q);
}

// ---- 式の微分（記号のまま） ----

const N = v => ({ k: 'num', v });
const isNum = (n, v) => n.k === 'num' && (v === undefined || n.v === v);
const has = (n, x) => {
  switch (n.k) {
    case 'name': return n.v === x;
    case 'num': return false;
    case 'neg': return has(n.a, x);
    case 'op': return has(n.a, x) || has(n.b, x);
    case 'call': return n.args.some(a => has(a, x));
    case 'list': return n.items.some(a => has(a, x));
  }
  return false;
};
const same = (p, q) => JSON.stringify(p) === JSON.stringify(q);
const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; };

/** 整数の分数で書ける数の木なら [分子, 分母]（分母は正）。それ以外は null */
function ratOf(n) {
  if (n.k === 'num') return Number.isInteger(n.v) && Math.abs(n.v) < 1e12 ? [n.v, 1] : null;
  if (n.k === 'neg') { const r = ratOf(n.a); return r && [-r[0], r[1]]; }
  if (n.k === 'op' && '+-*/'.includes(n.o)) {
    const a = ratOf(n.a), b = ratOf(n.b);
    if (!a || !b) return null;
    let p, q;
    if (n.o === '+') { p = a[0] * b[1] + b[0] * a[1]; q = a[1] * b[1]; }
    else if (n.o === '-') { p = a[0] * b[1] - b[0] * a[1]; q = a[1] * b[1]; }
    else if (n.o === '*') { p = a[0] * b[0]; q = a[1] * b[1]; }
    else { if (b[0] === 0) return null; p = a[0] * b[1]; q = a[1] * b[0]; }
    if (q < 0) { p = -p; q = -q; }
    const g = gcd(p, q) || 1;
    p /= g; q /= g;
    return Math.abs(p) < 1e12 && q < 1e12 ? [p, q] : null;
  }
  return null;
}
const ratNode = ([p, q]) => {
  const a = q === 1 ? N(Math.abs(p)) : { k: 'op', o: '/', a: N(Math.abs(p)), b: N(q) };
  return p < 0 ? { k: 'neg', a } : a;
};

/** 分数を約分する（分母は正） */
function reduce(p, q) {
  if (q < 0) { p = -p; q = -q; }
  const g = gcd(p, q) || 1;
  return [p / g, q / g];
}

/** 掛け算の残りどうしをつなぐ（x と 1/y → x/y） */
function joinMul(xa, xb) {
  if (!xa) return xb;
  if (!xb) return xa;
  const isDiv = n => n.k === 'op' && n.o === '/';
  if (isDiv(xa) && isDiv(xb)) return { k: 'op', o: '/', a: joinMul(isNum(xa.a, 1) ? null : xa.a, isNum(xb.a, 1) ? null : xb.a) ?? N(1), b: { k: 'op', o: '*', a: xa.b, b: xb.b } };
  if (isDiv(xb)) return { k: 'op', o: '/', a: isNum(xb.a, 1) ? xa : { k: 'op', o: '*', a: xa, b: xb.a }, b: xb.b };
  if (isDiv(xa)) return { k: 'op', o: '/', a: isNum(xa.a, 1) ? xb : { k: 'op', o: '*', a: xa.a, b: xb }, b: xa.b };
  return { k: 'op', o: '*', a: xa, b: xb };
}
/** 割り算の残りどうしをつなぐ（同じものは消す） */
function joinDiv(xa, xb) {
  if (!xb) return xa;
  if (xa && same(xa, xb)) return null;
  return { k: 'op', o: '/', a: xa ?? N(1), b: xb };
}

/** 係数と残り（2*x → [[2,1], x]、x/3 → [[1,3], x]、5 → [[5,1], null]） */
function coefOf(n) {
  const r = ratOf(n);
  if (r) return [r, null];
  if (n.k === 'neg') { const [c, rest] = coefOf(n.a); return [[-c[0], c[1]], rest]; }
  if (n.k === 'op' && (n.o === '*' || n.o === '/')) {
    const [ca, xa] = coefOf(n.a), [cb, xb] = coefOf(n.b);
    if (n.o === '*') return [reduce(ca[0] * cb[0], ca[1] * cb[1]), joinMul(xa, xb)];
    if (cb[0] !== 0) return [reduce(ca[0] * cb[1], ca[1] * cb[0]), joinDiv(xa, xb)];
  }
  return [[1, 1], n];
}
/** 係数 p/q と残りから式を作る（-3/2 と x → -(3*x/2)） */
function withCoef(c, rest) {
  const [p, q] = reduce(c[0], c[1]);
  if (!rest || p === 0) return ratNode([p, q]);
  const ap = Math.abs(p);
  let top = rest, bottom = null;
  if (rest.k === 'op' && rest.o === '/') { top = rest.a; bottom = rest.b; }
  if (ap !== 1) top = isNum(top, 1) ? N(ap) : { k: 'op', o: '*', a: N(ap), b: top };
  if (q !== 1) bottom = bottom ? { k: 'op', o: '*', a: N(q), b: bottom } : N(q);
  const body = bottom ? { k: 'op', o: '/', a: top, b: bottom } : top;
  return p < 0 ? { k: 'neg', a: body } : body;
}

function neg(a) {
  const r = ratOf(a);
  if (r) return ratNode([-r[0], r[1]]);
  return a.k === 'neg' ? a.a : { k: 'neg', a };
}
function add(a, b) {
  const ra = ratOf(a), rb = ratOf(b);
  if (ra && rb) return ratNode(reduce(ra[0] * rb[1] + rb[0] * ra[1], ra[1] * rb[1]));
  if (ra && ra[0] === 0) return b;
  if (rb && rb[0] === 0) return a;
  if (b.k === 'neg') return sub(a, b.a);
  if (rb && rb[0] < 0) return sub(a, ratNode([-rb[0], rb[1]]));
  return { k: 'op', o: '+', a, b };
}
function sub(a, b) {
  const ra = ratOf(a), rb = ratOf(b);
  if (ra && rb) return ratNode(reduce(ra[0] * rb[1] - rb[0] * ra[1], ra[1] * rb[1]));
  if (rb && rb[0] === 0) return a;
  if (ra && ra[0] === 0) return neg(b);
  if (same(a, b)) return N(0);
  if (b.k === 'neg') return add(a, b.a);
  return { k: 'op', o: '-', a, b };
}
function mul(a, b) {
  const [ca, xa] = coefOf(a), [cb, xb] = coefOf(b);
  return withCoef([ca[0] * cb[0], ca[1] * cb[1]], joinMul(xa, xb));
}
function div(a, b) {
  const [ca, xa] = coefOf(a), [cb, xb] = coefOf(b);
  if (cb[0] === 0) return { k: 'op', o: '/', a, b };
  return withCoef([ca[0] * cb[1], ca[1] * cb[0]], joinDiv(xa, xb));
}
function pow(a, b) {
  const rb = ratOf(b);
  if (rb && rb[0] === 0) return N(1);
  if (rb && rb[0] === rb[1]) return a;
  if (isNum(a, 1)) return N(1);
  // (u^r)^n → u^(r·n)（n が整数のときだけ。(x^2)^(1/2) は |x| なので変えない）
  if (rb && rb[1] === 1 && a.k === 'op' && a.o === '^') {
    const ra = ratOf(a.b);
    if (ra) return pow(a.a, ratNode(reduce(ra[0] * rb[0], ra[1])));
  }
  return { k: 'op', o: '^', a, b };
}
const call = (f, ...args) => ({ k: 'call', f, args });
const PI = { k: 'name', v: 'pi' };

/** 式の中の diff(式, x)（2 つの引数）を、導関数の式に置きかえる（diff(diff(f, x), x) で 2 階の導関数） */
function expandDiff(n) {
  switch (n.k) {
    case 'neg': return { k: 'neg', a: expandDiff(n.a) };
    case 'op': return { k: 'op', o: n.o, a: expandDiff(n.a), b: expandDiff(n.b) };
    case 'list': return { k: 'list', items: n.items.map(expandDiff) };
    case 'call': {
      const args = n.args.map(expandDiff);
      if (n.f.toLowerCase() === 'diff' && args.length === 2 && args[1].k === 'name') return derivative(args[0], args[1].v);
      return { k: 'call', f: n.f, args };
    }
  }
  return n;
}

function derivative(n, x) {
  if (!has(n, x)) return N(0);
  switch (n.k) {
    case 'name': return N(1);
    case 'neg': return neg(derivative(n.a, x));
    case 'op': {
      const { a, b } = n;
      const da = () => derivative(a, x), db = () => derivative(b, x);
      switch (n.o) {
        case '+': return add(da(), db());
        case '-': return sub(da(), db());
        case '*':
          if (!has(a, x)) return mul(a, db());
          if (!has(b, x)) return mul(da(), b);
          return add(mul(da(), b), mul(a, db())); // 積の微分
        case '/':
          if (!has(b, x)) return div(da(), b);
          if (!has(a, x)) return neg(div(mul(a, db()), pow(b, N(2))));
          return div(sub(mul(da(), b), mul(a, db())), pow(b, N(2))); // 商の微分
        case '^':
          if (!has(b, x)) return mul(mul(b, pow(a, sub(b, N(1)))), da()); // n x^(n-1) · (中の微分)
          if (!has(a, x)) return mul(a.k === 'name' && a.v === 'e' ? n : mul(n, call('ln', a)), db()); // a^u → a^u ln a · u'（e^u は e^u · u'）
          return mul(n, add(mul(db(), call('ln', a)), div(mul(b, da()), a)));
      }
      throw new CalcError(`${n.o} は微分できません`);
    }
    case 'call': {
      const f = n.f.toLowerCase();
      const u = n.args[0];
      if (n.args.slice(1).some(a => has(a, x))) throw new CalcError(`${n.f} は微分できません`);
      const du = derivative(u, x);
      let outer;
      switch (f) {
        case 'sin': outer = call('cos', u); break;
        case 'cos': outer = neg(call('sin', u)); break;
        case 'tan': outer = div(N(1), pow(call('cos', u), N(2))); break;
        case 'exp': outer = call('exp', u); break;
        case 'ln': outer = div(N(1), u); break;
        case 'log': outer = div(N(1), mul(u, call('ln', n.args[1] ?? N(10)))); break;
        case 'log10': outer = div(N(1), mul(u, call('ln', N(10)))); break;
        case 'log2': outer = div(N(1), mul(u, call('ln', N(2)))); break;
        case 'sqrt': outer = div(N(1), mul(N(2), call('sqrt', u))); break;
        case 'cbrt': outer = div(N(1), mul(N(3), pow(call('cbrt', u), N(2)))); break;
        case 'abs': outer = div(u, call('abs', u)); break;
        case 'asin': outer = div(N(1), call('sqrt', sub(N(1), pow(u, N(2))))); break;
        case 'acos': outer = neg(div(N(1), call('sqrt', sub(N(1), pow(u, N(2)))))); break;
        case 'atan': outer = div(N(1), add(N(1), pow(u, N(2)))); break;
        case 'sind': outer = mul(div(PI, N(180)), call('cosd', u)); break;
        case 'cosd': outer = neg(mul(div(PI, N(180)), call('sind', u))); break;
        case 'tand': outer = div(div(PI, N(180)), pow(call('cosd', u), N(2))); break;
        default: throw new CalcError(`${n.f} は微分できません`);
      }
      return mul(outer, du); // 合成関数の微分：外の微分 × 中の微分
    }
  }
  throw new CalcError('この式は微分できません');
}

// ---- 式を文字にする（calc でそのまま読める形） ----

function show(n, ctx = 0) {
  // ctx：0 ふつう、1 足し算の右・掛け算の中、2 割り算の右、3 べき乗の底・指数
  const wrap = (s, need) => (need ? `(${s})` : s);
  switch (n.k) {
    case 'num': return wrap(format(n.v), n.v < 0 && ctx >= 1);
    case 'name': return n.v;
    case 'call': return `${n.f}(${n.args.map(a => show(a)).join(', ')})`;
    case 'list': return `[${n.items.map(a => show(a)).join(', ')}]`;
    case 'neg': return wrap(`-${show(n.a, 1)}`, ctx >= 1);
    case 'op':
      switch (n.o) {
        case '+': return wrap(`${show(n.a, 0)} + ${show(n.b, 0)}`, ctx >= 1);
        case '-': return wrap(`${show(n.a, 0)} - ${show(n.b, 1)}`, ctx >= 1);
        case '*': case '%': return wrap(`${show(n.a, 1)}${n.o}${show(n.b, 1)}`, ctx >= 2);
        case '/': return wrap(`${show(n.a, 1)}/${show(n.b, 2)}`, ctx >= 2);
        case '^': return wrap(`${show(n.a, 3)}^${show(n.b, 3)}`, ctx >= 3);
      }
  }
  return '?';
}

// ---- 答えの書き方 ----

/** 答えを読みやすい文字に（12 桁まで。ごく小さい誤差は丸める） */
function format(v) {
  if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(v);
  const r = Number(v.toPrecision(12));
  return Math.abs(r) >= 1e15 || (r !== 0 && Math.abs(r) < 1e-6) ? r.toExponential(10).replace(/\.?0+e/, 'e') : String(r);
}

/** 分母が maxQ までの分数で近い（相対 1e-9）なら [分子, 分母]。連分数で探す */
function ratApprox(v, maxQ) {
  if (!Number.isFinite(v)) return null;
  const x = Math.abs(v), sign = v < 0 ? -1 : 1;
  let h0 = 0, h1 = 1, k0 = 1, k1 = 0, y = x;
  for (let i = 0; i < 40; i++) {
    const a = Math.floor(y);
    const h2 = a * h1 + h0, k2 = a * k1 + k0;
    if (k2 > maxQ || h2 > 1e9) return null;
    h0 = h1; h1 = h2; k0 = k1; k1 = k2;
    if (Math.abs(x - h1 / k1) <= 1e-9 * Math.max(1, x)) return [sign * h1, k1];
    const fr = y - a;
    if (fr < 1e-12) return null;
    y = 1 / fr;
  }
  return null;
}

const SQRTS = [2, 3, 5, 6, 7, 10, 11, 13, 14, 15, 17, 19, 21, 22, 23, 26, 29, 30, 31, 33, 34, 35, 37, 38, 39, 41, 42, 43, 46, 47];
/** 係数（p/q）× 記号 の書き方：p=1 なら記号だけ、q>1 なら /q */
const coefText = ([p, q], sym) => `${p < 0 ? '-' : ''}${Math.abs(p) === 1 ? '' : Math.abs(p)}${sym}${q === 1 ? '' : `/${q}`}`;

/** 分数・根号・π・e・ln などで書けそうなら、その書き方（無ければ null） */
function nice(v) {
  if (!Number.isFinite(v) || v === 0 || Math.abs(v) > 1e9 || Math.abs(v) < 1e-9) return null;
  const r = ratApprox(v, 1000);
  if (r) return r[1] === 1 ? null : `${r[0]}/${r[1]}`;
  for (const k of SQRTS) { const c = ratApprox(v / Math.sqrt(k), 100); if (c) return coefText(c, `√${k}`); }
  const pi = ratApprox(v / Math.PI, 100);
  if (pi) return coefText(pi, 'π');
  const e = ratApprox(v / Math.E, 100);
  if (e) return coefText(e, 'e');
  const ie = ratApprox(v * Math.E, 100);
  if (ie) return `${ie[0]}/${ie[1] === 1 ? '' : ie[1]}e`;
  for (const k of [2, 3, 5, 10]) { const c = ratApprox(v / Math.log(k), 100); if (c) return coefText(c, `ln${k}`); }
  // (a + b√k)/q（固有値・2 次方程式の解など）
  for (const k of SQRTS) {
    for (let q = 1; q <= 12; q++) {
      for (let b = 1; b <= 12; b++) {
        for (const sb of [1, -1]) {
          const a = v * q - sb * b * Math.sqrt(k);
          const ai = Math.round(a);
          if (ai === 0 || Math.abs(a - ai) > 1e-9 * Math.max(1, Math.abs(a))) continue;
          if (gcd(gcd(ai, b), q) !== 1) continue;
          const body = `${ai} ${sb > 0 ? '+' : '-'} ${b === 1 ? '' : b}√${k}`;
          return q === 1 ? body : `(${body})/${q}`;
        }
      }
    }
  }
  return null;
}

/** 行列・ベクトルの 1 つの数（分数で書けるなら分数） */
function entryText(v) {
  const f = format(v);
  if (/^-?\d+$/.test(f)) return f;
  return nice(v) ?? f;
}
function complexText(re, im) {
  const r = Math.abs(re) < 1e-12 ? 0 : re;
  const i = Math.abs(im);
  const it = i === 1 ? 'i' : `${entryText(i)}i`;
  return r === 0 ? `${im < 0 ? '-' : ''}${it}` : `${entryText(r)} ${im < 0 ? '-' : '+'} ${it}`;
}
/** 多項式（高い次数から）の文。λ^2 - 5λ - 2 */
function polyText(c, v) {
  const n = c.length - 1;
  const parts = [];
  c.forEach((a0, i) => {
    const a = Math.abs(a0) < 1e-12 * Math.max(1, ...c.map(Math.abs)) ? 0 : a0;
    if (a === 0) return;
    const d = n - i;
    const mag = entryText(Math.abs(a));
    const term = d === 0 ? mag : `${mag === '1' ? '' : mag}${v}${d === 1 ? '' : `^${d}`}`;
    parts.push(parts.length ? `${a < 0 ? '-' : '+'} ${term}` : `${a < 0 ? '-' : ''}${term}`);
  });
  return parts.join(' ') || '0';
}

function valueText(v) {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new CalcError('答えが数になりません（0 で割った・範囲の外など）');
    const f = format(v), n = nice(v);
    return n && n !== f ? `${f}（= ${n}）` : f;
  }
  if (isMat(v)) {
    for (const x of v.m.flat()) if (!Number.isFinite(x)) throw new CalcError('答えが数になりません（0 で割った・範囲の外など）');
    if (v.vec) return `[${v.m.map(r => entryText(r[0])).join(', ')}]`;
    return `[${v.m.map(r => `[${r.map(entryText).join(', ')}]`).join(', ')}]`;
  }
  return v.text;
}

/** 式を計算する。答えは数。読めない・計算できない・数でない（行列など）ときは CalcError */
function evaluate(src) {
  const v = evaluator().ev(parse(src));
  if (typeof v !== 'number') throw new CalcError(isMat(v) ? '答えが行列・ベクトルです' : '答えが数ではありません');
  if (!Number.isFinite(v)) throw new CalcError('答えが数になりません（0 で割った・範囲の外など）');
  return v;
}

/** 道具として呼ばれたときの答え（AI に返す文） */
function run(expression) {
  try {
    return `${String(expression).trim()} = ${valueText(evaluator().ev(parse(expression)))}`;
  } catch (e) {
    if (e instanceof CalcError) return `計算できませんでした：${e.message}`;
    throw e;
  }
}

/** API に渡す道具の定義（OpenAI の形） */
const TOOL = {
  type: 'function',
  function: {
    name: 'calc',
    description: '数式を正確に計算する。四則（+ - * /）、べき乗 ^、かっこ、sqrt・ln（自然対数）・log（常用対数）・sin（ラジアン）・sind（度）・fact・nCr・mean・stdev（標本）など。微分 diff(式, x)・微分係数 diff(式, x, a)・定積分 integrate(式, x, 下端, 上端)・極限 limit(式, x, a)・和 sigma(式, k, 1, n)・方程式の解 solve(式, x)、行列 [[1,2],[3,4]] と det・inv・rank・rref・eig・charpoly・linsolve も使える。数値の計算は暗算せず、必ずこれを使う。',
    parameters: {
      type: 'object',
      properties: { expression: { type: 'string', description: '計算する式（例：3.7^3*0.17、diff((x^3+3x+5)^3, x, 0)、integrate(sin(x)^3, x, 0, pi/2)、det([[1,2],[3,4]])）' } },
      required: ['expression'],
    },
  },
};

const Calc = { evaluate, format, nice, run, parse, TOOL, CalcError };
module.exports = Calc;
