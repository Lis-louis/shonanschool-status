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
function textCalls(text) {
  const out = [];
  const s = String(text ?? '');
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
      const exprs = textCalls(text);
      if (!exprs.length) return text;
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

module.exports = { loop, runTool, textCalls, textCallReply, MAX_ROUNDS, TOOLS: [Calc.TOOL] };
