'use strict';
// AI に聞くで AI が使う道具（いまは「計算」だけ）と、道具を使いながら答えてもらうやりとり。
// lisorizon-winX・lisorizon-MLX は OpenAI の形の tools に対応している（Gemma 4 で、計算の道具を呼ぶことを確かめた）。
// 道具はキャンパスハブの中で動かす（lisorizon には渡さない）。Mac 版 Store/Assist.swift の道具のやりとりと同じ。

const Calc = require('./calc');

const MAX_ROUNDS = 6; // 道具を呼ぶ回数の上限（何度も呼び続けるのを止める）

/** 道具の呼び出しを 1 つ動かして、AI に返す文を作る */
function runTool(call) {
  const name = call?.function?.name;
  let args = {};
  try { args = JSON.parse(call?.function?.arguments || '{}'); } catch { /* 下で扱う */ }
  if (name === 'calc') return typeof args.expression === 'string' ? Calc.run(args.expression) : '計算できませんでした：式（expression）がありません';
  return `その道具はありません：${name}`;
}

/**
 * 文の中に書かれた「calc(式)」を取り出す（小さいモデルは、道具を呼ぶ代わりに文で書くことが多い）。
 * かっこの対応を数えて、式をそのまま返す
 */
/** 数式の印（$ と \text{…}）を外す。AI が LaTeX で書いたときも読めるように */
function plainMath(text) {
  return String(text ?? '').replace(/\$/g, '').replace(/\\text\{([^}]*)\}/g, '$1');
}

function textCalls(text) {
  const out = [];
  const s = plainMath(text);
  const re = /calc\s*\(/g;
  let m;
  while ((m = re.exec(s)) && out.length < 8) {
    let depth = 1, i = m.index + m[0].length;
    const start = i;
    for (; i < s.length && depth > 0; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') depth--;
    }
    if (depth !== 0) break;
    const expr = s.slice(start, i - 1).trim().replace(/^["'`]|["'`]$/g, '').replace(/^expression\s*[:=]\s*/, '');
    if (expr) out.push(expr);
    re.lastIndex = i;
  }
  return out;
}

/**
 * 式だけが書かれた行を取り出す（小さいモデルは、答えの代わりに「(1 - 0.03)^20」のような式だけを書くことがある）。
 * 演算子と数を含み、計算の道具で計算できる行だけ。「答え：」などの書き出しと、$ や \text{} は外す
 */
function bareExprs(text) {
  const out = [];
  for (const raw of String(text ?? '').split('\n')) {
    let l = plainMath(raw).replace(/^\s*(?:(?:[-*・]|\d+[.)．])\s+)?/, '')
      .replace(/^[^=：:]{0,12}[：:]\s*/, '').replace(/^[A-Za-zα-ω]\s*=\s*/, '').replace(/\s*=\s*[?？]?\s*$/, '').trim(); // 「f = 式」の f = も外す
    if (!l || l.length > 200 || !/\d/.test(l) || !/[-+*/^×÷%(]/.test(l.replace(/^-/, ''))) continue;
    if (/[ぁ-んァ-ヶ一-龠]/.test(l) || /=/.test(l)) continue;
    // 日付（2024-12-10）・分数や月日（1/3・12/15）・範囲（3-5）は、そのままの答えなので計算しない
    if (/^\d+(\.\d+)?\s*[-/]\s*\d+(\.\d+)?$/.test(l) || /^\d{4}-\d{1,2}-\d{1,2}$/.test(l)) continue;
    try { Calc.evaluate(l); out.push(l); } catch { /* 計算できない行は式ではない */ }
    if (out.length >= 4) break;
  }
  return out;
}

/**
 * 答えの中の「式 = 数」を確かめ、計算がまちがっているものを返す（[{ expr, stated, actual }]）。
 * 小さいモデルは、式は正しくても、その計算の答えをまちがえる（例：250000 * (1 + 0.023)^7 = 366885）。
 * 書かれた桁で丸めた差は許す。「約」「…」は少し広く許す。三角関数（sin・cos・tan）は度とラジアンの取りちがえがあるので確かめない
 */
function wrongEquations(text) {
  const out = [];
  for (const raw of plainMath(text).normalize('NFKC').split('\n')) {
    const parts = raw.split('=');
    for (let i = 0; i + 1 < parts.length && out.length < 4; i++) {
      const lhs = (/[0-9A-Za-z_.+\-*/^()%,\s√π×÷]+$/.exec(parts[i])?.[0] ?? '').replace(/^[\s+*/^,]+/, '').trim();
      const num = /^\s*(約|およそ|≒)?\s*(-?\d[\d,]*(?:\.(\d+))?)\s*(\.\.\.|…)?/.exec(parts[i + 1]);
      if (!lhs || !num || !/\d/.test(lhs) || !/[-+*/^×÷%(]/.test(lhs.replace(/^-/, ''))) continue;
      if (/\b(?:a?sin|a?cos|a?tan)\s*\(/i.test(lhs)) continue;
      let actual;
      try { actual = Calc.evaluate(lhs); } catch { continue; }
      const stated = Number(num[2].replace(/,/g, ''));
      if (!Number.isFinite(stated)) continue;
      const digits = num[3]?.length ?? 0;
      const loose = !!(num[1] || num[4]);
      const step = 10 ** -digits;
      const tol = Math.max((loose ? 1 : 0.5) * step * 1.001, Math.abs(actual) * (loose ? 0.02 : 1e-6));
      if (Math.abs(actual - stated) > tol) out.push({ expr: lhs, stated: num[0].trim(), actual: Calc.format(actual) });
    }
  }
  return out;
}

/** まちがった計算を直してもらう頼み */
function wrongReply(wrong) {
  return `次の計算がまちがっていました（アプリで計算し直しました）：\n${wrong.map(w => `${w.expr} = ${w.actual}（「${w.stated}」と書いていました）`).join('\n')}\n正しい結果を使って、はじめの指示の形で答え直してください。`;
}

/** 文で書かれた計算を、道具の結果として返すときの頼み */
function textCallReply(results) {
  return `calc の結果：\n${results.join('\n')}\nこの結果を使って、はじめの指示の形で答えてください（calc(…) はもう書かない）。`;
}

/**
 * 道具を使いながら答えてもらう。
 * once(messages) は 1 回聞いて { content, toolCalls } を返す（ストリームでも、まとめてでもよい）。
 * onCall({ name, expression, result }) は道具を使うたびに呼ぶ（画面に「計算しました」を出すため）。
 * messages は書き足す（道具のやりとりも入る）。返すのは最後の答えの文
 */
async function loop(messages, once, onCall = () => {}) {
  let text = '';
  for (let round = 0; round <= MAX_ROUNDS; round++) {
    const r = await once(messages);
    text = r.content ?? '';
    const calls = (r.toolCalls ?? []).filter(c => c?.function?.name);
    if (round === MAX_ROUNDS) return text;
    if (!calls.length) {
      // 道具を呼ばずに「calc(式)」と文で書いたときは、ここで計算して返し、続きを書いてもらう
      // 式だけを書いて終わったときも同じ（1 回目だけ。結果を返したあとにまた式が出ても、そのまま答えにする）
      let exprs = textCalls(text);
      if (!exprs.length && round === 0) exprs = bareExprs(text);
      if (!exprs.length) {
        // 「式 = 数」の計算がまちがっていたら、正しい結果を返して答え直してもらう（2 回まで）
        const wrong = round < 2 ? wrongEquations(text) : [];
        if (!wrong.length) return text;
        for (const w of wrong) onCall({ name: 'calc', expression: w.expr, result: `${w.expr} = ${w.actual}`, corrected: w.stated });
        messages.push({ role: 'assistant', content: text }, { role: 'user', content: wrongReply(wrong) });
        continue;
      }
      const results = exprs.map(e => {
        const result = Calc.run(e);
        onCall({ name: 'calc', expression: e, result });
        return result;
      });
      messages.push({ role: 'assistant', content: text }, { role: 'user', content: textCallReply(results) });
      continue;
    }
    messages.push({
      role: 'assistant', content: text,
      tool_calls: calls.map((c, i) => ({ id: c.id || `call_${round}_${i}`, type: 'function', function: { name: c.function.name, arguments: c.function.arguments || '{}' } })),
    });
    for (const [i, c] of calls.entries()) {
      const result = runTool(c);
      let expression = '';
      try { expression = JSON.parse(c.function.arguments || '{}').expression ?? ''; } catch { /* 空のまま */ }
      onCall({ name: c.function.name, expression, result });
      messages.push({ role: 'tool', tool_call_id: c.id || `call_${round}_${i}`, content: result });
    }
  }
  return text;
}

module.exports = { loop, runTool, textCalls, bareExprs, wrongEquations, wrongReply, textCallReply, MAX_ROUNDS, TOOLS: [Calc.TOOL] };
