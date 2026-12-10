'use strict';
// AI に聞くで AI が使う「計算」の道具。小さいモデルは計算をまちがえやすいので、数式は AI に作らせ、計算はここで行う。
// eval は使わない（自分で読む）。Mac 版 Sources/CampusHub/Services/Calc.swift と同じ規則・同じ答え（試験で確かめる）。
//
// 使えるもの：+ - * / ^（べき乗、右から）、%（剰余）、かっこ、単項の + -、数（1.5e-3 も）、
//   定数 pi・e、関数 sqrt cbrt abs exp ln log（log(x) は常用対数、log(x, b) は底 b）log2 log10
//   sin cos tan asin acos atan（ラジアン）、sind cosd tand（度）、floor ceil round min max、fact（階乗）、nCr nPr
//   sum mean var stdev（標本：n−1 で割る）pvar pstdev（母集団：n で割る）
// 全角の数字・記号、×・÷・−・√・π も受け付ける。

const MAX_LEN = 500;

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
    if ('+-*/^%(),'.includes(c)) { out.push({ t: c }); i++; continue; }
    throw new CalcError(`使えない文字です：${c}`);
  }
  return out;
}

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

/** 式を計算する。答えは数。読めない・計算できないときは CalcError */
function evaluate(src) {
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
    while (peek() === '+' || peek() === '-') v = toks[p++].t === '+' ? v + term() : v - term();
    return v;
  }
  // 掛け算・割り算・剰余（「2pi」「3(4)」のような掛け算の省略も）
  function term() {
    let v = unary();
    for (;;) {
      const t = peek();
      if (t === '*' || t === '/' || t === '%') {
        p++;
        const r = unary();
        v = t === '*' ? v * r : t === '/' ? v / r : v % r;
      } else if (t === 'num' || t === 'id' || t === '(') {
        v *= unary();
      } else return v;
    }
  }
  function unary() {
    if (peek() === '-') { p++; return -unary(); }
    if (peek() === '+') { p++; return unary(); }
    return power();
  }
  // べき乗は右から（2^3^2 = 2^9）。-2^2 = -4
  function power() {
    const b = atom();
    if (peek() === '^') { p++; return b ** unary(); }
    return b;
  }
  function atom() {
    const k = toks[p];
    if (!k) throw new CalcError('式が途中で終わっています');
    if (k.t === 'num') { p++; return k.v; }
    if (k.t === '(') { p++; const v = expr(); take(')'); return v; }
    if (k.t === 'id') {
      p++;
      if (peek() === '(') {
        const f = FUNCS[k.v] ?? FUNCS[k.v.toLowerCase()];
        if (!f) throw new CalcError(`知らない関数です：${k.v}`);
        p++;
        const args = [];
        if (peek() !== ')') {
          args.push(expr());
          while (peek() === ',') { p++; args.push(expr()); }
        }
        take(')');
        const [n, fn] = f;
        const [lo, hi] = Array.isArray(n) ? n : [n, n];
        if (args.length < lo || args.length > hi) throw new CalcError(`${k.v} の引数の数がちがいます`);
        return fn(...args);
      }
      const c = CONSTS[k.v] ?? CONSTS[k.v.toLowerCase()];
      if (c === undefined) throw new CalcError(`知らない名前です：${k.v}`);
      return c;
    }
    throw new CalcError(`ここに「${k.t}」は書けません`);
  }
  const v = expr();
  if (p < toks.length) throw new CalcError(`余分なものがあります：${toks[p].t === 'num' || toks[p].t === 'id' ? toks[p].v : toks[p].t}`);
  if (!Number.isFinite(v)) throw new CalcError('答えが数になりません（0 で割った・範囲の外など）');
  return v;
}

/** 答えを読みやすい文字に（12 桁まで。ごく小さい誤差は丸める） */
function format(v) {
  if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(v);
  const r = Number(v.toPrecision(12));
  return Math.abs(r) >= 1e15 || (r !== 0 && Math.abs(r) < 1e-6) ? r.toExponential(10).replace(/\.?0+e/, 'e') : String(r);
}

/** 道具として呼ばれたときの答え（AI に返す文） */
function run(expression) {
  try {
    return `${String(expression).trim()} = ${format(evaluate(expression))}`;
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
    description: '数式を正確に計算する。四則（+ - * /）、べき乗 ^、かっこ、sqrt・ln・log・sin（ラジアン）・sind（度）・fact・nCr・mean・stdev（標本）などが使える。数値の計算は暗算せず、必ずこれを使う。',
    parameters: {
      type: 'object',
      properties: { expression: { type: 'string', description: '計算する式（例：3.7^3*0.17、sqrt(2)/2、nCr(10,3)）' } },
      required: ['expression'],
    },
  },
};

module.exports = { evaluate, format, run, TOOL, CalcError };
